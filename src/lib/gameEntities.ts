import * as THREE from "three";

export interface PlayerRig {
  root: THREE.Group;
  leftLeg: THREE.Mesh;
  rightLeg: THREE.Mesh;
  leftArm: THREE.Mesh;
  rightArm: THREE.Mesh;
  dispose: () => void;
}

/**
 * Stylized articulated third-person DU campus student character rig.
 */
export function createPlayerRig(): PlayerRig {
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

  const skinMat = trackM(new THREE.MeshStandardMaterial({ color: 0xc99268, roughness: 0.72 }));
  const jacketMat = trackM(new THREE.MeshStandardMaterial({ color: 0x204d7a, roughness: 0.65 }));
  const jeansMat = trackM(new THREE.MeshStandardMaterial({ color: 0x262e3d, roughness: 0.85 }));
  const packMat = trackM(new THREE.MeshStandardMaterial({ color: 0xb8462c, roughness: 0.8 }));
  const hairMat = trackM(new THREE.MeshStandardMaterial({ color: 0x1a1715, roughness: 0.9 }));

  const torso = new THREE.Mesh(trackG(new THREE.BoxGeometry(0.46, 0.62, 0.28)), jacketMat);
  torso.position.y = 1.15;
  torso.castShadow = true;
  root.add(torso);

  const backpack = new THREE.Mesh(trackG(new THREE.BoxGeometry(0.36, 0.44, 0.16)), packMat);
  backpack.position.set(0, 1.16, 0.20);
  backpack.castShadow = true;
  root.add(backpack);

  const head = new THREE.Mesh(trackG(new THREE.BoxGeometry(0.30, 0.30, 0.30)), skinMat);
  head.position.y = 1.64;
  head.castShadow = true;
  root.add(head);

  const hair = new THREE.Mesh(trackG(new THREE.BoxGeometry(0.32, 0.12, 0.32)), hairMat);
  hair.position.set(0, 1.78, 0.01);
  root.add(hair);

  const legGeo = trackG(new THREE.BoxGeometry(0.16, 0.78, 0.18));
  legGeo.translate(0, -0.39, 0);
  const leftLeg = new THREE.Mesh(legGeo, jeansMat);
  leftLeg.position.set(-0.12, 0.82, 0);
  leftLeg.castShadow = true;
  const rightLeg = new THREE.Mesh(legGeo, jeansMat);
  rightLeg.position.set(0.12, 0.82, 0);
  rightLeg.castShadow = true;
  root.add(leftLeg, rightLeg);

  const armGeo = trackG(new THREE.BoxGeometry(0.13, 0.56, 0.14));
  armGeo.translate(0, -0.26, 0);
  const leftArm = new THREE.Mesh(armGeo, jacketMat);
  leftArm.position.set(-0.31, 1.42, 0);
  leftArm.castShadow = true;
  const rightArm = new THREE.Mesh(armGeo, jacketMat);
  rightArm.position.set(0.31, 1.42, 0);
  rightArm.castShadow = true;
  root.add(leftArm, rightArm);

  return {
    root,
    leftLeg,
    rightLeg,
    leftArm,
    rightArm,
    dispose: () => {
      geos.forEach((g) => g.dispose());
      mats.forEach((m) => m.dispose());
    },
  };
}

export interface VehicleRig {
  root: THREE.Group;
  bodyTilt: THREE.Group;
  wheels: THREE.Mesh[];
  frontPivots: THREE.Group[];
  tailLightMat: THREE.MeshStandardMaterial;
  dispose: () => void;
}

