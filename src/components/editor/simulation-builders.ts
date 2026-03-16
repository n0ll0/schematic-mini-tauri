import type {
  Component,
  ComponentKind,
  IcLayer,
  SimulationRequest,
} from "@/types/simulation"
import type { IcDesign, PcbDesign } from "./layout-model"
import { pcbMaterialResistivity } from "./layout-model"

export type SimulationExcitationKind = "VoltageSource" | "CurrentSource"
export type SimulationExcitationMode = "dc" | "ac-sine"

export type SimulationExcitationSpec = {
  kind: SimulationExcitationKind
  mode: SimulationExcitationMode
  value: number
  positiveNode: string
  negativeNode: string
  frequencyHz?: number
  dcOffset?: number
}

const IC_LAYER_RSQ: Record<IcLayer, number> = {
  P_SUB: 220,    // Ω/□  – lightly-doped bulk silicon
  N_SUB: 180,    //        n-well sheet resistance
  STI:   1e9,    //        oxide – essentially insulator (no conduction)
  OD:    120,    //        diffusion (moderate doping)
  POLY:  25,     //        polysilicon gate ~25 Ω/□
  RES:   320,    //        poly/diff resistor (~320 Ω/□ high-sheet)
  CAP:   6,      //        capacitor top plate (low resistance path)
  CONT:  0.8,    //        contact plug (tungsten) – very low
  LI:    12,     //        local interconnect (aluminium, ~12 Ω/□)
  M1:    0.09,   //        metal 1 (copper) ~90 mΩ/□ at ~530 nm thick
  V1:    0.4,    //        via 1 (tungsten plug)
  M2:    0.05,   //        metal 2 (thicker copper) ~50 mΩ/□
  V2:    0.35,   //        via 2
  M3:    0.04,   //        metal 3
  V3:    0.30,   //        via 3
  M4:    0.03,   //        metal 4 (even thicker)
  V4:    0.25,   //        via 4
  M5:    0.02,   //        metal 5 – top thick metal, ~1.26 µm, very low RSQ
}

const IC_LAYER_CAP_DENSITY: Record<IcLayer, number> = {
  P_SUB: 0.70e-15,   // F/µm²  – junction cap substrate
  N_SUB: 0.90e-15,   //           n-well junction
  STI:   0.05e-15,   //           field oxide (almost no cap, very thick)
  OD:    1.80e-15,   //           source/drain diffusion cap
  POLY:  1.20e-15,   //           gate-to-sub fringe
  RES:   0.45e-15,   //           resistor body
  CAP:   3.80e-15,   //           MIM / poly-poly cap (intentional)
  CONT:  0.20e-15,   //           contact plug parasitic
  LI:    0.55e-15,   //           local interconnect to substrate
  M1:    0.90e-15,   //           metal 1 to substrate (interlayer)
  V1:    0.15e-15,   //           via 1 parasitic
  M2:    0.60e-15,   //           metal 2 to m1 interlayer
  V2:    0.12e-15,   //           via 2 parasitic
  M3:    0.45e-15,   //           metal 3 interlayer
  V3:    0.10e-15,   //           via 3 parasitic
  M4:    0.35e-15,   //           metal 4 interlayer
  V4:    0.08e-15,   //           via 4 parasitic
  M5:    0.25e-15,   //           top metal (thick, lower interlayer cap)
}

const GROUND_NAME_PATTERN = /^(gnd|vss|agnd|dgnd|pgnd|0)$/i
const SUPPLY_NAME_PATTERN = /^(vin|vdd|vcc|vpwr|pwr|in|vbat|3v3|5v)$/i

function buildComponent(
  id: string,
  kind: ComponentKind,
  pins: string[],
  parameters: { name: string; value: number; unit?: string }[] = [],
): Component {
  return {
    id,
    kind,
    pins,
    parameters: parameters.map((p) => ({
      name: p.name,
      value: p.value,
      unit: p.unit ?? null,
    })),
  }
}

