import { invoke } from "@tauri-apps/api/core"

import type {
  Component,
  SimulationRequest,
  SimulationResponse,
  ValidationIssue,
  ValidationResponse,
} from "@/types/simulation"

export type SimulationBackend = "tauri" | "browser-fallback"

export type SimulationExecution = {
  backend: SimulationBackend
  validation: ValidationResponse
  simulation: SimulationResponse
  fallbackReason: string | null
}

const MAX_BROWSER_STEPS = 200_000

function toErrorMessage(error: unknown) {
  if (error instanceof Error && error.message) return error.message
  if (typeof error === "string" && error.trim()) return error
  return String(error)
}

function hasTauriInvokeBridge() {
  if (typeof window === "undefined") return false

  const maybeWindow = window as Window & {
    __TAURI_INTERNALS__?: {
      invoke?: unknown
    }
  }

  return typeof maybeWindow.__TAURI_INTERNALS__?.invoke === "function"
}

function parameterValue(component: Component, name: string) {
  return component.parameters.find((parameter) => parameter.name === name)?.value
}

function getParamOrDefault(request: SimulationRequest, name: string, defaultValue: number) {
  for (const component of request.circuit.components) {
    const value = parameterValue(component, name)
    if (typeof value === "number" && Number.isFinite(value)) {
      return value
    }
  }

  return defaultValue
}

function sanitizeNodeName(node: string) {
  const trimmed = node.trim()
  if (!trimmed) return "n1"
  if (trimmed.toLowerCase() === "gnd" || trimmed === "0") return "0"
  return trimmed.replace(/[^a-zA-Z0-9_]/g, "_")
}

function isGroundNode(node: string) {
  return node === "0" || node.toLowerCase() === "gnd"
}

function isSupplyLikeNode(node: string) {
  const normalized = node.toLowerCase()
  return (
    normalized === "vin" ||
    normalized === "vdd" ||
    normalized === "vcc" ||
    normalized === "supply" ||
    normalized.startsWith("vin") ||
    normalized.startsWith("vdd") ||
    normalized.startsWith("vcc")
  )
}

function collectSupplyNodes(request: SimulationRequest) {
  const supplyNodes = new Set<string>()
  for (const component of request.circuit.components) {
    if (component.kind !== "VoltageSource") continue
    const first = sanitizeNodeName(component.pins[0] ?? "")
    const second = sanitizeNodeName(component.pins[1] ?? "")
    const preferred = !isGroundNode(first) ? first : second
    if (!isGroundNode(preferred)) {
      supplyNodes.add(preferred)
    }
  }
  return supplyNodes
}

function collectSignalNodes(request: SimulationRequest, limit = 12) {
  const nodes = new Set<string>()

  for (const component of request.circuit.components) {
    for (const pin of component.pins) {
      const node = sanitizeNodeName(pin)
      if (!isGroundNode(node)) {
        nodes.add(node)
      }

      if (nodes.size >= limit) {
        return [...nodes]
      }
    }
  }

  if (nodes.size === 0) {
    nodes.add("n1")
  }

  return [...nodes]
}

function nodeDepthScale(node: string) {
  const match = node.match(/(\d+)$/)
  if (!match) return 1
  const index = Number.parseInt(match[1], 10)
  if (!Number.isFinite(index)) return 1
  return 1 + index * 0.35
}

function findPrimarySource(request: SimulationRequest) {
  return request.circuit.components.find(
    (component) => component.kind === "VoltageSource" || component.kind === "CurrentSource",
  )
}

function sourceDriveVoltageAtTime(request: SimulationRequest, timeS: number) {
  const source = findPrimarySource(request)
  if (!source) return request.config.supplyV

  if (source.kind === "VoltageSource") {
    const acFrequency = parameterValue(source, "ac_frequency_hz")
    if (typeof acFrequency === "number" && acFrequency > 0) {
      const amplitude = Math.abs(
        parameterValue(source, "ac_amplitude_v") ?? parameterValue(source, "voltage_v") ?? request.config.supplyV,
      )
      const dcOffset = parameterValue(source, "dc_offset_v") ?? 0
      return dcOffset + amplitude * Math.sin(2 * Math.PI * acFrequency * timeS)
    }

    const dcValue = parameterValue(source, "voltage_v")
    const target = typeof dcValue === "number" && Number.isFinite(dcValue) ? dcValue : request.config.supplyV
    const rise = Math.max(1e-12, request.config.timeStepS, request.config.durationS * 0.01)
    if (timeS <= 0) return 0
    if (timeS < rise) return target * (timeS / rise)
    return target
  }

  const acFrequency = parameterValue(source, "ac_frequency_hz")
  if (typeof acFrequency === "number" && acFrequency > 0) {
    const amplitudeA = Math.abs(
      parameterValue(source, "ac_amplitude_a") ?? parameterValue(source, "current_a") ?? 1e-3,
    )
    const dcOffsetA = parameterValue(source, "dc_offset_a") ?? 0
    const current = dcOffsetA + amplitudeA * Math.sin(2 * Math.PI * acFrequency * timeS)
    const approxSupply = Math.max(0.1, request.config.supplyV)
    return current >= 0 ? approxSupply : -approxSupply
  }

  const targetCurrent = parameterValue(source, "current_a") ?? 1e-3
  const rise = Math.max(1e-12, request.config.timeStepS, request.config.durationS * 0.01)
  const rampedCurrent = timeS <= 0 ? 0 : timeS < rise ? targetCurrent * (timeS / rise) : targetCurrent
  const approxSupply = Math.max(0.1, request.config.supplyV)
  return rampedCurrent >= 0 ? approxSupply : -approxSupply
}

