# BloodChef Web

A pure [Blood](https://github.com/anomalyco/blood) browser port of [`bloodchef-cli`](https://github.com/slfg/bloodChef) `v0.9.1`, built with Blood's `pkg/ui` and `pkg/ui/web` compiled to a zero-import `wasm32-unknown-unknown` module (`surface.wasm`). It mirrors CyberChef's 4-pane workflow (Operations, Recipe, Input, Output) with BloodChef's own dark crimson aesthetic.

> **Pre-alpha & unaudited cryptography disclaimer:** BloodChef Web is pre-alpha software and relies on Blood's unaudited `std.crypto` library. In addition, the zero-import WebAssembly build uses deterministic in-module `WebRandom` (NOT Web Crypto CSPRNG) and a zero-valued deterministic `WebClock` (non-blocking `sleep`). **Do not use BloodChef Web for real secrets or security-sensitive tasks.** Run cryptographic operations requiring real entropy or wall-clock UTC time with [`bloodchef-cli`](https://github.com/slfg/bloodChef) instead.

## Architecture

- **100% Blood engine, UI, and state (`surface.wasm`):** All 395 cataloged operations across 16 CyberChef-mirrored categories (excluding Multimedia), recipe parsing, formatting, layout, theming, and widget state live inside Blood compiled to a zero-import Wasm module. Zero JS UI frameworks; zero recipe, crypto, or layout logic in JavaScript.
- **Verbatim Blood web host (`web/js/`):**
  - `abi.js`, `editor.js`, `host.js`, `render.js`, and `trap.js` are kept **100% verbatim** from `anomalyco/blood@v0.0.25/pkg/ui/web/js/`, and `ui.wgsl` is copied verbatim from `anomalyco/blood@v0.0.25/pkg/ui/linux/shaders.wgsl.inc` for WebGPU rendering (with automatic Canvas 2D fallback).
  - `window.js` has a single 1-line addition exposing `handle, rawExports: e,` on the object returned by `openWindow(...)` so optional `chef_*` I/O helpers share the single instantiated `surface.wasm`.
- **Thin browser I/O shim (`web/chef_io.js`):** Imports named helpers from `./js/host.js`, `./js/window.js`, `./js/render.js`, and `./js/abi.js` while `#surface` is absent (avoiding `host.js`'s top-level auto-start), then mounts `#surface` inside `#chef-root` and provides only browser capabilities unavailable to zero-import Wasm:
  - Transparent multiline Input `<textarea>` overlaid at Blood's computed `Input data` rect (native selection, paste, IME, undo/redo, live Auto Bake sync).
  - Transparent read-only multiline Output `<textarea readonly>` overlaid at Blood's computed `Output data` rect (scrolling, highlighting, Cmd+C).
  - Clipboard copy, raw file download (`bloodchef-output.txt` or `.bin` for non-UTF-8 bytes), and `<input type="file">` upload driven by `chef_take_io_action`.

### Optional `chef_*` Wasm exports

`web/chef_io.js` uses `blood_alloc` / `blood_free` (refreshing `memory.buffer` views after allocation) to talk to:

- `chef_set_input(handle: u64, ptr: u32, len: u32) -> u32`
- `chef_get_input(handle: u64, ptr: u32, cap: u32) -> u32` (returns total bytes needed; copies only when `cap >= total`)
- `chef_get_output(handle: u64, ptr: u32, cap: u32) -> u32` (returns total bytes needed; copies only when `cap >= total`)
- `chef_input_rev(handle: u64) -> u64`
- `chef_output_rev(handle: u64) -> u64`
- `chef_is_dark(handle: u64) -> u32` (`1` dark, `0` light)
- `chef_take_io_action(handle: u64) -> u32` (`0` none, `1` copy output, `2` download output, `3` open file picker)

## Build, test, and serve

Requires Blood `0.0.25` and a `wasm-ld` linker.

```sh
# Typecheck and run tests
blood check && blood test

# Build zero-import surface.wasm (on macOS with Homebrew lld)
BLOOD_WASM_LD=/opt/homebrew/opt/lld/bin/wasm-ld \
  blood build bloodchef_web --target wasm32-unknown-unknown --emit cdylib --release -o web/surface.wasm

# Serve locally (ES modules + fetch('surface.wasm') require HTTP)
python3 -m http.server -d web 8080
```

Then open `http://localhost:8080`.

## GitHub Pages

[`.github/workflows/pages.yml`](.github/workflows/pages.yml) installs Blood `0.0.25` (SHA-256 verified) and `lld`, runs `blood check --all-errors`, builds zero-import `web/surface.wasm`, and deploys `web/` to GitHub Pages (`https://slfg.github.io/bloodChef-web/`) on every push to `main` (requires **Settings → Pages → Source: GitHub Actions** enabled once).

## Links

- [`bloodchef-cli`](https://github.com/slfg/bloodChef)
- [Blood](https://github.com/anomalyco/blood)