function normalizeExcitationNode(raw: string | undefined, fallback: string) {
  const trimmed = raw?.trim()
  return trimmed && trimmed.length > 0 ? trimmed : fallback
}

function buildExcitationComponent(
  defaultVoltageV: number,
  fallbackPositiveNode: string,
  fallbackNegativeNode: string,
  excitation?: Partial<SimulationExcitationSpec>,
) {
  const kind: SimulationExcitationKind =
    excitation?.kind === "CurrentSource" ? "CurrentSource" : "VoltageSource"
  const mode: SimulationExcitationMode = excitation?.mode === "ac-sine" ? "ac-sine" : "dc"

  const positiveNode = normalizeExcitationNode(excitation?.positiveNode, fallbackPositiveNode)
  const negativeNode = normalizeExcitationNode(excitation?.negativeNode, fallbackNegativeNode)

  const rawValue =
    typeof excitation?.value === "number" && Number.isFinite(excitation.value)
      ? excitation.value
      : defaultVoltageV
  const value = Math.abs(rawValue)

  const frequencyHz =
    typeof excitation?.frequencyHz === "number" && Number.isFinite(excitation.frequencyHz)
      ? Math.max(0.001, Math.abs(excitation.frequencyHz))
      : 50

  const dcOffset =
    typeof excitation?.dcOffset === "number" && Number.isFinite(excitation.dcOffset)
      ? excitation.dcOffset
      : 0

  let parameters: { name: string; value: number; unit?: string }[]

  if (kind === "VoltageSource") {
    parameters =
      mode === "ac-sine"
        ? [
            { name: "dc_offset_v", value: dcOffset, unit: "V" },
            { name: "ac_amplitude_v", value, unit: "V" },
            { name: "ac_frequency_hz", value: frequencyHz, unit: "Hz" },
          ]
        : [{ name: "voltage_v", value, unit: "V" }]
  } else {
    parameters =
      mode === "ac-sine"
        ? [
            { name: "dc_offset_a", value: dcOffset, unit: "A" },
            { name: "ac_amplitude_a", value, unit: "A" },
            { name: "ac_frequency_hz", value: frequencyHz, unit: "Hz" },
          ]
        : [{ name: "current_a", value, unit: "A" }]
  }

  const supplyV =
    kind === "VoltageSource"
      ? mode === "ac-sine"
        ? Math.max(0.1, Math.abs(dcOffset) + value)
        : Math.max(0.1, value || defaultVoltageV)
      : Math.max(0.1, defaultVoltageV)

  return {
    positiveNode,
    negativeNode,
    supplyV,
    component: buildComponent(kind === "VoltageSource" ? "VSRC" : "ISRC", kind, [positiveNode, negativeNode], parameters),
  }
}

function componentParameter(component: Component, name: string) {
  return component.parameters.find((parameter) => parameter.name === name)?.value
}

function sanitizeSpiceNodeName(node: string) {
  const trimmed = node.trim()
  if (!trimmed) return "n1"
  if (trimmed === "0" || trimmed.toLowerCase() === "gnd") return "0"
  return trimmed.replace(/[^a-zA-Z0-9_]/g, "_")
}

function normalizePadName(padName: string) {
  return padName.trim().toLowerCase()
}

function chooseSupplyPadName(pads: string[]) {
  const match = pads.find((pad) => SUPPLY_NAME_PATTERN.test(pad.trim()))
  if (match) return match
  return pads[0] ?? "1"
}

function chooseGroundPadName(pads: string[]) {
  const match = pads.find((pad) => GROUND_NAME_PATTERN.test(pad.trim()))
  if (match) return match
  return pads[pads.length - 1] ?? pads[0] ?? "1"
}

function getPadNodeByPinName(
  padNodeByName: Map<string, string>,
  pinName: string,
) {
  const direct = padNodeByName.get(pinName)
  if (direct) return direct

  const normalizedPin = normalizePadName(pinName)
  for (const [padName, node] of padNodeByName) {
    if (normalizePadName(padName) === normalizedPin) {
      return node
    }
  }

  return null
}

