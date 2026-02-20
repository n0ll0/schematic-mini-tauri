import * as React from "react"

import type { IcLayer, SimulationRequest } from "@/types/simulation"

import {
  UM_TO_PX,
  type IcDesign,
  type IcRect,
  initialIcDesign,
} from "./layout-model"
import { buildSimulationFromIc } from "./simulation-builders"

type IcTool = "select" | "rect" | "via" | "label"
type IcDragKind = "shape" | "via" | "label"

type IcDragState = {
  kind: IcDragKind
  id: string
  offsetUm: { xUm: number; yUm: number }
}

type Props = {
  componentId: string | null
  onClose: () => void
  onSimulate: (source: "ic", request: SimulationRequest) => Promise<void> | void
}

const icLayers: IcLayer[] = ["OD", "POLY", "CONT", "M1", "V1", "M2"]

const layerColor: Record<IcLayer, string> = {
  OD: "rgba(34,197,94,0.5)",
  POLY: "rgba(239,68,68,0.5)",
  CONT: "rgba(168,85,247,0.5)",
  M1: "rgba(56,189,248,0.5)",
  V1: "rgba(250,204,21,0.5)",
  M2: "rgba(249,115,22,0.5)",
}

function nextId(prefix: string, ids: string[]) {
  let i = 1
  while (ids.includes(`${prefix}${i}`)) i += 1
  return `${prefix}${i}`
}

function snapUm(v: number, grid = 2) {
  return Math.round(v / grid) * grid
}

