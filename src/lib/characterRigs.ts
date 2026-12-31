import * as THREE from "three";
import { SkeletonUtils } from "three-stdlib";
import {
  getArmColor,
  getBackpackColor,
  getFaceTexture,
  getHairTone,
  getOutfitTexture,
  getPantsTone,
  getPoliceHeadgear,
  getSkinTone,
  seededRng,
  shouldHaveBackpack,
  type CharacterRole,
} from "@/lib/characterTextures";

export interface CharacterRig {
  root: THREE.Group;
  hips: THREE.Bone;
  spine: THREE.Bone;
  head: THREE.Bone;
  leftArm: THREE.Bone;
  rightArm: THREE.Bone;
  leftLeg: THREE.Bone;
  rightLeg: THREE.Bone;
  dispose: () => void;
}

interface SharedCharacterGeos {
  torso: THREE.BoxGeometry;
  head: THREE.BoxGeometry;
  hair: THREE.BoxGeometry;
  capCrown: THREE.BoxGeometry;
  capVisor: THREE.BoxGeometry;
  beret: THREE.CylinderGeometry;
  badge: THREE.BoxGeometry;
  arm: THREE.BoxGeometry;
  hand: THREE.BoxGeometry;
  leg: THREE.BoxGeometry;
  shoe: THREE.BoxGeometry;
  backpack: THREE.BoxGeometry;
  belt: THREE.BoxGeometry;
  epaulet: THREE.BoxGeometry;
}

let sharedGeos: SharedCharacterGeos | null = null;
let baseTemplate: THREE.Group | null = null;
let policeTemplate: THREE.Group | null = null;

function getSharedGeos(): SharedCharacterGeos {
  if (sharedGeos) return sharedGeos;

  const arm = new THREE.BoxGeometry(0.135, 0.48, 0.145);
  arm.translate(0, -0.22, 0);

  const hand = new THREE.BoxGeometry(0.12, 0.11, 0.12);
  hand.translate(0, -0.50, 0);

  const leg = new THREE.BoxGeometry(0.165, 0.70, 0.185);
  leg.translate(0, -0.35, 0);

  const shoe = new THREE.BoxGeometry(0.175, 0.11, 0.25);
  shoe.translate(0, -0.73, -0.04); // toes face -Z forward

  const beret = new THREE.CylinderGeometry(0.18, 0.16, 0.08, 12);

  sharedGeos = {
    torso: new THREE.BoxGeometry(0.46, 0.62, 0.28),
    head: new THREE.BoxGeometry(0.30, 0.30, 0.30),
    hair: new THREE.BoxGeometry(0.32, 0.12, 0.32),
    capCrown: new THREE.BoxGeometry(0.32, 0.13, 0.32),
    capVisor: new THREE.BoxGeometry(0.30, 0.03, 0.16),
    beret,
    badge: new THREE.BoxGeometry(0.06, 0.05, 0.02),
    arm,
    hand,
    leg,
    shoe,
    backpack: new THREE.BoxGeometry(0.35, 0.42, 0.15),
    belt: new THREE.BoxGeometry(0.49, 0.08, 0.30),
    epaulet: new THREE.BoxGeometry(0.12, 0.035, 0.15),
  };
  return sharedGeos;
}

/**
 * Builds the canonical humanoid template with a genuine THREE.Bone hierarchy
 * so SkeletonUtils.clone from three-stdlib creates independent articulated rigs
 * while sharing GPU geometries across all NPCs for 60 FPS mobile performance.
 *
 * Facing convention: local -Z is forward (BoxGeometry face material index 5 = front face).
 */