export function inferExcitationFromRequest(
  request: SimulationRequest,
): Partial<SimulationExcitationSpec> {
  const source = request.circuit.components.find(
    (component) => component.kind === "VoltageSource" || component.kind === "CurrentSource",
  )

  if (!source) {
    return {}
  }

  const positiveNode = source.pins[0] ?? "vin"
  const negativeNode = source.pins[1] ?? "gnd"

  if (source.kind === "VoltageSource") {
    const acFrequency = componentParameter(source, "ac_frequency_hz")
    if (typeof acFrequency === "number" && Number.isFinite(acFrequency) && acFrequency > 0) {
      return {
        kind: "VoltageSource",
        mode: "ac-sine",
        value: Math.abs(
          componentParameter(source, "ac_amplitude_v") ??
            componentParameter(source, "voltage_v") ??
            request.config.supplyV,
        ),
        positiveNode,
        negativeNode,
        frequencyHz: Math.abs(acFrequency),
        dcOffset: componentParameter(source, "dc_offset_v") ?? 0,
      }
    }

    return {
      kind: "VoltageSource",
      mode: "dc",
      value: Math.abs(componentParameter(source, "voltage_v") ?? request.config.supplyV),
      positiveNode,
      negativeNode,
    }
  }

  const acFrequency = componentParameter(source, "ac_frequency_hz")
  if (typeof acFrequency === "number" && Number.isFinite(acFrequency) && acFrequency > 0) {
    return {
      kind: "CurrentSource",
      mode: "ac-sine",
      value: Math.abs(
        componentParameter(source, "ac_amplitude_a") ??
          componentParameter(source, "current_a") ??
          0.001,
      ),
      positiveNode,
      negativeNode,
      frequencyHz: Math.abs(acFrequency),
      dcOffset: componentParameter(source, "dc_offset_a") ?? 0,
    }
  }

  return {
    kind: "CurrentSource",
    mode: "dc",
    value: Math.abs(componentParameter(source, "current_a") ?? 0.001),
    positiveNode,
    negativeNode,
  }
}

function routeLengthMm(points: { xMm: number; yMm: number }[]) {
  if (points.length < 2) return 0
  let total = 0
  for (let i = 1; i < points.length; i += 1) {
    const dx = points[i].xMm - points[i - 1].xMm
    const dy = points[i].yMm - points[i - 1].yMm
    total += Math.hypot(dx, dy)
  }
  return total
}

export function buildSimulationFromPcb(
  design: PcbDesign,
  excitation?: Partial<SimulationExcitationSpec>,
): SimulationRequest {
  const source = buildExcitationComponent(3.3, "vin", "gnd", excitation)
  const components: Component[] = [source.component]

  const rhoScale = pcbMaterialResistivity[design.board.material]
  const copperThicknessM = 35e-6

  design.routes.forEach((route, index) => {
    const lengthMm = routeLengthMm(route.points)
    const widthM = Math.max(0.05, route.widthMm) * 1e-3
    const lengthM = lengthMm * 1e-3

    const resistance = Math.max(0.01, (1.68e-8 * rhoScale * lengthM) / (widthM * copperThicknessM))
    const areaM2 = lengthM * widthM
    const capacitance = Math.max(1e-15, (8.854e-12 * 4.1 * areaM2) / 1.2e-4)

    const node = `pcb_n_${index + 1}`
    const prev = index === 0 ? source.positiveNode : `pcb_n_${index}`

    components.push(
      buildComponent(`RP${index + 1}`, "Resistor", [prev, node], [
        { name: "resistance_ohm", value: resistance, unit: "ohm" },
      ]),
    )

    components.push(
      buildComponent(`CP${index + 1}`, "Capacitor", [node, source.negativeNode], [
        { name: "capacitance_f", value: capacitance, unit: "F" },
      ]),
    )
  })

  if (design.routes.length === 0) {
    components.push(
      buildComponent("RP0", "Resistor", [source.positiveNode, "pcb_n_1"], [{ name: "resistance_ohm", value: 20, unit: "ohm" }]),
      buildComponent("CP0", "Capacitor", ["pcb_n_1", source.negativeNode], [{ name: "capacitance_f", value: 40e-12, unit: "F" }]),
    )
  }

  return {
    circuit: {
      components,
      nets: [],
    },
    config: {
      durationS: 2e-6,
      timeStepS: 5e-9,
      temperatureC: 25,
      supplyV: source.supplyV,
    },
  }
}

