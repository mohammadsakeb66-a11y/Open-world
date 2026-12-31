"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import * as THREE from "three";
import { EffectComposer } from "three/examples/jsm/postprocessing/EffectComposer.js";
import { RenderPass } from "three/examples/jsm/postprocessing/RenderPass.js";
import { UnrealBloomPass } from "three/examples/jsm/postprocessing/UnrealBloomPass.js";
import { ShaderPass } from "three/examples/jsm/postprocessing/ShaderPass.js";
import { OutputPass } from "three/examples/jsm/postprocessing/OutputPass.js";
import { loadWorldGenWasm } from "@/lib/wasm";
import { createWorldMaterialSet } from "@/lib/proceduralTextures";
import {
  createAcUnitGeometry,
  createAutoRickshawGeometry,
  createBarrierGeometry,
  createBikeGeometry,
  createBusStopGeometry,
  createChaiCartGeometry,
  createHangingBulbGeometry,
  createLightConeGeometry,
  createMarketStallGeometry,
  createMetroLightGeometry,
  createPosterGeometry,
  createRidgeRockGeometry,
  createStreetlightBulbGeometry,
  createStreetlightPoleGeometry,
  createTreeFoliageGeometry,
  createTreeTrunkGeometry,
  createUtilityPoleGeometry,
  createWaterTankGeometry,
} from "@/lib/instancedGeometries";
import {
  CinematicColorGradeShader,
  createAtmosphereState,
  createGoldenHourSkyMaterial,
  createLightConeMaterial,
  createSunShaftMaterial,
  evaluateAtmosphere,
  GOLDEN_HOUR_SUN_DIR,
  HORIZON_HAZE_HEX,
  targetPhaseForMode,
  type TimeMode,
} from "@/lib/shaders";
import type { WasmChunkManager } from "@/wasm/world_gen";

const CHUNK_SIZE = 200;
const WORLD_SEED = 20261231;

// Generous fixed capacities for global InstancedMesh batches (1 draw call each!)
const CAPS = {
  trees: 1400,
  lights: 320,
  autos: 420,
  bikes: 520,
  carts: 220,
  poles: 180,
  tanks: 500,
  barriers: 420,
  stalls: 320,
  busStops: 80,
  rocks: 420,
  acUnits: 420,
  posters: 120,
  metroLights: 180,
};

interface SpawnPreset {
  label: string;
  x: number;
  y: number;
  z: number;
  yaw: number;
  pitch: number;
}

const ZONES: Record<string, SpawnPreset> = {
  campus: { label: "North Campus", x: 102, y: 26, z: 118, yaw: 0.42, pitch: -0.18 },
  market: { label: "Kamla Nagar", x: 252, y: 18, z: 114, yaw: 0.65, pitch: -0.14 },
  metro: { label: "Metro", x: 148, y: 24, z: -48, yaw: 0.92, pitch: -0.16 },
  ridge: { label: "Ridge & Mandi", x: -96, y: 28, z: 146, yaw: 0.35, pitch: -0.20 },
};

const INITIAL_SPAWN = ZONES.campus;

const FOLIAGE_PALETTE = [
  new THREE.Color(0x3a6935),
  new THREE.Color(0x47793a),
  new THREE.Color(0x557d36),
  new THREE.Color(0x698238),
  new THREE.Color(0x828436),
  new THREE.Color(0x9b7433),
];

const STALL_TARP_PALETTE = [
  new THREE.Color(0xd64933),
  new THREE.Color(0x2a75bb),
  new THREE.Color(0xe6a127),
  new THREE.Color(0x2e8b57),
  new THREE.Color(0xb83b70),
];

const BIKE_PALETTE = [
  new THREE.Color(0x22272e),
  new THREE.Color(0xa6312a),
  new THREE.Color(0x2a548a),
  new THREE.Color(0x7c848e),
  new THREE.Color(0xc9b48d),
];

const AUTO_PALETTE = [
  new THREE.Color(0x2d7d46), // classic Delhi CNG green
  new THREE.Color(0xe5b82e), // yellow roof accent
  new THREE.Color(0x276e3e),
];

interface ChunkCellView {
  cx: number;
  cz: number;
  isCenter: boolean;
  isNew: boolean;
}

interface HudState {
  cx: number;
  cz: number;
  x: number;
  y: number;
  z: number;
  district: string;
  loadedCount: number;
  buildings: number;
  trees: number;
  propsTotal: number;
  triangles: number;
  drawCalls: number;
  fps: number;
  lastDelta: string;
  cells: ChunkCellView[];
}

interface ChunkRawCache {
  cx: number;
  cz: number;
  positions: Float32Array[];
  normals: Float32Array[];
  uvs: Float32Array[];
  colors: Float32Array[];
  indices: Uint32Array[];
  props: Float32Array[];
  district: string;
  buildings: number;
  treeCount: number;
  triangles: number;
}

function chunkKey(cx: number, cz: number): string {
  return `${cx},${cz}`;
}

function createChunkBorderLines(): THREE.LineSegments {
  const points = [
    new THREE.Vector3(0, 0.35, 0),
    new THREE.Vector3(CHUNK_SIZE, 0.35, 0),
    new THREE.Vector3(CHUNK_SIZE, 0.35, 0),
    new THREE.Vector3(CHUNK_SIZE, 0.35, CHUNK_SIZE),
    new THREE.Vector3(CHUNK_SIZE, 0.35, CHUNK_SIZE),
    new THREE.Vector3(0, 0.35, CHUNK_SIZE),
    new THREE.Vector3(0, 0.35, CHUNK_SIZE),
    new THREE.Vector3(0, 0.35, 0),
  ];
  const geo = new THREE.BufferGeometry().setFromPoints(points);
  const mat = new THREE.LineBasicMaterial({
    color: 0xffc67d,
    transparent: true,
    opacity: 0.72,
  });
  return new THREE.LineSegments(geo, mat);
}

/** Merge a single material slot's chunk-local buffers into ONE world-space BufferGeometry (1 draw call!). */
function mergeMaterialAcrossChunks(
  chunks: Map<string, ChunkRawCache>,
  matId: number
): THREE.BufferGeometry | null {
  let totalVerts = 0;
  let totalIndices = 0;
  chunks.forEach((c) => {
    const idx = c.indices[matId];
    if (idx && idx.length > 0) {
      totalVerts += c.positions[matId].length / 3;
      totalIndices += idx.length;
    }
  });
  if (totalIndices === 0) return null;

  const posOut = new Float32Array(totalVerts * 3);
  const normOut = new Float32Array(totalVerts * 3);
  const uvOut = new Float32Array(totalVerts * 2);
  const colOut = new Float32Array(totalVerts * 3);
  const idxOut = new Uint32Array(totalIndices);

  let vOffset = 0;
  let iOffset = 0;

  chunks.forEach((c) => {
    const idx = c.indices[matId];
    if (!idx || idx.length === 0) return;
    const p = c.positions[matId];
    const n = c.normals[matId];
    const u = c.uvs[matId];
    const col = c.colors[matId];
    const ox = c.cx * CHUNK_SIZE;
    const oz = c.cz * CHUNK_SIZE;
    const vBase = vOffset * 3;
    const uvBase = vOffset * 2;
    const vCount = p.length / 3;

    for (let i = 0; i < p.length; i += 3) {
      posOut[vBase + i] = p[i] + ox;
      posOut[vBase + i + 1] = p[i + 1];
      posOut[vBase + i + 2] = p[i + 2] + oz;
    }
    normOut.set(n, vBase);
    uvOut.set(u, uvBase);
    colOut.set(col, vBase);

    for (let i = 0; i < idx.length; i++) {
      idxOut[iOffset + i] = idx[i] + vOffset;
    }

    vOffset += vCount;
    iOffset += idx.length;
  });

  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.BufferAttribute(posOut, 3));
  geo.setAttribute("normal", new THREE.BufferAttribute(normOut, 3));
  geo.setAttribute("uv", new THREE.BufferAttribute(uvOut, 2));
  geo.setAttribute("color", new THREE.BufferAttribute(colOut, 3));
  geo.setIndex(new THREE.BufferAttribute(idxOut, 1));
  geo.computeBoundingSphere();
  return geo;
}

