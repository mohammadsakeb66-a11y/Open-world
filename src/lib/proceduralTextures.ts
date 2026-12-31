import * as THREE from "three";

/**
 * Fast, zero-trig, tileable 2D periodic Perlin noise + FBM engine.
 * Uses precomputed unit gradient vectors and integer bit-mixing so all
 * 512x512 / 256x256 PBR textures synthesize in tens of milliseconds even on mobile.
 */
const GRAD_X = new Float32Array([
  1, -1, 1, -1, 1, -1, 0, 0,
  0.70710678, -0.70710678, 0.70710678, -0.70710678,
  0.92387953, -0.92387953, 0.38268343, -0.38268343,
]);
const GRAD_Y = new Float32Array([
  0, 0, 1, 1, -1, -1, 1, -1,
  0.70710678, 0.70710678, -0.70710678, -0.70710678,
  0.38268343, 0.38268343, 0.92387953, -0.92387953,
]);

function hash2(ix: number, iy: number, period: number, seed: number): number {
  let x = ix % period;
  if (x < 0) x += period;
  let y = iy % period;
  if (y < 0) y += period;
  let h = (Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(seed, 1442695041)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177) | 0;
  return h ^ (h >>> 16);
}

function hashFloat(x: number, y: number, seed: number): number {
  let h = (Math.imul(x | 0, 374761393) + Math.imul(y | 0, 668265263) + Math.imul(seed | 0, 1442695041)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177) | 0;
  return ((h ^ (h >>> 16)) >>> 0) * (1 / 4294967296);
}

