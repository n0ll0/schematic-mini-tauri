import type { IcLayer } from "@/types/simulation"

import { canonicalIcLayers, type IcPdkDefinition } from "./ic-pdk"
import type { IcDesign } from "./layout-model"

type MagRect = {
  x0: number
  y0: number
  x1: number
  y1: number
}

const NM_PER_UM = 1000

function sanitizeCellName(name: string) {
  const trimmed = name.trim()
  if (!trimmed) return "ic_cell"
  return trimmed.replace(/[^a-zA-Z0-9_]/g, "_")
}

function sanitizeLabelToken(label: string) {
  const trimmed = label.trim()
  if (!trimmed) return "LABEL"
  return trimmed.replace(/[^a-zA-Z0-9_]/g, "_")
}

function toMagCoord(um: number) {
  return Math.round(um * NM_PER_UM)
}

function toMagRect(xUm: number, yUm: number, widthUm: number, heightUm: number): MagRect {
  const x0 = toMagCoord(xUm)
  const y0 = toMagCoord(yUm)
  const x1 = Math.max(x0 + 1, toMagCoord(xUm + widthUm))
  const y1 = Math.max(y0 + 1, toMagCoord(yUm + heightUm))

  return { x0, y0, x1, y1 }
}

function pinNodeName(componentId: string | null, pinName: string) {
  const safeComponent = (componentId ?? "IC").replace(/[^a-zA-Z0-9_]/g, "_")
  const safePin = pinName.replace(/[^a-zA-Z0-9_]/g, "_")
  return `${safeComponent}_PIN_${safePin}`
}

export function buildMagicMag(design: IcDesign, pdk: IcPdkDefinition, componentId: string | null) {
  const cellName = sanitizeCellName(componentId ?? "IC")
  const timestamp = Math.floor(Date.now() / 1000)

  const rectsByLayer: Record<IcLayer, MagRect[]> = {
    P_SUB: [],
    N_SUB: [],
    STI:   [],
    OD:    [],
    POLY:  [],
    RES:   [],
    CAP:   [],
    CONT:  [],
    LI:    [],
    M1:    [],
    V1:    [],
    M2:    [],
    V2:    [],
    M3:    [],
    V3:    [],
    M4:    [],
    V4:    [],
    M5:    [],
  }

  for (const shape of design.shapes) {
    rectsByLayer[shape.layer].push(toMagRect(shape.xUm, shape.yUm, shape.widthUm, shape.heightUm))
  }

  for (const via of design.vias) {
    rectsByLayer[via.layer].push(toMagRect(via.xUm, via.yUm, via.sizeUm, via.sizeUm))
  }

  const lines: string[] = [
    "magic",
    `tech ${pdk.magicTechName}`,
    `timestamp ${timestamp}`,
    `# cell ${cellName}`,
    "# units: nm",
  ]

  for (const layer of canonicalIcLayers) {
    const layerRects = rectsByLayer[layer]
    if (layerRects.length === 0) continue

    const magicLayer = pdk.magicLayerNames[layer]
    lines.push(`<< ${magicLayer} >>`)
    for (const rect of layerRects) {
      lines.push(`rect ${rect.x0} ${rect.y0} ${rect.x1} ${rect.y1}`)
    }
  }

  const labelLayer = pdk.magicLayerNames[design.activeLayer] ?? pdk.magicLayerNames.M1
  if (design.labels.length > 0 || design.pins.length > 0) {
    lines.push("<< labels >>")

    for (const label of design.labels) {
      const rect = toMagRect(label.xUm, label.yUm, 2, 2)
      lines.push(
        `rlabel ${labelLayer} ${rect.x0} ${rect.y0} ${rect.x1} ${rect.y1} 0 ${sanitizeLabelToken(label.text)}`,
      )
    }

    for (const pin of design.pins) {
      const rect = toMagRect(pin.xUm - 1, pin.yUm - 1, 2, 2)
      lines.push(
        `rlabel ${labelLayer} ${rect.x0} ${rect.y0} ${rect.x1} ${rect.y1} 0 ${sanitizeLabelToken(pinNodeName(componentId, pin.name))}`,
      )
    }
  }

  lines.push("<< end >>")

  return lines.join("\n")
}

export function downloadMagFile(filename: string, content: string) {
  const blob = new Blob([content], { type: "text/plain;charset=utf-8" })
  const url = URL.createObjectURL(blob)

  const anchor = document.createElement("a")
  anchor.href = url
  anchor.download = filename
  anchor.style.display = "none"
  document.body.append(anchor)
  anchor.click()
  anchor.remove()

  setTimeout(() => {
    URL.revokeObjectURL(url)
  }, 0)
}
