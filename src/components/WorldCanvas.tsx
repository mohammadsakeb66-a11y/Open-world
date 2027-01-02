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
  createAiCarGeometry,
  createAiTailLightGeometry,
  createPoliceCarRig,
  createVehicleRig,
  type PoliceCarRig,
  type VehicleRig,
} from "@/lib/gameEntities";
import {
  createCivilianRig,
  createPoliceOfficerRig,
  createProtagonistRig,
  loadCharacterModel,
  type CharacterRig,
} from "@/lib/characterRigs";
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
import MiniMap, { type MiniMapSnapshot } from "@/components/MiniMap";
import TouchControls, { type TouchInputState } from "@/components/TouchControls";
import type { WasmChunkManager } from "@/wasm/world_gen";

const CHUNK_SIZE = 200;
const WORLD_SEED = 20261231;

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
  aiCars: 32,
  pedestrians: 64,
};

interface ZonePreset {
  label: string;
  x: number;
  z: number;
}

const ZONES: Record<string, ZonePreset> = {
  campus: { label: "North Campus", x: 96, z: 185 },
  market: { label: "Kamla Nagar", x: 204, z: 120 },
  metro: { label: "Metro", x: 132, z: -186 },
  ridge: { label: "Ridge & Mandi", x: -78, z: 186 },
};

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
  new THREE.Color(0x2d7d46),
  new THREE.Color(0xe5b82e),
  new THREE.Color(0x276e3e),
];

const AI_CAR_PALETTE = [
  new THREE.Color(0xe5e7eb),
  new THREE.Color(0xdc2626),
  new THREE.Color(0x2563eb),
  new THREE.Color(0x374151),
  new THREE.Color(0xf59e0b),
  new THREE.Color(0x0f766e),
];

const CHAR_CULL_DIST_SQ = 135 * 135;

interface ChunkCellView {
  cx: number;
  cz: number;
  isCenter: boolean;
  isNew: boolean;
}