function validateCircuitFallback(request: SimulationRequest): ValidationResponse {
  const issues: ValidationIssue[] = []

  if (request.circuit.components.length === 0) {
    issues.push({
      severity: "error",
      code: "CIRCUIT_EMPTY",
      message: "Circuit must contain at least one component.",
      path: "circuit.components",
    })
  }

  if (!(request.config.durationS > 0) || !Number.isFinite(request.config.durationS)) {
    issues.push({
      severity: "error",
      code: "INVALID_DURATION",
      message: "durationS must be a finite value > 0.",
      path: "config.durationS",
    })
  }

  if (!(request.config.timeStepS > 0) || !Number.isFinite(request.config.timeStepS)) {
    issues.push({
      severity: "error",
      code: "INVALID_TIMESTEP",
      message: "timeStepS must be a finite value > 0.",
      path: "config.timeStepS",
    })
  }

  if (request.config.timeStepS > request.config.durationS) {
    issues.push({
      severity: "warning",
      code: "TIMESTEP_LARGE",
      message: "timeStepS is greater than durationS; simulation will produce a single sample.",
      path: "config.timeStepS",
    })
  }

  if (!(request.config.temperatureC >= -55 && request.config.temperatureC <= 150)) {
    issues.push({
      severity: "warning",
      code: "TEMP_OUT_OF_TYPICAL_RANGE",
      message: "temperatureC is outside the typical IC operating range [-55, 150].",
      path: "config.temperatureC",
    })
  }

  if (!(request.config.supplyV > 0) || !Number.isFinite(request.config.supplyV)) {
    issues.push({
      severity: "error",
      code: "INVALID_SUPPLY",
      message: "supplyV must be a finite value > 0.",
      path: "config.supplyV",
    })
  }

  request.circuit.components.forEach((component, index) => {
    if (!component.id.trim()) {
      issues.push({
        severity: "error",
        code: "COMPONENT_ID_EMPTY",
        message: "Component id cannot be empty.",
        path: `circuit.components[${index}].id`,
      })
    }

    if (component.pins.length === 0) {
      issues.push({
        severity: "error",
        code: "COMPONENT_NO_PINS",
        message: "Each component must expose at least one pin.",
        path: `circuit.components[${index}].pins`,
      })
    }

    component.parameters.forEach((parameter, paramIndex) => {
      if (!Number.isFinite(parameter.value)) {
        issues.push({
          severity: "error",
          code: "PARAM_NOT_FINITE",
          message: "Parameter value must be finite.",
          path: `circuit.components[${index}].parameters[${paramIndex}]`,
        })
      }
    })

    if (component.kind === "Resistor") {
      const resistance = parameterValue(component, "resistance_ohm")
      if (typeof resistance === "number") {
        if (!(resistance > 0)) {
          issues.push({
            severity: "error",
            code: "RESISTANCE_NON_POSITIVE",
            message: "Resistor resistance_ohm must be > 0.",
            path: `circuit.components[${index}].parameters`,
          })
        }
      } else {
        issues.push({
          severity: "warning",
          code: "RESISTOR_DEFAULT_ASSUMED",
          message: "Resistor missing resistance_ohm; solver will assume 1000 ohm.",
          path: `circuit.components[${index}].parameters`,
        })
      }
    }

    if (component.kind === "Capacitor") {
      const capacitance = parameterValue(component, "capacitance_f")
      if (typeof capacitance === "number" && !(capacitance > 0)) {
        issues.push({
          severity: "error",
          code: "CAP_NON_POSITIVE",
          message: "Capacitor capacitance_f must be > 0.",
          path: `circuit.components[${index}].parameters`,
        })
      }
    }

    if (component.kind === "VoltageSource" || component.kind === "CurrentSource") {
      if (component.pins.length < 2) {
        issues.push({
          severity: "error",
          code: "SOURCE_PIN_COUNT",
          message: "Voltage/current sources must have at least two pins (positive and negative).",
          path: `circuit.components[${index}].pins`,
        })
      }

      const acFrequency = parameterValue(component, "ac_frequency_hz")
      if (typeof acFrequency === "number" && !(acFrequency > 0)) {
        issues.push({
          severity: "error",
          code: "AC_FREQUENCY_NON_POSITIVE",
          message: "ac_frequency_hz must be > 0 for AC sine sources.",
          path: `circuit.components[${index}].parameters`,
        })
      }
    }
  })

  return {
    valid: !issues.some((issue) => issue.severity === "error"),
    issues,
  }
}

