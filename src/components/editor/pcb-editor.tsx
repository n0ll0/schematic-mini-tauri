import * as React from "react"

import type { SimulationRequest } from "@/types/simulation"

import {
  MM_TO_PX,
  type LayoutLabel,
  type MetricPoint,
  type PcbDesign,
  type PcbFootprint,
  type PcbLayer,
  initialPcbDesign,
  pcbLayers,
} from "./layout-model"
import { buildSimulationFromPcb } from "./simulation-builders"

type PcbTool = "select" | "footprint" | "route" | "via" | "label"
type PcbDragKind = "footprint" | "via" | "label"

type PcbDragState = {
  kind: PcbDragKind
  id: string
  offsetMm: MetricPoint
}

type Props = {
  onOpenIcEditor: (footprintId: string) => void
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
) {
  const xMm = (clientX - boardRect.left - boardOriginPx.x) / scalePxPerMm
  const yMm = (clientY - boardRect.top - boardOriginPx.y) / scalePxPerMm
  return { xMm, yMm }
}

function snapMm(value: number, gridMm = 0.25) {
  return Math.round(value / gridMm) * gridMm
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

export function PcbEditor({ onOpenIcEditor, onSimulate }: Props) {
  const canvasRef = React.useRef<HTMLDivElement | null>(null)

  const [design, setDesign] = React.useState<PcbDesign>(initialPcbDesign)
  const [zoom, setZoom] = React.useState(1)
  const [viewportSize, setViewportSize] = React.useState({ width: 1200, height: 800 })
  const [tool, setTool] = React.useState<PcbTool>("select")
  const [activeLayer, setActiveLayer] = React.useState<PcbLayer>("F.Cu")
  const [routeWidthMm, setRouteWidthMm] = React.useState(0.25)
  const [routeNetName, setRouteNetName] = React.useState("NET1")
  const [pendingRoute, setPendingRoute] = React.useState<MetricPoint[]>([])
  const [cursorMm, setCursorMm] = React.useState<MetricPoint>({ xMm: 0, yMm: 0 })
  const [selectedFootprintId, setSelectedFootprintId] = React.useState<string | null>(design.footprints[0]?.id ?? null)
  const [dragState, setDragState] = React.useState<PcbDragState | null>(null)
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

  const selectedFootprint = design.footprints.find((f) => f.id === selectedFootprintId) ?? null
  const pendingRouteLengthMm = React.useMemo(() => polylineLengthMm(pendingRoute), [pendingRoute])

  const centerBoardInView = React.useCallback(() => {
    const el = canvasRef.current
    if (!el) return
    const scrollLeft = Math.max(0, boardOriginPx.x - (el.clientWidth - boardWidthPx) / 2)
    const scrollTop = Math.max(0, boardOriginPx.y - (el.clientHeight - boardHeightPx) / 2)
    el.scrollTo({ left: scrollLeft, top: scrollTop, behavior: "smooth" })
  }, [boardHeightPx, boardOriginPx.x, boardOriginPx.y, boardWidthPx])

  const fitZoom = React.useCallback(() => {
    if (!canvasRef.current) return
    const fitW = (canvasRef.current.clientWidth * 0.74) / (design.board.widthMm * MM_TO_PX)
    const fitH = (canvasRef.current.clientHeight * 0.82) / (design.board.heightMm * MM_TO_PX)
    const nextZoom = Math.max(0.35, Math.min(2.5, Math.min(fitW, fitH)))
    setZoom(nextZoom)
  }, [design.board.heightMm, design.board.widthMm])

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

  const ensureInBoard = React.useCallback(
    (p: MetricPoint) => {
      const xMm = Math.max(0, Math.min(design.board.widthMm, p.xMm))
      const yMm = Math.max(0, Math.min(design.board.heightMm, p.yMm))
      return { xMm: snapMm(xMm), yMm: snapMm(yMm) }
    },
    [design.board.heightMm, design.board.widthMm],
  )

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

  const addLabel = React.useCallback((point: MetricPoint, text: string) => {
    if (!text.trim()) return
    setDesign((prev) => ({
      ...prev,
      labels: [...prev.labels, { id: nextId("LBL", prev.labels.map((l) => l.id)), text, ...point }],
    }))
  }, [])

  const onCanvasPointerDown = React.useCallback(
    (event: React.PointerEvent<HTMLDivElement>) => {
      if (dragState) return
      const rect = canvasRef.current?.getBoundingClientRect()
      if (!rect) return

      const raw = toBoardPoint(event.clientX, event.clientY, rect, boardOriginPx, scale)
      const inBoard = ensureInBoard(raw)
      const allRoutePts = [...collectRoutePoints(design), ...pendingRoute]
      const snapped = nearestJoinPoint(inBoard, allRoutePts)

      if (tool === "footprint") {
        const footprint: PcbFootprint = {
          id: nextId("U", design.footprints.map((f) => f.id)),
          kind: "IC",
          xMm: snapped.xMm,
          yMm: snapped.yMm,
          rotationDeg: 0,
          pads: ["1", "2", "3", "4", "5", "6", "7", "8"],
          labels: ["IC"],
        }
        setDesign((prev) => ({ ...prev, footprints: [...prev.footprints, footprint] }))
        return
      }

      if (tool === "via") {
        setDesign((prev) => ({
          ...prev,
          vias: [
            ...prev.vias,
            {
              id: nextId("V", prev.vias.map((v) => v.id)),
              xMm: snapped.xMm,
              yMm: snapped.yMm,
              drillMm: 0.3,
              diameterMm: 0.7,
              fromLayer: "F.Cu",
              toLayer: "B.Cu",
            },
          ],
        }))
        return
      }

      if (tool === "label") {
        const text = window.prompt("Label text", "NET_LABEL") ?? ""
        addLabel(snapped, text)
        return
      }

      if (tool === "route") {
        const next = [...pendingRoute, snapped]
        if (event.detail >= 2) {
          finishRouteWithPoints(next)
        } else {
          setPendingRoute(next)
        }
      }
    },
    [addLabel, boardOriginPx, design, dragState, ensureInBoard, finishRouteWithPoints, pendingRoute, scale, tool],
  )

  React.useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const tag = (event.target as HTMLElement | null)?.tagName
      if (tag === "INPUT" || tag === "SELECT" || tag === "TEXTAREA") return
      if (tool !== "route") return

      if (event.key === "Escape") {
        event.preventDefault()
        setPendingRoute([])
      }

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
  }, [finishRoute, pendingRoute.length, tool])

  return (
    <div className="h-full w-full">
      <div className="absolute left-3 top-3 z-20 w-72 rounded-xl border border-slate-700/80 bg-slate-900/90 p-3 text-xs text-slate-200 shadow-xl backdrop-blur-sm space-y-3">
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
            onClick={() => setZoom((prev) => Math.max(0.35, Math.round((prev - 0.1) * 100) / 100))}
          >
            Zoom -
          </button>
          <button
            className="rounded border border-slate-700 bg-slate-800 px-2 py-1"
            onClick={() => setZoom((prev) => Math.min(2.5, Math.round((prev + 0.1) * 100) / 100))}
          >
            Zoom +
          </button>
          <button className="rounded border border-slate-700 bg-slate-800 px-2 py-1" onClick={fitZoom}>
            Fit
          </button>
        </div>

        <div className="grid grid-cols-2 gap-2">
          <input
            type="range"
            min={35}
            max={250}
            value={Math.round(zoom * 100)}
            className="col-span-2"
            onChange={(e) => setZoom(Number(e.target.value) / 100)}
          />
          <div className="text-[11px] text-slate-400">Zoom: {(zoom * 100).toFixed(0)}%</div>
          <button className="justify-self-end rounded border border-slate-700 bg-slate-800 px-2 py-1" onClick={centerBoardInView}>
            Center view
          </button>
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
                  board: { ...prev.board, material: e.target.value as PcbDesign["board"]["material"] },
                }))
              }
            >
              <option>FR4</option>
              <option>Rogers4003C</option>
              <option>AluminumCore</option>
            </select>
          </label>
          <label>
            <span className="text-slate-400">Layer</span>
            <select
              value={activeLayer}
              className="mt-0.5 w-full rounded border border-slate-700 bg-slate-950 px-2 py-1"
              onChange={(e) => setActiveLayer(e.target.value as PcbLayer)}
            >
              {pcbLayers.map((layer) => (
                <option key={layer}>{layer}</option>
              ))}
            </select>
          </label>
        </div>

        <div>
          <div className="mb-1 text-slate-400">Tools</div>
          <div className="grid grid-cols-3 gap-1">
            {(["select", "footprint", "route", "via", "label"] as PcbTool[]).map((name) => (
              <button
                key={name}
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

        <div className="rounded border border-slate-700 bg-slate-900/60 px-2 py-1 text-[11px] text-slate-300">
          What can I do here?
          <ul className="ml-4 mt-1 list-disc space-y-0.5 text-slate-400">
            <li><span className="text-emerald-200">footprint</span>: place ICs on board.</li>
            <li><span className="text-emerald-200">route</span>: click to add points, double-click/Enter/F to finish.</li>
            <li><span className="text-emerald-200">via</span>: drop layer transitions.</li>
            <li><span className="text-emerald-200">label</span>: annotate nets.</li>
            <li>Use <span className="text-emerald-200">select</span> + drag to move footprints, vias, and labels.</li>
            <li>Double-click a footprint (or use right panel) to open IC internals.</li>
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
          Hotkeys: <span className="text-emerald-200">Enter/F</span> finish, <span className="text-amber-200">Backspace/U</span> undo, <span className="text-rose-200">Esc</span> cancel
        </div>

        <button
          className="w-full rounded border border-emerald-500/60 bg-emerald-900/20 px-2 py-1"
          onClick={() => {
            void onSimulate("pcb", buildSimulationFromPcb(design))
          }}
        >
          Simulate PCB (real parameters)
        </button>

        <div className="text-[11px] text-slate-400">
          Cursor: ({cursorMm.xMm.toFixed(2)} mm, {cursorMm.yMm.toFixed(2)} mm)
        </div>
      </div>

      <div
        ref={canvasRef}
        className="absolute inset-0 overflow-auto"
        onPointerMove={(event) => {
          const rect = canvasRef.current?.getBoundingClientRect()
          if (!rect) return
          const point = toBoardPoint(event.clientX, event.clientY, rect, boardOriginPx, scale)
          const inBoard = ensureInBoard(point)
          setCursorMm(inBoard)

          if (!dragState || tool !== "select") return
          dragMovedRef.current = true

          const target = ensureInBoard({
            xMm: inBoard.xMm - dragState.offsetMm.xMm,
            yMm: inBoard.yMm - dragState.offsetMm.yMm,
          })

          setDesign((prev) => {
            if (dragState.kind === "footprint") {
              return {
                ...prev,
                footprints: prev.footprints.map((fp) =>
                  fp.id === dragState.id ? { ...fp, xMm: target.xMm, yMm: target.yMm } : fp,
                ),
              }
            }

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
                label.id === dragState.id ? { ...label, xMm: target.xMm, yMm: target.yMm } : label,
              ),
            }
          })
        }}
        onPointerUp={() => setDragState(null)}
        onPointerCancel={() => setDragState(null)}
        onPointerDown={onCanvasPointerDown}
      >
        <div className="relative bg-[#0a111f]" style={{ width: canvasWidthPx, height: canvasHeightPx }}>
          <div
            className="absolute rounded border-2 border-emerald-500/60 bg-emerald-950/20"
            style={{
              left: boardOriginPx.x,
              top: boardOriginPx.y,
              width: boardWidthPx,
              height: boardHeightPx,
            }}
          >
            <svg className="absolute inset-0 h-full w-full">
              {design.routes.map((route) => (
                <g key={route.id}>
                  <polyline
                    points={route.points.map((p) => `${p.xMm * scale},${p.yMm * scale}`).join(" ")}
                    fill="none"
                    stroke={route.layer === "B.Cu" ? "#60a5fa" : "#f59e0b"}
                    strokeWidth={Math.max(1.5, route.widthMm * scale)}
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                  {route.points.map((p, i) => (
                    <circle key={`${route.id}-p-${i}`} cx={p.xMm * scale} cy={p.yMm * scale} r={2} fill="#fde68a" />
                  ))}
                </g>
              ))}

              {pendingRoute.length > 1 ? (
                <polyline
                  points={pendingRoute.map((p) => `${p.xMm * scale},${p.yMm * scale}`).join(" ")}
                  fill="none"
                  stroke="#fcd34d"
                  strokeWidth={2}
                  strokeDasharray="4 3"
                />
              ) : null}

              {design.vias.map((via) => (
                <g key={via.id}>
                  <circle
                    cx={via.xMm * scale}
                    cy={via.yMm * scale}
                    r={(via.diameterMm * scale) / 2}
                    fill="#eab308"
                    onPointerDown={(event) => {
                      event.stopPropagation()
                      if (tool !== "select") return
                      const rect = canvasRef.current?.getBoundingClientRect()
                      if (!rect) return
                      const pointer = ensureInBoard(toBoardPoint(event.clientX, event.clientY, rect, boardOriginPx, scale))
                      dragMovedRef.current = false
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

            {design.footprints.map((fp) => (
              <div
                key={fp.id}
                className={`absolute rounded border px-2 py-1 text-[11px] ${
                  selectedFootprintId === fp.id
                    ? "border-emerald-300 bg-emerald-900/40 text-emerald-100"
                    : "border-emerald-800 bg-emerald-950/30 text-emerald-50"
                }`}
                style={{
                  left: fp.xMm * scale - 28,
                  top: fp.yMm * scale - 18,
                  width: 68,
                }}
                onClick={(event) => {
                  event.stopPropagation()
                  if (dragMovedRef.current) {
                    dragMovedRef.current = false
                    return
                  }
                  setSelectedFootprintId(fp.id)
                }}
                onDoubleClick={(event) => {
                  event.stopPropagation()
                  if (dragMovedRef.current) {
                    dragMovedRef.current = false
                    return
                  }
                  onOpenIcEditor(fp.id)
                }}
                onPointerDown={(event) => {
                  event.stopPropagation()
                  if (tool !== "select") return
                  const rect = canvasRef.current?.getBoundingClientRect()
                  if (!rect) return
                  const pointer = ensureInBoard(toBoardPoint(event.clientX, event.clientY, rect, boardOriginPx, scale))
                  dragMovedRef.current = false
                  setSelectedFootprintId(fp.id)
                  setDragState({
                    kind: "footprint",
                    id: fp.id,
                    offsetMm: {
                      xMm: pointer.xMm - fp.xMm,
                      yMm: pointer.yMm - fp.yMm,
                    },
                  })
                }}
              >
                <div className="font-semibold">{fp.id}</div>
                <div className="text-[10px] text-emerald-200/80">{fp.kind}</div>
                <div className="mt-1 flex gap-1">
                  {fp.pads.slice(0, 4).map((pad) => (
                    <span key={pad} className="h-1.5 w-2.5 rounded-full bg-amber-400" />
                  ))}
                </div>
              </div>
            ))}

            {design.labels.map((label: LayoutLabel) => (
              <div
                key={label.id}
                className="absolute text-[10px] font-medium text-cyan-300"
                style={{ left: label.xMm * scale, top: label.yMm * scale }}
                onPointerDown={(event) => {
                  event.stopPropagation()
                  if (tool !== "select") return
                  const rect = canvasRef.current?.getBoundingClientRect()
                  if (!rect) return
                  const pointer = ensureInBoard(toBoardPoint(event.clientX, event.clientY, rect, boardOriginPx, scale))
                  dragMovedRef.current = false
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

      {selectedFootprint ? (
        <div className="absolute right-3 top-3 z-20 w-64 rounded-xl border border-slate-700/80 bg-slate-900/90 p-3 text-xs text-slate-200 shadow-xl backdrop-blur-sm">
          <div className="text-[11px] uppercase tracking-wider text-slate-400">Footprint</div>
          <div className="mt-2 font-semibold">{selectedFootprint.id}</div>
          <div className="text-slate-400">{selectedFootprint.kind}</div>
          <button
            className="mt-3 w-full rounded border border-fuchsia-500/60 bg-fuchsia-900/20 px-2 py-1"
            onClick={() => onOpenIcEditor(selectedFootprint.id)}
          >
            Open IC internals
          </button>
        </div>
      ) : null}
    </div>
  )
}