/**
 * Create a detailed drivable Indian vehicle rig:
 * kind 0 = Delhi Yellow-Green Auto-Rickshaw
 * kind 1 = Blue/White E-Rickshaw
 * kind 2 = Compact Hatchback / Sedan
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

  const tireMat = trackM(new THREE.MeshStandardMaterial({ color: 0x1a1c20, roughness: 0.9 }));
  const rimMat = trackM(new THREE.MeshStandardMaterial({ color: 0xbac0c8, roughness: 0.4, metalness: 0.7 }));
  const glassMat = trackM(new THREE.MeshStandardMaterial({ color: 0x1e2c3c, roughness: 0.1, metalness: 0.85 }));
  const headLightMat = trackM(
    new THREE.MeshStandardMaterial({
      color: 0xfff8dc,
      emissive: new THREE.Color(0xffe5a8),
      emissiveIntensity: 3.0,
      toneMapped: false,
    })
  );
  const tailLightMat = trackM(
    new THREE.MeshStandardMaterial({
      color: 0xff4433,
      emissive: new THREE.Color(0xff2211),
      emissiveIntensity: 1.6,
      toneMapped: false,
    })
  );

  const makeWheel = (radius: number, width: number, x: number, y: number, z: number, steer: boolean) => {
    const wg = trackG(new THREE.CylinderGeometry(radius, radius, width, 10));
    wg.rotateZ(Math.PI / 2);
    const wm = new THREE.Mesh(wg, tireMat);
    const hub = new THREE.Mesh(trackG(new THREE.BoxGeometry(width + 0.02, radius * 0.8, radius * 0.3)), rimMat);
    wm.add(hub);
    wm.castShadow = true;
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
    // Delhi Yellow-Green CNG Auto-Rickshaw
    const greenMat = trackM(new THREE.MeshStandardMaterial({ color: 0x1d703b, roughness: 0.36, metalness: 0.35 }));
    const yellowMat = trackM(new THREE.MeshStandardMaterial({ color: 0xf2c22e, roughness: 0.42, metalness: 0.15 }));
    const lower = new THREE.Mesh(trackG(new THREE.BoxGeometry(1.36, 0.68, 2.38)), greenMat);
    lower.position.set(0, 0.58, 0);
    lower.castShadow = true;
    const upper = new THREE.Mesh(trackG(new THREE.BoxGeometry(1.30, 0.82, 1.56)), yellowMat);
    upper.position.set(0, 1.32, 0.24);
    upper.castShadow = true;
    const roof = new THREE.Mesh(trackG(new THREE.BoxGeometry(1.36, 0.16, 1.72)), yellowMat);
    roof.position.set(0, 1.78, 0.18);
    const windshield = new THREE.Mesh(trackG(new THREE.BoxGeometry(1.16, 0.52, 0.08)), glassMat);
    windshield.position.set(0, 1.18, -0.78);
    windshield.rotation.x = 0.22;
    const hl = new THREE.Mesh(trackG(new THREE.BoxGeometry(0.28, 0.20, 0.12)), headLightMat);
    hl.position.set(0, 0.72, -1.21);
    const tlL = new THREE.Mesh(trackG(new THREE.BoxGeometry(0.22, 0.14, 0.08)), tailLightMat);
    tlL.position.set(-0.48, 0.62, 1.20);
    const tlR = tlL.clone();
    tlR.position.x = 0.48;
    bodyTilt.add(lower, upper, roof, windshield, hl, tlL, tlR);

    makeWheel(0.24, 0.18, 0, 0.24, -0.92, true);
    makeWheel(0.24, 0.18, -0.64, 0.24, 0.82, false);
    makeWheel(0.24, 0.18, 0.64, 0.24, 0.82, false);
  } else if (kind === 1) {
    // Blue/White Delhi E-Rickshaw
    const blueMat = trackM(new THREE.MeshStandardMaterial({ color: 0x1b5fa8, roughness: 0.35, metalness: 0.35 }));
    const whiteMat = trackM(new THREE.MeshStandardMaterial({ color: 0xf2f4f7, roughness: 0.45, metalness: 0.1 }));
    const deck = new THREE.Mesh(trackG(new THREE.BoxGeometry(1.38, 0.36, 2.55)), blueMat);
    deck.position.set(0, 0.42, 0);
    deck.castShadow = true;
    const cabin = new THREE.Mesh(trackG(new THREE.BoxGeometry(1.30, 0.56, 1.48)), whiteMat);
    cabin.position.set(0, 0.86, 0.44);
    cabin.castShadow = true;
    const canopy = new THREE.Mesh(trackG(new THREE.BoxGeometry(1.36, 0.14, 2.15)), blueMat);
    canopy.position.set(0, 1.88, 0.12);
    canopy.castShadow = true;
    const postGeo = trackG(new THREE.BoxGeometry(0.08, 1.32, 0.08));
    for (const px of [-0.60, 0.60]) {
      for (const pz of [-0.82, 1.06]) {
        const post = new THREE.Mesh(postGeo, whiteMat);
        post.position.set(px, 1.24, pz);
        bodyTilt.add(post);
      }
    }
    const hl = new THREE.Mesh(trackG(new THREE.BoxGeometry(0.32, 0.18, 0.10)), headLightMat);
    hl.position.set(0, 0.56, -1.29);
    const tlL = new THREE.Mesh(trackG(new THREE.BoxGeometry(0.24, 0.12, 0.08)), tailLightMat);
    tlL.position.set(-0.48, 0.52, 1.29);
    const tlR = tlL.clone();
    tlR.position.x = 0.48;
    bodyTilt.add(deck, cabin, canopy, hl, tlL, tlR);

    makeWheel(0.25, 0.16, 0, 0.25, -1.0, true);
    makeWheel(0.25, 0.16, -0.66, 0.25, 0.88, false);
    makeWheel(0.25, 0.16, 0.66, 0.25, 0.88, false);
  } else {
    // Compact Indian Hatchback / Sedan (Swift/Dzire inspired)
    const bodyMat = trackM(new THREE.MeshStandardMaterial({ color: 0xc93a2b, roughness: 0.28, metalness: 0.58 }));
    const lower = new THREE.Mesh(trackG(new THREE.BoxGeometry(1.78, 0.62, 3.92)), bodyMat);
    lower.position.set(0, 0.56, 0);
    lower.castShadow = true;
    const greenhouse = new THREE.Mesh(trackG(new THREE.BoxGeometry(1.56, 0.56, 2.08)), glassMat);
    greenhouse.position.set(0, 1.12, 0.18);
    greenhouse.castShadow = true;
    const roof = new THREE.Mesh(trackG(new THREE.BoxGeometry(1.52, 0.10, 1.78)), bodyMat);
    roof.position.set(0, 1.43, 0.20);
    const hlL = new THREE.Mesh(trackG(new THREE.BoxGeometry(0.36, 0.16, 0.10)), headLightMat);
    hlL.position.set(-0.62, 0.62, -1.97);
    const hlR = hlL.clone();
    hlR.position.x = 0.62;
    const tlL = new THREE.Mesh(trackG(new THREE.BoxGeometry(0.38, 0.16, 0.10)), tailLightMat);
    tlL.position.set(-0.62, 0.64, 1.97);
    const tlR = tlL.clone();
    tlR.position.x = 0.62;
    bodyTilt.add(lower, greenhouse, roof, hlL, hlR, tlL, tlR);

    makeWheel(0.31, 0.24, -0.84, 0.31, -1.24, true);
    makeWheel(0.31, 0.24, 0.84, 0.31, -1.24, true);
    makeWheel(0.31, 0.24, -0.84, 0.31, 1.24, false);
    makeWheel(0.31, 0.24, 0.84, 0.31, 1.24, false);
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

/** Instanced AI traffic car silhouette (body + roof merged, forward -Z). */
export function createAiCarGeometry(): THREE.BufferGeometry {
  const g = new THREE.BoxGeometry(1.75, 0.92, 3.8);
  g.translate(0, 0.62, 0);
  g.computeBoundingSphere();
  return g;
}

