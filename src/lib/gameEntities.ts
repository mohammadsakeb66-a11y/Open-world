import * as THREE from "three";

export interface VehicleRig {
  root: THREE.Group;
  bodyTilt: THREE.Group;
  wheels: THREE.Mesh[];
  frontPivots: THREE.Group[];
  tailLightMat: THREE.MeshStandardMaterial;
  dispose: () => void;
}

export interface PoliceCarRig {
  root: THREE.Group;
  redBeaconMat: THREE.MeshStandardMaterial;
  blueBeaconMat: THREE.MeshStandardMaterial;
  tailLightMat: THREE.MeshStandardMaterial;
  dispose: () => void;
}

/**
 * Extrude a 2D side-profile defined in (z, y) coordinates symmetrically across X width
 * with smooth rounded bevels. Local vehicle forward is -Z (so profile +x maps to -Z or +Z consistently:
 * rotating by +Math.PI/2 around Y maps shape +X -> -Z (FRONT) and shape -X -> +Z (REAR)!).
 *
 * Verify: rotY(+PI/2) transforms (x, y, z) -> (z, y, -x).
 * So shape point (sx, sy) with extrusion depth [-halfW, +halfW] lands at world (sz, sy, -sx).
 * Therefore: positive shape X = -Z (FRONT NOSE), negative shape X = +Z (REAR TAIL)!
 */
function buildSideExtrude(
  shape: THREE.Shape,
  width: number,
  bevelSize: number,
  bevelThickness: number,
  bevelSegments = 3,
  curveSegments = 8
): THREE.BufferGeometry {
  const depth = Math.max(0.08, width - bevelThickness * 2);
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth,
    bevelEnabled: true,
    bevelThickness,
    bevelSize,
    bevelSegments,
    curveSegments,
  });
  geo.translate(0, 0, -depth * 0.5);
  geo.rotateY(Math.PI / 2); // +shape.x becomes -Z (forward nose)
  geo.computeVertexNormals();
  geo.computeBoundingSphere();
  return geo;
}

/**
 * Builds a sleek rounded wheel-arch notch going left-to-right along the bottom of a side profile.
 */
function addWheelArch(shape: THREE.Shape, cx: number, cy: number, radius: number): void {
  shape.lineTo(cx - radius, cy);
  shape.absarc(cx, cy, radius, Math.PI, 0, true);
}

/**
 * Builds a smooth beveled rounded chrome bumper (not a plain sharp box).
 */
function createBeveledBumper(width: number, height: number, depth: number): THREE.BufferGeometry {
  const hw = width * 0.5;
  const hd = depth * 0.5;
  const r = Math.min(hd * 0.75, 0.08);
  const s = new THREE.Shape();
  s.moveTo(-hw + r, -hd);
  s.lineTo(hw - r, -hd);
  s.quadraticCurveTo(hw, -hd, hw, -hd + r);
  s.lineTo(hw, hd - r);
  s.quadraticCurveTo(hw, hd, hw - r, hd);
  s.lineTo(-hw + r, hd);
  s.quadraticCurveTo(-hw, hd, -hw, hd - r);
  s.lineTo(-hw, -hd + r);
  s.quadraticCurveTo(-hw, -hd, -hw + r, -hd);
  const g = new THREE.ExtrudeGeometry(s, {
    depth: Math.max(0.04, height - 0.06),
    bevelEnabled: true,
    bevelThickness: 0.03,
    bevelSize: 0.025,
    bevelSegments: 2,
    curveSegments: 6,
  });
  g.rotateX(Math.PI / 2);
  g.translate(0, height * 0.5, 0);
  g.computeVertexNormals();
  return g;
}

/**
 * Adds a sculpted 16-segment rubber tire with recessed 5-spoke alloy rim & center lug cap.
 */