export function buildSimulationFromIc(
  design: IcDesign,
  excitation?: Partial<SimulationExcitationSpec>,
): SimulationRequest {
  const source = buildExcitationComponent(1.2, "vin", "gnd", excitation)
  const components: Component[] = [source.component]

  design.shapes.forEach((shape, index) => {
    const areaUm2 = shape.widthUm * shape.heightUm
    const squares = Math.max(0.2, shape.widthUm / Math.max(1, shape.heightUm))

    const resistance = Math.max(0.01, IC_LAYER_RSQ[shape.layer] * squares)
    const capacitance = Math.max(1e-18, IC_LAYER_CAP_DENSITY[shape.layer] * areaUm2)

    const node = `ic_n_${index + 1}`
    const prev = index === 0 ? source.positiveNode : `ic_n_${index}`

    components.push(
      buildComponent(`RI${index + 1}`, "Resistor", [prev, node], [
        { name: "resistance_ohm", value: resistance, unit: "ohm" },
      ]),
      buildComponent(`CI${index + 1}`, "Capacitor", [node, source.negativeNode], [
        { name: "capacitance_f", value: capacitance, unit: "F" },
      ]),
    )
  })

  if (design.shapes.length === 0) {
    components.push(
      buildComponent("RI0", "Resistor", [source.positiveNode, "ic_n_1"], [{ name: "resistance_ohm", value: 100, unit: "ohm" }]),
      buildComponent("CI0", "Capacitor", ["ic_n_1", source.negativeNode], [{ name: "capacitance_f", value: 5e-15, unit: "F" }]),
    )
  }

  return {
    circuit: {
      components,
      nets: [],
    },
    config: {
      durationS: 100e-9,
      timeStepS: 0.5e-9,
      temperatureC: 25,
      supplyV: source.supplyV,
    },
  }
}

