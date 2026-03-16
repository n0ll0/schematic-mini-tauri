import * as React from "react"

import { executeSimulation } from "@/lib/simulation-bridge"
import type { SimulationRequest, SimulationResponse, ValidationResponse } from "@/types/simulation"
import {
  buildSimulationFromUnifiedDesign,
  inferExcitationFromRequest,
} from "./simulation-builders"

import { IcLayoutEditor } from "./ic-layout-editor"
import {
  cloneIcDesign,
  createIcPinsFromNames,
  initialIcDesign,
  initialPcbDesign,
  type EditorKind,
  type IcDesign,
  type PcbDesign,
} from "./layout-model"
import { PcbEditor, type FootprintBodySize, type FootprintPinLayout } from "./pcb-editor"

type SimulationSummaryRow = {
  node: string
  min: number | null
  max: number | null
  final: number | null
  swing: number | null
  sparklinePoints: string
  zeroLineY: number | null
  plotSamples: number[]
  plotSampleIndices: number[]
}

type SimulationSource = "pcb" | "ic" | "netlist"

type WaveformProbeState = {
  node: string
  localIndex: number
  sampleIndex: number
  value: number
}

const PCB_MM_PER_UM = 0.02
const MIN_FOOTPRINT_BODY_MM = 2
const MAX_FOOTPRINT_BODY_MM = 24
const SPARKLINE_WIDTH = 112
const SPARKLINE_HEIGHT = 26

function clampNumber(value: number, min: number, max: number) {
  return Math.max(min, Math.min(max, value))
}

function formatTimeCompact(seconds: number | null) {
  if (seconds === null || !Number.isFinite(seconds)) return "—"
  const abs = Math.abs(seconds)

  if (abs >= 1) return `${seconds.toFixed(4)} s`
  if (abs >= 1e-3) return `${(seconds * 1e3).toFixed(3)} ms`
  if (abs >= 1e-6) return `${(seconds * 1e6).toFixed(3)} µs`
  if (abs >= 1e-9) return `${(seconds * 1e9).toFixed(3)} ns`
  return `${(seconds * 1e12).toFixed(3)} ps`
}

function sparklineYForValue(value: number, min: number, max: number, height = SPARKLINE_HEIGHT) {
  const range = Math.max(1e-12, max - min)
  const normalized = (value - min) / range
  return clampNumber(height - normalized * height, 0, height)
}

function toFootprintPinLayouts(design: IcDesign): FootprintPinLayout[] {
  const width = Math.max(1, design.area.widthUm)
  const height = Math.max(1, design.area.heightUm)

  return design.pins.map((pin) => ({
    name: pin.name,
    xNorm: Math.max(0, Math.min(1, pin.xUm / width)),
    yNorm: Math.max(0, Math.min(1, pin.yUm / height)),
  }))
}

function toFootprintBodySize(design: IcDesign): FootprintBodySize {
  const widthMm = design.area.widthUm * PCB_MM_PER_UM
  const heightMm = design.area.heightUm * PCB_MM_PER_UM

  return {
    widthMm: Math.max(MIN_FOOTPRINT_BODY_MM, Math.min(MAX_FOOTPRINT_BODY_MM, widthMm)),
    heightMm: Math.max(MIN_FOOTPRINT_BODY_MM, Math.min(MAX_FOOTPRINT_BODY_MM, heightMm)),
  }
}

function formatSimulationValue(value: number | null) {
  return typeof value === "number" && Number.isFinite(value) ? value.toExponential(3) : "—"
}

function downsampleSamples(samples: number[], maxPoints = 80) {
  if (samples.length === 0) {
    return {
      samples: [] as number[],
      indices: [] as number[],
    }
  }

  if (samples.length <= maxPoints) {
    return {
      samples: [...samples],
      indices: samples.map((_, index) => index),
    }
  }

  const step = (samples.length - 1) / (maxPoints - 1)
  const indices = Array.from({ length: maxPoints }, (_, index) => Math.round(index * step))
  return {
    samples: indices.map((sampleIndex) => samples[sampleIndex]),
    indices,
  }
}

