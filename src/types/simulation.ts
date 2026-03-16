export type Parameter = {
  name: string
  value: number
  unit?: string | null
}

export type ComponentKind =
  | "Resistor"
  | "Capacitor"
  | "Inductor"
  | "VoltageSource"
  | "CurrentSource"
  | "DigitalInput"
  | "NotGate"
  | "AndGate"
  | "OrGate"

export type Component = {
  id: string
  kind: ComponentKind
  pins: string[]
  parameters: Parameter[]
}

export type Net = {
  id: string
  nodes: string[]
}

export type CircuitInput = {
  components: Component[]
  nets: Net[]
}

export type SimulationConfig = {
  durationS: number
  timeStepS: number
  temperatureC: number
  supplyV: number
}

export type SimulationRequest = {
  circuit: CircuitInput
  config: SimulationConfig
}

export type ValidationIssue = {
  severity: "error" | "warning" | "info" | string
  code: string
  message: string
  path: string
}

export type ValidationResponse = {
  valid: boolean
  issues: ValidationIssue[]
}

export type NodeTrace = {
  node: string
  samples: number[]
}

export type SimulationResponse = {
  status: "ok" | "failed" | string
  stepCount: number
  traces: NodeTrace[]
  notes: string[]
}

export type VerilogImportResponse = {
  moduleName: string | null
  ports: string[]
  diagnostics: string[]
  supportedConstructs: string[]
}

export type ParseDiagnostic = {
  severity: "error" | "warning" | "info" | string
  code: string
  message: string
  line: number
}

export type ParseNetlistResponse = {
  request: SimulationRequest
  diagnostics: ParseDiagnostic[]
  hasErrors: boolean
}

export type RoutingOptimizationRequest = {
  circuit: CircuitInput
  objective?: string
}

export type RoutingOptimizationResponse = {
  objective: string
  scoreBefore: number
  scoreAfter: number
  notes: string[]
}

export type IcLayer =
  | "P_SUB"   // P-type bulk substrate (bottom-most layer)
  | "N_SUB"   // N-well / N-type substrate region
  | "STI"     // Shallow Trench Isolation – oxide trench isolating active areas
  | "OD"      // Active / diffusion region (source-drain implants)
  | "POLY"    // Polysilicon gate (crosses OD to define channel)
  | "RES"     // Dedicated resistive poly/diffusion for integrated resistors
  | "CAP"     // Capacitor plate layer (MIM cap, poly-poly cap)
  | "CONT"    // Contact cut (OD/POLY to first routing layer or LI)
  | "LI"      // Local interconnect (sky130-specific routing between CONT and M1)
  | "M1"      // Metal 1 – first routing layer
  | "V1"      // Via 1 – plug connecting Metal 1 to Metal 2
  | "M2"      // Metal 2 – second routing layer
  | "V2"      // Via 2 – plug connecting Metal 2 to Metal 3
  | "M3"      // Metal 3 – third routing layer
  | "V3"      // Via 3 – plug connecting Metal 3 to Metal 4
  | "M4"      // Metal 4 – fourth routing layer
  | "V4"      // Via 4 – plug connecting Metal 4 to Metal 5
  | "M5"      // Metal 5 – top metal, thick for power grids / redistribution

export type IcRectShape = {
  id: string
  layer: IcLayer
  x: number
  y: number
  width: number
  height: number
}

export type IcLayout = {
  activeLayer: IcLayer
  shapes: IcRectShape[]
}
