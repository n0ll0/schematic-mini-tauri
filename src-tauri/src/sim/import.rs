use crate::sim::ir::VerilogImportResponse;

pub fn parse_verilog_stub(source: &str) -> VerilogImportResponse {
    let mut diagnostics = Vec::new();
    let mut module_name: Option<String> = None;
    let mut ports: Vec<String> = Vec::new();

    for line in source.lines() {
        let trimmed = line.trim();

        if trimmed.starts_with("module ") {
            let rest = trimmed.trim_start_matches("module ").trim();
            let name = rest
                .split(|c: char| c == '(' || c.is_whitespace() || c == ';')
                .next()
                .unwrap_or_default()
                .trim();

            if !name.is_empty() {
                module_name = Some(name.to_string());
            }

            if let (Some(open), Some(close)) = (trimmed.find('('), trimmed.rfind(')')) {
                if close > open {
                    let inner = &trimmed[(open + 1)..close];
                    ports = inner
                        .split(',')
                        .map(|s| s.trim().trim_start_matches("input ").trim_start_matches("output ").trim_start_matches("wire ").to_string())
                        .filter(|s| !s.is_empty())
                        .collect();
                }
            }

            break;
        }
    }

    if module_name.is_none() {
        diagnostics.push("No `module` declaration found in provided Verilog source.".to_string());
    }

    diagnostics.push(
        "Importer currently supports module header extraction only (MVP stub).".to_string(),
    );

    VerilogImportResponse {
        module_name,
        ports,
        diagnostics,
        supported_constructs: vec!["module declaration".to_string(), "port list parsing".to_string()],
    }
}
