import * as React from "react"

import type { IcLayer, SimulationRequest } from "@/types/simulation"

import {
  UM_TO_PX,
  type IcDesign,
  type IcPdkId,
  type IcPin,
  type IcPinSide,
  type IcRect,
} from "./layout-model"
import { canonicalIcLayers, crossSectionLayers, getIcPdk, icPdkList } from "./ic-pdk"
import { buildMagicMag, downloadMagFile } from "./magic-export"
import {
  buildSimulationFromIc,
  type SimulationExcitationMode,
  type SimulationExcitationSpec,
} from "./simulation-builders"

type IcTool = "select" | "rect" | "via" | "label" | "measure"
type IcPrimitiveKind = "nmos" | "pmos" | "resistor" | "capacitor"
type IcResizeHandle = "nw" | "ne" | "se" | "sw"

type IcDragState =
  | {
      kind: "shape-group"
      ids: string[]
      pointerStartUm: { xUm: number; yUm: number }
      originById: Record<string, { xUm: number; yUm: number }>
    }
  | {
      kind: "via" | "label" | "pin"
      id: string
      offsetUm: { xUm: number; yUm: number }
    }
  | {
      kind: "shape-resize"
      id: string
      handle: IcResizeHandle
    }

type IcContextMenuState = {
  clientX: number
  clientY: number
  pointUm: { xUm: number; yUm: number }
}

type IcMarqueeState = {
  startUm: { xUm: number; yUm: number }
  currentUm: { xUm: number; yUm: number }
  additive: boolean
}

type IcPinAnchor = {
  pinId: string
  pinName: string
  nodeName: string
  xUm: number
  yUm: number
  side: IcPinSide
}

type Props = {
  showFloatingUi?: boolean
  componentId: string | null
  design: IcDesign
  onDesignChange: (updater: (prev: IcDesign) => IcDesign) => void
  onClose: () => void
  onSimulate: (source: "ic", request: SimulationRequest) => Promise<void> | void
}

const PIN_EDGE_INSET_UM = 6
const MIN_SHAPE_SIZE_UM = 4
const RESIZE_HANDLE_SIZE_PX = 10
const IC_MIN_ZOOM = 0.05
const ZOOM_BUTTON_FACTOR = 1.18
const ZOOM_WHEEL_SENSITIVITY = 0.0015
const HALF_CM_PX = (5 / 25.4) * 96
const IC_MAX_ZOOM = (HALF_CM_PX * 1000) / UM_TO_PX // 1 nm / 0.5 cm

const resizeHandleCursor: Record<IcResizeHandle, string> = {
  nw: "nwse-resize",
  ne: "nesw-resize",
  se: "nwse-resize",
  sw: "nesw-resize",
}

function nextId(prefix: string, ids: string[]) {
  let i = 1
  while (ids.includes(`${prefix}${i}`)) i += 1
  return `${prefix}${i}`
}

function snapUm(v: number, grid = 2) {
  return Math.round(v / grid) * grid
}

function formatUm(valueUm: number) {
  if (Math.abs(valueUm) >= 1000) {
    return `${(valueUm / 1000).toFixed(3)} mm`
  }
  return `${valueUm.toFixed(2)} µm`
}

function toDiePoint(
  clientX: number,
  clientY: number,
  canvasRect: DOMRect,
  dieOriginPx: { x: number; y: number },
  scalePxPerUm: number,
  scrollLeftPx: number,
  scrollTopPx: number,
) {
  const xUm = (clientX - canvasRect.left + scrollLeftPx - dieOriginPx.x) / scalePxPerUm
  const yUm = (clientY - canvasRect.top + scrollTopPx - dieOriginPx.y) / scalePxPerUm
  return { xUm, yUm }
}

function clampValue(value: number, min: number, max: number) {
  return Math.max(min, Math.min(max, value))
}

function normalizePinPositionForSide(side: IcPinSide, point: { xUm: number; yUm: number }, area: IcDesign["area"]) {
  const insetX = Math.min(PIN_EDGE_INSET_UM, area.widthUm / 2)
  const insetY = Math.min(PIN_EDGE_INSET_UM, area.heightUm / 2)
  const minX = insetX
  const maxX = Math.max(minX, area.widthUm - insetX)
  const minY = insetY
  const maxY = Math.max(minY, area.heightUm - insetY)

  const snappedX = snapUm(point.xUm)
  const snappedY = snapUm(point.yUm)

  if (side === "top") {
    return {
      xUm: clampValue(snappedX, minX, maxX),
      yUm: insetY,
    }
  }

  if (side === "bottom") {
    return {
      xUm: clampValue(snappedX, minX, maxX),
      yUm: Math.max(insetY, area.heightUm - insetY),
    }
  }

  if (side === "left") {
    return {
      xUm: insetX,
      yUm: clampValue(snappedY, minY, maxY),
    }
  }

  return {
    xUm: Math.max(insetX, area.widthUm - insetX),
    yUm: clampValue(snappedY, minY, maxY),
  }
}

function normalizePinPlacement(pin: IcPin, area: IcDesign["area"]): IcPin {
  const placement = normalizePinPositionForSide(pin.side, pin, area)
  return {
    ...pin,
    ...placement,
  }
}

function inferNearestPinSide(point: { xUm: number; yUm: number }, area: IcDesign["area"]): IcPinSide {
  const distances: Array<{ side: IcPinSide; distance: number }> = [
    { side: "top", distance: point.yUm },
    { side: "bottom", distance: Math.max(0, area.heightUm - point.yUm) },
    { side: "left", distance: point.xUm },
    { side: "right", distance: Math.max(0, area.widthUm - point.xUm) },
  ]

  distances.sort((a, b) => a.distance - b.distance)
  return distances[0]?.side ?? "top"
}

function nextAvailablePinName(pins: IcPin[]) {
  const used = new Set(pins.map((pin) => pin.name))
  let i = 1
  while (used.has(String(i))) {
    i += 1
  }
  return String(i)
}

function pinNodeName(componentId: string | null, pinName: string) {
  const safeComponent = (componentId ?? "IC").replace(/[^a-zA-Z0-9_]/g, "_")
  const safePin = pinName.replace(/[^a-zA-Z0-9_]/g, "_")
  return `${safeComponent}_PIN_${safePin}`
}

function buildPinAnchors(componentId: string | null, pins: IcPin[], area: IcDesign["area"]): IcPinAnchor[] {
  return pins.map((pin) => {
    const normalized = normalizePinPlacement(pin, area)
    return {
      pinId: pin.id,
      pinName: pin.name,
      nodeName: pinNodeName(componentId, pin.name),
      xUm: normalized.xUm,
      yUm: normalized.yUm,
      side: pin.side,
    }
  })
}

function clampShapeToArea(shape: IcRect, area: IcDesign["area"]): IcRect {
  const widthUm = clampValue(snapUm(shape.widthUm), MIN_SHAPE_SIZE_UM, Math.max(MIN_SHAPE_SIZE_UM, area.widthUm))
  const heightUm = clampValue(snapUm(shape.heightUm), MIN_SHAPE_SIZE_UM, Math.max(MIN_SHAPE_SIZE_UM, area.heightUm))
  const maxX = Math.max(0, area.widthUm - widthUm)
  const maxY = Math.max(0, area.heightUm - heightUm)

  return {
    ...shape,
    xUm: clampValue(snapUm(shape.xUm), 0, maxX),
    yUm: clampValue(snapUm(shape.yUm), 0, maxY),
    widthUm,
    heightUm,
  }
}

function resizeShapeFromHandle(
  shape: IcRect,
  handle: IcResizeHandle,
  point: { xUm: number; yUm: number },
  area: IcDesign["area"],
): IcRect {
  const left = shape.xUm
  const top = shape.yUm
  const right = shape.xUm + shape.widthUm
  const bottom = shape.yUm + shape.heightUm

  let nextLeft = left
  let nextTop = top
  let nextRight = right
  let nextBottom = bottom

  if (handle === "nw") {
    nextLeft = clampValue(point.xUm, 0, right - MIN_SHAPE_SIZE_UM)
    nextTop = clampValue(point.yUm, 0, bottom - MIN_SHAPE_SIZE_UM)
  } else if (handle === "ne") {
    nextRight = clampValue(point.xUm, left + MIN_SHAPE_SIZE_UM, area.widthUm)
    nextTop = clampValue(point.yUm, 0, bottom - MIN_SHAPE_SIZE_UM)
  } else if (handle === "se") {
    nextRight = clampValue(point.xUm, left + MIN_SHAPE_SIZE_UM, area.widthUm)
    nextBottom = clampValue(point.yUm, top + MIN_SHAPE_SIZE_UM, area.heightUm)
  } else {
    nextLeft = clampValue(point.xUm, 0, right - MIN_SHAPE_SIZE_UM)
    nextBottom = clampValue(point.yUm, top + MIN_SHAPE_SIZE_UM, area.heightUm)
  }

  const resized: IcRect = {
    ...shape,
    xUm: nextLeft,
    yUm: nextTop,
    widthUm: nextRight - nextLeft,
    heightUm: nextBottom - nextTop,
  }

  return clampShapeToArea(resized, area)
}

function rotateRect90InArea(shape: IcRect, area: IcDesign["area"]): IcRect {
  const centerX = shape.xUm + shape.widthUm / 2
  const centerY = shape.yUm + shape.heightUm / 2
  const rotated: IcRect = {
    ...shape,
    xUm: centerX - shape.heightUm / 2,
    yUm: centerY - shape.widthUm / 2,
    widthUm: shape.heightUm,
    heightUm: shape.widthUm,
  }

  return clampShapeToArea(rotated, area)
}

function pointInShape(point: { xUm: number; yUm: number }, shape: IcRect) {
  return (
    point.xUm >= shape.xUm &&
    point.xUm <= shape.xUm + shape.widthUm &&
    point.yUm >= shape.yUm &&
    point.yUm <= shape.yUm + shape.heightUm
  )
}

function shapeCenter(shape: IcRect) {
  return {
    xUm: snapUm(shape.xUm + shape.widthUm / 2),
    yUm: snapUm(shape.yUm + shape.heightUm / 2),
  }
}

function pickLabelAttachShape(shapes: IcRect[], point: { xUm: number; yUm: number }) {
  const byLayerDesc = [...shapes].sort(
    (a, b) => canonicalIcLayers.indexOf(b.layer) - canonicalIcLayers.indexOf(a.layer),
  )

  const containing = byLayerDesc.find((shape) => pointInShape(point, shape))
  if (containing) return containing

  let nearest: { shape: IcRect; distanceUm: number } | null = null
  for (const shape of shapes) {
    const center = shapeCenter(shape)
    const distanceUm = Math.hypot(center.xUm - point.xUm, center.yUm - point.yUm)
    if (!nearest || distanceUm < nearest.distanceUm) {
      nearest = { shape, distanceUm }
    }
  }

  if (!nearest) return null
  return nearest.distanceUm <= 24 ? nearest.shape : null
}

