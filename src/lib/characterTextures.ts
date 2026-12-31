import * as THREE from "three";

export type CharacterRole = "player" | "civilian" | "police";

// Natural varied South Asian skin tone palette
export const SKIN_TONES = [
  "#e0b18a",
  "#d4a078",
  "#c68d63",
  "#b57b52",
  "#9e653f",
  "#845232",
] as const;

const HAIR_TONES = [
  "#14110f",
  "#1f1a16",
  "#2b211a",
  "#332822",
  "#4c4946", // salt-and-pepper for older police inspectors
] as const;

const PANTS_TONES = [
  "#1f2937", // dark denim
  "#2d3a4f", // faded blue jeans
  "#3a352f", // olive charcoal cargo
  "#5a4e3f", // khaki chino
  "#242428", // black trousers
  "#4b3e33", // brown corduroy
] as const;

const KURTA_PALETTE = [
  "#e8dfd1", // off-white cotton
  "#d96a2b", // marigold saffron
  "#2b6f8a", // indigo teal
  "#9b2d3b", // maroon
  "#3f7349", // sage green
  "#c9992e", // mustard
] as const;

const TEE_PALETTE = [
  "#0284c7",
  "#be123c",
  "#15803d",
  "#6d28d9",
  "#d97706",
  "#334155",
  "#e5e7eb",
  "#0f766e",
] as const;