function buildSculptedWheel(
  radius: number,
  width: number,
  tireMat: THREE.Material,
  rimMat: THREE.Material,
  chromeMat: THREE.Material,
  trackG: <T extends THREE.BufferGeometry>(g: T) => T
): THREE.Mesh {
  const tireGeo = trackG(new THREE.CylinderGeometry(radius, radius, width, 16));
  tireGeo.rotateZ(Math.PI / 2);
  const wheel = new THREE.Mesh(tireGeo, tireMat);
  wheel.castShadow = true;

  // Inner alloy dish
  const dishGeo = trackG(new THREE.CylinderGeometry(radius * 0.64, radius * 0.64, width + 0.015, 14));
  dishGeo.rotateZ(Math.PI / 2);
  const dish = new THREE.Mesh(dishGeo, rimMat);
  wheel.add(dish);

  // 5-spoke star alloy blades protruding slightly on outer faces
  const spokeGeo = trackG(new THREE.CylinderGeometry(radius * 0.075, radius * 0.095, radius * 0.58, 6));
  for (let i = 0; i < 5; i++) {
    const a = (i / 5) * Math.PI * 2;
    const spoke = new THREE.Mesh(spokeGeo, chromeMat);
    spoke.position.set(0, Math.cos(a) * radius * 0.28, Math.sin(a) * radius * 0.28);
    spoke.rotation.x = a;
    spoke.scale.set(width / (radius * 0.14) * 0.58, 1, 1);
    wheel.add(spoke);
  }

  // Center lug cap
  const capGeo = trackG(new THREE.CylinderGeometry(radius * 0.16, radius * 0.16, width + 0.04, 10));
  capGeo.rotateZ(Math.PI / 2);
  wheel.add(new THREE.Mesh(capGeo, chromeMat));

  return wheel;
}

/**
 * Adds a pair of sleek aerodynamic side wing mirrors.
 */
function addWingMirrors(
  parent: THREE.Object3D,
  bodyMat: THREE.Material,
  glassMat: THREE.Material,
  halfWidth: number,
  y: number,
  z: number,
  trackG: <T extends THREE.BufferGeometry>(g: T) => T
): void {
  const stalkGeo = trackG(new THREE.CylinderGeometry(0.022, 0.026, 0.12, 6));
  stalkGeo.rotateZ(Math.PI / 2);
  const housingGeo = trackG(new THREE.SphereGeometry(0.085, 8, 6));
  housingGeo.scale(1.25, 0.72, 0.85);
  const mirrorFaceGeo = trackG(new THREE.CircleGeometry(0.06, 8));

  for (const side of [-1, 1]) {
    const g = new THREE.Group();
    g.position.set(side * halfWidth, y, z);
    const stalk = new THREE.Mesh(stalkGeo, bodyMat);
    stalk.position.x = side * 0.05;
    const housing = new THREE.Mesh(housingGeo, bodyMat);
    housing.position.x = side * 0.14;
    const face = new THREE.Mesh(mirrorFaceGeo, glassMat);
    face.position.set(side * 0.14, 0, 0.068);
    g.add(stalk, housing, face);
    parent.add(g);
  }
}

/**
 * Create a sculpted, beveled, non-boxy Indian drivable vehicle rig:
 * kind 0 = Delhi Yellow-Green CNG Auto-Rickshaw (rounded Bajaj RE canopy & sloped nose)
 * kind 1 = Blue/White Campus E-Rickshaw (curved arched canopy & chrome pillars)
 * kind 2 = Sculpted Hatchback / Sedan (extruded beveled silhouette, wheel arches, alloys, spoiler)
 * Local forward is -Z to match Rust & camera yaw!
 */
