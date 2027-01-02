import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");
const outDir = path.join(rootDir, "public", "models");
const outFile = path.join(outDir, "player.glb");

const MODEL_URL =
  "https://raw.githubusercontent.com/mrdoob/three.js/dev/examples/models/gltf/Soldier.glb";

async function main() {
  fs.mkdirSync(outDir, { recursive: true });
  if (fs.existsSync(outFile) && fs.statSync(outFile).size > 100_000) {
    const kb = (fs.statSync(outFile).size / 1024).toFixed(1);
    console.log(`Model already present: ${outFile} (${kb} KB)`);
    return;
  }

  console.log(`Downloading rigged character model from ${MODEL_URL}...`);
  const res = await fetch(MODEL_URL);
  if (!res.ok) {
    throw new Error(`Failed to download Soldier.glb: HTTP ${res.status}`);
  }
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length < 100_000 || buf.subarray(0, 4).toString("ascii") !== "glTF") {
    throw new Error("Downloaded file is not a valid binary glTF (.glb)");
  }
  fs.writeFileSync(outFile, buf);
  console.log(`Saved ${outFile} (${(buf.length / 1024).toFixed(1)} KB)`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
