# Manual Test Suite: PCB + IC Editor (Backend Netlist Integration)

This checklist verifies that geometry, interaction, parsing, and simulation flows work as a single layout system.

## 0) Pre-Flight

- Start the app in dev mode.
- Open the workspace in a browser window.
- Keep DevTools Console visible to catch runtime errors.

Expected baseline:
- App loads without blank screens.
- Default view is **PCB editor**.
- No uncaught exceptions in console.
- Floating UI toggle (`Hide UI` / `Show UI`) is visible.

---

## 1) PCB Interaction & Movement Fidelity

### 1.1 Tool mode switching

1. Click each tool: `select`, `footprint`, `route`, `via`, `label`.
2. Confirm active styling switches immediately.

Expected:
- Only one tool appears active at a time.
- No delayed or incorrect selection.

### 1.2 Footprint placement + selection + drag

1. Choose `footprint` and click board twice.
2. Switch to `select`.
3. Click newly placed footprint.
4. Drag footprint to a new position.
5. Click the footprint once more (without drag).

Expected:
- New footprints are created (`U*` IDs).
- Drag changes position smoothly.
- A drag gesture does not accidentally trigger open/selection glitches.
- Single click selects footprint and inspector updates.

### 1.3 Via and label drag

1. Use `via`, place two vias.
2. Use `label`, add a label.
3. Switch to `select`, drag one via and one label.

Expected:
- Vias/labels move and remain snapped/clamped to board area.
- No object jumps outside board bounds.

### 1.4 Routing behavior

1. Choose `route`.
2. Click 3+ points.
3. Press `Backspace` (undo last waypoint).
4. Press `Enter` (finish route).
5. Start a new route; press `Esc` to cancel.
6. Start route by clicking on a footprint pin region, add an intermediate point, then click on another footprint pin region and finish.
7. Start route from a footprint pin, then click a via to anchor route through that via.

Expected:
- Pending route count/length updates correctly.
- Undo removes one pending point per action.
- Finish creates a route polyline.
- Cancel clears pending route.
- Route can be started/continued/ended directly on component pin regions.
- Route points snap to nearby pin/via anchors when expected.

### 1.5 View controls

1. Use Zoom -, Zoom +, slider, `Fit`, and `Center view`.
2. Resize browser window.

Expected:
- Board remains navigable and centered by controls.
- Canvas resizes without layout corruption.

### 1.6 Floating UI toggle + panel scrolling

1. Click `Hide UI`.
2. Verify canvas can still be edited and right-click menu still works.
3. Press `H` to bring overlays back.
4. With overlays visible, scroll the left editor panel from top to bottom.

Expected:
- Floating overlays can be hidden/restored without breaking editing.
- Left editor panel is scrollable and no controls become unreachable.

---

## 2) PCB Right-Click Menu + Hidden Netlist Backend

### 2.1 Context menu opens

1. Right-click anywhere on the board.

Expected:
- A context menu appears near cursor with quick actions.
- Menu includes tool toggles and operations like placing footprint/via/label.

### 2.2 Backend netlist remains hidden from canvas UI

1. Scan PCB canvas overlays.

Expected:
- No visible multiline netlist editor panel is present in normal PCB workflow.
- Netlist behavior is treated as backend extraction/simulation internals.

### 2.3 Context actions

1. Right-click and run `Place footprint here`.
2. Right-click and run `Place via here`.
3. Right-click and run `Add label here`.
4. Right-click and run `Route to point`, then finish route from button or hotkey.
5. Right-click and test view controls (`Zoom -`, `Zoom +`, `Fit`, `Center`).

Expected:
- Objects are created at clicked coordinates.
- Route operations execute from context actions.
- View controls from context menu update viewport as expected.

### 2.4 Simulate from context menu

1. Right-click board and click `Run transient`.

Expected:
- Simulation panel updates numeric node values.
- “Last simulation trigger” shows `PCB`.
- Activity log records PCB simulation completion/failure reason.

---

## 3) PCB ↔ IC Integration & Persistence

### 3.1 Open IC internals from PCB

1. In PCB view, double-click footprint `U1`.
2. Confirm IC editor opens for that footprint.

Expected:
- Header indicates IC context for selected component.
- Return button brings you back to PCB view.

### 3.2 Per-footprint IC persistence

1. Open IC for footprint `U1`.
2. Add/move at least one rect and via.
3. Return to PCB.
4. Open IC for a different footprint (e.g., place `U2` and open it).
5. Make visibly different geometry in `U2`.
6. Reopen `U1`.

Expected:
- `U1` layout appears exactly as previously edited.
- `U2` layout remains independent.
- No cross-contamination between footprints.

### 3.3 IC geometry movement/editing

1. In IC editor, drag a rectangle directly (works from any active tool).
2. Change layer and dimensions in inspector.
3. Place a via and label, then drag them directly.
4. Press `Delete` on selected rectangle.

Expected:
- Geometry updates instantly on canvas.
- Inspector edits are reflected immediately.
- Delete removes selected shape only.

### 3.4 IC simulation path

1. Click `Run transient (Full design)` from IC view.
2. Right-click die and verify context actions for rect/via/label are available.

Expected:
- Simulation panel updates values.
- Last source updates to `IC`.
- Activity logs IC simulation event.

### 3.5 IC cross-section comprehension

1. Open IC editor and locate `Cross-section guide (schematic)`.
2. Change active layer and verify active indicator moves.
3. Confirm guidance text explains rect/via semantics.

Expected:
- Layer stack order is visible and understandable.
- Active draw layer is clearly indicated.
- Process interpretation is clearer for non-layout specialists.

---

## 4) Regression & Stability

### 4.1 Switching stress test

1. Rapidly switch between PCB and IC editors 10+ times.
2. Alternate between simulations from PCB and IC.

Expected:
- No crashes, no stale UI overlays, no frozen controls.

### 4.2 Data consistency sanity

1. After several edits, verify:
   - PCB object positions remain where dropped.
   - IC layouts still match each footprint.
   - Simulation/validation continues to return results without exposing a large standalone netlist panel.

Expected:
- All three domains (PCB, backend netlist, IC) remain coherent.

### 4.3 Simulation panel robustness

1. Run simulation several times from PCB and IC.
2. Confirm `Simulation values`, `Simulation notes`, and `Validation` sections render each run.
3. Watch console for undefined-related runtime errors.

Expected:
- No `undefined` rendering crashes in floating simulation panel.
- Missing/invalid values are shown safely (e.g., as placeholders) rather than crashing.

---

## 5) Pass Criteria

A run is considered successful when:
- All expected outcomes above are met.
- No uncaught runtime errors appear in console.
- Simulation works from PCB and IC flows.
- IC layout persistence per footprint is verified.

---

## 6) Visual EDA Fidelity Checks

1. Confirm PCB and IC canvases feel technical/CAD-like (grid emphasis, crosshair guidance, compact overlays).
2. Confirm right-click context menus are available in both PCB and IC canvases.
3. Confirm UI wording is simulation-source specific (e.g., transient wording) and avoids redundant modality labels.
4. Confirm there is no dominant visible netlist text editor panel in the PCB workspace.

Expected:
- UI presents as an engineering tool, not a generic glassy dashboard.
- Context actions are discoverable and workflow-centric.
- Terminology stays precise and non-redundant.
