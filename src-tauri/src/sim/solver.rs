use crate::sim::ir::{NodeTrace, SimulationRequest, SimulationResponse};
use crate::sim::validate::validate_circuit;
use std::collections::BTreeSet;
use std::fs;
use std::path::PathBuf;
use std::process::Command;
use std::time::{SystemTime, UNIX_EPOCH};

fn get_param_or_default(request: &SimulationRequest, key: &str, default_value: f64) -> f64 {
    request
        .circuit
        .components
        .iter()
        .flat_map(|component| component.parameters.iter())
        .find(|p| p.name == key)
        .map(|p| p.value)
        .unwrap_or(default_value)
}

fn sanitize_spice_node(node: &str) -> String {
    let trimmed = node.trim();
    if trimmed.eq_ignore_ascii_case("gnd") || trimmed == "0" {
        return "0".to_string();
    }

    trimmed
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || c == '_' {
                c
            } else {
                '_'
            }
        })
        .collect()
}

fn sanitize_spice_id(id: &str) -> String {
    id.chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || c == '_' {
                c
            } else {
                '_'
            }
        })
        .collect()
}

fn is_ground_node(node: &str) -> bool {
    node == "0" || node.eq_ignore_ascii_case("gnd")
}

fn is_supply_like_node(node: &str) -> bool {
    let normalized = node.to_ascii_lowercase();
    normalized == "vin"
        || normalized == "vdd"
        || normalized == "vcc"
        || normalized == "supply"
        || normalized.starts_with("vdd")
        || normalized.starts_with("vcc")
        || normalized.starts_with("vin")
}

fn component_param(component: &crate::sim::ir::Component, name: &str) -> Option<f64> {
    component
        .parameters
        .iter()
        .find(|param| param.name == name)
        .map(|param| param.value)
}

fn find_primary_source(request: &SimulationRequest) -> Option<&crate::sim::ir::Component> {
    request.circuit.components.iter().find(|component| {
        matches!(
            component.kind,
            crate::sim::ir::ComponentKind::VoltageSource | crate::sim::ir::ComponentKind::CurrentSource
        )
    })
}

fn source_drive_voltage_at_time(request: &SimulationRequest, time_s: f64) -> f64 {
    let Some(source) = find_primary_source(request) else {
        return request.config.supply_v;
    };

    match source.kind {
        crate::sim::ir::ComponentKind::VoltageSource => {
            let ac_frequency = component_param(source, "ac_frequency_hz")
                .filter(|freq| freq.is_finite() && *freq > 0.0);

            if let Some(freq) = ac_frequency {
                let amplitude = component_param(source, "ac_amplitude_v")
                    .or_else(|| component_param(source, "voltage_v"))
                    .unwrap_or(request.config.supply_v)
                    .abs();
                let dc_offset = component_param(source, "dc_offset_v").unwrap_or(0.0);
                return dc_offset + amplitude * (2.0 * std::f64::consts::PI * freq * time_s).sin();
            }

            let value = component_param(source, "voltage_v").unwrap_or(request.config.supply_v);
            let rise = request
                .config
                .time_step_s
                .max(request.config.duration_s * 0.01)
                .max(1e-12);

            if time_s <= 0.0 {
                0.0
            } else if time_s < rise {
                value * (time_s / rise)
            } else {
                value
            }
        }
        crate::sim::ir::ComponentKind::CurrentSource => {
            let ac_frequency = component_param(source, "ac_frequency_hz")
                .filter(|freq| freq.is_finite() && *freq > 0.0);

            if let Some(freq) = ac_frequency {
                let amplitude = component_param(source, "ac_amplitude_a")
                    .or_else(|| component_param(source, "current_a"))
                    .unwrap_or(1e-3)
                    .abs();
                let dc_offset = component_param(source, "dc_offset_a").unwrap_or(0.0);
                let current = dc_offset + amplitude * (2.0 * std::f64::consts::PI * freq * time_s).sin();
                let approx_supply = request.config.supply_v.max(0.1);
                if current >= 0.0 {
                    approx_supply
                } else {
                    -approx_supply
                }
            } else {
                let current = component_param(source, "current_a").unwrap_or(1e-3);
                let rise = request
                    .config
                    .time_step_s
                    .max(request.config.duration_s * 0.01)
                    .max(1e-12);
                let ramped_current = if time_s <= 0.0 {
                    0.0
                } else if time_s < rise {
                    current * (time_s / rise)
                } else {
                    current
                };

                let approx_supply = request.config.supply_v.max(0.1);
                if ramped_current >= 0.0 {
                    approx_supply
                } else {
                    -approx_supply
                }
            }
        }
        _ => request.config.supply_v,
    }
}