function simulationFromValidationErrors(validation: ValidationResponse): SimulationResponse {
  return {
    status: "failed",
    stepCount: 0,
    traces: [],
    notes: validation.issues.map((issue) => `${issue.code}: ${issue.message}`),
  }
}

function simulateFallback(
  request: SimulationRequest,
  validation: ValidationResponse,
  reason: string,
): SimulationResponse {
  if (!validation.valid) {
    return simulationFromValidationErrors(validation)
  }

  const rawStepCount = Math.ceil(request.config.durationS / request.config.timeStepS)
  const unclampedStepCount = Number.isFinite(rawStepCount) ? Math.max(1, rawStepCount) : 1
  const stepCount = Math.min(MAX_BROWSER_STEPS, unclampedStepCount)

  const baseResistance = Math.max(1e-9, getParamOrDefault(request, "resistance_ohm", 1_000.0))
  const baseCapacitance = Math.max(1e-15, getParamOrDefault(request, "capacitance_f", 1e-6))
  const supplyNodes = collectSupplyNodes(request)
  const signalNodes = collectSignalNodes(request)

  const traces = signalNodes.map((node, index) => {
    const layerScale = nodeDepthScale(node)
    const indexScale = 1 + index * 0.15
    const tau = Math.max(1e-18, baseResistance * baseCapacitance * layerScale * indexScale)
    const isSupplyNode = supplyNodes.has(node) || isSupplyLikeNode(node)

    const samples: number[] = []
    for (let i = 0; i < stepCount; i += 1) {
      const t = i * request.config.timeStepS
      const driveVoltage = sourceDriveVoltageAtTime(request, t)
      const voltage = isSupplyNode ? driveVoltage : driveVoltage * (1 - Math.exp(-t / tau))
      samples.push(voltage)
    }

    return { node, samples }
  })

  const notes = [
    `External simulation backend unavailable, switched to browser fallback: ${reason}`,
    "Computed using browser fallback node-based transient material approximation (RC envelope).",
    "DC sources are modeled as startup steps in transient mode to expose dynamic response.",
    "Launch the Tauri desktop app to use backend ngspice simulation when available.",
  ]

  if (request.circuit.components.some((component) => component.kind === "CurrentSource")) {
    notes.push(
      "Browser fallback approximates current-source drive. Use Tauri/ngspice backend for accurate current-source behavior.",
    )
  }

  if (stepCount !== unclampedStepCount) {
    notes.push(`Step count capped to ${MAX_BROWSER_STEPS.toLocaleString()} samples for browser performance.`)
  }

  return {
    status: "ok",
    stepCount,
    traces,
    notes,
  }
}

function normalizeValidation(
  value: ValidationResponse | null | undefined,
  request: SimulationRequest,
): ValidationResponse {
  if (!value || typeof value.valid !== "boolean" || !Array.isArray(value.issues)) {
    return validateCircuitFallback(request)
  }

  return value
}

function normalizeSimulation(value: SimulationResponse | null | undefined): SimulationResponse {
  if (!value || typeof value.status !== "string" || !Array.isArray(value.traces) || !Array.isArray(value.notes)) {
    return {
      status: "failed",
      stepCount: 0,
      traces: [],
      notes: ["Simulation backend returned an invalid payload."],
    }
  }

  return {
    status: value.status,
    stepCount:
      typeof value.stepCount === "number" && Number.isFinite(value.stepCount)
        ? Math.max(0, Math.round(value.stepCount))
        : 0,
    traces: value.traces,
    notes: value.notes,
  }
}

export async function executeSimulation(request: SimulationRequest): Promise<SimulationExecution> {
  if (!hasTauriInvokeBridge()) {
    const fallbackReason = "Tauri runtime bridge is not available in this browser session."
    const validation = validateCircuitFallback(request)
    const simulation = simulateFallback(request, validation, fallbackReason)
    return {
      backend: "browser-fallback",
      validation,
      simulation,
      fallbackReason,
    }
  }

  try {
    const validationResult = await invoke<ValidationResponse>("validate_circuit", { request })
    const simulationResult = await invoke<SimulationResponse>("simulate", { request })

    return {
      backend: "tauri",
      validation: normalizeValidation(validationResult, request),
      simulation: normalizeSimulation(simulationResult),
      fallbackReason: null,
    }
  } catch (error) {
    const fallbackReason = toErrorMessage(error)
    const validation = validateCircuitFallback(request)
    const simulation = simulateFallback(request, validation, fallbackReason)
    return {
      backend: "browser-fallback",
      validation,
      simulation,
      fallbackReason,
    }
  }
}