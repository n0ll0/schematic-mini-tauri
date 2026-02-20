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

export type IcLayer = "OD" | "POLY" | "CONT" | "M1" | "V1" | "M2"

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
