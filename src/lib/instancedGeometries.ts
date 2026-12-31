import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";

function normalizeForMerge(geo: THREE.BufferGeometry): THREE.BufferGeometry {
  const nonIdx = geo.index ? geo.toNonIndexed() : geo.clone();
  if (!nonIdx.getAttribute("normal")) nonIdx.computeVertexNormals();
  if (!nonIdx.getAttribute("uv")) {
    const count = nonIdx.getAttribute("position").count;
    nonIdx.setAttribute("uv", new THREE.BufferAttribute(new Float32Array(count * 2), 2));
  }
  geo.dispose();
  return nonIdx;
}

function mergeParts(parts: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const merged = mergeGeometries(parts.map(normalizeForMerge));
  if (!merged) throw new Error("Failed to merge instanced prop geometry");
  merged.computeBoundingSphere();
  return merged;
}

export function createTreeTrunkGeometry(): THREE.BufferGeometry {
  const mainTrunk = new THREE.CylinderGeometry(0.18, 0.30, 3.0, 6, 1);
  mainTrunk.translate(0, 1.5, 0);
  const rootFlare = new THREE.CylinderGeometry(0.28, 0.44, 0.65, 6, 1);
  rootFlare.translate(0, 0.32, 0);
  return mergeParts([mainTrunk, rootFlare]);
}

export function createTreeFoliageGeometry(): THREE.BufferGeometry {
  const lobes: Array<[number, number, number, number, number, number]> = [
    [0.0, 4.4, 0.0, 2.35, 1.95, 2.25],
    [-1.15, 3.85, 0.65, 1.55, 1.35, 1.55],
    [1.1, 4.05, -0.55, 1.65, 1.45, 1.5],
    [0.3, 5.65, 0.25, 1.5, 1.35, 1.45],
  ];
  const parts = lobes.map(([x, y, z, sx, sy, sz], idx) => {
    const g = new THREE.IcosahedronGeometry(1.0, 1);
    const pos = g.getAttribute("position") as THREE.BufferAttribute;
    for (let i = 0; i < pos.count; i++) {
      const vx = pos.getX(i);
      const vy = pos.getY(i);
      const vz = pos.getZ(i);
      const wobble = 1.0 + 0.14 * Math.sin(vx * 3.7 + idx * 1.9) * Math.cos(vz * 3.2 - vy * 2.1);
      pos.setXYZ(i, vx * sx * wobble + x, vy * sy * wobble + y, vz * sz * wobble + z);
    }
    g.computeVertexNormals();
    return g;
  });
  return mergeParts(parts);
}

export function createStreetlightPoleGeometry(): THREE.BufferGeometry {
  const baseCollar = new THREE.CylinderGeometry(0.14, 0.20, 0.85, 6);
  baseCollar.translate(0, 0.425, 0);
  const pole = new THREE.CylinderGeometry(0.085, 0.13, 5.8, 6);
  pole.translate(0, 3.25, 0);
  const arm = new THREE.BoxGeometry(1.62, 0.10, 0.12);
  arm.rotateZ(0.12);
  arm.translate(0.76, 6.18, 0);
  const housing = new THREE.BoxGeometry(0.56, 0.14, 0.30);
  housing.translate(1.48, 6.26, 0);
  return mergeParts([baseCollar, pole, arm, housing]);
}

export function createStreetlightBulbGeometry(): THREE.BufferGeometry {
  const bulb = new THREE.BoxGeometry(0.44, 0.08, 0.22);
  bulb.translate(1.48, 6.16, 0);
  bulb.computeBoundingSphere();
  return bulb;
}

export function createLightConeGeometry(): THREE.BufferGeometry {
  const coneHeight = 6.12;
  const cone = new THREE.CylinderGeometry(0.24, 3.9, coneHeight, 10, 1, true);
  cone.translate(1.48, 6.14 - coneHeight * 0.5, 0);
  cone.computeBoundingSphere();
  return cone;
}