interface HudState {
  cx: number;
  cz: number;
  district: string;
  loadedCount: number;
  drawCalls: number;
  fps: number;
  inVehicle: boolean;
  canEnter: boolean;
  speedKmh: number;
  cash: number;
  wantedStars: number;
  bustedFlash: number;
  lastFine: number;
  policeCarsCount: number;
  policeOfficersCount: number;
  pedCount: number;
  missionName: string;
  missionDist: number;
  missionTime: number;
  missionPar: number;
  missionsDone: number;
  lastPayout: number;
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
  const mat = new THREE.LineBasicMaterial({ color: 0xffc67d, transparent: true, opacity: 0.72 });
  return new THREE.LineSegments(geo, mat);
}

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
    const ox = c.cx * CHUNK_SIZE;
    const oz = c.cz * CHUNK_SIZE;
    const vBase = vOffset * 3;
    for (let i = 0; i < p.length; i += 3) {
      posOut[vBase + i] = p[i] + ox;
      posOut[vBase + i + 1] = p[i + 1];
      posOut[vBase + i + 2] = p[i + 2] + oz;
    }
    normOut.set(c.normals[matId], vBase);
    uvOut.set(c.uvs[matId], vOffset * 2);
    colOut.set(c.colors[matId], vBase);
    for (let i = 0; i < idx.length; i++) idxOut[iOffset + i] = idx[i] + vOffset;
    vOffset += p.length / 3;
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
  const toggleVehicleRef = useRef<(() => void) | null>(null);
  const teleportFnRef = useRef<((z: ZonePreset) => void) | null>(null);

  const touchInputRef = useRef<TouchInputState>({
    steerX: 0,
    throttleY: 0,
    sprintOrDrift: false,
    jump: false,
  });

  const miniMapRef = useRef<MiniMapSnapshot>({
    px: 96,
    pz: 185,
    camYaw: Math.PI,
    vehicles: null,
    aiCars: null,
    policeCars: null,
    missionX: 100,
    missionZ: -193,
  });

  const [status, setStatus] = useState<"loading" | "ready" | "error">("loading");
  const [errorMsg, setErrorMsg] = useState<string>("");
  const [showGrid, setShowGrid] = useState<boolean>(false);
  const [showStats, setShowStats] = useState<boolean>(false);
  const [bloomEnabled, setBloomEnabled] = useState<boolean>(true);
  const [timeMode, setTimeMode] = useState<TimeMode>("golden");
  const [hud, setHud] = useState<HudState>({
    cx: 0,
    cz: 0,
    district: "North Campus Heritage",
    loadedCount: 0,
    drawCalls: 0,
    fps: 60,
    inVehicle: false,
    canEnter: true,
    speedKmh: 0,
    cash: 500,
    wantedStars: 0,
    bustedFlash: 0,
    lastFine: 0,
    policeCarsCount: 0,
    policeOfficersCount: 0,
    pedCount: 0,
    missionName: "Vishwavidyalaya Metro",
    missionDist: 378,
    missionTime: 0,
    missionPar: 26,
    missionsDone: 0,
    lastPayout: 0,
    lastDelta: "Initial 3x3",
    cells: [],
  });

  const toggleStats = useCallback(() => {
    setShowStats((prev) => !prev);
  }, []);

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

  const handleToggleVehicle = useCallback(() => {
    toggleVehicleRef.current?.();
  }, []);

  const jumpToZone = useCallback((key: string) => {
    const preset = ZONES[key];
    if (preset) teleportFnRef.current?.(preset);
  }, []);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    let disposed = false;
    let rafId = 0;
    let manager: WasmChunkManager | null = null;
    const isMobile =
      window.matchMedia("(pointer: coarse)").matches ||
      window.matchMedia("(max-width: 768px)").matches ||
      /Mobi|Android|iPhone|iPad/i.test(navigator.userAgent);
    const charCullDistSq = isMobile ? 95 * 95 : CHAR_CULL_DIST_SQ;

    const width = container.clientWidth;
    const height = Math.max(container.clientHeight, 1);

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        antialias: !isMobile,
        powerPreference: "high-performance",
      });
    } catch (err) {
      const msg = `[Creating WebGLRenderer] ${err instanceof Error ? err.message : String(err)}`;
      console.error(msg, err);
      queueMicrotask(() => {
        if (disposed) return;
        setErrorMsg(msg);
        setStatus("error");
      });
      return () => {
        disposed = true;
      };
    }
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, isMobile ? 1.15 : 2));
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

    const camera = new THREE.PerspectiveCamera(60, width / height, 0.5, 1300);

    const skyGeo = new THREE.SphereGeometry(950, 32, 20);
    const skyMat = createGoldenHourSkyMaterial(GOLDEN_HOUR_SUN_DIR);
    const skyDome = new THREE.Mesh(skyGeo, skyMat);
    scene.add(skyDome);

    const hemiLight = new THREE.HemisphereLight(0x8a7fa6, 0x7c4f31, 0.72);
    scene.add(hemiLight);

    const shadowMapSize = isMobile ? 1024 : 2048;
    const shadowHalf = isMobile ? 88 : 165;
    const sunLight = new THREE.DirectionalLight(0xffa652, 2.95);
    sunLight.castShadow = true;
    sunLight.shadow.mapSize.set(shadowMapSize, shadowMapSize);
    sunLight.shadow.camera.near = 20;
    sunLight.shadow.camera.far = isMobile ? 420 : 520;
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

    const materialSet = createWorldMaterialSet(renderer, isMobile);

    // Subtle atmospheric sun shafts
    const shaftGroup = new THREE.Group();
    const shaftMat = createSunShaftMaterial();
    const shaftGeo = new THREE.PlaneGeometry(58, 190);
    for (const [sx, sy, sz, rotY] of [[-115, 72, -95, 0.14], [-148, 86, -64, -0.06], [-86, 68, -124, 0.22]]) {
      const plane = new THREE.Mesh(shaftGeo, shaftMat);
      plane.position.set(sx, sy, sz);
      plane.lookAt(0, sy * 0.12, 0);
      plane.rotateZ(0.42 + rotY);
      plane.frustumCulled = false;
      shaftGroup.add(plane);
    }
    scene.add(shaftGroup);

    // Static merged world meshes (10 draw calls across all 9 chunks!)
    const staticGroup = new THREE.Group();
    const mergedMeshes: Array<THREE.Mesh | null> = new Array(10).fill(null);
    scene.add(staticGroup);

    // Global InstancedMesh batches for Delhi street props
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
      aiCar: createAiCarGeometry(),
      aiTail: createAiTailLightGeometry(),
    };
    const lightConeMat = createLightConeMaterial();

    const aiCarMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.28, metalness: 0.58 });
    const aiTailMat = new THREE.MeshStandardMaterial({ color: 0xff3b2f, emissive: new THREE.Color(0xff2211), emissiveIntensity: 2.2, toneMapped: false });

    const makeInst = (geo: THREE.BufferGeometry, mat: THREE.Material, cap: number, cast = false, recv = false) => {
      const m = new THREE.InstancedMesh(geo, mat, cap);
      m.count = 0;
      m.castShadow = cast;
      m.receiveShadow = recv;
      m.frustumCulled = false;
      scene.add(m);
      return m;
    };

    const inst = {
      trunks: makeInst(geos.trunk, materialSet.treeTrunkMaterial, CAPS.trees, !isMobile, true),
      foliage: makeInst(geos.foliage, materialSet.treeFoliageMaterial, CAPS.trees, true, true),
      lampPoles: makeInst(geos.lampPole, materialSet.lampPoleMaterial, CAPS.lights, !isMobile),
      lampBulbs: makeInst(geos.lampBulb, materialSet.lampBulbMaterial, CAPS.lights),
      lightCones: makeInst(geos.lightCone, lightConeMat, CAPS.lights),
      autos: makeInst(geos.auto, materialSet.autoMaterial, CAPS.autos, !isMobile, true),
      bikes: makeInst(geos.bike, materialSet.bikeMaterial, CAPS.bikes, !isMobile),
      carts: makeInst(geos.cart, materialSet.cartMaterial, CAPS.carts, !isMobile, true),
      cartBulbs: makeInst(geos.bulb, materialSet.cartBulbMaterial, CAPS.carts + CAPS.stalls),
      poles: makeInst(geos.pole, materialSet.poleMaterial, CAPS.poles, !isMobile),
      tanks: makeInst(geos.tank, materialSet.tankMaterial, CAPS.tanks, !isMobile),
      barriers: makeInst(geos.barrier, materialSet.barrierMaterial, CAPS.barriers, false, true),
      stalls: makeInst(geos.stall, materialSet.stallMaterial, CAPS.stalls, !isMobile, true),
      busStops: makeInst(geos.busStop, materialSet.busStopMaterial, CAPS.busStops, !isMobile),
      rocks: makeInst(geos.rock, materialSet.rockMaterial, CAPS.rocks, !isMobile, true),
      acUnits: makeInst(geos.ac, materialSet.acMaterial, CAPS.acUnits),
      posters: makeInst(geos.poster, materialSet.posterMaterial, CAPS.posters),
      metroLights: makeInst(geos.metroLight, materialSet.metroLightMaterial, CAPS.metroLights),
      aiCars: makeInst(geos.aiCar, aiCarMat, CAPS.aiCars, true, true),
      aiTails: makeInst(geos.aiTail, aiTailMat, CAPS.aiCars),
    };
    inst.lightCones.renderOrder = 2;

    const cableMat = new THREE.LineBasicMaterial({ color: 0x1e2228, transparent: true, opacity: 0.72 });
    let cableLines: THREE.LineSegments | null = null;

    // Articulated Soldier.glb Protagonist, Civilian Pedestrians, Delhi Police & PCR Patrol Cars
    let playerRig: CharacterRig | null = null;
    const vehicleRigs: VehicleRig[] = [];
    const civilianRigs = new Map<number, CharacterRig>();
    const policeOfficerRigs = new Map<number, CharacterRig>();
    const policeCarRigs: PoliceCarRig[] = [];

    // Glowing Mission Checkpoint Beacon Pillar + Ground Ring
    const beaconGeo = new THREE.CylinderGeometry(4.2, 4.2, 46, 20, 1, true);
    beaconGeo.translate(0, 23, 0);
    const beaconMat = new THREE.MeshBasicMaterial({
      color: 0xffcb47,
      transparent: true,
      opacity: 0.24,
      side: THREE.DoubleSide,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    const beaconMesh = new THREE.Mesh(beaconGeo, beaconMat);
    const ringGeo = new THREE.RingGeometry(4.6, 5.6, 28);
    ringGeo.rotateX(-Math.PI / 2);
    const ringMat = new THREE.MeshBasicMaterial({
      color: 0xffd35c,
      transparent: true,
      opacity: 0.85,
      side: THREE.DoubleSide,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    const ringMesh = new THREE.Mesh(ringGeo, ringMat);
    ringMesh.position.y = 0.25;
    beaconMesh.add(ringMesh);
    scene.add(beaconMesh);

    const gridGroup = new THREE.Group();
    gridGroup.visible = showGridRef.current;
    scene.add(gridGroup);
    gridGroupRef.current = gridGroup;
    const borderTemplate = createChunkBorderLines();
    const chunkBorders = new Map<string, THREE.LineSegments>();
    const chunkCache = new Map<string, ChunkRawCache>();

    // HDR EffectComposer post-processing (half-res 0.5x bloom on mobile for 50–60 FPS!)
    const gl = renderer.getContext();
    const supportsHalfFloat =
      renderer.capabilities.isWebGL2 ||
      Boolean(gl.getExtension("EXT_color_buffer_half_float"));
    const rtScale = isMobile ? 1.0 : 1.0;
    const renderTarget = new THREE.WebGLRenderTarget(
      Math.max(1, Math.floor(width * rtScale)),
      Math.max(1, Math.floor(height * rtScale)),
      {
        type: supportsHalfFloat ? THREE.HalfFloatType : THREE.UnsignedByteType,
        minFilter: THREE.LinearFilter,
        magFilter: THREE.LinearFilter,
      }
    );
    const composer = new EffectComposer(renderer, renderTarget);
    composer.setPixelRatio(Math.min(window.devicePixelRatio, isMobile ? 1.15 : 2));
    composer.addPass(new RenderPass(scene, camera));
    const bloomRes = new THREE.Vector2(
      Math.max(1, Math.floor(width * (isMobile ? 0.5 : 0.75))),
      Math.max(1, Math.floor(height * (isMobile ? 0.5 : 0.75)))
    );
    const bloomPass = new UnrealBloomPass(bloomRes, isMobile ? 0.36 : 0.48, isMobile ? 0.26 : 0.36, 1.15);
    bloomPass.enabled = bloomEnabledRef.current;
    composer.addPass(bloomPass);
    bloomPassRef.current = bloomPass;
    const colorGradePass = new ShaderPass(CinematicColorGradeShader);
    composer.addPass(colorGradePass);
    composer.addPass(new OutputPass());

    // Third-person orbit camera state
    let camYaw = Math.PI;
    let camPitch = 0.28;
    const camPosSmooth = new THREE.Vector3(96, 5.5, 176);
    const camTargetSmooth = new THREE.Vector3(96, 2.0, 185);
    const desiredCamPos = new THREE.Vector3();
    const desiredTarget = new THREE.Vector3();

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
    let toastAmount = 0;
    let toastUntil = 0;

    toggleVehicleRef.current = () => {
      if (!manager) return;
      manager.toggle_vehicle();
    };

    teleportFnRef.current = (preset: ZonePreset) => {
      if (!manager) return;
      manager.teleport_player(preset.x, preset.z);
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Space"].includes(e.code)) {
        e.preventDefault();
      }
      if (e.code === "KeyG" && !e.repeat) return toggleGrid();
      if (e.code === "KeyB" && !e.repeat) return toggleBloom();
      if ((e.code === "KeyF" || e.code === "KeyE") && !e.repeat) return toggleVehicleRef.current?.();
      if (e.code === "KeyR" && !e.repeat) return teleportFnRef.current?.(ZONES.campus);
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
    const onBlur = () => { keys.clear(); isDragging = false; };
    const onPointerDown = (e: PointerEvent) => {
      isDragging = true;
      lastPX = e.clientX;
      lastPY = e.clientY;
      renderer.domElement.setPointerCapture(e.pointerId);
    };
    const onPointerMove = (e: PointerEvent) => {
      if (!isDragging) return;
      camYaw -= (e.clientX - lastPX) * 0.0052;
      camPitch = Math.max(0.08, Math.min(0.85, camPitch + (e.clientY - lastPY) * 0.004));
      lastPX = e.clientX;
      lastPY = e.clientY;
    };
    const onPointerUp = (e: PointerEvent) => {
      isDragging = false;
      if (renderer.domElement.hasPointerCapture(e.pointerId)) {
        renderer.domElement.releasePointerCapture(e.pointerId);
      }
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
        Math.max(1, Math.floor(w * (isMobile ? 0.5 : 0.75))),
        Math.max(1, Math.floor(h * (isMobile ? 0.5 : 0.75)))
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
        m.castShadow = matId >= 2 && matId <= 7;
        staticGroup.add(m);
        mergedMeshes[matId] = m;
        staticCount += 1;
      }

      let nTree = 0, nLight = 0, nAuto = 0, nBike = 0, nCart = 0, nBulb = 0;
      let nPole = 0, nTank = 0, nBar = 0, nStall = 0, nBus = 0, nRock = 0;
      let nAc = 0, nPost = 0, nMetro = 0;
      const cableVerts: number[] = [];

      chunkCache.forEach((c) => {
        const ox = c.cx * CHUNK_SIZE;
        const oz = c.cz * CHUNK_SIZE;

        const tr = c.props[0];
        for (let i = 0; i < tr.length && nTree < CAPS.trees; i += 6) {
          const s = tr[i + 3], ts = tr[i + 5];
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
          if (nBulb < CAPS.carts + CAPS.stalls) inst.cartBulbs.setMatrixAt(nBulb++, dummy.matrix);
        }

        const pl = c.props[5];
        const polePts: Array<[number, number, number]> = [];
        for (let i = 0; i < pl.length && nPole < CAPS.poles; i += 5) {
          const px = ox + pl[i], py = pl[i + 1], pz = oz + pl[i + 2];
          dummy.position.set(px, py, pz);
          dummy.rotation.set(0, Math.atan2(-pl[i + 4], pl[i + 3]), 0);
          dummy.scale.set(1, 1, 1);
          dummy.updateMatrix();
          inst.poles.setMatrixAt(nPole++, dummy.matrix);
          polePts.push([px, py + 8.2, pz]);
        }
        for (let i = 0; i < polePts.length; i++) {
          for (let j = i + 1; j < polePts.length; j++) {
            const a = polePts[i], b = polePts[j];
            const d = Math.hypot(a[0] - b[0], a[2] - b[2]);
            if (d > 20 && d < 66 && (Math.abs(a[0] - b[0]) < 2.0 || Math.abs(a[2] - b[2]) < 2.0)) {
              for (let s = 0; s < 4; s++) {
                const t0 = s / 4, t1 = (s + 1) / 4;
                cableVerts.push(
                  a[0] + (b[0] - a[0]) * t0, a[1] - Math.sin(t0 * Math.PI) * 1.35, a[2] + (b[2] - a[2]) * t0,
                  a[0] + (b[0] - a[0]) * t1, a[1] - Math.sin(t1 * Math.PI) * 1.35, a[2] + (b[2] - a[2]) * t1
                );
              }
            }
          }
        }

        const tk = c.props[6];
        for (let i = 0; i < tk.length && nTank < CAPS.tanks; i += 4) {
          const s = tk[i + 3];
          dummy.position.set(ox + tk[i], tk[i + 1], oz + tk[i + 2]);
          dummy.rotation.set(0, 0, 0);
          dummy.scale.set(s, s, s);
          dummy.updateMatrix();
          inst.tanks.setMatrixAt(nTank++, dummy.matrix);
        }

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

        const bs = c.props[9];
        for (let i = 0; i < bs.length && nBus < CAPS.busStops; i += 4) {
          dummy.position.set(ox + bs[i], bs[i + 1], oz + bs[i + 2]);
          dummy.rotation.set(0, bs[i + 3], 0);
          dummy.scale.set(1, 1, 1);
          dummy.updateMatrix();
          inst.busStops.setMatrixAt(nBus++, dummy.matrix);
        }

        const rk = c.props[10];
        for (let i = 0; i < rk.length && nRock < CAPS.rocks; i += 5) {
          const s = rk[i + 3];
          dummy.position.set(ox + rk[i], rk[i + 1], oz + rk[i + 2]);
          dummy.rotation.set(0, rk[i + 4], 0);
          dummy.scale.set(s, s, s);
          dummy.updateMatrix();
          inst.rocks.setMatrixAt(nRock++, dummy.matrix);
        }

        const ac = c.props[11];
        for (let i = 0; i < ac.length && nAc < CAPS.acUnits; i += 5) {
          const s = ac[i + 4];
          dummy.position.set(ox + ac[i], ac[i + 1], oz + ac[i + 2]);
          dummy.rotation.set(0, ac[i + 3], 0);
          dummy.scale.set(s, s, s);
          dummy.updateMatrix();
          inst.acUnits.setMatrixAt(nAc++, dummy.matrix);
        }

        const ps = c.props[12];
        for (let i = 0; i < ps.length && nPost < CAPS.posters; i += 5) {
          dummy.position.set(ox + ps[i], ps[i + 1], oz + ps[i + 2]);
          dummy.rotation.set(0, ps[i + 3], 0);
          dummy.scale.set(1, 1, 1);
          dummy.updateMatrix();
          inst.posters.setMatrixAt(nPost++, dummy.matrix);
        }

        const ml = c.props[13];
        for (let i = 0; i < ml.length && nMetro < CAPS.metroLights; i += 5) {
          dummy.position.set(ox + ml[i], ml[i + 1], oz + ml[i + 2]);
          dummy.rotation.set(0, ml[i + 3], 0);
          dummy.scale.set(1, 1, 1);
          dummy.updateMatrix();
          inst.metroLights.setMatrixAt(nMetro++, dummy.matrix);
        }
      });

      const sets: Array<[THREE.InstancedMesh, number]> = [
        [inst.trunks, nTree], [inst.foliage, nTree],
        [inst.lampPoles, nLight], [inst.lampBulbs, nLight], [inst.lightCones, nLight],
        [inst.autos, nAuto], [inst.bikes, nBike], [inst.carts, nCart], [inst.cartBulbs, nBulb],
        [inst.poles, nPole], [inst.tanks, nTank], [inst.barriers, nBar],
        [inst.stalls, nStall], [inst.busStops, nBus], [inst.rocks, nRock],
        [inst.acUnits, nAc], [inst.posters, nPost], [inst.metroLights, nMetro],
      ];
      let instCount = 0;
      for (const [m, count] of sets) {
        m.count = count;
        m.instanceMatrix.needsUpdate = true;
        if (m.instanceColor) m.instanceColor.needsUpdate = true;
        if (count > 0) instCount += 1;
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
        instCount += 1;
      }

      activeSceneCalls = staticCount + instCount + 14; // + AI, peds, vehicles, player, beacon, sky, shafts
    };

    const streamChunks = (mgr: WasmChunkManager, px: number, pz: number) => {
      const delta = mgr.update(px, pz);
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
        const ax = added[i], az = added[i + 1];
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
        for (let pid = 0; pid < 14; pid++) props.push(mgr.get_chunk_props(ax, az, pid));
        const stats = mgr.get_chunk_stats(ax, az);
        chunkCache.set(key, {
          cx: ax, cz: az, positions, normals, uvs, colors, indices, props,
          district: stats?.district ?? "North Campus Heritage",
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
      const ac = added.length / 2, rc = removed.length / 2;
      lastDeltaLabel = rc > 0 ? `+${ac} / -${rc} chunks` : `+${ac} initial`;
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

      if (manager) {
        // Combine keyboard + mobile touch inputs
        const kbX = (keys.has("KeyD") || keys.has("ArrowRight") ? 1 : 0) - (keys.has("KeyA") || keys.has("ArrowLeft") ? 1 : 0);
        const kbY = (keys.has("KeyW") || keys.has("ArrowUp") ? 1 : 0) - (keys.has("KeyS") || keys.has("ArrowDown") ? 1 : 0);
        const t = touchInputRef.current;
        const inputX = Math.max(-1, Math.min(1, kbX + t.steerX));
        const inputY = Math.max(-1, Math.min(1, kbY + t.throttleY));
        const sprintOrDrift = keys.has("ShiftLeft") || keys.has("ShiftRight") || keys.has("Space") || t.sprintOrDrift;
        const jump = keys.has("Space") || t.jump;

        manager.step_physics(dt, inputX, inputY, camYaw, sprintOrDrift, jump);

        // Read Rust physics snapshots
        const pState = manager.get_player_state();
        const px = pState[0], py = pState[1], pz = pState[2], pYaw = pState[3];
        const pSpeed = pState[4];
        const inVehicleIdx = pState[7];
        const nearestVehDist = pState[8];
        const inVehicle = inVehicleIdx >= 0;

        // Sync third-person rigged Soldier.glb protagonist
        if (playerRig) {
          playerRig.root.visible = !inVehicle;
          if (!inVehicle) {
            playerRig.root.position.set(px, py, pz);
            playerRig.root.rotation.y = pYaw;
            playerRig.update(dt, pSpeed, false);
          }
        }

        // Sync drivable sculpted Indian vehicle rigs
        const vState = manager.get_vehicles_state();
        const vCount = vState.length / 11;
        while (vehicleRigs.length < vCount) {
          const rig = createVehicleRig(vState[vehicleRigs.length * 11]);
          scene.add(rig.root);
          vehicleRigs.push(rig);
        }
        let activeVehYaw = pYaw;
        for (let i = 0; i < vCount; i++) {
          const base = i * 11;
          const vx = vState[base + 1], vy = vState[base + 2], vz = vState[base + 3];
          const vYaw = vState[base + 4], steer = vState[base + 6], spin = vState[base + 7];
          const pitch = vState[base + 8], roll = vState[base + 9], braking = vState[base + 10] > 0.5;
          const rig = vehicleRigs[i];
          rig.root.position.set(vx, vy, vz);
          rig.root.rotation.y = vYaw;
          rig.bodyTilt.rotation.x = pitch;
          rig.bodyTilt.rotation.z = roll;
          rig.tailLightMat.emissiveIntensity = braking ? 4.4 : 1.7;
          for (const w of rig.wheels) w.rotation.x = -spin;
          for (const fp of rig.frontPivots) fp.rotation.y = steer;
          if (i === inVehicleIdx) activeVehYaw = vYaw;
        }

        // Sync AI traffic InstancedMeshes
        const aiState = manager.get_ai_cars_state();
        let nAi = 0;
        for (let i = 0; i < aiState.length && nAi < CAPS.aiCars; i += 6) {
          dummy.position.set(aiState[i], aiState[i + 1], aiState[i + 2]);
          dummy.rotation.set(0, aiState[i + 3], 0);
          dummy.scale.set(1, 1, 1);
          dummy.updateMatrix();
          inst.aiCars.setMatrixAt(nAi, dummy.matrix);
          inst.aiTails.setMatrixAt(nAi, dummy.matrix);
          inst.aiCars.setColorAt(nAi, AI_CAR_PALETTE[Math.floor(aiState[i + 4]) % AI_CAR_PALETTE.length]);
          nAi++;
        }
        inst.aiCars.count = nAi;
        inst.aiTails.count = nAi;
        inst.aiCars.instanceMatrix.needsUpdate = true;
        inst.aiTails.instanceMatrix.needsUpdate = true;
        if (inst.aiCars.instanceColor) inst.aiCars.instanceColor.needsUpdate = true;

        // Sync varied Soldier.glb campus pedestrians (distance-culled for 60 FPS mobile)
        const pedState = manager.get_pedestrians_state();
        const pedCount = pedState.length / 6;
        for (let i = 0; i < pedState.length; i += 6) {
          const pedX = pedState[i], pedY = pedState[i + 1], pedZ = pedState[i + 2];
          const pedYaw = pedState[i + 3];
          const seedId = Math.round(pedState[i + 5]);
          const dSq = (pedX - px) * (pedX - px) + (pedZ - pz) * (pedZ - pz);
          const visible = dSq < charCullDistSq;
          let rig = civilianRigs.get(seedId);
          if (!rig && visible) {
            rig = createCivilianRig(seedId, isMobile);
            scene.add(rig.root);
            civilianRigs.set(seedId, rig);
          }
          if (rig) {
            rig.root.visible = visible;
            if (visible) {
              rig.root.position.set(pedX, pedY, pedZ);
              rig.root.rotation.y = pedYaw;
              rig.update(dt, 2.2, false);
            }
          }
        }

        // Sync uniformed Delhi Police officers (Soldier.glb khaki uniform tint)
        const offState = manager.get_police_officers_state();
        const policeOfficersCount = offState.length / 7;
        for (let i = 0; i < offState.length; i += 7) {
          const ox = offState[i], oy = offState[i + 1], oz = offState[i + 2];
          const oYaw = offState[i + 3];
          const officerId = Math.round(offState[i + 5]);
          const chasing = offState[i + 6] > 0.5;
          const dSq = (ox - px) * (ox - px) + (oz - pz) * (oz - pz);
          const visible = dSq < charCullDistSq || chasing;
          let rig = policeOfficerRigs.get(officerId);
          if (!rig && visible) {
            rig = createPoliceOfficerRig(officerId, isMobile);
            scene.add(rig.root);
            policeOfficerRigs.set(officerId, rig);
          }
          if (rig) {
            rig.root.visible = visible;
            if (visible) {
              rig.root.position.set(ox, oy, oz);
              rig.root.rotation.y = oYaw;
              rig.update(dt, chasing ? 6.5 : 1.5, chasing);
            }
          }
        }

        // Sync white-and-blue Delhi Police PCR patrol cars with flashing red/blue bloom beacons
        const pcrState = manager.get_police_cars_state();
        const pcrCount = pcrState.length / 6;
        while (policeCarRigs.length < pcrCount) {
          const pcr = createPoliceCarRig();
          scene.add(pcr.root);
          policeCarRigs.push(pcr);
        }
        const sirenFlip = Math.floor(elapsed * 7.5) % 2 === 0;
        for (let i = 0; i < pcrCount; i++) {
          const base = i * 6;
          const cx = pcrState[base], cy = pcrState[base + 1], cz = pcrState[base + 2];
          const cYaw = pcrState[base + 3], sirenOn = pcrState[base + 4] > 0.5, braking = pcrState[base + 5] > 0.5;
          const rig = policeCarRigs[i];
          rig.root.position.set(cx, cy, cz);
          rig.root.rotation.y = cYaw;
          rig.tailLightMat.emissiveIntensity = braking ? 4.4 : 1.7;
          if (sirenOn) {
            // Alternating high-intensity emissive beacons trigger UnrealBloomPass!
            rig.redBeaconMat.emissiveIntensity = sirenFlip ? 5.2 : 0.35;
            rig.blueBeaconMat.emissiveIntensity = sirenFlip ? 0.35 : 5.2;
          } else {
            // Subtle idle patrol glint so PCRs are clearly identifiable at night & golden hour
            rig.redBeaconMat.emissiveIntensity = 0.85;
            rig.blueBeaconMat.emissiveIntensity = 0.85;
          }
        }

        // Read GTA Wanted Star state
        const wState = manager.get_wanted_state();
        const wantedStars = Math.round(wState[0] ?? 0);
        const bustedFlash = wState[3] ?? 0;
        const lastFine = Math.round(wState[4] ?? 0);

        // Sync mission checkpoint beacon
        const m = manager.get_mission_state();
        const mx = m.x, mz = m.z, mName = m.name, mPar = m.par_time, mElapsed = m.elapsed;
        const mCash = m.cash, mDone = m.completed, mPayout = m.last_payout;
        m.free();

        if (mPayout > 0) {
          toastAmount = mPayout;
          toastUntil = now + 2600;
        }
        beaconMesh.position.set(mx, 0, mz);
        ringMesh.scale.setScalar(1.0 + Math.sin(elapsed * 4.5) * 0.08);
        beaconMat.opacity = 0.22 + Math.sin(elapsed * 3.0) * 0.06;

        // Gently auto-follow vehicle heading when driving & not dragging camera
        if (inVehicle && !isDragging && Math.abs(pSpeed) > 1.5) {
          let diff = activeVehYaw - camYaw;
          while (diff > Math.PI) diff -= Math.PI * 2;
          while (diff < -Math.PI) diff += Math.PI * 2;
          camYaw += diff * (1 - Math.exp(-3.4 * dt));
        }

        // Smooth third-person follow camera
        const followDist = inVehicle ? 9.4 + Math.min(3.5, pSpeed * 0.09) : 6.4;
        const followHeight = inVehicle ? 2.4 : 1.7;
        desiredTarget.set(px, py + followHeight, pz);
        desiredCamPos.set(
          px + Math.sin(camYaw) * Math.cos(camPitch) * followDist,
          py + followHeight + Math.sin(camPitch) * followDist,
          pz + Math.cos(camYaw) * Math.cos(camPitch) * followDist
        );
        const lerpF = 1 - Math.exp(-10.0 * dt);
        camTargetSmooth.lerp(desiredTarget, lerpF);
        camPosSmooth.lerp(desiredCamPos, lerpF);
        camera.position.copy(camPosSmooth);
        camera.lookAt(camTargetSmooth);

        // Stream chunks seamlessly around player
        streamChunks(manager, px, pz);

        // Update circular MiniMap snapshot directly (zero React re-render overhead!)
        miniMapRef.current.px = px;
        miniMapRef.current.pz = pz;
        miniMapRef.current.camYaw = camYaw;
        miniMapRef.current.vehicles = vState;
        miniMapRef.current.aiCars = aiState;
        miniMapRef.current.policeCars = pcrState;
        miniMapRef.current.missionX = mx;
        miniMapRef.current.missionZ = mz;

        skyDome.position.set(px, 0, pz);
        shaftGroup.position.set(px, 0, pz);
        shaftMat.uniforms.uTime.value = elapsed;
        const snapX = Math.floor(px / shadowTexelWorld) * shadowTexelWorld;
        const snapZ = Math.floor(pz / shadowTexelWorld) * shadowTexelWorld;
        sunLight.position.set(snapX + atmo.sunDir.x * 240, atmo.sunDir.y * 240, snapZ + atmo.sunDir.z * 240);
        sunLight.target.position.set(snapX, 0, snapZ);
        sunLight.target.updateMatrixWorld();

        if (now - lastHudUpdate > 160) {
          lastHudUpdate = now;
          const active = chunkCache.get(chunkKey(lastCenterX, lastCenterZ));
          const highlightActive = now < newHighlightUntil;
          const cells: ChunkCellView[] = [];
          for (let dz = -1; dz <= 1; dz++) {
            for (let dx = -1; dx <= 1; dx++) {
              const cx = lastCenterX + dx, cz = lastCenterZ + dz;
              cells.push({ cx, cz, isCenter: dx === 0 && dz === 0, isNew: highlightActive && recentNewKeys.has(chunkKey(cx, cz)) });
            }
          }
          setHud({
            cx: lastCenterX,
            cz: lastCenterZ,
            district: active?.district ?? "North Campus Heritage",
            loadedCount: chunkCache.size,
            drawCalls: activeSceneCalls,
            fps: lastFps,
            inVehicle,
            canEnter: !inVehicle && nearestVehDist >= 0 && nearestVehDist < 6.5,
            speedKmh: Math.round(pSpeed * 3.6),
            cash: mCash,
            wantedStars,
            bustedFlash,
            lastFine,
            policeCarsCount: pcrCount,
            policeOfficersCount,
            pedCount,
            missionName: mName,
            missionDist: Math.round(Math.hypot(mx - px, mz - pz)),
            missionTime: mElapsed,
            missionPar: mPar,
            missionsDone: mDone,
            lastPayout: now < toastUntil ? toastAmount : 0,
            lastDelta: lastDeltaLabel,
            cells,
          });
        }
      }

      applyAtmosphere(dt);
      renderer.info.reset();
      composer.render();
    };

    let initStage = "Fetching WASM & character GLB model";
    const tBootStart = performance.now();
    const reportError = (stage: string, err: unknown) => {
      if (disposed) return;
      const detail = err instanceof Error ? err.message : String(err);
      const message = `[${stage}] ${detail}`;
      console.error("World Engine init error:", message, err);
      setErrorMsg(message);
      setStatus("error");
    };

    Promise.all([loadWorldGenWasm(), loadCharacterModel()])
      .then(([wasm]) => {
        if (disposed) return;
        try {
          initStage = "Constructing WasmChunkManager & Rapier3D";
          manager = new wasm.WasmChunkManager(WORLD_SEED);
          initStage = "Spawning rigged Soldier.glb protagonist";
          playerRig = createProtagonistRig(isMobile);
          playerRig.root.position.set(ZONES.campus.x, 0.08, ZONES.campus.z);
          playerRig.root.rotation.y = Math.PI;
          scene.add(playerRig.root);
          initStage = "Streaming initial 3×3 chunks & center colliders";
          streamChunks(manager, ZONES.campus.x, ZONES.campus.z);
          initStage = "Configuring atmosphere & first render";
          applyAtmosphere(0);
          renderer.info.reset();
          composer.render();
          setStatus("ready");
          console.info(
            `[OpenWorld] Ready in ${Math.round(performance.now() - tBootStart)}ms (draws: ${activeSceneCalls}, mobile: ${isMobile})`
          );
          prevTime = performance.now();
          rafId = requestAnimationFrame(tick);
        } catch (err) {
          reportError(initStage, err);
        }
      })
      .catch((err) => {
        reportError(initStage, err);
      });

    return () => {
      disposed = true;
      cancelAnimationFrame(rafId);
      toggleVehicleRef.current = null;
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

      mergedMeshes.forEach((m) => { if (m) { staticGroup.remove(m); m.geometry.dispose(); } });
      if (cableLines) { scene.remove(cableLines); cableLines.geometry.dispose(); }
      cableMat.dispose();
      Object.values(geos).forEach((g) => g.dispose());
      playerRig?.dispose();
      vehicleRigs.forEach((r) => r.dispose());
      civilianRigs.forEach((r) => r.dispose());
      policeOfficerRigs.forEach((r) => r.dispose());
      policeCarRigs.forEach((r) => r.dispose());
      beaconGeo.dispose(); beaconMat.dispose(); ringGeo.dispose(); ringMat.dispose();
      aiCarMat.dispose(); aiTailMat.dispose();
      borderTemplate.geometry.dispose(); (borderTemplate.material as THREE.Material).dispose();
      lightConeMat.dispose(); shaftGeo.dispose(); shaftMat.dispose(); skyGeo.dispose(); skyMat.dispose();
      materialSet.dispose(); renderTarget.dispose(); composer.dispose();
      if (manager) manager.free();
      renderer.dispose();
      if (renderer.domElement.parentNode === container) container.removeChild(renderer.domElement);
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
        data-in-vehicle={hud.inVehicle ? "1" : "0"}
        data-scene-draws={hud.drawCalls}
        data-wanted-stars={hud.wantedStars}
        data-pedestrians={hud.pedCount}
        data-police-cars={hud.policeCarsCount}
        data-police-officers={hud.policeOfficersCount}
        aria-label="Playable 3D Delhi University North Campus GTA open world"
      />

      {status === "ready" && (
        <>
          <button
            type="button"
            id="btn-toggle-stats"
            className={`stats-toggle-btn${showStats ? " is-active" : ""}`}
            onClick={toggleStats}
            aria-expanded={showStats}
          >
            {showStats ? "Close Stats" : `Stats · ${hud.fps} FPS`}
          </button>

          {showStats && (
            <aside className="hud-panel" id="chunk-telemetry-hud">
              <div className="hud-header">
                <h1 className="hud-title">Delhi North Campus</h1>
                <span className="hud-step">{hud.drawCalls} DRAWS · {hud.fps} FPS</span>
              </div>

              <div className="hud-metrics">
                <div className="metric-item">
                  <span className="metric-label">Chunk</span>
                  <span className="metric-value" id="hud-chunk-coord">({hud.cx}, {hud.cz})</span>
                </div>
                <div className="metric-item">
                  <span className="metric-label">District</span>
                  <span className="metric-value-text" id="hud-district">{hud.district}</span>
                </div>
              </div>

              <div className="zone-section">
                <span className="metric-label">Jump to Zone</span>
                <div className="zone-grid">
                  {Object.entries(ZONES).map(([key, z]) => (
                    <button key={key} type="button" id={`btn-zone-${key}`} className="zone-btn" onClick={() => jumpToZone(key)}>
                      {z.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid-section">
                <div className="grid-header">
                  <span>Active 3×3 Grid ({hud.loadedCount}/9)</span>
                  <span className="grid-delta" id="hud-delta">{hud.lastDelta}</span>
                </div>
                <div className="chunk-grid" id="hud-chunk-grid">
                  {hud.cells.map((cell) => (
                    <div key={`${cell.cx},${cell.cz}`} className={`chunk-cell${cell.isCenter ? " is-center" : ""}${cell.isNew && !cell.isCenter ? " is-new" : ""}`}>
                      {cell.cx},{cell.cz}
                    </div>
                  ))}
                </div>
              </div>
            </aside>
          )}

          {/* Top-right Controls */}
          <div className="hud-actions">
            <div className="time-toggle" id="time-mode-bar">
              {(["golden", "noon", "night", "cycle"] as TimeMode[]).map((mode) => (
                <button key={mode} type="button" id={`btn-time-${mode}`} className={`time-btn${timeMode === mode ? " is-active" : ""}`} onClick={() => selectTimeMode(mode)}>
                  {mode === "golden" ? "Golden" : mode === "noon" ? "Noon" : mode === "night" ? "Night" : "Cycle"}
                </button>
              ))}
            </div>
            <button type="button" id="btn-toggle-bloom" className={`hud-btn${bloomEnabled ? " is-active" : ""}`} onClick={toggleBloom}>
              {bloomEnabled ? "Bloom: On" : "Bloom: Off"}
            </button>
            <button type="button" id="btn-toggle-grid" className={`hud-btn${showGrid ? " is-active" : ""}`} onClick={toggleGrid}>
              {showGrid ? "Hide Grid" : "Grid"}
            </button>
          </div>

          {/* GTA Cash, Wanted Stars, Mission & Speedometer */}
          <div className="gta-status">
            <div className="cash-badge" id="hud-cash">₹{hud.cash.toLocaleString("en-IN")}</div>
            <div
              className={`wanted-stars${hud.wantedStars > 0 ? " is-flashing" : ""}`}
              id="hud-wanted"
              aria-label={`Wanted level ${hud.wantedStars} of 5`}
            >
              {[1, 2, 3, 4, 5].map((star) => (
                <span key={star} className={`wanted-star${star <= hud.wantedStars ? " is-active" : ""}`}>
                  ★
                </span>
              ))}
            </div>
            <div className="mission-card" id="hud-mission">
              <span className="mission-label">Delivery #{hud.missionsDone + 1}</span>
              <span className="mission-target">{hud.missionName}</span>
              <span className="mission-meta">{hud.missionDist}m · {hud.missionTime.toFixed(1)}s / {hud.missionPar.toFixed(0)}s</span>
            </div>
            {hud.inVehicle && <div className="speedo-badge" id="hud-speed">{hud.speedKmh} km/h</div>}
          </div>

          {hud.bustedFlash > 0 && (
            <div className="busted-toast" id="hud-busted">
              <span className="busted-title">Busted</span>
              <span className="busted-sub">Delhi Police Challan · -₹{hud.lastFine}</span>
            </div>
          )}

          {hud.lastPayout > 0 && (
            <div className="payout-toast" id="hud-payout">
              Checkpoint Clear! +₹{hud.lastPayout}
            </div>
          )}

          {(hud.canEnter || hud.inVehicle) && (
            <button type="button" id="btn-enter-vehicle" className="enter-prompt" onClick={handleToggleVehicle}>
              {hud.inVehicle ? "Press F / E to Exit Vehicle" : "Press F / E to Drive Vehicle"}
            </button>
          )}

          {/* Circular GTA-Style Mini-Map */}
          <MiniMap dataRef={miniMapRef} />

          {/* Mobile Virtual Thumbstick & Action Buttons */}
          <TouchControls
            inputRef={touchInputRef}
            inVehicle={hud.inVehicle}
            canEnter={hud.canEnter}
            onToggleVehicle={handleToggleVehicle}
          />

          <div className="hud-controls" id="controls-bar">
            <span className="control-hint"><span className="keycap">WASD</span> Move / Drive</span>
            <span className="control-hint"><span className="keycap">F</span> Enter / Exit</span>
            <span className="control-hint"><span className="keycap">Space</span> Jump / Drift</span>
            <span className="control-hint"><span className="keycap">Shift</span> Sprint</span>
            <span className="control-hint"><span className="keycap">Drag</span> Camera</span>
            <span className="control-hint"><span className="keycap">T</span> Time</span>
          </div>
        </>
      )}

      {status === "loading" && (
        <div className="status-overlay" id="wasm-loading">
          <div className="status-card">
            <div className="status-spinner" />
            <h1 className="status-title">Booting Rapier3D &amp; Delhi World…</h1>
            <p className="status-subtitle">
              Compiling chunk colliders, Indian vehicles, AI traffic &amp; campus pedestrians.
            </p>
          </div>
        </div>
      )}

      {status === "error" && (
        <div className="status-overlay" id="wasm-error">
          <div className="status-card">
            <h1 className="status-title">Failed to Start Game Engine</h1>
            <p className="status-subtitle" style={{ fontFamily: "var(--font-mono), monospace", fontSize: "12px", wordBreak: "break-word" }}>
              {errorMsg}
            </p>
            <button
              type="button"
              id="btn-retry-boot"
              className="hud-btn is-active"
              onClick={() => window.location.reload()}
            >
              Reload
            </button>
          </div>
        </div>
      )}
    </>
  );
}