function buildSparklineGeometry(samples: number[], width = 112, height = 26) {
  if (samples.length === 0) {
    return {
      points: "",
      zeroLineY: null as number | null,
    }
  }

  const finite = samples.filter((sample) => Number.isFinite(sample))
  if (finite.length === 0) {
    return {
      points: "",
      zeroLineY: null as number | null,
    }
  }

  const min = Math.min(...finite)
  const max = Math.max(...finite)
  const range = Math.max(1e-12, max - min)
  const xDenom = Math.max(1, samples.length - 1)

  const points = samples
    .map((sample, index) => {
      const x = (index / xDenom) * width
      const normalized = (sample - min) / range
      const y = height - normalized * height
      return `${x.toFixed(2)},${y.toFixed(2)}`
    })
    .join(" ")

  const zeroLineY = min <= 0 && max >= 0 ? height - ((0 - min) / range) * height : null

  return {
    points,
    zeroLineY,
  }
}

function clonePcbDesign(design: PcbDesign = initialPcbDesign): PcbDesign {
  return {
    board: {
      ...design.board,
      availableLayers: [...design.board.availableLayers],
    },
    footprints: design.footprints.map((footprint) => ({
      ...footprint,
      pads: [...footprint.pads],
      labels: [...footprint.labels],
    })),
    routes: design.routes.map((route) => ({
      ...route,
      points: route.points.map((point) => ({ ...point })),
    })),
    vias: design.vias.map((via) => ({ ...via })),
    labels: design.labels.map((label) => ({ ...label })),
  }
}