/** Deterministic seeded PRNG (mulberry32). */
export function seededRng(seed: number): () => number {
  let t = (Math.floor(seed) + 0x6d2b79f5) | 0;
  return () => {
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function getSkinTone(seed: number, role: CharacterRole): string {
  if (role === "player") return "#c99268";
  const r = seededRng(seed * 131 + (role === "police" ? 911 : 17));
  return SKIN_TONES[Math.floor(r() * SKIN_TONES.length)];
}

export function getHairTone(seed: number, role: CharacterRole): string {
  if (role === "player") return "#171310";
  const r = seededRng(seed * 257 + (role === "police" ? 503 : 41));
  if (role === "police" && r() < 0.25) return HAIR_TONES[4];
  return HAIR_TONES[Math.floor(r() * 4)];
}

export function getPantsTone(seed: number, role: CharacterRole): string {
  if (role === "player") return "#1b2434"; // fitted dark indigo cargo/denim
  if (role === "police") return "#b0925c"; // slightly darker khaki trousers
  const r = seededRng(seed * 313 + 79);
  return PANTS_TONES[Math.floor(r() * PANTS_TONES.length)];
}

export function shouldHaveBackpack(seed: number, role: CharacterRole): boolean {
  if (role === "player") return true;
  if (role === "police") return false;
  return seededRng(seed * 97 + 13)() < 0.44;
}

export function getBackpackColor(seed: number, role: CharacterRole): string {
  if (role === "player") return "#c94b2b"; // signature terracotta-red campus pack
  const colors = ["#263b5a", "#3f4a3c", "#6c3430", "#4b3c58", "#2d2f34", "#916b2d"];
  return colors[Math.floor(seededRng(seed * 199 + 5)() * colors.length)];
}

export function getPoliceHeadgear(seed: number): "cap" | "beret" {
  return seededRng(seed * 73 + 29)() < 0.62 ? "cap" : "beret";
}

// Module-level caches prevent React StrictMode & cloning from regenerating canvases
const faceTexCache = new Map<string, THREE.CanvasTexture>();
const outfitTexCache = new Map<string, THREE.CanvasTexture>();

function makeCanvasTexture(draw: (ctx: CanvasRenderingContext2D, size: number) => void): THREE.CanvasTexture {
  const size = 128;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d");
  if (ctx) {
    draw(ctx, size);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 2;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Generates (or retrieves from cache) a procedural 128x128 face texture
 * with distinct eyebrows, eyes, glasses/aviators, mustaches, beards, age lines & hairlines.
 */
export function getFaceTexture(seed: number, role: CharacterRole): THREE.CanvasTexture {
  const key = `${role}:${seed}`;
  const cached = faceTexCache.get(key);
  if (cached) return cached;

  const skin = getSkinTone(seed, role);
  const hair = getHairTone(seed, role);
  const r = seededRng(seed * 419 + (role === "police" ? 733 : role === "player" ? 7 : 53));

  const tex = makeCanvasTexture((ctx, s) => {
    // Base skin fill with subtle warm-cool shading gradient
    ctx.fillStyle = skin;
    ctx.fillRect(0, 0, s, s);

    const shade = ctx.createLinearGradient(0, 0, 0, s);
    shade.addColorStop(0, "rgba(0,0,0,0.08)");
    shade.addColorStop(0.35, "rgba(255,235,210,0.08)");
    shade.addColorStop(1, "rgba(35,16,8,0.18)");
    ctx.fillStyle = shade;
    ctx.fillRect(0, 0, s, s);

    // Subtle cheek blush/warmth
    ctx.fillStyle = "rgba(180, 72, 54, 0.10)";
    ctx.beginPath();
    ctx.arc(32, 74, 14, 0, Math.PI * 2);
    ctx.arc(96, 74, 14, 0, Math.PI * 2);
    ctx.fill();

    // Hairline + sideburns
    ctx.fillStyle = hair;
    ctx.fillRect(0, 0, s, role === "police" ? 16 : 22);
    ctx.fillRect(0, 14, 9, role === "police" ? 36 : 44);
    ctx.fillRect(s - 9, 14, 9, role === "police" ? 36 : 44);
    if (role === "player") {
      // Signature modern swept fringe
      ctx.beginPath();
      ctx.moveTo(0, 20);
      ctx.lineTo(42, 30);
      ctx.lineTo(92, 18);
      ctx.lineTo(s, 26);
      ctx.lineTo(s, 0);
      ctx.lineTo(0, 0);
      ctx.closePath();
      ctx.fill();
    }

    // Age lines for senior Delhi Police officers
    const isOlder = role === "police" && r() < 0.55;
    if (isOlder) {
      ctx.strokeStyle = "rgba(45, 24, 12, 0.28)";
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(34, 28);
      ctx.quadraticCurveTo(64, 25, 94, 28);
      ctx.moveTo(42, 36);
      ctx.quadraticCurveTo(64, 34, 86, 36);
      // Laugh / frown lines around mouth
      ctx.moveTo(38, 86);
      ctx.quadraticCurveTo(32, 96, 36, 104);
      ctx.moveTo(90, 86);
      ctx.quadraticCurveTo(96, 96, 92, 104);
      ctx.stroke();
    }

    // Eyebrows (varied thickness & angle)
    const browThick = role === "police" ? 7 : 4 + Math.floor(r() * 3.5);
    const browTilt = role === "police" ? 3 : (r() - 0.5) * 6;
    ctx.strokeStyle = hair;
    ctx.lineWidth = browThick;
    ctx.lineCap = "round";
    ctx.beginPath();
    ctx.moveTo(26, 44 - browTilt * 0.5);
    ctx.lineTo(52, 44 + browTilt * 0.5);
    ctx.moveTo(76, 44 + browTilt * 0.5);
    ctx.lineTo(102, 44 - browTilt * 0.5);
    ctx.stroke();

    // Eyes
    ctx.fillStyle = "#f4f1ea";
    ctx.fillRect(28, 52, 22, 12);
    ctx.fillRect(78, 52, 22, 12);
    ctx.fillStyle = "#1d140e";
    ctx.fillRect(35, 53, 9, 10);
    ctx.fillRect(85, 53, 9, 10);
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(37, 54, 3, 3);
    ctx.fillRect(87, 54, 3, 3);

    // Eyewear: Aviators on many police officers, glasses on some civilians
    const eyewearRoll = r();
    if (role === "police" && eyewearRoll < 0.52) {
      // Classic metallic aviator sunglasses
      ctx.fillStyle = "rgba(16, 22, 32, 0.90)";
      ctx.strokeStyle = "#d4b468";
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.roundRect(22, 49, 34, 21, [4, 4, 12, 12]);
      ctx.roundRect(72, 49, 34, 21, [4, 4, 12, 12]);
      ctx.fill();
      ctx.stroke();
      // Bridge bar
      ctx.beginPath();
      ctx.moveTo(56, 53);
      ctx.lineTo(72, 53);
      ctx.moveTo(10, 52);
      ctx.lineTo(22, 52);
      ctx.moveTo(106, 52);
      ctx.lineTo(118, 52);
      ctx.stroke();
      // Diagonal glare highlight
      ctx.fillStyle = "rgba(255,255,255,0.28)";
      ctx.fillRect(27, 53, 10, 4);
      ctx.fillRect(77, 53, 10, 4);
    } else if (role === "civilian" && eyewearRoll < 0.30) {
      // Campus reading glasses
      ctx.strokeStyle = r() < 0.5 ? "#1c1c20" : "#5a3d28";
      ctx.lineWidth = 3;
      ctx.fillStyle = "rgba(180, 220, 255, 0.16)";
      ctx.fillRect(24, 49, 30, 18);
      ctx.strokeRect(24, 49, 30, 18);
      ctx.fillRect(74, 49, 30, 18);
      ctx.strokeRect(74, 49, 30, 18);
      ctx.beginPath();
      ctx.moveTo(54, 57);
      ctx.lineTo(74, 57);
      ctx.stroke();
    }

    // Nose bridge & soft shadow
    ctx.fillStyle = "rgba(50, 22, 10, 0.22)";
    ctx.fillRect(61, 56, 6, 20);
    ctx.fillRect(54, 74, 20, 5);

    // Beard / Mustache styling
    const facialRoll = r();
    if (role === "police") {
      // Signature Delhi Police mustaches on ~75% of officers
      if (facialRoll < 0.78) {
        ctx.fillStyle = hair;
        const style = facialRoll < 0.38 ? "handlebar" : "chevron";
        if (style === "handlebar") {
          ctx.beginPath();
          ctx.moveTo(36, 91);
          ctx.quadraticCurveTo(64, 79, 92, 91);
          ctx.quadraticCurveTo(64, 91, 36, 91);
          ctx.fill();
          ctx.strokeStyle = hair;
          ctx.lineWidth = 5;
          ctx.beginPath();
          ctx.moveTo(42, 88);
          ctx.quadraticCurveTo(32, 92, 29, 86);
          ctx.moveTo(86, 88);
          ctx.quadraticCurveTo(96, 92, 99, 86);
          ctx.stroke();
        } else {
          ctx.fillRect(42, 83, 44, 9);
          ctx.fillRect(38, 86, 52, 5);
        }
      }
    } else if (role === "player") {
      // Clean trimmed stubble for iconic protagonist jawline
      ctx.fillStyle = "rgba(22, 16, 12, 0.22)";
      ctx.fillRect(28, 92, 72, 28);
      ctx.fillRect(14, 78, 12, 34);
      ctx.fillRect(102, 78, 12, 34);
    } else if (facialRoll < 0.34) {
      // Full trimmed beard
      ctx.fillStyle = hair;
      ctx.beginPath();
      ctx.roundRect(22, 88, 84, 34, [4, 4, 16, 16]);
      ctx.fill();
      ctx.fillStyle = skin;
      ctx.fillRect(48, 94, 32, 10);
    } else if (facialRoll < 0.56) {
      // Classic mustache
      ctx.fillStyle = hair;
      ctx.fillRect(42, 83, 44, 8);
    }

    // Mouth
    ctx.strokeStyle = "#5c2a24";
    ctx.lineWidth = 4;
    ctx.lineCap = "round";
    ctx.beginPath();
    if (role === "player") {
      // Subtle confident smirk
      ctx.moveTo(48, 98);
      ctx.quadraticCurveTo(66, 102, 80, 95);
    } else if (role === "police") {
      // Firm straight expression
      ctx.moveTo(48, 98);
      ctx.lineTo(80, 98);
    } else if (r() < 0.5) {
      ctx.moveTo(48, 96);
      ctx.quadraticCurveTo(64, 105, 80, 96);
    } else {
      ctx.moveTo(49, 98);
      ctx.lineTo(79, 98);
    }
    ctx.stroke();
  });

  faceTexCache.set(key, tex);
  return tex;
}

/**
 * Generates (or retrieves from cache) a procedural 128x128 torso outfit texture.
 * - player: Open navy graphic hoodie/overshirt over saffron tee with "DU" emblem
 * - civilian: Varied Indian kurtas, campus tees, checkered overshirts, and hoodies
 * - police: Matching khaki Delhi Police uniform (#c2a46d) with pockets, badge, epaulets & belt
 */
export function getOutfitTexture(seed: number, role: CharacterRole): THREE.CanvasTexture {
  const key = `${role}:${seed}`;
  const cached = outfitTexCache.get(key);
  if (cached) return cached;

  const r = seededRng(seed * 613 + (role === "police" ? 307 : role === "player" ? 11 : 83));

  const tex = makeCanvasTexture((ctx, s) => {
    if (role === "player") {
      // Iconic protagonist: Indigo-charcoal open zip hoodie over warm saffron-gold graphic tee
      ctx.fillStyle = "#193b63";
      ctx.fillRect(0, 0, s, s);

      // Side shading / fabric seams
      ctx.fillStyle = "#122a47";
      ctx.fillRect(0, 0, 12, s);
      ctx.fillRect(s - 12, 0, 12, s);

      // White/saffron inner graphic tee panel
      ctx.fillStyle = "#e8922b";
      ctx.fillRect(42, 0, 44, s);

      // Bold dark graphic stripe + "DU" campus emblem
      ctx.fillStyle = "#161a22";
      ctx.fillRect(46, 26, 36, 26);
      ctx.fillStyle = "#f9f1de";
      ctx.font = "bold 20px sans-serif";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText("DU", 64, 40);

      // Hoodie zip lapels & drawstrings
      ctx.fillStyle = "#2b5b92";
      ctx.fillRect(36, 0, 7, s);
      ctx.fillRect(85, 0, 7, s);
      ctx.strokeStyle = "#f1e8d6";
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(41, 4);
      ctx.lineTo(41, 46);
      ctx.moveTo(87, 4);
      ctx.lineTo(87, 46);
      ctx.stroke();

      // Subtle orange trim cuff along hem
      ctx.fillStyle = "#e8922b";
      ctx.fillRect(0, s - 10, s, 10);
      // Dark waist belt
      ctx.fillStyle = "#1d1815";
      ctx.fillRect(0, s - 22, s, 9);
      ctx.fillStyle = "#d9b45d";
      ctx.fillRect(56, s - 22, 16, 9);
      return;
    }

    if (role === "police") {
      // Authentic Delhi Police Khaki Uniform (#c2a46d)
      ctx.fillStyle = "#c2a46d";
      ctx.fillRect(0, 0, s, s);

      // Subtle uniform weave & shadow edges
      ctx.fillStyle = "rgba(70, 52, 24, 0.14)";
      ctx.fillRect(0, 0, 10, s);
      ctx.fillRect(s - 10, 0, 10, s);

      // Collar V & dark undershirt
      ctx.fillStyle = "#3c3222";
      ctx.beginPath();
      ctx.moveTo(46, 0);
      ctx.lineTo(64, 22);
      ctx.lineTo(82, 0);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = "#ab8d57";
      ctx.beginPath();
      ctx.moveTo(34, 0);
      ctx.lineTo(64, 24);
      ctx.lineTo(52, 0);
      ctx.moveTo(94, 0);
      ctx.lineTo(64, 24);
      ctx.lineTo(76, 0);
      ctx.fill();

      // Center button placket
      ctx.fillStyle = "#9d7e4a";
      ctx.fillRect(61, 20, 6, s - 42);
      ctx.fillStyle = "#d6b963";
      for (let by = 28; by <= 82; by += 16) {
        ctx.beginPath();
        ctx.arc(64, by, 2.5, 0, Math.PI * 2);
        ctx.fill();
      }

      // Shoulder epaulets with brass rank pips
      ctx.fillStyle = "#8a6d3f";
      ctx.fillRect(4, 2, 28, 10);
      ctx.fillRect(s - 32, 2, 28, 10);
      ctx.fillStyle = "#f2c94c";
      const pips = r() < 0.5 ? 2 : 3;
      for (let p = 0; p < pips; p++) {
        ctx.fillRect(10 + p * 7, 5, 4, 4);
        ctx.fillRect(s - 28 + p * 7, 5, 4, 4);
      }

      // Red/navy lanyard cord descending to left chest pocket
      ctx.strokeStyle = "#b3242b";
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(22, 10);
      ctx.quadraticCurveTo(32, 28, 34, 38);
      ctx.stroke();

      // Buttoned chest pockets
      ctx.strokeStyle = "#80663c";
      ctx.lineWidth = 2;
      ctx.fillStyle = "#b89962";
      ctx.fillRect(18, 36, 30, 26);
      ctx.strokeRect(18, 36, 30, 26);
      ctx.fillRect(18, 36, 30, 9);
      ctx.strokeRect(18, 36, 30, 9);
      ctx.fillRect(80, 36, 30, 26);
      ctx.strokeRect(80, 36, 30, 26);
      ctx.fillRect(80, 36, 30, 9);
      ctx.strokeRect(80, 36, 30, 9);

      // Nameplate & "DP" metallic shield badge
      ctx.fillStyle = "#182338";
      ctx.fillRect(81, 25, 28, 8);
      ctx.fillStyle = "#f5d77a";
      ctx.font = "bold 7px sans-serif";
      ctx.textAlign = "center";
      ctx.fillText("POLICE", 95, 31);

      ctx.fillStyle = "#d9b448";
      ctx.beginPath();
      ctx.arc(33, 27, 6, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = "#1b365d";
      ctx.font = "bold 6px sans-serif";
      ctx.fillText("DP", 33, 29);

      // Dark brown/black utility belt with brass buckle & radio pouch
      ctx.fillStyle = "#2b2016";
      ctx.fillRect(0, s - 28, s, 16);
      ctx.fillStyle = "#e0be59";
      ctx.fillRect(54, s - 26, 20, 12);
      ctx.fillStyle = "#2b2016";
      ctx.fillRect(58, s - 23, 12, 6);
      // Holster / radio pouches
      ctx.fillStyle = "#1b140e";
      ctx.fillRect(14, s - 31, 18, 22);
      ctx.fillRect(96, s - 30, 16, 18);
      return;
    }

    // Civilian varied outfits: 0 = Kurta, 1 = Campus Tee, 2 = Plaid Overshirt, 3 = Hoodie
    const style = Math.floor(r() * 4);
    if (style === 0) {
      // Indian Kurta with embroidered Nehru collar & placket
      const base = KURTA_PALETTE[Math.floor(r() * KURTA_PALETTE.length)];
      ctx.fillStyle = base;
      ctx.fillRect(0, 0, s, s);
      ctx.fillStyle = "rgba(0,0,0,0.08)";
      ctx.fillRect(0, 0, 10, s);
      ctx.fillRect(s - 10, 0, 10, s);

      // Gold/cream neckline trim
      ctx.fillStyle = "rgba(245, 222, 160, 0.85)";
      ctx.fillRect(54, 0, 20, 44);
      ctx.fillStyle = "rgba(35, 22, 12, 0.25)";
      ctx.fillRect(62, 0, 4, 44);
      ctx.fillStyle = "#f7eed2";
      for (let by = 12; by <= 38; by += 9) {
        ctx.beginPath();
        ctx.arc(64, by, 2.2, 0, Math.PI * 2);
        ctx.fill();
      }
      // Subtle lower border trim
      ctx.fillStyle = "rgba(245, 222, 160, 0.45)";
      ctx.fillRect(0, s - 12, s, 6);
    } else if (style === 1) {
      // Graphic Campus T-shirt
      const base = TEE_PALETTE[Math.floor(r() * TEE_PALETTE.length)];
      ctx.fillStyle = base;
      ctx.fillRect(0, 0, s, s);
      // Crew neck ring
      ctx.fillStyle = "rgba(0,0,0,0.22)";
      ctx.beginPath();
      ctx.arc(64, 0, 22, 0, Math.PI);
      ctx.fill();
      // Stripes or bold chest graphic
      const graphic = r();
      if (graphic < 0.5) {
        ctx.fillStyle = "rgba(255,255,255,0.82)";
        ctx.fillRect(0, 38, s, 14);
        ctx.fillStyle = "rgba(0,0,0,0.28)";
        ctx.fillRect(0, 56, s, 7);
      } else {
        ctx.fillStyle = "rgba(255,244,214,0.86)";
        ctx.fillRect(28, 30, 72, 24);
        ctx.fillStyle = base;
        ctx.font = "bold 14px sans-serif";
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        const labels = ["DELHI", "NORTH", "NC'26", "CHAI"];
        ctx.fillText(labels[Math.floor(r() * labels.length)], 64, 43);
      }
    } else if (style === 2) {
      // Checkered/Plaid Indian casual shirt
      const base = TEE_PALETTE[Math.floor(r() * TEE_PALETTE.length)];
      ctx.fillStyle = base;
      ctx.fillRect(0, 0, s, s);
      ctx.fillStyle = "rgba(255,255,255,0.18)";
      for (let x = 0; x < s; x += 18) ctx.fillRect(x, 0, 6, s);
      for (let y = 0; y < s; y += 18) ctx.fillRect(0, y, s, 6);
      ctx.fillStyle = "rgba(0,0,0,0.22)";
      ctx.fillRect(61, 0, 6, s);
      ctx.fillStyle = "#e8e8e8";
      for (let by = 18; by <= 98; by += 20) {
        ctx.fillRect(62, by, 4, 4);
      }
    } else {
      // Casual campus hoodie
      const base = TEE_PALETTE[Math.floor(r() * TEE_PALETTE.length)];
      ctx.fillStyle = base;
      ctx.fillRect(0, 0, s, s);
      // Kangaroo pocket
      ctx.fillStyle = "rgba(0,0,0,0.18)";
      ctx.beginPath();
      ctx.roundRect(26, 72, 76, 34, 8);
      ctx.fill();
      // Drawstrings
      ctx.strokeStyle = "#f2eee6";
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(50, 0);
      ctx.lineTo(50, 36);
      ctx.moveTo(78, 0);
      ctx.lineTo(78, 36);
      ctx.stroke();
      ctx.fillStyle = "rgba(0,0,0,0.24)";
      ctx.fillRect(0, s - 12, s, 12);
    }
  });

  outfitTexCache.set(key, tex);
  return tex;
}

export function getArmColor(seed: number, role: CharacterRole): string {
  if (role === "player") return "#193b63"; // indigo overshirt sleeves
  if (role === "police") return "#c2a46d"; // khaki uniform sleeves
  const r = seededRng(seed * 613 + 83);
  const style = Math.floor(r() * 4);
  if (style === 0) return KURTA_PALETTE[Math.floor(r() * KURTA_PALETTE.length)];
  return TEE_PALETTE[Math.floor(r() * TEE_PALETTE.length)];
}
