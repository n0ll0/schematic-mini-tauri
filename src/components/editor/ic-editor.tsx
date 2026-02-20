import * as React from "react"
import { invoke } from "@tauri-apps/api/core"

import type { SimulationRequest, SimulationResponse, ValidationResponse } from "@/types/simulation"

import { IcLayoutEditor } from "./ic-layout-editor"
import type { EditorKind } from "./layout-model"
import { PcbEditor } from "./pcb-editor"

type SimulationSummaryRow = {
  node: string
  min: number
  max: number
  final: number
}

export function ICEditor() {
  const [activeEditor, setActiveEditor] = React.useState<EditorKind>("pcb")
  const [activeFootprintId, setActiveFootprintId] = React.useState<string | null>(null)
  const [simulation, setSimulation] = React.useState<SimulationResponse | null>(null)
  const [validation, setValidation] = React.useState<ValidationResponse | null>(null)
  const [activity, setActivity] = React.useState<string[]>([
    "Layout workspace ready: PCB first, IC internals per selected footprint.",
  ])

  const appendActivity = React.useCallback((message: string) => {
    setActivity((prev) => [`${new Date().toLocaleTimeString()} — ${message}`, ...prev].slice(0, 12))
  }, [])

  const runSimulation = React.useCallback(
    async (source: "pcb" | "ic", request: SimulationRequest) => {
      try {
        const validationResult = await invoke<ValidationResponse>("validate_circuit", { request })
        setValidation(validationResult)

        const simulationResult = await invoke<SimulationResponse>("simulate", { request })
        setSimulation(simulationResult)
        appendActivity(
          simulationResult.status === "ok"
            ? `${source.toUpperCase()} simulation finished (${simulationResult.stepCount} steps).`
            : `${source.toUpperCase()} simulation failed.`,
        )
      } catch (error) {
        appendActivity(`Simulation error: ${String(error)}`)
      }
    },
    [appendActivity],
  )

  const simulationRows = React.useMemo<SimulationSummaryRow[]>(() => {
    if (!simulation) return []
    return simulation.traces.slice(0, 10).map((trace) => {
      const min = trace.samples.length ? Math.min(...trace.samples) : 0
      const max = trace.samples.length ? Math.max(...trace.samples) : 0
      const final = trace.samples.length ? trace.samples[trace.samples.length - 1] : 0
      return { node: trace.node, min, max, final }
    })
  }, [simulation])

  return (
    <div className="h-screen bg-[#060b14] text-slate-100 p-2 md:p-3">
      <section className="relative h-full rounded-2xl border border-slate-700/70 bg-slate-900/60 overflow-hidden">
        <div className="absolute left-1/2 top-3 z-30 -translate-x-1/2 rounded-xl border border-slate-700/80 bg-slate-900/85 px-3 py-2 text-[11px] shadow-xl backdrop-blur-sm">
          <div className="flex items-center gap-2">
            <span className="rounded border border-slate-700 bg-slate-800 px-2 py-1">{activeEditor === "pcb" ? "PCB editor" : `IC editor · ${activeFootprintId ?? "component"}`}</span>
            <span className="rounded border border-slate-700 bg-slate-800 px-2 py-1">Units: metric</span>
            <span className="rounded border border-slate-700 bg-slate-800 px-2 py-1">Simulation: analog + digital</span>
          </div>
        </div>

        {activeEditor === "pcb" ? (
          <PcbEditor
            onOpenIcEditor={(footprintId) => {
              setActiveFootprintId(footprintId)
              setActiveEditor("ic")
              appendActivity(`Opened IC internals for ${footprintId}.`)
            }}
            onSimulate={runSimulation}
          />
        ) : (
          <IcLayoutEditor
            componentId={activeFootprintId}
            onClose={() => {
              setActiveEditor("pcb")
              appendActivity("Returned to PCB editor.")
            }}
            onSimulate={runSimulation}
          />
        )}

        <div className="absolute right-3 bottom-3 z-20 w-[380px] max-h-[45vh] overflow-auto rounded-xl border border-slate-700/80 bg-slate-900/85 p-3 text-xs shadow-xl backdrop-blur-sm space-y-3">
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
                  </tr>
                </thead>
                <tbody>
                  {simulationRows.length ? (
                    simulationRows.map((row) => (
                      <tr key={row.node} className="border-t border-slate-800">
                        <td className="px-2 py-1">{row.node}</td>
                        <td className="px-2 py-1 text-right">{row.min.toExponential(3)}</td>
                        <td className="px-2 py-1 text-right">{row.max.toExponential(3)}</td>
                        <td className="px-2 py-1 text-right">{row.final.toExponential(3)}</td>
                      </tr>
                    ))
                  ) : (
                    <tr>
                      <td colSpan={4} className="px-2 py-2 text-center text-slate-500">
                        No simulation results yet.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>

          <div>
            <h2 className="text-[11px] uppercase tracking-wider text-slate-400">Validation</h2>
            <pre className="mt-2 max-h-28 overflow-auto rounded border border-slate-700 bg-slate-900/70 p-2 text-[10px] text-slate-300">
              {validation ? JSON.stringify(validation, null, 2) : "Validation pending"}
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
      </section>
    </div>
  )
}
