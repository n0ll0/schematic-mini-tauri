import type { IcLayer, SimulationRequest } from "@/types/simulation"

export type EditorKind = "pcb" | "ic"

export type MetricPoint = {
  xMm: number
  yMm: number
}

export type PcbLayer = "F.Cu" | "In1.Cu" | "In2.Cu" | "B.Cu"
export type PcbMaterial = "FR4" | "Rogers4003C" | "AluminumCore"

export type PcbBoardSpec = {
  widthMm: number
  heightMm: number
  thicknessMm: number
  material: PcbMaterial
  availableLayers: PcbLayer[]
}

export type PcbFootprint = {
  id: string
  kind: "Resistor" | "Capacitor" | "Connector" | "IC"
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
}

export type PcbDesign = {
  board: PcbBoardSpec
  footprints: PcbFootprint[]
  routes: PcbRoute[]
  vias: PcbVia[]
  labels: LayoutLabel[]
}

export type IcMaterial = "BulkCMOS" | "SOI" | "SiGe" | "GaAs"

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
  layer: Extract<IcLayer, "CONT" | "V1">
  xUm: number
  yUm: number
  sizeUm: number
}

export type IcLabel = {
  id: string
  text: string
  xUm: number
  yUm: number
}

export type IcArea = {
  widthUm: number
  heightUm: number
}

export type IcDesign = {
  area: IcArea
  processNodeNm: number
  material: IcMaterial
  activeLayer: IcLayer
  shapes: IcRect[]
  vias: IcVia[]
  labels: IcLabel[]
}

export type SimulationSummary = {
  source: "pcb" | "ic"
  request: SimulationRequest
}

export const MM_TO_PX = 3
export const UM_TO_PX = 0.08

export const pcbLayers: PcbLayer[] = ["F.Cu", "In1.Cu", "In2.Cu", "B.Cu"]

export const pcbMaterialResistivity: Record<PcbMaterial, number> = {
  FR4: 1,
  Rogers4003C: 0.85,
  AluminumCore: 0.75,
}

export const initialPcbDesign: PcbDesign = {
  board: {
    widthMm: 120,
    heightMm: 80,
    thicknessMm: 1.6,
    material: "FR4",
    availableLayers: pcbLayers,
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
  labels: [{ id: "L1", text: "PCB_TOP", xMm: 8, yMm: 8 }],
}

export const initialIcDesign: IcDesign = {
  area: {
    widthUm: 300,
    heightUm: 240,
  },
  processNodeNm: 180,
  material: "BulkCMOS",
  activeLayer: "M1",
  shapes: [
    { id: "R1", layer: "OD", xUm: 24, yUm: 20, widthUm: 80, heightUm: 40 },
    { id: "R2", layer: "POLY", xUm: 40, yUm: 30, widthUm: 24, heightUm: 84 },
    { id: "R3", layer: "M1", xUm: 24, yUm: 120, widthUm: 130, heightUm: 24 },
  ],
  vias: [{ id: "V1", layer: "CONT", xUm: 58, yUm: 58, sizeUm: 8 }],
  labels: [{ id: "N1", text: "VIN", xUm: 15, yUm: 15 }],
}
