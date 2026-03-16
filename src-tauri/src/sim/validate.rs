use crate::sim::ir::{ComponentKind, SimulationRequest, ValidationIssue, ValidationResponse};

pub fn validate_circuit(request: &SimulationRequest) -> ValidationResponse {
    let mut issues: Vec<ValidationIssue> = Vec::new();

    if request.circuit.components.is_empty() {
        issues.push(ValidationIssue {
            severity: "error".to_string(),
            code: "CIRCUIT_EMPTY".to_string(),
            message: "Circuit must contain at least one component.".to_string(),
            path: "circuit.components".to_string(),
        });
    }

    if request.config.duration_s <= 0.0 || !request.config.duration_s.is_finite() {
        issues.push(ValidationIssue {
            severity: "error".to_string(),
            code: "INVALID_DURATION".to_string(),
            message: "durationS must be a finite value > 0.".to_string(),
            path: "config.durationS".to_string(),
        });
    }

    if request.config.time_step_s <= 0.0 || !request.config.time_step_s.is_finite() {
        issues.push(ValidationIssue {
            severity: "error".to_string(),
            code: "INVALID_TIMESTEP".to_string(),
            message: "timeStepS must be a finite value > 0.".to_string(),
            path: "config.timeStepS".to_string(),
        });
    }

    if request.config.time_step_s > request.config.duration_s {
        issues.push(ValidationIssue {
            severity: "warning".to_string(),
            code: "TIMESTEP_LARGE".to_string(),
            message: "timeStepS is greater than durationS; simulation will produce a single sample."
                .to_string(),
            path: "config.timeStepS".to_string(),
        });
    }

    if !(request.config.temperature_c >= -55.0 && request.config.temperature_c <= 150.0) {
        issues.push(ValidationIssue {
            severity: "warning".to_string(),
            code: "TEMP_OUT_OF_TYPICAL_RANGE".to_string(),
            message: "temperatureC is outside the typical IC operating range [-55, 150]."
                .to_string(),
            path: "config.temperatureC".to_string(),
        });
    }

    if request.config.supply_v <= 0.0 || !request.config.supply_v.is_finite() {
        issues.push(ValidationIssue {
            severity: "error".to_string(),
            code: "INVALID_SUPPLY".to_string(),
            message: "supplyV must be a finite value > 0.".to_string(),
            path: "config.supplyV".to_string(),
        });
    }

    for (index, component) in request.circuit.components.iter().enumerate() {
        if component.id.trim().is_empty() {
            issues.push(ValidationIssue {
                severity: "error".to_string(),
                code: "COMPONENT_ID_EMPTY".to_string(),
                message: "Component id cannot be empty.".to_string(),
                path: format!("circuit.components[{index}].id"),
            });
        }

        if component.pins.is_empty() {
            issues.push(ValidationIssue {
                severity: "error".to_string(),
                code: "COMPONENT_NO_PINS".to_string(),
                message: "Each component must expose at least one pin.".to_string(),
                path: format!("circuit.components[{index}].pins"),
            });
        }

        for (param_index, param) in component.parameters.iter().enumerate() {
            if !param.value.is_finite() {
                issues.push(ValidationIssue {
                    severity: "error".to_string(),
                    code: "PARAM_NOT_FINITE".to_string(),
                    message: "Parameter value must be finite.".to_string(),
                    path: format!("circuit.components[{index}].parameters[{param_index}]"),
                });
            }
        }

        match component.kind {
            ComponentKind::Resistor => {
                if let Some(r) = component.parameters.iter().find(|p| p.name == "resistance_ohm") {
                    if r.value <= 0.0 {
                        issues.push(ValidationIssue {
                            severity: "error".to_string(),
                            code: "RESISTANCE_NON_POSITIVE".to_string(),
                            message: "Resistor resistance_ohm must be > 0.".to_string(),
                            path: format!("circuit.components[{index}].parameters"),
                        });
                    }
                } else {
                    issues.push(ValidationIssue {
                        severity: "warning".to_string(),
                        code: "RESISTOR_DEFAULT_ASSUMED".to_string(),
                        message: "Resistor missing resistance_ohm; solver will assume 1000 ohm."
                            .to_string(),
                        path: format!("circuit.components[{index}].parameters"),
                    });
                }
            }
            ComponentKind::Capacitor => {
                if let Some(c) = component.parameters.iter().find(|p| p.name == "capacitance_f") {
                    if c.value <= 0.0 {
                        issues.push(ValidationIssue {
                            severity: "error".to_string(),
                            code: "CAP_NON_POSITIVE".to_string(),
                            message: "Capacitor capacitance_f must be > 0.".to_string(),
                            path: format!("circuit.components[{index}].parameters"),
                        });
                    }
                }
            }
            ComponentKind::VoltageSource | ComponentKind::CurrentSource => {
                if component.pins.len() < 2 {
                    issues.push(ValidationIssue {
                        severity: "error".to_string(),
                        code: "SOURCE_PIN_COUNT".to_string(),
                        message: "Voltage/current sources must have at least two pins (positive and negative)."
                            .to_string(),
                        path: format!("circuit.components[{index}].pins"),
                    });
                }

                if let Some(freq) = component.parameters.iter().find(|p| p.name == "ac_frequency_hz") {
                    if freq.value <= 0.0 {
                        issues.push(ValidationIssue {
                            severity: "error".to_string(),
                            code: "AC_FREQUENCY_NON_POSITIVE".to_string(),
                            message: "ac_frequency_hz must be > 0 for AC sine sources.".to_string(),
                            path: format!("circuit.components[{index}].parameters"),
                        });
                    }
                }
            }
            _ => {}
        }
    }

    ValidationResponse {
        valid: !issues.iter().any(|issue| issue.severity == "error"),
        issues,
    }
}