/** Iconic yellow-and-green Delhi auto-rickshaw silhouette. */
export function createAutoRickshawGeometry(): THREE.BufferGeometry {
  const lower = new THREE.BoxGeometry(1.32, 0.68, 2.35);
  lower.translate(0, 0.58, 0);
  const canopy = new THREE.BoxGeometry(1.26, 0.78, 1.65);
  canopy.translate(0, 1.32, -0.20);
  const roof = new THREE.BoxGeometry(1.32, 0.16, 1.72);
  roof.translate(0, 1.76, -0.20);
  const frontShield = new THREE.BoxGeometry(1.18, 0.52, 0.14);
  frontShield.rotateX(-0.22);
  frontShield.translate(0, 1.15, 0.72);
  const w1 = new THREE.CylinderGeometry(0.24, 0.24, 0.18, 8);
  w1.rotateZ(Math.PI / 2);
  w1.translate(0, 0.24, 0.96);
  const w2 = new THREE.CylinderGeometry(0.24, 0.24, 0.18, 8);
  w2.rotateZ(Math.PI / 2);
  w2.translate(-0.62, 0.24, -0.80);
  const w3 = new THREE.CylinderGeometry(0.24, 0.24, 0.18, 8);
  w3.rotateZ(Math.PI / 2);
  w3.translate(0.62, 0.24, -0.80);
  return mergeParts([lower, canopy, roof, frontShield, w1, w2, w3]);
}

/** Parked motorcycle / scooter silhouette. */
export function createBikeGeometry(): THREE.BufferGeometry {
  const body = new THREE.BoxGeometry(0.36, 0.42, 1.38);
  body.translate(0, 0.66, 0);
  const seat = new THREE.BoxGeometry(0.32, 0.14, 0.72);
  seat.translate(0, 0.90, -0.15);
  const handle = new THREE.BoxGeometry(0.76, 0.08, 0.08);
  handle.translate(0, 1.05, 0.55);
  const stem = new THREE.BoxGeometry(0.10, 0.48, 0.10);
  stem.rotateX(-0.28);
  stem.translate(0, 0.84, 0.54);
  const wf = new THREE.CylinderGeometry(0.28, 0.28, 0.12, 8);
  wf.rotateZ(Math.PI / 2);
  wf.translate(0, 0.28, 0.68);
  const wr = new THREE.CylinderGeometry(0.28, 0.28, 0.12, 8);
  wr.rotateZ(Math.PI / 2);
  wr.translate(0, 0.28, -0.68);
  return mergeParts([body, seat, handle, stem, wf, wr]);
}

/** Wooden chai tapri / momo street-food cart with overhead tarp frame. */
export function createChaiCartGeometry(): THREE.BufferGeometry {
  const counter = new THREE.BoxGeometry(2.4, 0.95, 1.2);
  counter.translate(0, 0.78, 0);
  const roof = new THREE.BoxGeometry(2.7, 0.14, 1.65);
  roof.rotateX(0.08);
  roof.translate(0, 2.28, 0);
  const posts: THREE.BufferGeometry[] = [];
  for (const px of [-1.1, 1.1]) {
    for (const pz of [-0.52, 0.52]) {
      const p = new THREE.BoxGeometry(0.09, 1.38, 0.09);
      p.translate(px, 1.56, pz);
      posts.push(p);
    }
  }
  const w1 = new THREE.CylinderGeometry(0.28, 0.28, 0.12, 8);
  w1.rotateZ(Math.PI / 2);
  w1.translate(-1.26, 0.28, 0);
  const w2 = new THREE.CylinderGeometry(0.28, 0.28, 0.12, 8);
  w2.rotateZ(Math.PI / 2);
  w2.translate(1.26, 0.28, 0);
  return mergeParts([counter, roof, ...posts, w1, w2]);
}

/** Warm hanging bulb centered underneath chai carts and Sabzi Mandi stalls. */
export function createHangingBulbGeometry(): THREE.BufferGeometry {
  const b = new THREE.SphereGeometry(0.14, 6, 5);
  b.translate(0, 2.04, 0.15);
  b.computeBoundingSphere();
  return b;
}

/** Concrete Delhi utility pole with double cross-arm & junction box. */
export function createUtilityPoleGeometry(): THREE.BufferGeometry {
  const pole = new THREE.CylinderGeometry(0.11, 0.16, 8.8, 6);
  pole.translate(0, 4.4, 0);
  const arm1 = new THREE.BoxGeometry(2.2, 0.12, 0.12);
  arm1.translate(0, 8.35, 0);
  const arm2 = new THREE.BoxGeometry(1.8, 0.10, 0.10);
  arm2.translate(0, 7.65, 0);
  const jbox = new THREE.BoxGeometry(0.46, 0.62, 0.34);
  jbox.translate(0, 3.6, 0.22);
  return mergeParts([pole, arm1, arm2, jbox]);
}