/** Emissive taillight bar mounted on rear of AI traffic cars. */
export function createAiTailLightGeometry(): THREE.BufferGeometry {
  const g = new THREE.BoxGeometry(1.48, 0.16, 0.12);
  g.translate(0, 0.66, 1.92);
  g.computeBoundingSphere();
  return g;
}

/** Instanced pedestrian body + head. */
export function createPedestrianBodyGeometry(): THREE.BufferGeometry {
  const torso = new THREE.BoxGeometry(0.42, 0.98, 0.26);
  torso.translate(0, 1.02, 0);
  torso.computeBoundingSphere();
  return torso;
}

export function createPedestrianHeadGeometry(): THREE.BufferGeometry {
  const head = new THREE.BoxGeometry(0.26, 0.26, 0.26);
  head.translate(0, 1.66, 0);
  head.computeBoundingSphere();
  return head;
}

export interface PoliceCarRig {
  root: THREE.Group;
  redBeaconMat: THREE.MeshStandardMaterial;
  blueBeaconMat: THREE.MeshStandardMaterial;
  tailLightMat: THREE.MeshStandardMaterial;
  dispose: () => void;
}

/**
 * White-and-blue Delhi Police PCR patrol car with flashing red/blue emissive roof beacons
 * tuned to trigger UnrealBloomPass (threshold 1.15, toneMapped: false).
 * Local forward is -Z to match Rust & camera yaw.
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

  const whiteBodyMat = trackM(new THREE.MeshStandardMaterial({ color: 0xf4f6f9, roughness: 0.28, metalness: 0.35 }));
  const blueStripeMat = trackM(new THREE.MeshStandardMaterial({ color: 0x164a9a, roughness: 0.32, metalness: 0.42 }));
  const redStripeMat = trackM(new THREE.MeshStandardMaterial({ color: 0xc9252b, roughness: 0.38, metalness: 0.22 }));
  const glassMat = trackM(new THREE.MeshStandardMaterial({ color: 0x1b2b3d, roughness: 0.10, metalness: 0.85 }));
  const tireMat = trackM(new THREE.MeshStandardMaterial({ color: 0x1a1c20, roughness: 0.90 }));
  const rimMat = trackM(new THREE.MeshStandardMaterial({ color: 0xbac0c8, roughness: 0.38, metalness: 0.72 }));
  const barBaseMat = trackM(new THREE.MeshStandardMaterial({ color: 0x20242c, roughness: 0.55, metalness: 0.6 }));

  const headLightMat = trackM(
    new THREE.MeshStandardMaterial({
      color: 0xfff8dc,
      emissive: new THREE.Color(0xffe5a8),
      emissiveIntensity: 3.0,
      toneMapped: false,
    })
  );
  const tailLightMat = trackM(
    new THREE.MeshStandardMaterial({
      color: 0xff4433,
      emissive: new THREE.Color(0xff2211),
      emissiveIntensity: 1.6,
      toneMapped: false,
    })
  );
  const redBeaconMat = trackM(
    new THREE.MeshStandardMaterial({
      color: 0xff3b30,
      emissive: new THREE.Color(0xff1e14),
      emissiveIntensity: 0.4,
      toneMapped: false,
    })
  );
  const blueBeaconMat = trackM(
    new THREE.MeshStandardMaterial({
      color: 0x3b82f6,
      emissive: new THREE.Color(0x1d72ff),
      emissiveIntensity: 0.4,
      toneMapped: false,
    })
  );

  // Lower white SUV/sedan chassis
  const lower = new THREE.Mesh(trackG(new THREE.BoxGeometry(1.88, 0.70, 4.18)), whiteBodyMat);
  lower.position.set(0, 0.60, 0);
  lower.castShadow = true;
  lower.receiveShadow = true;
  root.add(lower);

  // Signature Delhi Police royal-blue & crimson waist stripes
  const blueBand = new THREE.Mesh(trackG(new THREE.BoxGeometry(1.92, 0.22, 4.02)), blueStripeMat);
  blueBand.position.set(0, 0.62, 0);
  const redBand = new THREE.Mesh(trackG(new THREE.BoxGeometry(1.93, 0.06, 3.92)), redStripeMat);
  redBand.position.set(0, 0.48, 0);
  root.add(blueBand, redBand);

  // Blue hood decal & roof cap
  const hoodTrim = new THREE.Mesh(trackG(new THREE.BoxGeometry(1.56, 0.05, 0.92)), blueStripeMat);
  hoodTrim.position.set(0, 0.96, -1.48);
  const greenhouse = new THREE.Mesh(trackG(new THREE.BoxGeometry(1.66, 0.58, 2.28)), glassMat);
  greenhouse.position.set(0, 1.22, 0.16);
  greenhouse.castShadow = true;
  const roof = new THREE.Mesh(trackG(new THREE.BoxGeometry(1.62, 0.12, 1.98)), whiteBodyMat);
  roof.position.set(0, 1.54, 0.18);
  root.add(hoodTrim, greenhouse, roof);

  // Roof PCR Lightbar with red & blue emissive beacons
  const lightBar = new THREE.Mesh(trackG(new THREE.BoxGeometry(1.18, 0.10, 0.30)), barBaseMat);
  lightBar.position.set(0, 1.63, 0.12);
  const redBeacon = new THREE.Mesh(trackG(new THREE.BoxGeometry(0.46, 0.16, 0.24)), redBeaconMat);
  redBeacon.position.set(-0.32, 1.71, 0.12);
  const blueBeacon = new THREE.Mesh(trackG(new THREE.BoxGeometry(0.46, 0.16, 0.24)), blueBeaconMat);
  blueBeacon.position.set(0.32, 1.71, 0.12);
  root.add(lightBar, redBeacon, blueBeacon);

  // Headlights & taillights
  const hlL = new THREE.Mesh(trackG(new THREE.BoxGeometry(0.38, 0.16, 0.10)), headLightMat);
  hlL.position.set(-0.66, 0.66, -2.10);
  const hlR = hlL.clone();
  hlR.position.x = 0.66;
  const tlL = new THREE.Mesh(trackG(new THREE.BoxGeometry(0.40, 0.18, 0.10)), tailLightMat);
  tlL.position.set(-0.66, 0.68, 2.10);
  const tlR = tlL.clone();
  tlR.position.x = 0.66;
  root.add(hlL, hlR, tlL, tlR);

  // 4 wheels
  const wheelGeo = trackG(new THREE.CylinderGeometry(0.33, 0.33, 0.24, 10));
  wheelGeo.rotateZ(Math.PI / 2);
  const hubGeo = trackG(new THREE.BoxGeometry(0.26, 0.26, 0.10));
  for (const [wx, wz] of [
    [-0.90, -1.30],
    [0.90, -1.30],
    [-0.90, 1.30],
    [0.90, 1.30],
  ]) {
    const wm = new THREE.Mesh(wheelGeo, tireMat);
    wm.position.set(wx, 0.33, wz);
    wm.castShadow = true;
    const hub = new THREE.Mesh(hubGeo, rimMat);
    wm.add(hub);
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
