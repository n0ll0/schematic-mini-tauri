import type { IcLayer, SimulationRequest } from "@/types/simulation"

export type EditorKind = "pcb" | "ic"

export type MetricPoint = {
  xMm: number
  yMm: number
}

export type PcbLayer =
  | "F.Cu" | "In1.Cu" | "In2.Cu" | "In3.Cu" | "In4.Cu" | "In5.Cu" | "In6.Cu" | "B.Cu"
  | "F.Mask" | "B.Mask"
  | "F.Paste" | "B.Paste"
  | "F.SilkS" | "B.SilkS"
  | "Edge.Cuts"
  | "F.Fab" | "B.Fab"

export type PcbMaterial =
  | "FR4"           // Standard glass-epoxy, most common
  | "FR4-HighTg"    // High glass-transition FR4 for elevated operating temps
  | "Rogers4003C"   // Low-loss hydrocarbon/ceramic, RF/microwave
  | "Rogers4350B"   // Very low loss, stable Dk, up to 30+ GHz
  | "Isola370HR"    // High reliability FR4-class, halogen-free
  | "Megtron6"      // Ultra-low loss for >10 GHz applications
  | "Polyimide"     // Flexible circuits (PI/Kapton), high-temp
  | "AluminumCore"  // Metal-core PCB (MCPCB) for thermal management
  | "CopperCore"    // CIC copper core for extreme thermal conductivity
  | "PTFE"          // PTFE/Teflon – lowest Dk/Df, microwave/RF

export type PcbSurfaceFinish =
  | "HASL"    // Hot Air Solder Leveling (tin-lead)
  | "HASL_LF" // Lead-free HASL
  | "ENIG"    // Electroless Nickel / Immersion Gold
  | "OSP"     // Organic Solderability Preservative
  | "ImAg"    // Immersion Silver
  | "ImSn"    // Immersion Tin
  | "ENEPIG"  // Electroless Nickel / Electroless Palladium / Immersion Gold

export type PcbSoldermaskColor = "green" | "red" | "blue" | "black" | "white" | "yellow" | "purple" | "matte-black"

export type PcbSilkscreenColor = "white" | "black" | "yellow"

export type PcbBoardSpec = {
  widthMm: number
  heightMm: number
  thicknessMm: number
  material: PcbMaterial
  availableLayers: PcbLayer[]
  copperWeightOz: number          // outer layer copper thickness (0.5 | 1 | 2 | 3 oz)
  innerCopperWeightOz?: number    // inner copper weight when > 2 layers
  surfaceFinish: PcbSurfaceFinish
  soldermaskColor: PcbSoldermaskColor
  silkscreenColor: PcbSilkscreenColor
  minTraceWidthMm: number         // smallest routable trace (design rule)
  minDrillMm: number              // smallest mechanical drill diameter
  controlledImpedance?: boolean   // whether impedance-controlled stackup is specified
}

export type PcbFootprint = {
  id: string
  kind:
    | "Resistor"
    | "Capacitor"
    | "Inductor"
    | "Diode"
    | "LED"
    | "Connector"
    | "IC"
    | "BJT"
    | "MOSFET"
    | "Crystal"
    | "Fuse"
    | "Switch"
    | "Button"
    | "Transformer"
    | "Ferrite"
    | "TVS"
  xMm: number
  yMm: number
  rotationDeg: number
  pads: string[]
  labels: string[]
}

export type PcbRoute = {
  id: string
  layer: PcbLayer
  widthMm: number
  netName: string
  points: MetricPoint[]
}

export type PcbVia = {
  id: string
  xMm: number
  yMm: number
  drillMm: number
  diameterMm: number
  fromLayer: PcbLayer
  toLayer: PcbLayer
}

export type LayoutLabel = {
  id: string
  text: string
  xMm: number
  yMm: number
  attachedRouteId?: string
  netName?: string
}

export type PcbDesign = {
  board: PcbBoardSpec
  footprints: PcbFootprint[]
  routes: PcbRoute[]
  vias: PcbVia[]
  labels: LayoutLabel[]
}