export function createVehicleRig(kind: number): VehicleRig {
  const root = new THREE.Group();
  const bodyTilt = new THREE.Group();
  root.add(bodyTilt);

  const geos: THREE.BufferGeometry[] = [];
  const mats: THREE.Material[] = [];
  const wheels: THREE.Mesh[] = [];
  const frontPivots: THREE.Group[] = [];

  const trackG = <T extends THREE.BufferGeometry>(g: T): T => {
    geos.push(g);
    return g;
  };
  const trackM = <T extends THREE.Material>(m: T): T => {
    mats.push(m);
    return m;
  };

  const tireMat = trackM(new THREE.MeshStandardMaterial({ color: 0x16181c, roughness: 0.90 }));
  const rimMat = trackM(new THREE.MeshStandardMaterial({ color: 0x7c8591, roughness: 0.35, metalness: 0.72 }));
  const chromeMat = trackM(new THREE.MeshStandardMaterial({ color: 0xe6ecf2, roughness: 0.18, metalness: 0.92 }));
  const glassMat = trackM(new THREE.MeshStandardMaterial({ color: 0x182738, roughness: 0.08, metalness: 0.88 }));
  const darkTrimMat = trackM(new THREE.MeshStandardMaterial({ color: 0x1c2026, roughness: 0.72 }));
  const headLightMat = trackM(
    new THREE.MeshStandardMaterial({
      color: 0xfff8dc,
      emissive: new THREE.Color(0xffe5a8),
      emissiveIntensity: 3.1,
      toneMapped: false,
    })
  );
  const tailLightMat = trackM(
    new THREE.MeshStandardMaterial({
      color: 0xff4433,
      emissive: new THREE.Color(0xff2211),
      emissiveIntensity: 1.7,
      toneMapped: false,
    })
  );

  const mountWheel = (radius: number, width: number, x: number, y: number, z: number, steer: boolean) => {
    const wm = buildSculptedWheel(radius, width, tireMat, rimMat, chromeMat, trackG);
    wheels.push(wm);
    if (steer) {
      const piv = new THREE.Group();
      piv.position.set(x, y, z);
      piv.add(wm);
      root.add(piv);
      frontPivots.push(piv);
    } else {
      wm.position.set(x, y, z);
      root.add(wm);
    }
  };

  if (kind === 0) {
    // ── Delhi Yellow-Green CNG Auto-Rickshaw (sculpted rounded Bajaj RE profile) ──
    const greenMat = trackM(new THREE.MeshStandardMaterial({ color: 0x1c753d, roughness: 0.30, metalness: 0.38 }));
    const yellowMat = trackM(new THREE.MeshStandardMaterial({ color: 0xf4c430, roughness: 0.34, metalness: 0.16 }));

    // Lower curved green tub + sloped nose cowl + rear wheel arch
    const tub = new THREE.Shape();
    tub.moveTo(-1.12, 0.32);
    addWheelArch(tub, -0.78, 0.25, 0.31);
    tub.lineTo(0.45, 0.28);
    addWheelArch(tub, 0.88, 0.25, 0.32);
    tub.quadraticCurveTo(1.25, 0.34, 1.24, 0.56);
    tub.quadraticCurveTo(1.18, 0.92, 0.88, 1.00); // rounded front nose cowl
    tub.lineTo(0.58, 1.00);
    tub.quadraticCurveTo(0.32, 0.96, 0.22, 0.62); // low cab step-in
    tub.lineTo(-0.34, 0.62);
    tub.quadraticCurveTo(-0.48, 0.96, -0.72, 0.98); // sculpted passenger back panel
    tub.quadraticCurveTo(-1.14, 0.94, -1.16, 0.58);
    tub.closePath();

    const lowerMesh = new THREE.Mesh(trackG(buildSideExtrude(tub, 1.38, 0.08, 0.10, 3, 8)), greenMat);
    lowerMesh.castShadow = true;
    lowerMesh.receiveShadow = true;
    bodyTilt.add(lowerMesh);

    // Curved yellow upper soft-top dome canopy
    const canopy = new THREE.Shape();
    canopy.moveTo(-1.12, 0.96);
    canopy.quadraticCurveTo(-1.16, 1.56, -0.82, 1.76);
    canopy.quadraticCurveTo(-0.18, 1.88, 0.48, 1.78);
    canopy.quadraticCurveTo(0.84, 1.66, 0.90, 1.48); // front visor brow
    canopy.lineTo(0.80, 1.44);
    canopy.quadraticCurveTo(0.42, 1.68, -0.18, 1.72);
    canopy.quadraticCurveTo(-0.68, 1.68, -0.84, 0.98);
    canopy.closePath();

    const canopyMesh = new THREE.Mesh(trackG(buildSideExtrude(canopy, 1.34, 0.07, 0.09, 3, 8)), yellowMat);
    canopyMesh.castShadow = true;
    bodyTilt.add(canopyMesh);

    // Tubular sleek A-pillars flanking tilted windshield
    const pillarGeo = trackG(new THREE.CylinderGeometry(0.032, 0.036, 0.72, 8));
    for (const px of [-0.56, 0.56]) {
      const p = new THREE.Mesh(pillarGeo, darkTrimMat);
      p.position.set(px, 1.28, -0.76);
      p.rotation.x = 0.28;
      bodyTilt.add(p);
    }

    // Tilted curved windshield glass
    const wsGeo = trackG(new THREE.CylinderGeometry(0.95, 0.95, 0.62, 12, 1, true, -0.58, 1.16));
    const ws = new THREE.Mesh(wsGeo, glassMat);
    ws.position.set(0, 1.28, 0.08);
    ws.rotation.x = 0.22;
    ws.rotation.y = Math.PI;
    bodyTilt.add(ws);

    // Front chrome tubular crash guard bumper & rear bumper
    const frontGuard = new THREE.Mesh(trackG(createBeveledBumper(1.26, 0.10, 0.14)), chromeMat);
    frontGuard.position.set(0, 0.36, -1.26);
    const rearBumper = new THREE.Mesh(trackG(createBeveledBumper(1.28, 0.10, 0.12)), chromeMat);
    rearBumper.position.set(0, 0.34, 1.18);
    bodyTilt.add(frontGuard, rearBumper);

    // Round glowing headlight pod + sculpted tail lamps
    const hlPodGeo = trackG(new THREE.CylinderGeometry(0.14, 0.16, 0.14, 12));
    hlPodGeo.rotateX(Math.PI / 2);
    const hl = new THREE.Mesh(hlPodGeo, headLightMat);
    hl.position.set(0, 0.74, -1.22);
    const hlRimGeo = trackG(new THREE.TorusGeometry(0.15, 0.025, 6, 14));
    const hlRim = new THREE.Mesh(hlRimGeo, chromeMat);
    hlRim.position.set(0, 0.74, -1.27);
    const tlGeo = trackG(new THREE.CapsuleGeometry(0.06, 0.10, 4, 8));
    tlGeo.rotateZ(Math.PI / 2);
    const tlL = new THREE.Mesh(tlGeo, tailLightMat);
    tlL.position.set(-0.46, 0.62, 1.16);
    const tlR = tlL.clone();
    tlR.position.x = 0.46;
    bodyTilt.add(hl, hlRim, tlL, tlR);

    addWingMirrors(bodyTilt, yellowMat, glassMat, 0.62, 1.24, -0.78, trackG);

    mountWheel(0.25, 0.18, 0, 0.25, -0.90, true);
    mountWheel(0.25, 0.19, -0.64, 0.25, 0.78, false);
    mountWheel(0.25, 0.19, 0.64, 0.25, 0.78, false);
  } else if (kind === 1) {
    // ── Blue/White Campus E-Rickshaw (smooth curved roof + chrome frame + beveled apron) ──
    const blueMat = trackM(new THREE.MeshStandardMaterial({ color: 0x1a5fa8, roughness: 0.28, metalness: 0.40 }));
    const whiteMat = trackM(new THREE.MeshStandardMaterial({ color: 0xf1f4f8, roughness: 0.36, metalness: 0.14 }));

    const base = new THREE.Shape();
    base.moveTo(-1.26, 0.30);
    addWheelArch(base, -0.86, 0.25, 0.30);
    base.lineTo(0.60, 0.28);
    addWheelArch(base, 0.96, 0.25, 0.31);
    base.quadraticCurveTo(1.30, 0.34, 1.28, 0.56);
    base.quadraticCurveTo(1.20, 0.94, 0.88, 0.98);
    base.lineTo(0.68, 0.98);
    base.lineTo(0.56, 0.54);
    base.lineTo(-1.24, 0.54);
    base.closePath();

    const deck = new THREE.Mesh(trackG(buildSideExtrude(base, 1.38, 0.06, 0.08, 3, 8)), blueMat);
    deck.castShadow = true;
    deck.receiveShadow = true;
    bodyTilt.add(deck);

    // Sculpted white passenger bench side panels
    const bench = new THREE.Shape();
    bench.moveTo(-1.18, 0.52);
    bench.lineTo(0.18, 0.52);
    bench.quadraticCurveTo(0.24, 0.92, 0.08, 1.00);
    bench.lineTo(-1.08, 1.00);
    bench.quadraticCurveTo(-1.22, 0.96, -1.18, 0.52);
    bench.closePath();
    const benchMesh = new THREE.Mesh(trackG(buildSideExtrude(bench, 1.30, 0.06, 0.07, 2, 6)), whiteMat);
    benchMesh.castShadow = true;
    bodyTilt.add(benchMesh);

    // Arched rounded blue canopy roof
    const roofS = new THREE.Shape();
    roofS.moveTo(-1.20, 1.82);
    roofS.quadraticCurveTo(0, 1.98, 1.12, 1.80);
    roofS.quadraticCurveTo(1.22, 1.76, 1.12, 1.70);
    roofS.quadraticCurveTo(0, 1.86, -1.12, 1.70);
    roofS.quadraticCurveTo(-1.24, 1.74, -1.20, 1.82);
    roofS.closePath();
    const canopyMesh = new THREE.Mesh(trackG(buildSideExtrude(roofS, 1.40, 0.05, 0.07, 2, 8)), blueMat);
    canopyMesh.castShadow = true;
    bodyTilt.add(canopyMesh);

    // 4 sleek cylindrical chrome pillars
    const postGeo = trackG(new THREE.CylinderGeometry(0.032, 0.032, 1.24, 8));
    for (const px of [-0.58, 0.58]) {
      for (const pz of [-0.82, 1.06]) {
        const post = new THREE.Mesh(postGeo, chromeMat);
        post.position.set(px, 1.18, pz);
        bodyTilt.add(post);
      }
    }

    // Tilted windshield
    const wsGeo = trackG(new THREE.BoxGeometry(1.16, 0.62, 0.05));
    const ws = new THREE.Mesh(wsGeo, glassMat);
    ws.position.set(0, 1.32, -0.84);
    ws.rotation.x = 0.24;
    bodyTilt.add(ws);

    // Chrome front bumper & rear guard
    const fb = new THREE.Mesh(trackG(createBeveledBumper(1.28, 0.10, 0.14)), chromeMat);
    fb.position.set(0, 0.36, -1.30);
    const rb = new THREE.Mesh(trackG(createBeveledBumper(1.30, 0.10, 0.12)), chromeMat);
    rb.position.set(0, 0.34, 1.26);
    bodyTilt.add(fb, rb);

    // Round glowing headlight + taillight capsules
    const hlGeo = trackG(new THREE.CylinderGeometry(0.13, 0.15, 0.12, 12));
    hlGeo.rotateX(Math.PI / 2);
    const hl = new THREE.Mesh(hlGeo, headLightMat);
    hl.position.set(0, 0.66, -1.27);
    const tlGeo = trackG(new THREE.CapsuleGeometry(0.055, 0.12, 4, 8));
    tlGeo.rotateZ(Math.PI / 2);
    const tlL = new THREE.Mesh(tlGeo, tailLightMat);
    tlL.position.set(-0.48, 0.54, 1.26);
    const tlR = tlL.clone();
    tlR.position.x = 0.48;
    bodyTilt.add(hl, tlL, tlR);

    addWingMirrors(bodyTilt, blueMat, glassMat, 0.62, 1.22, -0.82, trackG);

    mountWheel(0.26, 0.17, 0, 0.26, -0.96, true);
    mountWheel(0.26, 0.18, -0.66, 0.26, 0.86, false);
    mountWheel(0.26, 0.18, 0.66, 0.26, 0.86, false);
  } else {
    // ── Sculpted Sporty Indian Hatchback / Sedan (GTA-style beveled body & wheel arches) ──
    const bodyMat = trackM(new THREE.MeshStandardMaterial({ color: 0xc93528, roughness: 0.22, metalness: 0.64 }));

    const profile = new THREE.Shape();
    profile.moveTo(-1.90, 0.28);
    addWheelArch(profile, -1.26, 0.30, 0.38);
    profile.lineTo(0.86, 0.26);
    addWheelArch(profile, 1.26, 0.30, 0.38);
    // Front lower splitter & sculpted nose
    profile.lineTo(1.88, 0.28);
    profile.quadraticCurveTo(2.04, 0.36, 2.02, 0.58);
    profile.quadraticCurveTo(1.94, 0.80, 1.62, 0.86);
    // Sloped hood stopping at beltline so dark wraparound glass cabin shows clearly
    profile.lineTo(0.88, 0.96);
    profile.lineTo(-1.58, 0.98);
    profile.lineTo(-1.94, 0.95);
    profile.quadraticCurveTo(-2.02, 0.72, -1.96, 0.36);
    profile.closePath();

    const chassis = new THREE.Mesh(trackG(buildSideExtrude(profile, 1.82, 0.10, 0.13, 3, 10)), bodyMat);
    chassis.castShadow = true;
    chassis.receiveShadow = true;
    bodyTilt.add(chassis);

    // Sleek dark tinted wraparound glass cabin with sloped windshield & fastback rear glass
    const glassShape = new THREE.Shape();
    glassShape.moveTo(-1.50, 0.94);
    glassShape.lineTo(0.82, 0.94);
    glassShape.lineTo(0.28, 1.40);
    glassShape.quadraticCurveTo(-0.34, 1.46, -0.96, 1.38);
    glassShape.quadraticCurveTo(-1.32, 1.20, -1.50, 0.94);
    glassShape.closePath();

    const greenhouse = new THREE.Mesh(trackG(buildSideExtrude(glassShape, 1.62, 0.05, 0.07, 2, 8)), glassMat);
    greenhouse.castShadow = true;
    bodyTilt.add(greenhouse);

    // Glossy beveled body roof cap sitting cleanly above glass cabin
    const roofCap = new THREE.Shape();
    roofCap.moveTo(-1.04, 1.37);
    roofCap.lineTo(0.32, 1.39);
    roofCap.quadraticCurveTo(-0.34, 1.54, -1.04, 1.37);
    roofCap.closePath();
    bodyTilt.add(new THREE.Mesh(trackG(buildSideExtrude(roofCap, 1.58, 0.05, 0.08, 2, 8)), bodyMat));

    // Sporty rear lip spoiler
    const spoilerGeo = trackG(createBeveledBumper(1.56, 0.06, 0.24));
    const spoiler = new THREE.Mesh(spoilerGeo, darkTrimMat);
    spoiler.position.set(0, 1.04, 1.88);
    spoiler.rotation.x = 0.16;
    bodyTilt.add(spoiler);

    // Front & rear beveled chrome bumpers + front grille
    const frontBumper = new THREE.Mesh(trackG(createBeveledBumper(1.74, 0.14, 0.20)), chromeMat);
    frontBumper.position.set(0, 0.34, -1.96);
    const rearBumper = new THREE.Mesh(trackG(createBeveledBumper(1.74, 0.14, 0.18)), chromeMat);
    rearBumper.position.set(0, 0.34, 1.94);
    const grille = new THREE.Mesh(trackG(createBeveledBumper(0.96, 0.16, 0.08)), darkTrimMat);
    grille.position.set(0, 0.56, -2.01);
    bodyTilt.add(frontBumper, rearBumper, grille);

    // Sculpted LED headlights & glowing capsule taillights
    const hlGeo = trackG(new THREE.CapsuleGeometry(0.065, 0.22, 4, 8));
    hlGeo.rotateZ(Math.PI / 2);
    const hlL = new THREE.Mesh(hlGeo, headLightMat);
    hlL.position.set(-0.62, 0.68, -1.96);
    hlL.rotation.y = 0.18;
    const hlR = hlL.clone();
    hlR.position.x = 0.62;
    hlR.rotation.y = -0.18;

    const tlGeo = trackG(new THREE.CapsuleGeometry(0.065, 0.26, 4, 8));
    tlGeo.rotateZ(Math.PI / 2);
    const tlL = new THREE.Mesh(tlGeo, tailLightMat);
    tlL.position.set(-0.62, 0.72, 1.96);
    const tlR = tlL.clone();
    tlR.position.x = 0.62;
    bodyTilt.add(hlL, hlR, tlL, tlR);

    // Side wing mirrors & shark-fin antenna
    addWingMirrors(bodyTilt, bodyMat, glassMat, 0.85, 0.98, -0.58, trackG);
    const finGeo = trackG(new THREE.ConeGeometry(0.05, 0.14, 6));
    finGeo.scale(0.6, 1, 1.8);
    const fin = new THREE.Mesh(finGeo, darkTrimMat);
    fin.position.set(0, 1.50, 0.72);
    bodyTilt.add(fin);

    mountWheel(0.32, 0.24, -0.86, 0.32, -1.26, true);
    mountWheel(0.32, 0.24, 0.86, 0.32, -1.26, true);
    mountWheel(0.32, 0.24, -0.86, 0.32, 1.26, false);
    mountWheel(0.32, 0.24, 0.86, 0.32, 1.26, false);
  }

  return {
    root,
    bodyTilt,
    wheels,
    frontPivots,
    tailLightMat,
    dispose: () => {
      geos.forEach((g) => g.dispose());
      mats.forEach((m) => m.dispose());
    },
  };
}

