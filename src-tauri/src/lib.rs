mod sim;

use sim::{
    optimize_routing as run_optimize_routing, parse_verilog_stub as run_parse_verilog_stub,
    parse_netlist_text as run_parse_netlist_text, simulate as run_simulation,
    validate_circuit as run_validation, ParseNetlistResponse, RoutingOptimizationRequest,
    RoutingOptimizationResponse, SimulationRequest, SimulationResponse, ValidationResponse,
    VerilogImportResponse,
};

#[tauri::command]
fn validate_circuit(request: SimulationRequest) -> ValidationResponse {
    run_validation(&request)
}

#[tauri::command]
fn simulate(request: SimulationRequest) -> SimulationResponse {
    run_simulation(&request)
}

#[tauri::command]
fn parse_verilog_stub(source: String) -> VerilogImportResponse {
    run_parse_verilog_stub(&source)
}

#[tauri::command]
fn parse_netlist_text(source: String) -> ParseNetlistResponse {
    run_parse_netlist_text(&source)
}

#[tauri::command]
fn optimize_routing(request: RoutingOptimizationRequest) -> RoutingOptimizationResponse {
    run_optimize_routing(&request)
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .invoke_handler(tauri::generate_handler![
            validate_circuit,
            simulate,
            parse_verilog_stub,
            parse_netlist_text,
            optimize_routing
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