function buildTemplate(isPoliceUniform: boolean): THREE.Group {
  const g = getSharedGeos();
  const root = new THREE.Group();
  root.name = isPoliceUniform ? "police_template" : "humanoid_template";

  const dummyMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.78 });

  const hips = new THREE.Bone();
  hips.name = "bone_hips";
  hips.position.set(0, 0.80, 0);
  root.add(hips);

  const spine = new THREE.Bone();
  spine.name = "bone_spine";
  spine.position.set(0, 0.33, 0);
  hips.add(spine);

  const torso = new THREE.Mesh(g.torso, dummyMat);
  torso.name = "mesh_torso";
  torso.castShadow = true;
  torso.receiveShadow = true;
  spine.add(torso);

  const backpack = new THREE.Mesh(g.backpack, dummyMat);
  backpack.name = "mesh_backpack";
  backpack.position.set(0, 0.02, 0.21); // Mounted on +Z back
  backpack.castShadow = true;
  backpack.visible = !isPoliceUniform;
  spine.add(backpack);

  if (isPoliceUniform) {
    // Khaki Delhi Police uniform extras shared across all cloned officers
    const beltMat = new THREE.MeshStandardMaterial({ color: 0x261b12, roughness: 0.55, metalness: 0.2 });
    const brassMat = new THREE.MeshStandardMaterial({ color: 0xe3bf58, roughness: 0.3, metalness: 0.78 });
    const belt = new THREE.Mesh(g.belt, beltMat);
    belt.name = "mesh_belt";
    belt.position.set(0, -0.24, 0);
    spine.add(belt);

    const epL = new THREE.Mesh(g.epaulet, brassMat);
    epL.name = "mesh_epaulet_l";
    epL.position.set(-0.18, 0.32, 0);
    const epR = new THREE.Mesh(g.epaulet, brassMat);
    epR.name = "mesh_epaulet_r";
    epR.position.set(0.18, 0.32, 0);
    spine.add(epL, epR);
  }

  const headBone = new THREE.Bone();
  headBone.name = "bone_head";
  headBone.position.set(0, 0.49, 0);
  spine.add(headBone);

  const headMesh = new THREE.Mesh(g.head, dummyMat);
  headMesh.name = "mesh_head";
  headMesh.castShadow = true;
  headBone.add(headMesh);

  const hairMesh = new THREE.Mesh(g.hair, dummyMat);
  hairMesh.name = "mesh_hair";
  hairMesh.position.set(0, 0.14, 0.01);
  headBone.add(hairMesh);

  // Police headgear meshes (hidden for civilians/player, toggled per officer)
  const capGroup = new THREE.Group();
  capGroup.name = "group_police_cap";
  const capCrown = new THREE.Mesh(g.capCrown, dummyMat);
  capCrown.name = "mesh_cap_crown";
  capCrown.position.set(0, 0.15, 0);
  const capVisor = new THREE.Mesh(g.capVisor, dummyMat);
  capVisor.name = "mesh_cap_visor";
  capVisor.position.set(0, 0.09, -0.20); // Visor juts forward toward -Z
  const capBadge = new THREE.Mesh(g.badge, dummyMat);
  capBadge.name = "mesh_cap_badge";
  capBadge.position.set(0, 0.15, -0.165);
  capGroup.add(capCrown, capVisor, capBadge);
  capGroup.visible = false;
  headBone.add(capGroup);

  const beretMesh = new THREE.Mesh(g.beret, dummyMat);
  beretMesh.name = "mesh_police_beret";
  beretMesh.position.set(0.03, 0.16, 0);
  beretMesh.rotation.z = -0.2;
  beretMesh.visible = false;
  headBone.add(beretMesh);

  // Arms
  const leftArmBone = new THREE.Bone();
  leftArmBone.name = "bone_armL";
  leftArmBone.position.set(-0.31, 0.27, 0);
  spine.add(leftArmBone);

  const leftSleeve = new THREE.Mesh(g.arm, dummyMat);
  leftSleeve.name = "mesh_armL";
  leftSleeve.castShadow = true;
  const leftHand = new THREE.Mesh(g.hand, dummyMat);
  leftHand.name = "mesh_handL";
  leftArmBone.add(leftSleeve, leftHand);

  const rightArmBone = new THREE.Bone();
  rightArmBone.name = "bone_armR";
  rightArmBone.position.set(0.31, 0.27, 0);
  spine.add(rightArmBone);

  const rightSleeve = new THREE.Mesh(g.arm, dummyMat);
  rightSleeve.name = "mesh_armR";
  rightSleeve.castShadow = true;
  const rightHand = new THREE.Mesh(g.hand, dummyMat);
  rightHand.name = "mesh_handR";
  rightArmBone.add(rightSleeve, rightHand);

  // Legs + shoes
  const leftLegBone = new THREE.Bone();
  leftLegBone.name = "bone_legL";
  leftLegBone.position.set(-0.12, 0, 0);
  hips.add(leftLegBone);

  const leftLegMesh = new THREE.Mesh(g.leg, dummyMat);
  leftLegMesh.name = "mesh_legL";
  leftLegMesh.castShadow = true;
  const leftShoe = new THREE.Mesh(g.shoe, dummyMat);
  leftShoe.name = "mesh_shoeL";
  leftLegBone.add(leftLegMesh, leftShoe);

  const rightLegBone = new THREE.Bone();
  rightLegBone.name = "bone_legR";
  rightLegBone.position.set(0.12, 0, 0);
  hips.add(rightLegBone);

  const rightLegMesh = new THREE.Mesh(g.leg, dummyMat);
  rightLegMesh.name = "mesh_legR";
  rightLegMesh.castShadow = true;
  const rightShoe = new THREE.Mesh(g.shoe, dummyMat);
  rightShoe.name = "mesh_shoeR";
  rightLegBone.add(rightLegMesh, rightShoe);

  return root;
}