/**
 * White-and-blue sculpted Delhi Police PCR patrol car (beveled SUV/sedan silhouette,
 * curved wheel arches, roof rails, chrome bumpers, side mirrors, 5-spoke alloys &
 * alternating flashing red/blue emissive roof beacons triggering UnrealBloomPass).
 */
export function createPoliceCarRig(): PoliceCarRig {
  const root = new THREE.Group();
  const geos: THREE.BufferGeometry[] = [];
  const mats: THREE.Material[] = [];

  const trackG = <T extends THREE.BufferGeometry>(g: T): T => {
    geos.push(g);
    return g;
  };
  const trackM = <T extends THREE.Material>(m: T): T => {
    mats.push(m);
    return m;
  };

  const whiteBodyMat = trackM(new THREE.MeshStandardMaterial({ color: 0xf4f6f9, roughness: 0.24, metalness: 0.38 }));
  const blueStripeMat = trackM(new THREE.MeshStandardMaterial({ color: 0x164a9a, roughness: 0.28, metalness: 0.45 }));
  const redStripeMat = trackM(new THREE.MeshStandardMaterial({ color: 0xc9252b, roughness: 0.35, metalness: 0.24 }));
  const glassMat = trackM(new THREE.MeshStandardMaterial({ color: 0x172638, roughness: 0.08, metalness: 0.88 }));
  const tireMat = trackM(new THREE.MeshStandardMaterial({ color: 0x16181c, roughness: 0.90 }));
  const rimMat = trackM(new THREE.MeshStandardMaterial({ color: 0x7f8894, roughness: 0.34, metalness: 0.72 }));
  const chromeMat = trackM(new THREE.MeshStandardMaterial({ color: 0xe6ecf2, roughness: 0.18, metalness: 0.92 }));
  const barBaseMat = trackM(new THREE.MeshStandardMaterial({ color: 0x1c2028, roughness: 0.55, metalness: 0.6 }));

  const headLightMat = trackM(
    new THREE.MeshStandardMaterial({
      color: 0xfff8dc,
      emissive: new THREE.Color(0xffe5a8),
      emissiveIntensity: 3.1,
      toneMapped: false,
    })
  );
  const tailLightMat = trackM(
    new THREE.MeshStandardMaterial({
      color: 0xff4433,
      emissive: new THREE.Color(0xff2211),
      emissiveIntensity: 1.7,
      toneMapped: false,
    })
  );
  const redBeaconMat = trackM(
    new THREE.MeshStandardMaterial({
      color: 0xff3b30,
      emissive: new THREE.Color(0xff1e14),
      emissiveIntensity: 0.8,
      toneMapped: false,
    })
  );
  const blueBeaconMat = trackM(
    new THREE.MeshStandardMaterial({
      color: 0x3b82f6,
      emissive: new THREE.Color(0x1d72ff),
      emissiveIntensity: 0.8,
      toneMapped: false,
    })
  );

  // Sculpted PCR SUV/sedan profile stopping cleanly at beltline so tinted windows show
  const suvProfile = new THREE.Shape();
  suvProfile.moveTo(-2.02, 0.30);
  addWheelArch(suvProfile, -1.32, 0.32, 0.40);
  suvProfile.lineTo(0.92, 0.28);
  addWheelArch(suvProfile, 1.32, 0.32, 0.40);
  suvProfile.lineTo(1.98, 0.30);
  suvProfile.quadraticCurveTo(2.14, 0.40, 2.12, 0.64);
  suvProfile.quadraticCurveTo(2.04, 0.90, 1.72, 0.96);
  suvProfile.lineTo(0.96, 1.04);
  suvProfile.lineTo(-1.86, 1.06);
  suvProfile.quadraticCurveTo(-2.08, 0.98, -2.06, 0.38);
  suvProfile.closePath();

  const body = new THREE.Mesh(trackG(buildSideExtrude(suvProfile, 1.92, 0.10, 0.13, 3, 10)), whiteBodyMat);
  body.castShadow = true;
  body.receiveShadow = true;
  root.add(body);

  // Contoured royal-blue & crimson waist stripes hugging the body side
  const blueBand = new THREE.Mesh(trackG(createBeveledBumper(1.96, 0.22, 3.68)), blueStripeMat);
  blueBand.position.set(0, 0.68, 0.0);
  const redBand = new THREE.Mesh(trackG(createBeveledBumper(1.97, 0.06, 3.60)), redStripeMat);
  redBand.position.set(0, 0.54, 0.0);
  const hoodDecal = new THREE.Mesh(trackG(createBeveledBumper(1.48, 0.05, 0.78)), blueStripeMat);
  hoodDecal.position.set(0, 0.99, -1.42);
  hoodDecal.rotation.x = 0.09;
  root.add(blueBand, redBand, hoodDecal);

  // Wraparound dark tinted glass cabin sitting cleanly on top of beltline
  const glassShape = new THREE.Shape();
  glassShape.moveTo(-1.80, 1.02);
  glassShape.lineTo(0.92, 1.02);
  glassShape.lineTo(0.42, 1.52);
  glassShape.quadraticCurveTo(-0.42, 1.58, -1.36, 1.52);
  glassShape.quadraticCurveTo(-1.72, 1.44, -1.80, 1.02);
  glassShape.closePath();
  const pcrGlass = new THREE.Mesh(trackG(buildSideExtrude(glassShape, 1.72, 0.05, 0.07, 2, 8)), glassMat);
  pcrGlass.castShadow = true;
  root.add(pcrGlass);

  // Crisp white beveled SUV roof cap sitting above glass
  const roofCap = new THREE.Shape();
  roofCap.moveTo(-1.46, 1.49);
  roofCap.lineTo(0.44, 1.50);
  roofCap.quadraticCurveTo(-0.42, 1.65, -1.46, 1.49);
  roofCap.closePath();
  root.add(new THREE.Mesh(trackG(buildSideExtrude(roofCap, 1.68, 0.05, 0.08, 2, 8)), whiteBodyMat));

  // Rounded aerodynamic PCR roof lightbar housing + glowing red/blue beacons
  const barBase = new THREE.Mesh(trackG(createBeveledBumper(1.22, 0.08, 0.30)), barBaseMat);
  barBase.position.set(0, 1.62, 0.08);
  const beaconGeo = trackG(new THREE.CapsuleGeometry(0.085, 0.32, 4, 10));
  beaconGeo.rotateZ(Math.PI / 2);
  const redBeacon = new THREE.Mesh(beaconGeo, redBeaconMat);
  redBeacon.position.set(-0.32, 1.71, 0.08);
  const blueBeacon = new THREE.Mesh(beaconGeo, blueBeaconMat);
  blueBeacon.position.set(0.32, 1.71, 0.08);
  root.add(barBase, redBeacon, blueBeacon);

  // Chrome front bullbar/bumper & rear bumper + grille
  const fb = new THREE.Mesh(trackG(createBeveledBumper(1.86, 0.16, 0.22)), chromeMat);
  fb.position.set(0, 0.36, -2.08);
  const rb = new THREE.Mesh(trackG(createBeveledBumper(1.86, 0.16, 0.20)), chromeMat);
  rb.position.set(0, 0.36, 2.02);
  const grille = new THREE.Mesh(trackG(createBeveledBumper(1.06, 0.18, 0.09)), barBaseMat);
  grille.position.set(0, 0.62, -2.12);
  root.add(fb, rb, grille);

  // Glowing headlights & taillights
  const hlGeo = trackG(new THREE.CapsuleGeometry(0.07, 0.24, 4, 8));
  hlGeo.rotateZ(Math.PI / 2);
  const hlL = new THREE.Mesh(hlGeo, headLightMat);
  hlL.position.set(-0.68, 0.72, -2.06);
  const hlR = hlL.clone();
  hlR.position.x = 0.68;

  const tlGeo = trackG(new THREE.CapsuleGeometry(0.07, 0.24, 4, 8));
  tlGeo.rotateZ(Math.PI / 2);
  const tlL = new THREE.Mesh(tlGeo, tailLightMat);
  tlL.position.set(-0.68, 0.76, 2.04);
  const tlR = tlL.clone();
  tlR.position.x = 0.68;
  root.add(hlL, hlR, tlL, tlR);

  addWingMirrors(root, whiteBodyMat, glassMat, 0.90, 1.06, -0.64, trackG);

  // 4 sculpted 16-segment cylinder tires with 5-spoke alloys
  for (const [wx, wz] of [
    [-0.92, -1.32],
    [0.92, -1.32],
    [-0.92, 1.32],
    [0.92, 1.32],
  ]) {
    const wm = buildSculptedWheel(0.34, 0.25, tireMat, rimMat, chromeMat, trackG);
    wm.position.set(wx, 0.34, wz);
    root.add(wm);
  }

  return {
    root,
    redBeaconMat,
    blueBeaconMat,
    tailLightMat,
    dispose: () => {
      geos.forEach((g) => g.dispose());
      mats.forEach((m) => m.dispose());
    },
  };
}

