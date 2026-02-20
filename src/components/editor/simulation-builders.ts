import type {
  Component,
  ComponentKind,
  SimulationRequest,
} from "@/types/simulation"
import type { IcDesign, PcbDesign } from "./layout-model"
import { pcbMaterialResistivity } from "./layout-model"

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

export function buildSimulationFromPcb(design: PcbDesign): SimulationRequest {
  const components: Component[] = [
    buildComponent("VSRC", "VoltageSource", ["vin", "gnd"], [{ name: "voltage_v", value: 3.3, unit: "V" }]),
    buildComponent("DG1", "NotGate", ["vin", "vlogic"]),
  ]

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
    const prev = index === 0 ? "vin" : `pcb_n_${index}`

    components.push(
      buildComponent(`RP${index + 1}`, "Resistor", [prev, node], [
        { name: "resistance_ohm", value: resistance, unit: "ohm" },
      ]),
    )

    components.push(
      buildComponent(`CP${index + 1}`, "Capacitor", [node, "gnd"], [
        { name: "capacitance_f", value: capacitance, unit: "F" },
      ]),
    )
  })

  if (design.routes.length === 0) {
    components.push(
      buildComponent("RP0", "Resistor", ["vin", "pcb_n_1"], [{ name: "resistance_ohm", value: 20, unit: "ohm" }]),
      buildComponent("CP0", "Capacitor", ["pcb_n_1", "gnd"], [{ name: "capacitance_f", value: 40e-12, unit: "F" }]),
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
      supplyV: 3.3,
    },
  }
}

export function buildSimulationFromIc(design: IcDesign): SimulationRequest {
  const components: Component[] = [
    buildComponent("VSRC", "VoltageSource", ["vin", "gnd"], [{ name: "voltage_v", value: 1.2, unit: "V" }]),
    buildComponent("INV_DIG", "NotGate", ["vin", "dig_out"]),
  ]

  design.shapes.forEach((shape, index) => {
    const areaUm2 = shape.widthUm * shape.heightUm
    const squares = Math.max(0.2, shape.widthUm / Math.max(1, shape.heightUm))

    const rsq: Record<string, number> = {
      OD: 120,
      POLY: 25,
      M1: 0.09,
      M2: 0.05,
      CONT: 0.8,
      V1: 0.4,
    }

    const cDensity: Record<string, number> = {
      OD: 1.8e-15,
      POLY: 1.2e-15,
      M1: 0.9e-15,
      M2: 0.6e-15,
      CONT: 0.2e-15,
      V1: 0.15e-15,
    }

    const resistance = Math.max(0.01, rsq[shape.layer] * squares)
    const capacitance = Math.max(1e-18, cDensity[shape.layer] * areaUm2)

    const node = `ic_n_${index + 1}`
    const prev = index === 0 ? "vin" : `ic_n_${index}`

    components.push(
      buildComponent(`RI${index + 1}`, "Resistor", [prev, node], [
        { name: "resistance_ohm", value: resistance, unit: "ohm" },
      ]),
      buildComponent(`CI${index + 1}`, "Capacitor", [node, "gnd"], [
        { name: "capacitance_f", value: capacitance, unit: "F" },
      ]),
    )
  })

  if (design.shapes.length === 0) {
    components.push(
      buildComponent("RI0", "Resistor", ["vin", "ic_n_1"], [{ name: "resistance_ohm", value: 100, unit: "ohm" }]),
      buildComponent("CI0", "Capacitor", ["ic_n_1", "gnd"], [{ name: "capacitance_f", value: 5e-15, unit: "F" }]),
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
      supplyV: 1.2,
    },
  }
}