function getHumanoidTemplate(): THREE.Group {
  if (!baseTemplate) baseTemplate = buildTemplate(false);
  return baseTemplate;
}

function getPoliceTemplate(): THREE.Group {
  if (!policeTemplate) policeTemplate = buildTemplate(true);
  return policeTemplate;
}

// Shared Delhi Police uniform torso material (every officer shares the exact same khaki mesh look!)
let sharedKhakiTorsoMat: THREE.MeshStandardMaterial | null = null;
let sharedKhakiArmMat: THREE.MeshStandardMaterial | null = null;
let sharedKhakiPantsMat: THREE.MeshStandardMaterial | null = null;
let sharedPoliceCapMat: THREE.MeshStandardMaterial | null = null;
let sharedPoliceBadgeMat: THREE.MeshStandardMaterial | null = null;
let sharedPoliceBootMat: THREE.MeshStandardMaterial | null = null;

function createCharacterFromTemplate(seed: number, role: CharacterRole): CharacterRig {
  const source = role === "police" ? getPoliceTemplate() : getHumanoidTemplate();
  // Clone articulated bone hierarchy using SkeletonUtils from three-stdlib
  const cloned = SkeletonUtils.clone(source) as THREE.Group;

  const ownedMats: THREE.Material[] = [];
  const trackM = <T extends THREE.Material>(m: T): T => {
    ownedMats.push(m);
    return m;
  };

  const skinHex = getSkinTone(seed, role);
  const hairHex = getHairTone(seed, role);
  const faceTex = getFaceTexture(seed, role);

  const skinMat = trackM(new THREE.MeshStandardMaterial({ color: skinHex, roughness: 0.72 }));
  const faceFrontMat = trackM(new THREE.MeshStandardMaterial({ map: faceTex, roughness: 0.70 }));
  const hairMat = trackM(new THREE.MeshStandardMaterial({ color: hairHex, roughness: 0.90 }));

  // BoxGeometry material order: [+X, -X, +Y, -Y, +Z (back), -Z (front face)]
  const headMaterials: THREE.Material[] = [
    skinMat,
    skinMat,
    hairMat,
    skinMat,
    hairMat,
    faceFrontMat,
  ];

  let torsoMat: THREE.Material;
  let armMat: THREE.Material;
  let pantsMat: THREE.Material;
  let shoeMat: THREE.Material;

  if (role === "police") {
    if (!sharedKhakiTorsoMat) {
      sharedKhakiTorsoMat = new THREE.MeshStandardMaterial({
        map: getOutfitTexture(0, "police"),
        roughness: 0.74,
      });
    }
    if (!sharedKhakiArmMat) {
      sharedKhakiArmMat = new THREE.MeshStandardMaterial({ color: 0xc2a46d, roughness: 0.74 });
    }
    if (!sharedKhakiPantsMat) {
      sharedKhakiPantsMat = new THREE.MeshStandardMaterial({ color: 0xb0925c, roughness: 0.80 });
    }
    if (!sharedPoliceCapMat) {
      sharedPoliceCapMat = new THREE.MeshStandardMaterial({ color: 0x162442, roughness: 0.65 });
    }
    if (!sharedPoliceBadgeMat) {
      sharedPoliceBadgeMat = new THREE.MeshStandardMaterial({ color: 0xe3bf58, roughness: 0.28, metalness: 0.8 });
    }
    if (!sharedPoliceBootMat) {
      sharedPoliceBootMat = new THREE.MeshStandardMaterial({ color: 0x1a1714, roughness: 0.45, metalness: 0.25 });
    }
    torsoMat = sharedKhakiTorsoMat;
    armMat = sharedKhakiArmMat;
    pantsMat = sharedKhakiPantsMat;
    shoeMat = sharedPoliceBootMat;
  } else {
    const outfitTex = getOutfitTexture(seed, role);
    const armHex = getArmColor(seed, role);
    const pantsHex = getPantsTone(seed, role);
    torsoMat = trackM(new THREE.MeshStandardMaterial({ map: outfitTex, roughness: 0.76 }));
    armMat = trackM(new THREE.MeshStandardMaterial({ color: armHex, roughness: 0.78 }));
    pantsMat = trackM(new THREE.MeshStandardMaterial({ color: pantsHex, roughness: 0.86 }));
    const shoeColor = role === "player" ? 0xf2f0eb : seededRng(seed * 43 + 7)() < 0.5 ? 0x26262a : 0xd9d4ca;
    shoeMat = trackM(new THREE.MeshStandardMaterial({ color: shoeColor, roughness: 0.55 }));
  }

  const torso = cloned.getObjectByName("mesh_torso") as THREE.Mesh;
  torso.material = torsoMat;

  const headMesh = cloned.getObjectByName("mesh_head") as THREE.Mesh;
  headMesh.material = headMaterials;

  const hairMesh = cloned.getObjectByName("mesh_hair") as THREE.Mesh;
  hairMesh.material = hairMat;

  const armL = cloned.getObjectByName("mesh_armL") as THREE.Mesh;
  const armR = cloned.getObjectByName("mesh_armR") as THREE.Mesh;
  armL.material = armMat;
  armR.material = armMat;

  const handL = cloned.getObjectByName("mesh_handL") as THREE.Mesh;
  const handR = cloned.getObjectByName("mesh_handR") as THREE.Mesh;
  handL.material = skinMat;
  handR.material = skinMat;

  const legL = cloned.getObjectByName("mesh_legL") as THREE.Mesh;
  const legR = cloned.getObjectByName("mesh_legR") as THREE.Mesh;
  legL.material = pantsMat;
  legR.material = pantsMat;

  const shoeL = cloned.getObjectByName("mesh_shoeL") as THREE.Mesh;
  const shoeR = cloned.getObjectByName("mesh_shoeR") as THREE.Mesh;
  shoeL.material = shoeMat;
  shoeR.material = shoeMat;

  const backpack = cloned.getObjectByName("mesh_backpack") as THREE.Mesh;
  if (backpack) {
    const showPack = shouldHaveBackpack(seed, role);
    backpack.visible = showPack;
    if (showPack) {
      backpack.material = trackM(
        new THREE.MeshStandardMaterial({ color: getBackpackColor(seed, role), roughness: 0.80 })
      );
    }
  }

  if (role === "police") {
    const headgear = getPoliceHeadgear(seed);
    const capGroup = cloned.getObjectByName("group_police_cap") as THREE.Group;
    const beretMesh = cloned.getObjectByName("mesh_police_beret") as THREE.Mesh;
    const capCrown = cloned.getObjectByName("mesh_cap_crown") as THREE.Mesh;
    const capVisor = cloned.getObjectByName("mesh_cap_visor") as THREE.Mesh;
    const capBadge = cloned.getObjectByName("mesh_cap_badge") as THREE.Mesh;
    if (capCrown) capCrown.material = sharedPoliceCapMat!;
    if (capVisor) capVisor.material = sharedPoliceBootMat!;
    if (capBadge) capBadge.material = sharedPoliceBadgeMat!;
    if (beretMesh) beretMesh.material = sharedPoliceCapMat!;
    if (headgear === "cap") {
      capGroup.visible = true;
      beretMesh.visible = false;
    } else {
      capGroup.visible = false;
      beretMesh.visible = true;
    }
  } else {
    // Slight organic height variation for civilian crowd realism
    if (role === "civilian") {
      const s = 0.94 + seededRng(seed * 71 + 3)() * 0.14;
      cloned.scale.set(1, s, 1);
    }
  }

  return {
    root: cloned,
    hips: cloned.getObjectByName("bone_hips") as THREE.Bone,
    spine: cloned.getObjectByName("bone_spine") as THREE.Bone,
    head: cloned.getObjectByName("bone_head") as THREE.Bone,
    leftArm: cloned.getObjectByName("bone_armL") as THREE.Bone,
    rightArm: cloned.getObjectByName("bone_armR") as THREE.Bone,
    leftLeg: cloned.getObjectByName("bone_legL") as THREE.Bone,
    rightLeg: cloned.getObjectByName("bone_legR") as THREE.Bone,
    dispose: () => {
      ownedMats.forEach((m) => m.dispose());
    },
  };
}

