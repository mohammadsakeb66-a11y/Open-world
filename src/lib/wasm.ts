export type WorldGenModule = typeof import("@/wasm/world_gen");

let initPromise: Promise<WorldGenModule> | null = null;

/**
 * Dynamically initializes the Rust WebAssembly world-gen module exactly once on the client.
 * Streams `/wasm/world_gen_bg.wasm` directly from public assets for fast startup on Vercel and localhost.
 */
export async function loadWorldGenWasm(): Promise<WorldGenModule> {
  if (typeof window === "undefined") {
    throw new Error("WorldGen WASM can only be initialized in the browser.");
  }

  if (!initPromise) {
    initPromise = (async () => {
      const wasmModule = await import("@/wasm/world_gen");
      await wasmModule.default({ module_or_path: "/wasm/world_gen_bg.wasm" });
      return wasmModule;
    })().catch((err) => {
      initPromise = null;
      throw err;
    });
  }

  return initPromise;
}
