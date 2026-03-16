import * as React from "react"

import type { SimulationRequest } from "@/types/simulation"

import {
  MM_TO_PX,
  type LayoutLabel,
  type MetricPoint,
  type PcbDesign,
  type PcbFootprint,
  type PcbLayer,
  type PcbMaterial,
  type PcbRoute,
  type PcbSurfaceFinish,
  type PcbSoldermaskColor,
} from "./layout-model"
import {
  buildSimulationFromPcb,
  type SimulationExcitationMode,
  type SimulationExcitationSpec,
} from "./simulation-builders"

type PcbTool = "select" | "footprint" | "route" | "via" | "label" | "measure"
type PcbDragKind = "footprint" | "via" | "label"

type PcbDragState =
  | {
      kind: "footprint-group"
      ids: string[]
      pointerStartMm: MetricPoint
      originById: Record<string, MetricPoint>
    }
  | {
      kind: "route"
      id: string
      pointerStartMm: MetricPoint
      originPoints: MetricPoint[]
    }
  | {
      kind: Exclude<PcbDragKind, "footprint">
      id: string
      offsetMm: MetricPoint
    }

type PcbRouteAttachment = {
  routeId: string
  netName: string
  pointMm: MetricPoint
  distanceMm: number
}

type PcbMarqueeState = {
  startMm: MetricPoint
  currentMm: MetricPoint
  additive: boolean
}

type PcbContextMenuState = {
  clientX: number
  clientY: number
  pointMm: MetricPoint
}

export type FootprintPinLayout = {
  name: string
  xNorm: number
  yNorm: number
}

export type FootprintBodySize = {
  widthMm: number
  heightMm: number
}

const DEFAULT_FOOTPRINT_BODY_WIDTH_MM = 8
const DEFAULT_FOOTPRINT_BODY_HEIGHT_MM = 5
const MIN_FOOTPRINT_BODY_WIDTH_MM = 3
const MIN_FOOTPRINT_BODY_HEIGHT_MM = 2
const MAX_FOOTPRINT_BODY_WIDTH_MM = 24
const MAX_FOOTPRINT_BODY_HEIGHT_MM = 24
const PCB_MIN_ZOOM = 0.05
const PCB_MAX_ZOOM = 512
const ZOOM_BUTTON_FACTOR = 1.18
const ZOOM_WHEEL_SENSITIVITY = 0.0015
const HALF_CM_PX = (5 / 25.4) * 96

type Props = {
  showFloatingUi?: boolean
  design: PcbDesign
  onDesignChange: (updater: (prev: PcbDesign) => PcbDesign) => void
  footprintPinLayoutsById?: Record<string, FootprintPinLayout[]>
  footprintBodySizeById?: Record<string, FootprintBodySize>
  onOpenIcEditor: (footprint: Pick<PcbFootprint, "id" | "pads" | "labels">) => void
  onSimulate: (source: "pcb", request: SimulationRequest) => Promise<void> | void
}

function nextId(prefix: string, ids: string[]) {
  let i = 1
  while (ids.includes(`${prefix}${i}`)) i += 1
  return `${prefix}${i}`
}

function toBoardPoint(
  clientX: number,
  clientY: number,
  boardRect: DOMRect,
  boardOriginPx: { x: number; y: number },
  scalePxPerMm: number,
  scrollLeftPx: number,
  scrollTopPx: number,
) {
  const xMm = (clientX - boardRect.left + scrollLeftPx - boardOriginPx.x) / scalePxPerMm
  const yMm = (clientY - boardRect.top + scrollTopPx - boardOriginPx.y) / scalePxPerMm
  return { xMm, yMm }
}

function snapMm(value: number, gridMm = 0.25) {
  return Math.round(value / gridMm) * gridMm
}

function formatMm(value: number) {
  return `${value.toFixed(3)} mm`
}

function distanceMm(a: MetricPoint, b: MetricPoint) {
  return Math.hypot(a.xMm - b.xMm, a.yMm - b.yMm)
}

function polylineLengthMm(points: MetricPoint[]) {
  if (points.length < 2) return 0
  let total = 0
  for (let i = 1; i < points.length; i += 1) {
    total += distanceMm(points[i - 1], points[i])
  }
  return total
}

function collectRoutePoints(design: PcbDesign) {
  return design.routes.flatMap((r) => r.points)
}

function nearestJoinPoint(point: MetricPoint, candidates: MetricPoint[], thresholdMm = 1.2): MetricPoint {
  let best: MetricPoint | null = null
  let bestDist = Number.POSITIVE_INFINITY
  for (const c of candidates) {
    const d = distanceMm(point, c)
    if (d < bestDist) {
      bestDist = d
      best = c
    }
  }
  return best && bestDist <= thresholdMm ? best : point
}

function projectPointToSegment(point: MetricPoint, a: MetricPoint, b: MetricPoint) {
  const abX = b.xMm - a.xMm
  const abY = b.yMm - a.yMm
  const lenSq = abX * abX + abY * abY

  if (lenSq <= 1e-9) {
    return {
      pointMm: { xMm: a.xMm, yMm: a.yMm },
      distanceMm: distanceMm(point, a),
    }
  }

  const tRaw = ((point.xMm - a.xMm) * abX + (point.yMm - a.yMm) * abY) / lenSq
  const t = Math.max(0, Math.min(1, tRaw))
  const projected = {
    xMm: a.xMm + abX * t,
    yMm: a.yMm + abY * t,
  }

  return {
    pointMm: projected,
    distanceMm: distanceMm(point, projected),
  }
}

function nearestPointOnRoute(route: PcbRoute, point: MetricPoint) {
  if (route.points.length === 0) {
    return {
      pointMm: point,
      distanceMm: Number.POSITIVE_INFINITY,
    }
  }

  if (route.points.length === 1) {
    return {
      pointMm: route.points[0],
      distanceMm: distanceMm(point, route.points[0]),
    }
  }

  let best = {
    pointMm: route.points[0],
    distanceMm: Number.POSITIVE_INFINITY,
  }

  for (let i = 1; i < route.points.length; i += 1) {
    const candidate = projectPointToSegment(point, route.points[i - 1], route.points[i])
    if (candidate.distanceMm < best.distanceMm) {
      best = candidate
    }
  }

  return best
}

function findNearestRouteAttachment(routes: PcbRoute[], point: MetricPoint, thresholdMm: number): PcbRouteAttachment | null {
  let best: PcbRouteAttachment | null = null

  for (const route of routes) {
    const projected = nearestPointOnRoute(route, point)
    if (!best || projected.distanceMm < best.distanceMm) {
      best = {
        routeId: route.id,
        netName: route.netName,
        pointMm: projected.pointMm,
        distanceMm: projected.distanceMm,
      }
    }
  }

  if (!best) return null
  if (best.distanceMm > thresholdMm) return null
  return best
}

function clampRouteTranslationDelta(
  originPoints: MetricPoint[],
  rawDeltaX: number,
  rawDeltaY: number,
  boardWidthMm: number,
  boardHeightMm: number,
) {
  if (originPoints.length === 0) {
    return { deltaX: 0, deltaY: 0 }
  }

  const minX = Math.min(...originPoints.map((point) => point.xMm))
  const maxX = Math.max(...originPoints.map((point) => point.xMm))
  const minY = Math.min(...originPoints.map((point) => point.yMm))
  const maxY = Math.max(...originPoints.map((point) => point.yMm))

  const deltaX = Math.max(-minX, Math.min(boardWidthMm - maxX, rawDeltaX))
  const deltaY = Math.max(-minY, Math.min(boardHeightMm - maxY, rawDeltaY))

  return { deltaX, deltaY }
}

function buildPadRowOffsets(count: number, yMm: number) {
  if (count <= 0) return []
  if (count === 1) return [{ xMm: 0, yMm }]

  const spanMm = 5.6
  const stepMm = spanMm / (count - 1)
  const startMm = -spanMm / 2
  return Array.from({ length: count }, (_, i) => ({ xMm: startMm + i * stepMm, yMm }))
}

function rotateOffset(offset: MetricPoint, rotationDeg: number): MetricPoint {
  const theta = (rotationDeg * Math.PI) / 180
  const cos = Math.cos(theta)
  const sin = Math.sin(theta)
  return {
    xMm: offset.xMm * cos - offset.yMm * sin,
    yMm: offset.xMm * sin + offset.yMm * cos,
  }
}

function normalizeRotationDeg(rotationDeg: number) {
  const normalized = rotationDeg % 360
  return normalized < 0 ? normalized + 360 : normalized
}

function sanitizeFootprintBodySize(size?: FootprintBodySize): FootprintBodySize {
  const widthMm = Number.isFinite(size?.widthMm)
    ? (size?.widthMm as number)
    : DEFAULT_FOOTPRINT_BODY_WIDTH_MM
  const heightMm = Number.isFinite(size?.heightMm)
    ? (size?.heightMm as number)
    : DEFAULT_FOOTPRINT_BODY_HEIGHT_MM

  return {
    widthMm: Math.max(MIN_FOOTPRINT_BODY_WIDTH_MM, Math.min(MAX_FOOTPRINT_BODY_WIDTH_MM, widthMm)),
    heightMm: Math.max(MIN_FOOTPRINT_BODY_HEIGHT_MM, Math.min(MAX_FOOTPRINT_BODY_HEIGHT_MM, heightMm)),
  }
}

function resolvedFootprintBodySize(
  fp: PcbFootprint,
  footprintBodySizeById: Record<string, FootprintBodySize>,
): FootprintBodySize {
  return sanitizeFootprintBodySize(footprintBodySizeById[fp.id])
}