/** Unique signature protagonist rig (dark indigo open hoodie over saffron "DU" tee + backpack + sneakers). */
export function createProtagonistRig(): CharacterRig {
  return createCharacterFromTemplate(0, "player");
}

/** Unique campus student / Delhi local cloned with SkeletonUtils and seeded face/outfit/skin variation. */
export function createCivilianRig(seedId: number): CharacterRig {
  return createCharacterFromTemplate(seedId + 1, "civilian");
}

/** Uniformed Delhi Police officer sharing the khaki uniform mesh with a unique procedural face texture. */
export function createPoliceOfficerRig(officerId: number): CharacterRig {
  return createCharacterFromTemplate(officerId + 1, "police");
}

/** Smooth procedural walk/run/chase limb animation driven by Rust simulation phase. */
export function animateCharacterRig(
  rig: CharacterRig,
  speed: number,
  phase: number,
  chasing = false
): void {
  const moving = speed > 0.25;
  const amp = moving ? Math.min(chasing ? 0.92 : 0.72, speed * 0.09 + 0.18) : 0;
  const swing = moving ? Math.sin(phase) * amp : 0;
  rig.leftLeg.rotation.x = swing;
  rig.rightLeg.rotation.x = -swing;
  rig.leftArm.rotation.x = chasing ? -swing * 0.85 - 0.28 : -swing * 0.75;
  rig.rightArm.rotation.x = chasing ? swing * 0.85 - 0.28 : swing * 0.75;
  rig.hips.position.y = 0.80 + (moving ? Math.abs(Math.cos(phase)) * 0.045 : 0);
  rig.spine.rotation.x = chasing ? 0.16 : moving ? 0.05 : 0;
}