fn collect_supply_nodes(request: &SimulationRequest) -> BTreeSet<String> {
    let mut supply_nodes = BTreeSet::new();

    for component in &request.circuit.components {
        if !matches!(
            component.kind,
            crate::sim::ir::ComponentKind::VoltageSource | crate::sim::ir::ComponentKind::CurrentSource
        ) {
            continue;
        }

        let first = component
            .pins
            .first()
            .map(|pin| sanitize_spice_node(pin))
            .filter(|pin| !is_ground_node(pin));
        let second = component
            .pins
            .get(1)
            .map(|pin| sanitize_spice_node(pin))
            .filter(|pin| !is_ground_node(pin));

        if let Some(node) = first.or(second) {
            supply_nodes.insert(node);
        }
    }

    supply_nodes
}

fn collect_signal_nodes(request: &SimulationRequest, limit: usize) -> Vec<String> {
    let mut nodes: BTreeSet<String> = BTreeSet::new();

    for component in &request.circuit.components {
        for pin in &component.pins {
            let node = sanitize_spice_node(pin);
            if !is_ground_node(&node) {
                nodes.insert(node);
            }
            if nodes.len() >= limit {
                break;
            }
        }
        if nodes.len() >= limit {
            break;
        }
    }

    if nodes.is_empty() {
        nodes.insert("n1".to_string());
    }

    nodes.into_iter().collect()
}

fn node_depth_scale(node: &str) -> f64 {
    let suffix_reversed: String = node
        .chars()
        .rev()
        .take_while(|c| c.is_ascii_digit())
        .collect();

    if suffix_reversed.is_empty() {
        return 1.0;
    }

    let suffix: String = suffix_reversed.chars().rev().collect();
    suffix
        .parse::<usize>()
        .map(|value| 1.0 + value as f64 * 0.35)
        .unwrap_or(1.0)
}

fn collect_probe_nodes(request: &SimulationRequest) -> Vec<String> {
    collect_signal_nodes(request, 8)
}

