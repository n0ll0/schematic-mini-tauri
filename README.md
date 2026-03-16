# Tauri + React + Typescript

This template should help get you started developing with Tauri, React and Typescript in Vite.

## Simulation backend strategy

To avoid re-implementing mature EDA internals, the app now uses an **external SPICE-first** flow:

- Prefer running `ngspice` from the Tauri backend for transient simulation.
- Keep UI/editor responsibilities in React.
- Fall back to the internal Rust MVP model only when `ngspice` is unavailable.

### Requirements

- Install `ngspice` and make sure it is available in your system `PATH`.
- If `ngspice` is not installed, simulation still works via fallback but with reduced fidelity.

### Optional explicit binary path

You can point the app to an explicit ngspice binary with `NGSPICE_PATH`.

- Set it to an executable path, for example:
	- `C:\\Users\\Kasutaja\\Downloads\\Installerid\\ngspice-45.2_64\\Spice64\\bin\\ngspice.exe`
- Or set it to a directory containing `ngspice` / `ngspice.exe`.

## Recommended IDE Setup

- [VS Code](https://code.visualstudio.com/) + [Tauri](https://marketplace.visualstudio.com/items?itemName=tauri-apps.tauri-vscode) + [rust-analyzer](https://marketplace.visualstudio.com/items?itemName=rust-lang.rust-analyzer)

## Testing

- `bun test` (or `bun run test`) runs Bun unit tests discovered under `src/`.
- `bun run test:e2e` runs Playwright end-to-end specs under `tests/`.
