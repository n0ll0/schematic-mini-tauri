import type { IcLayer } from "@/types/simulation"

import type { IcPdkId } from "./layout-model"

export type IcPdkDefinition = {
  id: IcPdkId
  foundry: string
  displayName: string
  processNodeNm: number
  magicTechName: string
  layerOrder: IcLayer[]
  layerDisplayName: Record<IcLayer, string>
  layerDescription: Record<IcLayer, string>
  layerColor: Record<IcLayer, string>
  magicLayerNames: Record<IcLayer, string>
}

/** Bottom-to-top physical process order – shapes rendered in this order so lower layers appear behind upper ones. */
export const canonicalIcLayers: IcLayer[] = [
  "P_SUB", "N_SUB", "STI", "OD", "POLY", "RES", "CAP",
  "CONT", "LI",
  "M1", "V1", "M2", "V2", "M3", "V3", "M4", "V4", "M5",
]

/** Top-to-bottom order for cross-section panel display. */
export const crossSectionLayers: IcLayer[] = [
  "M5", "V4", "M4", "V3", "M3", "V2", "M2", "V1", "M1",
  "LI", "CONT", "CAP", "RES", "POLY", "OD", "STI", "N_SUB", "P_SUB",
]

const defaultLayerDescription: Record<IcLayer, string> = {
  P_SUB: "P-type bulk substrate – base for NMOS devices and entire CMOS stack.",
  N_SUB: "N-well implant – body region for PMOS devices; local voltage isolation.",
  STI:   "Shallow Trench Isolation – SiO₂-filled trench separating active areas.",
  OD:    "Active / diffusion region – where source-drain implants are formed.",
  POLY:  "Polysilicon gate – crosses OD to define the transistor channel length.",
  RES:   "Dedicated resistive poly or diffusion segment for integrated resistors.",
  CAP:   "Capacitor plate layer (MIM cap upper plate, poly-poly cap, etc.).",
  CONT:  "Contact cut connecting OD / POLY to the first routing layer (or LI).",
  LI:    "Local interconnect – thin metal layer between contacts and Metal 1 (sky130).",
  M1:    "Metal 1 – tungsten / copper first routing layer.",
  V1:    "Via 1 – tungsten plug connecting Metal 1 to Metal 2.",
  M2:    "Metal 2 – second copper routing layer.",
  V2:    "Via 2 – connecting Metal 2 to Metal 3.",
  M3:    "Metal 3 – third copper routing layer.",
  V3:    "Via 3 – connecting Metal 3 to Metal 4.",
  M4:    "Metal 4 – fourth copper routing layer.",
  V4:    "Via 4 – connecting Metal 4 to Metal 5.",
  M5:    "Metal 5 (top metal) – thick copper layer for power grids and redistribution.",
}

const defaultLayerColor: Record<IcLayer, string> = {
  P_SUB: "rgba(20,83,45,0.40)",     // dark green  – substrate
  N_SUB: "rgba(30,58,138,0.40)",    // dark blue   – n-well
  STI:   "rgba(120,53,15,0.38)",    // dark brown  – field oxide
  OD:    "rgba(34,197,94,0.55)",    // bright green – active
  POLY:  "rgba(220,38,38,0.55)",    // red          – polysilicon
  RES:   "rgba(168,85,247,0.45)",   // purple       – resistor
  CAP:   "rgba(6,182,212,0.48)",    // cyan         – capacitor
  CONT:  "rgba(250,204,21,0.65)",   // yellow       – contact
  LI:    "rgba(251,191,36,0.52)",   // amber        – local interconnect
  M1:    "rgba(59,130,246,0.55)",   // blue         – metal 1
  V1:    "rgba(99,102,241,0.65)",   // indigo       – via 1
  M2:    "rgba(249,115,22,0.55)",   // orange       – metal 2
  V2:    "rgba(192,132,252,0.65)",  // lavender     – via 2
  M3:    "rgba(20,184,166,0.55)",   // teal         – metal 3
  V3:    "rgba(52,211,153,0.65)",   // emerald      – via 3
  M4:    "rgba(244,63,94,0.55)",    // rose         – metal 4
  V4:    "rgba(253,186,116,0.65)",  // peach        – via 4
  M5:    "rgba(167,243,208,0.55)",  // mint         – metal 5 (top)
}

