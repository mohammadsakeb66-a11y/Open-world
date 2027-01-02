import * as THREE from "three";
import { GLTFLoader, type GLTF } from "three/examples/jsm/loaders/GLTFLoader.js";
import { SkeletonUtils } from "three-stdlib";
import { seededRng, type CharacterRole } from "@/lib/characterTextures";

export interface CharacterRig {
  root: THREE.Group;
  update: (dt: number, speed: number, chasing?: boolean) => void;
  dispose: () => void;
}

const MODEL_URL = "/models/player.glb";

// Distinct Delhi civilian palette tinted procedurally onto Soldier.glb's UV-mapped albedo
const CIVILIAN_TINTS = [
  { body: "#2f7fb8", visor: "#202834" }, // cobalt denim / kurta blue
  { body: "#d97a32", visor: "#32241c" }, // saffron marigold
  { body: "#3c8552", visor: "#1e2a22" }, // sage campus green
  { body: "#a83848", visor: "#2e1c20" }, // maroon
  { body: "#7a52a3", visor: "#251e30" }, // plum hoodie
  { body: "#c49d3b", visor: "#2f281a" }, // mustard ochre
  { body: "#5b6c7d", visor: "#1c2228" }, // slate charcoal
  { body: "#c7bdb0", visor: "#2e2822" }, // cotton cream
  { body: "#2e8b82", visor: "#192c2a" }, // teal
  { body: "#8c4a38", visor: "#2c1e1a" }, // terracotta
] as const;

// Subtle variation across uniformed Delhi Police khaki (#c2a46d base)
const POLICE_KHAKI_TINTS = [
  "#c2a46d",
  "#b89960",
  "#ccb078",
  "#ad8e56",
] as const;

let cachedGltfPromise: Promise<GLTF> | null = null;
let loadedGltf: GLTF | null = null;
let idleClip: THREE.AnimationClip | null = null;
let walkClip: THREE.AnimationClip | null = null;
let runClip: THREE.AnimationClip | null = null;

// Cache procedural composited canvas textures per role+variant so mobile VRAM stays minimal
const tintedBodyTexCache = new Map<string, THREE.CanvasTexture>();

/**
 * Composites a procedural tint overlay directly onto Soldier.glb's original UV-mapped
 * body albedo texture so organic fabric folds, boots, and seams remain crisp while
 * protagonist, civilians, and Delhi Police officers each read distinctly.
 */
function createTintedBodyTexture(
  sourceTex: THREE.Texture | null,
  cacheKey: string,
  tintHex: string,
  accentHex?: string
): THREE.CanvasTexture | null {
  const existing = tintedBodyTexCache.get(cacheKey);
  if (existing) return existing;

  const img = sourceTex?.image as (CanvasImageSource & { width?: number; height?: number }) | undefined;
  if (!img || typeof document === "undefined") return null;

  const size = 256;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;

  // Brighten Soldier.glb's dark tactical base albedo before tinting so characters pop clearly in golden-hour shadows
  ctx.filter = "brightness(1.9) contrast(1.05) saturate(0.25)";
  ctx.drawImage(img, 0, 0, size, size);
  ctx.filter = "none";

  // Soft multiply preserves baked fabric folds/seams without crushing shadows to black
  ctx.globalCompositeOperation = "multiply";
  ctx.globalAlpha = 0.62;
  ctx.fillStyle = tintHex;
  ctx.fillRect(0, 0, size, size);

  // Clean color wash makes khaki police, saffron/teal/cream civilians & cobalt protagonist vividly readable
  ctx.globalCompositeOperation = "source-atop";
  ctx.globalAlpha = 0.48;
  ctx.fillStyle = tintHex;
  ctx.fillRect(0, 0, size, size);

  // Optional crisp accent band (protagonist saffron/gold highlight or police navy belt stripe)
  if (accentHex) {
    ctx.globalCompositeOperation = "source-atop";
    ctx.globalAlpha = 0.55;
    ctx.fillStyle = accentHex;
    ctx.fillRect(0, size * 0.44, size, size * 0.14);
  }

  ctx.globalAlpha = 1.0;
  ctx.globalCompositeOperation = "source-over";

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.flipY = sourceTex?.flipY ?? false;
  tex.needsUpdate = true;
  tintedBodyTexCache.set(cacheKey, tex);
  return tex;
}