/**
 * Instanced AI traffic car — sculpted extruded beveled sedan silhouette (NO plain box!)
 * Forward is -Z.
 */
export function createAiCarGeometry(): THREE.BufferGeometry {
  const s = new THREE.Shape();
  s.moveTo(-1.82, 0.24);
  addWheelArch(s, -1.18, 0.24, 0.32);
  s.lineTo(0.84, 0.22);
  addWheelArch(s, 1.20, 0.24, 0.32);
  s.lineTo(1.82, 0.24);
  s.quadraticCurveTo(1.94, 0.34, 1.92, 0.56);
  s.quadraticCurveTo(1.86, 0.78, 1.54, 0.84);
  s.lineTo(0.90, 0.92);
  s.lineTo(0.34, 1.38);
  s.quadraticCurveTo(-0.34, 1.46, -0.96, 1.36);
  s.quadraticCurveTo(-1.42, 1.18, -1.62, 0.94);
  s.lineTo(-1.88, 0.90);
  s.quadraticCurveTo(-1.94, 0.64, -1.88, 0.30);
  s.closePath();

  return buildSideExtrude(s, 1.76, 0.09, 0.12, 3, 6);
}

/** Emissive taillight bar mounted on rear of AI traffic cars. */
export function createAiTailLightGeometry(): THREE.BufferGeometry {
  const g = new THREE.CapsuleGeometry(0.06, 1.28, 3, 6);
  g.rotateZ(Math.PI / 2);
  g.translate(0, 0.68, 1.90);
  g.computeBoundingSphere();
  return g;
}
