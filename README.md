# BloodChef Web

A pure [Blood](https://github.com/anomalyco/blood) browser port of [`bloodchef-cli`](https://github.com/slfg/bloodChef) `v0.9.1`, built with Blood's `pkg/ui` and `pkg/ui/web` compiled to a zero-import `wasm32-unknown-unknown` module (`surface.wasm`). It mirrors CyberChef's 4-pane workflow (Operations, Recipe, Input, Output) with BloodChef's own dark crimson aesthetic. Live at **[slfg.github.io/bloodChef-web](https://slfg.github.io/bloodChef-web/)**.

> **Pre-alpha & unaudited cryptography disclaimer:** BloodChef Web is pre-alpha software and relies on Blood's unaudited `std.crypto` library. In addition, the zero-import WebAssembly build uses deterministic in-module `WebRandom` (NOT Web Crypto CSPRNG) and a zero-valued deterministic `WebClock` (non-blocking `sleep`). **Do not use BloodChef Web for real secrets or security-sensitive tasks.** Run cryptographic operations requiring real entropy or wall-clock UTC time with [`bloodchef-cli`](https://github.com/slfg/bloodChef) instead.

## Benchmarks vs CyberChef `11.7.0`

Measured live website vs website in Chromium (`https://slfg.github.io/bloodChef-web/` at commit `200eeff` vs `https://gchq.github.io/CyberChef/` `v11.7.0`), `1` warmup + `5` timed runs with identical deterministic xorshift32 inputs, median reported (`13/13` won; outputs cross-checked by SHA-256 / digest). BloodChef Web timings include copying the input buffer into Wasm linear memory via `chef_set_input` (with `memcpy` and zero-copy first-step `bake_recipe_web_slice`); CyberChef reports Web Worker `bakeComplete` duration (integer ms).

![BloodChef Web vs CyberChef 11.7.0 Latency](docs/benchmarks/bloodchef-web-vs-cyberchef.png)

![BloodChef Web Speedup vs CyberChef 11.7.0](docs/benchmarks/bloodchef-web-speedup.png)

- **Page load & footprint:** Gzipped transfer **`2.31 MiB`** vs **`4.15 MiB`** (**`1.79×` smaller**), decoded payload **`6.50 MiB`** vs **`14.12 MiB`** (**`2.17×` smaller**), load event **`789 ms`** vs **`1,261 ms`** (**`1.60×` faster**), idle memory **`16.5 MiB`** (`3.1` JS + `13.4` Wasm) vs **`59.0 MiB`** JS heap (**`3.58×` lower**), cold Wasm instantiate + first `1280×800` frame **`62.8 ms`** (`10.3 ms` warm compile), and `0` third-party requests (CyberChef loads Google Analytics).
- **Highlights:** `CRC-32 (1 MiB)` **`788×`** (`0.5` vs `394 ms`), `Gzip Compress (1 MiB)` **`290×`** (`0.8` vs `232 ms`, `1,048,679 B` vs `1,049,368 B`), `To Hex (1 MiB)` **`253×`** (`0.3` vs `76 ms`), `From Base64 (1.33 MiB)` **`92.2×`** (`0.9` vs `83 ms`), `To Base64 (1 MiB)` **`40.0×`** (`0.5` vs `20 ms`), `MD5 (1 MiB)` **`25.8×`** (`1.9` vs `49 ms`), `AES-128-GCM (1 MiB)` **`21.1×`** (`2.7` vs `57 ms`, identical ciphertext SHA-256), `From Hex (2 MiB)` **`15.4×`** (`4.8` vs `74 ms`), `SHA-256 (1 MiB)` **`8.75×`** (`4.0` vs `35 ms`), `PBKDF2-SHA256 (100k)` **`5.77×`** (`109.8` vs `634 ms`), `DES-CBC (256 KiB)` **`4.10×`** (`3.9` vs `16 ms`), `Entropy (8 MiB)` **`2.00×`** (`5.0` vs `10 ms`, identical `7.999978`).
- **Notes:** `* XOR Brute Force (8 KiB)`: BloodChef `-B --top 0` (`14.6 ms` vs `67 ms`, **`4.59×`**) previews all 256 keys (`37 KB`), whereas CyberChef outputs all 256 full 8 KiB decodings (`3.27 MB`); BloodChef `-B --top 1 --raw` returns the recovered plaintext in `7.4 ms`. Removing the extra byte-by-byte `clone_bytes` copies cut `Entropy (8 MiB)` from `14.5 ms` (`1.45×` slower) to `5.0 ms` (`2.00×` faster).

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