export function ICEditor() {
  const [activeEditor, setActiveEditor] = React.useState<EditorKind>("pcb")
  const [activeFootprintId, setActiveFootprintId] = React.useState<string | null>(null)
  const [pcbDesign, setPcbDesign] = React.useState<PcbDesign>(() => clonePcbDesign(initialPcbDesign))
  const [icDesignByFootprint, setIcDesignByFootprint] = React.useState<Record<string, IcDesign>>({})
  const [simulation, setSimulation] = React.useState<SimulationResponse | null>(null)
  const [validation, setValidation] = React.useState<ValidationResponse | null>(null)
  const [lastSimulationConfig, setLastSimulationConfig] = React.useState<SimulationRequest["config"] | null>(null)
  const [waveformProbe, setWaveformProbe] = React.useState<WaveformProbeState | null>(null)
  const [waveformReference, setWaveformReference] = React.useState<WaveformProbeState | null>(null)
  const [lastSimulationSource, setLastSimulationSource] = React.useState<SimulationSource | null>(null)
  const [showFloatingUi, setShowFloatingUi] = React.useState(true)
  const [activity, setActivity] = React.useState<string[]>([
    "Layout workspace ready: PCB first, IC internals per selected footprint.",
  ])

  const appendActivity = React.useCallback((message: string) => {
    setActivity((prev) => [`${new Date().toLocaleTimeString()} — ${message}`, ...prev].slice(0, 12))
  }, [])

  const ensureIcDesignForFootprint = React.useCallback((footprintId: string, padNames: string[]) => {
    setIcDesignByFootprint((prev) => {
      if (prev[footprintId]) return prev
      const seeded = cloneIcDesign(initialIcDesign)
      seeded.pins = createIcPinsFromNames(padNames, seeded.area)
      return {
        ...prev,
        [footprintId]: seeded,
      }
    })
  }, [])

  const runSimulation = React.useCallback(
    async (source: SimulationSource, request: SimulationRequest) => {
      try {
        const excitation = inferExcitationFromRequest(request)
        const unifiedRequest = buildSimulationFromUnifiedDesign(
          pcbDesign,
          icDesignByFootprint,
          excitation,
        )

        const execution = await executeSimulation(unifiedRequest)
        const validationResult = execution.validation
        const simulationResult = execution.simulation

        setLastSimulationConfig(unifiedRequest.config)
        setWaveformProbe(null)
        setWaveformReference(null)
        setValidation(validationResult ?? null)
        setLastSimulationSource(source)

        if (validationResult && !validationResult.valid) {
          appendActivity(`${source.toUpperCase()} validation reported errors.`)
        }

        const simulationWithContext = simulationResult
          ? {
              ...simulationResult,
              notes: [
                `Unified full-design simulation: PCB interconnect + ${Object.keys(icDesignByFootprint).length} IC layout(s).`,
                ...simulationResult.notes,
              ],
            }
          : null

        setSimulation(simulationWithContext)
        const stepCount =
          typeof simulationWithContext?.stepCount === "number" && Number.isFinite(simulationWithContext.stepCount)
            ? simulationWithContext.stepCount
            : null
        const backendLabel = execution.backend === "tauri" ? "Tauri backend" : "browser fallback"

        appendActivity(
          simulationWithContext?.status === "ok"
            ? `${source.toUpperCase()} triggered full-system simulation (${stepCount ?? "n/a"} steps, ${backendLabel}).`
            : `${source.toUpperCase()} full-system simulation failed (${backendLabel}).`,
        )
      } catch (error) {
        appendActivity(`Simulation error: ${String(error)}`)
      }
    },
    [appendActivity, icDesignByFootprint, pcbDesign],
  )

  const activeIcDesign = React.useMemo(() => {
    if (!activeFootprintId) return cloneIcDesign(initialIcDesign)
    return icDesignByFootprint[activeFootprintId] ?? cloneIcDesign(initialIcDesign)
  }, [activeFootprintId, icDesignByFootprint])

  const footprintPinLayoutsById = React.useMemo(() => {
    const entries = Object.entries(icDesignByFootprint).map(([footprintId, design]) => [
      footprintId,
      toFootprintPinLayouts(design),
    ] as const)
    return Object.fromEntries(entries) as Record<string, FootprintPinLayout[]>
  }, [icDesignByFootprint])

  const footprintBodySizeById = React.useMemo(() => {
    const entries = Object.entries(icDesignByFootprint).map(([footprintId, design]) => [
      footprintId,
      toFootprintBodySize(design),
    ] as const)
    return Object.fromEntries(entries) as Record<string, FootprintBodySize>
  }, [icDesignByFootprint])

  const simulationRows = React.useMemo<SimulationSummaryRow[]>(() => {
    if (!simulation) return []
    return simulation.traces.slice(0, 10).map((trace, index) => {
      const finiteSamples = (trace.samples ?? []).filter((sample) => Number.isFinite(sample))
      const downsampled = downsampleSamples(finiteSamples)
      const min = finiteSamples.length ? Math.min(...finiteSamples) : null
      const max = finiteSamples.length ? Math.max(...finiteSamples) : null
      const final = finiteSamples.length ? finiteSamples[finiteSamples.length - 1] : null
      const swing = min !== null && max !== null ? max - min : null
      const sparkline = buildSparklineGeometry(downsampled.samples, SPARKLINE_WIDTH, SPARKLINE_HEIGHT)
      const node = typeof trace.node === "string" && trace.node.trim() ? trace.node : `NODE_${index + 1}`
      return {
        node,
        min,
        max,
        final,
        swing,
        sparklinePoints: sparkline.points,
        zeroLineY: sparkline.zeroLineY,
        plotSamples: downsampled.samples,
        plotSampleIndices: downsampled.indices,
      }
    })
  }, [simulation])

  const probeDetails = React.useMemo(() => {
    if (!waveformProbe) return null
    const timeS = lastSimulationConfig
      ? waveformProbe.sampleIndex * lastSimulationConfig.timeStepS
      : null
    return {
      ...waveformProbe,
      timeS,
    }
  }, [lastSimulationConfig, waveformProbe])

  const referenceDetails = React.useMemo(() => {
    if (!waveformReference) return null
    const timeS = lastSimulationConfig
      ? waveformReference.sampleIndex * lastSimulationConfig.timeStepS
      : null
    return {
      ...waveformReference,
      timeS,
    }
  }, [lastSimulationConfig, waveformReference])

  const waveformDelta = React.useMemo(() => {
    if (!probeDetails || !referenceDetails) return null
    if (probeDetails.node !== referenceDetails.node) return null

    return {
      node: probeDetails.node,
      deltaT: probeDetails.timeS !== null && referenceDetails.timeS !== null
        ? probeDetails.timeS - referenceDetails.timeS
        : null,
      deltaV: probeDetails.value - referenceDetails.value,
    }
  }, [probeDetails, referenceDetails])

  const simulationNotes = React.useMemo(() => {
    return (simulation?.notes ?? [])
      .map((note) => (typeof note === "string" && note.trim() ? note : "No additional detail provided."))
      .slice(0, 24)
  }, [simulation?.notes])

  const validationText = React.useMemo(() => {
    if (!validation) return "Validation pending"
    try {
      return JSON.stringify(validation, null, 2)
    } catch {
      return "Validation unavailable (serialization error)."
    }
  }, [validation])

  React.useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const tag = (event.target as HTMLElement | null)?.tagName
      if (tag === "INPUT" || tag === "SELECT" || tag === "TEXTAREA") return
      if (event.key.toLowerCase() !== "h") return
      event.preventDefault()
      setShowFloatingUi((prev) => !prev)
    }

    window.addEventListener("keydown", onKeyDown)
    return () => window.removeEventListener("keydown", onKeyDown)
  }, [])

  return (
    <div className="h-screen bg-[#060b14] text-slate-100 p-2 md:p-3">
      <section className="relative h-full border border-slate-700/70 bg-slate-900/60 overflow-hidden">
        <div className="absolute bottom-3 left-3 z-40 flex items-center gap-2">
          <button
            data-testid="toggle-floating-ui"
            className="rounded-sm border border-slate-500 bg-[#0f1722] px-3 py-1 text-[11px]"
            onClick={() => setShowFloatingUi((prev) => !prev)}
            title="Toggle all floating overlays (H)"
          >
            {showFloatingUi ? "Hide UI" : "Show UI"}
          </button>
          {!showFloatingUi ? <span className="text-[10px] text-slate-400">Press H to show</span> : null}
        </div>

        {showFloatingUi ? (
          <div className="absolute left-1/2 top-3 z-30 -translate-x-1/2 rounded-sm border border-slate-600 bg-[#0f1722] px-3 py-2 text-[11px]">
            <div className="flex items-center gap-2">
              <span className="rounded-sm border border-slate-700 bg-slate-800 px-2 py-1">{activeEditor === "pcb" ? "PCB editor" : `IC editor · ${activeFootprintId ?? "component"}`}</span>
              <span className="rounded-sm border border-slate-700 bg-slate-800 px-2 py-1">Units: metric</span>
              <span className="rounded-sm border border-slate-700 bg-slate-800 px-2 py-1">Simulation: transient</span>
            </div>
          </div>
        ) : null}

        {activeEditor === "pcb" ? (
          <PcbEditor
            showFloatingUi={showFloatingUi}
            design={pcbDesign}
            onDesignChange={(updater) => {
              setPcbDesign((prev) => updater(prev))
            }}
            footprintPinLayoutsById={footprintPinLayoutsById}
            footprintBodySizeById={footprintBodySizeById}
            onOpenIcEditor={(footprint) => {
              ensureIcDesignForFootprint(footprint.id, footprint.pads)
              setActiveFootprintId(footprint.id)
              setActiveEditor("ic")
              appendActivity(`Opened IC internals for ${footprint.id}.`)
            }}
            onSimulate={runSimulation}
          />
        ) : (
          <IcLayoutEditor
            showFloatingUi={showFloatingUi}
            componentId={activeFootprintId}
            design={activeIcDesign}
            onDesignChange={(updater) => {
              if (!activeFootprintId) return
              setIcDesignByFootprint((prev) => {
                const current = prev[activeFootprintId] ?? cloneIcDesign(initialIcDesign)
                return {
                  ...prev,
                  [activeFootprintId]: updater(current),
                }
              })
            }}
            onClose={() => {
              setActiveEditor("pcb")
              appendActivity("Returned to PCB editor.")
            }}
            onSimulate={runSimulation}
          />
        )}

        {showFloatingUi ? (
          <div className="absolute right-3 bottom-3 z-20 w-[380px] max-h-[45vh] overflow-auto rounded-sm border border-slate-600 bg-[#0f1722] p-3 text-xs space-y-3">
            <div className="rounded border border-slate-700 bg-slate-900/70 px-2 py-1 text-[11px] text-slate-300">
              Last simulation trigger: {lastSimulationSource ? lastSimulationSource.toUpperCase() : "—"}
              <br />
              IC layouts persisted: {Object.keys(icDesignByFootprint).length}
            </div>

            <div>
              <h2 className="text-[11px] uppercase tracking-wider text-slate-400">Simulation values</h2>
              <div className="mt-2 overflow-auto rounded border border-slate-700 bg-slate-900/70">
                <table className="w-full text-[10px] text-slate-300">
                  <thead className="text-slate-400">
                    <tr>
                      <th className="px-2 py-1 text-left">Node</th>
                      <th className="px-2 py-1 text-right">Min</th>
                      <th className="px-2 py-1 text-right">Max</th>
                      <th className="px-2 py-1 text-right">Final</th>
                      <th className="px-2 py-1 text-right">Δ</th>
                      <th className="px-2 py-1 text-left">Waveform</th>
                    </tr>
                  </thead>
                  <tbody>
                    {simulationRows.length ? (
                      simulationRows.map((row) => (
                        <tr key={row.node} className="border-t border-slate-800">
                          <td className="px-2 py-1">{row.node}</td>
                          <td className="px-2 py-1 text-right">{formatSimulationValue(row.min)}</td>
                          <td className="px-2 py-1 text-right">{formatSimulationValue(row.max)}</td>
                          <td className="px-2 py-1 text-right">{formatSimulationValue(row.final)}</td>
                          <td className="px-2 py-1 text-right text-cyan-300">{formatSimulationValue(row.swing)}</td>
                          <td className="px-2 py-1">
                            {row.sparklinePoints ? (
                              <svg
                                viewBox={`0 0 ${SPARKLINE_WIDTH} ${SPARKLINE_HEIGHT}`}
                                className="h-6 w-28 overflow-visible"
                                role="img"
                                aria-label={`${row.node} transient waveform`}
                                onPointerMove={(event) => {
                                  if (row.plotSamples.length === 0) return
                                  const rect = event.currentTarget.getBoundingClientRect()
                                  const localX = clampNumber(
                                    ((event.clientX - rect.left) / Math.max(1, rect.width)) * SPARKLINE_WIDTH,
                                    0,
                                    SPARKLINE_WIDTH,
                                  )
                                  const localIndex = row.plotSamples.length <= 1
                                    ? 0
                                    : Math.round((localX / SPARKLINE_WIDTH) * (row.plotSamples.length - 1))

                                  const sampleIndex = row.plotSampleIndices[localIndex] ?? localIndex
                                  const value = row.plotSamples[localIndex] ?? Number.NaN
                                  if (!Number.isFinite(value)) return

                                  setWaveformProbe({
                                    node: row.node,
                                    localIndex,
                                    sampleIndex,
                                    value,
                                  })
                                }}
                                onClick={(event) => {
                                  if (row.plotSamples.length === 0) return
                                  const rect = event.currentTarget.getBoundingClientRect()
                                  const localX = clampNumber(
                                    ((event.clientX - rect.left) / Math.max(1, rect.width)) * SPARKLINE_WIDTH,
                                    0,
                                    SPARKLINE_WIDTH,
                                  )
                                  const localIndex = row.plotSamples.length <= 1
                                    ? 0
                                    : Math.round((localX / SPARKLINE_WIDTH) * (row.plotSamples.length - 1))
                                  const sampleIndex = row.plotSampleIndices[localIndex] ?? localIndex
                                  const value = row.plotSamples[localIndex] ?? Number.NaN
                                  if (!Number.isFinite(value)) return
                                  const nextProbe = {
                                    node: row.node,
                                    localIndex,
                                    sampleIndex,
                                    value,
                                  }
                                  setWaveformProbe(nextProbe)
                                  setWaveformReference(nextProbe)
                                }}
                              >
                                {row.zeroLineY !== null ? (
                                  <line
                                    x1={0}
                                    y1={row.zeroLineY}
                                    x2={SPARKLINE_WIDTH}
                                    y2={row.zeroLineY}
                                    stroke="rgba(148,163,184,0.28)"
                                    strokeWidth={0.8}
                                    strokeDasharray="2 2"
                                  />
                                ) : null}
                                <polyline
                                  points={row.sparklinePoints}
                                  fill="none"
                                  stroke="#22d3ee"
                                  strokeWidth={1.4}
                                  strokeLinecap="round"
                                  strokeLinejoin="round"
                                />
                                {waveformReference && waveformReference.node === row.node && row.min !== null && row.max !== null ? (
                                  <circle
                                    cx={row.plotSamples.length <= 1 ? SPARKLINE_WIDTH / 2 : (waveformReference.localIndex / (row.plotSamples.length - 1)) * SPARKLINE_WIDTH}
                                    cy={sparklineYForValue(waveformReference.value, row.min, row.max)}
                                    r={2.3}
                                    fill="#f97316"
                                    stroke="#1e293b"
                                    strokeWidth={0.8}
                                  />
                                ) : null}
                                {waveformProbe && waveformProbe.node === row.node && row.min !== null && row.max !== null ? (
                                  <circle
                                    cx={row.plotSamples.length <= 1 ? SPARKLINE_WIDTH / 2 : (waveformProbe.localIndex / (row.plotSamples.length - 1)) * SPARKLINE_WIDTH}
                                    cy={sparklineYForValue(waveformProbe.value, row.min, row.max)}
                                    r={2.1}
                                    fill="#f8fafc"
                                    stroke="#0f172a"
                                    strokeWidth={0.8}
                                  />
                                ) : null}
                              </svg>
                            ) : (
                              <span className="text-slate-500">—</span>
                            )}
                          </td>
                        </tr>
                      ))
                    ) : (
                      <tr>
                        <td colSpan={6} className="px-2 py-2 text-center text-slate-500">
                          No simulation results yet.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>

            <div className="rounded border border-slate-700 bg-slate-900/70 px-2 py-1 text-[10px] text-slate-300">
              <div className="text-slate-400">Waveform probe (hover sparkline, click to set reference)</div>
              <div className="mt-1">
                Cursor: {probeDetails ? `${probeDetails.node} @ ${formatTimeCompact(probeDetails.timeS)} = ${formatSimulationValue(probeDetails.value)}` : "—"}
              </div>
              <div>
                Ref: {referenceDetails ? `${referenceDetails.node} @ ${formatTimeCompact(referenceDetails.timeS)} = ${formatSimulationValue(referenceDetails.value)}` : "—"}
              </div>
              <div>
                Δ: {waveformDelta ? `${formatTimeCompact(waveformDelta.deltaT)} / ${formatSimulationValue(waveformDelta.deltaV)}` : "—"}
              </div>
            </div>

            <div>
              <h2 className="text-[11px] uppercase tracking-wider text-slate-400">Simulation notes</h2>
              <ul className="mt-2 max-h-28 space-y-1 overflow-auto text-[11px] text-slate-300">
                {simulationNotes.length ? (
                  simulationNotes.map((note, index) => (
                    <li key={`${index}-${note}`} className="rounded border border-slate-700 bg-slate-800/60 px-2 py-1">
                      {note}
                    </li>
                  ))
                ) : (
                  <li className="rounded border border-slate-700 bg-slate-800/60 px-2 py-1 text-slate-500">
                    No simulation notes yet.
                  </li>
                )}
              </ul>
            </div>

            <div>
              <h2 className="text-[11px] uppercase tracking-wider text-slate-400">Validation</h2>
              <pre className="mt-2 max-h-28 overflow-auto rounded border border-slate-700 bg-slate-900/70 p-2 text-[10px] text-slate-300">
                {validationText}
              </pre>
            </div>

            <div>
              <h2 className="text-[11px] uppercase tracking-wider text-slate-400">Activity</h2>
              <ul className="mt-2 space-y-1 text-[11px] text-slate-300">
                {activity.map((entry, index) => (
                  <li key={`${entry}-${index}`} className="rounded border border-slate-700 bg-slate-800/60 px-2 py-1">
                    {entry}
                  </li>
                ))}
              </ul>
            </div>
          </div>
        ) : null}
      </section>
    </div>
  )
}