function appendIcSubcircuitForFootprint(
  footprintId: string,
  design: IcDesign,
  supplyNode: string,
  groundNode: string,
  padNodeByName: Map<string, string>,
): Component[] {
  const safeFootprintId = sanitizeSpiceNodeName(footprintId || "IC")
  const components: Component[] = []
  const shapeNodes: string[] = []

  design.shapes.forEach((shape, index) => {
    const areaUm2 = shape.widthUm * shape.heightUm
    const squares = Math.max(0.2, shape.widthUm / Math.max(1, shape.heightUm))
    const resistance = Math.max(0.01, (IC_LAYER_RSQ[shape.layer] ?? 1) * squares)
    const capacitance = Math.max(1e-18, (IC_LAYER_CAP_DENSITY[shape.layer] ?? 1e-15) * areaUm2)

    const node = sanitizeSpiceNodeName(`${safeFootprintId}_IC_N_${index + 1}`)
    const prev = index === 0 ? supplyNode : shapeNodes[index - 1]
    shapeNodes.push(node)

    components.push(
      buildComponent(`RI_${safeFootprintId}_${index + 1}`, "Resistor", [prev, node], [
        { name: "resistance_ohm", value: resistance, unit: "ohm" },
      ]),
      buildComponent(`CI_${safeFootprintId}_${index + 1}`, "Capacitor", [node, groundNode], [
        { name: "capacitance_f", value: capacitance, unit: "F" },
      ]),
    )
  })

  if (shapeNodes.length === 0) {
    const node = sanitizeSpiceNodeName(`${safeFootprintId}_IC_N_1`)
    shapeNodes.push(node)
    components.push(
      buildComponent(`RI_${safeFootprintId}_0`, "Resistor", [supplyNode, node], [
        { name: "resistance_ohm", value: 100, unit: "ohm" },
      ]),
      buildComponent(`CI_${safeFootprintId}_0`, "Capacitor", [node, groundNode], [
        { name: "capacitance_f", value: 5e-15, unit: "F" },
      ]),
    )
  }

  const widthUm = Math.max(1, design.area.widthUm)

  design.pins.forEach((pin, index) => {
    const padNode =
      getPadNodeByPinName(padNodeByName, pin.name) ??
      sanitizeSpiceNodeName(`${safeFootprintId}_PIN_${pin.name || index + 1}`)

    const xNorm = Math.max(0, Math.min(0.999999, pin.xUm / widthUm))
    const chainIndex = Math.min(shapeNodes.length - 1, Math.floor(xNorm * shapeNodes.length))
    const targetNode =
      pin.side === "bottom" && shapeNodes.length > 1
        ? shapeNodes[Math.max(0, shapeNodes.length - 1 - chainIndex)]
        : shapeNodes[chainIndex]

    components.push(
      buildComponent(`RIBRG_${safeFootprintId}_${index + 1}`, "Resistor", [padNode, targetNode], [
        { name: "resistance_ohm", value: 0.12, unit: "ohm" },
      ]),
      buildComponent(`CIBRG_${safeFootprintId}_${index + 1}`, "Capacitor", [padNode, groundNode], [
        { name: "capacitance_f", value: 25e-15, unit: "F" },
      ]),
    )
  })

  design.labels.forEach((label, index) => {
    const labelNode = sanitizeSpiceNodeName(label.text)
    if (!labelNode || labelNode === "0") return

    const xNorm = Math.max(0, Math.min(0.999999, label.xUm / widthUm))
    const chainIndex = Math.min(shapeNodes.length - 1, Math.floor(xNorm * shapeNodes.length))
    const targetNode = shapeNodes[chainIndex]

    components.push(
      buildComponent(`RILBL_${safeFootprintId}_${index + 1}`, "Resistor", [labelNode, targetNode], [
        { name: "resistance_ohm", value: 0.08, unit: "ohm" },
      ]),
    )
  })

  return components
}