export type IcMaterial =
  | "BulkCMOS"  // Standard p-type bulk silicon substrate
  | "SOI"       // Silicon-On-Insulator – reduced parasitics, radiation hardness
  | "SiGe"      // Silicon-Germanium BiCMOS – high-speed HBT + CMOS
  | "GaAs"      // Gallium Arsenide – high-frequency III-V compound
  | "GaN"       // Gallium Nitride – high power RF / power electronics
  | "InP"       // Indium Phosphide – very high frequency (THz) applications
  | "SiC"       // Silicon Carbide – extreme voltage / temperature power devices
export type IcPdkId = "generic180" | "sky130A" | "gf180mcuD"

export type IcRect = {
  id: string
  layer: IcLayer
  xUm: number
  yUm: number
  widthUm: number
  heightUm: number
}

export type IcVia = {
  id: string
  layer: Extract<IcLayer, "CONT" | "V1" | "V2" | "V3" | "V4">
  xUm: number
  yUm: number
  sizeUm: number
}

export type IcLabel = {
  id: string
  text: string
  xUm: number
  yUm: number
  attachedShapeId?: string
}

export type IcPinSide = "top" | "bottom" | "left" | "right"

export type IcPin = {
  id: string
  name: string
  xUm: number
  yUm: number
  side: IcPinSide
}

export type IcArea = {
  widthUm: number
  heightUm: number
}

export type IcDesign = {
  area: IcArea
  pdkId: IcPdkId
  processNodeNm: number
  material: IcMaterial
  activeLayer: IcLayer
  pins: IcPin[]
  shapes: IcRect[]
  vias: IcVia[]
  labels: IcLabel[]
}

export type SimulationSummary = {
  source: "pcb" | "ic"
  request: SimulationRequest
}

export const MM_TO_PX = 3
export const UM_TO_PX = 0.8

/** Ordered copper layers from top to bottom; non-copper layers are display/fab annotation only. */
export const pcbLayers: PcbLayer[] = ["F.Cu", "In1.Cu", "In2.Cu", "In3.Cu", "In4.Cu", "In5.Cu", "In6.Cu", "B.Cu"]

/** Relative resistivity multiplier vs copper (lower = better conductor / less loss). */
export const pcbMaterialResistivity: Record<PcbMaterial, number> = {
  FR4:          1.00,
  "FR4-HighTg": 1.00,
  Rogers4003C:  0.85,
  Rogers4350B:  0.82,
  Isola370HR:   0.97,
  Megtron6:     0.78,
  Polyimide:    1.05,
  AluminumCore: 0.75,
  CopperCore:   0.65,
  PTFE:         0.72,
}

/** Relative dielectric constant (Dk) at 1 GHz – used for impedance estimation. */
export const pcbMaterialDielectricConstant: Record<PcbMaterial, number> = {
  FR4:          4.5,
  "FR4-HighTg": 4.4,
  Rogers4003C:  3.55,
  Rogers4350B:  3.66,
  Isola370HR:   3.8,
  Megtron6:     3.7,
  Polyimide:    3.5,
  AluminumCore: 4.2,
  CopperCore:   4.0,
  PTFE:         2.2,
}

/** Dissipation factor (Df) at 1 GHz – lower = less RF loss. */
export const pcbMaterialDissipationFactor: Record<PcbMaterial, number> = {
  FR4:          0.020,
  "FR4-HighTg": 0.018,
  Rogers4003C:  0.0027,
  Rogers4350B:  0.0037,
  Isola370HR:   0.012,
  Megtron6:     0.0045,
  Polyimide:    0.010,
  AluminumCore: 0.015,
  CopperCore:   0.015,
  PTFE:         0.0005,
}

export const initialPcbDesign: PcbDesign = {
  board: {
    widthMm: 120,
    heightMm: 80,
    thicknessMm: 1.6,
    material: "FR4",
    availableLayers: ["F.Cu", "In1.Cu", "In2.Cu", "B.Cu"],
    copperWeightOz: 1,
    innerCopperWeightOz: 0.5,
    surfaceFinish: "ENIG",
    soldermaskColor: "green",
    silkscreenColor: "white",
    minTraceWidthMm: 0.1,
    minDrillMm: 0.2,
    controlledImpedance: false,
  },
  footprints: [
    {
      id: "U1",
      kind: "IC",
      xMm: 45,
      yMm: 35,
      rotationDeg: 0,
      pads: ["1", "2", "3", "4", "5", "6", "7", "8"],
      labels: ["ADC"],
    },
    {
      id: "J1",
      kind: "Connector",
      xMm: 15,
      yMm: 55,
      rotationDeg: 0,
      pads: ["1", "2", "3"],
      labels: ["I/O"],
    },
  ],
  routes: [],
  vias: [],
  labels: [],
}