export const icPdkCatalog: Record<IcPdkId, IcPdkDefinition> = {
  generic180: {
    id: "generic180",
    foundry: "Generic",
    displayName: "Generic CMOS 180nm",
    processNodeNm: 180,
    magicTechName: "scmos",
    layerOrder: canonicalIcLayers,
    layerDisplayName: {
      P_SUB: "P-substrate",
      N_SUB: "N-well / N-sub",
      STI:   "Shallow Trench Isolation",
      OD:    "Active diffusion",
      POLY:  "Polysilicon gate",
      RES:   "Resistive strip",
      CAP:   "Cap dielectric / plate",
      CONT:  "Contact",
      LI:    "Local interconnect (n/a)",
      M1:    "Metal 1",
      V1:    "Via 1",
      M2:    "Metal 2",
      V2:    "Via 2",
      M3:    "Metal 3",
      V3:    "Via 3 (n/a)",
      M4:    "Metal 4 (n/a)",
      V4:    "Via 4 (n/a)",
      M5:    "Metal 5 (n/a)",
    },
    layerDescription: defaultLayerDescription,
    layerColor: {
      ...defaultLayerColor,
      LI:  "rgba(251,191,36,0.20)",   // dimmed – not present in 180nm generic
      V3:  "rgba(52,211,153,0.20)",
      M4:  "rgba(244,63,94,0.20)",
      V4:  "rgba(253,186,116,0.20)",
      M5:  "rgba(167,243,208,0.20)",
    },
    magicLayerNames: {
      P_SUB: "pwell",
      N_SUB: "nwell",
      STI:   "sti",
      OD:    "diff",
      POLY:  "poly",
      RES:   "res",
      CAP:   "cap",
      CONT:  "contact",
      LI:    "li",
      M1:    "metal1",
      V1:    "via1",
      M2:    "metal2",
      V2:    "via2",
      M3:    "metal3",
      V3:    "via3",
      M4:    "metal4",
      V4:    "via4",
      M5:    "metal5",
    },
  },
  sky130A: {
    id: "sky130A",
    foundry: "SkyWater",
    displayName: "SKY130A 130nm",
    processNodeNm: 130,
    magicTechName: "sky130A",
    layerOrder: canonicalIcLayers,
    layerDisplayName: {
      P_SUB: "P-well (pwell)",
      N_SUB: "N-well (nwell)",
      STI:   "Field oxide / STI",
      OD:    "Diffusion (diff)",
      POLY:  "Poly (poly)",
      RES:   "Resistor (res)",
      CAP:   "MIM cap (capm)",
      CONT:  "LI contact (licon1)",
      LI:    "Local interconnect (li1)",
      M1:    "Metal 1 (met1)",
      V1:    "Via 1 (via1)",
      M2:    "Metal 2 (met2)",
      V2:    "Via 2 (via2)",
      M3:    "Metal 3 (met3)",
      V3:    "Via 3 (via3)",
      M4:    "Metal 4 (met4)",
      V4:    "Via 4 (via4)",
      M5:    "Metal 5 (met5)",
    },
    layerDescription: {
      ...defaultLayerDescription,
      CONT: "SKY130 licon1 – contact cut from diff/poly to local interconnect (li1).",
      LI:   "SKY130 li1 – aluminium local interconnect layer above contacts.",
      M1:   "SKY130 met1 – tungsten/copper first routing metal.",
      V1:   "SKY130 via1 – via between met1 and met2.",
      M2:   "SKY130 met2 – second routing metal.",
      V2:   "SKY130 via2 – via between met2 and met3.",
      M3:   "SKY130 met3 – third routing metal.",
      V3:   "SKY130 via3 – via between met3 and met4.",
      M4:   "SKY130 met4 – fourth routing metal.",
      V4:   "SKY130 via4 – via between met4 and met5.",
      M5:   "SKY130 met5 – top (thick) metal for power straps, 1.26 µm thick.",
    },
    layerColor: {
      ...defaultLayerColor,
      M1:  "rgba(59,130,246,0.58)",
      V1:  "rgba(99,102,241,0.68)",
      M2:  "rgba(249,115,22,0.58)",
      V2:  "rgba(192,132,252,0.68)",
      M3:  "rgba(20,184,166,0.58)",
      V3:  "rgba(52,211,153,0.68)",
      M4:  "rgba(244,63,94,0.58)",
      V4:  "rgba(253,186,116,0.68)",
      M5:  "rgba(167,243,208,0.60)",
    },
    magicLayerNames: {
      P_SUB: "pwell",
      N_SUB: "nwell",
      STI:   "psubstrate",
      OD:    "diff",
      POLY:  "poly",
      RES:   "res",
      CAP:   "capm",
      CONT:  "licon1",
      LI:    "li",
      M1:    "met1",
      V1:    "via1",
      M2:    "met2",
      V2:    "via2",
      M3:    "met3",
      V3:    "via3",
      M4:    "met4",
      V4:    "via4",
      M5:    "met5",
    },
  },
  gf180mcuD: {
    id: "gf180mcuD",
    foundry: "GlobalFoundries",
    displayName: "GF180MCU-D 180nm",
    processNodeNm: 180,
    magicTechName: "gf180mcuD",
    layerOrder: canonicalIcLayers,
    layerDisplayName: {
      P_SUB: "P-well (PWELL)",
      N_SUB: "N-well (NWELL)",
      STI:   "Field oxide (FOX)",
      OD:    "Active diffusion (COMP)",
      POLY:  "Poly gate (POLY2)",
      RES:   "Resistor (RES)",
      CAP:   "MIM cap (MIM)",
      CONT:  "Contact (CONT)",
      LI:    "Local interconnect (n/a)",
      M1:    "Metal 1 (METAL1)",
      V1:    "Via 1 (VIA1)",
      M2:    "Metal 2 (METAL2)",
      V2:    "Via 2 (VIA2)",
      M3:    "Metal 3 (METAL3)",
      V3:    "Via 3 (VIA3)",
      M4:    "Metal 4 (METAL4)",
      V4:    "Via 4 (VIA4)",
      M5:    "Metal 5 (METAL5)",
    },
    layerDescription: {
      ...defaultLayerDescription,
      OD:   "GF180 COMP – active diffusion, defines source/drain implant windows.",
      POLY: "GF180 POLY2 – second polysilicon layer used for gate and resistors.",
      CAP:  "GF180 MIM cap – metal-insulator-metal capacitor between METAL4 and METAL5.",
      M1:   "GF180 METAL1 – first routing metal (TiN / AlCu).",
      M2:   "GF180 METAL2 – second routing metal.",
      M3:   "GF180 METAL3 – third routing metal.",
      M4:   "GF180 METAL4 – fourth routing metal.",
      M5:   "GF180 METAL5 – top metal (thick Al), used for power and redistribution.",
    },
    layerColor: {
      ...defaultLayerColor,
      LI:  "rgba(251,191,36,0.20)",   // dimmed – not present in gf180
      OD:  "rgba(74,222,128,0.55)",
      POLY:"rgba(251,113,133,0.55)",
      M1:  "rgba(59,130,246,0.55)",
      V1:  "rgba(99,102,241,0.65)",
      M2:  "rgba(249,115,22,0.55)",
      V2:  "rgba(192,132,252,0.65)",
      M3:  "rgba(20,184,166,0.55)",
      V3:  "rgba(52,211,153,0.65)",
      M4:  "rgba(244,63,94,0.55)",
      V4:  "rgba(253,186,116,0.65)",
      M5:  "rgba(167,243,208,0.58)",
    },
    magicLayerNames: {
      P_SUB: "PWELL",
      N_SUB: "NWELL",
      STI:   "FOX",
      OD:    "COMP",
      POLY:  "POLY2",
      RES:   "RES",
      CAP:   "MIM",
      CONT:  "CONT",
      LI:    "LI",
      M1:    "METAL1",
      V1:    "VIA1",
      M2:    "METAL2",
      V2:    "VIA2",
      M3:    "METAL3",
      V3:    "VIA3",
      M4:    "METAL4",
      V4:    "VIA4",
      M5:    "METAL5",
    },
  },
}

export const icPdkList = Object.values(icPdkCatalog)

export function getIcPdk(id: IcPdkId | null | undefined): IcPdkDefinition {
  if (!id) return icPdkCatalog.sky130A
  return icPdkCatalog[id] ?? icPdkCatalog.sky130A
}
