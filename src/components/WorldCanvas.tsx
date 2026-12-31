"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import * as THREE from "three";
import { loadWorldGenWasm } from "@/lib/wasm";
import type { WasmChunkManager } from "@/wasm/world_gen";

const CHUNK_SIZE = 200;
const WORLD_SEED = 20261231;

const INITIAL_SPAWN = {
  x: 118,
  y: 44,
  z: 162,
  yaw: 0.56,
  pitch: -0.34,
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
  triangles: number;
  fps: number;
  lastDelta: string;
  cells: ChunkCellView[];
}

function chunkKey(cx: number, cz: number): string {
  return `${cx},${cz}`;
}

function createSkyDome(): THREE.Mesh {
  const skyGeo = new THREE.SphereGeometry(900, 32, 16);
  const skyMat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
    uniforms: {
      topColor: { value: new THREE.Color(0x4b89c8) },
      midColor: { value: new THREE.Color(0xaecce8) },
      horizonColor: { value: new THREE.Color(0xdce8f4) },
      groundColor: { value: new THREE.Color(0xd2dde6) },
    },
    vertexShader: `
      varying vec3 vWorldPosition;
      void main() {
        vec4 worldPosition = modelMatrix * vec4(position, 1.0);
        vWorldPosition = worldPosition.xyz;
        gl_Position = projectionMatrix * viewMatrix * worldPosition;
      }
    `,
    fragmentShader: `
      uniform vec3 topColor;
      uniform vec3 midColor;
      uniform vec3 horizonColor;
      uniform vec3 groundColor;
      varying vec3 vWorldPosition;
      void main() {
        float h = normalize(vWorldPosition).y;
        vec3 col;
        if (h >= 0.0) {
          float t1 = smoothstep(0.0, 0.22, h);
          float t2 = smoothstep(0.20, 0.85, h);
          col = mix(horizonColor, midColor, t1);
          col = mix(col, topColor, t2);
        } else {
          col = mix(horizonColor, groundColor, smoothstep(0.0, -0.35, h));
        }
        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });
  return new THREE.Mesh(skyGeo, skyMat);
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
    color: 0x1d5b8c,
    transparent: true,
    opacity: 0.72,
  });
  return new THREE.LineSegments(geo, mat);
}

export default function WorldCanvas() {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const showGridRef = useRef<boolean>(false);
  const gridGroupRef = useRef<THREE.Group | null>(null);
  const resetFnRef = useRef<(() => void) | null>(null);

  const [status, setStatus] = useState<"loading" | "ready" | "error">("loading");
  const [errorMsg, setErrorMsg] = useState<string>("");
  const [showGrid, setShowGrid] = useState<boolean>(false);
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
    triangles: 0,
    fps: 60,
    lastDelta: "Initial 3x3 load",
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

  const handleReset = useCallback(() => {
    resetFnRef.current?.();
  }, []);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    let disposed = false;
    let rafId = 0;
    let manager: WasmChunkManager | null = null;

    // Scene setup
    const scene = new THREE.Scene();
    scene.fog = new THREE.Fog(0xd8e6f3, 190, 325);

    const camera = new THREE.PerspectiveCamera(
      60,
      container.clientWidth / Math.max(container.clientHeight, 1),
      0.5,
      1200
    );
    camera.rotation.order = "YXZ";

    const renderer = new THREE.WebGLRenderer({
      antialias: true,
      powerPreference: "high-performance",
    });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.setSize(container.clientWidth, container.clientHeight);
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.05;
    container.appendChild(renderer.domElement);

    // Sky dome follows camera horizontally so the horizon is always seamless
    const skyDome = createSkyDome();
    scene.add(skyDome);

    // Balanced daylight lighting rig
    const hemiLight = new THREE.HemisphereLight(0xcfe4fb, 0x7d8a74, 0.85);
    scene.add(hemiLight);

    const sunLight = new THREE.DirectionalLight(0xfff5e4, 2.0);
    sunLight.castShadow = true;
    sunLight.shadow.mapSize.set(2048, 2048);
    sunLight.shadow.camera.near = 20;
    sunLight.shadow.camera.far = 520;
    const shadowHalf = 190;
    sunLight.shadow.camera.left = -shadowHalf;
    sunLight.shadow.camera.right = shadowHalf;
    sunLight.shadow.camera.top = shadowHalf;
    sunLight.shadow.camera.bottom = -shadowHalf;
    sunLight.shadow.bias = -0.0005;
    sunLight.shadow.normalBias = 0.04;
    scene.add(sunLight);
    scene.add(sunLight.target);

    const fillLight = new THREE.DirectionalLight(0xb8d4f2, 0.45);
    fillLight.position.set(-140, 90, -160);
    scene.add(fillLight);

    // Shared material for all streamed chunks (1 draw call per chunk = 9 draw calls total!)
    const chunkMaterial = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.86,
      metalness: 0.04,
      flatShading: true,
    });

    const chunkGroup = new THREE.Group();
    scene.add(chunkGroup);

    const gridGroup = new THREE.Group();
    gridGroup.visible = showGridRef.current;
    scene.add(gridGroup);
    gridGroupRef.current = gridGroup;

    // Active chunk mesh registry
    const chunkMeshes = new Map<string, THREE.Mesh>();
    const chunkBorders = new Map<string, THREE.LineSegments>();
    const chunkStats = new Map<
      string,
      { district: string; buildings: number; trees: number; triangles: number }
    >();
    const borderTemplate = createChunkBorderLines();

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
    let lastDeltaLabel = "Initial 3x3 load";
    let recentNewKeys = new Set<string>();
    let newHighlightUntil = 0;
    let lastCenterX = 0;
    let lastCenterZ = 0;

    const onKeyDown = (e: KeyboardEvent) => {
      const code = e.code;
      if (
        [
          "ArrowUp",
          "ArrowDown",
          "ArrowLeft",
          "ArrowRight",
          "Space",
        ].includes(code)
      ) {
        e.preventDefault();
      }
      if (code === "KeyG" && !e.repeat) {
        toggleGrid();
        return;
      }
      if (code === "KeyR" && !e.repeat) {
        resetFnRef.current?.();
        return;
      }
      keys.add(code);
    };

    const onKeyUp = (e: KeyboardEvent) => {
      keys.delete(e.code);
    };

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

      // Immediately unload distant chunks and dispose their GPU buffers
      for (let i = 0; i < removed.length; i += 2) {
        const rx = removed[i];
        const rz = removed[i + 1];
        const key = chunkKey(rx, rz);

        const mesh = chunkMeshes.get(key);
        if (mesh) {
          chunkGroup.remove(mesh);
          mesh.geometry.dispose();
          chunkMeshes.delete(key);
        }

        const border = chunkBorders.get(key);
        if (border) {
          gridGroup.remove(border);
          chunkBorders.delete(key);
        }

        chunkStats.delete(key);
      }

      // Build Three.js BufferGeometries for newly entered chunks from Rust WASM buffers
      const newSet = new Set<string>();
      for (let i = 0; i < added.length; i += 2) {
        const ax = added[i];
        const az = added[i + 1];
        const key = chunkKey(ax, az);
        newSet.add(key);

        const positions = mgr.get_chunk_positions(ax, az);
        const normals = mgr.get_chunk_normals(ax, az);
        const colors = mgr.get_chunk_colors(ax, az);
        const indices = mgr.get_chunk_indices(ax, az);

        const geometry = new THREE.BufferGeometry();
        geometry.setAttribute(
          "position",
          new THREE.BufferAttribute(positions, 3)
        );
        geometry.setAttribute("normal", new THREE.BufferAttribute(normals, 3));
        geometry.setAttribute("color", new THREE.BufferAttribute(colors, 3));
        geometry.setIndex(new THREE.BufferAttribute(indices, 1));
        geometry.computeBoundingSphere();

        const mesh = new THREE.Mesh(geometry, chunkMaterial);
        mesh.position.set(ax * CHUNK_SIZE, 0, az * CHUNK_SIZE);
        mesh.receiveShadow = true;
        mesh.castShadow = true;
        mesh.name = `chunk_${ax}_${az}`;
        chunkGroup.add(mesh);
        chunkMeshes.set(key, mesh);

        const border = borderTemplate.clone();
        border.position.set(ax * CHUNK_SIZE, 0, az * CHUNK_SIZE);
        gridGroup.add(border);
        chunkBorders.set(key, border);

        const stats = mgr.get_chunk_stats(ax, az);
        if (stats) {
          chunkStats.set(key, {
            district: stats.district,
            buildings: stats.building_count,
            trees: stats.tree_count,
            triangles: stats.triangle_count,
          });
          stats.free();
        }
      }

      recentNewKeys = newSet;
      newHighlightUntil = performance.now() + 1400;
      lastDeltaLabel =
        removedCount > 0
          ? `+${addedCount} / -${removedCount} chunks`
          : `+${addedCount} initial`;
    };

    const publishHud = (fps: number) => {
      let totalBuildings = 0;
      let totalTrees = 0;
      let totalTriangles = 0;
      chunkStats.forEach((s) => {
        totalBuildings += s.buildings;
        totalTrees += s.trees;
        totalTriangles += s.triangles;
      });

      const activeStats = chunkStats.get(chunkKey(lastCenterX, lastCenterZ));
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
        district: activeStats?.district ?? "Campus Quad",
        loadedCount: chunkMeshes.size,
        buildings: totalBuildings,
        trees: totalTrees,
        triangles: totalTriangles,
        fps,
        lastDelta: lastDeltaLabel,
        cells,
      });
    };

    // Main animation loop
    const forwardVec = new THREE.Vector3();
    const rightVec = new THREE.Vector3();
    const moveDir = new THREE.Vector3();
    let prevTime = performance.now();
    let frameCount = 0;
    let fpsAccum = 0;
    let lastFps = 60;
    let lastHudUpdate = 0;

    const tick = (now: number) => {
      if (disposed) return;
      rafId = requestAnimationFrame(tick);

      const dt = Math.min((now - prevTime) / 1000, 0.05);
      prevTime = now;

      frameCount += 1;
      fpsAccum += dt;
      if (fpsAccum >= 0.4) {
        lastFps = Math.round(frameCount / fpsAccum);
        frameCount = 0;
        fpsAccum = 0;
      }

      // Free-roam horizontal movement projected along camera yaw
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

      // Keep sky dome & shadow frustum anchored around the roaming player
      skyDome.position.set(pos.x, 0, pos.z);
      sunLight.position.set(pos.x + 120, 175, pos.z + 95);
      sunLight.target.position.set(pos.x, 0, pos.z);
      sunLight.target.updateMatrixWorld();

      if (manager) {
        streamChunks(manager);
      }

      renderer.render(scene, camera);

      if (now - lastHudUpdate > 120) {
        lastHudUpdate = now;
        publishHud(lastFps);
      }
    };

    // Initialize Rust WASM and stream initial 3x3 grid
    loadWorldGenWasm()
      .then((wasm) => {
        if (disposed) return;
        manager = new wasm.WasmChunkManager(WORLD_SEED);
        streamChunks(manager);
        publishHud(60);
        setStatus("ready");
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
      resetFnRef.current = null;
      gridGroupRef.current = null;

      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
      window.removeEventListener("blur", onBlur);
      window.removeEventListener("resize", onResize);
      renderer.domElement.removeEventListener("pointerdown", onPointerDown);
      renderer.domElement.removeEventListener("pointermove", onPointerMove);
      renderer.domElement.removeEventListener("pointerup", onPointerUp);
      renderer.domElement.removeEventListener("pointercancel", onPointerUp);
      renderer.domElement.removeEventListener("wheel", onWheel);

      chunkMeshes.forEach((mesh) => {
        chunkGroup.remove(mesh);
        mesh.geometry.dispose();
      });
      chunkMeshes.clear();
      chunkBorders.clear();
      borderTemplate.geometry.dispose();
      (borderTemplate.material as THREE.Material).dispose();
      chunkMaterial.dispose();
      skyDome.geometry.dispose();
      (skyDome.material as THREE.Material).dispose();

      if (manager) {
        manager.free();
        manager = null;
      }

      renderer.dispose();
      if (renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement);
      }
    };
  }, [toggleGrid]);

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
              <span className="hud-step">STEP 1 · WASM</span>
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
                <span className="metric-label">Altitude / FPS</span>
                <span className="metric-value" id="hud-perf">
                  {hud.y.toFixed(0)}m · {hud.fps}
                </span>
              </div>
              <div className="metric-item">
                <span className="metric-label">Buildings / Trees</span>
                <span className="metric-value" id="hud-entities">
                  {hud.buildings} / {hud.trees}
                </span>
              </div>
              <div className="metric-item">
                <span className="metric-label">Triangles</span>
                <span className="metric-value" id="hud-triangles">
                  {(hud.triangles / 1000).toFixed(1)}k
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
            <h1 className="status-title">Initializing Rust WASM ChunkManager…</h1>
            <p className="status-subtitle">
              Streaming the initial 3×3 grid of 200m × 200m city and campus chunks.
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