fn build_spice_netlist(request: &SimulationRequest) -> (String, Vec<String>) {
    let mut lines: Vec<String> = vec!["* Generated by tauri-app".to_string()];
    let mut notes: Vec<String> = Vec::new();
    let mut used_dc_startup_step = false;

    for component in &request.circuit.components {
        let spice_id = sanitize_spice_id(&component.id);
        let n1 = component
            .pins
            .first()
            .map(|pin| sanitize_spice_node(pin))
            .unwrap_or_else(|| "0".to_string());
        let n2 = component
            .pins
            .get(1)
            .map(|pin| sanitize_spice_node(pin))
            .unwrap_or_else(|| "0".to_string());

        match component.kind {
            crate::sim::ir::ComponentKind::Resistor => {
                let value = component
                    .parameters
                    .iter()
                    .find(|p| p.name == "resistance_ohm")
                    .map(|p| p.value)
                    .unwrap_or(1_000.0)
                    .max(1e-12);
                lines.push(format!("R{spice_id} {n1} {n2} {value}"));
            }
            crate::sim::ir::ComponentKind::Capacitor => {
                let value = component
                    .parameters
                    .iter()
                    .find(|p| p.name == "capacitance_f")
                    .map(|p| p.value)
                    .unwrap_or(1e-6)
                    .max(1e-18);
                lines.push(format!("C{spice_id} {n1} {n2} {value}"));
            }
            crate::sim::ir::ComponentKind::VoltageSource => {
                let ac_frequency = component
                    .parameters
                    .iter()
                    .find(|p| p.name == "ac_frequency_hz")
                    .map(|p| p.value)
                    .filter(|freq| freq.is_finite() && *freq > 0.0);

                if let Some(freq) = ac_frequency {
                    let dc_offset = component
                        .parameters
                        .iter()
                        .find(|p| p.name == "dc_offset_v")
                        .map(|p| p.value)
                        .filter(|value| value.is_finite())
                        .unwrap_or(0.0);

                    let amplitude = component
                        .parameters
                        .iter()
                        .find(|p| p.name == "ac_amplitude_v")
                        .map(|p| p.value)
                        .or_else(|| {
                            component
                                .parameters
                                .iter()
                                .find(|p| p.name == "voltage_v")
                                .map(|p| p.value)
                        })
                        .unwrap_or(request.config.supply_v)
                        .abs();

                    lines.push(format!("V{spice_id} {n1} {n2} SIN({dc_offset} {amplitude} {freq})"));
                } else {
                    let value = component
                        .parameters
                        .iter()
                        .find(|p| p.name == "voltage_v")
                        .map(|p| p.value)
                        .unwrap_or(request.config.supply_v);

                    // For transient analysis, pure DC source + operating point often produces a flat trace.
                    // Emit a startup step so users can observe dynamic response without hand-writing source waveforms.
                    let rise = request
                        .config
                        .time_step_s
                        .max(request.config.duration_s * 0.01)
                        .max(1e-12);
                    let hold = request.config.duration_s.max(rise * 2.0);

                    lines.push(format!(
                        "V{spice_id} {n1} {n2} PWL(0 0 {rise} {value} {hold} {value})"
                    ));
                    used_dc_startup_step = true;
                }
            }
            crate::sim::ir::ComponentKind::CurrentSource => {
                let ac_frequency = component
                    .parameters
                    .iter()
                    .find(|p| p.name == "ac_frequency_hz")
                    .map(|p| p.value)
                    .filter(|freq| freq.is_finite() && *freq > 0.0);

                if let Some(freq) = ac_frequency {
                    let dc_offset = component
                        .parameters
                        .iter()
                        .find(|p| p.name == "dc_offset_a")
                        .map(|p| p.value)
                        .filter(|value| value.is_finite())
                        .unwrap_or(0.0);

                    let amplitude = component
                        .parameters
                        .iter()
                        .find(|p| p.name == "ac_amplitude_a")
                        .map(|p| p.value)
                        .or_else(|| {
                            component
                                .parameters
                                .iter()
                                .find(|p| p.name == "current_a")
                                .map(|p| p.value)
                        })
                        .unwrap_or(1e-3)
                        .abs();

                    lines.push(format!("I{spice_id} {n1} {n2} SIN({dc_offset} {amplitude} {freq})"));
                } else {
                    let value = component
                        .parameters
                        .iter()
                        .find(|p| p.name == "current_a")
                        .map(|p| p.value)
                        .unwrap_or(1e-3);

                    let rise = request
                        .config
                        .time_step_s
                        .max(request.config.duration_s * 0.01)
                        .max(1e-12);
                    let hold = request.config.duration_s.max(rise * 2.0);

                    lines.push(format!(
                        "I{spice_id} {n1} {n2} PWL(0 0 {rise} {value} {hold} {value})"
                    ));
                    used_dc_startup_step = true;
                }
            }
            _ => {
                notes.push(format!(
                    "Skipped unsupported component for ngspice netlisting: {} ({:?}).",
                    component.id, component.kind
                ));
            }
        }
    }

    lines.push(format!(
        ".tran {} {}",
        request.config.time_step_s, request.config.duration_s
    ));

    let probe_nodes = collect_probe_nodes(request);
    if !probe_nodes.is_empty() {
        let probes = probe_nodes
            .iter()
            .map(|node| format!("v({node})"))
            .collect::<Vec<_>>()
            .join(" ");
        lines.push(format!(".print tran {probes}"));
    }

    if used_dc_startup_step {
        notes.push(
            "DC sources are emitted as startup steps in transient mode to expose dynamic response."
                .to_string(),
        );
    }

    lines.push(".end".to_string());

    (lines.join("\n"), notes)
}

