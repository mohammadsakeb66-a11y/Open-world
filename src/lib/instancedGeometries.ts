import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";

function normalizeForMerge(geo: THREE.BufferGeometry): THREE.BufferGeometry {
  const nonIdx = geo.index ? geo.toNonIndexed() : geo.clone();
  if (!nonIdx.getAttribute("normal")) {
    nonIdx.computeVertexNormals();
  }
  if (!nonIdx.getAttribute("uv")) {
    const count = nonIdx.getAttribute("position").count;
    nonIdx.setAttribute("uv", new THREE.BufferAttribute(new Float32Array(count * 2), 2));
  }
  geo.dispose();
  return nonIdx;
}

/**
 * Tapered tree trunk with flared root base for global instancing.
 */
export function createTreeTrunkGeometry(): THREE.BufferGeometry {
  const mainTrunk = new THREE.CylinderGeometry(0.18, 0.30, 3.0, 6, 2);
  mainTrunk.translate(0, 1.5, 0);

  const rootFlare = new THREE.CylinderGeometry(0.28, 0.44, 0.65, 6, 1);
  rootFlare.translate(0, 0.32, 0);

  const merged = mergeGeometries([
    normalizeForMerge(mainTrunk),
    normalizeForMerge(rootFlare),
  ]);
  if (!merged) {
    throw new Error("Failed to merge tree trunk geometry");
  }
  merged.computeBoundingSphere();
  return merged;
}

/**
 * Multi-lobe organic foliage canopy merged into 1 single draw call per global InstancedMesh.
 */
export function createTreeFoliageGeometry(): THREE.BufferGeometry {
  const lobes: Array<[number, number, number, number, number, number]> = [
    // [x, y, z, scaleX, scaleY, scaleZ]
    [0.0, 4.4, 0.0, 2.35, 1.95, 2.25],
    [-1.15, 3.85, 0.65, 1.55, 1.35, 1.55],
    [1.1, 4.05, -0.55, 1.65, 1.45, 1.5],
    [0.3, 5.65, 0.25, 1.5, 1.35, 1.45],
  ];

  const parts = lobes.map(([x, y, z, sx, sy, sz], idx) => {
    const g = new THREE.IcosahedronGeometry(1.0, 1);
    const pos = g.getAttribute("position") as THREE.BufferAttribute;
    // Subtle deterministic organic silhouette displacement
    for (let i = 0; i < pos.count; i++) {
      const vx = pos.getX(i);
      const vy = pos.getY(i);
      const vz = pos.getZ(i);
      const wobble =
        1.0 + 0.14 * Math.sin(vx * 3.7 + idx * 1.9) * Math.cos(vz * 3.2 - vy * 2.1);
      pos.setXYZ(i, vx * sx * wobble + x, vy * sy * wobble + y, vz * sz * wobble + z);
    }
    g.computeVertexNormals();
    return normalizeForMerge(g);
  });

  const merged = mergeGeometries(parts);
  if (!merged) {
    throw new Error("Failed to merge tree foliage geometry");
  }
  merged.computeBoundingSphere();
  return merged;
}

/**
 * Streetlight pole + angled outreach arm + luminaire housing, oriented along local +X.
 */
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

  const merged = mergeGeometries([
    normalizeForMerge(baseCollar),
    normalizeForMerge(pole),
    normalizeForMerge(arm),
    normalizeForMerge(housing),
  ]);
  if (!merged) {
    throw new Error("Failed to merge streetlight pole geometry");
  }
  merged.computeBoundingSphere();
  return merged;
}

/**
 * Small glowing bulb positioned underneath the streetlight housing tip.
 */
export function createStreetlightBulbGeometry(): THREE.BufferGeometry {
  const bulb = new THREE.BoxGeometry(0.44, 0.08, 0.22);
  bulb.translate(1.48, 6.16, 0);
  bulb.computeBoundingSphere();
  return bulb;
}

/**
 * Open-ended volumetric light cone descending from the streetlight bulb to the road surface.
 */
export function createLightConeGeometry(): THREE.BufferGeometry {
  const coneHeight = 6.12;
  const cone = new THREE.CylinderGeometry(0.24, 3.7, coneHeight, 12, 1, true);
  // Shift so top rim touches bulb at y = 6.14 and base kisses road at y = 0.02
  cone.translate(1.48, 6.14 - coneHeight * 0.5, 0);
  cone.computeBoundingSphere();
  return cone;
}