export function buildSimulationFromUnifiedDesign(
  pcbDesign: PcbDesign,
  icDesignByFootprint: Record<string, IcDesign>,
  excitation?: Partial<SimulationExcitationSpec>,
): SimulationRequest {
  const source = buildExcitationComponent(3.3, "vin", "gnd", excitation)
  const components: Component[] = [source.component]

  const rhoScale = pcbMaterialResistivity[pcbDesign.board.material]
  const copperThicknessM = 35e-6

  pcbDesign.routes.forEach((route, index) => {
    const lengthMm = routeLengthMm(route.points)
    const widthM = Math.max(0.05, route.widthMm) * 1e-3
    const lengthM = lengthMm * 1e-3

    const resistance = Math.max(0.01, (1.68e-8 * rhoScale * lengthM) / (widthM * copperThicknessM))
    const areaM2 = lengthM * widthM
    const capacitance = Math.max(1e-15, (8.854e-12 * 4.1 * areaM2) / 1.2e-4)

    const node = `pcb_n_${index + 1}`
    const prev = index === 0 ? source.positiveNode : `pcb_n_${index}`

    components.push(
      buildComponent(`RP${index + 1}`, "Resistor", [prev, node], [
        { name: "resistance_ohm", value: resistance, unit: "ohm" },
      ]),
      buildComponent(`CP${index + 1}`, "Capacitor", [node, source.negativeNode], [
        { name: "capacitance_f", value: capacitance, unit: "F" },
      ]),
    )
  })

  if (pcbDesign.routes.length === 0) {
    components.push(
      buildComponent("RP0", "Resistor", [source.positiveNode, "pcb_n_1"], [
        { name: "resistance_ohm", value: 20, unit: "ohm" },
      ]),
      buildComponent("CP0", "Capacitor", ["pcb_n_1", source.negativeNode], [
        { name: "capacitance_f", value: 40e-12, unit: "F" },
      ]),
    )
  }

  const boardAnchorNodes =
    pcbDesign.routes.length > 0
      ? pcbDesign.routes.map((_, index) => `pcb_n_${index + 1}`)
      : ["pcb_n_1"]

  pcbDesign.footprints.forEach((footprint, index) => {
    const safeFootprintId = sanitizeSpiceNodeName(footprint.id || `U${index + 1}`)
    const pads = footprint.pads.length ? footprint.pads : ["1"]
    const padNodeByName = new Map<string, string>()

    pads.forEach((padName, padIndex) => {
      const fallbackPadName = String(padIndex + 1)
      const normalizedPadName = padName.trim() || fallbackPadName
      const node = sanitizeSpiceNodeName(`${safeFootprintId}_PIN_${normalizedPadName}`)
      padNodeByName.set(normalizedPadName, node)
    })

    const supplyPadName = chooseSupplyPadName(pads)
    const groundPadName = chooseGroundPadName(pads)
    const supplyPadNode = getPadNodeByPinName(padNodeByName, supplyPadName)
    const groundPadNode = getPadNodeByPinName(padNodeByName, groundPadName)
    const boardAnchorNode = boardAnchorNodes[Math.min(index, boardAnchorNodes.length - 1)] ?? source.positiveNode

    if (supplyPadNode) {
      components.push(
        buildComponent(`RPKG_${safeFootprintId}_P`, "Resistor", [boardAnchorNode, supplyPadNode], [
          { name: "resistance_ohm", value: 0.15, unit: "ohm" },
        ]),
      )
    }

    if (groundPadNode) {
      components.push(
        buildComponent(`RPKG_${safeFootprintId}_G`, "Resistor", [groundPadNode, source.negativeNode], [
          { name: "resistance_ohm", value: 0.08, unit: "ohm" },
        ]),
      )
    }

    pads.forEach((padName, padIndex) => {
      const node = getPadNodeByPinName(padNodeByName, padName)
      if (!node) return
      components.push(
        buildComponent(`CPKG_${safeFootprintId}_${padIndex + 1}`, "Capacitor", [node, source.negativeNode], [
          { name: "capacitance_f", value: 0.25e-12, unit: "F" },
        ]),
      )
    })

    const icDesign = icDesignByFootprint[footprint.id]
    if (icDesign) {
      const subcircuitSupplyNode = supplyPadNode ?? boardAnchorNode
      const subcircuitGroundNode = groundPadNode ?? source.negativeNode
      components.push(
        ...appendIcSubcircuitForFootprint(
          footprint.id,
          icDesign,
          subcircuitSupplyNode,
          subcircuitGroundNode,
          padNodeByName,
        ),
      )
    }
  })

  const inferredAcFrequency =
    typeof excitation?.frequencyHz === "number" && Number.isFinite(excitation.frequencyHz)
      ? Math.max(0.001, Math.abs(excitation.frequencyHz))
      : null

  const acDurationS = inferredAcFrequency ? Math.min(0.05, Math.max(5e-6, 2 / inferredAcFrequency)) : null
  const durationS = acDurationS ?? 2e-6
  const timeStepS = acDurationS ? Math.max(5e-9, durationS / 1200) : 5e-9

  return {
    circuit: {
      components,
      nets: [],
    },
    config: {
      durationS,
      timeStepS,
      temperatureC: 25,
      supplyV: source.supplyV,
    },
  }
}
