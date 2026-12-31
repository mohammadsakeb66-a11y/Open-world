# Open World (Step 1) — Next.js + Three.js + Rust WASM

A seamless procedural open-world engine built with **Next.js (App Router)**, **Three.js**, and **Rust WebAssembly (`wasm-pack` + `wasm-bindgen`)**.

## What's Included in Step 1

- **Rust `ChunkManager` (`crates/world-gen`)**:
  - Streams a seamless **3×3 grid** of **200m × 200m** city/campus chunks (`600m × 600m` active window) centered on the player's `(x, z)` coordinates.
  - Dynamically unloads distant chunks outside the 3×3 neighborhood and disposes their Three.js GPU buffers — zero loading screens, zero area walls, infinite coordinates.
  - Deterministic spatial hashing (`SplitMix64`) guarantees repeatable layouts and seamless borders across chunk edges.
- **Procedural City / Campus Geometry (`city_gen.rs`)**:
  - Seamless 14m arterial border avenues (`7m` half-roads on each side of chunk seams) and 10m internal cross-streets with 4-way intersections, lane dividers, and crosswalk zebra stripes.
  - Raised footpaths/sidewalks with vertical curb faces around every city block.
  - Four distinct district archetypes: **Campus Quad** (academic halls, walkways, clock tower at origin), **Civic District** (stepped glass/concrete mid-rises), **University Village** (low-poly gabled residential blocks), and **Central Green** (parks with fountains and tree groves).
  - Low-poly streetlights, trees, window bands, and linear sRGB-corrected vertex colors packed into 1 indexed mesh per chunk (**9 draw calls total**).
- **Three.js Free-Roam Viewer (`src/components/WorldCanvas.tsx`)**:
  - Smooth free-roam camera (`WASD` / Arrows, Mouse Drag to look, `Q`/`E` or `Space`/`C` for altitude, `Shift` to sprint, `G` to toggle chunk border grid, `R` to reset view).
  - Daylight gradient sky dome, horizon fog matching the 3×3 streaming window, and dynamic player-anchored soft shadows.
  - Live telemetry HUD displaying chunk coordinates, active district, position, FPS, entity counts, triangle counts, and a real-time 3×3 chunk grid visualizer.

## Automatic Vercel Build Pipeline

`package.json` wires `predev` and `prebuild` directly to `scripts/build-wasm.mjs`:

- **Local / CI / Vercel**: Automatically detects whether `rustup`/`cargo`, the `wasm32-unknown-unknown` target, and `wasm-pack` are present (installing them if missing on Linux build containers like Vercel).
- Builds `crates/world-gen` using `wasm-pack build --target web` into `src/wasm/` (JS bindings + TypeScript `.d.ts`).
- Copies `world_gen_bg.wasm` to `public/wasm/world_gen_bg.wasm`, served with `Content-Type: application/wasm` and immutable caching headers configured in `next.config.mjs`.
- `next.config.mjs` enables `experiments.asyncWebAssembly` and `layers` for Webpack builds.

## Project Structure

```text
├── crates/world-gen/          # Rust WASM crate (cdylib + rlib)
│   └── src/
│       ├── lib.rs             # wasm-bindgen bindings (WasmChunkManager)
│       ├── chunk_manager.rs   # Pure Rust 3x3 chunk streaming manager + unit tests
│       ├── city_gen.rs        # Procedural 200m x 200m city/campus generator
│       ├── mesh_builder.rs    # Flat-shaded indexed vertex mesh builder
│       └── rng.rs             # Deterministic SplitMix64 PRNG + chunk hashing
├── scripts/build-wasm.mjs     # Auto-bootstraps Rust/wasm-pack on Vercel & builds WASM
├── src/
│   ├── app/                   # Next.js App Router layout, page, Vanilla CSS
│   ├── components/            # Three.js viewport & free-roam HUD
│   └── lib/wasm.ts            # Client-side singleton WASM loader
├── next.config.mjs            # Webpack asyncWebAssembly + WASM MIME headers
├── package.json               # predev / prebuild WASM hooks
└── vercel.json                # Vercel build configuration
```

## Commands

```bash
# Run Rust unit tests
npm run test:rust

# Build Rust WASM release bundle manually
npm run build:wasm

# Start local dev server (auto-builds WASM in dev mode first)
npm run dev

# Production build (matches Vercel: compiles WASM release + Next.js)
npm run build

# Lint frontend
npm run lint
```
