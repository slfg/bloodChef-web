# BloodChef Web

Pure [Blood](https://github.com/anomalyco/blood) browser port of [`bloodchef-cli`](https://github.com/slfg/bloodChef) (`v0.9.1`), compiled to zero-import WebAssembly via `pkg/ui` and `pkg/ui/web`. Live at **[slfg.github.io/bloodChef-web](https://slfg.github.io/bloodChef-web/)**.

> **Pre-alpha:** Blood's `std.crypto` is unaudited, and this zero-import build uses deterministic `WebRandom` and zero-valued `WebClock`. Do not use it for real secrets.

## Benchmarks vs CyberChef `11.7.0`

Live GitHub Pages (`200eeff`) vs `gchq.github.io/CyberChef` (`v11.7.0`) in Chromium · median of 5 · `13/13` won (outputs verified via SHA-256 / digest).

![BloodChef Web vs CyberChef 11.7.0 Latency](docs/benchmarks/bloodchef-web-vs-cyberchef.png)

![BloodChef Web Speedup vs CyberChef 11.7.0](docs/benchmarks/bloodchef-web-speedup.png)

- **Load & footprint:** `2.31` vs `4.15 MiB` gzipped (**`1.79×`** smaller) · `6.50` vs `14.12 MiB` decoded (**`2.17×`**) · `789` vs `1,261 ms` load (**`1.60×`**) · `16.5` (`3.1` JS + `13.4` Wasm) vs `59.0 MiB` idle memory (**`3.58×`**) · `62.8 ms` cold init (`10.3 ms` warm) · `0` third-party requests.
- **\*Note:** `XOR Brute Force (8 KiB)` compares BloodChef `-B --top 0` (`37 KB` key previews) vs CyberChef full decodings (`3.27 MB`); `-B --top 1 --raw` takes `7.4 ms`.

## Architecture

- **`surface.wasm` (Blood):** All 395 ops across 16 CyberChef-mirrored categories, recipe engine, layout, theming, and UI state.
- **`web/js/` (upstream Blood `v0.0.25`):** Verbatim `pkg/ui/web/js/*` + `ui.wgsl` WebGPU shader (Canvas 2D fallback), with a 1-line `window.js` export (`handle, rawExports`).
- **`web/chef_io.js` (283 lines):** Thin browser shim for multiline `<textarea>` overlays, clipboard copy, and file upload/download (unavailable inside zero-import Wasm).

## Build & Serve

Requires Blood `0.0.25` and `wasm-ld`:

```sh
BLOOD_TOOLCHAIN=0.0.25 blood check && BLOOD_TOOLCHAIN=0.0.25 blood test
BLOOD_TOOLCHAIN=0.0.25 BLOOD_WASM_LD=/opt/homebrew/opt/lld/bin/wasm-ld \
  blood build bloodchef_web --target wasm32-unknown-unknown --emit cdylib --release -o web/surface.wasm
python3 -m http.server -d web 8080
```

Pushes to `main` deploy automatically to GitHub Pages via [`.github/workflows/pages.yml`](.github/workflows/pages.yml).