function fade(t: number): number {
  return t * t * t * (t * (t * 6 - 15) + 10);
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function perlinPeriodic(x: number, y: number, period: number, seed: number): number {
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const fx = x - x0;
  const fy = y - y0;
  const u = fade(fx);
  const v = fade(fy);

  const h00 = hash2(x0, y0, period, seed) & 15;
  const h10 = hash2(x0 + 1, y0, period, seed) & 15;
  const h01 = hash2(x0, y0 + 1, period, seed) & 15;
  const h11 = hash2(x0 + 1, y0 + 1, period, seed) & 15;

  const n00 = GRAD_X[h00] * fx + GRAD_Y[h00] * fy;
  const n10 = GRAD_X[h10] * (fx - 1) + GRAD_Y[h10] * fy;
  const n01 = GRAD_X[h01] * fx + GRAD_Y[h01] * (fy - 1);
  const n11 = GRAD_X[h11] * (fx - 1) + GRAD_Y[h11] * (fy - 1);

  return (lerp(lerp(n00, n10, u), lerp(n01, n11, u), v) * 0.5 + 0.5);
}

function fbmPeriodic(
  u: number,
  v: number,
  basePeriod: number,
  octaves: number,
  seed: number
): number {
  let sum = 0;
  let amp = 0.5;
  let norm = 0;
  let freq = basePeriod;
  for (let i = 0; i < octaves; i++) {
    sum += perlinPeriodic(u * freq, v * freq, freq, seed + i * 31) * amp;
    norm += amp;
    amp *= 0.5;
    freq <<= 1;
  }
  return sum / norm;
}

function clampByte(v: number): number {
  return v <= 0 ? 0 : v >= 255 ? 255 : (v + 0.5) | 0;
}

function createCanvas(size: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Unable to create 2D canvas context for procedural PBR textures");
  return [canvas, ctx];
}

function makeTexture(
  canvas: HTMLCanvasElement,
  colorSpace: THREE.ColorSpace,
  anisotropy: number
): THREE.CanvasTexture {
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = colorSpace;
  tex.anisotropy = anisotropy;
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Compute a seamless tangent-space normal map from a tileable heightfield using a 3x3 Sobel filter.
 */
function buildSobelNormalCanvas(
  heights: Float32Array,
  size: number,
  strength: number
): HTMLCanvasElement {
  const [canvas, ctx] = createCanvas(size);
  const img = ctx.createImageData(size, size);
  const data = img.data;
  const mask = size - 1; // works for power-of-two sizes (256, 512)

  for (let y = 0; y < size; y++) {
    const ym = ((y - 1) & mask) * size;
    const y0 = y * size;
    const yp = ((y + 1) & mask) * size;
    for (let x = 0; x < size; x++) {
      const xm = (x - 1) & mask;
      const xp = (x + 1) & mask;

      const tl = heights[ym + xm];
      const t = heights[ym + x];
      const tr = heights[ym + xp];
      const l = heights[y0 + xm];
      const r = heights[y0 + xp];
      const bl = heights[yp + xm];
      const b = heights[yp + x];
      const br = heights[yp + xp];

      const dx = (tr + 2 * r + br - (tl + 2 * l + bl)) * strength;
      const dy = (bl + 2 * b + br - (tl + 2 * t + tr)) * strength;
      const invLen = 1.0 / Math.sqrt(dx * dx + dy * dy + 1.0);

      const idx = (y0 + x) << 2;
      data[idx] = clampByte((-dx * invLen * 0.5 + 0.5) * 255);
      data[idx + 1] = clampByte((-dy * invLen * 0.5 + 0.5) * 255);
      data[idx + 2] = clampByte((invLen * 0.5 + 0.5) * 255);
      data[idx + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  return canvas;
}

interface RawPbrTriple {
  diffCanvas: HTMLCanvasElement;
  roughCanvas: HTMLCanvasElement;
  normalCanvas: HTMLCanvasElement;
  emissiveCanvas?: HTMLCanvasElement;
}

function buildRawTriple(
  size: number,
  normalStrength: number,
  fill: (
    x: number,
    y: number,
    u: number,
    v: number,
    out: number[]
  ) => void
): RawPbrTriple {
  const [diffCanvas, diffCtx] = createCanvas(size);
  const [roughCanvas, roughCtx] = createCanvas(size);
  const diffImg = diffCtx.createImageData(size, size);
  const roughImg = roughCtx.createImageData(size, size);
  const diffData = diffImg.data;
  const roughData = roughImg.data;
  const heights = new Float32Array(size * size);
  const out = [0, 0, 0, 0, 0]; // r, g, b, rough, height
  const invSize = 1 / size;

  for (let y = 0; y < size; y++) {
    const v = y * invSize;
    const rowOffset = y * size;
    for (let x = 0; x < size; x++) {
      fill(x, y, x * invSize, v, out);
      const idx = (rowOffset + x) << 2;
      diffData[idx] = clampByte(out[0]);
      diffData[idx + 1] = clampByte(out[1]);
      diffData[idx + 2] = clampByte(out[2]);
      diffData[idx + 3] = 255;

      const rv = clampByte(out[3] * 255);
      roughData[idx] = rv;
      roughData[idx + 1] = rv;
      roughData[idx + 2] = rv;
      roughData[idx + 3] = 255;

      heights[rowOffset + x] = out[4];
    }
  }

  diffCtx.putImageData(diffImg, 0, 0);
  roughCtx.putImageData(roughImg, 0, 0);
  const normalCanvas = buildSobelNormalCanvas(heights, size, normalStrength);

  return { diffCanvas, roughCanvas, normalCanvas };
}

interface RawAtlasCache {
  asphalt: RawPbrTriple;
  markings: RawPbrTriple;
  sidewalk: RawPbrTriple;
  grass: RawPbrTriple;
  stucco: RawPbrTriple;
  brick: RawPbrTriple;
  roof: RawPbrTriple;
  glass: RawPbrTriple;
  water: RawPbrTriple;
  bark: RawPbrTriple;
  foliage: RawPbrTriple;
}

const rawAtlasCache = new Map<string, RawAtlasCache>();

/**
 * Generates (and caches across React StrictMode remounts) all offscreen PBR canvas textures.
 */
function getOrBuildRawAtlas(isMobile: boolean): RawAtlasCache {
  const key = isMobile ? "mobile" : "desktop";
  const cached = rawAtlasCache.get(key);
  if (cached) return cached;

  // Optimized sizes: 512px for primary architectural surfaces on desktop, 256px on mobile
  const hiSize = isMobile ? 256 : 512;
  const midSize = 256;

  // 0. Grainy cracked asphalt with subtle aggregate speckle & tire wear streaks
  const asphalt = buildRawTriple(hiSize, 2.6, (x, y, u, v, out) => {
    const macro = fbmPeriodic(u, v, 4, 3, 11);
    const grain = fbmPeriodic(u, v, 16, 2, 29);
    const speckle = hashFloat(x, y, 43);
    const wear = Math.sin(u * Math.PI * 4 + macro * 1.4) * 0.5 + 0.5;

    const crackField = Math.abs(fbmPeriodic(u, v, 6, 3, 73) - 0.5) * 2.0;
    const crack = crackField < 0.032 ? 1.0 - crackField / 0.032 : 0.0;

    const base = 48 + macro * 18 + grain * 14 + (speckle - 0.5) * 14 - wear * 6;
    const val = base * (1.0 - crack * 0.58);
    out[0] = val * 0.98;
    out[1] = val * 0.99;
    out[2] = val * 1.04;
    out[3] = Math.min(0.98, 0.72 + macro * 0.14 - wear * 0.1 + crack * 0.2);
    out[4] = grain * 0.45 + speckle * 0.2 - crack * 0.85;
  });

  // 1. Weathered painted road markings
  const markings = buildRawTriple(midSize, 1.6, (x, y, u, v, out) => {
    const chip = fbmPeriodic(u, v, 8, 2, 131);
    const grit = hashFloat(x, y, 139);
    const wear = chip < 0.34 ? 0.65 : 1.0;
    const c = (224 + grit * 24) * wear;
    out[0] = c;
    out[1] = c;
    out[2] = c * 0.98;
    out[3] = 0.65 + (1 - wear) * 0.25 + grit * 0.08;
    out[4] = wear * 0.6 + grit * 0.15;
  });

  // 2. Weathered poured concrete sidewalks with expansion joints
  const sidewalk = buildRawTriple(hiSize, 2.8, (x, y, u, v, out) => {
    const macro = fbmPeriodic(u, v, 4, 3, 211);
    const grit = fbmPeriodic(u, v, 16, 2, 233);
    const speckle = hashFloat(x, y, 241);

    const gx = (u * 2) % 1;
    const gy = (v * 2) % 1;
    const distEdge = Math.min(gx, 1 - gx, gy, 1 - gy);
    const joint = distEdge < 0.018 ? 1.0 - distEdge / 0.018 : 0.0;

    const grime = Math.max(0, 0.25 - distEdge) * 0.65 * macro;
    const base = 178 + macro * 26 + grit * 14 + (speckle - 0.5) * 10 - grime * 55;
    const val = base * (1.0 - joint * 0.45);
    out[0] = val * 1.01;
    out[1] = val * 0.99;
    out[2] = val * 0.94;
    out[3] = 0.78 + macro * 0.14 + joint * 0.12;
    out[4] = grit * 0.25 + macro * 0.2 - joint * 0.9;
  });

  // 3. Organic patchy golden-hour grass
  const grass = buildRawTriple(hiSize, 2.4, (x, y, u, v, out) => {
    const patch = fbmPeriodic(u, v, 3, 3, 307);
    const detail = fbmPeriodic(u, v, 12, 2, 331);
    const blade = hashFloat(x, y, 353);
    const dryMix = Math.max(0, Math.min(1, (patch - 0.46) * 2.1));

    out[0] = lerp(74, 134, dryMix) + detail * 24 + (blade - 0.5) * 18;
    out[1] = lerp(112, 132, dryMix) + detail * 26 + (blade - 0.5) * 18;
    out[2] = lerp(52, 66, dryMix) + detail * 14 + (blade - 0.5) * 10;
    out[3] = 0.84 + detail * 0.12 + dryMix * 0.05;
    out[4] = detail * 0.5 + blade * 0.4 + patch * 0.15;
  });

  // 4. Stucco / limestone architectural facade with subtle ashlar courses
  const stucco = buildRawTriple(hiSize, 2.2, (_x, _y, u, v, out) => {
    const plaster = fbmPeriodic(u, v, 8, 3, 409);
    const fine = fbmPeriodic(u, v, 24, 2, 439);
    const streak = perlinPeriodic(u * 8, v * 2, 8, 461);

    const courseY = (v * 4) % 1;
    const seam = courseY < 0.015 || courseY > 0.985 ? 0.55 : 0.0;
    const drip = Math.max(0, 1.0 - courseY * 5.0) * streak * 0.16;

    const base = 204 + (plaster - 0.5) * 26 + (fine - 0.5) * 14 - drip * 48 - seam * 38;
    out[0] = base * 1.02;
    out[1] = base * 0.99;
    out[2] = base * 0.93;
    out[3] = 0.78 + plaster * 0.16;
    out[4] = plaster * 0.35 + fine * 0.25 - seam * 0.65;
  });

  // 5. Running-bond brick facade with recessed mortar lines
  const brick = buildRawTriple(hiSize, 3.4, (x, y, u, v, out) => {
    const rows = 12;
    const cols = 6;
    const row = Math.floor(v * rows);
    const rowOffset = (row & 1) * 0.5;
    const bu = (u * cols + rowOffset) % 1;
    const bv = (v * rows) % 1;
    const col = Math.floor(u * cols + rowOffset);

    const mortar = bu < 0.055 || bu > 0.945 || bv < 0.095 || bv > 0.905;
    const grain = fbmPeriodic(u, v, 16, 2, 521);
    const micro = hashFloat(x, y, 541);

    if (mortar) {
      const m = 152 + grain * 24;
      out[0] = m * 1.02;
      out[1] = m * 0.98;
      out[2] = m * 0.92;
      out[3] = 0.93;
      out[4] = 0.12 + grain * 0.1;
      return;
    }
    const brickTint = hashFloat(col, row, 563);
    const shade = 0.82 + brickTint * 0.32;
    out[0] = (192 + grain * 22 + (micro - 0.5) * 10) * shade;
    out[1] = (144 + grain * 18 + (micro - 0.5) * 8) * shade;
    out[2] = (126 + grain * 14 + (micro - 0.5) * 6) * shade;
    out[3] = 0.78 + grain * 0.14;
    out[4] = 0.72 + grain * 0.2 + brickTint * 0.08;
  });

  // 6. Standing-seam architectural roof / slate shingles
  const roof = buildRawTriple(midSize, 2.8, (_x, _y, u, v, out) => {
    const seamU = (u * 8) % 1;
    const rib = seamU < 0.08 || seamU > 0.92 ? 1.0 : 0.0;
    const weather = fbmPeriodic(u, v, 4, 2, 613);
    const base = 152 + weather * 26 - rib * 24;
    out[0] = base * 0.98;
    out[1] = base * 0.99;
    out[2] = base * 1.02;
    out[3] = 0.56 + weather * 0.24 - rib * 0.12;
    out[4] = 0.4 + rib * 0.55 + weather * 0.15;
  });

  // 7. Reflective dark glass windows with selective warm emissive interior rooms
  const [gDiffC, gDiffCtx] = createCanvas(hiSize);
  const [gRoughC, gRoughCtx] = createCanvas(hiSize);
  const [gEmisC, gEmisCtx] = createCanvas(hiSize);
  const gDiffImg = gDiffCtx.createImageData(hiSize, hiSize);
  const gRoughImg = gRoughCtx.createImageData(hiSize, hiSize);
  const gEmisImg = gEmisCtx.createImageData(hiSize, hiSize);
  const gHeights = new Float32Array(hiSize * hiSize);

  const paneCols = 4;
  const paneRows = 4;
  const invHi = 1 / hiSize;

  for (let y = 0; y < hiSize; y++) {
    const v = y * invHi;
    const row = Math.floor(v * paneRows);
    const pv = (v * paneRows) % 1;
    const rowOffset = y * hiSize;
    for (let x = 0; x < hiSize; x++) {
      const u = x * invHi;
      const col = Math.floor(u * paneCols);
      const pu = (u * paneCols) % 1;

      const isFrame = pu < 0.075 || pu > 0.925 || pv < 0.10 || pv > 0.90;
      const idx = (rowOffset + x) << 2;

      if (isFrame) {
        gDiffImg.data[idx] = 52;
        gDiffImg.data[idx + 1] = 58;
        gDiffImg.data[idx + 2] = 66;
        gDiffImg.data[idx + 3] = 255;
        gRoughImg.data[idx] = 158;
        gRoughImg.data[idx + 1] = 158;
        gRoughImg.data[idx + 2] = 158;
        gRoughImg.data[idx + 3] = 255;
        gEmisImg.data[idx] = 0;
        gEmisImg.data[idx + 1] = 0;
        gEmisImg.data[idx + 2] = 0;
        gEmisImg.data[idx + 3] = 255;
        gHeights[rowOffset + x] = 0.85;
      } else {
        const roomSeed = hashFloat(col, row, 719);
        const lit = roomSeed > 0.67;
        const warmth = hashFloat(col, row, 751);
        const skyGrad = 1.0 - pv * 0.45;
        const blinds = Math.sin(pv * Math.PI * 10) * 0.04;

        gDiffImg.data[idx] = clampByte(24 + skyGrad * 28 + (lit ? 22 : 0));
        gDiffImg.data[idx + 1] = clampByte(38 + skyGrad * 36 + (lit ? 14 : 0));
        gDiffImg.data[idx + 2] = clampByte(56 + skyGrad * 44);
        gDiffImg.data[idx + 3] = 255;

        const rv = clampByte((0.08 + blinds * 0.5) * 255);
        gRoughImg.data[idx] = rv;
        gRoughImg.data[idx + 1] = rv;
        gRoughImg.data[idx + 2] = rv;
        gRoughImg.data[idx + 3] = 255;

        if (lit) {
          const ceilingGlow = Math.pow(Math.max(0, 1.0 - Math.abs(pv - 0.34) * 1.45), 1.4);
          const horizGlow = Math.sin(((pu - 0.075) / 0.85) * Math.PI);
          const strength = (0.55 + 0.45 * ceilingGlow) * (0.72 + 0.28 * horizGlow);
          gEmisImg.data[idx] = clampByte(255 * strength);
          gEmisImg.data[idx + 1] = clampByte(lerp(186, 224, warmth) * strength);
          gEmisImg.data[idx + 2] = clampByte(lerp(102, 152, warmth) * strength);
        } else {
          gEmisImg.data[idx] = 0;
          gEmisImg.data[idx + 1] = 0;
          gEmisImg.data[idx + 2] = 0;
        }
        gEmisImg.data[idx + 3] = 255;
        gHeights[rowOffset + x] = 0.22;
      }
    }
  }
  gDiffCtx.putImageData(gDiffImg, 0, 0);
  gRoughCtx.putImageData(gRoughImg, 0, 0);
  gEmisCtx.putImageData(gEmisImg, 0, 0);
  const glass: RawPbrTriple = {
    diffCanvas: gDiffC,
    roughCanvas: gRoughC,
    normalCanvas: buildSobelNormalCanvas(gHeights, hiSize, 2.5),
    emissiveCanvas: gEmisC,
  };

  // 8. Reflective fountain water with capillary ripples
  const water = buildRawTriple(midSize, 1.4, (_x, _y, u, v, out) => {
    const ripple = fbmPeriodic(u, v, 6, 3, 809);
    out[0] = 44 + ripple * 22;
    out[1] = 96 + ripple * 34;
    out[2] = 122 + ripple * 36;
    out[3] = 0.08 + ripple * 0.06;
    out[4] = ripple;
  });

  // Instanced Bark
  const bark = buildRawTriple(midSize, 3.2, (_x, _y, u, v, out) => {
    const ridge = fbmPeriodic(u * 2, v * 0.5, 4, 3, 907);
    const val = 0.68 + ridge * 0.52;
    out[0] = 96 * val;
    out[1] = 74 * val;
    out[2] = 56 * val;
    out[3] = 0.9;
    out[4] = ridge;
  });

  // Instanced Foliage Canopy
  const foliage = buildRawTriple(midSize, 2.5, (x, y, u, v, out) => {
    const clump = fbmPeriodic(u, v, 8, 3, 977);
    const leaf = hashFloat(x, y, 991);
    const shade = 0.72 + clump * 0.42 + (leaf - 0.5) * 0.16;
    out[0] = 205 * shade;
    out[1] = 215 * shade;
    out[2] = 192 * shade;
    out[3] = 0.78 + clump * 0.16;
    out[4] = clump * 0.7 + leaf * 0.3;
  });

  const built: RawAtlasCache = {
    asphalt,
    markings,
    sidewalk,
    grass,
    stucco,
    brick,
    roof,
    glass,
    water,
    bark,
    foliage,
  };
  rawAtlasCache.set(key, built);
  return built;
}

/**
 * Generates a vibrant 4x2 glowing Hindi/English Neon Signboard Atlas (1024x512)
 * for Kamla Nagar Market, North Campus gates, Vishwavidyalaya Metro, and Sabzi Mandi.
 */
function buildNeonSignAtlasCanvas(): { map: HTMLCanvasElement; emissive: HTMLCanvasElement } {
  const w = 1024;
  const h = 512;
  const [mapCanvas, ctx] = createCanvas(w);
  mapCanvas.width = w;
  mapCanvas.height = h;
  const [emCanvas, eCtx] = createCanvas(w);
  emCanvas.width = w;
  emCanvas.height = h;

  const signs: Array<{ bg: string; border: string; hi: string; en: string; color: string }> = [
    { bg: "#221018", border: "#ff9e3d", hi: "चाय • स्नैक्स", en: "CHAI TAPRI", color: "#ffc46b" },
    { bg: "#101b2a", border: "#3be3ff", hi: "मॉमोज़ • चाऊमीन", en: "KAMLA MOMOS", color: "#7bf0ff" },
    { bg: "#1c1010", border: "#ffd369", hi: "दिल्ली विश्वविद्यालय", en: "NORTH CAMPUS", color: "#ffe79e" },
    { bg: "#122119", border: "#4cff91", hi: "किताबें • स्टेशनरी", en: "DU BOOKS", color: "#8fffba" },
    { bg: "#0d1f3a", border: "#ffca28", hi: "विश्वविद्यालय मेट्रो", en: "METRO • YELLOW LINE", color: "#7fd4ff" },
    { bg: "#2b1218", border: "#ff4f7b", hi: "सब्ज़ी मंडी • ढाबा", en: "SABZI MANDI", color: "#ff9eb5" },
    { bg: "#1b142c", border: "#c77dff", hi: "जूस • शेक कॉर्नर", en: "JUICE CORNER", color: "#e4baff" },
    { bg: "#251a10", border: "#ffab40", hi: "बेकरी • कॉफ़ी", en: "OLD MARKET", color: "#ffd580" },
  ];

  const cw = w / 4;
  const ch = h / 2;

  ctx.fillStyle = "#111";
  ctx.fillRect(0, 0, w, h);
  eCtx.fillStyle = "#000";
  eCtx.fillRect(0, 0, w, h);

  signs.forEach((s, i) => {
    const col = i % 4;
    const row = Math.floor(i / 4);
    const x = col * cw;
    const y = row * ch;

    for (const [target, isEm] of [[ctx, false], [eCtx, true]] as const) {
      target.save();
      target.fillStyle = isEm ? "#0d0a0c" : s.bg;
      target.fillRect(x + 8, y + 8, cw - 16, ch - 16);

      // Glowing outer neon border
      target.strokeStyle = s.border;
      target.lineWidth = isEm ? 8 : 6;
      target.strokeRect(x + 14, y + 14, cw - 28, ch - 28);

      target.textAlign = "center";
      target.textBaseline = "middle";
      target.shadowColor = s.border;
      target.shadowBlur = isEm ? 14 : 6;

      target.fillStyle = s.color;
      target.font = "700 32px sans-serif";
      target.fillText(s.hi, x + cw * 0.5, y + ch * 0.37);

      target.fillStyle = "#ffffff";
      target.font = "700 22px sans-serif";
      target.fillText(s.en, x + cw * 0.5, y + ch * 0.68);
      target.restore();
    }
  });

  return { map: mapCanvas, emissive: emCanvas };
}

/** Weathered roadside poster / DU student election graffiti texture. */
function buildPosterCanvas(): HTMLCanvasElement {
  const [canvas, ctx] = createCanvas(256);
  ctx.fillStyle = "#e7dcc5";
  ctx.fillRect(0, 0, 256, 256);

  // Subtle grime border
  ctx.strokeStyle = "#8a785f";
  ctx.lineWidth = 10;
  ctx.strokeRect(6, 6, 244, 244);

  // Vintage painted poster bands
  ctx.fillStyle = "#c84630";
  ctx.fillRect(16, 16, 224, 68);
  ctx.fillStyle = "#ffd166";
  ctx.font = "700 30px sans-serif";
  ctx.textAlign = "center";
  ctx.fillText("DU FEST", 128, 59);

  ctx.fillStyle = "#264653";
  ctx.fillRect(16, 98, 224, 62);
  ctx.fillStyle = "#f4f1de";
  ctx.font = "700 24px sans-serif";
  ctx.fillText("NORTH CAMPUS", 128, 137);

  ctx.fillStyle = "#e9a23b";
  ctx.fillRect(16, 174, 224, 66);
  ctx.fillStyle = "#1d1a16";
  ctx.font = "700 22px sans-serif";
  ctx.fillText("चाय • संगीत • कला", 128, 214);

  return canvas;
}

let neonAtlasCache: { map: HTMLCanvasElement; emissive: HTMLCanvasElement } | null = null;
let posterCanvasCache: HTMLCanvasElement | null = null;

export interface WorldMaterialSet {
  /** Indexed directly by Rust `MaterialId` (0..=9). */
  chunkMaterials: THREE.MeshStandardMaterial[];
  treeTrunkMaterial: THREE.MeshStandardMaterial;
  treeFoliageMaterial: THREE.MeshStandardMaterial;
  lampPoleMaterial: THREE.MeshStandardMaterial;
  lampBulbMaterial: THREE.MeshStandardMaterial;
  autoMaterial: THREE.MeshStandardMaterial;
  bikeMaterial: THREE.MeshStandardMaterial;
  cartMaterial: THREE.MeshStandardMaterial;
  cartBulbMaterial: THREE.MeshStandardMaterial;
  poleMaterial: THREE.MeshStandardMaterial;
  tankMaterial: THREE.MeshStandardMaterial;
  barrierMaterial: THREE.MeshStandardMaterial;
  stallMaterial: THREE.MeshStandardMaterial;
  busStopMaterial: THREE.MeshStandardMaterial;
  rockMaterial: THREE.MeshStandardMaterial;
  acMaterial: THREE.MeshStandardMaterial;
  posterMaterial: THREE.MeshStandardMaterial;
  metroLightMaterial: THREE.MeshStandardMaterial;
  neonSignMaterial: THREE.MeshStandardMaterial;
  glassMaterial: THREE.MeshStandardMaterial;
  dispose: () => void;
}

export function createWorldMaterialSet(
  renderer: THREE.WebGLRenderer,
  isMobile: boolean
): WorldMaterialSet {
  const anisotropy = Math.min(isMobile ? 4 : 8, renderer.capabilities.getMaxAnisotropy());
  const raw = getOrBuildRawAtlas(isMobile);

  if (!neonAtlasCache) neonAtlasCache = buildNeonSignAtlasCanvas();
  if (!posterCanvasCache) posterCanvasCache = buildPosterCanvas();

  const textures: THREE.Texture[] = [];
  const materials: THREE.Material[] = [];

  const bindTriple = (r: RawPbrTriple) => {
    const map = makeTexture(r.diffCanvas, THREE.SRGBColorSpace, anisotropy);
    const roughnessMap = makeTexture(r.roughCanvas, THREE.NoColorSpace, anisotropy);
    const normalMap = makeTexture(r.normalCanvas, THREE.NoColorSpace, anisotropy);
    textures.push(map, roughnessMap, normalMap);
    return { map, roughnessMap, normalMap };
  };

  const asphaltMat = new THREE.MeshStandardMaterial({
    ...bindTriple(raw.asphalt),
    vertexColors: true,
    roughness: 1.0,
    metalness: 0.04,
    normalScale: new THREE.Vector2(1.0, 1.0),
  });

  const markingsMat = new THREE.MeshStandardMaterial({
    ...bindTriple(raw.markings),
    vertexColors: true,
    roughness: 1.0,
    metalness: 0.02,
    normalScale: new THREE.Vector2(0.7, 0.7),
  });

  const sidewalkMat = new THREE.MeshStandardMaterial({
    ...bindTriple(raw.sidewalk),
    vertexColors: true,
    roughness: 1.0,
    metalness: 0.02,
    normalScale: new THREE.Vector2(0.95, 0.95),
  });

  const grassMat = new THREE.MeshStandardMaterial({
    ...bindTriple(raw.grass),
    vertexColors: true,
    roughness: 1.0,
    metalness: 0.0,
    normalScale: new THREE.Vector2(0.85, 0.85),
  });

  const stuccoMat = new THREE.MeshStandardMaterial({
    ...bindTriple(raw.stucco),
    vertexColors: true,
    roughness: 1.0,
    metalness: 0.03,
    normalScale: new THREE.Vector2(0.85, 0.85),
  });

  const brickMat = new THREE.MeshStandardMaterial({
    ...bindTriple(raw.brick),
    vertexColors: true,
    roughness: 1.0,
    metalness: 0.02,
    normalScale: new THREE.Vector2(1.15, 1.15),
  });

  const roofMat = new THREE.MeshStandardMaterial({
    ...bindTriple(raw.roof),
    vertexColors: true,
    roughness: 1.0,
    metalness: 0.22,
    normalScale: new THREE.Vector2(0.95, 0.95),
  });

  const glassMaps = bindTriple(raw.glass);
  const glassEmis = makeTexture(raw.glass.emissiveCanvas!, THREE.SRGBColorSpace, anisotropy);
  textures.push(glassEmis);

  const glassMat = new THREE.MeshStandardMaterial({
    ...glassMaps,
    emissive: new THREE.Color(0xffffff),
    emissiveMap: glassEmis,
    emissiveIntensity: 2.35,
    vertexColors: true,
    roughness: 1.0,
    metalness: 0.78,
    envMapIntensity: 1.35,
    normalScale: new THREE.Vector2(0.8, 0.8),
  });

  const waterMat = new THREE.MeshStandardMaterial({
    ...bindTriple(raw.water),
    roughness: 1.0,
    metalness: 0.55,
    envMapIntensity: 1.5,
    normalScale: new THREE.Vector2(0.45, 0.45),
  });

  const neonMap = makeTexture(neonAtlasCache.map, THREE.SRGBColorSpace, anisotropy);
  const neonEmis = makeTexture(neonAtlasCache.emissive, THREE.SRGBColorSpace, anisotropy);
  neonMap.wrapS = THREE.ClampToEdgeWrapping;
  neonMap.wrapT = THREE.ClampToEdgeWrapping;
  neonEmis.wrapS = THREE.ClampToEdgeWrapping;
  neonEmis.wrapT = THREE.ClampToEdgeWrapping;
  textures.push(neonMap, neonEmis);

  const neonSignMat = new THREE.MeshStandardMaterial({
    map: neonMap,
    emissive: new THREE.Color(0xffffff),
    emissiveMap: neonEmis,
    emissiveIntensity: 2.2,
    roughness: 0.35,
    metalness: 0.1,
    toneMapped: false,
  });

  const treeTrunkMaterial = new THREE.MeshStandardMaterial({
    ...bindTriple(raw.bark),
    roughness: 1.0,
    metalness: 0.0,
    normalScale: new THREE.Vector2(1.1, 1.1),
  });

  const treeFoliageMaterial = new THREE.MeshStandardMaterial({
    ...bindTriple(raw.foliage),
    roughness: 1.0,
    metalness: 0.02,
    normalScale: new THREE.Vector2(0.75, 0.75),
  });

  const lampPoleMaterial = new THREE.MeshStandardMaterial({
    color: 0x3b424c,
    roughness: 0.42,
    metalness: 0.78,
  });

  const lampBulbMaterial = new THREE.MeshStandardMaterial({
    color: 0xffe4aa,
    emissive: new THREE.Color(0xff9429), // deep sodium-vapor orange!
    emissiveIntensity: 3.4,
    roughness: 0.2,
    metalness: 0.0,
    toneMapped: false,
  });

  const autoMaterial = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.45,
    metalness: 0.35,
  });

  const bikeMaterial = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.38,
    metalness: 0.65,
  });

  const cartMaterial = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.82,
    metalness: 0.08,
  });

  const cartBulbMaterial = new THREE.MeshStandardMaterial({
    color: 0xfff0c2,
    emissive: new THREE.Color(0xffaa3b),
    emissiveIntensity: 3.2,
    roughness: 0.2,
    metalness: 0.0,
    toneMapped: false,
  });

  const poleMaterial = new THREE.MeshStandardMaterial({
    color: 0x8e8a82,
    roughness: 0.9,
    metalness: 0.05,
  });

  const tankMaterial = new THREE.MeshStandardMaterial({
    color: 0x262c34,
    roughness: 0.62,
    metalness: 0.18,
  });

  const barrierMaterial = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.86,
    metalness: 0.06,
  });

  const stallMaterial = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.78,
    metalness: 0.04,
  });

  const busStopMaterial = new THREE.MeshStandardMaterial({
    color: 0x3b6594,
    roughness: 0.38,
    metalness: 0.6,
  });

  const rockMaterial = new THREE.MeshStandardMaterial({
    color: 0x7e6d5d,
    roughness: 0.95,
    metalness: 0.02,
  });

  const acMaterial = new THREE.MeshStandardMaterial({
    color: 0xd9d7d0,
    roughness: 0.55,
    metalness: 0.25,
  });

  const posterTex = makeTexture(posterCanvasCache, THREE.SRGBColorSpace, anisotropy);
  posterTex.wrapS = THREE.ClampToEdgeWrapping;
  posterTex.wrapT = THREE.ClampToEdgeWrapping;
  textures.push(posterTex);

  const posterMaterial = new THREE.MeshStandardMaterial({
    map: posterTex,
    roughness: 0.85,
    metalness: 0.0,
    side: THREE.DoubleSide,
  });

  const metroLightMaterial = new THREE.MeshStandardMaterial({
    color: 0xe6f6ff,
    emissive: new THREE.Color(0x6fd8ff),
    emissiveIntensity: 3.1,
    roughness: 0.2,
    metalness: 0.0,
    toneMapped: false,
  });

  const chunkMaterials = [
    asphaltMat,
    markingsMat,
    sidewalkMat,
    grassMat,
    stuccoMat,
    brickMat,
    roofMat,
    glassMat,
    waterMat,
    neonSignMat,
  ];

  materials.push(
    ...chunkMaterials,
    treeTrunkMaterial,
    treeFoliageMaterial,
    lampPoleMaterial,
    lampBulbMaterial,
    autoMaterial,
    bikeMaterial,
    cartMaterial,
    cartBulbMaterial,
    poleMaterial,
    tankMaterial,
    barrierMaterial,
    stallMaterial,
    busStopMaterial,
    rockMaterial,
    acMaterial,
    posterMaterial,
    metroLightMaterial
  );

  return {
    chunkMaterials,
    treeTrunkMaterial,
    treeFoliageMaterial,
    lampPoleMaterial,
    lampBulbMaterial,
    autoMaterial,
    bikeMaterial,
    cartMaterial,
    cartBulbMaterial,
    poleMaterial,
    tankMaterial,
    barrierMaterial,
    stallMaterial,
    busStopMaterial,
    rockMaterial,
    acMaterial,
    posterMaterial,
    metroLightMaterial,
    neonSignMaterial: neonSignMat,
    glassMaterial: glassMat,
    dispose: () => {
      textures.forEach((t) => t.dispose());
      materials.forEach((m) => m.dispose());
    },
  };
}