function defaultFootprintPinLayouts(fp: PcbFootprint, bodySize: FootprintBodySize): FootprintPinLayout[] {
  const bodyWidthMm = Math.max(1, bodySize.widthMm)
  const bodyHeightMm = Math.max(1, bodySize.heightMm)
  const topPadCount = Math.min(4, fp.pads.length)
  const bottomPadCount = Math.max(0, Math.min(4, fp.pads.length - topPadCount))
  const xSpanMm = Math.max(1.2, Math.min(bodyWidthMm - 0.8, bodyWidthMm * 0.72))
  const yOffsetMm = Math.max(0.45, Math.min(bodyHeightMm * 0.38, bodyHeightMm / 2 - 0.25))

  const localOffsets = [
    ...buildPadRowOffsets(topPadCount, -yOffsetMm).map((offset) => ({
      ...offset,
      xMm: (offset.xMm / 5.6) * xSpanMm,
    })),
    ...buildPadRowOffsets(bottomPadCount, yOffsetMm).map((offset) => ({
      ...offset,
      xMm: (offset.xMm / 5.6) * xSpanMm,
    })),
  ]

  return localOffsets.map((offset, index) => ({
    name: fp.pads[index] ?? `${index + 1}`,
    xNorm: Math.max(0, Math.min(1, (offset.xMm + bodyWidthMm / 2) / bodyWidthMm)),
    yNorm: Math.max(0, Math.min(1, (offset.yMm + bodyHeightMm / 2) / bodyHeightMm)),
  }))
}

function resolvedFootprintPinLayouts(
  fp: PcbFootprint,
  footprintPinLayoutsById: Record<string, FootprintPinLayout[]>,
  footprintBodySizeById: Record<string, FootprintBodySize>,
): FootprintPinLayout[] {
  const bodySize = resolvedFootprintBodySize(fp, footprintBodySizeById)
  const custom = footprintPinLayoutsById[fp.id]
  if (!custom || custom.length === 0) {
    return defaultFootprintPinLayouts(fp, bodySize)
  }

  return custom.map((pin, index) => ({
    name: pin.name || fp.pads[index] || `${index + 1}`,
    xNorm: Math.max(0, Math.min(1, pin.xNorm)),
    yNorm: Math.max(0, Math.min(1, pin.yNorm)),
  }))
}

function footprintPadPoints(
  fp: PcbFootprint,
  footprintPinLayoutsById: Record<string, FootprintPinLayout[]>,
  footprintBodySizeById: Record<string, FootprintBodySize>,
) {
  const bodySize = resolvedFootprintBodySize(fp, footprintBodySizeById)
  const pinLayouts = resolvedFootprintPinLayouts(fp, footprintPinLayoutsById, footprintBodySizeById)

  return pinLayouts.map((pin) => {
    const offset = {
      xMm: (pin.xNorm - 0.5) * bodySize.widthMm,
      yMm: (pin.yNorm - 0.5) * bodySize.heightMm,
    }
    const rotated = rotateOffset(offset, fp.rotationDeg)
    return {
      xMm: fp.xMm + rotated.xMm,
      yMm: fp.yMm + rotated.yMm,
    }
  })
}

function collectPadPoints(
  design: PcbDesign,
  footprintPinLayoutsById: Record<string, FootprintPinLayout[]>,
  footprintBodySizeById: Record<string, FootprintBodySize>,
) {
  return design.footprints.flatMap((fp) => footprintPadPoints(fp, footprintPinLayoutsById, footprintBodySizeById))
}