fn parse_ngspice_print_table(output: &str) -> Option<(usize, Vec<NodeTrace>)> {
    let mut header: Option<Vec<String>> = None;
    let mut traces: Vec<NodeTrace> = Vec::new();

    for raw in output.lines() {
        let line = raw.trim();
        if line.is_empty() {
            continue;
        }

        if header.is_none() && line.starts_with("Index") && line.contains("time") {
            let tokens: Vec<&str> = line.split_whitespace().collect();
            if tokens.len() >= 3 {
                let names: Vec<String> = tokens.iter().skip(2).map(|s| s.to_string()).collect();
                traces = names
                    .iter()
                    .map(|name| NodeTrace {
                        node: name.trim_start_matches("v(").trim_end_matches(')').to_string(),
                        samples: Vec::new(),
                    })
                    .collect();
                header = Some(names);
            }
            continue;
        }

        if let Some(columns) = &header {
            let tokens: Vec<&str> = line.split_whitespace().collect();
            if tokens.len() < columns.len() + 2 {
                continue;
            }

            if tokens[0].parse::<usize>().is_err() {
                continue;
            }

            for (i, trace) in traces.iter_mut().enumerate() {
                if let Ok(value) = tokens[i + 2].parse::<f64>() {
                    trace.samples.push(value);
                }
            }
        }
    }

    let step_count = traces.iter().map(|trace| trace.samples.len()).max().unwrap_or(0);
    if step_count == 0 {
        None
    } else {
        Some((step_count, traces))
    }
}

fn resolve_ngspice_binary() -> Option<String> {
    if let Ok(configured) = std::env::var("NGSPICE_PATH") {
        let trimmed = configured.trim();
        if !trimmed.is_empty() {
            let candidate = PathBuf::from(trimmed);
            if candidate.is_file() {
                #[cfg(target_os = "windows")]
                {
                    let is_ngspice_exe = candidate
                        .file_name()
                        .and_then(|name| name.to_str())
                        .map(|name| name.eq_ignore_ascii_case("ngspice.exe"))
                        .unwrap_or(false);

                    if is_ngspice_exe {
                        let mut console_candidate = candidate.clone();
                        console_candidate.set_file_name("ngspice_con.exe");
                        if console_candidate.is_file() {
                            return Some(console_candidate.to_string_lossy().to_string());
                        }
                    }
                }
                return Some(candidate.to_string_lossy().to_string());
            }
            if candidate.is_dir() {
                let mut exe = candidate.clone();
                exe.push("ngspice_con.exe");
                if exe.is_file() {
                    return Some(exe.to_string_lossy().to_string());
                }

                let mut exe = candidate.clone();
                exe.push("ngspice.exe");
                if exe.is_file() {
                    return Some(exe.to_string_lossy().to_string());
                }

                let mut exe_no_ext = candidate;
                exe_no_ext.push("ngspice_con");
                if exe_no_ext.is_file() {
                    return Some(exe_no_ext.to_string_lossy().to_string());
                }

                let mut exe_no_ext = PathBuf::from(trimmed);
                exe_no_ext.push("ngspice");
                if exe_no_ext.is_file() {
                    return Some(exe_no_ext.to_string_lossy().to_string());
                }
            }
        }
    }

    #[cfg(target_os = "windows")]
    {
        let known_paths = [
            r"C:\Users\Kasutaja\Downloads\Installerid\ngspice-45.2_64\Spice64\bin\ngspice_con.exe",
            r"C:\Users\Kasutaja\Downloads\Installerid\ngspice-45.2_64\Spice64\bin\ngspice.exe",
            r"C:\Spice64\bin\ngspice_con.exe",
            r"C:\Spice64\bin\ngspice.exe",
        ];

        for path in known_paths {
            if PathBuf::from(path).is_file() {
                return Some(path.to_string());
            }
        }

        return Some("ngspice_con".to_string());
    }

    #[cfg(not(target_os = "windows"))]
    Some("ngspice".to_string())
}

fn run_ngspice(request: &SimulationRequest) -> Result<SimulationResponse, String> {
    let (netlist, mut notes) = build_spice_netlist(request);
    let mut path: PathBuf = std::env::temp_dir();
    let unique = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_err(|e| format!("failed to get system time: {e}"))?
        .as_nanos();
    path.push(format!("tauri_app_sim_{unique}.cir"));

    fs::write(&path, netlist).map_err(|e| format!("failed to write temp netlist: {e}"))?;

    let binary = resolve_ngspice_binary()
        .ok_or_else(|| "could not resolve ngspice binary path".to_string())?;

    let output = Command::new(&binary)
        .arg("-b")
        .arg(&path)
        .output()
        .map_err(|e| format!("failed to run ngspice: {e}"))?;

    let _ = fs::remove_file(&path);

    let stdout = String::from_utf8_lossy(&output.stdout).to_string();
    let stderr = String::from_utf8_lossy(&output.stderr).to_string();
    let combined = format!("{stdout}\n{stderr}");

    if !output.status.success() {
        return Err(format!(
            "ngspice exited with status {:?}: {}",
            output.status.code(),
            combined.lines().take(8).collect::<Vec<_>>().join(" | ")
        ));
    }

    if let Some((step_count, traces)) = parse_ngspice_print_table(&combined) {
        notes.push(format!("Simulation executed with ngspice batch mode via `{binary}`."));
        Ok(SimulationResponse {
            status: "ok".to_string(),
            step_count,
            traces,
            notes,
        })
    } else {
        Err("ngspice ran but trace table was not found in output".to_string())
    }
}