/** Ribbed rooftop Sintex-style water tank. */
export function createWaterTankGeometry(): THREE.BufferGeometry {
  const body = new THREE.CylinderGeometry(0.92, 0.96, 1.55, 8);
  body.translate(0, 0.78, 0);
  const lid = new THREE.CylinderGeometry(0.55, 0.92, 0.24, 8);
  lid.translate(0, 1.66, 0);
  const cap = new THREE.CylinderGeometry(0.28, 0.30, 0.16, 6);
  cap.translate(0, 1.84, 0);
  return mergeParts([body, lid, cap]);
}

/** Concrete Jersey barrier (kind=0) / compact bin (scaled in matrix). */
export function createBarrierGeometry(): THREE.BufferGeometry {
  const base = new THREE.BoxGeometry(0.68, 0.42, 2.6);
  base.translate(0, 0.21, 0);
  const top = new THREE.BoxGeometry(0.32, 0.62, 2.6);
  top.translate(0, 0.73, 0);
  return mergeParts([base, top]);
}

/** Bustling Sabzi Mandi open-air market stall with slanted colorful tarp & crates. */
export function createMarketStallGeometry(): THREE.BufferGeometry {
  const table = new THREE.BoxGeometry(5.6, 0.78, 2.2);
  table.translate(0, 0.39, 0);
  const tarp = new THREE.BoxGeometry(6.2, 0.14, 3.4);
  tarp.rotateX(0.14);
  tarp.translate(0, 2.55, 0.1);
  const crate1 = new THREE.BoxGeometry(1.1, 0.42, 0.9);
  crate1.translate(-1.6, 0.98, 0.2);
  const crate2 = new THREE.BoxGeometry(1.1, 0.42, 0.9);
  crate2.translate(0.1, 0.98, -0.2);
  const crate3 = new THREE.BoxGeometry(1.1, 0.42, 0.9);
  crate3.translate(1.7, 0.98, 0.15);
  const posts: THREE.BufferGeometry[] = [];
  for (const px of [-2.7, 2.7]) {
    const p1 = new THREE.BoxGeometry(0.10, 2.65, 0.10);
    p1.translate(px, 1.32, -1.1);
    const p2 = new THREE.BoxGeometry(0.10, 2.35, 0.10);
    p2.translate(px, 1.18, 1.1);
    posts.push(p1, p2);
  }
  return mergeParts([table, tarp, crate1, crate2, crate3, ...posts]);
}

/** Delhi DTC Bus Stop Shelter. */
export function createBusStopGeometry(): THREE.BufferGeometry {
  const roof = new THREE.BoxGeometry(2.2, 0.18, 6.2);
  roof.translate(0, 2.75, 0);
  const back = new THREE.BoxGeometry(0.16, 2.6, 5.8);
  back.translate(-0.98, 1.4, 0);
  const bench = new THREE.BoxGeometry(0.55, 0.46, 3.8);
  bench.translate(-0.55, 0.45, 0);
  const p1 = new THREE.BoxGeometry(0.14, 2.75, 0.14);
  p1.translate(0.88, 1.375, -2.7);
  const p2 = new THREE.BoxGeometry(0.14, 2.75, 0.14);
  p2.translate(0.88, 1.375, 2.7);
  return mergeParts([roof, back, bench, p1, p2]);
}

/** Rocky Delhi quartzite boulder for Kamla Nehru Ridge. */
export function createRidgeRockGeometry(): THREE.BufferGeometry {
  const g = new THREE.DodecahedronGeometry(1.15, 0);
  const pos = g.getAttribute("position") as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const s = 0.82 + 0.25 * Math.sin(x * 2.4 + z * 1.9);
    pos.setXYZ(i, x * s * 1.25, Math.max(0.0, y * 0.68 + 0.45), z * s);
  }
  g.computeVertexNormals();
  g.computeBoundingSphere();
  return g;
}

/** Split AC compressor box mounted along Kamla Nagar apartment walls. */
export function createAcUnitGeometry(): THREE.BufferGeometry {
  const box = new THREE.BoxGeometry(0.86, 0.58, 0.34);
  box.computeBoundingSphere();
  return box;
}

/** Weathered roadside poster / graffiti wall decal quad. */
export function createPosterGeometry(): THREE.BufferGeometry {
  const q = new THREE.PlaneGeometry(1.85, 1.15);
  q.computeBoundingSphere();
  return q;
}

/** Glowing overhead fluorescent strip for Vishwavidyalaya Metro station platforms. */
export function createMetroLightGeometry(): THREE.BufferGeometry {
  const b = new THREE.BoxGeometry(8.2, 0.16, 0.42);
  b.computeBoundingSphere();
  return b;
}
