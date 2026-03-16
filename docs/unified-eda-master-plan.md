# Unified EDA Master Plan (PCB + IC in One System)

## 1) Vision

Build a **professional, full-stack EDA platform** where PCB and IC are two scales of the same physical design truth.

- PCB and IC are not separate products; they are two domain views over one engineering model.
- What users draw is what gets checked, extracted, simulated, and manufactured.
- No hidden behavior, no implicit “magic” sources, no non-deterministic edits.

---

## 2) Non-Negotiable Product Principles

1. **No Magic Policy**
   - Every electrical effect in simulation must map to explicit geometry/devices/sources.
   - If a voltage source exists, it must exist as a placeable/editable object.

2. **Single Source of Truth**
   - Geometry, connectivity, constraints, and simulation context must derive from one project graph.

3. **Deterministic Engine**
   - Same project state + same command = same result (DRC, extraction, simulation, export).

4. **Pro UX Without Clutter**
   - Progressive disclosure: show critical context first, deeper detail on demand.

5. **Scale-Consistent Mental Model**
   - Move/rotate/resize/select/rule-check behaviors must feel identical at PCB and IC scale.

---

## 3) Unified Domain Model (The “Layout Fabric”)

Treat PCB and IC as domains with shared primitives:

- **Node**: electrical connectivity point
- **Terminal**: pin/pad/contact endpoint
- **Conductor**: trace/metal/poly segment
- **Via**: layer transition object
- **Region**: copper zone / diffusion / keepout / blockage
- **Instance**: component/cell placement with transform
- **Constraint**: width, spacing, enclosure, length, density, etc.

### 3.1 Project Graph

`Project -> Domain(PCB|IC) -> LayoutContext -> Objects + Constraints + Connectivity`

- PCB context: board stackup, footprints, routes, zones, drills
- IC context: process layers, device geometry, local interconnect, labels
- Shared APIs: create/move/rotate/resize/connect/check/extract/export

### 3.2 Explicit Connectivity

Connectivity is built from explicit rules:
- geometric overlap/contact rules
- terminal declarations
- via layer-pair declarations
- net labels / assignments

No hidden net merges.

---

## 4) Unified Editor Architecture

## 4.1 Interaction Kernel (shared)

One interaction engine for both PCB and IC:
- selection
- drag/move
- rotate
- resize (handle-based + numeric)
- snap/grid
- undo/redo
- command history

## 4.2 Domain Adapters (thin)

- PCB adapter: board layers, route modes, pad rules, keepouts
- IC adapter: process layer semantics, enclosure checks, device templates

## 4.3 View Modes (not separate editors)

- **System view**: board + component-level internals references
- **Board focus**: high-level routing and package-level operations
- **Die focus**: fine geometry + device-level constraints

Switching focus should keep selection context and properties panel continuity.

---

## 5) Rules, Verification, and Signoff

## 5.1 Unified Rule Engine

A single rule engine with domain-specific rule packs:
- PCB pack: width/spacing/drill/edge/clearance/length
- IC pack: min width/spacing/enclosure/overlap/notch/density

## 5.2 Multi-Tier Checking

1. **Interactive checks** (during edit)
2. **Batch DRC/ERC** (fast pre-signoff)
3. **Signoff checks** (full, reproducible reports)

## 5.3 Report Model

Every violation carries:
- object IDs
- coordinates/layers
- rule ID
- deterministic reproduction metadata

---

## 6) Extraction and Simulation (No-Magic Pipeline)

## 6.1 Extraction

- PCB extraction: R/C/L parasitics from routed geometry + stackup
- IC extraction: R/C from layer geometry + process mapping

## 6.2 Simulation Inputs Must Be Explicit

- Voltage/current sources are explicit components with explicit terminals.
- Ground and supply references are explicit nets/ports.
- No auto-injected invisible power elements in professional mode.

## 6.3 Simulation Backends

- SPICE-first backend (ngspice now; extensible later)
- Structured fallback only for development mode, clearly labeled

## 6.4 Results

- node metrics (min/max/final)
- waveform views
- extraction summary (`ΣR`, `ΣC`, optional `ΣL`)
- scenario/version traceability

---

## 7) Manufacturing and Data Exchange

## 7.1 PCB Outputs

- Gerber/X2, drill, fab notes, netlist, DRC report

## 7.2 IC Outputs

- GDSII/OASIS (phase-gated)
- layer map + process profile metadata
- DRC/LVS handoff package

## 7.3 Unified Export Manifest

A single export manifest records:
- source project revision
- toolchain versions
- rule deck versions
- generated artifacts + checksums

---

## 8) Delivery Roadmap (Professionalization Plan)

## Phase 0 — Foundation Hardening
- Finalize project graph schema and migration strategy
- Stabilize command stack (undo/redo consistency)
- Exit: deterministic serialization and replay

## Phase 1 — Unified Interaction Parity
- Shared rotate/resize/select behaviors across PCB/IC
- Numeric + direct manipulation parity
- Exit: all core transforms available in both domains

## Phase 2 — Connectivity Truth Layer
- Explicit graph construction engine
- Net integrity diagnostics and graph inspector
- Exit: deterministic net reconstruction from geometry

## Phase 3 — Rule Engine Convergence
- Merge PCB/IC check framework with domain packs
- Introduce rule profiles (draft/signoff)
- Exit: one report pipeline, two rule packs

## Phase 4 — No-Magic Simulation Mode
- Explicit source/port components
- Remove hidden source injection in pro mode
- Extraction-to-simulation traceability panel
- Exit: every simulated node maps to explicit model entities

## Phase 5 — Manufacturing Pipeline
- PCB manufacturing outputs to production quality
- IC stream export with validated layer maps
- Exit: reproducible artifact manifests and handoff bundles

## Phase 6 — Scale Fusion UX
- Seamless PCB↔IC focus transitions
- Cross-probing between package pins and die pins
- Constraint propagation across domains
- Exit: users perceive one tool, not two disconnected editors

---

## 9) Team/Workstream Split

1. **Core Geometry + Command Kernel**
2. **Connectivity + Rule Engine**
3. **Simulation/Extraction + Runtime**
4. **Manufacturing Export + Signoff**
5. **UX/Workflow + Visual System**

Each workstream owns API contracts and golden regression datasets.

---

## 10) Acceptance Criteria for “Full-Blown Professional”

- Explicit source/power modeling in both PCB and IC contexts
- Deterministic rule checking with reproducible reports
- End-to-end traceability from geometry -> extracted netlist -> simulation result -> export
- Scale-consistent editing semantics (rotate/resize/move/connect)
- Manufacturing artifacts accepted by downstream verification tools

---

## 11) Immediate Next 30/60/90 Day Plan

## 0–30 days
- Implement explicit power/source objects and net ports
- Lock unified object IDs + history schema
- Add connectivity inspector panel

## 31–60 days
- Complete rule-engine unification and rule profile system
- Add extraction trace maps in UI
- Harden project migration/versioning

## 61–90 days
- Manufacturing manifest pipeline
- Cross-probing and scale-fusion workflow polish
- Build signoff regression suite (golden projects)

---

## 12) Relationship to Existing Requirements

This master plan **extends** `engineering-requirements-pcb-ic-sim-mfg.md` and reframes it as one coherent architecture, preserving:
- extraction-first simulation,
- CAD-grade interactions,
- manufacturing-grade outputs,
while enforcing a strict no-magic professional mode.