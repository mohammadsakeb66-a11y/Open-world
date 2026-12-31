import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");
const crateDir = path.join(rootDir, "crates", "world-gen");
const wasmOutDir = path.join(rootDir, "src", "wasm");
const publicWasmDir = path.join(rootDir, "public", "wasm");

const isDev = process.argv.includes("--dev");
const profileFlag = isDev ? "--dev" : "--release";

function buildEnv() {
  const env = { ...process.env };
  const cargoBin = path.join(os.homedir(), ".cargo", "bin");
  const optCargoBin = "/opt/cargo/bin";
  const pathSep = process.platform === "win32" ? ";" : ":";
  const existingPath = env.PATH || "";
  const extraPaths = [cargoBin, optCargoBin].filter((p) =>
    fs.existsSync(p)
  );
  if (extraPaths.length > 0) {
    env.PATH = [...extraPaths, existingPath].join(pathSep);
  }
  return env;
}

function hasCommand(cmd, env) {
  const checker = process.platform === "win32" ? "where" : "which";
  const res = spawnSync(checker, [cmd], { env, stdio: "ignore" });
  return res.status === 0;
}

function run(cmd, args, opts = {}) {
  console.log(`> ${cmd} ${args.join(" ")}`);
  const res = spawnSync(cmd, args, {
    stdio: "inherit",
    ...opts,
  });
  if (res.status !== 0) {
    process.exit(res.status ?? 1);
  }
}

function ensureRustToolchain(env) {
  if (!hasCommand("cargo", env) || !hasCommand("rustup", env)) {
    if (process.platform === "win32") {
      console.error(
        "Rust toolchain not found. Install rustup from https://rustup.rs and re-run."
      );
      process.exit(1);
    }
    console.log("Rust toolchain not found — installing rustup + wasm32 target...");
    run("sh", [
      "-c",
      "curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh -s -- -y --default-toolchain stable --target wasm32-unknown-unknown",
    ], { env });
    // Refresh PATH with ~/.cargo/bin
    Object.assign(env, buildEnv());
  }

  // Ensure wasm32-unknown-unknown target is installed
  const targetsRes = spawnSync("rustup", ["target", "list", "--installed"], {
    env,
    encoding: "utf8",
  });
  const installedTargets = targetsRes.stdout || "";
  if (!installedTargets.includes("wasm32-unknown-unknown")) {
    console.log("Adding wasm32-unknown-unknown target...");
    run("rustup", ["target", "add", "wasm32-unknown-unknown"], { env });
  }

  // Ensure wasm-pack is installed
  if (!hasCommand("wasm-pack", env)) {
    if (process.platform === "win32") {
      console.error(
        "wasm-pack not found. Install via `cargo install wasm-pack` or https://rustwasm.github.io/wasm-pack/."
      );
      process.exit(1);
    }
    console.log("wasm-pack not found — installing prebuilt binary...");
    const installRes = spawnSync(
      "sh",
      [
        "-c",
        "curl -sSfL https://rustwasm.github.io/wasm-pack/installer/init.sh | sh",
      ],
      { env, stdio: "inherit" }
    );
    if (installRes.status !== 0) {
      console.log("Prebuilt installer failed, falling back to cargo install wasm-pack...");
      run("cargo", ["install", "wasm-pack", "--locked"], { env });
    }
    Object.assign(env, buildEnv());
  }
}

function main() {
  const env = buildEnv();
  ensureRustToolchain(env);

  fs.mkdirSync(wasmOutDir, { recursive: true });
  fs.mkdirSync(publicWasmDir, { recursive: true });

  console.log(
    `Building Rust WASM crate (crates/world-gen) in ${isDev ? "dev" : "release"} mode...`
  );

  // Use wasm-pack targeting web so the generated module exports clean ES module JS + .d.ts
  // and works reliably in Next.js App Router (Webpack, Turbopack, and Vercel CDN).
  run(
    "wasm-pack",
    [
      "build",
      crateDir,
      "--target",
      "web",
      "--out-dir",
      wasmOutDir,
      "--out-name",
      "world_gen",
      profileFlag,
    ],
    { env, cwd: rootDir }
  );

  // Copy compiled .wasm into public/wasm so the browser streams it directly via /wasm/world_gen_bg.wasm
  const srcWasm = path.join(wasmOutDir, "world_gen_bg.wasm");
  const dstWasm = path.join(publicWasmDir, "world_gen_bg.wasm");
  if (!fs.existsSync(srcWasm)) {
    console.error(`Expected compiled WASM artifact not found at ${srcWasm}`);
    process.exit(1);
  }
  fs.copyFileSync(srcWasm, dstWasm);

  // Remove auto-generated .gitignore inside src/wasm to keep bundlers clean
  const generatedIgnore = path.join(wasmOutDir, ".gitignore");
  if (fs.existsSync(generatedIgnore)) {
    fs.rmSync(generatedIgnore);
  }

  const sizeKb = (fs.statSync(dstWasm).size / 1024).toFixed(1);
  console.log(`WASM build complete: ${dstWasm} (${sizeKb} KB)`);
}

main();