export function IcLayoutEditor({ componentId, onClose, onSimulate }: Props) {
  const canvasRef = React.useRef<HTMLDivElement | null>(null)

  const [design, setDesign] = React.useState<IcDesign>(initialIcDesign)
  const [zoom, setZoom] = React.useState(1)
  const [viewportSize, setViewportSize] = React.useState({ width: 1200, height: 800 })
  const [tool, setTool] = React.useState<IcTool>("select")
  const [selectedShapeId, setSelectedShapeId] = React.useState<string | null>(null)
  const [cursorUm, setCursorUm] = React.useState({ xUm: 0, yUm: 0 })
  const [dragState, setDragState] = React.useState<IcDragState | null>(null)

  const selectedShape = design.shapes.find((s) => s.id === selectedShapeId) ?? null
  const scale = UM_TO_PX * zoom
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

  const fitZoom = React.useCallback(() => {
    if (!canvasRef.current) return
    const fitW = (canvasRef.current.clientWidth * 0.74) / (design.area.widthUm * UM_TO_PX)
    const fitH = (canvasRef.current.clientHeight * 0.82) / (design.area.heightUm * UM_TO_PX)
    const nextZoom = Math.max(0.35, Math.min(12, Math.min(fitW, fitH)))
    setZoom(nextZoom)
  }, [design.area.heightUm, design.area.widthUm])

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

  const clampInArea = React.useCallback(
    (point: { xUm: number; yUm: number }) => ({
      xUm: Math.max(0, Math.min(design.area.widthUm, snapUm(point.xUm))),
      yUm: Math.max(0, Math.min(design.area.heightUm, snapUm(point.yUm))),
    }),
    [design.area.heightUm, design.area.widthUm],
  )

  const onCanvasDown = React.useCallback(
    (event: React.PointerEvent<HTMLDivElement>) => {
      if (dragState) return
      const rect = canvasRef.current?.getBoundingClientRect()
      if (!rect) return

      const xUm = snapUm((event.clientX - rect.left - dieOriginPx.x) / scale)
      const yUm = snapUm((event.clientY - rect.top - dieOriginPx.y) / scale)

      if (tool === "rect") {
        const shape: IcRect = {
          id: nextId("R", design.shapes.map((s) => s.id)),
          layer: design.activeLayer,
          xUm,
          yUm,
          widthUm: 40,
          heightUm: 24,
        }
        setDesign((prev) => ({ ...prev, shapes: [...prev.shapes, shape] }))
        setSelectedShapeId(shape.id)
        return
      }

      if (tool === "via") {
        const layer = design.activeLayer === "CONT" || design.activeLayer === "V1" ? design.activeLayer : "CONT"
        setDesign((prev) => ({
          ...prev,
          vias: [...prev.vias, { id: nextId("V", prev.vias.map((v) => v.id)), layer, xUm, yUm, sizeUm: 8 }],
        }))
        return
      }

      if (tool === "label") {
        const text = window.prompt("IC label text", "NET") ?? ""
        if (!text) return
        setDesign((prev) => ({
          ...prev,
          labels: [...prev.labels, { id: nextId("N", prev.labels.map((l) => l.id)), text, xUm, yUm }],
        }))
      }
    },
    [design.activeLayer, design.shapes, design.vias, dieOriginPx.x, dieOriginPx.y, dragState, scale, tool],
  )

  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!selectedShapeId) return
      if (e.key !== "Delete" && e.key !== "Backspace") return
      setDesign((prev) => ({ ...prev, shapes: prev.shapes.filter((s) => s.id !== selectedShapeId) }))
      setSelectedShapeId(null)
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [selectedShapeId])

  return (
    <div className="h-full w-full">
      <div className="absolute left-3 top-3 z-20 w-72 rounded-xl border border-fuchsia-700/70 bg-slate-900/90 p-3 text-xs text-slate-200 shadow-xl backdrop-blur-sm space-y-3">
        <div className="text-[11px] uppercase tracking-wider text-fuchsia-200">IC editor · {componentId ?? "component"}</div>

        <div className="grid grid-cols-2 gap-2">
          <label>
            <span className="text-slate-400">Area width (µm)</span>
            <input
              type="number"
              value={design.area.widthUm}
              min={50}
              className="mt-0.5 w-full rounded border border-slate-700 bg-slate-950 px-2 py-1"
              onChange={(e) =>
                setDesign((prev) => ({ ...prev, area: { ...prev.area, widthUm: Number(e.target.value) || 50 } }))
              }
            />
          </label>
          <label>
            <span className="text-slate-400">Area height (µm)</span>
            <input
              type="number"
              value={design.area.heightUm}
              min={50}
              className="mt-0.5 w-full rounded border border-slate-700 bg-slate-950 px-2 py-1"
              onChange={(e) =>
                setDesign((prev) => ({ ...prev, area: { ...prev.area, heightUm: Number(e.target.value) || 50 } }))
              }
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
            <span className="text-slate-400">Layer</span>
            <select
              value={design.activeLayer}
              className="mt-0.5 w-full rounded border border-slate-700 bg-slate-950 px-2 py-1"
              onChange={(e) => setDesign((prev) => ({ ...prev, activeLayer: e.target.value as IcLayer }))}
            >
              {icLayers.map((layer) => (
                <option key={layer}>{layer}</option>
              ))}
            </select>
          </label>
        </div>

        <div>
          <div className="mb-1 text-slate-400">Tools</div>
          <div className="grid grid-cols-4 gap-1">
            {(["select", "rect", "via", "label"] as IcTool[]).map((name) => (
              <button
                key={name}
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

        <div className="grid grid-cols-3 gap-2">
          <button
            className="rounded border border-slate-700 bg-slate-800 px-2 py-1"
            onClick={() => setZoom((prev) => Math.max(0.35, Math.round((prev - 0.1) * 100) / 100))}
          >
            Zoom -
          </button>
          <button
            className="rounded border border-slate-700 bg-slate-800 px-2 py-1"
            onClick={() => setZoom((prev) => Math.min(12, Math.round((prev + 0.1) * 100) / 100))}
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
            max={1200}
            value={Math.round(zoom * 100)}
            className="col-span-2"
            onChange={(e) => setZoom(Number(e.target.value) / 100)}
          />
          <div className="text-[11px] text-slate-400">Zoom: {(zoom * 100).toFixed(0)}%</div>
          <button className="justify-self-end rounded border border-slate-700 bg-slate-800 px-2 py-1" onClick={centerDieInView}>
            Center view
          </button>
        </div>

        <div className="rounded border border-slate-700 bg-slate-900/60 px-2 py-1 text-[11px] text-slate-300">
          What can I do here?
          <ul className="ml-4 mt-1 list-disc space-y-0.5 text-slate-400">
            <li>Select a layer, then use <span className="text-fuchsia-200">rect</span> to place geometry.</li>
            <li>Use <span className="text-fuchsia-200">via</span> to drop contacts/vias on CONT or V1.</li>
            <li>Use <span className="text-fuchsia-200">label</span> for net names.</li>
            <li>Use <span className="text-fuchsia-200">select</span> + drag to move shapes, vias, and labels.</li>
            <li>Click a shape to edit X/Y/W/H in the inspector; <span className="text-amber-200">Delete</span> removes it.</li>
            <li>Double-click any PCB footprint to enter this IC editor.</li>
          </ul>
        </div>

        <button
          className="w-full rounded border border-emerald-500/60 bg-emerald-900/20 px-2 py-1"
          onClick={() => {
            void onSimulate("ic", buildSimulationFromIc(design))
          }}
        >
          Simulate IC (analog + digital)
        </button>

        <button className="w-full rounded border border-slate-700 bg-slate-800 px-2 py-1" onClick={onClose}>
          Back to PCB editor
        </button>

        <div className="text-[11px] text-slate-400">
          Cursor: ({cursorUm.xUm.toFixed(1)} µm, {cursorUm.yUm.toFixed(1)} µm)
        </div>
      </div>

      <div
        ref={canvasRef}
        className="absolute inset-0 overflow-auto"
        onPointerMove={(event) => {
          const rect = canvasRef.current?.getBoundingClientRect()
          if (!rect) return
          const xUm = snapUm((event.clientX - rect.left - dieOriginPx.x) / scale)
          const yUm = snapUm((event.clientY - rect.top - dieOriginPx.y) / scale)
          const cursor = clampInArea({ xUm, yUm })
          setCursorUm(cursor)

          if (!dragState || tool !== "select") return

          const target = clampInArea({
            xUm: cursor.xUm - dragState.offsetUm.xUm,
            yUm: cursor.yUm - dragState.offsetUm.yUm,
          })

          setDesign((prev) => {
            if (dragState.kind === "shape") {
              return {
                ...prev,
                shapes: prev.shapes.map((shape) =>
                  shape.id === dragState.id
                    ? {
                        ...shape,
                        xUm: target.xUm,
                        yUm: target.yUm,
                      }
                    : shape,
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
                label.id === dragState.id ? { ...label, xUm: target.xUm, yUm: target.yUm } : label,
              ),
            }
          })
        }}
        onPointerUp={() => setDragState(null)}
        onPointerCancel={() => setDragState(null)}
        onPointerDown={onCanvasDown}
      >
        <div className="relative bg-[#140919]" style={{ width: canvasWidthPx, height: canvasHeightPx }}>
          <div
            className="absolute rounded border-2 border-fuchsia-500/70 bg-fuchsia-950/20"
            style={{
              left: dieOriginPx.x,
              top: dieOriginPx.y,
              width: dieWidthPx,
              height: dieHeightPx,
            }}
          >
            <svg className="absolute inset-0 h-full w-full">
              {design.shapes.map((shape) => (
                <rect
                  key={shape.id}
                  x={shape.xUm * scale}
                  y={shape.yUm * scale}
                  width={shape.widthUm * scale}
                  height={shape.heightUm * scale}
                  fill={layerColor[shape.layer]}
                  stroke={selectedShapeId === shape.id ? "#f8fafc" : "#111827"}
                  strokeWidth={selectedShapeId === shape.id ? 2 : 1}
                  onPointerDown={(event) => {
                    event.stopPropagation()
                    if (tool !== "select") return
                    const rect = canvasRef.current?.getBoundingClientRect()
                    if (!rect) return
                    const pointer = clampInArea({
                      xUm: (event.clientX - rect.left - dieOriginPx.x) / scale,
                      yUm: (event.clientY - rect.top - dieOriginPx.y) / scale,
                    })
                    setSelectedShapeId(shape.id)
                    setDragState({
                      kind: "shape",
                      id: shape.id,
                      offsetUm: {
                        xUm: pointer.xUm - shape.xUm,
                        yUm: pointer.yUm - shape.yUm,
                      },
                    })
                  }}
                />
              ))}

              {design.vias.map((via) => (
                <rect
                  key={via.id}
                  x={via.xUm * scale}
                  y={via.yUm * scale}
                  width={via.sizeUm * scale}
                  height={via.sizeUm * scale}
                  fill={via.layer === "CONT" ? "#a855f7" : "#facc15"}
                  stroke="#0f172a"
                  strokeWidth={1}
                  onPointerDown={(event) => {
                    event.stopPropagation()
                    if (tool !== "select") return
                    const rect = canvasRef.current?.getBoundingClientRect()
                    if (!rect) return
                    const pointer = clampInArea({
                      xUm: (event.clientX - rect.left - dieOriginPx.x) / scale,
                      yUm: (event.clientY - rect.top - dieOriginPx.y) / scale,
                    })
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
                className="absolute text-[10px] font-semibold text-cyan-300"
                style={{ left: label.xUm * scale, top: label.yUm * scale }}
                onPointerDown={(event) => {
                  event.stopPropagation()
                  if (tool !== "select") return
                  const rect = canvasRef.current?.getBoundingClientRect()
                  if (!rect) return
                  const pointer = clampInArea({
                    xUm: (event.clientX - rect.left - dieOriginPx.x) / scale,
                    yUm: (event.clientY - rect.top - dieOriginPx.y) / scale,
                  })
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

      <div className="absolute right-3 top-3 z-20 w-64 rounded-xl border border-slate-700/80 bg-slate-900/90 p-3 text-xs text-slate-200 shadow-xl backdrop-blur-sm">
        <div className="text-[11px] uppercase tracking-wider text-slate-400">IC geometry inspector</div>
        {selectedShape ? (
          <div className="mt-2 space-y-2">
            <div className="font-semibold">{selectedShape.id}</div>
            <label className="block">
              <span className="text-slate-400">Layer</span>
              <select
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
                {icLayers.map((layer) => (
                  <option key={layer}>{layer}</option>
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
                      setDesign((prev) => ({
                        ...prev,
                        shapes: prev.shapes.map((s) =>
                          s.id === selectedShape.id ? { ...s, [key]: snapUm(value) } : s,
                        ),
                      }))
                    }}
                  />
                </label>
              ))}
            </div>
            <div className="text-[11px] text-slate-400">Delete key removes selected shape.</div>
          </div>
        ) : (
          <div className="mt-2 text-slate-500">No shape selected.</div>
        )}
      </div>
    </div>
  )
}
