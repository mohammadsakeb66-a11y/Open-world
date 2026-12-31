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
  createLightConeGeometry,
  createStreetlightBulbGeometry,
  createStreetlightPoleGeometry,
  createTreeFoliageGeometry,
  createTreeTrunkGeometry,
} from "@/lib/instancedGeometries";
import {
  CinematicColorGradeShader,
  createGoldenHourSkyMaterial,
  createLightConeMaterial,
  createSunShaftMaterial,
  GOLDEN_HOUR_SUN_DIR,
  HORIZON_HAZE_HEX,
} from "@/lib/shaders";
import type { WasmChunkManager } from "@/wasm/world_gen";

const CHUNK_SIZE = 200;
const WORLD_SEED = 20261231;
const MAX_TREE_INSTANCES = 1400;
const MAX_LIGHT_INSTANCES = 420;

const INITIAL_SPAWN = {
  x: 118,
  y: 38,
  z: 168,
  yaw: 0.62,
  pitch: -0.22,
};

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
  streetlights: number;
  triangles: number;
  drawCalls: number;
  fps: number;
  lastDelta: string;
  cells: ChunkCellView[];
}

interface LoadedChunkEntry {
  cx: number;
  cz: number;
  group: THREE.Group;
  geometries: THREE.BufferGeometry[];
  trees: Float32Array;
  streetlights: Float32Array;
  district: string;
  buildings: number;
  treeCount: number;
  streetlightCount: number;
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

/**
 * Rich sunlit foliage palette for per-instance tinting on golden-hour tree canopies.
 */
const FOLIAGE_PALETTE = [
  new THREE.Color(0x3f6e3a),
  new THREE.Color(0x4c7e3f),
  new THREE.Color(0x5c853c),
  new THREE.Color(0x708b3f),
  new THREE.Color(0x888f3b),
  new THREE.Color(0xa67c39), // subtle warm golden-hour autumn accent
];

export default function WorldCanvas() {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const showGridRef = useRef<boolean>(false);
  const bloomEnabledRef = useRef<boolean>(true);
  const gridGroupRef = useRef<THREE.Group | null>(null);
  const bloomPassRef = useRef<UnrealBloomPass | null>(null);
  const resetFnRef = useRef<(() => void) | null>(null);

  const [status, setStatus] = useState<"loading" | "ready" | "error">("loading");
  const [errorMsg, setErrorMsg] = useState<string>("");
  const [showGrid, setShowGrid] = useState<boolean>(false);
  const [bloomEnabled, setBloomEnabled] = useState<boolean>(true);
  const [hud, setHud] = useState<HudState>({
    cx: 0,
    cz: 0,
    x: INITIAL_SPAWN.x,
    y: INITIAL_SPAWN.y,
    z: INITIAL_SPAWN.z,
    district: "Campus Quad",
    loadedCount: 0,
    buildings: 0,
    trees: 0,
    streetlights: 0,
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
      if (gridGroupRef.current) {
        gridGroupRef.current.visible = next;
      }
      return next;
    });
  }, []);

  const toggleBloom = useCallback(() => {
    setBloomEnabled((prev) => {
      const next = !prev;
      bloomEnabledRef.current = next;
      if (bloomPassRef.current) {
        bloomPassRef.current.enabled = next;
      }
      return next;
    });
  }, []);

  const handleReset = useCallback(() => {
    resetFnRef.current?.();
  }, []);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    let disposed = false;
    let rafId = 0;
    let manager: WasmChunkManager | null = null;

    const isMobile =
      window.matchMedia("(max-width: 768px)").matches ||
      /Mobi|Android|iPhone|iPad/i.test(navigator.userAgent);

    const width = container.clientWidth;
    const height = Math.max(container.clientHeight, 1);

    const tBootStart = performance.now();

    // WebGL Renderer with ACESFilmicToneMapping + PCFShadowMap (Three.js 0.188+)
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

    // Scene + Golden-Hour FogExp2 distance haze
    const scene = new THREE.Scene();
    scene.fog = new THREE.FogExp2(HORIZON_HAZE_HEX, 0.0033);

    const camera = new THREE.PerspectiveCamera(58, width / height, 0.5, 1300);
    camera.rotation.order = "YXZ";

    // Atmospheric Rayleigh + Mie golden-hour sky dome
    const skyGeo = new THREE.SphereGeometry(950, 32, 20);
    const skyMat = createGoldenHourSkyMaterial(GOLDEN_HOUR_SUN_DIR);
    const skyDome = new THREE.Mesh(skyGeo, skyMat);
    scene.add(skyDome);

    // Fast non-blocking golden-hour sky PMREM baking (Three.js 0.188 PMREM uses 256 GGX samples).
    // Deferred past first frame so startup completes immediately, and skipped on software WebGL.
    let envTarget: THREE.WebGLCubeRenderTarget | null = null;
    let pmremTimer = 0;

    const isSoftwareWebGL = (() => {
      try {
        const gl = renderer.getContext();
        const dbg = gl.getExtension("WEBGL_debug_renderer_info");
        if (!dbg) return false;
        const rendererName = String(gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) || "");
        return /swiftshader|llvmpipe|software|mesa offscreen/i.test(rendererName);
      } catch {
        return false;
      }
    })();

    const bakeDeferredPmrem = () => {
      if (disposed || isSoftwareWebGL) return;
      try {
        const w = 128;
        const h = 64;
        const canvas = document.createElement("canvas");
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext("2d");
        if (!ctx) return;

        // Paint golden-hour gradient into tiny equirectangular canvas (< 0.5ms CPU)
        const grad = ctx.createLinearGradient(0, 0, 0, h);
        grad.addColorStop(0.0, "#1f3c68");
        grad.addColorStop(0.32, "#557da8");
        grad.addColorStop(0.49, "#e6ad7c");
        grad.addColorStop(0.55, "#c58f68");
        grad.addColorStop(1.0, "#4b423b");
        ctx.fillStyle = grad;
        ctx.fillRect(0, 0, w, h);

        // Warm Mie solar glow aligned with GOLDEN_HOUR_SUN_DIR
        const sunAz = Math.atan2(GOLDEN_HOUR_SUN_DIR.z, GOLDEN_HOUR_SUN_DIR.x);
        const sunU = ((sunAz / (Math.PI * 2)) + 1) % 1;
        const sunV = 0.5 - Math.asin(GOLDEN_HOUR_SUN_DIR.y) / Math.PI;
        const sx = sunU * w;
        const sy = sunV * h;
        const rad = ctx.createRadialGradient(sx, sy, 1, sx, sy, 26);
        rad.addColorStop(0.0, "rgba(255, 240, 205, 0.95)");
        rad.addColorStop(0.35, "rgba(255, 198, 130, 0.45)");
        rad.addColorStop(1.0, "rgba(255, 175, 105, 0.0)");
        ctx.fillStyle = rad;
        ctx.fillRect(0, 0, w, h);

        const equirect = new THREE.CanvasTexture(canvas);
        equirect.mapping = THREE.EquirectangularReflectionMapping;
        equirect.colorSpace = THREE.SRGBColorSpace;
        equirect.needsUpdate = true;

        const pmrem = new THREE.PMREMGenerator(renderer);
        envTarget = pmrem.fromEquirectangular(equirect);
        scene.environment = envTarget.texture;
        equirect.dispose();
        pmrem.dispose();
      } catch (err) {
        console.warn("Skipped optional PMREM environment bake:", err);
      }
    };

    // Golden-Hour Lighting Rig
    const hemiLight = new THREE.HemisphereLight(0x7ca2d6, 0x6f5540, 0.78);
    scene.add(hemiLight);

    const shadowMapSize = isMobile ? 1024 : 2048;
    const shadowHalf = isMobile ? 140 : 185;
    const sunLight = new THREE.DirectionalLight(0xffcb8a, 2.75);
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

    // Cool sky fill / rim light for architectural shadow depth
    const fillLight = new THREE.DirectionalLight(0x7da4dc, 0.56);
    fillLight.position.set(
      -GOLDEN_HOUR_SUN_DIR.x * 160,
      95,
      -GOLDEN_HOUR_SUN_DIR.z * 160
    );
    scene.add(fillLight);

    // Procedural Noise & PBR Material Set (cached across StrictMode remounts)
    const tPbrStart = performance.now();
    const materialSet = createWorldMaterialSet(renderer, isMobile);
    const pbrMs = Math.round(performance.now() - tPbrStart);

    // Subtle atmospheric golden-hour sun shafts anchored toward the low sun
    const shaftGroup = new THREE.Group();
    const shaftMat = createSunShaftMaterial();
    const shaftGeo = new THREE.PlaneGeometry(58, 190);
    const shaftConfigs: Array<[number, number, number, number]> = [
      [-115, 72, -95, 0.14],
      [-148, 86, -64, -0.06],
      [-86, 68, -124, 0.22],
      [-132, 78, -128, -0.15],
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

    // Global InstancedMesh Batches (keeps draw calls low across all 9 active chunks!)
    const treeTrunkGeo = createTreeTrunkGeometry();
    const treeFoliageGeo = createTreeFoliageGeometry();
    const lampPoleGeo = createStreetlightPoleGeometry();
    const lampBulbGeo = createStreetlightBulbGeometry();
    const lightConeGeo = createLightConeGeometry();
    const lightConeMat = createLightConeMaterial();

    const treeTrunksMesh = new THREE.InstancedMesh(
      treeTrunkGeo,
      materialSet.treeTrunkMaterial,
      MAX_TREE_INSTANCES
    );
    treeTrunksMesh.castShadow = true;
    treeTrunksMesh.receiveShadow = true;
    treeTrunksMesh.count = 0;
    treeTrunksMesh.frustumCulled = false;

    const treeFoliageMesh = new THREE.InstancedMesh(
      treeFoliageGeo,
      materialSet.treeFoliageMaterial,
      MAX_TREE_INSTANCES
    );
    treeFoliageMesh.castShadow = true;
    treeFoliageMesh.receiveShadow = true;
    treeFoliageMesh.count = 0;
    treeFoliageMesh.frustumCulled = false;

    const lampPolesMesh = new THREE.InstancedMesh(
      lampPoleGeo,
      materialSet.lampPoleMaterial,
      MAX_LIGHT_INSTANCES
    );
    lampPolesMesh.castShadow = true;
    lampPolesMesh.count = 0;
    lampPolesMesh.frustumCulled = false;

    const lampBulbsMesh = new THREE.InstancedMesh(
      lampBulbGeo,
      materialSet.lampBulbMaterial,
      MAX_LIGHT_INSTANCES
    );
    lampBulbsMesh.count = 0;
    lampBulbsMesh.frustumCulled = false;

    const lightConesMesh = new THREE.InstancedMesh(
      lightConeGeo,
      lightConeMat,
      MAX_LIGHT_INSTANCES
    );
    lightConesMesh.count = 0;
    lightConesMesh.frustumCulled = false;
    lightConesMesh.renderOrder = 2;

    scene.add(
      treeTrunksMesh,
      treeFoliageMesh,
      lampPolesMesh,
      lampBulbsMesh,
      lightConesMesh
    );

    const chunkGroup = new THREE.Group();
    scene.add(chunkGroup);

    const gridGroup = new THREE.Group();
    gridGroup.visible = showGridRef.current;
    scene.add(gridGroup);
    gridGroupRef.current = gridGroup;

    const borderTemplate = createChunkBorderLines();
    const chunkBorders = new Map<string, THREE.LineSegments>();
    const loadedChunks = new Map<string, LoadedChunkEntry>();

    // HDR EffectComposer pipeline: RenderPass -> UnrealBloomPass -> Color Grading -> OutputPass
    const rtParams: THREE.RenderTargetOptions = {
      type: THREE.HalfFloatType,
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
    };
    const renderTarget = new THREE.WebGLRenderTarget(width, height, rtParams);
    const composer = new EffectComposer(renderer, renderTarget);

    const renderPass = new RenderPass(scene, camera);
    composer.addPass(renderPass);

    const bloomRes = new THREE.Vector2(
      isMobile ? Math.floor(width * 0.5) : width,
      isMobile ? Math.floor(height * 0.5) : height
    );
    const bloomPass = new UnrealBloomPass(bloomRes, 0.42, 0.34, 1.28);
    bloomPass.enabled = bloomEnabledRef.current;
    composer.addPass(bloomPass);
    bloomPassRef.current = bloomPass;

    const colorGradePass = new ShaderPass(CinematicColorGradeShader);
    composer.addPass(colorGradePass);

    const outputPass = new OutputPass();
    composer.addPass(outputPass);

    // Free-roam camera state
    const pos = new THREE.Vector3(
      INITIAL_SPAWN.x,
      INITIAL_SPAWN.y,
      INITIAL_SPAWN.z
    );
    const vel = new THREE.Vector3();
    let yaw = INITIAL_SPAWN.yaw;
    let pitch = INITIAL_SPAWN.pitch;

    const syncCamera = () => {
      camera.position.copy(pos);
      camera.rotation.set(pitch, yaw, 0, "YXZ");
    };
    syncCamera();

    resetFnRef.current = () => {
      pos.set(INITIAL_SPAWN.x, INITIAL_SPAWN.y, INITIAL_SPAWN.z);
      vel.set(0, 0, 0);
      yaw = INITIAL_SPAWN.yaw;
      pitch = INITIAL_SPAWN.pitch;
      syncCamera();
    };

    // Input state
    const keys = new Set<string>();
    let isDragging = false;
    let lastPointerX = 0;
    let lastPointerY = 0;
    let lastDeltaLabel = "Initial 3x3";
    let recentNewKeys = new Set<string>();
    let newHighlightUntil = 0;
    let lastCenterX = 0;
    let lastCenterZ = 0;

    const onKeyDown = (e: KeyboardEvent) => {
      const code = e.code;
      if (
        ["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Space"].includes(
          code
        )
      ) {
        e.preventDefault();
      }
      if (code === "KeyG" && !e.repeat) {
        toggleGrid();
        return;
      }
      if (code === "KeyB" && !e.repeat) {
        toggleBloom();
        return;
      }
      if (code === "KeyR" && !e.repeat) {
        resetFnRef.current?.();
        return;
      }
      keys.add(code);
    };

    const onKeyUp = (e: KeyboardEvent) => keys.delete(e.code);
    const onBlur = () => {
      keys.clear();
      isDragging = false;
    };

    const onPointerDown = (e: PointerEvent) => {
      isDragging = true;
      lastPointerX = e.clientX;
      lastPointerY = e.clientY;
      renderer.domElement.setPointerCapture(e.pointerId);
    };

    const onPointerMove = (e: PointerEvent) => {
      if (!isDragging) return;
      const dx = e.clientX - lastPointerX;
      const dy = e.clientY - lastPointerY;
      lastPointerX = e.clientX;
      lastPointerY = e.clientY;
      const sensitivity = 0.0042;
      yaw -= dx * sensitivity;
      pitch = Math.max(
        -Math.PI * 0.47,
        Math.min(Math.PI * 0.47, pitch - dy * sensitivity)
      );
    };

    const onPointerUp = (e: PointerEvent) => {
      isDragging = false;
      if (renderer.domElement.hasPointerCapture(e.pointerId)) {
        renderer.domElement.releasePointerCapture(e.pointerId);
      }
    };

    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const forward = new THREE.Vector3(0, 0, -1).applyEuler(camera.rotation);
      pos.addScaledVector(forward, -e.deltaY * 0.14);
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
      bloomPass.resolution.set(
        isMobile ? Math.floor(w * 0.5) : w,
        isMobile ? Math.floor(h * 0.5) : h
      );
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

    // Scratch math objects for zero-GC instance matrix rebuilds
    const dummy = new THREE.Object3D();
    const tintColor = new THREE.Color();

    const rebuildGlobalInstances = (mgr: WasmChunkManager) => {
      const treeStride = mgr.tree_instance_stride;
      const lightStride = mgr.streetlight_instance_stride;
      let treeIdx = 0;
      let lightIdx = 0;

      loadedChunks.forEach((chunk) => {
        const originX = chunk.cx * CHUNK_SIZE;
        const originZ = chunk.cz * CHUNK_SIZE;

        // Trees
        const tData = chunk.trees;
        for (let i = 0; i < tData.length; i += treeStride) {
          if (treeIdx >= MAX_TREE_INSTANCES) break;
          const lx = tData[i];
          const y = tData[i + 1];
          const lz = tData[i + 2];
          const scale = tData[i + 3];
          const rotY = tData[i + 4];
          const tintSeed = tData[i + 5];

          dummy.position.set(originX + lx, y, originZ + lz);
          dummy.rotation.set(0, rotY, 0);
          dummy.scale.set(scale, scale * (0.92 + tintSeed * 0.2), scale);
          dummy.updateMatrix();

          treeTrunksMesh.setMatrixAt(treeIdx, dummy.matrix);
          treeFoliageMesh.setMatrixAt(treeIdx, dummy.matrix);

          const pIdx = Math.floor(tintSeed * FOLIAGE_PALETTE.length) % FOLIAGE_PALETTE.length;
          tintColor.copy(FOLIAGE_PALETTE[pIdx]);
          tintColor.offsetHSL(
            (tintSeed - 0.5) * 0.03,
            (tintSeed - 0.5) * 0.08,
            (tintSeed - 0.5) * 0.08
          );
          treeFoliageMesh.setColorAt(treeIdx, tintColor);
          treeIdx += 1;
        }

        // Streetlights + glowing bulbs + volumetric additive cones
        const lData = chunk.streetlights;
        for (let i = 0; i < lData.length; i += lightStride) {
          if (lightIdx >= MAX_LIGHT_INSTANCES) break;
          const lx = lData[i];
          const y = lData[i + 1];
          const lz = lData[i + 2];
          const dx = lData[i + 3];
          const dz = lData[i + 4];

          // Geometry arm points along +X; rotate around Y to align with (dx, dz)
          const rotY = Math.atan2(-dz, dx);
          dummy.position.set(originX + lx, y, originZ + lz);
          dummy.rotation.set(0, rotY, 0);
          dummy.scale.set(1, 1, 1);
          dummy.updateMatrix();

          lampPolesMesh.setMatrixAt(lightIdx, dummy.matrix);
          lampBulbsMesh.setMatrixAt(lightIdx, dummy.matrix);
          lightConesMesh.setMatrixAt(lightIdx, dummy.matrix);
          lightIdx += 1;
        }
      });

      treeTrunksMesh.count = treeIdx;
      treeFoliageMesh.count = treeIdx;
      treeTrunksMesh.instanceMatrix.needsUpdate = true;
      treeFoliageMesh.instanceMatrix.needsUpdate = true;
      if (treeFoliageMesh.instanceColor) {
        treeFoliageMesh.instanceColor.needsUpdate = true;
      }

      lampPolesMesh.count = lightIdx;
      lampBulbsMesh.count = lightIdx;
      lightConesMesh.count = lightIdx;
      lampPolesMesh.instanceMatrix.needsUpdate = true;
      lampBulbsMesh.instanceMatrix.needsUpdate = true;
      lightConesMesh.instanceMatrix.needsUpdate = true;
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

      const addedCount = added.length / 2;
      const removedCount = removed.length / 2;
      const materialCount = mgr.material_count;

      // Immediately unload distant chunks and dispose GPU geometries
      for (let i = 0; i < removed.length; i += 2) {
        const rx = removed[i];
        const rz = removed[i + 1];
        const key = chunkKey(rx, rz);

        const entry = loadedChunks.get(key);
        if (entry) {
          chunkGroup.remove(entry.group);
          entry.geometries.forEach((g) => g.dispose());
          loadedChunks.delete(key);
        }

        const border = chunkBorders.get(key);
        if (border) {
          gridGroup.remove(border);
          chunkBorders.delete(key);
        }
      }

      // Build multi-material UV BufferGeometries for newly entered chunks
      const newSet = new Set<string>();
      for (let i = 0; i < added.length; i += 2) {
        const ax = added[i];
        const az = added[i + 1];
        const key = chunkKey(ax, az);
        newSet.add(key);

        const group = new THREE.Group();
        group.name = `chunk_${ax}_${az}`;
        group.position.set(ax * CHUNK_SIZE, 0, az * CHUNK_SIZE);
        const geometries: THREE.BufferGeometry[] = [];

        for (let matId = 0; matId < materialCount; matId++) {
          const indices = mgr.get_chunk_indices(ax, az, matId);
          if (indices.length === 0) continue;

          const positions = mgr.get_chunk_positions(ax, az, matId);
          const normals = mgr.get_chunk_normals(ax, az, matId);
          const uvs = mgr.get_chunk_uvs(ax, az, matId);
          const colors = mgr.get_chunk_colors(ax, az, matId);

          const geo = new THREE.BufferGeometry();
          geo.setAttribute("position", new THREE.BufferAttribute(positions, 3));
          geo.setAttribute("normal", new THREE.BufferAttribute(normals, 3));
          geo.setAttribute("uv", new THREE.BufferAttribute(uvs, 2));
          geo.setAttribute("color", new THREE.BufferAttribute(colors, 3));
          geo.setIndex(new THREE.BufferAttribute(indices, 1));
          geo.computeBoundingSphere();

          const mesh = new THREE.Mesh(geo, materialSet.chunkMaterials[matId]);
          mesh.receiveShadow = true;
          // Roads & markings skip shadow casting to maximize mobile fill/shadow throughput
          mesh.castShadow = matId >= 4 && matId <= 7;
          group.add(mesh);
          geometries.push(geo);
        }

        chunkGroup.add(group);

        const trees = mgr.get_chunk_trees(ax, az);
        const streetlights = mgr.get_chunk_streetlights(ax, az);
        const stats = mgr.get_chunk_stats(ax, az);

        loadedChunks.set(key, {
          cx: ax,
          cz: az,
          group,
          geometries,
          trees,
          streetlights,
          district: stats?.district ?? "Campus Quad",
          buildings: stats?.building_count ?? 0,
          treeCount: stats?.tree_count ?? 0,
          streetlightCount: stats?.streetlight_count ?? 0,
          triangles: stats?.triangle_count ?? 0,
        });
        stats?.free();

        const border = borderTemplate.clone();
        border.position.set(ax * CHUNK_SIZE, 0, az * CHUNK_SIZE);
        gridGroup.add(border);
        chunkBorders.set(key, border);
      }

      // Rebuild compact global instanced batches in < 0.5ms
      rebuildGlobalInstances(mgr);

      recentNewKeys = newSet;
      newHighlightUntil = performance.now() + 1400;
      lastDeltaLabel =
        removedCount > 0
          ? `+${addedCount} / -${removedCount} chunks`
          : `+${addedCount} initial`;
    };

    const publishHud = (fps: number, drawCalls: number) => {
      let totalBuildings = 0;
      let totalTrees = 0;
      let totalLights = 0;
      let totalTriangles = 0;

      loadedChunks.forEach((c) => {
        totalBuildings += c.buildings;
        totalTrees += c.treeCount;
        totalLights += c.streetlightCount;
        totalTriangles += c.triangles;
      });

      const active = loadedChunks.get(chunkKey(lastCenterX, lastCenterZ));
      const highlightActive = performance.now() < newHighlightUntil;

      const cells: ChunkCellView[] = [];
      for (let dz = -1; dz <= 1; dz++) {
        for (let dx = -1; dx <= 1; dx++) {
          const cx = lastCenterX + dx;
          const cz = lastCenterZ + dz;
          const key = chunkKey(cx, cz);
          cells.push({
            cx,
            cz,
            isCenter: dx === 0 && dz === 0,
            isNew: highlightActive && recentNewKeys.has(key),
          });
        }
      }

      setHud({
        cx: lastCenterX,
        cz: lastCenterZ,
        x: pos.x,
        y: pos.y,
        z: pos.z,
        district: active?.district ?? "Campus Quad",
        loadedCount: loadedChunks.size,
        buildings: totalBuildings,
        trees: totalTrees,
        streetlights: totalLights,
        triangles: totalTriangles,
        drawCalls,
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

      const sprint =
        keys.has("ShiftLeft") || keys.has("ShiftRight") ? 3.2 : 1.0;
      const targetSpeed = 52 * sprint;

      if (moveDir.lengthSq() > 0) {
        moveDir.normalize().multiplyScalar(targetSpeed);
      }

      const damping = 1 - Math.exp(-8.5 * dt);
      vel.lerp(moveDir, damping);
      pos.addScaledVector(vel, dt);
      pos.y = Math.max(2.2, Math.min(260, pos.y));

      syncCamera();

      // Anchor sky dome, golden-hour sun shafts, and texel-snapped shadows around player
      skyDome.position.set(pos.x, 0, pos.z);
      shaftGroup.position.set(pos.x, 0, pos.z);
      shaftMat.uniforms.uTime.value = elapsed;

      const snapX = Math.floor(pos.x / shadowTexelWorld) * shadowTexelWorld;
      const snapZ = Math.floor(pos.z / shadowTexelWorld) * shadowTexelWorld;
      sunLight.position.set(
        snapX + GOLDEN_HOUR_SUN_DIR.x * 260,
        GOLDEN_HOUR_SUN_DIR.y * 260,
        snapZ + GOLDEN_HOUR_SUN_DIR.z * 260
      );
      sunLight.target.position.set(snapX, 0, snapZ);
      sunLight.target.updateMatrixWorld();

      if (manager) {
        streamChunks(manager);
      }

      renderer.info.reset();
      composer.render();

      if (now - lastHudUpdate > 140) {
        lastHudUpdate = now;
        publishHud(lastFps, renderer.info.render.calls);
      }
    };

    loadWorldGenWasm()
      .then((wasm) => {
        if (disposed) return;
        manager = new wasm.WasmChunkManager(WORLD_SEED);
        streamChunks(manager);
        renderer.info.reset();
        composer.render();
        publishHud(60, renderer.info.render.calls);
        setStatus("ready");
        const totalMs = Math.round(performance.now() - tBootStart);
        console.info(`[OpenWorld] Initialized in ${totalMs}ms (PBR: ${pbrMs}ms, softwareWebGL: ${isSoftwareWebGL})`);
        if (!isSoftwareWebGL) {
          pmremTimer = window.setTimeout(bakeDeferredPmrem, 120);
        }
        prevTime = performance.now();
        rafId = requestAnimationFrame(tick);
      })
      .catch((err) => {
        if (disposed) return;
        console.error("Failed to initialize Rust WASM ChunkManager:", err);
        setErrorMsg(
          err instanceof Error
            ? err.message
            : "Unable to load world_gen WebAssembly module."
        );
        setStatus("error");
      });

    return () => {
      disposed = true;
      cancelAnimationFrame(rafId);
      if (pmremTimer) window.clearTimeout(pmremTimer);
      resetFnRef.current = null;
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

      loadedChunks.forEach((entry) => {
        chunkGroup.remove(entry.group);
        entry.geometries.forEach((g) => g.dispose());
      });
      loadedChunks.clear();
      chunkBorders.clear();

      borderTemplate.geometry.dispose();
      (borderTemplate.material as THREE.Material).dispose();
      treeTrunkGeo.dispose();
      treeFoliageGeo.dispose();
      lampPoleGeo.dispose();
      lampBulbGeo.dispose();
      lightConeGeo.dispose();
      lightConeMat.dispose();
      shaftGeo.dispose();
      shaftMat.dispose();
      skyGeo.dispose();
      skyMat.dispose();
      envTarget?.dispose();
      materialSet.dispose();
      renderTarget.dispose();
      composer.dispose();

      if (manager) {
        manager.free();
        manager = null;
      }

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
        aria-label="Interactive 3D open world city and campus viewport"
      />

      {status === "ready" && (
        <>
          <aside className="hud-panel" id="chunk-telemetry-hud">
            <div className="hud-header">
              <h1 className="hud-title">Open World</h1>
              <span className="hud-step">PBR · WASM</span>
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
                <span className="metric-label">FPS / Draws</span>
                <span className="metric-value" id="hud-perf">
                  {hud.fps} · {hud.drawCalls} calls
                </span>
              </div>
              <div className="metric-item">
                <span className="metric-label">Trees / Lamps</span>
                <span className="metric-value" id="hud-entities">
                  {hud.trees} / {hud.streetlights}
                </span>
              </div>
              <div className="metric-item">
                <span className="metric-label">Tris / Buildings</span>
                <span className="metric-value" id="hud-triangles">
                  {(hud.triangles / 1000).toFixed(1)}k · {hud.buildings}
                </span>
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
              {showGrid ? "Hide Chunk Grid" : "Show Chunk Grid"}
            </button>
            <button
              type="button"
              id="btn-reset-camera"
              className="hud-btn"
              onClick={handleReset}
            >
              Reset View
            </button>
          </div>

          <div className="hud-controls" id="controls-bar">
            <span className="control-hint">
              <span className="keycap">WASD</span> Move
            </span>
            <span className="control-hint">
              <span className="keycap">Drag</span> Look
            </span>
            <span className="control-hint">
              <span className="keycap">Q</span>
              <span className="keycap">E</span> Height
            </span>
            <span className="control-hint">
              <span className="keycap">Shift</span> Sprint
            </span>
            <span className="control-hint">
              <span className="keycap">B</span> Bloom
            </span>
            <span className="control-hint">
              <span className="keycap">G</span> Grid
            </span>
            <span className="control-hint">
              <span className="keycap">R</span> Reset
            </span>
          </div>
        </>
      )}

      {status === "loading" && (
        <div className="status-overlay" id="wasm-loading">
          <div className="status-card">
            <div className="status-spinner" />
            <h1 className="status-title">Synthesizing PBR World & Shaders…</h1>
            <p className="status-subtitle">
              Generating procedural normal maps, streaming 3×3 WASM chunks, and baking golden-hour reflections.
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