/**
 * Loads and caches Three.js's official rigged Soldier.glb (/models/player.glb)
 * containing real organic human anatomy + Idle/Walk/Run skeletal animation clips.
 */
export function loadCharacterModel(): Promise<GLTF> {
  if (cachedGltfPromise) return cachedGltfPromise;
  const loader = new GLTFLoader();
  cachedGltfPromise = loader.loadAsync(MODEL_URL).then((gltf) => {
    loadedGltf = gltf;
    idleClip =
      THREE.AnimationClip.findByName(gltf.animations, "Idle") ??
      gltf.animations[0] ??
      null;
    walkClip =
      THREE.AnimationClip.findByName(gltf.animations, "Walk") ??
      idleClip;
    runClip =
      THREE.AnimationClip.findByName(gltf.animations, "Run") ??
      walkClip;

    // Inspect base mesh defaults cleanly
    gltf.scene.traverse((obj) => {
      if ((obj as THREE.Mesh).isMesh) {
        const mesh = obj as THREE.Mesh;
        mesh.frustumCulled = false;
      }
    });
    return gltf;
  });
  return cachedGltfPromise;
}

function createRigFromGltf(seed: number, role: CharacterRole, isMobile: boolean): CharacterRig {
  if (!loadedGltf) {
    throw new Error("Character GLB model not loaded yet. Call loadCharacterModel() first.");
  }

  // Clone the real skeletal hierarchy independently using SkeletonUtils from three-stdlib
  const cloned = SkeletonUtils.clone(loadedGltf.scene) as THREE.Group;
  const ownedMats: THREE.Material[] = [];

  // Scale slightly so protagonist feels crisp, civilians have natural height variation
  let scale = 1.04;
  let bodyTint = "#2b67b5";
  let accentTint: string | undefined = "#f5a433";
  let visorColor = "#ffaa33";
  let cacheKey = "player:0";

  if (role === "civilian") {
    const r = seededRng(seed * 173 + 29);
    const pal = CIVILIAN_TINTS[seed % CIVILIAN_TINTS.length];
    scale = 0.96 + r() * 0.11;
    bodyTint = pal.body;
    accentTint = undefined;
    visorColor = pal.visor;
    cacheKey = `civ:${seed % CIVILIAN_TINTS.length}`;
  } else if (role === "police") {
    const khaki = POLICE_KHAKI_TINTS[seed % POLICE_KHAKI_TINTS.length];
    scale = 1.03;
    bodyTint = khaki;
    accentTint = "#1b365d"; // subtle Delhi Police navy stripe
    visorColor = "#142240"; // dark aviator/beret tone
    cacheKey = `police:${seed % POLICE_KHAKI_TINTS.length}`;
  }

  cloned.scale.setScalar(scale);

  // Apply procedural outfit/police tint textures onto cloned SkinnedMesh materials
  cloned.traverse((obj) => {
    if (!(obj as THREE.Mesh).isMesh) return;
    const mesh = obj as THREE.Mesh;
    const origMat = mesh.material as THREE.MeshStandardMaterial;
    const isVisor = mesh.name.toLowerCase().includes("visor") || origMat?.name?.toLowerCase().includes("visor");

    // On mobile, only body casts shadows (visor is tiny and invisible in shadow map)
    mesh.castShadow = !isVisor && (!isMobile || role === "player" || role === "police");
    mesh.receiveShadow = !isVisor;
    mesh.frustumCulled = true;

    const clonedMat = origMat.clone();
    if (isVisor) {
      clonedMat.color.set(visorColor);
      clonedMat.metalness = role === "police" ? 0.85 : 0.45;
      clonedMat.roughness = role === "police" ? 0.18 : 0.35;
      if (role === "player") {
        clonedMat.emissive.set("#f59e0b");
        clonedMat.emissiveIntensity = 0.65;
      }
    } else {
      const tintedTex = createTintedBodyTexture(origMat.map, cacheKey, bodyTint, accentTint);
      if (tintedTex) {
        clonedMat.map = tintedTex;
        clonedMat.color.set(role === "police" ? "#fff6e2" : "#ffffff");
      } else {
        clonedMat.color.set(bodyTint);
      }
      // Gentle neutral ambient fill preserves 3D folds & specular highlights without washing out colors
      clonedMat.emissive.set("#6b635a");
      clonedMat.emissiveIntensity = role === "player" ? 0.14 : role === "police" ? 0.10 : 0.08;
      clonedMat.roughness = role === "police" ? 0.62 : 0.68;
      clonedMat.metalness = role === "player" ? 0.22 : 0.10;
    }
    mesh.material = clonedMat;
    ownedMats.push(clonedMat);
  });

  // Set up real skeletal AnimationMixer blending Idle / Walk / Run smoothly
  const mixer = new THREE.AnimationMixer(cloned);
  const idleAction = idleClip ? mixer.clipAction(idleClip) : null;
  const walkAction = walkClip ? mixer.clipAction(walkClip) : null;
  const runAction = runClip ? mixer.clipAction(runClip) : null;

  idleAction?.play();
  walkAction?.play();
  runAction?.play();

  let idleWeight = 1;
  let walkWeight = 0;
  let runWeight = 0;
  let currentState: "idle" | "walk" | "run" = "idle";

  const applyWeights = () => {
    if (idleAction) idleAction.setEffectiveWeight(idleWeight);
    if (walkAction) walkAction.setEffectiveWeight(walkWeight);
    if (runAction) runAction.setEffectiveWeight(runWeight);
  };
  applyWeights();

  // Offset initial animation phase per NPC so crowds never march in unison
  if (seed > 0) {
    mixer.update(seededRng(seed * 97)() * 1.4);
  }

  return {
    root: cloned,
    update: (dt: number, speed: number, chasing = false) => {
      const targetState: "idle" | "walk" | "run" =
        speed < 0.35 ? "idle" : chasing || speed >= 5.2 ? "run" : "walk";
      currentState = targetState;

      const targetIdle = currentState === "idle" ? 1 : 0;
      const targetWalk = currentState === "walk" ? 1 : 0;
      const targetRun = currentState === "run" ? 1 : 0;
      const blend = Math.min(1, dt * 8.5);

      idleWeight += (targetIdle - idleWeight) * blend;
      walkWeight += (targetWalk - walkWeight) * blend;
      runWeight += (targetRun - runWeight) * blend;
      applyWeights();

      if (walkAction && currentState === "walk") {
        walkAction.timeScale = Math.max(0.75, Math.min(1.5, speed / 3.2));
      }
      if (runAction && currentState === "run") {
        runAction.timeScale = Math.max(0.85, Math.min(1.45, speed / 7.2));
      }
      mixer.update(dt);
    },
    dispose: () => {
      mixer.stopAllAction();
      mixer.uncacheRoot(cloned);
      ownedMats.forEach((m) => m.dispose());
    },
  };
}

/** Real rigged Soldier.glb protagonist with cobalt-navy & glowing amber accents. */
export function createProtagonistRig(isMobile = false): CharacterRig {
  return createRigFromGltf(0, "player", isMobile);
}

/** Varied campus student / Delhi local cloned from Soldier.glb via SkeletonUtils. */
export function createCivilianRig(seedId: number, isMobile = false): CharacterRig {
  return createRigFromGltf(seedId + 1, "civilian", isMobile);
}

/** Uniformed Delhi Police officer cloned from Soldier.glb with khaki tint & navy visor. */
export function createPoliceOfficerRig(officerId: number, isMobile = false): CharacterRig {
  return createRigFromGltf(officerId + 1, "police", isMobile);
}
