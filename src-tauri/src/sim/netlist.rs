use crate::sim::ir::{
    CircuitInput, Component, ComponentKind, Net, Parameter, ParseDiagnostic, ParseNetlistResponse,
    SimulationConfig, SimulationRequest,
};

fn parse_component_kind(raw: &str) -> Option<ComponentKind> {
    match raw {
        "Resistor" | "resistor" => Some(ComponentKind::Resistor),
        "Capacitor" | "capacitor" => Some(ComponentKind::Capacitor),
        "Inductor" | "inductor" => Some(ComponentKind::Inductor),
        "VoltageSource" | "voltageSource" => Some(ComponentKind::VoltageSource),
        "CurrentSource" | "currentSource" => Some(ComponentKind::CurrentSource),
        "DigitalInput" | "digitalInput" => Some(ComponentKind::DigitalInput),
        "NotGate" | "notGate" => Some(ComponentKind::NotGate),
        "AndGate" | "andGate" => Some(ComponentKind::AndGate),
        "OrGate" | "orGate" => Some(ComponentKind::OrGate),
        _ => None,
    }
}

fn push_error(diagnostics: &mut Vec<ParseDiagnostic>, line: usize, code: &str, message: &str) {
    diagnostics.push(ParseDiagnostic {
        severity: "error".to_string(),
        code: code.to_string(),
        message: message.to_string(),
        line,
    });
}

fn push_warning(diagnostics: &mut Vec<ParseDiagnostic>, line: usize, code: &str, message: &str) {
    diagnostics.push(ParseDiagnostic {
        severity: "warning".to_string(),
        code: code.to_string(),
        message: message.to_string(),
        line,
    });
}

pub fn parse_netlist_text(source: &str) -> ParseNetlistResponse {
    let mut diagnostics: Vec<ParseDiagnostic> = Vec::new();
    let mut components: Vec<Component> = Vec::new();
    let mut nets: Vec<Net> = Vec::new();
    let mut config = SimulationConfig {
        duration_s: 0.01,
        time_step_s: 0.0001,
        temperature_c: 25.0,
        supply_v: 3.3,
    };

    for (index, raw_line) in source.lines().enumerate() {
        let line_no = index + 1;
        let line = raw_line.trim();

        if line.is_empty() || line.starts_with('#') || line.starts_with("//") {
            continue;
        }

        if line.starts_with(".config ") {
            let payload = line.trim_start_matches(".config ").trim();
            if let Some((key, raw_value)) = payload.split_once('=') {
                let key = key.trim();
                let numeric = raw_value.trim().parse::<f64>();
                let Ok(value) = numeric else {
                    push_error(
                        &mut diagnostics,
                        line_no,
                        "CONFIG_VALUE_NOT_NUMERIC",
                        "Config value must be numeric.",
                    );
                    continue;
                };

                match key {
                    "durationS" => config.duration_s = value,
                    "timeStepS" => config.time_step_s = value,
                    "temperatureC" => config.temperature_c = value,
                    "supplyV" => config.supply_v = value,
                    _ => push_warning(
                        &mut diagnostics,
                        line_no,
                        "UNKNOWN_CONFIG_KEY",
                        "Unknown config key ignored.",
                    ),
                }
            } else {
                push_error(
                    &mut diagnostics,
                    line_no,
                    "CONFIG_FORMAT",
                    "Config must be `.config key=value`.",
                );
            }
            continue;
        }

        if line.starts_with(".net ") {
            let tokens: Vec<&str> = line.split_whitespace().collect();
            if tokens.len() < 3 {
                push_error(
                    &mut diagnostics,
                    line_no,
                    "NET_FORMAT",
                    "Net line must be `.net <id> <node1> [node2...]`.",
                );
                continue;
            }

            nets.push(Net {
                id: tokens[1].to_string(),
                nodes: tokens[2..].iter().map(|token| token.to_string()).collect(),
            });
            continue;
        }

        let tokens: Vec<&str> = line.split_whitespace().collect();
        if tokens.len() < 3 {
            push_error(
                &mut diagnostics,
                line_no,
                "COMPONENT_FORMAT",
                "Component line must be `<id> <kind> <pins...> [param=value...]`.",
            );
            continue;
        }

        let id = tokens[0].to_string();
        let kind_raw = tokens[1];
        let Some(kind) = parse_component_kind(kind_raw) else {
            push_error(
                &mut diagnostics,
                line_no,
                "UNKNOWN_COMPONENT_KIND",
                "Unsupported component kind.",
            );
            continue;
        };

        let mut pins: Vec<String> = Vec::new();
        let mut parameters: Vec<Parameter> = Vec::new();

        for token in tokens.iter().skip(2) {
            if let Some((name, raw_value)) = token.split_once('=') {
                let Ok(value) = raw_value.parse::<f64>() else {
                    push_error(
                        &mut diagnostics,
                        line_no,
                        "PARAM_NOT_NUMERIC",
                        "Parameter value must be numeric.",
                    );
                    continue;
                };

                parameters.push(Parameter {
                    name: name.to_string(),
                    value,
                    unit: None,
                });
            } else {
                pins.push(token.to_string());
            }
        }

        if pins.is_empty() {
            push_error(
                &mut diagnostics,
                line_no,
                "COMPONENT_NO_PINS",
                "Component must include at least one pin.",
            );
            continue;
        }

        components.push(Component {
            id,
            kind,
            pins,
            parameters,
        });
    }

    let request = SimulationRequest {
        circuit: CircuitInput { components, nets },
        config,
    };

    ParseNetlistResponse {
        request,
        has_errors: diagnostics.iter().any(|diagnostic| diagnostic.severity == "error"),
        diagnostics,
    }
}

#[cfg(test)]
mod tests {
    use super::parse_netlist_text;

    #[test]
    fn parses_valid_netlist() {
        let source = "R1 Resistor n1 n2 resistance_ohm=1000\nC1 Capacitor n2 gnd capacitance_f=0.000001\n.net net1 R1:n1 C1:n2\n.config supplyV=5.0";
        let parsed = parse_netlist_text(source);

        assert!(!parsed.has_errors);
        assert_eq!(parsed.request.circuit.components.len(), 2);
        assert_eq!(parsed.request.circuit.nets.len(), 1);
        assert_eq!(parsed.request.config.supply_v, 5.0);
    }

    #[test]
    fn reports_unknown_component_kind() {
        let source = "X1 FluxCapacitor p1 p2 rating=1";
        let parsed = parse_netlist_text(source);

        assert!(parsed.has_errors);
        assert!(parsed
            .diagnostics
            .iter()
            .any(|d| d.code == "UNKNOWN_COMPONENT_KIND"));
    }
}
