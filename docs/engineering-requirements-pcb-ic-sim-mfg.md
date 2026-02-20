# Engineering Requirements: PCB → IC Layout → Simulation → Manufacturing

## 1) Product Scope

Build an integrated layout workflow where:
- PCB layout is the top-level context (board, footprints, copper routing).
- IC internals are edited per selected component/package.
- Simulation is extraction-driven (parasitic-aware), not shape-only.
- Outputs are manufacturable artifacts (PCB fab + IC masks/streams).

## 2) PCB Layout Requirements

### Functional
- Footprint placement with rotation and snap-to-grid.
- Multi-layer copper routing (at minimum `F.Cu`, `B.Cu`) with width classes.
- Routing through explicit waypoints and route junctions.
- Route editing: add/remove waypoint, ripup segment, reroute segment.
- Pads/vias as first-class objects with drill size and annular ring.
- Net connectivity graph updates from route/pad topology.
- Board outline and keepout regions.

### Rule Checks (DRC-lite → full DRC)
- Min track width by net class.
- Min copper-to-copper spacing by layer.
- Via drill + annular ring constraints.
- Clearance to board edge / keepout.

### UX
- Tool modes: select, route, via, zone, measure.
- Visuals must look like CAD: copper layers, junction dots, route status, dimensions.
- Numeric inspectors for selected route/pad/footprint properties.

## 3) IC Layout Requirements (Per Selected PCB Component)

### Functional
- Layer-aware geometry editing (minimum: `OD`, `POLY`, `CONT`, `M1`, `V1`, `M2`).
- Primitive tools: rectangle, via/contact stamp, move, resize, duplicate.
- Parametric cell/device support (later phase): NMOS/PMOS with `W/L/fingers`.
- Local interconnect and pin labeling for extracted nets.

### Rule Checks
- Min width by layer.
- Min spacing by layer.
- Via/contact enclosure and overlap checks (next phase).
- Optional density warnings and notch checks (future).

### Data Model
- IC geometry must be persisted per component context:
  - Keyed by PCB component/package id.
  - Reloading component internals restores exact layout state.

## 4) Extraction & Simulation Requirements

### PCB Extraction
- Convert routed topology to net parasitics:
  - \(R_{trace}\) from width/length/sheet model.
  - \(C_{trace}\) from area/perimeter dielectric model.
  - Optional \(L\) estimate for high-speed mode.

### IC Extraction
- Convert layer geometry to coarse RC network:
  - Resistive layers -> distributed / lumped \(R\).
  - Capacitive coupling to substrate/ground and between layers -> \(C\).

### Simulation
- Feed extracted netlist into external SPICE backend (ngspice-first).
- Preserve fallback strategy for development environments.
- Expose numeric results in UI:
  - per-node min/max/final values,
  - transient plots,
  - extraction summary (\(\Sigma R\), \(\Sigma C\)).

## 5) Manufacturing Requirements

### PCB Outputs
- Gerber/RS-274X (or X2), drill files, stackup metadata.
- Netlist export for fab/assembly checks.
- DRC report export (machine + human readable).

### IC Outputs
- Stream output target (phase-gated): GDSII/OASIS.
- Layer map configuration per process.
- DRC/LVS handoff report package.

## 6) Verification & Acceptance Criteria

### PCB Acceptance
- User can route one net through at least 2 waypoints and join at junction points.
- DRC catches at least width/spacing violations deterministically.
- Inspector edits route width/layer and canvas updates immediately.

### IC Acceptance
- User can draw/move/resize geometry on multiple layers.
- Via/contact stamp supports repeat + pitch.
- DRC-lite reports width/spacing issues and highlights shapes.

### Simulation Acceptance
- Extraction-generated netlist runs via simulation command.
- Results panel shows numeric node metrics and transient trend.

### Manufacturing Acceptance
- Export pipeline creates files suitable for downstream tools.
- Rule reports are reproducible from saved project state.

## 7) Phased Delivery Plan

1. **PCB realism baseline** (footprints, routing through points, junctions, route editing).
2. **IC internals baseline** (layer geometry tools + DRC-lite + persistence per component).
3. **Extraction quality pass** (better RC models and net mapping).
4. **Manufacturing export pass** (PCB first, IC stream output after layer-map stabilization).

## 8) Non-Functional Requirements

- Deterministic geometry operations (snap + reproducible output).
- Responsive interaction target: under 16 ms/frame for common operations.
- Stable persistence format with forward-compatible schema migrations.
- Explicit unit management (mil, mm, µm) with conversion safety.

## 9) KiCad Benchmark Alignment Matrix

Use this matrix as the acceptance benchmark for "looks/feels like a PCB layout tool".

| Capability | Target Behavior | Current Status |
|---|---|---|
| Interactive router: Collision highlight | Route conflicts highlighted in real-time while routing | In progress |
| Interactive router: Shove | New route attempts to push/avoid existing routes | In progress (basic fallback) |
| Interactive router: Walkaround | Router finds path around obstacles toward cursor | In progress |
| Route-through points | User can route via user-defined waypoints before endpoint | Implemented |
| Route junction visibility | Junction dots shown where 3+ segments meet | Implemented |
| Footprint-centric visuals | PCB objects use footprint/pad/routing visual language | In progress |
| Cross-probe PCB↔Schematic | Jump/sync object selection across domains | Planned |
| Rule checks (DRC) | Scriptable + standard width/clearance checks | In progress |
| Length tuning | Dedicated high-speed length matching tool | Planned |
| 3D PCB viewer | Synchronized 3D inspection from PCB editor | Planned |
| Import/migration | Import from major CAD tools (phase-gated) | Planned |
| Manufacturing outputs | Gerber/drill/netlist/DRC reports | Planned |

### KiCad-Style Router Mode Requirements

- **Collision mode**: clearly indicate violations while drawing.
- **Shove mode**: re-route around blocking copper; if impossible, show deterministic error state.
- **Walkaround mode**: route previews to cursor around obstacles with minimal user clicks.

### UX Quality Bar

- Every route operation must expose geometry values (layer, width, length).
- Simulation output must include numeric metrics, not waveform-only visualization.
- Nomenclature must remain layout-native (pad/track/via/footprint), not schematic-native.