export function PcbEditor({
  showFloatingUi = true,
  design,
  onDesignChange,
  footprintPinLayoutsById = {},
  footprintBodySizeById = {},
  onOpenIcEditor,
  onSimulate,
}: Props) {
  const canvasRef = React.useRef<HTMLDivElement | null>(null)

  const setDesign = onDesignChange
  const [zoom, setZoom] = React.useState(1)
  const [viewportSize, setViewportSize] = React.useState({ width: 1200, height: 800 })
  const [tool, setTool] = React.useState<PcbTool>("select")
  const [activeLayer, setActiveLayer] = React.useState<PcbLayer>("F.Cu")
  const [routeWidthMm, setRouteWidthMm] = React.useState(0.25)
  const [routeNetName, setRouteNetName] = React.useState("NET1")
  const [sourceKind, setSourceKind] = React.useState<SimulationExcitationSpec["kind"]>("VoltageSource")
  const [sourceMode, setSourceMode] = React.useState<SimulationExcitationMode>("dc")
  const [sourceValue, setSourceValue] = React.useState(3.3)
  const [sourceFrequencyHz, setSourceFrequencyHz] = React.useState(50)
  const [sourceDcOffset, setSourceDcOffset] = React.useState(0)
  const [sourcePositiveNode, setSourcePositiveNode] = React.useState("vin")
  const [sourceNegativeNode, setSourceNegativeNode] = React.useState("gnd")
  const [pendingRoute, setPendingRoute] = React.useState<MetricPoint[]>([])
  const [cursorMm, setCursorMm] = React.useState<MetricPoint>({ xMm: 0, yMm: 0 })
  const [selectedFootprintIds, setSelectedFootprintIds] = React.useState<string[]>(
    design.footprints[0]?.id ? [design.footprints[0].id] : [],
  )
  const [selectedRouteId, setSelectedRouteId] = React.useState<string | null>(null)
  const [selectedLabelId, setSelectedLabelId] = React.useState<string | null>(null)
  const [selectedViaId, setSelectedViaId] = React.useState<string | null>(null)
  const selectedFootprintIdsRef = React.useRef<string[]>(selectedFootprintIds)
  const setSelectedFootprintIdsSynced = React.useCallback(
    (next: string[] | ((prev: string[]) => string[])) => {
      const previous = selectedFootprintIdsRef.current
      const resolved = typeof next === "function" ? next(previous) : next
      selectedFootprintIdsRef.current = resolved
      setSelectedFootprintIds(resolved)
    },
    [],
  )
  const [dragState, setDragState] = React.useState<PcbDragState | null>(null)
  const [marqueeState, setMarqueeState] = React.useState<PcbMarqueeState | null>(null)
  const [contextMenu, setContextMenu] = React.useState<PcbContextMenuState | null>(null)
  const [measureStartMm, setMeasureStartMm] = React.useState<MetricPoint | null>(null)
  const [measureEndMm, setMeasureEndMm] = React.useState<MetricPoint | null>(null)
  const dragMovedRef = React.useRef(false)

  const scale = MM_TO_PX * zoom
  const boardWidthPx = design.board.widthMm * scale
  const boardHeightPx = design.board.heightMm * scale
  const canvasWidthPx = Math.max(viewportSize.width + 520, boardWidthPx + 520)
  const canvasHeightPx = Math.max(viewportSize.height + 360, boardHeightPx + 360)
  const boardOriginPx = {
    x: (canvasWidthPx - boardWidthPx) / 2,
    y: (canvasHeightPx - boardHeightPx) / 2,
  }

  const selectedFootprintId = selectedFootprintIds[0] ?? null
  const selectedFootprint = design.footprints.find((f) => f.id === selectedFootprintId) ?? null

  React.useEffect(() => {
    setSelectedFootprintIdsSynced((prev) => prev.filter((id) => design.footprints.some((footprint) => footprint.id === id)))
  }, [design.footprints, setSelectedFootprintIdsSynced])

  React.useEffect(() => {
    if (selectedRouteId && !design.routes.some((route) => route.id === selectedRouteId)) {
      setSelectedRouteId(null)
    }
  }, [design.routes, selectedRouteId])

  React.useEffect(() => {
    if (selectedLabelId && !design.labels.some((label) => label.id === selectedLabelId)) {
      setSelectedLabelId(null)
    }
  }, [design.labels, selectedLabelId])

  React.useEffect(() => {
    if (selectedViaId && !design.vias.some((via) => via.id === selectedViaId)) {
      setSelectedViaId(null)
    }
  }, [design.vias, selectedViaId])

  React.useLayoutEffect(() => {
    selectedFootprintIdsRef.current = selectedFootprintIds
  }, [selectedFootprintIds])
  const pendingRouteLengthMm = React.useMemo(() => polylineLengthMm(pendingRoute), [pendingRoute])
  const boardGridMinorPx = React.useMemo(() => Math.max(6, scale), [scale])
  const boardGridMajorPx = React.useMemo(() => Math.max(20, scale * 5), [scale])
  const pcbScalePerHalfCm = React.useMemo(() => {
    const mmPerHalfCm = HALF_CM_PX / scale
    if (mmPerHalfCm >= 1) return `${mmPerHalfCm.toFixed(2)} mm`

    const umPerHalfCm = mmPerHalfCm * 1000
    if (umPerHalfCm >= 1) return `${umPerHalfCm.toFixed(1)} µm`

    return `${(umPerHalfCm * 1000).toFixed(0)} nm`
  }, [scale])
  const excitationSpec = React.useMemo<SimulationExcitationSpec>(
    () => ({
      kind: sourceKind,
      mode: sourceMode,
      value: Number.isFinite(sourceValue) ? sourceValue : sourceKind === "VoltageSource" ? 3.3 : 0.01,
      positiveNode: sourcePositiveNode.trim() || "vin",
      negativeNode: sourceNegativeNode.trim() || "gnd",
      frequencyHz: sourceMode === "ac-sine" ? Math.max(0.001, Math.abs(sourceFrequencyHz) || 50) : undefined,
      dcOffset: sourceMode === "ac-sine" ? sourceDcOffset : undefined,
    }),
    [sourceDcOffset, sourceFrequencyHz, sourceKind, sourceMode, sourceNegativeNode, sourcePositiveNode, sourceValue],
  )

  const centerBoardInView = React.useCallback(() => {
    const el = canvasRef.current
    if (!el) return
    const scrollLeft = Math.max(0, boardOriginPx.x - (el.clientWidth - boardWidthPx) / 2)
    const scrollTop = Math.max(0, boardOriginPx.y - (el.clientHeight - boardHeightPx) / 2)
    el.scrollTo({ left: scrollLeft, top: scrollTop, behavior: "smooth" })
  }, [boardHeightPx, boardOriginPx.x, boardOriginPx.y, boardWidthPx])

  const ensureInBoard = React.useCallback(
    (p: MetricPoint) => {
      const xMm = Math.max(0, Math.min(design.board.widthMm, p.xMm))
      const yMm = Math.max(0, Math.min(design.board.heightMm, p.yMm))
      return { xMm: snapMm(xMm), yMm: snapMm(yMm) }
    },
    [design.board.heightMm, design.board.widthMm],
  )

  const activeMeasureEndMm = React.useMemo(() => {
    if (!measureStartMm) return null
    if (measureEndMm) return measureEndMm
    if (tool === "measure") return cursorMm
    return null
  }, [cursorMm, measureEndMm, measureStartMm, tool])

  const activeMeasurement = React.useMemo(() => {
    if (!measureStartMm || !activeMeasureEndMm) return null
    const dxMm = activeMeasureEndMm.xMm - measureStartMm.xMm
    const dyMm = activeMeasureEndMm.yMm - measureStartMm.yMm
    return {
      start: measureStartMm,
      end: activeMeasureEndMm,
      dxMm,
      dyMm,
      lengthMm: Math.hypot(dxMm, dyMm),
      mid: {
        xMm: (measureStartMm.xMm + activeMeasureEndMm.xMm) / 2,
        yMm: (measureStartMm.yMm + activeMeasureEndMm.yMm) / 2,
      },
    }
  }, [activeMeasureEndMm, measureStartMm])

  const applyZoom = React.useCallback(
    (nextZoomRaw: number, anchor?: { clientX: number; clientY: number }) => {
      const canvasEl = canvasRef.current
      const nextZoom = Math.max(PCB_MIN_ZOOM, Math.min(PCB_MAX_ZOOM, nextZoomRaw))

      if (!canvasEl) {
        setZoom(nextZoom)
        return
      }

      const rect = canvasEl.getBoundingClientRect()
      const anchorPx = {
        x: anchor ? anchor.clientX - rect.left : canvasEl.clientWidth / 2,
        y: anchor ? anchor.clientY - rect.top : canvasEl.clientHeight / 2,
      }

      const anchorPoint = ensureInBoard({
        xMm: (anchorPx.x + canvasEl.scrollLeft - boardOriginPx.x) / scale,
        yMm: (anchorPx.y + canvasEl.scrollTop - boardOriginPx.y) / scale,
      })

      setZoom(nextZoom)

      window.requestAnimationFrame(() => {
        const nextCanvas = canvasRef.current
        if (!nextCanvas) return

        const nextScale = MM_TO_PX * nextZoom
        const nextBoardWidthPx = design.board.widthMm * nextScale
        const nextBoardHeightPx = design.board.heightMm * nextScale
        const nextCanvasWidthPx = Math.max(viewportSize.width + 520, nextBoardWidthPx + 520)
        const nextCanvasHeightPx = Math.max(viewportSize.height + 360, nextBoardHeightPx + 360)
        const nextBoardOriginPx = {
          x: (nextCanvasWidthPx - nextBoardWidthPx) / 2,
          y: (nextCanvasHeightPx - nextBoardHeightPx) / 2,
        }

        nextCanvas.scrollTo({
          left: Math.max(0, anchorPoint.xMm * nextScale + nextBoardOriginPx.x - anchorPx.x),
          top: Math.max(0, anchorPoint.yMm * nextScale + nextBoardOriginPx.y - anchorPx.y),
        })
      })
    },
    [
      boardOriginPx.x,
      boardOriginPx.y,
      design.board.heightMm,
      design.board.widthMm,
      ensureInBoard,
      scale,
      viewportSize.height,
      viewportSize.width,
    ],
  )

  const fitZoom = React.useCallback(() => {
    if (!canvasRef.current) return
    const fitW = (canvasRef.current.clientWidth * 0.74) / (design.board.widthMm * MM_TO_PX)
    const fitH = (canvasRef.current.clientHeight * 0.82) / (design.board.heightMm * MM_TO_PX)
    const nextZoom = Math.max(PCB_MIN_ZOOM, Math.min(PCB_MAX_ZOOM, Math.min(fitW, fitH)))
    setZoom(nextZoom)
  }, [design.board.heightMm, design.board.widthMm])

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
    centerBoardInView()
  }, [centerBoardInView])

  const finishRoute = React.useCallback(() => {
    if (pendingRoute.length < 2) return

    setDesign((prev) => ({
      ...prev,
      routes: [
        ...prev.routes,
        {
          id: nextId("RT", prev.routes.map((r) => r.id)),
          layer: activeLayer,
          widthMm: routeWidthMm,
          netName: routeNetName,
          points: pendingRoute,
        },
      ],
    }))
    setPendingRoute([])
  }, [activeLayer, pendingRoute, routeNetName, routeWidthMm])

  const finishRouteWithPoints = React.useCallback(
    (points: MetricPoint[]) => {
      if (points.length < 2) return
      setDesign((prev) => ({
        ...prev,
        routes: [
          ...prev.routes,
          {
            id: nextId("RT", prev.routes.map((r) => r.id)),
            layer: activeLayer,
            widthMm: routeWidthMm,
            netName: routeNetName,
            points,
          },
        ],
      }))
      setPendingRoute([])
    },
    [activeLayer, routeNetName, routeWidthMm],
  )

  const addLabel = React.useCallback(
    (point: MetricPoint, text: string) => {
      const attachment = findNearestRouteAttachment(design.routes, point, 2.8)
      if (!attachment) {
        return false
      }

      const cleanText = text.trim() || attachment.netName || "NET"

      setDesign((prev) => ({
        ...prev,
        labels: [
          ...prev.labels,
          {
            id: nextId("LBL", prev.labels.map((label) => label.id)),
            text: cleanText,
            xMm: snapMm(attachment.pointMm.xMm),
            yMm: snapMm(attachment.pointMm.yMm),
            attachedRouteId: attachment.routeId,
            netName: attachment.netName,
          },
        ],
      }))

      setSelectedFootprintIdsSynced([])
      setSelectedRouteId(attachment.routeId)
      setSelectedViaId(null)
      setSelectedLabelId(null)
      return true
    },
    [design.routes, setSelectedFootprintIdsSynced],
  )

  const placeFootprintAt = React.useCallback(
    (point: MetricPoint) => {
      const id = nextId("U", design.footprints.map((f) => f.id))
      const footprint: PcbFootprint = {
        id,
        kind: "IC",
        xMm: point.xMm,
        yMm: point.yMm,
        rotationDeg: 0,
        pads: ["1", "2", "3", "4", "5", "6", "7", "8"],
        labels: ["IC"],
      }

      setDesign((prev) => ({ ...prev, footprints: [...prev.footprints, footprint] }))
      setSelectedFootprintIdsSynced([id])
      setSelectedRouteId(null)
      setSelectedLabelId(null)
      setSelectedViaId(null)
    },
    [design.footprints, setSelectedFootprintIdsSynced],
  )

  const placeViaAt = React.useCallback(
    (point: MetricPoint) => {
      const id = nextId("V", design.vias.map((via) => via.id))
      setDesign((prev) => ({
        ...prev,
        vias: [
          ...prev.vias,
          {
            id,
            xMm: point.xMm,
            yMm: point.yMm,
            drillMm: 0.3,
            diameterMm: 0.7,
            fromLayer: "F.Cu",
            toLayer: "B.Cu",
          },
        ],
      }))
      setSelectedViaId(id)
      setSelectedRouteId(null)
      setSelectedLabelId(null)
      setSelectedFootprintIdsSynced([])
    },
    [design.vias, setSelectedFootprintIdsSynced],
  )

  const removeFootprintById = React.useCallback((footprintId: string) => {
    setDesign((prev) => ({
      ...prev,
      footprints: prev.footprints.filter((footprint) => footprint.id !== footprintId),
    }))
    setSelectedFootprintIdsSynced((prev) => prev.filter((id) => id !== footprintId))
  }, [setSelectedFootprintIdsSynced])

  const removeFootprintsByIds = React.useCallback(
    (ids: string[]) => {
      if (ids.length === 0) return
      const selected = new Set(ids)
      setDesign((prev) => ({
        ...prev,
        footprints: prev.footprints.filter((footprint) => !selected.has(footprint.id)),
      }))
      setSelectedFootprintIdsSynced([])
    },
    [setSelectedFootprintIdsSynced],
  )

  const removeRouteById = React.useCallback((routeId: string) => {
    setDesign((prev) => ({
      ...prev,
      routes: prev.routes.filter((route) => route.id !== routeId),
      labels: prev.labels.filter((label) => label.attachedRouteId !== routeId),
    }))
    setSelectedRouteId((prev) => (prev === routeId ? null : prev))
    setSelectedLabelId(null)
  }, [])

  const removeLabelById = React.useCallback((labelId: string) => {
    setDesign((prev) => ({
      ...prev,
      labels: prev.labels.filter((label) => label.id !== labelId),
    }))
    setSelectedLabelId((prev) => (prev === labelId ? null : prev))
  }, [])

  const removeViaById = React.useCallback((viaId: string) => {
    setDesign((prev) => ({
      ...prev,
      vias: prev.vias.filter((via) => via.id !== viaId),
    }))
    setSelectedViaId((prev) => (prev === viaId ? null : prev))
  }, [])

  const rotateFootprintById = React.useCallback((footprintId: string, deltaDeg: number) => {
    setDesign((prev) => ({
      ...prev,
      footprints: prev.footprints.map((footprint) =>
        footprint.id === footprintId
          ? { ...footprint, rotationDeg: normalizeRotationDeg(footprint.rotationDeg + deltaDeg) }
          : footprint,
      ),
    }))
  }, [])

  const rotateSelectedFootprints = React.useCallback(
    (deltaDeg: number, ids?: string[]) => {
      const selectedIds = ids ?? selectedFootprintIdsRef.current
      if (selectedIds.length === 0) return
      const selected = new Set(selectedIds)
      setDesign((prev) => ({
        ...prev,
        footprints: prev.footprints.map((footprint) =>
          selected.has(footprint.id)
            ? { ...footprint, rotationDeg: normalizeRotationDeg(footprint.rotationDeg + deltaDeg) }
            : footprint,
        ),
      }))
    },
    [],
  )

  const setFootprintRotationById = React.useCallback((footprintId: string, rotationDeg: number) => {
    setDesign((prev) => ({
      ...prev,
      footprints: prev.footprints.map((footprint) =>
        footprint.id === footprintId
          ? { ...footprint, rotationDeg: normalizeRotationDeg(rotationDeg) }
          : footprint,
      ),
    }))
  }, [])

  const appendRoutePoint = React.useCallback(
    (point: MetricPoint, finalize = false) => {
      const allRoutePts = [
        ...collectRoutePoints(design),
        ...pendingRoute,
        ...collectPadPoints(design, footprintPinLayoutsById, footprintBodySizeById),
        ...design.vias.map((via) => ({ xMm: via.xMm, yMm: via.yMm })),
      ]
      const snapped = nearestJoinPoint(point, allRoutePts, 1.8)

      if (finalize) {
        finishRouteWithPoints([...pendingRoute, snapped])
        return
      }

      setPendingRoute((prev) => [...prev, snapped])
    },
    [design, finishRouteWithPoints, footprintBodySizeById, footprintPinLayoutsById, pendingRoute],
  )

  const closeContextMenu = React.useCallback(() => {
    setContextMenu(null)
  }, [])

  const onCanvasPointerDown = React.useCallback(
    (event: React.PointerEvent<HTMLDivElement>) => {
      if (event.button !== 0) return
      closeContextMenu()
      if (dragState) return

      const canvasEl = canvasRef.current
      if (!canvasEl) return
      const rect = canvasEl.getBoundingClientRect()

      const raw = toBoardPoint(
        event.clientX,
        event.clientY,
        rect,
        boardOriginPx,
        scale,
        canvasEl.scrollLeft,
        canvasEl.scrollTop,
      )
      const inBoard = ensureInBoard(raw)

      if (tool === "footprint") {
        placeFootprintAt(inBoard)
        return
      }

      if (tool === "via") {
        placeViaAt(inBoard)
        return
      }

      if (tool === "label") {
        const text = window.prompt("Label text", routeNetName) ?? ""
        const added = addLabel(inBoard, text)
        if (!added) {
          window.alert("Labels must be placed on an existing route/net.")
        }
        return
      }

      if (tool === "measure") {
        if (!measureStartMm || measureEndMm) {
          setMeasureStartMm(inBoard)
          setMeasureEndMm(null)
        } else {
          setMeasureEndMm(inBoard)
        }
        return
      }

      if (tool === "route") {
        appendRoutePoint(inBoard, event.detail >= 2)
        return
      }

      if (tool === "select") {
        const additive = event.shiftKey
        setMarqueeState({
          startMm: inBoard,
          currentMm: inBoard,
          additive,
        })

        setSelectedRouteId(null)
        setSelectedLabelId(null)
        setSelectedViaId(null)

        if (!additive) {
          setSelectedFootprintIdsSynced([])
        }
      }
    },
    [
      addLabel,
      appendRoutePoint,
      boardOriginPx,
      closeContextMenu,
      dragState,
      ensureInBoard,
      placeFootprintAt,
      placeViaAt,
      routeNetName,
      scale,
      setMarqueeState,
      setSelectedLabelId,
      setSelectedFootprintIdsSynced,
      setSelectedRouteId,
      setSelectedViaId,
      measureEndMm,
      measureStartMm,
      tool,
    ],
  )

  React.useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const tag = (event.target as HTMLElement | null)?.tagName
      if (tag === "INPUT" || tag === "SELECT" || tag === "TEXTAREA") return

      if (event.key === "Escape") {
        event.preventDefault()
        closeContextMenu()
        if (tool === "route") {
          setPendingRoute([])
        } else if (tool === "measure") {
          setMeasureStartMm(null)
          setMeasureEndMm(null)
        }
        return
      }

      if (event.key.toLowerCase() === "m") {
        event.preventDefault()
        setTool("measure")
        return
      }

      if (event.key === "+" || event.key === "=") {
        event.preventDefault()
        zoomIn()
        return
      }

      if (event.key === "-" || event.key === "_") {
        event.preventDefault()
        zoomOut()
        return
      }

      if ((event.key === "Delete" || event.key === "Backspace") && tool === "select") {
        event.preventDefault()

        if (selectedFootprintIdsRef.current.length > 0) {
          removeFootprintsByIds(selectedFootprintIdsRef.current)
          closeContextMenu()
          return
        }

        if (selectedRouteId) {
          removeRouteById(selectedRouteId)
          closeContextMenu()
          return
        }

        if (selectedLabelId) {
          removeLabelById(selectedLabelId)
          closeContextMenu()
          return
        }

        if (selectedViaId) {
          removeViaById(selectedViaId)
          closeContextMenu()
          return
        }
      }

      if (tool === "select" && selectedFootprintIdsRef.current.length > 0) {
        if (event.key.toLowerCase() === "r") {
          event.preventDefault()
          rotateSelectedFootprints(event.shiftKey ? -90 : 90, selectedFootprintIdsRef.current)
          return
        }

        if (event.key === "[" || event.key === "]") {
          event.preventDefault()
          rotateSelectedFootprints(event.key === "]" ? 90 : -90, selectedFootprintIdsRef.current)
          return
        }
      }

      if (tool !== "route") return

      if ((event.key === "Backspace" || event.key.toLowerCase() === "u") && pendingRoute.length > 0) {
        event.preventDefault()
        setPendingRoute((prev) => prev.slice(0, -1))
      }

      if ((event.key === "Enter" || event.key.toLowerCase() === "f") && pendingRoute.length >= 2) {
        event.preventDefault()
        finishRoute()
      }
    }

    window.addEventListener("keydown", onKeyDown)
    return () => window.removeEventListener("keydown", onKeyDown)
  }, [
    closeContextMenu,
    finishRoute,
    pendingRoute.length,
    removeLabelById,
    removeFootprintsByIds,
    removeRouteById,
    removeViaById,
    rotateSelectedFootprints,
    selectedLabelId,
    selectedRouteId,
    selectedViaId,
    tool,
    setMeasureEndMm,
    setMeasureStartMm,
    setTool,
    zoomIn,
    zoomOut,
  ])

  return (
    <div className="h-full w-full">
      <div
        className={`absolute left-3 top-3 z-20 w-72 max-h-[calc(100%-1.5rem)] overflow-y-auto rounded-sm border border-slate-600 bg-[#0f1722] p-3 font-mono text-xs text-slate-200 space-y-3 ${
          showFloatingUi ? "" : "hidden"
        }`}
      >
        <div className="text-[11px] uppercase tracking-wider text-slate-400">PCB editor</div>

        <div className="grid grid-cols-2 gap-2">
          <label>
            <span className="text-slate-400">Board width (mm)</span>
            <input
              type="number"
              min={10}
              value={design.board.widthMm}
              className="mt-0.5 w-full rounded border border-slate-700 bg-slate-950 px-2 py-1"
              onChange={(e) =>
                setDesign((prev) => ({ ...prev, board: { ...prev.board, widthMm: Number(e.target.value) || 10 } }))
              }
            />
          </label>
          <label>
            <span className="text-slate-400">Board height (mm)</span>
            <input
              type="number"
              min={10}
              value={design.board.heightMm}
              className="mt-0.5 w-full rounded border border-slate-700 bg-slate-950 px-2 py-1"
              onChange={(e) =>
                setDesign((prev) => ({ ...prev, board: { ...prev.board, heightMm: Number(e.target.value) || 10 } }))
              }
            />
          </label>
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
          <div data-testid="pcb-zoom-readout" className="col-span-2 text-[11px] text-slate-400">
            Zoom: {(zoom * 100).toFixed(0)}% · 0.5 cm ≈ {pcbScalePerHalfCm}
          </div>
          <button
            className="col-span-2 rounded border border-slate-700 bg-slate-800 px-2 py-1"
            onClick={centerBoardInView}
          >
            Center view
          </button>
          <div className="col-span-2 text-[10px] text-slate-500">
            Use <span className="text-emerald-200">Ctrl + mouse wheel</span> (or pinch) for continuous zoom.
          </div>
        </div>

        <div className="grid grid-cols-2 gap-2">
          <label>
            <span className="text-slate-400">Material</span>
            <select
              value={design.board.material}
              className="mt-0.5 w-full rounded border border-slate-700 bg-slate-950 px-2 py-1"
              onChange={(e) =>
                setDesign((prev) => ({
                  ...prev,
                  board: { ...prev.board, material: e.target.value as PcbMaterial },
                }))
              }
            >
              <optgroup label="Standard">
                <option value="FR4">FR4</option>
                <option value="FR4-HighTg">FR4 High-Tg</option>
                <option value="Isola370HR">Isola 370HR</option>
              </optgroup>
              <optgroup label="RF / High-Frequency">
                <option value="Rogers4003C">Rogers 4003C</option>
                <option value="Rogers4350B">Rogers 4350B</option>
                <option value="Megtron6">Megtron 6</option>
                <option value="PTFE">PTFE / Teflon</option>
              </optgroup>
              <optgroup label="Flexible / Thermal">
                <option value="Polyimide">Polyimide (Flex)</option>
                <option value="AluminumCore">Aluminum Core (MCPCB)</option>
                <option value="CopperCore">Copper Core</option>
              </optgroup>
            </select>
          </label>
          <label>
            <span className="text-slate-400">Layer</span>
            <select
              value={activeLayer}
              className="mt-0.5 w-full rounded border border-slate-700 bg-slate-950 px-2 py-1"
              onChange={(e) => setActiveLayer(e.target.value as PcbLayer)}
            >
              {design.board.availableLayers.filter((l) => l.endsWith(".Cu")).map((layer) => (
                <option key={layer}>{layer}</option>
              ))}
            </select>
          </label>
        </div>

        <div className="grid grid-cols-2 gap-2">
          <label>
            <span className="text-slate-400">Surface finish</span>
            <select
              value={design.board.surfaceFinish}
              className="mt-0.5 w-full rounded border border-slate-700 bg-slate-950 px-2 py-1 text-[11px]"
              onChange={(e) =>
                setDesign((prev) => ({
                  ...prev,
                  board: { ...prev.board, surfaceFinish: e.target.value as PcbSurfaceFinish },
                }))
              }
            >
              <option value="HASL">HASL (Sn/Pb)</option>
              <option value="HASL_LF">HASL Lead-Free</option>
              <option value="ENIG">ENIG</option>
              <option value="OSP">OSP</option>
              <option value="ImAg">Immersion Ag</option>
              <option value="ImSn">Immersion Sn</option>
              <option value="ENEPIG">ENEPIG</option>
            </select>
          </label>
          <label>
            <span className="text-slate-400">Soldermask</span>
            <select
              value={design.board.soldermaskColor}
              className="mt-0.5 w-full rounded border border-slate-700 bg-slate-950 px-2 py-1 text-[11px]"
              onChange={(e) =>
                setDesign((prev) => ({
                  ...prev,
                  board: { ...prev.board, soldermaskColor: e.target.value as PcbSoldermaskColor },
                }))
              }
            >
              <option value="green">Green</option>
              <option value="red">Red</option>
              <option value="blue">Blue</option>
              <option value="black">Black</option>
              <option value="white">White</option>
              <option value="yellow">Yellow</option>
              <option value="purple">Purple</option>
              <option value="matte-black">Matte Black</option>
            </select>
          </label>
        </div>

        <div className="grid grid-cols-2 gap-2">
          <label>
            <span className="text-slate-400">Cu weight (oz)</span>
            <select
              value={design.board.copperWeightOz}
              className="mt-0.5 w-full rounded border border-slate-700 bg-slate-950 px-2 py-1"
              onChange={(e) =>
                setDesign((prev) => ({
                  ...prev,
                  board: { ...prev.board, copperWeightOz: Number(e.target.value) },
                }))
              }
            >
              <option value={0.5}>0.5 oz (17 µm)</option>
              <option value={1}>1 oz (35 µm)</option>
              <option value={2}>2 oz (70 µm)</option>
              <option value={3}>3 oz (105 µm)</option>
            </select>
          </label>
          <label>
            <span className="text-slate-400">Min trace (mm)</span>
            <input
              type="number"
              step={0.025}
              min={0.05}
              value={design.board.minTraceWidthMm}
              className="mt-0.5 w-full rounded border border-slate-700 bg-slate-950 px-2 py-1"
              onChange={(e) =>
                setDesign((prev) => ({
                  ...prev,
                  board: { ...prev.board, minTraceWidthMm: Math.max(0.05, Number(e.target.value) || 0.1) },
                }))
              }
            />
          </label>
        </div>

        <div>
          <div className="mb-1 text-slate-400">Tools</div>
          <div className="grid grid-cols-3 gap-1">
            {(["select", "footprint", "route", "via", "label", "measure"] as PcbTool[]).map((name) => (
              <button
                key={name}
                data-testid={`pcb-tool-${name}`}
                className={`rounded border px-2 py-1 ${
                  tool === name
                    ? "border-emerald-400/70 bg-emerald-500/15 text-emerald-200"
                    : "border-slate-700 bg-slate-800 hover:bg-slate-700"
                }`}
                onClick={() => setTool(name)}
              >
                {name}
              </button>
            ))}
          </div>
        </div>

        <div className="rounded-sm border border-slate-700 bg-slate-900/70 px-2 py-1 text-[11px] text-slate-300">
          Tool reference
          <ul className="ml-4 mt-1 list-disc space-y-0.5 text-slate-400">
            <li><span className="text-emerald-200">footprint</span>: place ICs on board.</li>
            <li><span className="text-emerald-200">route</span>: click to add points, double-click/Enter/F to finish.</li>
            <li><span className="text-emerald-200">via</span>: drop layer transitions.</li>
            <li><span className="text-emerald-200">label</span>: annotate nets by placing labels directly onto routes.</li>
            <li><span className="text-emerald-200">measure</span>: click two points to read ΔX, ΔY, and distance.</li>
            <li>Use <span className="text-emerald-200">select</span> + drag to move footprints, routes, vias, and labels.</li>
            <li>Use <span className="text-emerald-200">Ctrl + wheel / pinch</span> for continuous zooming.</li>
            <li><span className="text-emerald-200">Shift+click</span> adds/removes footprints from selection.</li>
            <li>Drag on empty board in select mode to box-select multiple footprints.</li>
            <li>Use <span className="text-fuchsia-200">R</span> (or <span className="text-fuchsia-200">[ ]</span>) to rotate selected footprint.</li>
            <li>Double-click a footprint (or use right panel) to open IC internals.</li>
            <li>Use <span className="text-emerald-200">right-click</span> on board for quick CAD actions.</li>
          </ul>
        </div>

        <div className="grid grid-cols-2 gap-2">
          <label>
            <span className="text-slate-400">Route width (mm)</span>
            <input
              type="number"
              step={0.05}
              min={0.05}
              value={routeWidthMm}
              className="mt-0.5 w-full rounded border border-slate-700 bg-slate-950 px-2 py-1"
              onChange={(e) => setRouteWidthMm(Math.max(0.05, Number(e.target.value) || 0.25))}
            />
          </label>
          <label>
            <span className="text-slate-400">Net</span>
            <input
              value={routeNetName}
              className="mt-0.5 w-full rounded border border-slate-700 bg-slate-950 px-2 py-1"
              onChange={(e) => setRouteNetName(e.target.value || "NET")}
            />
          </label>
        </div>

        <div className="flex gap-2">
          <button className="rounded border border-slate-700 bg-slate-800 px-2 py-1" onClick={finishRoute}>
            Finish route
          </button>
          <button className="rounded border border-slate-700 bg-slate-800 px-2 py-1" onClick={() => setPendingRoute([])}>
            Cancel route
          </button>
        </div>

        <div className="rounded border border-slate-700 bg-slate-900/60 px-2 py-1 text-[11px] text-slate-300">
          Pending route: {pendingRoute.length} points • {pendingRouteLengthMm.toFixed(2)} mm
          <br />
          Hotkeys: <span className="text-emerald-200">Enter/F</span> finish, <span className="text-amber-200">Backspace/U</span> undo, <span className="text-rose-200">Esc</span> cancel/clear measure, <span className="text-rose-200">Delete</span> remove selected object, <span className="text-fuchsia-200">R / [ ]</span> rotate selected component, <span className="text-cyan-200">M</span> measure tool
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
                  if (nextKind === "VoltageSource" && sourceValue === 0.01) {
                    setSourceValue(3.3)
                  }
                  if (nextKind === "CurrentSource" && sourceValue === 3.3) {
                    setSourceValue(0.01)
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
            Battery example: Voltage source + DC + 9V. Wall power (220–230VAC RMS): AC sine at 50Hz, amplitude ≈ 311–325V, offset 0.
          </div>
        </div>

        <button
          data-testid="pcb-simulate"
          className="w-full rounded border border-emerald-500/60 bg-emerald-900/20 px-2 py-1"
          onClick={() => {
            void onSimulate("pcb", buildSimulationFromPcb(design, excitationSpec))
          }}
        >
          Run transient (Full design)
        </button>

        <div className="text-[11px] text-slate-400">
          Cursor: ({cursorMm.xMm.toFixed(2)} mm, {cursorMm.yMm.toFixed(2)} mm)
        </div>

        <div className="rounded border border-slate-700 bg-slate-900/60 px-2 py-1 text-[11px] text-slate-300">
          <div className="flex items-center justify-between gap-2">
            <span>Measurement</span>
            <button
              className="rounded border border-slate-700 bg-slate-800 px-1.5 py-0.5 text-[10px]"
              onClick={() => {
                setMeasureStartMm(null)
                setMeasureEndMm(null)
              }}
            >
              Clear
            </button>
          </div>
          {activeMeasurement ? (
            <div className="mt-1 space-y-0.5 text-[10px] text-slate-300">
              <div>ΔX: {formatMm(activeMeasurement.dxMm)} · ΔY: {formatMm(activeMeasurement.dyMm)}</div>
              <div>Length: <span className="text-cyan-300">{formatMm(activeMeasurement.lengthMm)}</span></div>
            </div>
          ) : (
            <div className="mt-1 text-[10px] text-slate-500">Select <span className="text-cyan-200">measure</span> and click two board points.</div>
          )}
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
          const point = toBoardPoint(
            event.clientX,
            event.clientY,
            rect,
            boardOriginPx,
            scale,
            canvasEl.scrollLeft,
            canvasEl.scrollTop,
          )
          const inBoard = ensureInBoard(point)
          setCursorMm(inBoard)
          setContextMenu({
            clientX: event.clientX,
            clientY: event.clientY,
            pointMm: inBoard,
          })
        }}
        onPointerMove={(event) => {
          const canvasEl = canvasRef.current
          if (!canvasEl) return
          const rect = canvasEl.getBoundingClientRect()
          const point = toBoardPoint(
            event.clientX,
            event.clientY,
            rect,
            boardOriginPx,
            scale,
            canvasEl.scrollLeft,
            canvasEl.scrollTop,
          )
          const inBoard = ensureInBoard(point)
          setCursorMm(inBoard)

          if (marqueeState) {
            setMarqueeState((prev) => (prev ? { ...prev, currentMm: inBoard } : prev))
            return
          }

          if (!dragState || tool !== "select") return
          dragMovedRef.current = true

          if (dragState.kind === "footprint-group") {
            const deltaX = inBoard.xMm - dragState.pointerStartMm.xMm
            const deltaY = inBoard.yMm - dragState.pointerStartMm.yMm
            const selected = new Set(dragState.ids)

            setDesign((prev) => ({
              ...prev,
              footprints: prev.footprints.map((fp) => {
                if (!selected.has(fp.id)) return fp
                const origin = dragState.originById[fp.id]
                if (!origin) return fp
                const target = ensureInBoard({
                  xMm: origin.xMm + deltaX,
                  yMm: origin.yMm + deltaY,
                })
                return { ...fp, xMm: target.xMm, yMm: target.yMm }
              }),
            }))
            return
          }

          if (dragState.kind === "route") {
            const rawDeltaX = inBoard.xMm - dragState.pointerStartMm.xMm
            const rawDeltaY = inBoard.yMm - dragState.pointerStartMm.yMm
            const { deltaX, deltaY } = clampRouteTranslationDelta(
              dragState.originPoints,
              rawDeltaX,
              rawDeltaY,
              design.board.widthMm,
              design.board.heightMm,
            )

            setDesign((prev) => ({
              ...prev,
              routes: prev.routes.map((route) =>
                route.id === dragState.id
                  ? {
                      ...route,
                      points: dragState.originPoints.map((originPoint) => ({
                        xMm: snapMm(originPoint.xMm + deltaX),
                        yMm: snapMm(originPoint.yMm + deltaY),
                      })),
                    }
                  : route,
              ),
              labels: prev.labels.map((label) =>
                label.attachedRouteId === dragState.id
                  ? {
                      ...label,
                      xMm: snapMm(Math.max(0, Math.min(prev.board.widthMm, label.xMm + deltaX))),
                      yMm: snapMm(Math.max(0, Math.min(prev.board.heightMm, label.yMm + deltaY))),
                    }
                  : label,
              ),
            }))
            return
          }

          const target = ensureInBoard({
            xMm: inBoard.xMm - dragState.offsetMm.xMm,
            yMm: inBoard.yMm - dragState.offsetMm.yMm,
          })

          setDesign((prev) => {
            if (dragState.kind === "via") {
              return {
                ...prev,
                vias: prev.vias.map((via) =>
                  via.id === dragState.id ? { ...via, xMm: target.xMm, yMm: target.yMm } : via,
                ),
              }
            }

            return {
              ...prev,
              labels: prev.labels.map((label) =>
                label.id === dragState.id
                  ? (() => {
                      const preferredRoutes = label.attachedRouteId
                        ? prev.routes.filter((route) => route.id === label.attachedRouteId)
                        : prev.routes
                      const attachment =
                        findNearestRouteAttachment(preferredRoutes, target, 4) ??
                        findNearestRouteAttachment(prev.routes, target, 4)

                      if (!attachment) {
                        return label
                      }

                      return {
                        ...label,
                        xMm: snapMm(attachment.pointMm.xMm),
                        yMm: snapMm(attachment.pointMm.yMm),
                        attachedRouteId: attachment.routeId,
                        netName: attachment.netName,
                      }
                    })()
                  : label,
              ),
            }
          })
        }}
        onPointerUp={() => {
          if (marqueeState) {
            const minX = Math.min(marqueeState.startMm.xMm, marqueeState.currentMm.xMm)
            const maxX = Math.max(marqueeState.startMm.xMm, marqueeState.currentMm.xMm)
            const minY = Math.min(marqueeState.startMm.yMm, marqueeState.currentMm.yMm)
            const maxY = Math.max(marqueeState.startMm.yMm, marqueeState.currentMm.yMm)

            const tinyBox = Math.abs(maxX - minX) < 0.5 && Math.abs(maxY - minY) < 0.5
            if (!tinyBox) {
              const boxedIds = design.footprints
                .filter((fp) => fp.xMm >= minX && fp.xMm <= maxX && fp.yMm >= minY && fp.yMm <= maxY)
                .map((fp) => fp.id)

              if (marqueeState.additive) {
                setSelectedFootprintIdsSynced((prev) => Array.from(new Set([...prev, ...boxedIds])))
              } else {
                setSelectedFootprintIdsSynced(boxedIds)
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
        onPointerDown={onCanvasPointerDown}
      >
        <div className="relative bg-[#0a111f]" style={{ width: canvasWidthPx, height: canvasHeightPx }}>
          <div
            data-testid="pcb-board"
            className="absolute border-2 border-emerald-500/60 bg-emerald-950/20"
            style={{
              left: boardOriginPx.x,
              top: boardOriginPx.y,
              width: boardWidthPx,
              height: boardHeightPx,
              backgroundImage: [
                "linear-gradient(rgba(148,163,184,0.10) 1px, transparent 1px)",
                "linear-gradient(90deg, rgba(148,163,184,0.10) 1px, transparent 1px)",
                "linear-gradient(rgba(16,185,129,0.20) 1px, transparent 1px)",
                "linear-gradient(90deg, rgba(16,185,129,0.20) 1px, transparent 1px)",
              ].join(","),
              backgroundSize: [
                `${boardGridMinorPx}px ${boardGridMinorPx}px`,
                `${boardGridMinorPx}px ${boardGridMinorPx}px`,
                `${boardGridMajorPx}px ${boardGridMajorPx}px`,
                `${boardGridMajorPx}px ${boardGridMajorPx}px`,
              ].join(","),
            }}
          >
            <svg className="absolute inset-0 h-full w-full">
              {design.routes.map((route) => {
                const isSelected = selectedRouteId === route.id
                const baseStroke = route.layer === "B.Cu" ? "#60a5fa" : "#f59e0b"

                const onRoutePointerDown = (event: React.PointerEvent<SVGElement>) => {
                  if (tool === "measure") return
                  event.stopPropagation()
                  setMarqueeState(null)

                  const canvasEl = canvasRef.current
                  if (!canvasEl) return
                  const rect = canvasEl.getBoundingClientRect()
                  const pointer = ensureInBoard(
                    toBoardPoint(
                      event.clientX,
                      event.clientY,
                      rect,
                      boardOriginPx,
                      scale,
                      canvasEl.scrollLeft,
                      canvasEl.scrollTop,
                    ),
                  )

                  if (tool === "route") {
                    const snapped = nearestPointOnRoute(route, pointer).pointMm
                    appendRoutePoint(snapped, event.detail >= 2)
                    return
                  }

                  if (tool !== "select") return

                  dragMovedRef.current = false
                  setSelectedFootprintIdsSynced([])
                  setSelectedLabelId(null)
                  setSelectedViaId(null)
                  setSelectedRouteId(route.id)
                  setDragState({
                    kind: "route",
                    id: route.id,
                    pointerStartMm: pointer,
                    originPoints: route.points.map((point) => ({ ...point })),
                  })
                }

                return (
                  <g key={route.id}>
                    <polyline
                      data-route-id={route.id}
                      data-selected={isSelected ? "true" : "false"}
                      points={route.points.map((p) => `${p.xMm * scale},${p.yMm * scale}`).join(" ")}
                      fill="none"
                      stroke={isSelected ? "#f8fafc" : baseStroke}
                      strokeWidth={Math.max(1.5, route.widthMm * scale) + (isSelected ? 1.2 : 0)}
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      onPointerDown={onRoutePointerDown}
                    />
                    {route.points.map((p, i) => (
                      <circle
                        key={`${route.id}-p-${i}`}
                        cx={p.xMm * scale}
                        cy={p.yMm * scale}
                        r={isSelected ? 2.6 : 2}
                        fill={isSelected ? "#f8fafc" : "#fde68a"}
                        onPointerDown={onRoutePointerDown}
                      />
                    ))}
                  </g>
                )
              })}

              {pendingRoute.length > 1 ? (
                <polyline
                  points={pendingRoute.map((p) => `${p.xMm * scale},${p.yMm * scale}`).join(" ")}
                  fill="none"
                  stroke="#fcd34d"
                  strokeWidth={2}
                  strokeDasharray="4 3"
                />
              ) : null}

              <g pointerEvents="none">
                <line
                  x1={cursorMm.xMm * scale}
                  y1={0}
                  x2={cursorMm.xMm * scale}
                  y2={design.board.heightMm * scale}
                  stroke="rgba(125,211,252,0.35)"
                  strokeWidth={1}
                  strokeDasharray="3 4"
                />
                <line
                  x1={0}
                  y1={cursorMm.yMm * scale}
                  x2={design.board.widthMm * scale}
                  y2={cursorMm.yMm * scale}
                  stroke="rgba(125,211,252,0.35)"
                  strokeWidth={1}
                  strokeDasharray="3 4"
                />
              </g>

              {activeMeasurement ? (
                <g pointerEvents="none">
                  <line
                    x1={activeMeasurement.start.xMm * scale}
                    y1={activeMeasurement.start.yMm * scale}
                    x2={activeMeasurement.end.xMm * scale}
                    y2={activeMeasurement.end.yMm * scale}
                    stroke="#22d3ee"
                    strokeWidth={1.4}
                    strokeDasharray="4 3"
                  />
                  <circle
                    cx={activeMeasurement.start.xMm * scale}
                    cy={activeMeasurement.start.yMm * scale}
                    r={2.6}
                    fill="#22d3ee"
                    stroke="#0f172a"
                    strokeWidth={0.8}
                  />
                  <circle
                    cx={activeMeasurement.end.xMm * scale}
                    cy={activeMeasurement.end.yMm * scale}
                    r={2.6}
                    fill="#f8fafc"
                    stroke="#0f172a"
                    strokeWidth={0.8}
                  />
                  <text
                    x={activeMeasurement.mid.xMm * scale + 6}
                    y={activeMeasurement.mid.yMm * scale - 6}
                    fill="#67e8f9"
                    fontSize={10}
                    stroke="#0f172a"
                    strokeWidth={0.5}
                  >
                    {formatMm(activeMeasurement.lengthMm)}
                  </text>
                </g>
              ) : null}

              {marqueeState ? (
                <rect
                  x={Math.min(marqueeState.startMm.xMm, marqueeState.currentMm.xMm) * scale}
                  y={Math.min(marqueeState.startMm.yMm, marqueeState.currentMm.yMm) * scale}
                  width={Math.max(0, Math.abs(marqueeState.currentMm.xMm - marqueeState.startMm.xMm) * scale)}
                  height={Math.max(0, Math.abs(marqueeState.currentMm.yMm - marqueeState.startMm.yMm) * scale)}
                  fill="rgba(16,185,129,0.15)"
                  stroke="rgba(110,231,183,0.9)"
                  strokeWidth={1}
                  strokeDasharray="5 4"
                />
              ) : null}

              {design.vias.map((via) => (
                <g key={via.id}>
                  <circle
                    data-via-id={via.id}
                    data-selected={selectedViaId === via.id ? "true" : "false"}
                    cx={via.xMm * scale}
                    cy={via.yMm * scale}
                    r={(via.diameterMm * scale) / 2}
                    fill={selectedViaId === via.id ? "#fef08a" : "#eab308"}
                    onPointerDown={(event) => {
                      if (tool === "measure") return
                      event.stopPropagation()
                      setMarqueeState(null)
                      if (tool === "route") {
                        appendRoutePoint({ xMm: via.xMm, yMm: via.yMm }, event.detail >= 2)
                        return
                      }
                      if (tool !== "select") return
                      const canvasEl = canvasRef.current
                      if (!canvasEl) return
                      const rect = canvasEl.getBoundingClientRect()
                      const pointer = ensureInBoard(
                        toBoardPoint(
                          event.clientX,
                          event.clientY,
                          rect,
                          boardOriginPx,
                          scale,
                          canvasEl.scrollLeft,
                          canvasEl.scrollTop,
                        ),
                      )
                      dragMovedRef.current = false
                      setSelectedFootprintIdsSynced([])
                      setSelectedRouteId(null)
                      setSelectedLabelId(null)
                      setSelectedViaId(via.id)
                      setDragState({
                        kind: "via",
                        id: via.id,
                        offsetMm: {
                          xMm: pointer.xMm - via.xMm,
                          yMm: pointer.yMm - via.yMm,
                        },
                      })
                    }}
                  />
                  <circle cx={via.xMm * scale} cy={via.yMm * scale} r={(via.drillMm * scale) / 2} fill="#0f172a" />
                </g>
              ))}
            </svg>

            {design.footprints.map((fp) => {
              const bodySize = resolvedFootprintBodySize(fp, footprintBodySizeById)
              const pinLayouts = resolvedFootprintPinLayouts(fp, footprintPinLayoutsById, footprintBodySizeById)

              return (
                <div
                  key={fp.id}
                  data-footprint-id={fp.id}
                  data-selected={selectedFootprintIds.includes(fp.id) ? "true" : "false"}
                  data-body-width-mm={bodySize.widthMm.toFixed(3)}
                  data-body-height-mm={bodySize.heightMm.toFixed(3)}
                  className={`absolute rounded border ${
                    selectedFootprintIds.includes(fp.id)
                      ? "border-emerald-200 bg-emerald-700/30"
                      : "border-emerald-900 bg-emerald-950/40"
                  }`}
                  style={{
                    width: bodySize.widthMm * scale,
                    minWidth: bodySize.widthMm * scale,
                    maxWidth: bodySize.widthMm * scale,
                    height: bodySize.heightMm * scale,
                    left: fp.xMm * scale - (bodySize.widthMm * scale) / 2,
                    top: fp.yMm * scale - (bodySize.heightMm * scale) / 2,
                    transform: `rotate(${fp.rotationDeg}deg)`,
                  }}
                  onDoubleClick={(event) => {
                    event.stopPropagation()
                    if (dragMovedRef.current) {
                      dragMovedRef.current = false
                      return
                    }
                    if (tool !== "select") return
                    onOpenIcEditor({ id: fp.id, pads: fp.pads, labels: fp.labels })
                  }}
                  onPointerDown={(event) => {
                    if (tool === "measure") return
                    event.stopPropagation()
                    setMarqueeState(null)
                    if (tool === "route") {
                      const canvasEl = canvasRef.current
                      if (!canvasEl) return
                      const rect = canvasEl.getBoundingClientRect()
                      const pointer = ensureInBoard(
                        toBoardPoint(
                          event.clientX,
                          event.clientY,
                          rect,
                          boardOriginPx,
                          scale,
                          canvasEl.scrollLeft,
                          canvasEl.scrollTop,
                        ),
                      )
                      const padAnchor = nearestJoinPoint(
                        pointer,
                        footprintPadPoints(fp, footprintPinLayoutsById, footprintBodySizeById),
                        Number.POSITIVE_INFINITY,
                      )
                      appendRoutePoint(padAnchor, event.detail >= 2)
                      return
                    }
                    if (tool !== "select") return
                    const canvasEl = canvasRef.current
                    if (!canvasEl) return
                    const rect = canvasEl.getBoundingClientRect()
                    const pointer = ensureInBoard(
                      toBoardPoint(
                        event.clientX,
                        event.clientY,
                        rect,
                        boardOriginPx,
                        scale,
                        canvasEl.scrollLeft,
                        canvasEl.scrollTop,
                      ),
                    )
                    dragMovedRef.current = false
                    setSelectedRouteId(null)
                    setSelectedLabelId(null)
                    setSelectedViaId(null)
                    if (event.shiftKey) {
                      setSelectedFootprintIdsSynced((prev) =>
                        prev.includes(fp.id) ? prev.filter((id) => id !== fp.id) : [...prev, fp.id],
                      )
                      return
                    }

                    const selectedNow = selectedFootprintIdsRef.current
                    const clickedIsSelected = selectedNow.includes(fp.id)
                    const dragIds = clickedIsSelected && selectedNow.length > 0 ? selectedNow : [fp.id]
                    if (!clickedIsSelected) {
                      setSelectedFootprintIdsSynced([fp.id])
                    }

                    const originById = Object.fromEntries(
                      design.footprints
                        .filter((footprint) => dragIds.includes(footprint.id))
                        .map((footprint) => [
                          footprint.id,
                          {
                            xMm: footprint.xMm,
                            yMm: footprint.yMm,
                          },
                        ]),
                    )

                    setDragState({
                      kind: "footprint-group",
                      ids: dragIds,
                      pointerStartMm: pointer,
                      originById,
                    })
                  }}
                >
                  <div className="pointer-events-none absolute inset-0">
                    <div className="absolute left-[8%] right-[8%] top-[20%] h-[60%] rounded border border-emerald-100/40 bg-slate-900/70" />
                    {pinLayouts.map((pin, index) => (
                      <span
                        key={`${fp.id}-pin-${pin.name}-${index}`}
                        className="absolute rounded-full bg-amber-300"
                        title={`PIN ${pin.name}`}
                        data-pin-name={pin.name}
                        data-pin-xnorm={pin.xNorm.toFixed(4)}
                        data-pin-ynorm={pin.yNorm.toFixed(4)}
                        style={{
                          left: `${(pin.xNorm * 100).toFixed(2)}%`,
                          top: `${(pin.yNorm * 100).toFixed(2)}%`,
                          transform: "translate(-50%, -50%)",
                          width: Math.max(2, scale * 0.6),
                          height: Math.max(2, scale * 0.6),
                        }}
                      />
                    ))}
                  </div>
                  <div
                    className="pointer-events-none absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 font-semibold text-emerald-100"
                    style={{ fontSize: Math.min(11, Math.max(7, 5 + zoom * 2)) }}
                  >
                    {fp.id}
                  </div>
                </div>
              )
            })}

            {design.labels.map((label: LayoutLabel) => (
              <div
                key={label.id}
                data-label-id={label.id}
                data-selected={selectedLabelId === label.id ? "true" : "false"}
                className={`absolute text-[10px] font-medium ${
                  selectedLabelId === label.id ? "text-cyan-100" : "text-cyan-300"
                }`}
                style={{ left: label.xMm * scale, top: label.yMm * scale }}
                onPointerDown={(event) => {
                  if (tool === "measure") return
                  event.stopPropagation()
                  setMarqueeState(null)
                  if (tool !== "select") return
                  const canvasEl = canvasRef.current
                  if (!canvasEl) return
                  const rect = canvasEl.getBoundingClientRect()
                  const pointer = ensureInBoard(
                    toBoardPoint(
                      event.clientX,
                      event.clientY,
                      rect,
                      boardOriginPx,
                      scale,
                      canvasEl.scrollLeft,
                      canvasEl.scrollTop,
                    ),
                  )
                  dragMovedRef.current = false
                  setSelectedFootprintIdsSynced([])
                  setSelectedRouteId(null)
                  setSelectedViaId(null)
                  setSelectedLabelId(label.id)
                  setDragState({
                    kind: "label",
                    id: label.id,
                    offsetMm: {
                      xMm: pointer.xMm - label.xMm,
                      yMm: pointer.yMm - label.yMm,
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
          className="fixed z-40 w-72 max-h-[70vh] overflow-auto rounded-sm border border-slate-600 bg-[#0f1722] p-2 font-mono text-xs text-slate-100"
          style={{ left: contextMenu.clientX + 8, top: contextMenu.clientY + 8 }}
          onContextMenu={(event) => event.preventDefault()}
        >
          <div className="rounded border border-slate-700 bg-slate-800/70 px-2 py-1 text-[10px] text-slate-300">
            ({contextMenu.pointMm.xMm.toFixed(2)} mm, {contextMenu.pointMm.yMm.toFixed(2)} mm)
          </div>

          <div className="mt-2 grid grid-cols-3 gap-1">
            {(["select", "footprint", "route", "via", "label", "measure"] as PcbTool[]).map((name) => (
              <button
                key={`ctx-tool-${name}`}
                className={`rounded border px-1.5 py-1 text-[11px] ${
                  tool === name
                    ? "border-emerald-400/70 bg-emerald-500/15 text-emerald-200"
                    : "border-slate-700 bg-slate-800 hover:bg-slate-700"
                }`}
                onClick={() => {
                  setTool(name)
                }}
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
                centerBoardInView()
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
                placeFootprintAt(contextMenu.pointMm)
                closeContextMenu()
              }}
            >
              Place component here
            </button>
            <button
              className="w-full rounded border border-slate-700 bg-slate-800 px-2 py-1 text-left"
              onClick={() => {
                placeViaAt(contextMenu.pointMm)
                closeContextMenu()
              }}
            >
              Place via here
            </button>
            <button
              className="w-full rounded border border-slate-700 bg-slate-800 px-2 py-1 text-left"
              onClick={() => {
                const text = window.prompt("Label text", routeNetName) ?? ""
                const added = addLabel(contextMenu.pointMm, text)
                if (!added) {
                  window.alert("Labels must be placed on an existing route/net.")
                }
                closeContextMenu()
              }}
            >
              Add label here
            </button>
            <button
              className="w-full rounded border border-cyan-500/60 bg-cyan-900/20 px-2 py-1 text-left"
              onClick={() => {
                setTool("measure")
                if (!measureStartMm || measureEndMm) {
                  setMeasureStartMm(contextMenu.pointMm)
                  setMeasureEndMm(null)
                } else {
                  setMeasureEndMm(contextMenu.pointMm)
                }
                closeContextMenu()
              }}
            >
              {measureStartMm && !measureEndMm ? "Measure to here" : "Measure from here"}
            </button>
            <button
              className="w-full rounded border border-slate-700 bg-slate-800 px-2 py-1 text-left"
              onClick={() => {
                setTool("route")
                appendRoutePoint(contextMenu.pointMm)
                closeContextMenu()
              }}
            >
              Route to point
            </button>
            <button
              className="w-full rounded border border-slate-700 bg-slate-800 px-2 py-1 text-left"
              onClick={() => {
                finishRoute()
                closeContextMenu()
              }}
            >
              Finish route
            </button>
            <button
              className="w-full rounded border border-slate-700 bg-slate-800 px-2 py-1 text-left"
              onClick={() => {
                setPendingRoute([])
                closeContextMenu()
              }}
            >
              Ripup pending route
            </button>
            <button
              className="w-full rounded border border-emerald-500/60 bg-emerald-900/20 px-2 py-1 text-left"
              onClick={() => {
                void onSimulate("pcb", buildSimulationFromPcb(design, excitationSpec))
                closeContextMenu()
              }}
            >
              Run full-design transient
            </button>
            {selectedFootprint ? (
              <button
                className="w-full rounded border border-fuchsia-500/60 bg-fuchsia-900/20 px-2 py-1 text-left"
                onClick={() => {
                  onOpenIcEditor({
                    id: selectedFootprint.id,
                    pads: selectedFootprint.pads,
                    labels: selectedFootprint.labels,
                  })
                  closeContextMenu()
                }}
              >
                Open IC for {selectedFootprint.id}
              </button>
            ) : null}
            {selectedFootprint ? (
              <button
                className="w-full rounded border border-fuchsia-500/60 bg-fuchsia-900/20 px-2 py-1 text-left"
                onClick={() => {
                  rotateFootprintById(selectedFootprint.id, -90)
                  closeContextMenu()
                }}
              >
                Rotate {selectedFootprint.id} -90°
              </button>
            ) : null}
            {selectedFootprint ? (
              <button
                className="w-full rounded border border-fuchsia-500/60 bg-fuchsia-900/20 px-2 py-1 text-left"
                onClick={() => {
                  rotateFootprintById(selectedFootprint.id, 90)
                  closeContextMenu()
                }}
              >
                Rotate {selectedFootprint.id} +90°
              </button>
            ) : null}
            {selectedFootprint ? (
              <button
                className="w-full rounded border border-rose-500/60 bg-rose-900/20 px-2 py-1 text-left"
                onClick={() => {
                  removeFootprintById(selectedFootprint.id)
                  closeContextMenu()
                }}
              >
                Delete selected component ({selectedFootprint.id})
              </button>
            ) : null}
            {selectedRouteId ? (
              <button
                className="w-full rounded border border-rose-500/60 bg-rose-900/20 px-2 py-1 text-left"
                onClick={() => {
                  removeRouteById(selectedRouteId)
                  closeContextMenu()
                }}
              >
                Delete selected route ({selectedRouteId})
              </button>
            ) : null}
            {selectedLabelId ? (
              <button
                className="w-full rounded border border-rose-500/60 bg-rose-900/20 px-2 py-1 text-left"
                onClick={() => {
                  removeLabelById(selectedLabelId)
                  closeContextMenu()
                }}
              >
                Delete selected label ({selectedLabelId})
              </button>
            ) : null}
            {selectedViaId ? (
              <button
                className="w-full rounded border border-rose-500/60 bg-rose-900/20 px-2 py-1 text-left"
                onClick={() => {
                  removeViaById(selectedViaId)
                  closeContextMenu()
                }}
              >
                Delete selected via ({selectedViaId})
              </button>
            ) : null}
          </div>
        </div>
      ) : null}

      {showFloatingUi && selectedFootprint ? (
        <div className="absolute right-3 top-3 z-20 w-64 rounded-sm border border-slate-600 bg-[#0f1722] p-3 font-mono text-xs text-slate-200">
          <div className="text-[11px] uppercase tracking-wider text-slate-400">Footprint</div>
          <div className="mt-2 font-semibold">{selectedFootprint.id}</div>
          <div className="text-slate-400">{selectedFootprint.kind}</div>

          <div className="mt-2 text-[10px] text-slate-400">Rotation (deg)</div>
          <div className="mt-1 grid grid-cols-3 gap-1">
            <button
              className="rounded border border-fuchsia-500/60 bg-fuchsia-900/20 px-2 py-1"
              onClick={() => rotateFootprintById(selectedFootprint.id, -90)}
            >
              -90
            </button>
            <input
              type="number"
              value={Math.round(normalizeRotationDeg(selectedFootprint.rotationDeg))}
              className="w-full rounded border border-slate-700 bg-slate-950 px-2 py-1 text-center"
              onChange={(event) => {
                const parsed = Number(event.target.value)
                if (!Number.isFinite(parsed)) return
                setFootprintRotationById(selectedFootprint.id, parsed)
              }}
            />
            <button
              className="rounded border border-fuchsia-500/60 bg-fuchsia-900/20 px-2 py-1"
              onClick={() => rotateFootprintById(selectedFootprint.id, 90)}
            >
              +90
            </button>
          </div>

          <button
            data-testid="pcb-open-ic"
            className="mt-3 w-full rounded border border-fuchsia-500/60 bg-fuchsia-900/20 px-2 py-1"
            onClick={() =>
              onOpenIcEditor({
                id: selectedFootprint.id,
                pads: selectedFootprint.pads,
                labels: selectedFootprint.labels,
              })
            }
          >
            Open IC internals
          </button>
          <button
            className="mt-2 w-full rounded border border-rose-500/60 bg-rose-900/20 px-2 py-1"
            onClick={() => removeFootprintById(selectedFootprint.id)}
          >
            Delete component
          </button>
        </div>
      ) : null}
    </div>
  )
}