fn run_internal_fallback(request: &SimulationRequest) -> SimulationResponse {
    let step_count = ((request.config.duration_s / request.config.time_step_s).ceil() as usize).max(1);

    let base_resistance = get_param_or_default(request, "resistance_ohm", 1_000.0).max(1e-9);
    let base_capacitance = get_param_or_default(request, "capacitance_f", 1e-6).max(1e-15);
    let supply_nodes = collect_supply_nodes(request);
    let signal_nodes = collect_signal_nodes(request, 12);

    let traces = signal_nodes
        .iter()
        .enumerate()
        .map(|(index, node)| {
            let layer_scale = node_depth_scale(node);
            let index_scale = 1.0 + index as f64 * 0.15;
            let tau = (base_resistance * base_capacitance * layer_scale * index_scale).max(1e-18);
            let is_supply_node = supply_nodes.contains(node) || is_supply_like_node(node);

            let mut samples = Vec::with_capacity(step_count);
            for i in 0..step_count {
                let t = i as f64 * request.config.time_step_s;
                let drive_voltage = source_drive_voltage_at_time(request, t);
                let voltage = if is_supply_node {
                    drive_voltage
                } else {
                    drive_voltage * (1.0 - (-t / tau).exp())
                };
                samples.push(voltage);
            }

            NodeTrace {
                node: node.clone(),
                samples,
            }
        })
        .collect();

    let mut notes = vec![
        "Computed using internal fallback node-based transient material approximation (RC envelope)."
            .to_string(),
        "DC sources are modeled as startup steps in transient mode to expose dynamic response.".to_string(),
        "Install ngspice console binary (ngspice_con on Windows) and keep it in PATH to use external SPICE simulation."
            .to_string(),
    ];

    if request
        .circuit
        .components
        .iter()
        .any(|component| matches!(component.kind, crate::sim::ir::ComponentKind::CurrentSource))
    {
        notes.push(
            "Internal fallback approximates current-source drive. Use ngspice backend for accurate current-source behavior."
                .to_string(),
        );
    }

    SimulationResponse {
        status: "ok".to_string(),
        step_count,
        traces,
        notes,
    }
}

pub fn simulate(request: &SimulationRequest) -> SimulationResponse {
    let validation = validate_circuit(request);
    if !validation.valid {
        return SimulationResponse {
            status: "failed".to_string(),
            step_count: 0,
            traces: Vec::new(),
            notes: validation
                .issues
                .iter()
                .map(|issue| format!("{}: {}", issue.code, issue.message))
                .collect(),
        };
    }

    match run_ngspice(request) {
        Ok(response) => response,
        Err(reason) => {
            let mut fallback = run_internal_fallback(request);
            fallback.notes.insert(
                0,
                format!(
                    "External SPICE backend unavailable, switched to internal fallback: {reason}"
                ),
            );
            fallback
        }
    }
}

#[cfg(test)]
mod tests {
    use super::{build_spice_netlist, run_internal_fallback, simulate};
    use crate::sim::ir::{
        CircuitInput, Component, ComponentKind, Parameter, SimulationConfig, SimulationRequest,
    };