export default function WorldCanvas() {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const showGridRef = useRef<boolean>(false);
  const bloomEnabledRef = useRef<boolean>(true);
  const timeModeRef = useRef<TimeMode>("golden");
  const gridGroupRef = useRef<THREE.Group | null>(null);
  const bloomPassRef = useRef<UnrealBloomPass | null>(null);
  const teleportFnRef = useRef<((preset: SpawnPreset) => void) | null>(null);

  const [status, setStatus] = useState<"loading" | "ready" | "error">("loading");
  const [errorMsg, setErrorMsg] = useState<string>("");
  const [showGrid, setShowGrid] = useState<boolean>(false);
  const [bloomEnabled, setBloomEnabled] = useState<boolean>(true);
  const [timeMode, setTimeMode] = useState<TimeMode>("golden");
  const [hud, setHud] = useState<HudState>({
    cx: 0,
    cz: 0,
    x: INITIAL_SPAWN.x,
    y: INITIAL_SPAWN.y,
    z: INITIAL_SPAWN.z,
    district: "North Campus Heritage",
    loadedCount: 0,
    buildings: 0,
    trees: 0,
    propsTotal: 0,
    triangles: 0,
    drawCalls: 0,
    fps: 60,
    lastDelta: "Initial 3x3",
    cells: [],
  });

  const toggleGrid = useCallback(() => {
    setShowGrid((prev) => {
      const next = !prev;
      showGridRef.current = next;
      if (gridGroupRef.current) gridGroupRef.current.visible = next;
      return next;
    });
  }, []);

  const toggleBloom = useCallback(() => {
    setBloomEnabled((prev) => {
      const next = !prev;
      bloomEnabledRef.current = next;
      if (bloomPassRef.current) bloomPassRef.current.enabled = next;
      return next;
    });
  }, []);

  const selectTimeMode = useCallback((mode: TimeMode) => {
    timeModeRef.current = mode;
    setTimeMode(mode);
  }, []);

  const jumpToZone = useCallback((zoneKey: string) => {
    const preset = ZONES[zoneKey];
    if (preset) teleportFnRef.current?.(preset);
  }, []);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    let disposed = false;
    let rafId = 0;
    let manager: WasmChunkManager | null = null;
    const tBootStart = performance.now();

    const isMobile =
      window.matchMedia("(max-width: 768px)").matches ||
      /Mobi|Android|iPhone|iPad/i.test(navigator.userAgent);

    const width = container.clientWidth;
    const height = Math.max(container.clientHeight, 1);

    const renderer = new THREE.WebGLRenderer({
      antialias: true,
      powerPreference: "high-performance",
    });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, isMobile ? 1.5 : 2));
    renderer.setSize(width, height);
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFShadowMap;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.02;
    renderer.info.autoReset = false;
    container.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    const fog = new THREE.FogExp2(HORIZON_HAZE_HEX, 0.0034);
    scene.fog = fog;

    const camera = new THREE.PerspectiveCamera(58, width / height, 0.5, 1300);
    camera.rotation.order = "YXZ";

    // Atmospheric Rayleigh + Mie scattering sky dome
    const skyGeo = new THREE.SphereGeometry(950, 32, 20);
    const skyMat = createGoldenHourSkyMaterial(GOLDEN_HOUR_SUN_DIR);
    const skyDome = new THREE.Mesh(skyGeo, skyMat);
    scene.add(skyDome);

    // Optional deferred golden-hour PMREM (skipped on software WebGL for instant startup)
    let envTarget: THREE.WebGLCubeRenderTarget | null = null;
    let pmremTimer = 0;
    const isSoftwareWebGL = (() => {
      try {
        const gl = renderer.getContext();
        const dbg = gl.getExtension("WEBGL_debug_renderer_info");
        if (!dbg) return false;
        const name = String(gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) || "");
        return /swiftshader|llvmpipe|software|mesa offscreen/i.test(name);
      } catch {
        return false;
      }
    })();

    const bakeDeferredPmrem = () => {
      if (disposed || isSoftwareWebGL) return;
      try {
        const canvas = document.createElement("canvas");
        canvas.width = 128;
        canvas.height = 64;
        const ctx = canvas.getContext("2d");
        if (!ctx) return;
        const grad = ctx.createLinearGradient(0, 0, 0, 64);
        grad.addColorStop(0.0, "#1b335c");
        grad.addColorStop(0.35, "#6b5670");
        grad.addColorStop(0.5, "#ff9e5e");
        grad.addColorStop(1.0, "#45352c");
        ctx.fillStyle = grad;
        ctx.fillRect(0, 0, 128, 64);

        const equirect = new THREE.CanvasTexture(canvas);
        equirect.mapping = THREE.EquirectangularReflectionMapping;
        equirect.colorSpace = THREE.SRGBColorSpace;
        equirect.needsUpdate = true;

        const pmrem = new THREE.PMREMGenerator(renderer);
        envTarget = pmrem.fromEquirectangular(equirect);
        scene.environment = envTarget.texture;
        equirect.dispose();
        pmrem.dispose();
      } catch {
        // Non-fatal
      }
    };

    // Dynamic lighting rig updated smoothly every frame from AtmosphereState
    const hemiLight = new THREE.HemisphereLight(0x8a7fa6, 0x7c4f31, 0.72);
    scene.add(hemiLight);

    const shadowMapSize = isMobile ? 1024 : 2048;
    const shadowHalf = isMobile ? 140 : 185;
    const sunLight = new THREE.DirectionalLight(0xffa652, 2.95);
    sunLight.castShadow = true;
    sunLight.shadow.mapSize.set(shadowMapSize, shadowMapSize);
    sunLight.shadow.camera.near = 20;
    sunLight.shadow.camera.far = 560;
    sunLight.shadow.camera.left = -shadowHalf;
    sunLight.shadow.camera.right = shadowHalf;
    sunLight.shadow.camera.top = shadowHalf;
    sunLight.shadow.camera.bottom = -shadowHalf;
    sunLight.shadow.bias = -0.0004;
    sunLight.shadow.normalBias = 0.045;
    scene.add(sunLight);
    scene.add(sunLight.target);

    const fillLight = new THREE.DirectionalLight(0x6f84c2, 0.56);
    scene.add(fillLight);

    const tPbrStart = performance.now();
    const materialSet = createWorldMaterialSet(renderer, isMobile);
    const pbrMs = Math.round(performance.now() - tPbrStart);

    // Subtle atmospheric sun shafts
    const shaftGroup = new THREE.Group();
    const shaftMat = createSunShaftMaterial();
    const shaftGeo = new THREE.PlaneGeometry(58, 190);
    const shaftConfigs: Array<[number, number, number, number]> = [
      [-115, 72, -95, 0.14],
      [-148, 86, -64, -0.06],
      [-86, 68, -124, 0.22],
    ];
    for (const [sx, sy, sz, rotY] of shaftConfigs) {
      const plane = new THREE.Mesh(shaftGeo, shaftMat);
      plane.position.set(sx, sy, sz);
      plane.lookAt(0, sy * 0.12, 0);
      plane.rotateZ(0.42 + rotY);
      plane.frustumCulled = false;
      shaftGroup.add(plane);
    }
    scene.add(shaftGroup);

    // 10 Merged Static PBR Meshes (1 draw call per material across ALL 9 chunks!)
    const staticGroup = new THREE.Group();
    const mergedMeshes: Array<THREE.Mesh | null> = new Array(10).fill(null);
    scene.add(staticGroup);

    // Global InstancedMesh Batches for Delhi street-level density (< 20 draw calls total!)
    const geos = {
      trunk: createTreeTrunkGeometry(),
      foliage: createTreeFoliageGeometry(),
      lampPole: createStreetlightPoleGeometry(),
      lampBulb: createStreetlightBulbGeometry(),
      lightCone: createLightConeGeometry(),
      auto: createAutoRickshawGeometry(),
      bike: createBikeGeometry(),
      cart: createChaiCartGeometry(),
      bulb: createHangingBulbGeometry(),
      pole: createUtilityPoleGeometry(),
      tank: createWaterTankGeometry(),
      barrier: createBarrierGeometry(),
      stall: createMarketStallGeometry(),
      busStop: createBusStopGeometry(),
      rock: createRidgeRockGeometry(),
      ac: createAcUnitGeometry(),
      poster: createPosterGeometry(),
      metroLight: createMetroLightGeometry(),
    };
    const lightConeMat = createLightConeMaterial();

    const makeInst = (
      geo: THREE.BufferGeometry,
      mat: THREE.Material,
      cap: number,
      castShadow = false,
      receiveShadow = false
    ) => {
      const m = new THREE.InstancedMesh(geo, mat, cap);
      m.count = 0;
      m.castShadow = castShadow;
      m.receiveShadow = receiveShadow;
      m.frustumCulled = false;
      scene.add(m);
      return m;
    };

    const inst = {
      trunks: makeInst(geos.trunk, materialSet.treeTrunkMaterial, CAPS.trees, true, true),
      foliage: makeInst(geos.foliage, materialSet.treeFoliageMaterial, CAPS.trees, true, true),
      lampPoles: makeInst(geos.lampPole, materialSet.lampPoleMaterial, CAPS.lights, true),
      lampBulbs: makeInst(geos.lampBulb, materialSet.lampBulbMaterial, CAPS.lights),
      lightCones: makeInst(geos.lightCone, lightConeMat, CAPS.lights),
      autos: makeInst(geos.auto, materialSet.autoMaterial, CAPS.autos, true, true),
      bikes: makeInst(geos.bike, materialSet.bikeMaterial, CAPS.bikes, true),
      carts: makeInst(geos.cart, materialSet.cartMaterial, CAPS.carts, true, true),
      cartBulbs: makeInst(geos.bulb, materialSet.cartBulbMaterial, CAPS.carts + CAPS.stalls),
      poles: makeInst(geos.pole, materialSet.poleMaterial, CAPS.poles, true),
      tanks: makeInst(geos.tank, materialSet.tankMaterial, CAPS.tanks, true),
      barriers: makeInst(geos.barrier, materialSet.barrierMaterial, CAPS.barriers, false, true),
      stalls: makeInst(geos.stall, materialSet.stallMaterial, CAPS.stalls, true, true),
      busStops: makeInst(geos.busStop, materialSet.busStopMaterial, CAPS.busStops, true),
      rocks: makeInst(geos.rock, materialSet.rockMaterial, CAPS.rocks, true, true),
      acUnits: makeInst(geos.ac, materialSet.acMaterial, CAPS.acUnits),
      posters: makeInst(geos.poster, materialSet.posterMaterial, CAPS.posters),
      metroLights: makeInst(geos.metroLight, materialSet.metroLightMaterial, CAPS.metroLights),
    };
    inst.lightCones.renderOrder = 2;

    // Single batched LineSegments for sagging overhead Delhi power cables between utility poles
    const cableMat = new THREE.LineBasicMaterial({
      color: 0x1e2228,
      transparent: true,
      opacity: 0.72,
    });
    let cableLines: THREE.LineSegments | null = null;

    const gridGroup = new THREE.Group();
    gridGroup.visible = showGridRef.current;
    scene.add(gridGroup);
    gridGroupRef.current = gridGroup;
    const borderTemplate = createChunkBorderLines();
    const chunkBorders = new Map<string, THREE.LineSegments>();
    const chunkCache = new Map<string, ChunkRawCache>();

    // HDR EffectComposer post-processing pipeline
    const renderTarget = new THREE.WebGLRenderTarget(width, height, {
      type: THREE.HalfFloatType,
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
    });
    const composer = new EffectComposer(renderer, renderTarget);
    composer.addPass(new RenderPass(scene, camera));

    const bloomRes = new THREE.Vector2(
      isMobile ? Math.floor(width * 0.5) : width,
      isMobile ? Math.floor(height * 0.5) : height
    );
    const bloomPass = new UnrealBloomPass(bloomRes, 0.48, 0.36, 1.15);
    bloomPass.enabled = bloomEnabledRef.current;
    composer.addPass(bloomPass);
    bloomPassRef.current = bloomPass;

    const colorGradePass = new ShaderPass(CinematicColorGradeShader);
    composer.addPass(colorGradePass);
    composer.addPass(new OutputPass());

    // Camera state
    const pos = new THREE.Vector3(INITIAL_SPAWN.x, INITIAL_SPAWN.y, INITIAL_SPAWN.z);
    const vel = new THREE.Vector3();
    let yaw = INITIAL_SPAWN.yaw;
    let pitch = INITIAL_SPAWN.pitch;

    const syncCamera = () => {
      camera.position.copy(pos);
      camera.rotation.set(pitch, yaw, 0, "YXZ");
    };
    syncCamera();

    teleportFnRef.current = (preset: SpawnPreset) => {
      pos.set(preset.x, preset.y, preset.z);
      vel.set(0, 0, 0);
      yaw = preset.yaw;
      pitch = preset.pitch;
      syncCamera();
    };

    const keys = new Set<string>();
    let isDragging = false;
    let lastPX = 0;
    let lastPY = 0;
    let lastDeltaLabel = "Initial 3x3";
    let recentNewKeys = new Set<string>();
    let newHighlightUntil = 0;
    let lastCenterX = 0;
    let lastCenterZ = 0;
    let activeSceneCalls = 0;
    let activePropsTotal = 0;

    const onKeyDown = (e: KeyboardEvent) => {
      if (["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Space"].includes(e.code)) {
        e.preventDefault();
      }
      if (e.code === "KeyG" && !e.repeat) return toggleGrid();
      if (e.code === "KeyB" && !e.repeat) return toggleBloom();
      if (e.code === "KeyR" && !e.repeat) return teleportFnRef.current?.(INITIAL_SPAWN);
      if (e.code === "KeyT" && !e.repeat) {
        const order: TimeMode[] = ["golden", "noon", "night", "cycle"];
        const next = order[(order.indexOf(timeModeRef.current) + 1) % order.length];
        timeModeRef.current = next;
        setTimeMode(next);
        return;
      }
      keys.add(e.code);
    };
    const onKeyUp = (e: KeyboardEvent) => keys.delete(e.code);
    const onBlur = () => {
      keys.clear();
      isDragging = false;
    };
    const onPointerDown = (e: PointerEvent) => {
      isDragging = true;
      lastPX = e.clientX;
      lastPY = e.clientY;
      renderer.domElement.setPointerCapture(e.pointerId);
    };
    const onPointerMove = (e: PointerEvent) => {
      if (!isDragging) return;
      yaw -= (e.clientX - lastPX) * 0.0042;
      pitch = Math.max(-Math.PI * 0.47, Math.min(Math.PI * 0.47, pitch - (e.clientY - lastPY) * 0.0042));
      lastPX = e.clientX;
      lastPY = e.clientY;
    };
    const onPointerUp = (e: PointerEvent) => {
      isDragging = false;
      if (renderer.domElement.hasPointerCapture(e.pointerId)) {
        renderer.domElement.releasePointerCapture(e.pointerId);
      }
    };
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const fwd = new THREE.Vector3(0, 0, -1).applyEuler(camera.rotation);
      pos.addScaledVector(fwd, -e.deltaY * 0.14);
      pos.y = Math.max(2.2, Math.min(260, pos.y));
    };
    const onResize = () => {
      if (!container) return;
      const w = container.clientWidth;
      const h = Math.max(container.clientHeight, 1);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
      composer.setSize(w, h);
      bloomPass.resolution.set(isMobile ? Math.floor(w * 0.5) : w, isMobile ? Math.floor(h * 0.5) : h);
    };

    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    window.addEventListener("blur", onBlur);
    window.addEventListener("resize", onResize);
    renderer.domElement.addEventListener("pointerdown", onPointerDown);
    renderer.domElement.addEventListener("pointermove", onPointerMove);
    renderer.domElement.addEventListener("pointerup", onPointerUp);
    renderer.domElement.addEventListener("pointercancel", onPointerUp);
    renderer.domElement.addEventListener("wheel", onWheel, { passive: false });

    const dummy = new THREE.Object3D();
    const tint = new THREE.Color();

    const rebuildMergedWorld = () => {
      let staticCount = 0;
      for (let matId = 0; matId < 10; matId++) {
        const old = mergedMeshes[matId];
        if (old) {
          staticGroup.remove(old);
          old.geometry.dispose();
          mergedMeshes[matId] = null;
        }
        const mergedGeo = mergeMaterialAcrossChunks(chunkCache, matId);
        if (!mergedGeo) continue;
        const m = new THREE.Mesh(mergedGeo, materialSet.chunkMaterials[matId]);
        m.receiveShadow = matId !== 9;
        m.castShadow = matId >= 2 && matId <= 7; // buildings, pillars, viaduct & walls cast crisp shadows
        staticGroup.add(m);
        mergedMeshes[matId] = m;
        staticCount += 1;
      }

      // Rebuild all 18 global InstancedMesh batches + sagging power cable LineSegments
      let nTree = 0, nLight = 0, nAuto = 0, nBike = 0, nCart = 0, nBulb = 0;
      let nPole = 0, nTank = 0, nBar = 0, nStall = 0, nBus = 0, nRock = 0;
      let nAc = 0, nPost = 0, nMetro = 0;
      const cableVerts: number[] = [];

      chunkCache.forEach((c) => {
        const ox = c.cx * CHUNK_SIZE;
        const oz = c.cz * CHUNK_SIZE;

        // 0: Trees (stride 6)
        const tr = c.props[0];
        for (let i = 0; i < tr.length && nTree < CAPS.trees; i += 6) {
          const s = tr[i + 3];
          const ts = tr[i + 5];
          dummy.position.set(ox + tr[i], tr[i + 1], oz + tr[i + 2]);
          dummy.rotation.set(0, tr[i + 4], 0);
          dummy.scale.set(s, s * (0.92 + ts * 0.2), s);
          dummy.updateMatrix();
          inst.trunks.setMatrixAt(nTree, dummy.matrix);
          inst.foliage.setMatrixAt(nTree, dummy.matrix);
          tint.copy(FOLIAGE_PALETTE[Math.floor(ts * FOLIAGE_PALETTE.length) % FOLIAGE_PALETTE.length]);
          tint.offsetHSL((ts - 0.5) * 0.03, (ts - 0.5) * 0.08, (ts - 0.5) * 0.08);
          inst.foliage.setColorAt(nTree, tint);
          nTree++;
        }

        // 1: Streetlights + cones (stride 5)
        const sl = c.props[1];
        for (let i = 0; i < sl.length && nLight < CAPS.lights; i += 5) {
          dummy.position.set(ox + sl[i], sl[i + 1], oz + sl[i + 2]);
          dummy.rotation.set(0, Math.atan2(-sl[i + 4], sl[i + 3]), 0);
          dummy.scale.set(1, 1, 1);
          dummy.updateMatrix();
          inst.lampPoles.setMatrixAt(nLight, dummy.matrix);
          inst.lampBulbs.setMatrixAt(nLight, dummy.matrix);
          inst.lightCones.setMatrixAt(nLight, dummy.matrix);
          nLight++;
        }

        // 2: Auto-rickshaws (stride 5)
        const au = c.props[2];
        for (let i = 0; i < au.length && nAuto < CAPS.autos; i += 5) {
          dummy.position.set(ox + au[i], au[i + 1], oz + au[i + 2]);
          dummy.rotation.set(0, au[i + 3], 0);
          dummy.scale.set(1, 1, 1);
          dummy.updateMatrix();
          inst.autos.setMatrixAt(nAuto, dummy.matrix);
          inst.autos.setColorAt(nAuto, AUTO_PALETTE[Math.floor(au[i + 4] * AUTO_PALETTE.length) % AUTO_PALETTE.length]);
          nAuto++;
        }

        // 3: Parked bikes & scooters (stride 5)
        const bk = c.props[3];
        for (let i = 0; i < bk.length && nBike < CAPS.bikes; i += 5) {
          dummy.position.set(ox + bk[i], bk[i + 1], oz + bk[i + 2]);
          dummy.rotation.set(0, bk[i + 3], 0);
          dummy.scale.set(1, 1, 1);
          dummy.updateMatrix();
          inst.bikes.setMatrixAt(nBike, dummy.matrix);
          inst.bikes.setColorAt(nBike, BIKE_PALETTE[Math.floor(bk[i + 4] * BIKE_PALETTE.length) % BIKE_PALETTE.length]);
          nBike++;
        }

        // 4: Chai tapris & momo carts + hanging glowing bulbs (stride 5)
        const ct = c.props[4];
        for (let i = 0; i < ct.length && nCart < CAPS.carts; i += 5) {
          dummy.position.set(ox + ct[i], ct[i + 1], oz + ct[i + 2]);
          dummy.rotation.set(0, ct[i + 3], 0);
          dummy.scale.set(1, 1, 1);
          dummy.updateMatrix();
          inst.carts.setMatrixAt(nCart, dummy.matrix);
          tint.setHex(ct[i + 4] > 0.5 ? 0x9c6238 : 0x7b4f32);
          inst.carts.setColorAt(nCart, tint);
          nCart++;
          if (nBulb < CAPS.carts + CAPS.stalls) {
            inst.cartBulbs.setMatrixAt(nBulb++, dummy.matrix);
          }
        }

        // 5: Utility poles + sagging overhead power cables (stride 5)
        const pl = c.props[5];
        const polePts: Array<[number, number, number]> = [];
        for (let i = 0; i < pl.length && nPole < CAPS.poles; i += 5) {
          const px = ox + pl[i];
          const py = pl[i + 1];
          const pz = oz + pl[i + 2];
          dummy.position.set(px, py, pz);
          dummy.rotation.set(0, Math.atan2(-pl[i + 4], pl[i + 3]), 0);
          dummy.scale.set(1, 1, 1);
          dummy.updateMatrix();
          inst.poles.setMatrixAt(nPole++, dummy.matrix);
          polePts.push([px, py + 8.2, pz]);
        }
        // Connect pairs on same street edge with catenary sag segments
        for (let i = 0; i < polePts.length; i++) {
          for (let j = i + 1; j < polePts.length; j++) {
            const a = polePts[i];
            const b = polePts[j];
            const d = Math.hypot(a[0] - b[0], a[2] - b[2]);
            if (d > 20 && d < 66 && (Math.abs(a[0] - b[0]) < 2.0 || Math.abs(a[2] - b[2]) < 2.0)) {
              const segs = 4;
              for (let s = 0; s < segs; s++) {
                const t0 = s / segs;
                const t1 = (s + 1) / segs;
                const sag0 = -Math.sin(t0 * Math.PI) * 1.35;
                const sag1 = -Math.sin(t1 * Math.PI) * 1.35;
                cableVerts.push(
                  a[0] + (b[0] - a[0]) * t0, a[1] + sag0, a[2] + (b[2] - a[2]) * t0,
                  a[0] + (b[0] - a[0]) * t1, a[1] + sag1, a[2] + (b[2] - a[2]) * t1
                );
              }
            }
          }
        }

        // 6: Rooftop water tanks (stride 4)
        const tk = c.props[6];
        for (let i = 0; i < tk.length && nTank < CAPS.tanks; i += 4) {
          const s = tk[i + 3];
          dummy.position.set(ox + tk[i], tk[i + 1], oz + tk[i + 2]);
          dummy.rotation.set(0, 0, 0);
          dummy.scale.set(s, s, s);
          dummy.updateMatrix();
          inst.tanks.setMatrixAt(nTank++, dummy.matrix);
        }

        // 7: Jersey barriers (0) & dustbins (1) (stride 5)
        const br = c.props[7];
        for (let i = 0; i < br.length && nBar < CAPS.barriers; i += 5) {
          const isBin = br[i + 4] > 0.5;
          dummy.position.set(ox + br[i], br[i + 1], oz + br[i + 2]);
          dummy.rotation.set(0, br[i + 3], 0);
          dummy.scale.set(isBin ? 0.85 : 1, isBin ? 0.95 : 1, isBin ? 0.25 : 1);
          dummy.updateMatrix();
          inst.barriers.setMatrixAt(nBar, dummy.matrix);
          tint.setHex(isBin ? 0x2c6e49 : 0xc2bcb2);
          inst.barriers.setColorAt(nBar, tint);
          nBar++;
        }

        // 8: Sabzi Mandi colorful tarp stalls (stride 5)
        const st = c.props[8];
        for (let i = 0; i < st.length && nStall < CAPS.stalls; i += 5) {
          dummy.position.set(ox + st[i], st[i + 1], oz + st[i + 2]);
          dummy.rotation.set(0, st[i + 3], 0);
          dummy.scale.set(1, 1, 1);
          dummy.updateMatrix();
          inst.stalls.setMatrixAt(nStall, dummy.matrix);
          inst.stalls.setColorAt(nStall, STALL_TARP_PALETTE[Math.floor(st[i + 4] * STALL_TARP_PALETTE.length) % STALL_TARP_PALETTE.length]);
          nStall++;
          if (nBulb < CAPS.carts + CAPS.stalls) {
            dummy.position.y += 0.26;
            dummy.updateMatrix();
            inst.cartBulbs.setMatrixAt(nBulb++, dummy.matrix);
          }
        }

        // 9: DTC Bus stops (stride 4)
        const bs = c.props[9];
        for (let i = 0; i < bs.length && nBus < CAPS.busStops; i += 4) {
          dummy.position.set(ox + bs[i], bs[i + 1], oz + bs[i + 2]);
          dummy.rotation.set(0, bs[i + 3], 0);
          dummy.scale.set(1, 1, 1);
          dummy.updateMatrix();
          inst.busStops.setMatrixAt(nBus++, dummy.matrix);
        }

        // 10: Kamla Nehru Ridge quartzite rocks (stride 5)
        const rk = c.props[10];
        for (let i = 0; i < rk.length && nRock < CAPS.rocks; i += 5) {
          const s = rk[i + 3];
          dummy.position.set(ox + rk[i], rk[i + 1], oz + rk[i + 2]);
          dummy.rotation.set(0, rk[i + 4], 0);
          dummy.scale.set(s, s, s);
          dummy.updateMatrix();
          inst.rocks.setMatrixAt(nRock++, dummy.matrix);
        }

        // 11: Split AC compressor units (stride 5)
        const ac = c.props[11];
        for (let i = 0; i < ac.length && nAc < CAPS.acUnits; i += 5) {
          const s = ac[i + 4];
          dummy.position.set(ox + ac[i], ac[i + 1], oz + ac[i + 2]);
          dummy.rotation.set(0, ac[i + 3], 0);
          dummy.scale.set(s, s, s);
          dummy.updateMatrix();
          inst.acUnits.setMatrixAt(nAc++, dummy.matrix);
        }

        // 12: Weathered posters/graffiti decals (stride 5)
        const ps = c.props[12];
        for (let i = 0; i < ps.length && nPost < CAPS.posters; i += 5) {
          dummy.position.set(ox + ps[i], ps[i + 1], oz + ps[i + 2]);
          dummy.rotation.set(0, ps[i + 3], 0);
          dummy.scale.set(1, 1, 1);
          dummy.updateMatrix();
          inst.posters.setMatrixAt(nPost++, dummy.matrix);
        }

        // 13: Metro station platform lights (stride 5)
        const ml = c.props[13];
        for (let i = 0; i < ml.length && nMetro < CAPS.metroLights; i += 5) {
          dummy.position.set(ox + ml[i], ml[i + 1], oz + ml[i + 2]);
          dummy.rotation.set(0, ml[i + 3], 0);
          dummy.scale.set(1, 1, 1);
          dummy.updateMatrix();
          inst.metroLights.setMatrixAt(nMetro++, dummy.matrix);
        }
      });

      const counts: Array<[THREE.InstancedMesh, number]> = [
        [inst.trunks, nTree],
        [inst.foliage, nTree],
        [inst.lampPoles, nLight],
        [inst.lampBulbs, nLight],
        [inst.lightCones, nLight],
        [inst.autos, nAuto],
        [inst.bikes, nBike],
        [inst.carts, nCart],
        [inst.cartBulbs, nBulb],
        [inst.poles, nPole],
        [inst.tanks, nTank],
        [inst.barriers, nBar],
        [inst.stalls, nStall],
        [inst.busStops, nBus],
        [inst.rocks, nRock],
        [inst.acUnits, nAc],
        [inst.posters, nPost],
        [inst.metroLights, nMetro],
      ];

      let activeInstCalls = 0;
      for (const [m, count] of counts) {
        m.count = count;
        m.instanceMatrix.needsUpdate = true;
        if (m.instanceColor) m.instanceColor.needsUpdate = true;
        if (count > 0) activeInstCalls += 1;
      }

      if (cableLines) {
        scene.remove(cableLines);
        cableLines.geometry.dispose();
        cableLines = null;
      }
      if (cableVerts.length > 0) {
        const cGeo = new THREE.BufferGeometry();
        cGeo.setAttribute("position", new THREE.Float32BufferAttribute(cableVerts, 3));
        cableLines = new THREE.LineSegments(cGeo, cableMat);
        cableLines.frustumCulled = false;
        scene.add(cableLines);
        activeInstCalls += 1;
      }

      activePropsTotal = nAuto + nBike + nCart + nPole + nTank + nBar + nStall + nBus + nRock + nAc + nPost;
      activeSceneCalls = staticCount + activeInstCalls + 2; // + sky + shafts
    };

    const streamChunks = (mgr: WasmChunkManager) => {
      const delta = mgr.update(pos.x, pos.z);
      const changed = delta.changed;
      const centerX = delta.center_x;
      const centerZ = delta.center_z;
      const added = delta.added_coords;
      const removed = delta.removed_coords;
      delta.free();

      if (!changed) return;

      lastCenterX = centerX;
      lastCenterZ = centerZ;
      const matCount = mgr.material_count;

      for (let i = 0; i < removed.length; i += 2) {
        const key = chunkKey(removed[i], removed[i + 1]);
        chunkCache.delete(key);
        const border = chunkBorders.get(key);
        if (border) {
          gridGroup.remove(border);
          chunkBorders.delete(key);
        }
      }

      const newSet = new Set<string>();
      for (let i = 0; i < added.length; i += 2) {
        const ax = added[i];
        const az = added[i + 1];
        const key = chunkKey(ax, az);
        newSet.add(key);

        const positions: Float32Array[] = [];
        const normals: Float32Array[] = [];
        const uvs: Float32Array[] = [];
        const colors: Float32Array[] = [];
        const indices: Uint32Array[] = [];
        for (let m = 0; m < matCount; m++) {
          const idx = mgr.get_chunk_indices(ax, az, m);
          indices.push(idx);
          if (idx.length > 0) {
            positions.push(mgr.get_chunk_positions(ax, az, m));
            normals.push(mgr.get_chunk_normals(ax, az, m));
            uvs.push(mgr.get_chunk_uvs(ax, az, m));
            colors.push(mgr.get_chunk_colors(ax, az, m));
          } else {
            positions.push(new Float32Array(0));
            normals.push(new Float32Array(0));
            uvs.push(new Float32Array(0));
            colors.push(new Float32Array(0));
          }
        }

        const props: Float32Array[] = [];
        for (let pid = 0; pid < 14; pid++) {
          props.push(mgr.get_chunk_props(ax, az, pid));
        }

        const stats = mgr.get_chunk_stats(ax, az);
        chunkCache.set(key, {
          cx: ax,
          cz: az,
          positions,
          normals,
          uvs,
          colors,
          indices,
          props,
          district: stats?.district ?? "North Campus Heritage",
          buildings: stats?.building_count ?? 0,
          treeCount: stats?.tree_count ?? 0,
          triangles: stats?.triangle_count ?? 0,
        });
        stats?.free();

        const border = borderTemplate.clone();
        border.position.set(ax * CHUNK_SIZE, 0, az * CHUNK_SIZE);
        gridGroup.add(border);
        chunkBorders.set(key, border);
      }

      rebuildMergedWorld();
      recentNewKeys = newSet;
      newHighlightUntil = performance.now() + 1400;
      const addedCount = added.length / 2;
      const removedCount = removed.length / 2;
      lastDeltaLabel = removedCount > 0 ? `+${addedCount} / -${removedCount} chunks` : `+${addedCount} initial`;
    };

    const atmo = createAtmosphereState();
    let cyclePhase = targetPhaseForMode(timeModeRef.current);

    const applyAtmosphere = (dt: number) => {
      if (timeModeRef.current === "cycle") {
        cyclePhase = (cyclePhase + dt * 0.022) % 1;
      } else {
        const target = targetPhaseForMode(timeModeRef.current);
        let diff = target - cyclePhase;
        if (diff > 0.5) diff -= 1;
        if (diff < -0.5) diff += 1;
        cyclePhase = (cyclePhase + diff * Math.min(1, dt * 3.8) + 1) % 1;
      }

      evaluateAtmosphere(cyclePhase, atmo);

      skyMat.uniforms.uSunDir.value.copy(atmo.sunDir);
      skyMat.uniforms.uZenithColor.value.copy(atmo.zenithColor);
      skyMat.uniforms.uMidSkyColor.value.copy(atmo.midSkyColor);
      skyMat.uniforms.uHorizonColor.value.copy(atmo.horizonColor);
      skyMat.uniforms.uSunTint.value.copy(atmo.sunTint);
      skyMat.uniforms.uGroundColor.value.copy(atmo.groundColor);
      skyMat.uniforms.uNightFactor.value = atmo.nightFactor;

      fog.color.copy(atmo.fogColor);
      fog.density = atmo.fogDensity;

      sunLight.color.copy(atmo.sunColor);
      sunLight.intensity = atmo.sunIntensity;
      hemiLight.color.copy(atmo.hemiSky);
      hemiLight.groundColor.copy(atmo.hemiGround);
      hemiLight.intensity = atmo.hemiIntensity;
      fillLight.color.copy(atmo.fillColor);
      fillLight.intensity = atmo.fillIntensity;
      fillLight.position.set(-atmo.sunDir.x * 160, 95, -atmo.sunDir.z * 160);

      lightConeMat.uniforms.uIntensity.value = atmo.coneIntensity;
      shaftMat.uniforms.uIntensity.value = atmo.shaftIntensity;
      materialSet.glassMaterial.emissiveIntensity = atmo.windowEmissive;
      materialSet.neonSignMaterial.emissiveIntensity = atmo.neonEmissive;
      materialSet.lampBulbMaterial.emissiveIntensity = atmo.lampEmissive;
      materialSet.cartBulbMaterial.emissiveIntensity = atmo.lampEmissive * 0.9;
      materialSet.metroLightMaterial.emissiveIntensity = Math.max(1.8, atmo.neonEmissive * 0.95);

      renderer.toneMappingExposure = atmo.exposure;
      colorGradePass.uniforms.uContrast.value = atmo.gradeContrast;
      colorGradePass.uniforms.uSaturation.value = atmo.gradeSaturation;
      colorGradePass.uniforms.uWarmHighlights.value.copy(atmo.warmHighlights);
      colorGradePass.uniforms.uCoolShadows.value.copy(atmo.coolShadows);
      colorGradePass.uniforms.uVignetteStrength.value = atmo.vignette;
    };

    const publishHud = (fps: number) => {
      let totalBuildings = 0;
      let totalTrees = 0;
      let totalTriangles = 0;
      chunkCache.forEach((c) => {
        totalBuildings += c.buildings;
        totalTrees += c.treeCount;
        totalTriangles += c.triangles;
      });
      const active = chunkCache.get(chunkKey(lastCenterX, lastCenterZ));
      const highlightActive = performance.now() < newHighlightUntil;
      const cells: ChunkCellView[] = [];
      for (let dz = -1; dz <= 1; dz++) {
        for (let dx = -1; dx <= 1; dx++) {
          const cx = lastCenterX + dx;
          const cz = lastCenterZ + dz;
          cells.push({
            cx,
            cz,
            isCenter: dx === 0 && dz === 0,
            isNew: highlightActive && recentNewKeys.has(chunkKey(cx, cz)),
          });
        }
      }
      setHud({
        cx: lastCenterX,
        cz: lastCenterZ,
        x: pos.x,
        y: pos.y,
        z: pos.z,
        district: active?.district ?? "North Campus Heritage",
        loadedCount: chunkCache.size,
        buildings: totalBuildings,
        trees: totalTrees,
        propsTotal: activePropsTotal,
        triangles: totalTriangles,
        drawCalls: activeSceneCalls,
        fps,
        lastDelta: lastDeltaLabel,
        cells,
      });
    };

    const forwardVec = new THREE.Vector3();
    const rightVec = new THREE.Vector3();
    const moveDir = new THREE.Vector3();
    const shadowTexelWorld = (shadowHalf * 2) / shadowMapSize;
    let prevTime = performance.now();
    let frameCount = 0;
    let fpsAccum = 0;
    let lastFps = 60;
    let lastHudUpdate = 0;
    let elapsed = 0;

    const tick = (now: number) => {
      if (disposed) return;
      rafId = requestAnimationFrame(tick);

      const dt = Math.min((now - prevTime) / 1000, 0.05);
      prevTime = now;
      elapsed += dt;
      frameCount += 1;
      fpsAccum += dt;
      if (fpsAccum >= 0.4) {
        lastFps = Math.round(frameCount / fpsAccum);
        frameCount = 0;
        fpsAccum = 0;
      }

      const sinY = Math.sin(yaw);
      const cosY = Math.cos(yaw);
      forwardVec.set(-sinY, 0, -cosY);
      rightVec.set(cosY, 0, -sinY);
      moveDir.set(0, 0, 0);
      if (keys.has("KeyW") || keys.has("ArrowUp")) moveDir.add(forwardVec);
      if (keys.has("KeyS") || keys.has("ArrowDown")) moveDir.sub(forwardVec);
      if (keys.has("KeyD") || keys.has("ArrowRight")) moveDir.add(rightVec);
      if (keys.has("KeyA") || keys.has("ArrowLeft")) moveDir.sub(rightVec);
      if (keys.has("KeyE") || keys.has("Space")) moveDir.y += 1;
      if (keys.has("KeyQ") || keys.has("KeyC")) moveDir.y -= 1;

      const sprint = keys.has("ShiftLeft") || keys.has("ShiftRight") ? 3.2 : 1.0;
      if (moveDir.lengthSq() > 0) moveDir.normalize().multiplyScalar(52 * sprint);
      vel.lerp(moveDir, 1 - Math.exp(-8.5 * dt));
      pos.addScaledVector(vel, dt);
      pos.y = Math.max(2.2, Math.min(260, pos.y));

      syncCamera();
      applyAtmosphere(dt);

      skyDome.position.set(pos.x, 0, pos.z);
      shaftGroup.position.set(pos.x, 0, pos.z);
      shaftMat.uniforms.uTime.value = elapsed;

      const snapX = Math.floor(pos.x / shadowTexelWorld) * shadowTexelWorld;
      const snapZ = Math.floor(pos.z / shadowTexelWorld) * shadowTexelWorld;
      sunLight.position.set(snapX + atmo.sunDir.x * 260, atmo.sunDir.y * 260, snapZ + atmo.sunDir.z * 260);
      sunLight.target.position.set(snapX, 0, snapZ);
      sunLight.target.updateMatrixWorld();

      if (manager) streamChunks(manager);

      renderer.info.reset();
      composer.render();

      if (now - lastHudUpdate > 140) {
        lastHudUpdate = now;
        publishHud(lastFps);
      }
    };

    loadWorldGenWasm()
      .then((wasm) => {
        if (disposed) return;
        manager = new wasm.WasmChunkManager(WORLD_SEED);
        streamChunks(manager);
        applyAtmosphere(0);
        renderer.info.reset();
        composer.render();
        publishHud(60);
        setStatus("ready");
        const totalMs = Math.round(performance.now() - tBootStart);
        console.info(`[OpenWorld Delhi] Ready in ${totalMs}ms (PBR: ${pbrMs}ms, sceneDraws: ${activeSceneCalls})`);
        if (!isSoftwareWebGL) {
          pmremTimer = window.setTimeout(bakeDeferredPmrem, 120);
        }
        prevTime = performance.now();
        rafId = requestAnimationFrame(tick);
      })
      .catch((err) => {
        if (disposed) return;
        console.error("Failed to initialize Rust WASM ChunkManager:", err);
        setErrorMsg(err instanceof Error ? err.message : "Unable to load world_gen WebAssembly module.");
        setStatus("error");
      });

    return () => {
      disposed = true;
      cancelAnimationFrame(rafId);
      if (pmremTimer) window.clearTimeout(pmremTimer);
      teleportFnRef.current = null;
      gridGroupRef.current = null;
      bloomPassRef.current = null;

      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
      window.removeEventListener("blur", onBlur);
      window.removeEventListener("resize", onResize);
      renderer.domElement.removeEventListener("pointerdown", onPointerDown);
      renderer.domElement.removeEventListener("pointermove", onPointerMove);
      renderer.domElement.removeEventListener("pointerup", onPointerUp);
      renderer.domElement.removeEventListener("pointercancel", onPointerUp);
      renderer.domElement.removeEventListener("wheel", onWheel);

      mergedMeshes.forEach((m) => {
        if (m) {
          staticGroup.remove(m);
          m.geometry.dispose();
        }
      });
      if (cableLines) {
        scene.remove(cableLines);
        cableLines.geometry.dispose();
      }
      cableMat.dispose();
      Object.values(geos).forEach((g) => g.dispose());
      borderTemplate.geometry.dispose();
      (borderTemplate.material as THREE.Material).dispose();
      lightConeMat.dispose();
      shaftGeo.dispose();
      shaftMat.dispose();
      skyGeo.dispose();
      skyMat.dispose();
      envTarget?.dispose();
      materialSet.dispose();
      renderTarget.dispose();
      composer.dispose();
      if (manager) manager.free();
      renderer.dispose();
      if (renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement);
      }
    };
  }, [toggleGrid, toggleBloom]);

  return (
    <>
      <div
        ref={containerRef}
        className="world-canvas"
        id="open-world-viewport"
        data-loaded-chunks={hud.loadedCount}
        data-center-chunk={`${hud.cx},${hud.cz}`}
        data-scene-draws={hud.drawCalls}
        aria-label="Interactive 3D Delhi University North Campus open world viewport"
      />

      {status === "ready" && (
        <>
          <aside className="hud-panel" id="chunk-telemetry-hud">
            <div className="hud-header">
              <h1 className="hud-title">Delhi North Campus</h1>
              <span className="hud-step">WASM · {hud.drawCalls} DRAWS</span>
            </div>

            <div className="hud-metrics">
              <div className="metric-item">
                <span className="metric-label">Chunk</span>
                <span className="metric-value" id="hud-chunk-coord">
                  ({hud.cx}, {hud.cz})
                </span>
              </div>
              <div className="metric-item">
                <span className="metric-label">District</span>
                <span className="metric-value-text" id="hud-district">
                  {hud.district}
                </span>
              </div>
              <div className="metric-item">
                <span className="metric-label">Position (m)</span>
                <span className="metric-value" id="hud-position">
                  {Math.round(hud.x) || 0}, {Math.round(hud.z) || 0}
                </span>
              </div>
              <div className="metric-item">
                <span className="metric-label">FPS / Tris</span>
                <span className="metric-value" id="hud-perf">
                  {hud.fps} · {(hud.triangles / 1000).toFixed(1)}k
                </span>
              </div>
              <div className="metric-item">
                <span className="metric-label">Trees / Props</span>
                <span className="metric-value" id="hud-entities">
                  {hud.trees} / {hud.propsTotal}
                </span>
              </div>
              <div className="metric-item">
                <span className="metric-label">Buildings</span>
                <span className="metric-value" id="hud-buildings">
                  {hud.buildings}
                </span>
              </div>
            </div>

            <div className="zone-section">
              <span className="metric-label">Jump to Zone</span>
              <div className="zone-grid">
                {Object.entries(ZONES).map(([key, z]) => (
                  <button
                    key={key}
                    type="button"
                    id={`btn-zone-${key}`}
                    className="zone-btn"
                    onClick={() => jumpToZone(key)}
                  >
                    {z.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="grid-section">
              <div className="grid-header">
                <span>Active 3×3 Grid ({hud.loadedCount}/9)</span>
                <span className="grid-delta" id="hud-delta">
                  {hud.lastDelta}
                </span>
              </div>
              <div className="chunk-grid" id="hud-chunk-grid">
                {hud.cells.map((cell) => (
                  <div
                    key={`${cell.cx},${cell.cz}`}
                    className={`chunk-cell${cell.isCenter ? " is-center" : ""}${
                      cell.isNew && !cell.isCenter ? " is-new" : ""
                    }`}
                  >
                    {cell.cx},{cell.cz}
                  </div>
                ))}
              </div>
            </div>
          </aside>

          <div className="hud-actions">
            <div className="time-toggle" id="time-mode-bar">
              {(["golden", "noon", "night", "cycle"] as TimeMode[]).map((mode) => (
                <button
                  key={mode}
                  type="button"
                  id={`btn-time-${mode}`}
                  className={`time-btn${timeMode === mode ? " is-active" : ""}`}
                  onClick={() => selectTimeMode(mode)}
                >
                  {mode === "golden"
                    ? "Golden"
                    : mode === "noon"
                      ? "Noon"
                      : mode === "night"
                        ? "Night"
                        : "Cycle"}
                </button>
              ))}
            </div>
            <button
              type="button"
              id="btn-toggle-bloom"
              className={`hud-btn${bloomEnabled ? " is-active" : ""}`}
              onClick={toggleBloom}
            >
              {bloomEnabled ? "Bloom: On" : "Bloom: Off"}
            </button>
            <button
              type="button"
              id="btn-toggle-grid"
              className={`hud-btn${showGrid ? " is-active" : ""}`}
              onClick={toggleGrid}
            >
              {showGrid ? "Hide Grid" : "Grid"}
            </button>
            <button
              type="button"
              id="btn-reset-camera"
              className="hud-btn"
              onClick={() => jumpToZone("campus")}
            >
              Reset
            </button>
          </div>

          <div className="hud-controls" id="controls-bar">
            <span className="control-hint"><span className="keycap">WASD</span> Move</span>
            <span className="control-hint"><span className="keycap">Drag</span> Look</span>
            <span className="control-hint"><span className="keycap">Q</span><span className="keycap">E</span> Height</span>
            <span className="control-hint"><span className="keycap">Shift</span> Sprint</span>
            <span className="control-hint"><span className="keycap">T</span> Time</span>
            <span className="control-hint"><span className="keycap">B</span> Bloom</span>
            <span className="control-hint"><span className="keycap">G</span> Grid</span>
          </div>
        </>
      )}

      {status === "loading" && (
        <div className="status-overlay" id="wasm-loading">
          <div className="status-card">
            <div className="status-spinner" />
            <h1 className="status-title">Loading Delhi North Campus…</h1>
            <p className="status-subtitle">
              Streaming 3×3 chunks, Hindi/English neon signs, Metro viaduct &amp; street-level props.
            </p>
          </div>
        </div>
      )}

      {status === "error" && (
        <div className="status-overlay" id="wasm-error">
          <div className="status-card">
            <h1 className="status-title">Failed to Start World Engine</h1>
            <p className="status-subtitle">{errorMsg}</p>
          </div>
        </div>
      )}
    </>
  );
}