export const initialIcDesign: IcDesign = {
  area: {
    widthUm: 300,
    heightUm: 240,
  },
  pdkId: "sky130A",
  processNodeNm: 130,
  material: "BulkCMOS",
  activeLayer: "M1",
  pins: [],
  shapes: [
    // Substrate and well (background/lowest layers)
    { id: "R_psub", layer: "P_SUB",  xUm: 0,   yUm: 0,   widthUm: 300, heightUm: 240 },
    { id: "R_nwell",layer: "N_SUB",  xUm: 160, yUm: 10,  widthUm: 130, heightUm: 100 },
    // Active diffusion + gate
    { id: "R1",     layer: "OD",     xUm: 24,  yUm: 20,  widthUm: 80,  heightUm: 40  },
    { id: "R2",     layer: "POLY",   xUm: 40,  yUm: 10,  widthUm: 24,  heightUm: 84  },
    // Metal routing
    { id: "R3",     layer: "M1",     xUm: 24,  yUm: 120, widthUm: 130, heightUm: 24  },
    { id: "R4",     layer: "M2",     xUm: 60,  yUm: 160, widthUm: 80,  heightUm: 16  },
  ],
  vias: [
    { id: "V1",  layer: "CONT", xUm: 58,  yUm: 58,  sizeUm: 8 },
    { id: "V2",  layer: "V1",   xUm: 80,  yUm: 130, sizeUm: 8 },
  ],
  labels: [{ id: "N1", text: "VIN", xUm: 89, yUm: 132, attachedShapeId: "R3" }],
}

function spreadAcross(index: number, count: number, widthUm: number, marginUm: number) {
  if (count <= 1) return widthUm / 2
  const left = Math.max(2, marginUm)
  const right = Math.max(left + 1, widthUm - marginUm)
  return left + (index * (right - left)) / (count - 1)
}

export function createIcPinsFromNames(pinNames: string[], area: IcArea): IcPin[] {
  const names = pinNames.length ? pinNames : ["1", "2", "3", "4", "5", "6", "7", "8"]
  const topCount = Math.ceil(names.length / 2)
  const bottomCount = Math.max(0, names.length - topCount)
  const marginUm = Math.min(22, Math.max(8, area.widthUm * 0.08))
  const topYUm = 6
  const bottomYUm = Math.max(6, area.heightUm - 6)

  const pins: IcPin[] = []

  for (let i = 0; i < topCount; i += 1) {
    pins.push({
      id: `P${i + 1}`,
      name: names[i],
      xUm: spreadAcross(i, topCount, area.widthUm, marginUm),
      yUm: topYUm,
      side: "top",
    })
  }

  for (let i = 0; i < bottomCount; i += 1) {
    pins.push({
      id: `P${topCount + i + 1}`,
      name: names[topCount + i],
      xUm: spreadAcross(i, bottomCount, area.widthUm, marginUm),
      yUm: bottomYUm,
      side: "bottom",
    })
  }

  return pins
}

if (initialIcDesign.pins.length === 0) {
  initialIcDesign.pins = createIcPinsFromNames(["1", "2", "3", "4", "5", "6", "7", "8"], initialIcDesign.area)
}

export function cloneIcDesign(design: IcDesign = initialIcDesign): IcDesign {
  return {
    area: { ...design.area },
    pdkId: design.pdkId,
    processNodeNm: design.processNodeNm,
    material: design.material,
    activeLayer: design.activeLayer,
    pins: design.pins.map((pin) => ({ ...pin })),
    shapes: design.shapes.map((shape) => ({ ...shape })),
    vias: design.vias.map((via) => ({ ...via })),
    labels: design.labels.map((label) => ({ ...label })),
  }
}