export function IcLayoutEditor({ showFloatingUi = true, componentId, design, onDesignChange, onClose, onSimulate }: Props) {
  const canvasRef = React.useRef<HTMLDivElement | null>(null)

  const setDesign = onDesignChange
  const [zoom, setZoom] = React.useState(1)
  const [viewportSize, setViewportSize] = React.useState({ width: 1200, height: 800 })
  const [tool, setTool] = React.useState<IcTool>("select")
  const [selectedShapeIds, setSelectedShapeIds] = React.useState<string[]>([])
  const selectedShapeIdsRef = React.useRef<string[]>(selectedShapeIds)
  const [selectedLabelId, setSelectedLabelId] = React.useState<string | null>(null)
  const [selectedPinId, setSelectedPinId] = React.useState<string | null>(null)
  const [cursorUm, setCursorUm] = React.useState({ xUm: 0, yUm: 0 })
  const [dragState, setDragState] = React.useState<IcDragState | null>(null)
  const [marqueeState, setMarqueeState] = React.useState<IcMarqueeState | null>(null)
  const [contextMenu, setContextMenu] = React.useState<IcContextMenuState | null>(null)
  const [measureStartUm, setMeasureStartUm] = React.useState<{ xUm: number; yUm: number } | null>(null)
  const [measureEndUm, setMeasureEndUm] = React.useState<{ xUm: number; yUm: number } | null>(null)
  const [sourceKind, setSourceKind] = React.useState<SimulationExcitationSpec["kind"]>("VoltageSource")
  const [sourceMode, setSourceMode] = React.useState<SimulationExcitationMode>("dc")
  const [sourceValue, setSourceValue] = React.useState(1.2)
  const [sourceFrequencyHz, setSourceFrequencyHz] = React.useState(50)
  const [sourceDcOffset, setSourceDcOffset] = React.useState(0)
  const [sourcePositiveNode, setSourcePositiveNode] = React.useState("vin")
  const [sourceNegativeNode, setSourceNegativeNode] = React.useState("gnd")
  const [magPreview, setMagPreview] = React.useState("")

  React.useEffect(() => {
    setSelectedShapeIds([])
    setSelectedLabelId(null)
    setSelectedPinId(null)
    setDragState(null)
    setMarqueeState(null)
  }, [componentId])

  React.useEffect(() => {
    setSelectedShapeIds((prev) => prev.filter((id) => design.shapes.some((shape) => shape.id === id)))
  }, [design.shapes])

  React.useEffect(() => {
    if (selectedLabelId && !design.labels.some((label) => label.id === selectedLabelId)) {
      setSelectedLabelId(null)
    }
  }, [design.labels, selectedLabelId])

  React.useLayoutEffect(() => {
    selectedShapeIdsRef.current = selectedShapeIds
  }, [selectedShapeIds])

  const selectedShapeId = selectedShapeIds[0] ?? null

  const selectedShape = design.shapes.find((s) => s.id === selectedShapeId) ?? null
  const selectedPdk = React.useMemo(() => getIcPdk(design.pdkId), [design.pdkId])
  const pinAnchors = React.useMemo(
    () => buildPinAnchors(componentId, design.pins, design.area),
    [componentId, design.pins, design.area],
  )
  const selectedPin = design.pins.find((pin) => pin.id === selectedPinId) ?? null
  const selectedPinAnchor = pinAnchors.find((pin) => pin.pinId === selectedPinId) ?? null
  const layerDisplayName = selectedPdk.layerDisplayName
  const layerDescription = selectedPdk.layerDescription
  const layerColor = selectedPdk.layerColor
  const activeLayerDisplayName = layerDisplayName[design.activeLayer]
  const magicLayerName = selectedPdk.magicLayerNames[design.activeLayer]
  const excitationSpec = React.useMemo<SimulationExcitationSpec>(
    () => ({
      kind: sourceKind,
      mode: sourceMode,
      value: Number.isFinite(sourceValue) ? sourceValue : sourceKind === "VoltageSource" ? 1.2 : 0.001,
      positiveNode: sourcePositiveNode.trim() || "vin",
      negativeNode: sourceNegativeNode.trim() || "gnd",
      frequencyHz: sourceMode === "ac-sine" ? Math.max(0.001, Math.abs(sourceFrequencyHz) || 50) : undefined,
      dcOffset: sourceMode === "ac-sine" ? sourceDcOffset : undefined,
    }),
    [sourceDcOffset, sourceFrequencyHz, sourceKind, sourceMode, sourceNegativeNode, sourcePositiveNode, sourceValue],
  )

  React.useEffect(() => {
    if (!selectedPinId) return
    if (design.pins.some((pin) => pin.id === selectedPinId)) return
    setSelectedPinId(null)
  }, [design.pins, selectedPinId])

  React.useEffect(() => {
    const validLayers = selectedPdk.layerOrder
    if (validLayers.includes(design.activeLayer)) return
    setDesign((prev) => ({ ...prev, activeLayer: validLayers[0] }))
  }, [design.activeLayer, selectedPdk.layerOrder, setDesign])

  const buildCurrentMag = React.useCallback(() => {
    return buildMagicMag(design, selectedPdk, componentId)
  }, [componentId, design, selectedPdk])

  const previewMagicMag = React.useCallback(() => {
    setMagPreview(buildCurrentMag())
  }, [buildCurrentMag])

  const exportMagicMag = React.useCallback(() => {
    const content = buildCurrentMag()
    setMagPreview(content)
    const safeComponentName = (componentId ?? "IC").replace(/[^a-zA-Z0-9_]/g, "_")
    downloadMagFile(`${safeComponentName}_${selectedPdk.id}.mag`, content)
  }, [buildCurrentMag, componentId, selectedPdk.id])

  const scale = UM_TO_PX * zoom
  const icScalePerHalfCm = React.useMemo(() => {
    const umPerHalfCm = HALF_CM_PX / scale
    if (umPerHalfCm >= 1) return `${umPerHalfCm.toFixed(2)} µm`

    const nmPerHalfCm = umPerHalfCm * 1000
    if (nmPerHalfCm >= 1) return `${nmPerHalfCm.toFixed(2)} nm`

    return `${(nmPerHalfCm * 1000).toFixed(1)} pm`
  }, [scale])
  const dieWidthPx = design.area.widthUm * scale
  const dieHeightPx = design.area.heightUm * scale
  const canvasWidthPx = Math.max(viewportSize.width + 520, dieWidthPx + 520)
  const canvasHeightPx = Math.max(viewportSize.height + 360, dieHeightPx + 360)
  const dieOriginPx = {
    x: (canvasWidthPx - dieWidthPx) / 2,
    y: (canvasHeightPx - dieHeightPx) / 2,
  }

  const centerDieInView = React.useCallback(() => {
    const el = canvasRef.current
    if (!el) return
    const scrollLeft = Math.max(0, dieOriginPx.x - (el.clientWidth - dieWidthPx) / 2)
    const scrollTop = Math.max(0, dieOriginPx.y - (el.clientHeight - dieHeightPx) / 2)
    el.scrollTo({ left: scrollLeft, top: scrollTop, behavior: "smooth" })
  }, [dieHeightPx, dieOriginPx.x, dieOriginPx.y, dieWidthPx])

  const clampInArea = React.useCallback(
    (point: { xUm: number; yUm: number }) => ({
      xUm: Math.max(0, Math.min(design.area.widthUm, snapUm(point.xUm))),
      yUm: Math.max(0, Math.min(design.area.heightUm, snapUm(point.yUm))),
    }),
    [design.area.heightUm, design.area.widthUm],
  )

  const activeMeasureEndUm = React.useMemo(() => {
    if (!measureStartUm) return null
    if (measureEndUm) return measureEndUm
    if (tool === "measure") return cursorUm
    return null
  }, [cursorUm, measureEndUm, measureStartUm, tool])

  const activeMeasurement = React.useMemo(() => {
    if (!measureStartUm || !activeMeasureEndUm) return null
    const dxUm = activeMeasureEndUm.xUm - measureStartUm.xUm
    const dyUm = activeMeasureEndUm.yUm - measureStartUm.yUm
    return {
      start: measureStartUm,
      end: activeMeasureEndUm,
      dxUm,
      dyUm,
      lengthUm: Math.hypot(dxUm, dyUm),
      mid: {
        xUm: (measureStartUm.xUm + activeMeasureEndUm.xUm) / 2,
        yUm: (measureStartUm.yUm + activeMeasureEndUm.yUm) / 2,
      },
    }
  }, [activeMeasureEndUm, measureStartUm])

  const applyZoom = React.useCallback(
    (nextZoomRaw: number, anchor?: { clientX: number; clientY: number }) => {
      const canvasEl = canvasRef.current
      const nextZoom = clampValue(nextZoomRaw, IC_MIN_ZOOM, IC_MAX_ZOOM)

      if (!canvasEl) {
        setZoom(nextZoom)
        return
      }

      const rect = canvasEl.getBoundingClientRect()
      const anchorPx = {
        x: anchor ? anchor.clientX - rect.left : canvasEl.clientWidth / 2,
        y: anchor ? anchor.clientY - rect.top : canvasEl.clientHeight / 2,
      }

      const anchorPoint = clampInArea({
        xUm: (anchorPx.x + canvasEl.scrollLeft - dieOriginPx.x) / scale,
        yUm: (anchorPx.y + canvasEl.scrollTop - dieOriginPx.y) / scale,
      })

      setZoom(nextZoom)

      window.requestAnimationFrame(() => {
        const nextCanvas = canvasRef.current
        if (!nextCanvas) return

        const nextScale = UM_TO_PX * nextZoom
        const nextDieWidthPx = design.area.widthUm * nextScale
        const nextDieHeightPx = design.area.heightUm * nextScale
        const nextCanvasWidthPx = Math.max(viewportSize.width + 520, nextDieWidthPx + 520)
        const nextCanvasHeightPx = Math.max(viewportSize.height + 360, nextDieHeightPx + 360)
        const nextDieOriginPx = {
          x: (nextCanvasWidthPx - nextDieWidthPx) / 2,
          y: (nextCanvasHeightPx - nextDieHeightPx) / 2,
        }

        nextCanvas.scrollTo({
          left: Math.max(0, anchorPoint.xUm * nextScale + nextDieOriginPx.x - anchorPx.x),
          top: Math.max(0, anchorPoint.yUm * nextScale + nextDieOriginPx.y - anchorPx.y),
        })
      })
    },
    [
      clampInArea,
      design.area.heightUm,
      design.area.widthUm,
      dieOriginPx.x,
      dieOriginPx.y,
      scale,
      viewportSize.height,
      viewportSize.width,
    ],
  )

  const fitZoom = React.useCallback(() => {
    if (!canvasRef.current) return
    const fitW = (canvasRef.current.clientWidth * 0.74) / (design.area.widthUm * UM_TO_PX)
    const fitH = (canvasRef.current.clientHeight * 0.82) / (design.area.heightUm * UM_TO_PX)
    const nextZoom = clampValue(Math.min(fitW, fitH), IC_MIN_ZOOM, IC_MAX_ZOOM)
    setZoom(nextZoom)
  }, [design.area.heightUm, design.area.widthUm])

  const zoomOut = React.useCallback(() => {
    applyZoom(zoom / ZOOM_BUTTON_FACTOR)
  }, [applyZoom, zoom])

  const zoomIn = React.useCallback(() => {
    applyZoom(zoom * ZOOM_BUTTON_FACTOR)
  }, [applyZoom, zoom])

  React.useEffect(() => {
    const el = canvasRef.current
    if (!el) return

    setViewportSize({ width: el.clientWidth, height: el.clientHeight })

    const observer = new ResizeObserver(() => {
      setViewportSize({ width: el.clientWidth, height: el.clientHeight })
    })
    observer.observe(el)
    return () => observer.disconnect()
  }, [])

  React.useEffect(() => {
    centerDieInView()
  }, [centerDieInView])

  const closeContextMenu = React.useCallback(() => {
    setContextMenu(null)
  }, [])

  const updatePinById = React.useCallback(
    (pinId: string, updater: (pin: IcPin) => IcPin) => {
      setDesign((prev) => ({
        ...prev,
        pins: prev.pins.map((pin) => (pin.id === pinId ? normalizePinPlacement(updater(pin), prev.area) : pin)),
      }))
    },
    [setDesign],
  )

  const deletePinById = React.useCallback(
    (pinId: string) => {
      setDesign((prev) => ({
        ...prev,
        pins: prev.pins.filter((pin) => pin.id !== pinId),
      }))
      setSelectedPinId((prev) => (prev === pinId ? null : prev))
    },
    [setDesign],
  )

  const deleteLabelById = React.useCallback(
    (labelId: string) => {
      setDesign((prev) => ({
        ...prev,
        labels: prev.labels.filter((label) => label.id !== labelId),
      }))
      setSelectedLabelId((prev) => (prev === labelId ? null : prev))
    },
    [setDesign],
  )

  const addPinAtPoint = React.useCallback(
    (point: { xUm: number; yUm: number }, forcedSide?: IcPinSide) => {
      const side = forcedSide ?? inferNearestPinSide(point, design.area)
      const placement = normalizePinPositionForSide(side, point, design.area)
      const nextPin: IcPin = {
        id: nextId("P", design.pins.map((pin) => pin.id)),
        name: nextAvailablePinName(design.pins),
        side,
        ...placement,
      }

      setDesign((prev) => ({
        ...prev,
        pins: [...prev.pins, normalizePinPlacement(nextPin, prev.area)],
      }))

      setSelectedShapeIds([])
      setSelectedLabelId(null)
      setSelectedPinId(nextPin.id)
      setCursorUm({ xUm: nextPin.xUm, yUm: nextPin.yUm })
    },
    [design.area, design.pins, setDesign],
  )

  const addPin = React.useCallback(() => {
    if (selectedPin) {
      addPinAtPoint({ xUm: selectedPin.xUm, yUm: selectedPin.yUm }, selectedPin.side)
      return
    }

    addPinAtPoint({ xUm: design.area.widthUm / 2, yUm: PIN_EDGE_INSET_UM }, "top")
  }, [addPinAtPoint, design.area.widthUm, selectedPin])

  const updateShapeById = React.useCallback(
    (shapeId: string, updater: (shape: IcRect, area: IcDesign["area"]) => IcRect) => {
      setDesign((prev) => ({
        ...prev,
        shapes: prev.shapes.map((shape) =>
          shape.id === shapeId ? clampShapeToArea(updater(shape, prev.area), prev.area) : shape,
        ),
      }))
    },
    [setDesign],
  )

  const rotateSelectedShape90 = React.useCallback(() => {
    if (selectedShapeIds.length === 0) return
    const selected = new Set(selectedShapeIds)
    setDesign((prev) => ({
      ...prev,
      shapes: prev.shapes.map((shape) =>
        selected.has(shape.id) ? rotateRect90InArea(shape, prev.area) : shape,
      ),
    }))
  }, [selectedShapeIds, setDesign])

  const nearestContextPin = React.useMemo(() => {
    if (!contextMenu || pinAnchors.length === 0) return null

    let best: IcPinAnchor | null = null
    let bestDistance = Number.POSITIVE_INFINITY

    for (const pin of pinAnchors) {
      const distance = Math.hypot(pin.xUm - contextMenu.pointUm.xUm, pin.yUm - contextMenu.pointUm.yUm)
      if (distance < bestDistance) {
        bestDistance = distance
        best = pin
      }
    }

    return best
  }, [contextMenu, pinAnchors])

  const resolvePrimitivePoint = React.useCallback(
    (preferred?: { xUm: number; yUm: number }) => {
      if (preferred) {
        return clampInArea(preferred)
      }

      const hasCursorPlacement = cursorUm.xUm > 0 || cursorUm.yUm > 0
      if (hasCursorPlacement) {
        return clampInArea(cursorUm)
      }

      return clampInArea({
        xUm: design.area.widthUm / 2,
        yUm: design.area.heightUm / 2,
      })
    },
    [clampInArea, cursorUm, design.area.heightUm, design.area.widthUm],
  )

  const placeRectAt = React.useCallback(
    (point: { xUm: number; yUm: number }) => {
      const shape: IcRect = {
        id: nextId("R", design.shapes.map((s) => s.id)),
        layer: design.activeLayer,
        xUm: point.xUm,
        yUm: point.yUm,
        widthUm: 40,
        heightUm: 24,
      }
      setDesign((prev) => ({ ...prev, shapes: [...prev.shapes, shape] }))
      setSelectedShapeIds([shape.id])
      setSelectedLabelId(null)
      setSelectedPinId(null)
    },
    [design.activeLayer, design.shapes, setDesign],
  )

  const placePrimitiveAt = React.useCallback(
    (primitive: IcPrimitiveKind, point: { xUm: number; yUm: number }) => {
      let primaryShapeId: string | null = null

      setDesign((prev) => {
        const shapeIds = prev.shapes.map((shape) => shape.id)
        const labelIds = prev.labels.map((label) => label.id)
        const addedShapes: IcRect[] = []
        const addedLabels: IcDesign["labels"] = []

        const nextShapeId = () => {
          const id = nextId("R", shapeIds)
          shapeIds.push(id)
          return id
        }

        const nextLabelId = () => {
          const id = nextId("N", labelIds)
          labelIds.push(id)
          return id
        }

        const addShape = (layer: IcLayer, xUm: number, yUm: number, widthUm: number, heightUm: number) => {
          const shape = clampShapeToArea(
            {
              id: nextShapeId(),
              layer,
              xUm: snapUm(xUm),
              yUm: snapUm(yUm),
              widthUm: snapUm(widthUm),
              heightUm: snapUm(heightUm),
            },
            prev.area,
          )

          if (!primaryShapeId) {
            primaryShapeId = shape.id
          }

          addedShapes.push(shape)
        }

        const addLabel = (text: string, xUm: number, yUm: number) => {
          const requestedPoint = {
            xUm: clampValue(snapUm(xUm), 0, prev.area.widthUm),
            yUm: clampValue(snapUm(yUm), 0, prev.area.heightUm),
          }
          const attachShape = pickLabelAttachShape(addedShapes, requestedPoint)
          const attachedCenter = attachShape ? shapeCenter(attachShape) : requestedPoint

          addedLabels.push({
            id: nextLabelId(),
            text,
            xUm: attachedCenter.xUm,
            yUm: attachedCenter.yUm,
            attachedShapeId: attachShape?.id,
          })
        }

        const x = clampValue(snapUm(point.xUm), 0, prev.area.widthUm)
        const y = clampValue(snapUm(point.yUm), 0, prev.area.heightUm)

        if (primitive === "nmos") {
          addShape("P_SUB", x - 36, y - 24, 72, 48)
          addShape("OD", x - 24, y - 10, 48, 20)
          addShape("POLY", x - 4, y - 20, 8, 40)
          addShape("M1", x - 26, y - 10, 8, 20)
          addShape("M1", x + 18, y - 10, 8, 20)
          addShape("CONT", x - 24, y - 2, 4, 4)
          addShape("CONT", x + 20, y - 2, 4, 4)
          addLabel("NMOS", x - 16, y - 30)
        } else if (primitive === "pmos") {
          addShape("N_SUB", x - 36, y - 24, 72, 48)
          addShape("OD", x - 24, y - 10, 48, 20)
          addShape("POLY", x - 4, y - 20, 8, 40)
          addShape("M1", x - 26, y - 10, 8, 20)
          addShape("M1", x + 18, y - 10, 8, 20)
          addShape("CONT", x - 24, y - 2, 4, 4)
          addShape("CONT", x + 20, y - 2, 4, 4)
          addLabel("PMOS", x - 16, y - 30)
        } else if (primitive === "resistor") {
          addShape("RES", x - 30, y - 6, 60, 12)
          addShape("M1", x - 38, y - 8, 8, 16)
          addShape("M1", x + 30, y - 8, 8, 16)
          addLabel("RES", x - 10, y - 16)
        } else {
          addShape("M1", x - 24, y - 16, 48, 32)
          addShape("CAP", x - 18, y - 12, 36, 24)
          addShape("M2", x - 14, y - 8, 28, 16)
          addShape("V1", x - 2, y - 2, 4, 4)
          addLabel("CAP", x - 10, y - 24)
        }

        return {
          ...prev,
          shapes: [...prev.shapes, ...addedShapes],
          labels: [...prev.labels, ...addedLabels],
        }
      })

      if (primaryShapeId) {
        setSelectedShapeIds([primaryShapeId])
      }
      setSelectedLabelId(null)
      setSelectedPinId(null)
      setTool("select")
    },
    [setDesign],
  )

  const placeViaAt = React.useCallback(
    (point: { xUm: number; yUm: number }) => {
      const layer = design.activeLayer === "CONT" || design.activeLayer === "V1" ? design.activeLayer : "CONT"
      setDesign((prev) => ({
        ...prev,
        vias: [
          ...prev.vias,
          { id: nextId("V", prev.vias.map((v) => v.id)), layer, xUm: point.xUm, yUm: point.yUm, sizeUm: 8 },
        ],
      }))
      setSelectedShapeIds([])
      setSelectedLabelId(null)
      setSelectedPinId(null)
    },
    [design.activeLayer, setDesign],
  )

  const addLabelToShape = React.useCallback(
    (shapeId: string, text: string) => {
      const cleanText = text.trim()
      if (!cleanText) return false

      let createdOrUpdatedId: string | null = null

      setDesign((prev) => {
        const shape = prev.shapes.find((candidate) => candidate.id === shapeId)
        if (!shape) return prev

        const center = shapeCenter(shape)
        const existing = prev.labels.find((label) => label.text === cleanText)
        if (existing) {
          createdOrUpdatedId = existing.id
          return {
            ...prev,
            labels: prev.labels.map((label) =>
              label.id === existing.id
                ? {
                    ...label,
                    xUm: center.xUm,
                    yUm: center.yUm,
                    attachedShapeId: shapeId,
                  }
                : label,
            ),
          }
        }

        const nextLabelId = nextId("N", prev.labels.map((label) => label.id))
        createdOrUpdatedId = nextLabelId

        return {
          ...prev,
          labels: [
            ...prev.labels,
            {
              id: nextLabelId,
              text: cleanText,
              xUm: center.xUm,
              yUm: center.yUm,
              attachedShapeId: shapeId,
            },
          ],
        }
      })

      if (createdOrUpdatedId) {
        setSelectedShapeIds([])
        setSelectedPinId(null)
        setSelectedLabelId(createdOrUpdatedId)
      }

      return Boolean(createdOrUpdatedId)
    },
    [setDesign],
  )

  const connectPinAnchor = React.useCallback(
    (pin: IcPinAnchor, options?: { placeVia?: boolean; placeLabel?: boolean }) => {
      const placeVia = options?.placeVia ?? true
      const placeLabel = options?.placeLabel ?? true

      const point = {
        xUm: Math.max(0, Math.min(design.area.widthUm, snapUm(pin.xUm))),
        yUm: Math.max(0, Math.min(design.area.heightUm, snapUm(pin.yUm))),
      }

      if (placeVia) {
        const layer = design.activeLayer === "CONT" || design.activeLayer === "V1" ? design.activeLayer : "CONT"
        setDesign((prev) => {
          const hasNearbyVia = prev.vias.some((via) => Math.hypot(via.xUm - point.xUm, via.yUm - point.yUm) <= 4)
          if (hasNearbyVia) return prev
          return {
            ...prev,
            vias: [
              ...prev.vias,
              { id: nextId("V", prev.vias.map((via) => via.id)), layer, xUm: point.xUm, yUm: point.yUm, sizeUm: 8 },
            ],
          }
        })
      }

      if (placeLabel) {
        const targetShape = pickLabelAttachShape(design.shapes, point)
        if (targetShape) {
          addLabelToShape(targetShape.id, pin.nodeName)
        }
      }

      setSelectedShapeIds([])
      setSelectedLabelId(null)
      setSelectedPinId(pin.pinId)
      setCursorUm(point)
    },
    [addLabelToShape, design.activeLayer, design.area.heightUm, design.area.widthUm, design.shapes, setDesign],
  )

  const placeLabelAt = React.useCallback(
    (point: { xUm: number; yUm: number }, initialText = "NET") => {
      const text = window.prompt("IC label text", initialText) ?? ""
      if (!text) return
      const targetShape = pickLabelAttachShape(design.shapes, point)
      if (!targetShape) {
        window.alert("Labels must be placed on IC geometry (shape/net).")
        return
      }
      addLabelToShape(targetShape.id, text)
    },
    [addLabelToShape, design.shapes],
  )

  const onCanvasDown = React.useCallback(
    (event: React.PointerEvent<HTMLDivElement>) => {
      if (event.button !== 0) return
      closeContextMenu()
      if (dragState) return

      const canvasEl = canvasRef.current
      if (!canvasEl) return
      const rect = canvasEl.getBoundingClientRect()

      const point = clampInArea(
        toDiePoint(
          event.clientX,
          event.clientY,
          rect,
          dieOriginPx,
          scale,
          canvasEl.scrollLeft,
          canvasEl.scrollTop,
        ),
      )

      if (tool === "rect") {
        placeRectAt(point)
        return
      }

      if (tool === "via") {
        placeViaAt(point)
        return
      }

      if (tool === "label") {
        placeLabelAt(point)
        return
      }

      if (tool === "measure") {
        if (!measureStartUm || measureEndUm) {
          setMeasureStartUm(point)
          setMeasureEndUm(null)
        } else {
          setMeasureEndUm(point)
        }
        return
      }

      if (tool === "select") {
        const additive = event.shiftKey
        setMarqueeState({
          startUm: point,
          currentUm: point,
          additive,
        })
        setSelectedLabelId(null)
        if (!additive) {
          setSelectedShapeIds([])
        }
        setSelectedPinId(null)
      }
    },
    [
      clampInArea,
      closeContextMenu,
      dieOriginPx.x,
      dieOriginPx.y,
      dragState,
      placeLabelAt,
      placeRectAt,
      placeViaAt,
      scale,
      setMarqueeState,
      measureEndUm,
      measureStartUm,
      tool,
    ],
  )

  const applyDragAtCursor = React.useCallback(
    (cursor: { xUm: number; yUm: number }) => {
      if (!dragState) return

      const target =
        dragState.kind === "shape-resize" || dragState.kind === "shape-group"
          ? cursor
          : clampInArea({
              xUm: cursor.xUm - dragState.offsetUm.xUm,
              yUm: cursor.yUm - dragState.offsetUm.yUm,
            })

      setDesign((prev) => {
        if (dragState.kind === "shape-group") {
          const deltaX = cursor.xUm - dragState.pointerStartUm.xUm
          const deltaY = cursor.yUm - dragState.pointerStartUm.yUm
          const selected = new Set(dragState.ids)

          return {
            ...prev,
            shapes: prev.shapes.map((shape) =>
              selected.has(shape.id)
                ? clampShapeToArea(
                    {
                      ...shape,
                      xUm: (dragState.originById[shape.id]?.xUm ?? shape.xUm) + deltaX,
                      yUm: (dragState.originById[shape.id]?.yUm ?? shape.yUm) + deltaY,
                    },
                    prev.area,
                  )
                : shape,
            ),
          }
        }

        if (dragState.kind === "shape-resize") {
          return {
            ...prev,
            shapes: prev.shapes.map((shape) =>
              shape.id === dragState.id
                ? resizeShapeFromHandle(shape, dragState.handle, cursor, prev.area)
                : shape,
            ),
          }
        }

        if (dragState.kind === "pin") {
          return {
            ...prev,
            pins: prev.pins.map((pin) =>
              pin.id === dragState.id
                ? normalizePinPlacement(
                    {
                      ...pin,
                      xUm: target.xUm,
                      yUm: target.yUm,
                    },
                    prev.area,
                  )
                : pin,
            ),
          }
        }

        if (dragState.kind === "via") {
          return {
            ...prev,
            vias: prev.vias.map((via) =>
              via.id === dragState.id ? { ...via, xUm: target.xUm, yUm: target.yUm } : via,
            ),
          }
        }

        return {
          ...prev,
          labels: prev.labels.map((label) =>
            label.id === dragState.id
              ? (() => {
                  const preferredShape = label.attachedShapeId
                    ? prev.shapes.find((shape) => shape.id === label.attachedShapeId && pointInShape(target, shape))
                    : null
                  const attachedShape = preferredShape ?? pickLabelAttachShape(prev.shapes, target)
                  if (!attachedShape) return label
                  const center = shapeCenter(attachedShape)
                  return {
                    ...label,
                    xUm: center.xUm,
                    yUm: center.yUm,
                    attachedShapeId: attachedShape.id,
                  }
                })()
              : label,
          ),
        }
      })
    },
    [clampInArea, dragState, setDesign],
  )

  React.useEffect(() => {
    if (!dragState) return

    const onWindowPointerMove = (event: PointerEvent) => {
      const canvasEl = canvasRef.current
      if (!canvasEl) return
      const rect = canvasEl.getBoundingClientRect()
      const cursor = clampInArea(
        toDiePoint(
          event.clientX,
          event.clientY,
          rect,
          dieOriginPx,
          scale,
          canvasEl.scrollLeft,
          canvasEl.scrollTop,
        ),
      )

      setCursorUm(cursor)
      applyDragAtCursor(cursor)
    }

    const stopDrag = () => {
      setDragState(null)
    }

    window.addEventListener("pointermove", onWindowPointerMove)
    window.addEventListener("pointerup", stopDrag)
    window.addEventListener("pointercancel", stopDrag)

    return () => {
      window.removeEventListener("pointermove", onWindowPointerMove)
      window.removeEventListener("pointerup", stopDrag)
      window.removeEventListener("pointercancel", stopDrag)
    }
  }, [applyDragAtCursor, clampInArea, dieOriginPx, dragState, scale])

  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName
      if (tag === "INPUT" || tag === "SELECT" || tag === "TEXTAREA") return

      if (e.key === "Escape") {
        closeContextMenu()
        if (tool === "measure") {
          setMeasureStartUm(null)
          setMeasureEndUm(null)
        }
        return
      }

      if (e.key.toLowerCase() === "m") {
        e.preventDefault()
        setTool("measure")
        return
      }

      if (e.key === "+" || e.key === "=") {
        e.preventDefault()
        zoomIn()
        return
      }

      if (e.key === "-" || e.key === "_") {
        e.preventDefault()
        zoomOut()
        return
      }

      if (e.key.toLowerCase() === "r" && selectedShapeIds.length > 0) {
        e.preventDefault()
        rotateSelectedShape90()
        return
      }

      if (e.key !== "Delete" && e.key !== "Backspace") return

      if (selectedShapeIds.length > 0) {
        const selected = new Set(selectedShapeIds)
        setDesign((prev) => ({
          ...prev,
          shapes: prev.shapes.filter((shape) => !selected.has(shape.id)),
          labels: prev.labels.filter((label) => !label.attachedShapeId || !selected.has(label.attachedShapeId)),
        }))
        setSelectedShapeIds([])
        setSelectedLabelId(null)
        return
      }

      if (selectedLabelId) {
        deleteLabelById(selectedLabelId)
        return
      }

      if (selectedPinId) {
        deletePinById(selectedPinId)
      }
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [
    closeContextMenu,
    deleteLabelById,
    deletePinById,
    rotateSelectedShape90,
    selectedLabelId,
    selectedPinId,
    selectedShapeIds,
    setMeasureEndUm,
    setMeasureStartUm,
    setDesign,
    setTool,
    tool,
    zoomIn,
    zoomOut,
  ])

  return (
    <div className="h-full w-full">
      <div
        className={`absolute left-3 top-3 z-20 w-72 max-h-[calc(100%-1.5rem)] overflow-y-auto rounded-sm border border-slate-600 bg-[#10121b] p-3 font-mono text-xs text-slate-200 space-y-3 ${
          showFloatingUi ? "" : "hidden"
        }`}
      >
        <div className="text-[11px] uppercase tracking-wider text-fuchsia-200">IC editor · {componentId ?? "component"}</div>

        <div className="grid grid-cols-2 gap-2">
          <label>
            <span className="text-slate-400">Area width (µm)</span>
            <input
              data-testid="ic-area-width"
              type="number"
              value={design.area.widthUm}
              min={50}
              className="mt-0.5 w-full rounded border border-slate-700 bg-slate-950 px-2 py-1"
              onChange={(e) => {
                const nextWidth = Math.max(50, Number(e.target.value) || 50)
                setDesign((prev) => {
                  const area = { ...prev.area, widthUm: nextWidth }
                  return {
                    ...prev,
                    area,
                    pins: prev.pins.map((pin) => normalizePinPlacement(pin, area)),
                  }
                })
              }}
            />
          </label>
          <label>
            <span className="text-slate-400">Area height (µm)</span>
            <input
              data-testid="ic-area-height"
              type="number"
              value={design.area.heightUm}
              min={50}
              className="mt-0.5 w-full rounded border border-slate-700 bg-slate-950 px-2 py-1"
              onChange={(e) => {
                const nextHeight = Math.max(50, Number(e.target.value) || 50)
                setDesign((prev) => {
                  const area = { ...prev.area, heightUm: nextHeight }
                  return {
                    ...prev,
                    area,
                    pins: prev.pins.map((pin) => normalizePinPlacement(pin, area)),
                  }
                })
              }}
            />
          </label>
        </div>

        <div className="grid grid-cols-2 gap-2">
          <label>
            <span className="text-slate-400">Material</span>
            <select
              value={design.material}
              className="mt-0.5 w-full rounded border border-slate-700 bg-slate-950 px-2 py-1"
              onChange={(e) => setDesign((prev) => ({ ...prev, material: e.target.value as IcDesign["material"] }))}
            >
              <option>BulkCMOS</option>
              <option>SOI</option>
              <option>SiGe</option>
              <option>GaAs</option>
            </select>
          </label>

          <label>
            <span className="text-slate-400">Foundry / PDK</span>
            <select
              data-testid="ic-pdk-select"
              value={design.pdkId}
              className="mt-0.5 w-full rounded border border-slate-700 bg-slate-950 px-2 py-1"
              onChange={(e) => {
                const nextPdkId = e.target.value as IcPdkId
                const nextPdk = getIcPdk(nextPdkId)
                setDesign((prev) => ({
                  ...prev,
                  pdkId: nextPdkId,
                  processNodeNm: nextPdk.processNodeNm,
                }))
              }}
            >
              {icPdkList.map((pdk) => (
                <option key={pdk.id} value={pdk.id}>
                  {pdk.foundry} · {pdk.displayName}
                </option>
              ))}
            </select>
          </label>
        </div>

        <div className="grid grid-cols-2 gap-2">
          <label>
            <span className="text-slate-400">Layer</span>
            <select
              data-testid="ic-active-layer"
              value={design.activeLayer}
              className="mt-0.5 w-full rounded border border-slate-700 bg-slate-950 px-2 py-1"
              onChange={(e) => setDesign((prev) => ({ ...prev, activeLayer: e.target.value as IcLayer }))}
            >
              {selectedPdk.layerOrder.map((layer) => (
                <option key={layer} value={layer}>
                  {layerDisplayName[layer]}
                </option>
              ))}
            </select>
          </label>

          <div className="rounded border border-slate-700 bg-slate-900/60 px-2 py-1 text-[10px] text-slate-300">
            Process: {selectedPdk.processNodeNm} nm
            <br />
            Magic tech: <span className="text-fuchsia-200">{selectedPdk.magicTechName}</span>
            <br />
            Layer map: <span className="text-fuchsia-200">{activeLayerDisplayName}</span> → {magicLayerName}
          </div>
        </div>

        <div>
          <div className="mb-1 text-slate-400">Tools</div>
          <div className="grid grid-cols-4 gap-1">
            {(["select", "rect", "via", "label", "measure"] as IcTool[]).map((name) => (
              <button
                key={name}
                data-testid={`ic-tool-${name}`}
                className={`rounded border px-2 py-1 ${
                  tool === name
                    ? "border-fuchsia-400/70 bg-fuchsia-500/15 text-fuchsia-200"
                    : "border-slate-700 bg-slate-800 hover:bg-slate-700"
                }`}
                onClick={() => setTool(name)}
              >
                {name}
              </button>
            ))}
          </div>
        </div>

        <div>
          <div className="mb-1 text-slate-400">Quick devices / materials</div>
          <div className="grid grid-cols-2 gap-1">
            <button
              data-testid="ic-primitive-nmos"
              className="rounded border border-slate-700 bg-slate-800 px-2 py-1 hover:bg-slate-700"
              onClick={() => placePrimitiveAt("nmos", resolvePrimitivePoint())}
            >
              NMOS
            </button>
            <button
              data-testid="ic-primitive-pmos"
              className="rounded border border-slate-700 bg-slate-800 px-2 py-1 hover:bg-slate-700"
              onClick={() => placePrimitiveAt("pmos", resolvePrimitivePoint())}
            >
              PMOS
            </button>
            <button
              data-testid="ic-primitive-resistor"
              className="rounded border border-slate-700 bg-slate-800 px-2 py-1 hover:bg-slate-700"
              onClick={() => placePrimitiveAt("resistor", resolvePrimitivePoint())}
            >
              Resistor
            </button>
            <button
              data-testid="ic-primitive-capacitor"
              className="rounded border border-slate-700 bg-slate-800 px-2 py-1 hover:bg-slate-700"
              onClick={() => placePrimitiveAt("capacitor", resolvePrimitivePoint())}
            >
              Capacitor
            </button>
          </div>
          <div className="mt-1 text-[10px] text-slate-500">
            Places helper geometry at cursor (or die center if cursor has not moved yet).
          </div>
        </div>

        <div className="rounded-sm border border-slate-700 bg-slate-900/70 px-2 py-1 text-[11px] text-slate-300">
          Active tool: <span className="font-semibold text-fuchsia-200">{tool}</span>
          <br />
          Left-click empty die to place. Drag existing geometry directly with left mouse.
        </div>

        <div className="grid grid-cols-3 gap-2">
          <button
            className="rounded border border-slate-700 bg-slate-800 px-2 py-1"
            onClick={zoomOut}
          >
            Zoom -
          </button>
          <button
            className="rounded border border-slate-700 bg-slate-800 px-2 py-1"
            onClick={zoomIn}
          >
            Zoom +
          </button>
          <button className="rounded border border-slate-700 bg-slate-800 px-2 py-1" onClick={fitZoom}>
            Fit
          </button>
        </div>

        <div className="grid grid-cols-2 gap-2">
          <div data-testid="ic-zoom-readout" className="col-span-2 text-[11px] text-slate-400">
            Zoom: {(zoom * 100).toFixed(0)}% · 0.5 cm ≈ {icScalePerHalfCm}
          </div>
          <button className="col-span-2 rounded border border-slate-700 bg-slate-800 px-2 py-1" onClick={centerDieInView}>
            Center view
          </button>
          <div className="col-span-2 text-[10px] text-slate-500">
            Use <span className="text-fuchsia-200">Ctrl + mouse wheel</span> (or pinch) for continuous zoom. Max zoom reaches ~1 nm per 0.5 cm.
          </div>
        </div>

        <div className="rounded-sm border border-slate-700 bg-slate-900/70 px-2 py-1 text-[11px] text-slate-300">
          Tool reference
          <ul className="ml-4 mt-1 list-disc space-y-0.5 text-slate-400">
            <li>Select a <span className="text-fuchsia-200">foundry/PDK</span> first, then draw with that PDK layer naming.</li>
            <li>Select a layer, then use <span className="text-fuchsia-200">rect</span> to place geometry.</li>
            <li>Use <span className="text-fuchsia-200">via</span> to drop contacts/vias on CONT or V1.</li>
            <li>Use <span className="text-fuchsia-200">label</span> for net names (labels attach to existing geometry).</li>
            <li>Use <span className="text-fuchsia-200">measure</span> to click two die points and read ΔX/ΔY/distance.</li>
            <li>Use quick devices to drop starter NMOS/PMOS/resistor/capacitor layouts in one click.</li>
            <li>In <span className="text-fuchsia-200">select</span> mode, drag existing shapes, vias, labels, and pins directly.</li>
            <li>Use <span className="text-fuchsia-200">Ctrl + wheel / pinch</span> for continuous zooming.</li>
            <li><span className="text-fuchsia-200">Shift+click</span> adds/removes shapes from selection.</li>
            <li>Drag on empty die in select mode to box-select multiple shapes.</li>
            <li>Drag white corner handles on a selected shape to resize it on-canvas.</li>
            <li>Use <span className="text-fuchsia-200">R</span> to rotate selected shape by 90°.</li>
            <li>Each PCB footprint pin is mapped here with a known node name (e.g., <span className="text-fuchsia-200">U1_PIN_1</span>).</li>
            <li>Click a shape/pin/label to edit context; <span className="text-amber-200">Delete</span> removes selected shape, pin, or label.</li>
            <li>Double-click any PCB footprint to enter this IC editor.</li>
            <li>Use <span className="text-fuchsia-200">right-click</span> on die for quick geometry actions.</li>
            <li>Hotkey <span className="text-cyan-200">M</span> switches to measure mode; <span className="text-rose-200">Esc</span> clears active measurement.</li>
          </ul>
        </div>

        <div className="rounded-sm border border-slate-700 bg-slate-900/70 px-2 py-1 text-[11px] text-slate-300">
          Footprint pins ({pinAnchors.length})
          <div className="mt-1 text-[10px] text-slate-400">
            Selected pin: {selectedPinAnchor ? `PIN ${selectedPinAnchor.pinName} → ${selectedPinAnchor.nodeName}` : "none"}
          </div>

          <div className="mt-1 grid grid-cols-2 gap-1">
            <button
              className="rounded border border-slate-700 bg-slate-800 px-2 py-1 text-[10px]"
              onClick={addPin}
            >
              Add pin
            </button>
            <button
              className="rounded border border-rose-500/60 bg-rose-900/20 px-2 py-1 text-[10px] disabled:opacity-40"
              disabled={!selectedPinId}
              onClick={() => {
                if (!selectedPinId) return
                deletePinById(selectedPinId)
              }}
            >
              Delete pin
            </button>
          </div>

          {selectedPinAnchor ? (
            <div className="mt-1 grid grid-cols-2 gap-1">
              <button
                className="rounded border border-slate-700 bg-slate-800 px-2 py-1 text-[10px]"
                onClick={() => connectPinAnchor(selectedPinAnchor, { placeVia: false, placeLabel: true })}
              >
                Label pin
              </button>
              <button
                className="rounded border border-emerald-500/60 bg-emerald-900/20 px-2 py-1 text-[10px]"
                onClick={() => connectPinAnchor(selectedPinAnchor, { placeVia: true, placeLabel: true })}
              >
                Connect pin
              </button>
            </div>
          ) : null}

          <ul className="mt-1 max-h-28 space-y-1 overflow-auto text-[10px]">
            {pinAnchors.map((pin) => {
              const isSelected = selectedPinId === pin.pinId
              return (
                <li key={`ic-pin-${pin.pinId}`} className="rounded border border-slate-700 bg-slate-800/50 px-1.5 py-1">
                  <div className="flex items-center justify-between gap-1">
                    <button
                      className={`rounded border px-1.5 py-0.5 ${
                        isSelected ? "border-fuchsia-400/70 bg-fuchsia-500/15 text-fuchsia-200" : "border-slate-700 bg-slate-800"
                      }`}
                      onClick={() => {
                        setSelectedShapeIds([])
                        setSelectedLabelId(null)
                        setSelectedPinId(pin.pinId)
                        setCursorUm({ xUm: pin.xUm, yUm: pin.yUm })
                      }}
                    >
                      PIN {pin.pinName}
                    </button>
                    <button
                      className="rounded border border-emerald-500/60 bg-emerald-900/20 px-1.5 py-0.5"
                      onClick={() => connectPinAnchor(pin, { placeVia: true, placeLabel: true })}
                    >
                      connect
                    </button>
                  </div>
                  <div className="mt-0.5 text-slate-400">{pin.nodeName} • {pin.side}</div>
                </li>
              )
            })}
          </ul>
        </div>

        <div className="rounded-sm border border-slate-700 bg-slate-900/70 px-2 py-1 text-[11px] text-slate-300">
          Cross-section guide (schematic)
          <ol className="mt-1 space-y-0.5 text-[10px] text-slate-400">
            {crossSectionLayers.map((layer) => {
              const active = layer === design.activeLayer
              return (
                <li key={layer} className="flex items-center justify-between gap-2">
                  <span className="flex items-center gap-1.5">
                    <span className="inline-block h-2 w-2 rounded-sm" style={{ background: layerColor[layer] }} />
                    {layerDisplayName[layer]}
                  </span>
                  <span className={active ? "text-fuchsia-200" : "text-slate-500"}>{active ? "active" : ""}</span>
                </li>
              )
            })}
          </ol>
          <div className="mt-1 text-[10px] text-slate-500">{layerDescription[design.activeLayer]}</div>
          <div className="mt-1 text-[10px] text-slate-500">Rect tool draws layer geometry; via tool places CONT/V1 links between conductor levels.</div>
        </div>

        <div className="rounded border border-slate-700 bg-slate-900/60 px-2 py-2 text-[11px] text-slate-300 space-y-2">
          <div className="text-[10px] uppercase tracking-wider text-slate-400">Excitation / power source</div>
          <div className="grid grid-cols-2 gap-2">
            <label>
              <span className="text-slate-400">Source kind</span>
              <select
                value={sourceKind}
                className="mt-0.5 w-full rounded border border-slate-700 bg-slate-950 px-2 py-1"
                onChange={(event) => {
                  const nextKind = event.target.value as SimulationExcitationSpec["kind"]
                  setSourceKind(nextKind)
                  if (nextKind === "VoltageSource" && sourceValue === 0.001) {
                    setSourceValue(1.2)
                  }
                  if (nextKind === "CurrentSource" && sourceValue === 1.2) {
                    setSourceValue(0.001)
                  }
                }}
              >
                <option value="VoltageSource">Voltage source</option>
                <option value="CurrentSource">Current source</option>
              </select>
            </label>
            <label>
              <span className="text-slate-400">Mode</span>
              <select
                value={sourceMode}
                className="mt-0.5 w-full rounded border border-slate-700 bg-slate-950 px-2 py-1"
                onChange={(event) => setSourceMode(event.target.value as SimulationExcitationMode)}
              >
                <option value="dc">DC</option>
                <option value="ac-sine">AC sine</option>
              </select>
            </label>
            <label>
              <span className="text-slate-400">+ node</span>
              <input
                value={sourcePositiveNode}
                className="mt-0.5 w-full rounded border border-slate-700 bg-slate-950 px-2 py-1"
                onChange={(event) => setSourcePositiveNode(event.target.value || "vin")}
              />
            </label>
            <label>
              <span className="text-slate-400">- node / GND</span>
              <input
                value={sourceNegativeNode}
                className="mt-0.5 w-full rounded border border-slate-700 bg-slate-950 px-2 py-1"
                onChange={(event) => setSourceNegativeNode(event.target.value || "gnd")}
              />
            </label>
            <label>
              <span className="text-slate-400">
                {sourceMode === "ac-sine" ? "Amplitude" : "Value"} ({sourceKind === "VoltageSource" ? "V" : "A"})
              </span>
              <input
                type="number"
                step="any"
                value={sourceValue}
                className="mt-0.5 w-full rounded border border-slate-700 bg-slate-950 px-2 py-1"
                onChange={(event) => setSourceValue(Number(event.target.value))}
              />
            </label>

            {sourceMode === "ac-sine" ? (
              <label>
                <span className="text-slate-400">Frequency (Hz)</span>
                <input
                  type="number"
                  min={0.001}
                  step="any"
                  value={sourceFrequencyHz}
                  className="mt-0.5 w-full rounded border border-slate-700 bg-slate-950 px-2 py-1"
                  onChange={(event) => setSourceFrequencyHz(Math.max(0.001, Number(event.target.value) || 50))}
                />
              </label>
            ) : null}

            {sourceMode === "ac-sine" ? (
              <label>
                <span className="text-slate-400">DC offset ({sourceKind === "VoltageSource" ? "V" : "A"})</span>
                <input
                  type="number"
                  step="any"
                  value={sourceDcOffset}
                  className="mt-0.5 w-full rounded border border-slate-700 bg-slate-950 px-2 py-1"
                  onChange={(event) => setSourceDcOffset(Number(event.target.value) || 0)}
                />
              </label>
            ) : null}
          </div>

          <div className="text-[10px] text-slate-500">
            Battery: Voltage source + DC. Current pull: Current source + DC. AC mains: sine mode with RMS-to-amplitude conversion.
          </div>
        </div>

        <button
          data-testid="ic-simulate"
          className="w-full rounded border border-emerald-500/60 bg-emerald-900/20 px-2 py-1"
          onClick={() => {
            void onSimulate("ic", buildSimulationFromIc(design, excitationSpec))
          }}
        >
          Run transient (Full design)
        </button>

        <div className="grid grid-cols-2 gap-2">
          <button
            data-testid="ic-preview-mag"
            className="rounded border border-slate-700 bg-slate-800 px-2 py-1"
            onClick={previewMagicMag}
          >
            Preview .mag
          </button>
          <button
            data-testid="ic-download-mag"
            className="rounded border border-fuchsia-500/60 bg-fuchsia-900/20 px-2 py-1"
            onClick={exportMagicMag}
          >
            Download .mag
          </button>
        </div>

        <div className="rounded border border-slate-700 bg-slate-900/60 px-2 py-2 text-[10px] text-slate-300">
          <div className="text-slate-400">
            Magic export preview ({selectedPdk.magicTechName})
          </div>
          <pre data-testid="ic-mag-preview" className="mt-1 max-h-24 overflow-auto whitespace-pre-wrap break-all text-[10px] text-slate-200">
            {magPreview || "No preview yet. Use Preview .mag or Download .mag."}
          </pre>
        </div>

        <button className="w-full rounded border border-slate-700 bg-slate-800 px-2 py-1" onClick={onClose}>
          Back to PCB editor
        </button>

        <div className="rounded border border-slate-700 bg-slate-900/60 px-2 py-1 text-[11px] text-slate-300">
          <div className="flex items-center justify-between gap-2">
            <span>Measurement</span>
            <button
              className="rounded border border-slate-700 bg-slate-800 px-1.5 py-0.5 text-[10px]"
              onClick={() => {
                setMeasureStartUm(null)
                setMeasureEndUm(null)
              }}
            >
              Clear
            </button>
          </div>
          {activeMeasurement ? (
            <div className="mt-1 space-y-0.5 text-[10px] text-slate-300">
              <div>ΔX: {formatUm(activeMeasurement.dxUm)} · ΔY: {formatUm(activeMeasurement.dyUm)}</div>
              <div>Length: <span className="text-cyan-300">{formatUm(activeMeasurement.lengthUm)}</span></div>
            </div>
          ) : (
            <div className="mt-1 text-[10px] text-slate-500">Select <span className="text-cyan-200">measure</span> and click two die points.</div>
          )}
        </div>

        <div className="text-[11px] text-slate-400">
          Cursor: ({cursorUm.xUm.toFixed(1)} µm, {cursorUm.yUm.toFixed(1)} µm)
        </div>
      </div>

      <div
        ref={canvasRef}
        className="absolute inset-0 overflow-auto"
        onWheel={(event) => {
          if (!event.ctrlKey && !event.metaKey) return
          event.preventDefault()
          const factor = Math.exp(-event.deltaY * ZOOM_WHEEL_SENSITIVITY)
          applyZoom(zoom * factor, { clientX: event.clientX, clientY: event.clientY })
        }}
        onContextMenu={(event) => {
          event.preventDefault()
          const canvasEl = canvasRef.current
          if (!canvasEl) return
          const rect = canvasEl.getBoundingClientRect()
          const point = clampInArea(
            toDiePoint(
              event.clientX,
              event.clientY,
              rect,
              dieOriginPx,
              scale,
              canvasEl.scrollLeft,
              canvasEl.scrollTop,
            ),
          )
          setCursorUm(point)
          setContextMenu({
            clientX: event.clientX,
            clientY: event.clientY,
            pointUm: point,
          })
        }}
        onPointerMove={(event) => {
          const canvasEl = canvasRef.current
          if (!canvasEl) return
          const rect = canvasEl.getBoundingClientRect()
          const cursor = clampInArea(
            toDiePoint(
              event.clientX,
              event.clientY,
              rect,
              dieOriginPx,
              scale,
              canvasEl.scrollLeft,
              canvasEl.scrollTop,
            ),
          )
          setCursorUm(cursor)

          if (marqueeState) {
            setMarqueeState((prev) => (prev ? { ...prev, currentUm: cursor } : prev))
            return
          }

          applyDragAtCursor(cursor)
        }}
        onPointerUp={() => {
          if (marqueeState) {
            const minX = Math.min(marqueeState.startUm.xUm, marqueeState.currentUm.xUm)
            const maxX = Math.max(marqueeState.startUm.xUm, marqueeState.currentUm.xUm)
            const minY = Math.min(marqueeState.startUm.yUm, marqueeState.currentUm.yUm)
            const maxY = Math.max(marqueeState.startUm.yUm, marqueeState.currentUm.yUm)
            const tinyBox = Math.abs(maxX - minX) < 1 && Math.abs(maxY - minY) < 1

            if (!tinyBox) {
              const boxedIds = design.shapes
                .filter((shape) => {
                  const centerX = shape.xUm + shape.widthUm / 2
                  const centerY = shape.yUm + shape.heightUm / 2
                  return centerX >= minX && centerX <= maxX && centerY >= minY && centerY <= maxY
                })
                .map((shape) => shape.id)

              if (marqueeState.additive) {
                setSelectedShapeIds((prev) => Array.from(new Set([...prev, ...boxedIds])))
              } else {
                setSelectedShapeIds(boxedIds)
              }
            }

            setMarqueeState(null)
          }

          setDragState(null)
        }}
        onPointerCancel={() => {
          setDragState(null)
          setMarqueeState(null)
        }}
        onPointerDown={onCanvasDown}
      >
        <div className="relative bg-[#140919]" style={{ width: canvasWidthPx, height: canvasHeightPx }}>
          <div
            data-testid="ic-die"
            className="absolute border-2 border-fuchsia-500/70 bg-fuchsia-950/20"
            style={{
              left: dieOriginPx.x,
              top: dieOriginPx.y,
              width: dieWidthPx,
              height: dieHeightPx,
            }}
          >
            <svg className="absolute inset-0 h-full w-full">
              {[...design.shapes]
                .sort((a, b) => canonicalIcLayers.indexOf(a.layer) - canonicalIcLayers.indexOf(b.layer))
                .map((shape) => (
                <rect
                  key={shape.id}
                  data-shape-id={shape.id}
                  data-selected={selectedShapeIds.includes(shape.id) ? "true" : "false"}
                  x={shape.xUm * scale}
                  y={shape.yUm * scale}
                  width={shape.widthUm * scale}
                  height={shape.heightUm * scale}
                  fill={layerColor[shape.layer]}
                  stroke={selectedShapeIds.includes(shape.id) ? "#f8fafc" : "#111827"}
                  strokeWidth={selectedShapeIds.includes(shape.id) ? 2 : 1}
                  className="cursor-move"
                  onPointerDown={(event) => {
                    if (tool === "measure") return
                    event.stopPropagation()
                    setMarqueeState(null)
                    setSelectedLabelId(null)
                    const canvasEl = canvasRef.current
                    if (!canvasEl) return
                    const rect = canvasEl.getBoundingClientRect()
                    const pointer = clampInArea(
                      toDiePoint(
                        event.clientX,
                        event.clientY,
                        rect,
                        dieOriginPx,
                        scale,
                        canvasEl.scrollLeft,
                        canvasEl.scrollTop,
                      ),
                    )

                    if (event.shiftKey) {
                      setSelectedShapeIds((prev) =>
                        prev.includes(shape.id) ? prev.filter((id) => id !== shape.id) : [...prev, shape.id],
                      )
                      return
                    }

                    const selectedNow = selectedShapeIdsRef.current
                    const clickedIsSelected = selectedNow.includes(shape.id)
                    const dragIds = clickedIsSelected && selectedNow.length > 0 ? selectedNow : [shape.id]
                    if (!clickedIsSelected) {
                      setSelectedShapeIds([shape.id])
                    }

                    const originById = Object.fromEntries(
                      design.shapes
                        .filter((candidate) => dragIds.includes(candidate.id))
                        .map((candidate) => [candidate.id, { xUm: candidate.xUm, yUm: candidate.yUm }]),
                    )

                    setSelectedLabelId(null)
                    setSelectedPinId(null)
                    setDragState({
                      kind: "shape-group",
                      ids: dragIds,
                      pointerStartUm: pointer,
                      originById,
                    })
                  }}
                />
              ))}

              {selectedShape ? (
                (["nw", "ne", "se", "sw"] as IcResizeHandle[]).map((handle) => {
                  const xPx =
                    handle === "ne" || handle === "se"
                      ? (selectedShape.xUm + selectedShape.widthUm) * scale
                      : selectedShape.xUm * scale
                  const yPx =
                    handle === "sw" || handle === "se"
                      ? (selectedShape.yUm + selectedShape.heightUm) * scale
                      : selectedShape.yUm * scale
                  const half = RESIZE_HANDLE_SIZE_PX / 2

                  return (
                    <rect
                      key={`ic-resize-handle-${selectedShape.id}-${handle}`}
                      x={xPx - half}
                      y={yPx - half}
                      width={RESIZE_HANDLE_SIZE_PX}
                      height={RESIZE_HANDLE_SIZE_PX}
                      fill="#f8fafc"
                      stroke="#312e81"
                      strokeWidth={1.2}
                      style={{ cursor: resizeHandleCursor[handle] }}
                      onPointerDown={(event) => {
                        if (tool === "measure") return
                        event.stopPropagation()
                        setMarqueeState(null)
                        setSelectedShapeIds([selectedShape.id])
                        setSelectedLabelId(null)
                        setSelectedPinId(null)
                        setDragState({
                          kind: "shape-resize",
                          id: selectedShape.id,
                          handle,
                        })
                      }}
                    />
                  )
                })
              ) : null}

              {pinAnchors.map((pin) => {
                const isSelected = selectedPinId === pin.pinId
                const edgePoint = {
                  xUm:
                    pin.side === "left"
                      ? 0
                      : pin.side === "right"
                        ? design.area.widthUm
                        : pin.xUm,
                  yUm:
                    pin.side === "top"
                      ? 0
                      : pin.side === "bottom"
                        ? design.area.heightUm
                        : pin.yUm,
                }
                const textAnchor = pin.side === "right" ? "end" : "start"
                const textDxUm = pin.side === "right" ? -4 : 4
                const textDyUm = pin.side === "top" ? 9 : pin.side === "bottom" ? -5 : 3

                return (
                  <g
                    key={`ic-pin-anchor-${pin.pinId}`}
                    className="cursor-pointer"
                    onPointerDown={(event) => {
                        if (tool === "measure") return
                      event.stopPropagation()
                      setMarqueeState(null)
                      const canvasEl = canvasRef.current
                      if (!canvasEl) return
                      const rect = canvasEl.getBoundingClientRect()
                      const pointer = clampInArea(
                        toDiePoint(
                          event.clientX,
                          event.clientY,
                          rect,
                          dieOriginPx,
                          scale,
                          canvasEl.scrollLeft,
                          canvasEl.scrollTop,
                        ),
                      )

                      const point = { xUm: pin.xUm, yUm: pin.yUm }
                      setSelectedShapeIds([])
                      setSelectedLabelId(null)
                      setSelectedPinId(pin.pinId)
                      setCursorUm(point)

                      if (tool === "label") {
                        connectPinAnchor(pin, { placeVia: false, placeLabel: true })
                        return
                      }

                      if (tool === "via") {
                        connectPinAnchor(pin, { placeVia: true, placeLabel: false })
                        return
                      }

                      if (tool === "select") {
                        setDragState({
                          kind: "pin",
                          id: pin.pinId,
                          offsetUm: {
                            xUm: pointer.xUm - pin.xUm,
                            yUm: pointer.yUm - pin.yUm,
                          },
                        })
                      }
                    }}
                  >
                    <line
                      x1={edgePoint.xUm * scale}
                      y1={edgePoint.yUm * scale}
                      x2={pin.xUm * scale}
                      y2={pin.yUm * scale}
                      stroke={isSelected ? "#f0abfc" : "#facc15"}
                      strokeWidth={1.2}
                    />
                    <circle
                      cx={pin.xUm * scale}
                      cy={pin.yUm * scale}
                      r={Math.max(2.2, 2.8 * zoom)}
                      fill={isSelected ? "#d946ef" : "#f59e0b"}
                      stroke="#111827"
                      strokeWidth={1}
                    />
                    <text
                      x={(pin.xUm + textDxUm) * scale}
                      y={(pin.yUm + textDyUm) * scale}
                      fill={isSelected ? "#f5d0fe" : "#fde68a"}
                      fontSize={Math.max(8, 8 + zoom * 0.9)}
                      textAnchor={textAnchor}
                    >
                      {pin.pinName}
                    </text>
                  </g>
                )
              })}

              <g pointerEvents="none">
                <line
                  x1={cursorUm.xUm * scale}
                  y1={0}
                  x2={cursorUm.xUm * scale}
                  y2={design.area.heightUm * scale}
                  stroke="rgba(196,181,253,0.35)"
                  strokeWidth={1}
                  strokeDasharray="3 4"
                />
                <line
                  x1={0}
                  y1={cursorUm.yUm * scale}
                  x2={design.area.widthUm * scale}
                  y2={cursorUm.yUm * scale}
                  stroke="rgba(196,181,253,0.35)"
                  strokeWidth={1}
                  strokeDasharray="3 4"
                />
              </g>

              {activeMeasurement ? (
                <g pointerEvents="none">
                  <line
                    x1={activeMeasurement.start.xUm * scale}
                    y1={activeMeasurement.start.yUm * scale}
                    x2={activeMeasurement.end.xUm * scale}
                    y2={activeMeasurement.end.yUm * scale}
                    stroke="#22d3ee"
                    strokeWidth={1.3}
                    strokeDasharray="4 3"
                  />
                  <circle
                    cx={activeMeasurement.start.xUm * scale}
                    cy={activeMeasurement.start.yUm * scale}
                    r={2.4}
                    fill="#22d3ee"
                    stroke="#0f172a"
                    strokeWidth={0.8}
                  />
                  <circle
                    cx={activeMeasurement.end.xUm * scale}
                    cy={activeMeasurement.end.yUm * scale}
                    r={2.4}
                    fill="#f8fafc"
                    stroke="#0f172a"
                    strokeWidth={0.8}
                  />
                  <text
                    x={activeMeasurement.mid.xUm * scale + 6}
                    y={activeMeasurement.mid.yUm * scale - 6}
                    fill="#67e8f9"
                    fontSize={9}
                    stroke="#0f172a"
                    strokeWidth={0.45}
                  >
                    {formatUm(activeMeasurement.lengthUm)}
                  </text>
                </g>
              ) : null}

              {marqueeState ? (
                <rect
                  x={Math.min(marqueeState.startUm.xUm, marqueeState.currentUm.xUm) * scale}
                  y={Math.min(marqueeState.startUm.yUm, marqueeState.currentUm.yUm) * scale}
                  width={Math.max(0, Math.abs(marqueeState.currentUm.xUm - marqueeState.startUm.xUm) * scale)}
                  height={Math.max(0, Math.abs(marqueeState.currentUm.yUm - marqueeState.startUm.yUm) * scale)}
                  fill="rgba(168,85,247,0.14)"
                  stroke="rgba(233,213,255,0.9)"
                  strokeWidth={1}
                  strokeDasharray="5 4"
                />
              ) : null}

              {design.vias.map((via) => (
                <rect
                  key={via.id}
                  data-via-id={via.id}
                  x={via.xUm * scale}
                  y={via.yUm * scale}
                  width={via.sizeUm * scale}
                  height={via.sizeUm * scale}
                  fill={via.layer === "CONT" ? "#a855f7" : "#facc15"}
                  stroke="#0f172a"
                  strokeWidth={1}
                  className="cursor-move"
                  onPointerDown={(event) => {
                    if (tool === "measure") return
                    event.stopPropagation()
                    setMarqueeState(null)
                    const canvasEl = canvasRef.current
                    if (!canvasEl) return
                    const rect = canvasEl.getBoundingClientRect()
                    const pointer = clampInArea(
                      toDiePoint(
                        event.clientX,
                        event.clientY,
                        rect,
                        dieOriginPx,
                        scale,
                        canvasEl.scrollLeft,
                        canvasEl.scrollTop,
                      ),
                    )
                    setSelectedShapeIds([])
                    setSelectedLabelId(null)
                    setSelectedPinId(null)
                    setDragState({
                      kind: "via",
                      id: via.id,
                      offsetUm: {
                        xUm: pointer.xUm - via.xUm,
                        yUm: pointer.yUm - via.yUm,
                      },
                    })
                  }}
                />
              ))}
            </svg>

            {design.labels.map((label) => (
              <div
                key={label.id}
                data-label-id={label.id}
                data-selected={selectedLabelId === label.id ? "true" : "false"}
                className={`absolute cursor-move text-[10px] font-semibold ${
                  selectedLabelId === label.id ? "text-cyan-100" : "text-cyan-300"
                }`}
                style={{ left: label.xUm * scale, top: label.yUm * scale }}
                onPointerDown={(event) => {
                  if (tool === "measure") return
                  event.stopPropagation()
                  setMarqueeState(null)
                  if (tool !== "select") return
                  const canvasEl = canvasRef.current
                  if (!canvasEl) return
                  const rect = canvasEl.getBoundingClientRect()
                  const pointer = clampInArea(
                    toDiePoint(
                      event.clientX,
                      event.clientY,
                      rect,
                      dieOriginPx,
                      scale,
                      canvasEl.scrollLeft,
                      canvasEl.scrollTop,
                    ),
                  )
                  setSelectedShapeIds([])
                  setSelectedPinId(null)
                  setSelectedLabelId(label.id)
                  setDragState({
                    kind: "label",
                    id: label.id,
                    offsetUm: {
                      xUm: pointer.xUm - label.xUm,
                      yUm: pointer.yUm - label.yUm,
                    },
                  })
                }}
              >
                {label.text}
              </div>
            ))}
          </div>
        </div>
      </div>

      {contextMenu ? (
        <div
          className="fixed z-40 w-72 max-h-[70vh] overflow-auto rounded-sm border border-slate-600 bg-[#10121b] p-2 font-mono text-xs text-slate-100"
          style={{ left: contextMenu.clientX + 8, top: contextMenu.clientY + 8 }}
          onContextMenu={(event) => event.preventDefault()}
        >
          <div className="rounded border border-slate-700 bg-slate-800/70 px-2 py-1 text-[10px] text-slate-300">
            ({contextMenu.pointUm.xUm.toFixed(1)} µm, {contextMenu.pointUm.yUm.toFixed(1)} µm)
          </div>

          {nearestContextPin ? (
            <div className="mt-1 rounded border border-amber-600/40 bg-amber-950/20 px-2 py-1 text-[10px] text-amber-100">
              Nearest pin: PIN {nearestContextPin.pinName} → {nearestContextPin.nodeName}
            </div>
          ) : null}

          <div className="mt-2 grid grid-cols-4 gap-1">
            {(["select", "rect", "via", "label", "measure"] as IcTool[]).map((name) => (
              <button
                key={`ic-ctx-tool-${name}`}
                className={`rounded border px-1.5 py-1 text-[11px] ${
                  tool === name
                    ? "border-fuchsia-400/70 bg-fuchsia-500/15 text-fuchsia-200"
                    : "border-slate-700 bg-slate-800 hover:bg-slate-700"
                }`}
                onClick={() => setTool(name)}
              >
                {name}
              </button>
            ))}
          </div>

          <div className="mt-2 grid grid-cols-4 gap-1">
            <button
              className="rounded border border-slate-700 bg-slate-800 px-1.5 py-1 text-[11px]"
              onClick={() => {
                zoomOut()
                closeContextMenu()
              }}
            >
              Zoom -
            </button>
            <button
              className="rounded border border-slate-700 bg-slate-800 px-1.5 py-1 text-[11px]"
              onClick={() => {
                zoomIn()
                closeContextMenu()
              }}
            >
              Zoom +
            </button>
            <button
              className="rounded border border-slate-700 bg-slate-800 px-1.5 py-1 text-[11px]"
              onClick={() => {
                fitZoom()
                closeContextMenu()
              }}
            >
              Fit
            </button>
            <button
              className="rounded border border-slate-700 bg-slate-800 px-1.5 py-1 text-[11px]"
              onClick={() => {
                centerDieInView()
                closeContextMenu()
              }}
            >
              Center
            </button>
          </div>

          <div className="mt-2 space-y-1">
            <button
              className="w-full rounded border border-slate-700 bg-slate-800 px-2 py-1 text-left"
              onClick={() => {
                placeRectAt(contextMenu.pointUm)
                closeContextMenu()
              }}
            >
              Place rectangle here
            </button>
            <button
              className="w-full rounded border border-slate-700 bg-slate-800 px-2 py-1 text-left"
              onClick={() => {
                placeViaAt(contextMenu.pointUm)
                closeContextMenu()
              }}
            >
              Place via/contact here
            </button>
            <button
              className="w-full rounded border border-slate-700 bg-slate-800 px-2 py-1 text-left"
              onClick={() => {
                placeLabelAt(contextMenu.pointUm)
                closeContextMenu()
              }}
            >
              Add label here
            </button>
            <button
              className="w-full rounded border border-cyan-500/60 bg-cyan-900/20 px-2 py-1 text-left"
              onClick={() => {
                setTool("measure")
                if (!measureStartUm || measureEndUm) {
                  setMeasureStartUm(contextMenu.pointUm)
                  setMeasureEndUm(null)
                } else {
                  setMeasureEndUm(contextMenu.pointUm)
                }
                closeContextMenu()
              }}
            >
              {measureStartUm && !measureEndUm ? "Measure to here" : "Measure from here"}
            </button>
            <button
              className="w-full rounded border border-slate-700 bg-slate-800 px-2 py-1 text-left"
              onClick={() => {
                placePrimitiveAt("nmos", resolvePrimitivePoint(contextMenu.pointUm))
                closeContextMenu()
              }}
            >
              Place NMOS helper here
            </button>
            <button
              className="w-full rounded border border-slate-700 bg-slate-800 px-2 py-1 text-left"
              onClick={() => {
                placePrimitiveAt("pmos", resolvePrimitivePoint(contextMenu.pointUm))
                closeContextMenu()
              }}
            >
              Place PMOS helper here
            </button>
            <button
              className="w-full rounded border border-slate-700 bg-slate-800 px-2 py-1 text-left"
              onClick={() => {
                placePrimitiveAt("resistor", resolvePrimitivePoint(contextMenu.pointUm))
                closeContextMenu()
              }}
            >
              Place resistor helper here
            </button>
            <button
              className="w-full rounded border border-slate-700 bg-slate-800 px-2 py-1 text-left"
              onClick={() => {
                placePrimitiveAt("capacitor", resolvePrimitivePoint(contextMenu.pointUm))
                closeContextMenu()
              }}
            >
              Place capacitor helper here
            </button>
            <button
              className="w-full rounded border border-fuchsia-500/60 bg-fuchsia-900/20 px-2 py-1 text-left"
              onClick={() => {
                addPinAtPoint(contextMenu.pointUm)
                closeContextMenu()
              }}
            >
              Add pin here
            </button>
            {nearestContextPin ? (
              <button
                className="w-full rounded border border-emerald-500/60 bg-emerald-900/20 px-2 py-1 text-left"
                onClick={() => {
                  connectPinAnchor(nearestContextPin, { placeVia: true, placeLabel: true })
                  closeContextMenu()
                }}
              >
                Connect nearest pin ({nearestContextPin.pinName})
              </button>
            ) : null}
            {nearestContextPin ? (
              <button
                className="w-full rounded border border-slate-700 bg-slate-800 px-2 py-1 text-left"
                onClick={() => {
                  connectPinAnchor(nearestContextPin, { placeVia: false, placeLabel: true })
                  closeContextMenu()
                }}
              >
                Label nearest pin ({nearestContextPin.nodeName})
              </button>
            ) : null}
            {nearestContextPin ? (
              <button
                className="w-full rounded border border-slate-700 bg-slate-800 px-2 py-1 text-left"
                onClick={() => {
                  const renamed = window.prompt("Rename pin", nearestContextPin.pinName)
                  if (renamed !== null) {
                    const clean = renamed.trim()
                    if (clean) {
                      updatePinById(nearestContextPin.pinId, (pin) => ({ ...pin, name: clean }))
                    }
                  }
                  closeContextMenu()
                }}
              >
                Rename nearest pin ({nearestContextPin.pinName})
              </button>
            ) : null}
            {nearestContextPin ? (
              <button
                className="w-full rounded border border-rose-500/60 bg-rose-900/20 px-2 py-1 text-left"
                onClick={() => {
                  deletePinById(nearestContextPin.pinId)
                  closeContextMenu()
                }}
              >
                Delete nearest pin ({nearestContextPin.pinName})
              </button>
            ) : null}
            <button
              className="w-full rounded border border-emerald-500/60 bg-emerald-900/20 px-2 py-1 text-left"
              onClick={() => {
                void onSimulate("ic", buildSimulationFromIc(design, excitationSpec))
                closeContextMenu()
              }}
            >
              Simulate full design
            </button>
            <button
              className="w-full rounded border border-fuchsia-500/60 bg-fuchsia-900/20 px-2 py-1 text-left"
              onClick={() => {
                exportMagicMag()
                closeContextMenu()
              }}
            >
              Export .mag ({selectedPdk.magicTechName})
            </button>
            {selectedShapeId ? (
              <button
                className="w-full rounded border border-fuchsia-500/60 bg-fuchsia-900/20 px-2 py-1 text-left"
                onClick={() => {
                  rotateSelectedShape90()
                  closeContextMenu()
                }}
              >
                Rotate selected shape 90°
              </button>
            ) : null}
            {selectedShapeId ? (
              <button
                className="w-full rounded border border-rose-500/60 bg-rose-900/20 px-2 py-1 text-left"
                onClick={() => {
                  const selected = new Set(selectedShapeIds)
                  setDesign((prev) => ({
                    ...prev,
                    shapes: prev.shapes.filter((shape) => !selected.has(shape.id)),
                    labels: prev.labels.filter((label) => !label.attachedShapeId || !selected.has(label.attachedShapeId)),
                  }))
                  setSelectedShapeIds([])
                  setSelectedLabelId(null)
                  closeContextMenu()
                }}
              >
                Delete selected shape(s)
              </button>
            ) : null}
            {selectedLabelId ? (
              <button
                className="w-full rounded border border-rose-500/60 bg-rose-900/20 px-2 py-1 text-left"
                onClick={() => {
                  deleteLabelById(selectedLabelId)
                  closeContextMenu()
                }}
              >
                Delete selected label ({selectedLabelId})
              </button>
            ) : null}
            {selectedPinId ? (
              <button
                className="w-full rounded border border-rose-500/60 bg-rose-900/20 px-2 py-1 text-left"
                onClick={() => {
                  deletePinById(selectedPinId)
                  closeContextMenu()
                }}
              >
                Delete selected pin
              </button>
            ) : null}
            <button
              className="w-full rounded border border-slate-700 bg-slate-800 px-2 py-1 text-left"
              onClick={() => {
                onClose()
                closeContextMenu()
              }}
            >
              Back to PCB editor
            </button>
          </div>
        </div>
      ) : null}

      {showFloatingUi ? (
        <div className="absolute right-3 top-3 z-20 w-64 rounded-sm border border-slate-600 bg-[#10121b] p-3 font-mono text-xs text-slate-200">
          <div className="text-[11px] uppercase tracking-wider text-slate-400">IC inspector</div>

          <div className="mt-2 space-y-3">
            <div className="rounded border border-slate-700 bg-slate-900/60 p-2">
              <div className="text-[10px] uppercase tracking-wider text-slate-400">Geometry</div>
              {selectedShape ? (
                <div className="mt-2 space-y-2">
                  <div className="font-semibold">{selectedShape.id}</div>
                  <label className="block">
                    <span className="text-slate-400">Layer</span>
                    <select
                      data-testid="ic-shape-layer"
                      className="mt-0.5 w-full rounded border border-slate-700 bg-slate-950 px-2 py-1"
                      value={selectedShape.layer}
                      onChange={(e) =>
                        setDesign((prev) => ({
                          ...prev,
                          shapes: prev.shapes.map((s) =>
                            s.id === selectedShape.id ? { ...s, layer: e.target.value as IcLayer } : s,
                          ),
                        }))
                      }
                    >
                      {selectedPdk.layerOrder.map((layer) => (
                        <option key={layer} value={layer}>
                          {layerDisplayName[layer]}
                        </option>
                      ))}
                    </select>
                  </label>
                  <div className="grid grid-cols-2 gap-2">
                    {([
                      ["X", "xUm"],
                      ["Y", "yUm"],
                      ["W", "widthUm"],
                      ["H", "heightUm"],
                    ] as const).map(([label, key]) => (
                      <label key={key} className="block">
                        <span className="text-slate-400">{label} (µm)</span>
                        <input
                          type="number"
                          value={selectedShape[key]}
                          className="mt-0.5 w-full rounded border border-slate-700 bg-slate-950 px-2 py-1"
                          onChange={(e) => {
                            const value = Math.max(1, Number(e.target.value) || 1)
                            updateShapeById(selectedShape.id, (shape) => ({
                              ...shape,
                              [key]: snapUm(value),
                            }))
                          }}
                        />
                      </label>
                    ))}
                  </div>

                  <div className="space-y-1">
                    <label className="block">
                      <span className="text-slate-400">Width slider</span>
                      <input
                        type="range"
                        min={MIN_SHAPE_SIZE_UM}
                        max={Math.max(MIN_SHAPE_SIZE_UM, design.area.widthUm)}
                        value={selectedShape.widthUm}
                        className="mt-0.5 w-full"
                        onChange={(e) => {
                          updateShapeById(selectedShape.id, (shape) => ({
                            ...shape,
                            widthUm: Number(e.target.value) || shape.widthUm,
                          }))
                        }}
                      />
                    </label>
                    <label className="block">
                      <span className="text-slate-400">Height slider</span>
                      <input
                        type="range"
                        min={MIN_SHAPE_SIZE_UM}
                        max={Math.max(MIN_SHAPE_SIZE_UM, design.area.heightUm)}
                        value={selectedShape.heightUm}
                        className="mt-0.5 w-full"
                        onChange={(e) => {
                          updateShapeById(selectedShape.id, (shape) => ({
                            ...shape,
                            heightUm: Number(e.target.value) || shape.heightUm,
                          }))
                        }}
                      />
                    </label>
                  </div>

                  <button
                    className="w-full rounded border border-fuchsia-500/60 bg-fuchsia-900/20 px-2 py-1"
                    onClick={rotateSelectedShape90}
                  >
                    Rotate shape 90°
                  </button>

                  <div className="text-[10px] text-slate-500">
                    Drag white corner handles on-canvas to resize. Hotkey: <span className="text-fuchsia-200">R</span> rotates selected shape.
                  </div>
                </div>
              ) : (
                <div className="mt-2 text-slate-500">No shape selected.</div>
              )}
            </div>

            <div className="rounded border border-slate-700 bg-slate-900/60 p-2">
              <div className="flex items-center justify-between gap-2">
                <div className="text-[10px] uppercase tracking-wider text-slate-400">Pins</div>
                <button
                  className="rounded border border-slate-700 bg-slate-800 px-1.5 py-0.5 text-[10px]"
                  onClick={addPin}
                >
                  + pin
                </button>
              </div>

              {selectedPin ? (
                <div className="mt-2 space-y-2">
                  <div className="font-semibold">PIN {selectedPin.name}</div>
                  <div className="text-[10px] text-slate-400">Node: {pinNodeName(componentId, selectedPin.name)}</div>
                  <label className="block">
                    <span className="text-slate-400">Name</span>
                    <input
                      value={selectedPin.name}
                      className="mt-0.5 w-full rounded border border-slate-700 bg-slate-950 px-2 py-1"
                      onChange={(e) => {
                        const clean = e.target.value.trim()
                        updatePinById(selectedPin.id, (pin) => ({
                          ...pin,
                          name: clean || pin.name,
                        }))
                      }}
                    />
                  </label>

                  <div className="grid grid-cols-2 gap-2">
                    <label className="block">
                      <span className="text-slate-400">Side</span>
                      <select
                        value={selectedPin.side}
                        className="mt-0.5 w-full rounded border border-slate-700 bg-slate-950 px-2 py-1"
                        onChange={(e) => {
                          updatePinById(selectedPin.id, (pin) => ({
                            ...pin,
                            side: e.target.value as IcPinSide,
                          }))
                        }}
                      >
                        <option value="top">top</option>
                        <option value="bottom">bottom</option>
                        <option value="left">left</option>
                        <option value="right">right</option>
                      </select>
                    </label>
                    <button
                      className="self-end rounded border border-rose-500/60 bg-rose-900/20 px-2 py-1"
                      onClick={() => deletePinById(selectedPin.id)}
                    >
                      Delete pin
                    </button>
                  </div>

                  <div className="grid grid-cols-2 gap-2">
                    <label className="block">
                      <span className="text-slate-400">X (µm)</span>
                      <input
                        type="number"
                        value={selectedPin.xUm}
                        className="mt-0.5 w-full rounded border border-slate-700 bg-slate-950 px-2 py-1"
                        onChange={(e) => {
                          const value = Number(e.target.value)
                          if (!Number.isFinite(value)) return
                          updatePinById(selectedPin.id, (pin) => ({ ...pin, xUm: value }))
                        }}
                      />
                    </label>
                    <label className="block">
                      <span className="text-slate-400">Y (µm)</span>
                      <input
                        type="number"
                        value={selectedPin.yUm}
                        className="mt-0.5 w-full rounded border border-slate-700 bg-slate-950 px-2 py-1"
                        onChange={(e) => {
                          const value = Number(e.target.value)
                          if (!Number.isFinite(value)) return
                          updatePinById(selectedPin.id, (pin) => ({ ...pin, yUm: value }))
                        }}
                      />
                    </label>
                  </div>

                  <div className="text-[10px] text-slate-500">
                    Pins stay edge-aligned by side. Drag pin markers or edit X/Y to change placement.
                  </div>
                </div>
              ) : (
                <div className="mt-2 text-slate-500">No pin selected.</div>
              )}
            </div>
          </div>
        </div>
      ) : null}
    </div>
  )
}