    fn sample_request() -> SimulationRequest {
        SimulationRequest {
            circuit: CircuitInput {
                components: vec![
                    Component {
                        id: "R1".to_string(),
                        kind: ComponentKind::Resistor,
                        pins: vec!["n_in".to_string(), "n_mid".to_string()],
                        parameters: vec![Parameter {
                            name: "resistance_ohm".to_string(),
                            value: 1_000.0,
                            unit: Some("ohm".to_string()),
                        }],
                    },
                    Component {
                        id: "C1".to_string(),
                        kind: ComponentKind::Capacitor,
                        pins: vec!["n_mid".to_string(), "gnd".to_string()],
                        parameters: vec![Parameter {
                            name: "capacitance_f".to_string(),
                            value: 1e-6,
                            unit: Some("F".to_string()),
                        }],
                    },
                ],
                nets: vec![],
            },
            config: SimulationConfig {
                duration_s: 0.01,
                time_step_s: 0.0001,
                temperature_c: 25.0,
                supply_v: 3.3,
            },
        }
    }

    fn source_request(ac: bool) -> SimulationRequest {
        let mut source_parameters = vec![Parameter {
            name: "voltage_v".to_string(),
            value: 3.3,
            unit: Some("V".to_string()),
        }];

        if ac {
            source_parameters.push(Parameter {
                name: "ac_frequency_hz".to_string(),
                value: 50.0,
                unit: Some("Hz".to_string()),
            });
            source_parameters.push(Parameter {
                name: "ac_amplitude_v".to_string(),
                value: 3.3,
                unit: Some("V".to_string()),
            });
        }

        SimulationRequest {
            circuit: CircuitInput {
                components: vec![
                    Component {
                        id: "VSRC".to_string(),
                        kind: ComponentKind::VoltageSource,
                        pins: vec!["vin".to_string(), "gnd".to_string()],
                        parameters: source_parameters,
                    },
                    Component {
                        id: "R1".to_string(),
                        kind: ComponentKind::Resistor,
                        pins: vec!["vin".to_string(), "n_mid".to_string()],
                        parameters: vec![Parameter {
                            name: "resistance_ohm".to_string(),
                            value: 1_000.0,
                            unit: Some("ohm".to_string()),
                        }],
                    },
                    Component {
                        id: "C1".to_string(),
                        kind: ComponentKind::Capacitor,
                        pins: vec!["n_mid".to_string(), "gnd".to_string()],
                        parameters: vec![Parameter {
                            name: "capacitance_f".to_string(),
                            value: 1e-6,
                            unit: Some("F".to_string()),
                        }],
                    },
                ],
                nets: vec![],
            },
            config: SimulationConfig {
                duration_s: 0.01,
                time_step_s: 0.0001,
                temperature_c: 25.0,
                supply_v: 3.3,
            },
        }
    }

    #[test]
    fn analog_trace_is_monotonic_for_rc_charge() {
        let request = sample_request();
        let response = run_internal_fallback(&request);
        let analog = response.traces.first().expect("missing fallback trace");

        for pair in analog.samples.windows(2) {
            assert!(pair[1] >= pair[0], "analog trace should be monotonic non-decreasing");
        }
    }

    #[test]
    fn fallback_uses_circuit_node_names() {
        let request = sample_request();
        let response = run_internal_fallback(&request);
        let nodes: Vec<&str> = response.traces.iter().map(|trace| trace.node.as_str()).collect();

        assert!(
            nodes.iter().any(|node| *node == "n_in" || *node == "n_mid"),
            "expected fallback to preserve circuit-driven node names"
        );
        assert!(!nodes.iter().any(|node| *node == "analog_out" || *node == "digital_out"));
    }

    #[test]
    fn simulate_returns_finite_samples() {
        let request = sample_request();
        let response = simulate(&request);

        assert!(!response.traces.is_empty(), "expected at least one trace");
        for trace in &response.traces {
            assert!(trace.samples.iter().all(|sample| sample.is_finite()));
        }
    }

    #[test]
    fn spice_netlist_uses_startup_step_for_dc_source() {
        let request = source_request(false);
        let (netlist, notes) = build_spice_netlist(&request);

        assert!(netlist.contains("PWL(0 0"), "expected startup step PWL for DC source");
        assert!(
            notes
                .iter()
                .any(|note| note.contains("startup steps")),
            "expected startup-step note in netlist notes"
        );
    }

    #[test]
    fn spice_netlist_uses_sin_for_ac_source() {
        let request = source_request(true);
        let (netlist, _notes) = build_spice_netlist(&request);

        assert!(netlist.contains("SIN("), "expected SIN source for AC source");
        assert!(!netlist.contains("PWL(0 0"), "did not expect DC startup step for AC source");
    }
}
