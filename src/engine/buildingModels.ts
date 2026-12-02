import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { BuildingConservationState, BuildingLifecycleStage, BuildingTypeId, TileConflict } from '../types/game';
import { ProceduralTextureSet } from './proceduralTextures';
import { OCCUPATION_SHELTERS } from '../simulation/urban/livingCity';

export interface BuildingVisualContext {
  seed?: number;
  floodDamage?: number;
  condition?: number; // 0..100
  conservationState?: BuildingConservationState;
  pollution?: number; // 0..100
  powered?: boolean;
  watered?: boolean;
  plannedDistrict?: boolean;
  landValue?: number;
  constructionStage?: BuildingLifecycleStage;
  constructionProgress?: number;
}

export interface BuildingMaterialLibrary {
  concreteMat: THREE.MeshStandardMaterial;
  darkConcreteMat: THREE.MeshStandardMaterial;
  weatheredConcreteMat: THREE.MeshStandardMaterial;
  stuccoWarmMats: THREE.MeshStandardMaterial[];
  terracottaRoofMat: THREE.MeshStandardMaterial;
  slateRoofMat: THREE.MeshStandardMaterial;
  metalSteelMat: THREE.MeshStandardMaterial;
  metalCorrugatedMat: THREE.MeshStandardMaterial;
  glassMat: THREE.MeshPhysicalMaterial;
  windowPaneMat: THREE.MeshStandardMaterial;
  facadeWindowMat: THREE.MeshStandardMaterial;
  facadeUnlitMat: THREE.MeshStandardMaterial;
  brickMat: THREE.MeshStandardMaterial;
  woodMat: THREE.MeshStandardMaterial;
  goldAccentMat: THREE.MeshStandardMaterial;
  parkGrassMat: THREE.MeshStandardMaterial;
  waterPoolMat: THREE.MeshPhysicalMaterial;
  redAccentMat: THREE.MeshStandardMaterial;
  blueAccentMat: THREE.MeshStandardMaterial;
  amberAccentMat: THREE.MeshStandardMaterial;
  emeraldAccentMat: THREE.MeshStandardMaterial;
  nightGlowMat: THREE.MeshStandardMaterial;
  coolNightGlowMat: THREE.MeshStandardMaterial;
  shadowPlaneMat: THREE.MeshBasicMaterial;
  dispose: () => void;
}

export function createBuildingMaterialLibrary(
  textures: ProceduralTextureSet,
  isSoftwareGl: boolean,
): BuildingMaterialLibrary {
  const concreteMat = new THREE.MeshStandardMaterial({
    color: 0xe6e8ec,
    map: textures.concrete.map,
    normalMap: textures.concrete.normalMap,
    normalScale: new THREE.Vector2(0.45, 0.45),
    roughnessMap: textures.concrete.roughnessMap,
    roughness: 0.86,
    metalness: 0.04,
  });

  const darkConcreteMat = new THREE.MeshStandardMaterial({
    color: 0x525d6d,
    map: textures.concrete.map,
    normalMap: textures.concrete.normalMap,
    normalScale: new THREE.Vector2(0.55, 0.55),
    roughness: 0.88,
    metalness: 0.08,
  });

  const weatheredConcreteMat = new THREE.MeshStandardMaterial({
    color: 0x9aa0a6,
    map: textures.stucco.map,
    normalMap: textures.stucco.normalMap,
    normalScale: new THREE.Vector2(0.7, 0.7),
    roughness: 0.94,
    metalness: 0.03,
  });

  const stuccoColors = [0xf3e7d4, 0xe8c290, 0xb8cea6, 0xe6aba1, 0xb4cfdb, 0xe4d1b4];
  const stuccoWarmMats = stuccoColors.map(
    (col) =>
      new THREE.MeshStandardMaterial({
        color: col,
        map: textures.stucco.map,
        normalMap: textures.stucco.normalMap,
        normalScale: new THREE.Vector2(0.42, 0.42),
        roughnessMap: textures.stucco.roughnessMap,
        roughness: 0.86,
        metalness: 0.02,
      }),
  );

  const terracottaRoofMat = new THREE.MeshStandardMaterial({
    color: 0xcf7758,
    map: textures.roofTile.map,
    normalMap: textures.roofTile.normalMap,
    normalScale: new THREE.Vector2(0.9, 0.9),
    roughnessMap: textures.roofTile.roughnessMap,
    roughness: 0.76,
    metalness: 0.05,
  });

  const slateRoofMat = new THREE.MeshStandardMaterial({
    color: 0x526777,
    map: textures.roofTile.map,
    normalMap: textures.roofTile.normalMap,
    normalScale: new THREE.Vector2(0.6, 0.6),
    roughness: 0.72,
    metalness: 0.14,
  });

  const metalSteelMat = new THREE.MeshStandardMaterial({
    color: 0x9aa5b4,
    roughness: 0.3,
    metalness: 0.82,
  });

  const metalCorrugatedMat = new THREE.MeshStandardMaterial({
    color: 0xb6c0cc,
    map: textures.metal.map,
    normalMap: textures.metal.normalMap,
    normalScale: new THREE.Vector2(0.85, 0.85),
    roughnessMap: textures.metal.roughnessMap,
    roughness: 0.42,
    metalness: 0.68,
  });

  const glassMat = new THREE.MeshPhysicalMaterial({
    color: 0x7ab8d9,
    roughness: 0.08,
    metalness: 0.16,
    clearcoat: 1.0,
    clearcoatRoughness: 0.06,
    transparent: true,
    opacity: isSoftwareGl ? 0.58 : 0.76,
  });

  const windowPaneMat = new THREE.MeshStandardMaterial({
    color: 0x476f88,
    emissive: new THREE.Color(0xffbc77),
    emissiveIntensity: 0,
    roughness: 0.33,
    metalness: 0.19,
  });

  const facadeWindowMat = new THREE.MeshStandardMaterial({
    map: textures.facadeDay,
    roughnessMap: textures.facadeRoughness,
    emissiveMap: textures.facadeNightEmissive,
    emissive: new THREE.Color(0xffd796),
    emissiveIntensity: 0.0,
    roughness: 0.75,
    metalness: 0.24,
  });

  const facadeUnlitMat = new THREE.MeshStandardMaterial({
    color: 0x9aa3ad,
    map: textures.facadeDay,
    roughness: 0.72,
    metalness: 0.12,
  });

  const brickMat = new THREE.MeshStandardMaterial({
    color: 0xd9b3a3,
    map: textures.brick.map,
    normalMap: textures.brick.normalMap,
    normalScale: new THREE.Vector2(0.85, 0.85),
    roughnessMap: textures.brick.roughnessMap,
    roughness: 0.86,
    metalness: 0.03,
  });

  const woodMat = new THREE.MeshStandardMaterial({
    color: 0x9c6b3f,
    map: textures.wood.map,
    normalMap: textures.wood.normalMap,
    normalScale: new THREE.Vector2(0.65, 0.65),
    roughness: 0.8,
    metalness: 0.02,
  });

  const goldAccentMat = new THREE.MeshStandardMaterial({
    color: 0xd99b26,
    roughness: 0.26,
    metalness: 0.86,
  });

  const parkGrassMat = new THREE.MeshStandardMaterial({
    color: 0x4f843e,
    map: textures.terrain.map,
    normalMap: textures.terrain.normalMap,
    roughness: 0.92,
    metalness: 0.0,
  });

  const waterPoolMat = new THREE.MeshPhysicalMaterial({
    color: 0x0b84ad,
    normalMap: textures.waterNormal,
    normalScale: new THREE.Vector2(0.45, 0.45),
    roughness: 0.1,
    metalness: 0.1,
    clearcoat: 1.0,
  });

  const redAccentMat = new THREE.MeshStandardMaterial({
    color: 0xc2362b,
    roughness: 0.46,
    metalness: 0.18,
  });

  const blueAccentMat = new THREE.MeshStandardMaterial({
    color: 0x2e628c,
    roughness: 0.48,
    metalness: 0.18,
  });

  const amberAccentMat = new THREE.MeshStandardMaterial({
    color: 0xc97b22,
    roughness: 0.5,
    metalness: 0.14,
  });

  const emeraldAccentMat = new THREE.MeshStandardMaterial({
    color: 0x38764e,
    roughness: 0.56,
    metalness: 0.1,
  });

  const nightGlowMat = new THREE.MeshStandardMaterial({
    color: 0xd9b595,
    emissive: new THREE.Color(0xffbe55),
    emissiveIntensity: 0.15,
    roughness: 0.3,
  });

  const coolNightGlowMat = new THREE.MeshStandardMaterial({
    color: 0xe0f2fe,
    emissive: new THREE.Color(0x93c5fd),
    emissiveIntensity: 0.08,
    roughness: 0.3,
  });

  const shadowPlaneMat = new THREE.MeshBasicMaterial({
    map: textures.contactShadow,
    transparent: true,
    depthWrite: false,
    opacity: 0.62,
  });

  const all: THREE.Material[] = [
    concreteMat,
    darkConcreteMat,
    weatheredConcreteMat,
    ...stuccoWarmMats,
    terracottaRoofMat,
    slateRoofMat,
    metalSteelMat,
    metalCorrugatedMat,
    glassMat,
    windowPaneMat,
    facadeWindowMat,
    facadeUnlitMat,
    brickMat,
    woodMat,
    goldAccentMat,
    parkGrassMat,
    waterPoolMat,
    redAccentMat,
    blueAccentMat,
    amberAccentMat,
    emeraldAccentMat,
    nightGlowMat,
    coolNightGlowMat,
    shadowPlaneMat,
  ];

  return {
    concreteMat,
    darkConcreteMat,
    weatheredConcreteMat,
    stuccoWarmMats,
    terracottaRoofMat,
    slateRoofMat,
    metalSteelMat,
    metalCorrugatedMat,
    glassMat,
    windowPaneMat,
    facadeWindowMat,
    facadeUnlitMat,
    brickMat,
    woodMat,
    goldAccentMat,
    parkGrassMat,
    waterPoolMat,
    redAccentMat,
    blueAccentMat,
    amberAccentMat,
    emeraldAccentMat,
    nightGlowMat,
    coolNightGlowMat,
    shadowPlaneMat,
    dispose: () => {
      all.forEach((m) => m.dispose());
    },
  };
}

// Create shared beveled pitched gable roof geometry (triangular prism with overhanging eaves)
function createGableRoofGeo(): THREE.BufferGeometry {
  const shape = new THREE.Shape();
  shape.moveTo(-0.52, -0.02);
  shape.lineTo(0.52, -0.02);
  shape.lineTo(0, 0.52);
  shape.closePath();
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: 1,
    bevelEnabled: true,
    bevelThickness: 0.025,
    bevelSize: 0.02,
    bevelSegments: 2,
  });
  geo.translate(0, 0, -0.5);
  geo.computeVertexNormals();
  return geo;
}

// The ridge runs along X. The slopes keep separate normals and tile UVs.
function createHipRoofGeo(): THREE.BufferGeometry {
  const backLeft = [-0.5, 0, -0.5];
  const backRight = [0.5, 0, -0.5];
  const frontRight = [0.5, 0, 0.5];
  const frontLeft = [-0.5, 0, 0.5];
  const ridgeLeft = [-0.24, 0.5, 0];
  const ridgeRight = [0.24, 0.5, 0];
  const verts: number[] = [];
  const uvs: number[] = [];
  const face = (a: number[], b: number[], c: number[]) => {
    verts.push(...a, ...b, ...c);
    for (const [x, y, z] of [a, b, c]) {
      uvs.push(x + z * 0.27 + 0.5, z + y * 0.65 + 0.5);
    }
  };
  face(frontLeft, frontRight, ridgeRight);
  face(frontLeft, ridgeRight, ridgeLeft);
  face(backRight, backLeft, ridgeLeft);
  face(backRight, ridgeLeft, ridgeRight);
  face(backLeft, frontLeft, ridgeLeft);
  face(frontRight, backRight, ridgeRight);

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.computeVertexNormals();
  return geo;
}

function createArchGeo(): THREE.BufferGeometry {
  const shape = new THREE.Shape();
  shape.moveTo(-0.5, -0.5);
  shape.lineTo(0.5, -0.5);
  shape.lineTo(0.5, 0.12);
  shape.bezierCurveTo(0.5, 0.62, -0.5, 0.62, -0.5, 0.12);
  shape.closePath();
  const geometry = new THREE.ExtrudeGeometry(shape, {
    depth: 1, bevelEnabled: false, curveSegments: 6,
  });
  geometry.translate(0, 0, -0.5);
  return geometry;
}

function createOrganicFoliageGeo(): THREE.BufferGeometry {
  const geo = new THREE.IcosahedronGeometry(0.5, 2);
  const pos = geo.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const theta = Math.atan2(z, x);
    const wave = 1 + 0.16 * Math.sin(theta * 3 + 0.9) + 0.12 * Math.cos(y * 6);
    const flatBase = y < -0.1 ? 0.74 : 1.0;
    pos.setXYZ(i, x * wave, y * flatBase, z * wave * 0.94);
  }
  geo.computeVertexNormals();
  return geo;
}

// Shared primitive geometries (cached for high performance and zero leaks)
const _box1 = new THREE.BoxGeometry(1, 1, 1);
const _bevelBox1 = new RoundedBoxGeometry(1, 1, 1, 1, 0.09);
const _cyl1 = new THREE.CylinderGeometry(1, 1, 1, 12);
const _cone4 = new THREE.ConeGeometry(1, 1, 4);
const _coneRound = new THREE.ConeGeometry(1, 1, 10);
const _gable1 = createGableRoofGeo();
const _hipRoof1 = createHipRoofGeo();
const _arch1 = createArchGeo();
const _dome1 = new THREE.SphereGeometry(1, 16, 8, 0, Math.PI * 2, 0, Math.PI / 2);
const _rim1 = new THREE.TorusGeometry(1, 0.085, 6, 24).rotateX(-Math.PI / 2);
const _gardenPath = new THREE.RingGeometry(0.80, 1, 24).rotateX(-Math.PI / 2);
const _plane1 = new THREE.PlaneGeometry(1, 1);
const _foliage1 = createOrganicFoliageGeo();

function addPart(
  group: THREE.Group,
  geom: THREE.BufferGeometry,
  mat: THREE.Material,
  px: number,
  py: number,
  pz: number,
  sx: number,
  sy: number,
  sz: number,
  ry = 0,
  castShadow = true,
) {
  const m = new THREE.Mesh(geom, mat);
  m.position.set(px, py, pz);
  m.scale.set(sx, sy, sz);
  if (ry !== 0) m.rotation.y = ry;
  m.castShadow = castShadow;
  m.receiveShadow = true;
  group.add(m);
  return m;
}

function addContactShadow(group: THREE.Group, mat: THREE.Material, size = 1.9) {
  const m = new THREE.Mesh(_plane1, mat);
  m.rotation.x = -Math.PI / 2;
  m.position.y = 0.012;
  m.scale.set(size, size, 1);
  m.receiveShadow = false;
  m.castShadow = false;
  group.add(m);
}

function addPerimeterWallAndGate(
  group: THREE.Group,
  mats: BuildingMaterialLibrary,
  wallMat: THREE.Material,
  w = 1.66,
  d = 1.66,
  wallH = 0.2,
) {
  const halfW = w / 2;
  const halfD = d / 2;
  addPart(group, _box1, wallMat, 0, wallH / 2 + 0.04, -halfD, w, wallH, 0.05);
  addPart(group, _box1, wallMat, -halfW, wallH / 2 + 0.04, 0, 0.05, wallH, d);
  addPart(group, _box1, wallMat, halfW, wallH / 2 + 0.04, 0, 0.05, wallH, d);

  // Front wall segments leaving central entrance open (|x| <= 0.28u matching worldRegistry)
  const gateHalf = 0.28;
  const segLen = Math.max(0.18, halfW - gateHalf);
  const segCenter = gateHalf + segLen * 0.5;
  addPart(group, _box1, wallMat, -segCenter, wallH / 2 + 0.04, halfD, segLen, wallH, 0.05);
  addPart(group, _box1, wallMat, segCenter, wallH / 2 + 0.04, halfD, segLen, wallH, 0.05);

  // Stone gate pillars & open sliding gate parked neatly along left front wall
  addPart(group, _box1, mats.concreteMat, -gateHalf, wallH * 0.65 + 0.04, halfD, 0.075, wallH * 1.3, 0.075);
  addPart(group, _box1, mats.concreteMat, gateHalf, wallH * 0.65 + 0.04, halfD, 0.075, wallH * 1.3, 0.075);
  addPart(
    group,
    _box1,
    mats.metalSteelMat,
    -gateHalf - 0.24,
    wallH * 0.48 + 0.04,
    halfD + 0.032,
    0.46,
    wallH * 0.9,
    0.025,
  );
}

function addBrazilianTree(
  group: THREE.Group,
  mats: BuildingMaterialLibrary,
  x: number,
  y: number,
  z: number,
  scale = 1,
) {
  const tree = new THREE.Group();
  tree.position.set(x, y, z);

  // Tapered main trunk
  const trunk = new THREE.Mesh(_cyl1, mats.woodMat);
  trunk.position.set(0, 0.16 * scale, 0);
  trunk.scale.set(0.042 * scale, 0.34 * scale, 0.042 * scale);
  trunk.castShadow = true;
  trunk.receiveShadow = true;
  tree.add(trunk);

  // Two angled structural branch limbs
  const limbA = new THREE.Mesh(_cyl1, mats.woodMat);
  limbA.position.set(0.045 * scale, 0.27 * scale, 0.02 * scale);
  limbA.rotation.z = -0.48;
  limbA.rotation.x = 0.22;
  limbA.scale.set(0.022 * scale, 0.16 * scale, 0.022 * scale);
  limbA.castShadow = true;
  tree.add(limbA);

  const limbB = new THREE.Mesh(_cyl1, mats.woodMat);
  limbB.position.set(-0.04 * scale, 0.26 * scale, -0.025 * scale);
  limbB.rotation.z = 0.45;
  limbB.rotation.x = -0.24;
  limbB.scale.set(0.02 * scale, 0.15 * scale, 0.02 * scale);
  limbB.castShadow = true;
  tree.add(limbB);

  // 4 overlapping organic foliage canopy clusters
  addPart(tree, _foliage1, mats.parkGrassMat, 0, 0.4 * scale, 0, 0.33 * scale, 0.23 * scale, 0.31 * scale, 0.3);
  addPart(
    tree,
    _foliage1,
    mats.emeraldAccentMat,
    0.095 * scale,
    0.37 * scale,
    0.05 * scale,
    0.24 * scale,
    0.18 * scale,
    0.22 * scale,
    1.1,
  );
  addPart(
    tree,
    _foliage1,
    mats.parkGrassMat,
    -0.085 * scale,
    0.38 * scale,
    -0.06 * scale,
    0.23 * scale,
    0.17 * scale,
    0.22 * scale,
    2.2,
  );
  addPart(
    tree,
    _foliage1,
    mats.emeraldAccentMat,
    0.01 * scale,
    0.47 * scale,
    -0.02 * scale,
    0.21 * scale,
    0.16 * scale,
    0.2 * scale,
    0.8,
  );

  group.add(tree);
}

function addParkBench(
  group: THREE.Group,
  mats: BuildingMaterialLibrary,
  x: number,
  y: number,
  z: number,
  ry = 0,
) {
  const bench = new THREE.Group();
  bench.position.set(x, y, z);
  bench.rotation.y = ry;

  // Seat planks aligned to WORLD_SCALE.benchSeatHeightU (~0.075u)
  addPart(bench, _box1, mats.woodMat, 0, 0.072, -0.01, 0.25, 0.024, 0.085);
  // Slatted backrest on +Z outer side so seated citizens face -Z
  addPart(bench, _box1, mats.woodMat, 0, 0.125, 0.038, 0.24, 0.06, 0.02);
  // Steel frame legs & side armrests
  addPart(bench, _box1, mats.metalSteelMat, -0.098, 0.036, 0, 0.024, 0.072, 0.082);
  addPart(bench, _box1, mats.metalSteelMat, 0.098, 0.036, 0, 0.024, 0.072, 0.082);
  addPart(bench, _box1, mats.metalSteelMat, -0.115, 0.098, 0.004, 0.02, 0.018, 0.082);
  addPart(bench, _box1, mats.metalSteelMat, 0.115, 0.098, 0.004, 0.02, 0.018, 0.082);

  group.add(bench);
}

function addHedgeAndFlowerbed(
  group: THREE.Group,
  mats: BuildingMaterialLibrary,
  x: number,
  y: number,
  z: number,
  w = 0.42,
  d = 0.14,
  withFlowers = true,
) {
  addPart(group, _bevelBox1, mats.parkGrassMat, x, y + 0.06, z, w, 0.11, d);
  if (withFlowers) {
    addPart(group, _foliage1, mats.amberAccentMat, x - w * 0.22, y + 0.12, z, 0.06, 0.05, 0.06);
    addPart(group, _foliage1, mats.redAccentMat, x + w * 0.2, y + 0.12, z, 0.06, 0.05, 0.06);
  }
}

function addFacadeSide(group: THREE.Group, x: number, z: number, rotation: number): THREE.Group {
  const facade = new THREE.Group();
  facade.position.set(x, 0, z);
  facade.rotation.y = rotation;
  group.add(facade);
  return facade;
}

function addWindowWithTrim(
  group: THREE.Group,
  mats: BuildingMaterialLibrary,
  winMat: THREE.Material,
  x: number,
  y: number,
  z: number,
  w: number,
  h: number,
  shutterMat?: THREE.Material,
  arched = false,
) {
  const profile = arched ? _arch1 : _bevelBox1;
  addPart(group, profile, mats.concreteMat, x, y, z + 0.012, w + 0.036, h + 0.036, 0.052);
  addPart(group, profile, mats.darkConcreteMat, x, y, z + 0.035, w, h, 0.028);
  const pane = winMat === mats.facadeWindowMat ? mats.windowPaneMat : winMat;
  addPart(group, profile, pane, x, y, z + 0.051, w * 0.86, h * 0.86, 0.012, 0, false);
  addPart(group, _box1, mats.woodMat, x, y - 0.012, z + 0.059, 0.012, h * 0.72, 0.012);
  addPart(group, _bevelBox1, mats.concreteMat, x, y - h * 0.49, z + 0.046, w + 0.054, 0.022, 0.095);
  if (shutterMat) {
    for (const side of [-1, 1]) {
      addPart(group, _bevelBox1, shutterMat, x + side * (w / 2 + 0.043), y, z + 0.036, 0.063, h * 0.89, 0.022);
    }
  }
}

/** Combines the opaque parts of each lot by material, keeping transparent parts separately sortable. */
export function batchBuildingMeshes(group: THREE.Group, shadowsEnabled: boolean): () => void {
  const batches = new Map<THREE.Material, THREE.Mesh[]>();
  const ownedGeometries: THREE.BufferGeometry[] = [];
  group.updateMatrixWorld(true);
  group.traverse((part) => {
    if (!(part instanceof THREE.Mesh) || Array.isArray(part.material)) return;
    part.castShadow = part.castShadow && shadowsEnabled;
    part.receiveShadow = part.receiveShadow && shadowsEnabled;
    if (part.material.transparent) return;
    const batch = batches.get(part.material);
    if (batch) batch.push(part);
    else batches.set(part.material, [part]);
  });

  const inverseRoot = group.matrixWorld.clone().invert();
  const transform = new THREE.Matrix4();
  for (const [material, parts] of batches) {
    if (parts.length < 2) continue;
    const pieces = parts.map((part) => {
      const geometry = part.geometry.index ? part.geometry.toNonIndexed() : part.geometry.clone();
      transform.multiplyMatrices(inverseRoot, part.matrixWorld);
      return geometry.applyMatrix4(transform);
    });
    const geometry = mergeGeometries(pieces);
    pieces.forEach((piece) => piece.dispose());
    if (!geometry) continue;

    const mesh = new THREE.Mesh(geometry, material);
    mesh.castShadow = parts.some((part) => part.castShadow);
    mesh.receiveShadow = parts.some((part) => part.receiveShadow);
    parts.forEach((part) => part.removeFromParent());
    group.add(mesh);
    ownedGeometries.push(geometry);
  }

  return () => ownedGeometries.forEach((geometry) => geometry.dispose());
}

function buildConstructionSiteGroup(
  g: THREE.Group,
  mats: BuildingMaterialLibrary,
  stage: BuildingLifecycleStage,
  progress: number,
) {
  addPart(g, _box1, mats.darkConcreteMat, 0, 0.04, 0, 1.78, 0.08, 1.78);
  // Safety fencing (tapume)
  addPart(g, _box1, mats.amberAccentMat, 0, 0.14, 0.84, 1.66, 0.16, 0.04);
  addPart(g, _box1, mats.amberAccentMat, 0, 0.14, -0.84, 1.66, 0.16, 0.04);
  addPart(g, _box1, mats.amberAccentMat, -0.84, 0.14, 0, 0.04, 0.16, 1.66);
  addPart(g, _box1, mats.amberAccentMat, 0.84, 0.14, 0, 0.04, 0.16, 1.66);

  // Foundation slab & scaffolding poles
  addPart(g, _bevelBox1, mats.concreteMat, 0, 0.12, 0, 1.24, 0.1, 1.18);
  const frameH = stage === 'under_construction' ? 0.55 + (progress / 100) * 0.75 : 0.42;
  for (const [px, pz] of [
    [-0.55, -0.5],
    [0.55, -0.5],
    [-0.55, 0.5],
    [0.55, 0.5],
  ]) {
    addPart(g, _cyl1, mats.metalSteelMat, px, 0.12 + frameH * 0.5, pz, 0.032, frameH, 0.032);
  }
  if (stage === 'under_construction') {
    addPart(g, _bevelBox1, mats.brickMat, 0, 0.12 + frameH * 0.4, 0, 1.02, frameH * 0.72, 0.94);
    addPart(g, _box1, mats.woodMat, 0, 0.14 + frameH * 0.82, 0.52, 1.16, 0.04, 0.14);
  } else {
    // Stacked materials & mini site shed
    addPart(g, _box1, mats.brickMat, -0.34, 0.24, 0.22, 0.34, 0.2, 0.28);
    addPart(g, _box1, mats.woodMat, 0.32, 0.24, -0.22, 0.36, 0.22, 0.26);
  }
  // Small tower crane mast
  addPart(g, _box1, mats.amberAccentMat, 0.44, 0.65, -0.35, 0.08, 1.15, 0.08);
  addPart(g, _box1, mats.amberAccentMat, 0.18, 1.22, -0.35, 0.92, 0.06, 0.06);
}

/**
 * Creates a detailed Brazilian architectural 3D building group grounded at y = 0.
 * Deterministic seeded variations prevent flickering across grid updates.
 */
export function buildProceduralBuildingMesh(
  type: BuildingTypeId,
  level: 1 | 2 | 3,
  mats: BuildingMaterialLibrary,
  ctx?: BuildingVisualContext,
): THREE.Group {
  const g = new THREE.Group();
  const seed = Math.abs(Math.round(ctx?.seed ?? 17));
  const cond = ctx?.condition ?? 90;
  const conservationState = ctx?.conservationState;
  const pollution = ctx?.pollution ?? 5;
  const floodDamage = ctx?.floodDamage ?? 0;
  const operational = floodDamage < 60 && (ctx?.powered ?? true) && (ctx?.watered ?? true);
  const isPrecarious = cond < 35 || conservationState === 'precario' || conservationState === 'abandonado';
  const isAbandoned = cond < 15 || conservationState === 'abandonado' || ctx?.constructionStage === 'abandoned';
  const degraded = cond < 48 || pollution > 36 || conservationState === 'desgastado' || isPrecarious;
  const lvlBonus = (level - 1) * 0.34;

  const wallMat = isAbandoned
    ? mats.darkConcreteMat
    : degraded
      ? mats.weatheredConcreteMat
      : mats.stuccoWarmMats[seed % mats.stuccoWarmMats.length];
  const roofMat = seed % 3 === 0 ? mats.slateRoofMat : mats.terracottaRoofMat;
  const winMat = operational && !isAbandoned ? mats.facadeWindowMat : mats.facadeUnlitMat;
  const lawnMat = degraded ? mats.weatheredConcreteMat : mats.parkGrassMat;

  addContactShadow(g, mats.shadowPlaneMat, 1.9);

  if (
    ctx?.constructionStage === 'construction_site' ||
    ctx?.constructionStage === 'under_construction'
  ) {
    buildConstructionSiteGroup(g, mats, ctx.constructionStage, ctx.constructionProgress ?? 30);
    return g;
  }

  switch (type) {
    case 'prefeitura': {
      const wallHeight = 0.96;
      addPart(g, _bevelBox1, mats.darkConcreteMat, 0, 0.055, 0, 1.86, 0.11, 1.74);
      addPart(g, _bevelBox1, wallMat, 0, 0.11 + wallHeight / 2, -0.08, 1.52, wallHeight, 1.13);
      addPart(g, _bevelBox1, mats.brickMat, 0, 0.19, -0.08, 1.56, 0.16, 1.14);
      for (const x of [-0.52, 0.52]) {
        addWindowWithTrim(g, mats, winMat, x, 0.73, 0.49, 0.24, 0.36, undefined, true);
        addWindowWithTrim(g, mats, winMat, x, 0.37, 0.49, 0.24, 0.22);
      }
      for (const side of [-1, 1]) {
        const wing = addFacadeSide(g, side * 0.765, -0.08, side * Math.PI / 2);
        for (const x of [-0.26, 0.26]) {
          addWindowWithTrim(wing, mats, winMat, x, 0.71, 0, 0.21, 0.32, undefined, true);
          addWindowWithTrim(wing, mats, winMat, x, 0.36, 0, 0.21, 0.19);
        }
      }
      const rear = addFacadeSide(g, 0, -0.65, Math.PI);
      for (const x of [-0.48, 0, 0.48]) {
        addWindowWithTrim(rear, mats, winMat, x, 0.62, 0, 0.22, 0.35, undefined, true);
      }
      addPart(g, _arch1, mats.darkConcreteMat, 0, 0.39, 0.50, 0.36, 0.54, 0.04);
      addPart(g, _arch1, operational ? mats.glassMat : mats.facadeUnlitMat, 0, 0.39, 0.53, 0.28, 0.47, 0.04);
      for (const y of [0.1, 0.14, 0.18]) {
        addPart(g, _bevelBox1, mats.concreteMat, 0, y, 0.71 - (y - 0.1), 0.78, 0.045, 0.3 - (y - 0.1));
      }
      for (const x of [-0.29, 0.29]) {
        addPart(g, _cyl1, mats.concreteMat, x, 0.50, 0.61, 0.058, 0.75, 0.058);
        for (const y of [0.20, 0.84]) {
          addPart(g, _bevelBox1, mats.concreteMat, x, y, 0.61, 0.14, 0.065, 0.14);
        }
        addHedgeAndFlowerbed(g, mats, x * 2.1, 0.11, 0.7, 0.19, 0.12, true);
      }
      addPart(g, _bevelBox1, mats.concreteMat, 0, 0.90, 0.56, 0.84, 0.09, 0.28);
      addPart(g, _bevelBox1, mats.concreteMat, 0, 1.06, -0.08, 1.63, 0.08, 1.21);
      addPart(g, _hipRoof1, mats.slateRoofMat, 0, 1.08, -0.08, 1.62, 0.38, 1.21);
      addPart(g, _cyl1, mats.concreteMat, 0, 1.35, -0.08, 0.22, 0.43, 0.22);
      const clock = addPart(g, _cyl1, mats.stuccoWarmMats[0], 0, 1.43, 0.143, 0.095, 0.035, 0.095);
      clock.rotation.x = Math.PI / 2;
      addPart(g, _box1, mats.darkConcreteMat, 0.015, 1.428, 0.164, 0.035, 0.009, 0.01);
      addPart(g, _box1, mats.darkConcreteMat, 0, 1.446, 0.164, 0.009, 0.04, 0.01);
      addPart(g, _dome1, mats.blueAccentMat, 0, 1.57, -0.08, 0.245, 0.22, 0.245);
      addPart(g, _cyl1, mats.metalSteelMat, 0, 1.93, -0.08, 0.012, 0.29, 0.012);
      addPart(g, _bevelBox1, mats.emeraldAccentMat, 0.12, 2.02, -0.08, 0.24, 0.13, 0.018);
      const flagDiamond = addPart(g, _box1, mats.goldAccentMat, 0.12, 2.02, -0.068, 0.076, 0.076, 0.012);
      flagDiamond.rotation.z = Math.PI / 4;
      break;
    }

    case 'rede_energia': {
      addPart(g, _box1, mats.darkConcreteMat, 0, 0.05, 0, 1.78, 0.1, 1.78);
      addPerimeterWallAndGate(g, mats, mats.concreteMat, 1.7, 1.7, 0.26);
      addPart(g, _box1, mats.concreteMat, -0.42, 0.38, -0.35, 0.66, 0.56, 0.66);
      addPart(g, _box1, mats.metalCorrugatedMat, -0.42, 0.68, -0.35, 0.7, 0.06, 0.7);
      // HV Transformers with radiator fins & ceramic bushings
      for (const tz of [-0.36, 0.24]) {
        addPart(g, _box1, mats.metalSteelMat, 0.34, 0.4, tz, 0.42, 0.54, 0.34);
        addPart(g, _cyl1, mats.amberAccentMat, 0.24, 0.74, tz, 0.03, 0.16, 0.03);
        addPart(g, _cyl1, mats.amberAccentMat, 0.42, 0.74, tz, 0.03, 0.16, 0.03);
      }
      addPart(g, _cyl1, mats.metalSteelMat, -0.05, 0.96, 0.36, 0.05, 1.56, 0.05);
      addPart(g, _box1, mats.goldAccentMat, -0.05, 1.5, 0.36, 1.15, 0.07, 0.07);
      break;
    }

    case 'saneamento': {
      addPart(g, _box1, mats.darkConcreteMat, 0, 0.05, 0, 1.8, 0.1, 1.8);
      addPerimeterWallAndGate(g, mats, mats.concreteMat, 1.72, 1.72, 0.2);
      // Twin circular clarifier tanks with scraper bridge
      for (const tx of [-0.38, 0.38]) {
        addPart(g, _cyl1, mats.concreteMat, tx, 0.26, 0.28, 0.38, 0.34, 0.38);
        addPart(g, _cyl1, mats.waterPoolMat, tx, 0.44, 0.28, 0.33, 0.03, 0.33);
        addPart(g, _box1, mats.metalSteelMat, tx, 0.47, 0.28, 0.68, 0.04, 0.08);
      }
      addPart(g, _box1, mats.blueAccentMat, -0.34, 0.38, -0.4, 0.72, 0.54, 0.56);
      addPart(g, _cyl1, mats.metalSteelMat, 0.42, 0.74, -0.4, 0.11, 1.28, 0.11);
      addPart(g, _cyl1, mats.blueAccentMat, 0.42, 1.42, -0.4, 0.3, 0.4, 0.3);
      break;
    }

    case 'casa_popular': {
      const h = 0.54 + lvlBonus * 0.42;
      const top = 0.08 + h;
      const hipped = seed % 2 === 0;
      const shutter = seed % 3 === 0 ? mats.blueAccentMat : mats.woodMat;
      addPart(g, _bevelBox1, lawnMat, 0, 0.028, 0, 1.72, 0.056, 1.72);
      addPerimeterWallAndGate(g, mats, wallMat, 1.62, 1.62, 0.16);
      for (const z of [0.46, 0.61, 0.76]) {
        addPart(g, _bevelBox1, mats.concreteMat, 0, 0.056, z, 0.27, 0.027, 0.137);
      }
      addPart(g, _bevelBox1, mats.brickMat, 0, 0.095, -0.08, 1.1, 0.10, 0.95);
      addPart(g, _bevelBox1, wallMat, 0, 0.08 + h / 2, -0.08, 1.08, h, 0.94);
      addPart(g, _bevelBox1, mats.concreteMat, 0, top - 0.012, -0.08, 1.18, 0.047, 1.015);
      addPart(g, hipped ? _hipRoof1 : _gable1, roofMat, 0, top + 0.008, -0.08, 1.22, hipped ? 0.57 : 0.50, 1.08);
      addPart(g, _bevelBox1, mats.brickMat, 0.30, top + 0.135, -0.22, 0.108, 0.29, 0.10);
      addPart(g, _bevelBox1, mats.concreteMat, 0.30, top + 0.28, -0.22, 0.14, 0.038, 0.13);

      const porchAccent = hipped ? mats.woodMat : shutter;
      const canopy = addPart(g, _bevelBox1, roofMat, -0.06, 0.49, 0.46, 0.91, 0.065, 0.29);
      canopy.rotation.x = 0.13;
      addPart(g, _bevelBox1, porchAccent, -0.06, 0.447, 0.575, 0.88, 0.034, 0.029);
      addPart(g, _bevelBox1, mats.concreteMat, -0.025, 0.067, 0.50, 0.87, 0.055, 0.31);
      for (const x of [-0.43, 0.38]) {
        addPart(g, _cyl1, porchAccent, x, 0.27, 0.55, 0.031, 0.37, 0.031);
      }
      addPart(g, _arch1, mats.concreteMat, 0, 0.265, 0.402, 0.243, 0.37, 0.037);
      addPart(g, _arch1, mats.woodMat, 0, 0.26, 0.422, 0.183, 0.338, 0.026);
      addPart(g, _bevelBox1, mats.goldAccentMat, 0.061, 0.24, 0.44, 0.025, 0.013, 0.012);
      for (const x of [-0.325, 0.327]) {
        addWindowWithTrim(g, mats, operational ? mats.nightGlowMat : mats.darkConcreteMat,
          x, 0.31, 0.398, 0.16, 0.16, shutter, !hipped);
        addHedgeAndFlowerbed(g, mats, x, 0.114, 0.458, 0.16, 0.07, !isAbandoned);
      }

      for (const side of [-1, 1]) {
        const wing = addFacadeSide(g, side * 0.54, -0.08, side * Math.PI / 2);
        addWindowWithTrim(wing, mats, winMat, -0.08, 0.32, 0, 0.20, 0.19, shutter);
      }
      if (floodDamage >= 8) {
        addPart(g, _bevelBox1, mats.weatheredConcreteMat, 0, 0.138, -0.08, 1.09, 0.112, 0.949);
      }
      if (floodDamage >= 60) {
        for (const x of [-0.325, 0.327]) {
          for (const y of [0.28, 0.34]) addPart(g, _box1, mats.woodMat, x, y, 0.438, 0.196, 0.041, 0.02);
        }
      }
      const rear = addFacadeSide(g, 0, -0.55, Math.PI);
      addWindowWithTrim(rear, mats, winMat, 0.14, 0.33, 0, 0.24, 0.16);
      addHedgeAndFlowerbed(g, mats, -0.55, 0.05, 0.66, 0.29, 0.12, !isAbandoned);
      if (!isAbandoned) addBrazilianTree(g, mats, 0.64, 0.05, -0.61, hipped ? 0.93 : 0.74);
      break;
    }

    case 'casa_media': {
      const h = 0.8 + lvlBonus * 0.52;
      const top = 0.08 + h;
      addPart(g, _bevelBox1, lawnMat, 0, 0.028, 0, 1.78, 0.056, 1.78);
      addPerimeterWallAndGate(g, mats, mats.concreteMat, 1.74, 1.74, 0.17);
      addPart(g, _bevelBox1, mats.concreteMat, 0.46, 0.055, 0.20, 0.45, 0.05, 1.27);
      addPart(g, _bevelBox1, mats.concreteMat, 0, 0.054, 0.65, 0.31, 0.031, 0.43);

      addPart(g, _bevelBox1, mats.brickMat, -0.14, 0.19, -0.04, 1.08, 0.22, 1.07);
      addPart(g, _bevelBox1, wallMat, -0.14, 0.08 + h / 2, -0.04, 1.08, h, 1.06);
      addPart(g, _bevelBox1, mats.concreteMat, -0.14, top - 0.012, -0.04, 1.15, 0.057, 1.15);
      addPart(g, seed % 3 === 1 ? _gable1 : _hipRoof1, roofMat, -0.14, top + 0.015, -0.04, 1.16, 0.42, 1.14);
      addPart(g, _arch1, mats.stuccoWarmMats[0], 0, 0.27, 0.502, 0.252, 0.38, 0.042);
      addPart(g, _arch1, mats.woodMat, 0, 0.266, 0.53, 0.194, 0.335, 0.026);
      addWindowWithTrim(g, mats, winMat, -0.38, 0.295, 0.50, 0.22, 0.21, undefined, true);

      if (floodDamage >= 8) {
        addPart(g, _bevelBox1, mats.weatheredConcreteMat, -0.14, 0.188, -0.04, 1.095, 0.141, 1.078);
      }
      // Stepped garage wing and timber sun screen.
      addPart(g, _bevelBox1, mats.brickMat, 0.48, 0.30, 0.04, 0.40, 0.44, 0.86);
      addPart(g, _bevelBox1, mats.darkConcreteMat, 0.48, 0.258, 0.479, 0.326, 0.33, 0.035);
      for (const y of [0.16, 0.23, 0.30, 0.37]) {
        addPart(g, _box1, mats.woodMat, 0.48, y, 0.50, 0.304, 0.046, 0.024, 0, false);
      }
      addPart(g, _bevelBox1, mats.concreteMat, 0.48, 0.53, 0.04, 0.45, 0.075, 0.92);
      for (const x of [0.34, 0.48, 0.62]) {
        addPart(g, _bevelBox1, mats.woodMat, x, 0.59, 0.04, 0.042, 0.05, 0.91);
      }

      const balconyY = 0.15 + h * 0.50;
      addPart(g, _bevelBox1, mats.concreteMat, -0.18, balconyY, 0.55, 0.76, 0.065, 0.26);
      addPart(g, _bevelBox1, mats.glassMat, -0.18, balconyY + 0.098, 0.669, 0.71, 0.14, 0.021, 0, false);
      addPart(g, _bevelBox1, mats.woodMat, -0.18, balconyY + 0.172, 0.669, 0.73, 0.028, 0.036);
      addWindowWithTrim(g, mats, winMat, -0.18, balconyY + 0.18, 0.492, 0.53, h * 0.36, undefined, true);
      const side = addFacadeSide(g, -0.681, -0.04, -Math.PI / 2);
      const rear = addFacadeSide(g, -0.14, -0.571, Math.PI);
      for (const y of [0.31, 0.08 + h * 0.73]) {
        addWindowWithTrim(side, mats, winMat, 0.11, y, 0, 0.39, 0.19, undefined, true);
        addWindowWithTrim(rear, mats, winMat, 0.09, y, 0, 0.41, 0.19);
      }
      if (!isAbandoned) {
        addHedgeAndFlowerbed(g, mats, -0.56, balconyY + 0.043, 0.59, 0.18, 0.11);
        addBrazilianTree(g, mats, -0.67, 0.05, -0.61, 0.95);
      }
      break;
    }

    case 'condominio': {
      const floors = level + 2;
      const h = floors * 0.36;
      addPart(g, _bevelBox1, lawnMat, 0, 0.038, 0, 1.84, 0.076, 1.84);
      addPerimeterWallAndGate(g, mats, mats.concreteMat, 1.8, 1.8, 0.18);
      addPart(g, _bevelBox1, mats.concreteMat, 0, 0.049, 0.45, 0.4, 0.035, 0.89);

      for (const side of [-1, 1]) {
        const x = side * 0.44;
        addPart(g, _bevelBox1, wallMat, x, 0.08 + h / 2, -0.12, 0.61, h, 1.14);
        addPart(g, _bevelBox1, mats.brickMat, x + side * 0.255, 0.085 + h / 2, 0.24, 0.11, h, 0.45);
        addPart(g, _bevelBox1, mats.concreteMat, x, h + 0.082, -0.12, 0.69, 0.048, 1.2);
        addPart(g, _hipRoof1, roofMat, x, h + 0.10, -0.12, 1.22, 0.36, 0.69, Math.PI / 2);
        const wing = addFacadeSide(g, x + side * 0.306, -0.12, side * Math.PI / 2);
        const rear = addFacadeSide(g, x, -0.691, Math.PI);

        for (let floor = 0; floor < floors; floor++) {
          const y = 0.10 + floor * 0.36;
          addPart(g, _bevelBox1, mats.concreteMat, x, y, 0.512, 0.52, 0.043, 0.22);
          addWindowWithTrim(g, mats, winMat, x - side * 0.025, y + 0.17, 0.458, 0.32, 0.27);
          addPart(g, _bevelBox1, mats.glassMat, x, y + 0.088, 0.614, 0.49, 0.12, 0.02, 0, false);
          addPart(g, _bevelBox1, mats.woodMat, x, y + 0.15, 0.614, 0.52, 0.021, 0.029);
          addWindowWithTrim(wing, mats, winMat, side * 0.18, y + 0.17, 0, 0.31, 0.22);
          addWindowWithTrim(rear, mats, winMat, side * 0.03, y + 0.17, 0, 0.35, 0.22);
          addPart(rear, _bevelBox1, mats.concreteMat, 0, y + 0.032, 0.029, 0.53, 0.031, 0.071);
        }
        if (!isAbandoned) addHedgeAndFlowerbed(g, mats, x, 0.078, 0.76, 0.31, 0.14);
      }
      addPart(g, _bevelBox1, wallMat, 0, 0.08 + h * 0.41, -0.22, 0.33, h * 0.82, 0.84);
      addPart(g, _arch1, winMat, 0, 0.30, 0.211, 0.27, 0.43, 0.035);
      for (const x of [-0.235, 0.235]) {
        addPart(g, _cyl1, mats.woodMat, x, 0.24, 0.66, 0.022, 0.35, 0.022);
      }
      addPart(g, _bevelBox1, mats.slateRoofMat, 0, 0.44, 0.63, 0.50, 0.07, 0.26);
      break;
    }

    case 'predio_residencial': {
      const floors = level + 3;
      const h = floors * 0.43;
      addPart(g, _bevelBox1, mats.darkConcreteMat, 0, 0.12, 0, 1.72, 0.24, 1.72);
      addPart(g, _bevelBox1, mats.concreteMat, 0, 0.23, 0, 1.55, 0.07, 1.53);
      addPart(g, _bevelBox1, mats.glassMat, 0, 0.19, 0.856, 0.44, 0.24, 0.04);
      addPart(g, _bevelBox1, wallMat, 0, 0.24 + h / 2, -0.03, 1.23, h, 1.17);
      for (const x of [-0.5, 0.5]) {
        addPart(g, _bevelBox1, mats.brickMat, x, h / 2 + 0.24, 0.46, 0.16, h, 0.24);
      }

      const balconySide = seed % 2 === 0 ? -1 : 1;
      const left = addFacadeSide(g, -0.617, -0.03, -Math.PI / 2);
      const right = addFacadeSide(g, 0.617, -0.03, Math.PI / 2);
      const rear = addFacadeSide(g, 0, -0.617, Math.PI);
      for (let floor = 0; floor < floors; floor++) {
        const y = 0.27 + floor * 0.43;
        addPart(g, _bevelBox1, mats.concreteMat, 0, y, -0.025, 1.28, 0.053, 1.22);
        addWindowWithTrim(g, mats, winMat, balconySide * 0.19, y + 0.19, 0.565, 0.42, 0.28);
        addWindowWithTrim(g, mats, winMat, -balconySide * 0.30, y + 0.19, 0.565, 0.18, 0.25);
        addWindowWithTrim(left, mats, winMat, 0.14, y + 0.19, 0, 0.44, 0.26);
        addWindowWithTrim(right, mats, winMat, -0.14, y + 0.19, 0, 0.44, 0.26);
        for (const x of [-0.31, 0.31]) {
          addWindowWithTrim(rear, mats, winMat, x, y + 0.19, 0, 0.31, 0.26);
        }
        addPart(g, _bevelBox1, mats.concreteMat, balconySide * 0.19, y, 0.64, 0.61, 0.061, 0.25);
        addPart(g, _bevelBox1, mats.glassMat, balconySide * 0.19, y + 0.10, 0.751, 0.57, 0.14, 0.022, 0, false);
        addPart(g, _bevelBox1, mats.woodMat, balconySide * 0.19, y + 0.174, 0.751, 0.61, 0.023, 0.032);
      }
      addPart(g, _bevelBox1, mats.concreteMat, 0, h + 0.25, -0.03, 1.34, 0.085, 1.27);
      addPart(g, _bevelBox1, mats.slateRoofMat, -0.12, h + 0.39, -0.15, 0.82, 0.23, 0.76);
      addPart(g, _cyl1, mats.blueAccentMat, 0.37, h + 0.39, -0.36, 0.15, 0.19, 0.15);
      break;
    }

    case 'padaria': {
      const h = 0.66 + lvlBonus * 0.35;
      addPart(g, _bevelBox1, mats.concreteMat, 0, 0.04, 0, 1.72, 0.08, 1.72);
      addPart(g, _bevelBox1, mats.brickMat, 0, 0.08 + h / 2, -0.08, 1.33, h, 1.07);
      addPart(g, _bevelBox1, wallMat, 0, 0.08 + h * 0.78, -0.08, 1.37, h * 0.34, 1.10);
      addWindowWithTrim(g, mats, operational ? mats.nightGlowMat : mats.darkConcreteMat,
        -0.23, 0.275, 0.472, 0.53, 0.29, undefined, true);
      addPart(g, _arch1, mats.concreteMat, 0.32, 0.268, 0.47, 0.27, 0.37, 0.04);
      addPart(g, _arch1, mats.woodMat, 0.32, 0.264, 0.496, 0.20, 0.33, 0.028);
      for (const side of [-1, 1]) {
        const wing = addFacadeSide(g, side * 0.67, -0.08, side * Math.PI / 2);
        addWindowWithTrim(wing, mats, winMat, side * 0.12, 0.33, 0, 0.30, 0.28, undefined, true);
      }
      const rear = addFacadeSide(g, 0, -0.617, Math.PI);
      addWindowWithTrim(rear, mats, winMat, 0.23, 0.37, 0, 0.39, 0.19);
      for (let stripe = 0; stripe < 9; stripe++) {
        const shade = stripe % 2 === 0 ? mats.redAccentMat : mats.stuccoWarmMats[0];
        const awning = addPart(g, _bevelBox1, shade, (stripe - 4) * 0.138, 0.49, 0.595, 0.141, 0.045, 0.28);
        awning.rotation.x = 0.25;
        addPart(g, _bevelBox1, shade, (stripe - 4) * 0.138, 0.436, 0.724, 0.138, 0.06, 0.043);
      }
      addPart(g, _bevelBox1, mats.stuccoWarmMats[0], 0, h - 0.025, 0.49, 0.61, 0.12, 0.05);
      addPart(g, _bevelBox1, mats.woodMat, 0, h - 0.025, 0.517, 0.54, 0.08, 0.02);
      addPart(g, _bevelBox1, mats.terracottaRoofMat, 0, h + 0.065, -0.08, 1.43, 0.054, 1.17);
      addPart(g, _hipRoof1, mats.terracottaRoofMat, 0, h + 0.09, -0.08, 1.43, 0.39, 1.17);
      addPart(g, _bevelBox1, mats.brickMat, -0.4, h + 0.30, -0.32, 0.14, 0.35, 0.14);
      addPart(g, _bevelBox1, mats.slateRoofMat, -0.4, h + 0.48, -0.32, 0.18, 0.045, 0.18);

      addPart(g, _cyl1, mats.woodMat, -0.49, 0.23, 0.73, 0.12, 0.025, 0.12);
      addPart(g, _cyl1, mats.metalSteelMat, -0.49, 0.27, 0.73, 0.014, 0.37, 0.014);
      addPart(g, _dome1, mats.amberAccentMat, -0.49, 0.45, 0.73, 0.19, 0.083, 0.17);
      addHedgeAndFlowerbed(g, mats, 0.63, 0.066, 0.69, 0.17, 0.13, !isAbandoned);
      break;
    }

    case 'mercado': {
      const h = 0.76 + lvlBonus * 0.4;
      addPart(g, _bevelBox1, mats.concreteMat, 0, 0.039, 0, 1.82, 0.078, 1.82);
      addPart(g, _bevelBox1, wallMat, 0, 0.08 + h / 2, -0.08, 1.54, h, 1.28);
      addPart(g, _bevelBox1, mats.brickMat, 0, 0.15, -0.08, 1.56, 0.13, 1.29);
      for (const x of [-0.47, 0.47]) {
        addWindowWithTrim(g, mats, winMat, x, 0.32, 0.568, 0.37, 0.32);
      }
      addPart(g, _bevelBox1, mats.darkConcreteMat, 0, 0.29, 0.57, 0.42, 0.42, 0.04);
      addPart(g, _bevelBox1, operational ? mats.glassMat : mats.facadeUnlitMat, 0, 0.29, 0.598, 0.35, 0.38, 0.032);
      addPart(g, _box1, mats.woodMat, 0, 0.28, 0.62, 0.018, 0.36, 0.018);
      addPart(g, _bevelBox1, mats.emeraldAccentMat, 0, 0.535, 0.65, 1.46, 0.12, 0.29);
      addPart(g, _bevelBox1, mats.stuccoWarmMats[0], 0, 0.68, 0.572, 0.92, 0.15, 0.07);
      addPart(g, _bevelBox1, mats.emeraldAccentMat, 0, 0.681, 0.609, 0.84, 0.09, 0.024);
      addPart(g, _bevelBox1, mats.slateRoofMat, 0, h + 0.105, -0.08, 1.64, 0.08, 1.38);
      addPart(g, _hipRoof1, mats.slateRoofMat, 0, h + 0.13, -0.08, 1.59, 0.30, 1.31);
      for (const side of [-1, 1]) {
        const wing = addFacadeSide(g, side * 0.775, -0.08, side * Math.PI / 2);
        for (const x of [-0.29, 0.29]) {
          addWindowWithTrim(wing, mats, winMat, x, 0.51, 0, 0.31, 0.22);
        }
        addHedgeAndFlowerbed(g, mats, side * 0.64, 0.071, 0.74, 0.23, 0.16);
      }
      const rear = addFacadeSide(g, 0, -0.727, Math.PI);
      addPart(rear, _bevelBox1, mats.concreteMat, 0, 0.41, 0.035, 0.53, 0.061, 0.15);
      addPart(rear, _bevelBox1, mats.metalCorrugatedMat, 0, 0.24, 0.013, 0.37, 0.33, 0.04);
      break;
    }

    case 'restaurante': {
      const h = 0.68 + lvlBonus * 0.38;
      addPart(g, _box1, mats.woodMat, 0, 0.04, 0, 1.76, 0.08, 1.76);
      addPart(g, _box1, mats.brickMat, 0, 0.08 + h / 2, -0.22, 1.4, h, 0.96);
      addPart(g, _gable1, mats.terracottaRoofMat, 0, 0.08 + h, -0.22, 1.48, 0.32, 1.06);
      addPart(g, _box1, operational ? mats.nightGlowMat : mats.glassMat, 0, 0.36, 0.27, 1.12, 0.38, 0.05);
      // Centered entrance door & flanking terrace tables (keeps central corridor x=0 clear)
      addPart(g, _box1, mats.woodMat, 0, 0.23, 0.28, 0.22, 0.32, 0.04);
      for (const ux of [-0.52, 0.52]) {
        addPart(g, _cyl1, mats.woodMat, ux, 0.14, 0.58, 0.14, 0.025, 0.14);
        addPart(g, _cyl1, mats.metalSteelMat, ux, 0.28, 0.58, 0.025, 0.42, 0.025);
        addPart(g, _coneRound, ux < 0 ? mats.amberAccentMat : mats.redAccentMat, ux, 0.5, 0.58, 0.24, 0.13, 0.24);
      }
      break;
    }

    case 'loja': {
      const h = 1.08 + lvlBonus * 0.62;
      addPart(g, _box1, mats.darkConcreteMat, 0, 0.04, 0, 1.72, 0.08, 1.72);
      addPart(g, _box1, winMat, 0, 0.08 + h / 2, 0, 1.42, h, 1.3);
      addPart(g, _box1, mats.glassMat, 0, 0.28, 0.67, 1.28, 0.4, 0.08);
      addPart(g, _box1, seed % 2 === 0 ? mats.amberAccentMat : mats.blueAccentMat, 0, 0.56, 0.69, 1.18, 0.13, 0.06);
      addPart(g, _box1, mats.slateRoofMat, 0, 0.08 + h + 0.08, 0, 1.5, 0.14, 1.38);
      addPart(g, _box1, mats.metalSteelMat, 0.45, 0.08 + h + 0.2, -0.25, 0.26, 0.14, 0.26);
      break;
    }

    case 'shopping': {
      const h = 1.42 + lvlBonus * 0.84;
      addPart(g, _box1, mats.darkConcreteMat, 0, 0.06, 0, 1.9, 0.12, 1.9);
      addPart(g, _box1, mats.concreteMat, 0, 0.12 + h * 0.44, 0, 1.7, h * 0.86, 1.54);
      addPart(g, _box1, mats.glassMat, 0, 0.12 + h * 0.54, 0, 0.88, h * 0.94, 1.62);
      addPart(g, _box1, mats.amberAccentMat, 0, 0.46, 0.82, 1.2, 0.14, 0.26);
      addPart(g, _box1, operational ? mats.coolNightGlowMat : mats.glassMat, 0, 0.92, 0.8, 0.95, 0.18, 0.05);
      addPart(g, _box1, mats.metalSteelMat, -0.5, 0.12 + h * 0.94, -0.35, 0.38, 0.18, 0.46);
      addPart(g, _box1, mats.metalSteelMat, 0.5, 0.12 + h * 0.94, -0.35, 0.38, 0.18, 0.46);
      break;
    }

    case 'fabrica_pequena': {
      const h = 0.74 + lvlBonus * 0.36;
      addPart(g, _box1, mats.darkConcreteMat, 0, 0.04, 0, 1.78, 0.08, 1.78);
      addPart(g, _box1, mats.brickMat, 0, 0.08 + h / 2, -0.05, 1.44, h, 1.24);
      // Sawtooth industrial roof ridges
      addPart(g, _gable1, mats.metalCorrugatedMat, -0.34, 0.08 + h, -0.05, 0.62, 0.26, 1.24);
      addPart(g, _gable1, mats.metalCorrugatedMat, 0.34, 0.08 + h, -0.05, 0.62, 0.26, 1.24);
      addPart(g, _cyl1, mats.darkConcreteMat, 0.52, 0.08 + h + 0.5, -0.44, 0.13, 0.98, 0.13);
      addPart(g, _bevelBox1, mats.metalSteelMat, -0.32, 0.28, 0.58, 0.44, 0.38, 0.06);
      addWindowWithTrim(g, mats, winMat, 0.35, 0.49, 0.573, 0.37, 0.24);
      for (const side of [-1, 1]) {
        const wing = addFacadeSide(g, side * 0.723, -0.05, side * Math.PI / 2);
        for (const x of [-0.36, 0.36]) {
          addWindowWithTrim(wing, mats, winMat, x, h * 0.73, 0, 0.24, 0.17, undefined, true);
        }
      }
      const rear = addFacadeSide(g, 0, -0.672, Math.PI);
      for (const x of [-0.44, 0.44]) {
        addWindowWithTrim(rear, mats, winMat, x, h * 0.73, 0, 0.27, 0.19, undefined, true);
      }
      break;
    }

    case 'galpao': {
      const h = 0.86 + lvlBonus * 0.4;
      addPart(g, _box1, mats.darkConcreteMat, 0, 0.04, 0, 1.84, 0.08, 1.84);
      addPart(g, _box1, mats.metalCorrugatedMat, 0, 0.08 + h / 2, -0.1, 1.56, h, 1.26);
      addPart(g, _gable1, mats.slateRoofMat, 0, 0.08 + h, -0.1, 1.62, 0.28, 1.32);
      addPart(g, _box1, mats.amberAccentMat, -0.38, 0.28, 0.54, 0.38, 0.44, 0.06);
      addPart(g, _box1, mats.amberAccentMat, 0.38, 0.28, 0.54, 0.38, 0.44, 0.06);
      // Parked freight container
      addPart(g, _box1, mats.blueAccentMat, -0.42, 0.22, 0.74, 0.48, 0.24, 0.22);
      break;
    }

    case 'centro_logistico': {
      const h = 0.92 + lvlBonus * 0.45;
      addPart(g, _box1, mats.darkConcreteMat, 0, 0.04, 0, 1.88, 0.08, 1.88);
      addPart(g, _box1, mats.metalCorrugatedMat, -0.12, 0.08 + h / 2, -0.18, 1.52, h, 1.12);
      addPart(g, _box1, mats.blueAccentMat, 0.54, 0.46, 0.36, 0.52, 0.74, 0.56);
      addPart(g, _box1, winMat, 0.54, 0.52, 0.65, 0.42, 0.52, 0.04);
      addPart(g, _box1, mats.slateRoofMat, -0.12, 0.08 + h + 0.06, -0.18, 1.58, 0.12, 1.18);
      for (const bx of [-0.62, -0.22, 0.18]) {
        addPart(g, _box1, mats.concreteMat, bx, 0.24, 0.46, 0.22, 0.28, 0.36); // Docked trailers
        addPart(g, _box1, mats.redAccentMat, bx, 0.22, 0.7, 0.2, 0.22, 0.14); // Truck cab
      }
      break;
    }

    case 'industria': {
      const h = 1.08 + lvlBonus * 0.55;
      addPart(g, _box1, mats.darkConcreteMat, 0, 0.05, 0, 1.9, 0.1, 1.9);
      addPart(g, _box1, mats.metalCorrugatedMat, -0.24, 0.1 + h / 2, 0, 1.08, h, 1.36);
      addPart(g, _cyl1, mats.metalSteelMat, 0.54, 0.68, -0.36, 0.26, 1.2, 0.26);
      addPart(g, _cyl1, mats.metalSteelMat, 0.54, 0.68, 0.36, 0.26, 1.2, 0.26);
      addPart(g, _cyl1, mats.brickMat, -0.5, 0.1 + h + 0.58, -0.44, 0.13, 1.2, 0.13);
      addPart(g, _cyl1, mats.brickMat, -0.1, 0.1 + h + 0.58, -0.44, 0.13, 1.2, 0.13);
      addPart(g, _box1, mats.amberAccentMat, 0.15, 0.96, 0, 0.72, 0.12, 0.16);
      break;
    }

    case 'posto_saude': {
      addPart(g, _box1, mats.concreteMat, 0, 0.04, 0, 1.7, 0.08, 1.7);
      addPart(g, _box1, mats.stuccoWarmMats[0], 0, 0.38, 0, 1.4, 0.58, 1.12);
      addPart(g, _box1, mats.redAccentMat, 0, 0.72, 0, 1.46, 0.1, 1.18);
      addPart(g, _box1, mats.glassMat, 0, 0.32, 0.57, 0.65, 0.34, 0.06);
      addPart(g, _box1, mats.redAccentMat, 0, 0.54, 0.58, 0.1, 0.28, 0.04);
      addPart(g, _box1, mats.redAccentMat, 0, 0.54, 0.58, 0.28, 0.1, 0.04);
      break;
    }

    case 'escola': {
      const h = 0.72 + lvlBonus * 0.35;
      addPart(g, _bevelBox1, mats.concreteMat, 0, 0.039, 0, 1.82, 0.078, 1.82);
      for (const x of [-0.52, 0.52]) {
        addPart(g, _bevelBox1, wallMat, x, 0.08 + h / 2, -0.05, 0.53, h, 1.34);
        addPart(g, _bevelBox1, mats.brickMat, x, 0.16, -0.05, 0.54, 0.15, 1.35);
        addPart(g, _bevelBox1, mats.concreteMat, x, h + 0.079, -0.05, 0.61, 0.04, 1.42);
        addPart(g, _hipRoof1, mats.terracottaRoofMat, x, h + 0.095, -0.05, 0.62, 0.38, 1.42);
        addWindowWithTrim(g, mats, winMat, x, 0.43, 0.631, 0.29, 0.36, undefined, true);
        const side = Math.sign(x);
        const wing = addFacadeSide(g, side * 0.789, -0.05, side * Math.PI / 2);
        for (const section of [-0.36, 0, 0.36]) {
          addWindowWithTrim(wing, mats, winMat, section, 0.47, 0, 0.21, 0.30, undefined, true);
        }
        const rear = addFacadeSide(g, x, -0.721, Math.PI);
        addWindowWithTrim(rear, mats, winMat, 0, 0.47, 0, 0.27, 0.29);
        addHedgeAndFlowerbed(g, mats, x, 0.075, 0.76, 0.31, 0.14);
      }
      addPart(g, _bevelBox1, wallMat, 0, 0.08 + h * 0.39, -0.43, 0.72, h * 0.78, 0.54);
      addPart(g, _arch1, mats.blueAccentMat, 0, 0.36, -0.139, 0.37, 0.5, 0.055);
      addPart(g, _arch1, operational ? mats.glassMat : mats.facadeUnlitMat, 0, 0.35, -0.108, 0.29, 0.40, 0.03);
      addPart(g, _bevelBox1, mats.terracottaRoofMat, 0, h * 0.78 + 0.11, -0.4, 0.81, 0.08, 0.63);
      addPart(g, _bevelBox1, mats.blueAccentMat, 0, 0.087, 0.41, 0.46, 0.018, 0.67);
      for (const x of [-0.19, 0.19]) {
        addPart(g, _box1, mats.stuccoWarmMats[0], x, 0.097, 0.41, 0.012, 0.004, 0.57, 0, false);
      }
      for (const z of [0.126, 0.41, 0.696]) {
        addPart(g, _box1, mats.stuccoWarmMats[0], 0, 0.097, z, 0.39, 0.004, 0.012, 0, false);
      }
      break;
    }

    case 'delegacia': {
      const h = 0.76 + lvlBonus * 0.35;
      addPart(g, _box1, mats.darkConcreteMat, 0, 0.04, 0, 1.74, 0.08, 1.74);
      addPart(g, _box1, mats.concreteMat, 0, 0.08 + h / 2, 0, 1.42, h, 1.2);
      addPart(g, _box1, mats.blueAccentMat, 0, 0.08 + h - 0.1, 0, 1.46, 0.18, 1.24);
      addPart(g, _box1, mats.glassMat, 0, 0.34, 0.62, 0.68, 0.38, 0.08);
      addPart(g, _cyl1, mats.metalSteelMat, 0.46, 0.08 + h + 0.36, -0.36, 0.035, 0.72, 0.035);
      addPart(g, _box1, mats.blueAccentMat, -0.48, 0.18, 0.74, 0.36, 0.14, 0.18); // Viatura estacionada
      break;
    }

    case 'bombeiros': {
      const h = 0.74 + lvlBonus * 0.3;
      addPart(g, _box1, mats.darkConcreteMat, 0, 0.04, 0, 1.78, 0.08, 1.78);
      addPart(g, _box1, mats.brickMat, -0.14, 0.08 + h / 2, 0, 1.18, h, 1.28);
      addPart(g, _box1, mats.redAccentMat, -0.36, 0.3, 0.66, 0.36, 0.44, 0.06);
      addPart(g, _box1, mats.redAccentMat, 0.12, 0.3, 0.66, 0.36, 0.44, 0.06);
      addPart(g, _box1, mats.concreteMat, 0.56, 0.76, -0.24, 0.4, 1.42, 0.4);
      addPart(g, _box1, mats.redAccentMat, 0.56, 1.52, -0.24, 0.46, 0.12, 0.46);
      break;
    }

    case 'hospital': {
      const h = 1.7 + lvlBonus * 0.9;
      addPart(g, _box1, mats.darkConcreteMat, 0, 0.06, 0, 1.86, 0.12, 1.86);
      addPart(g, _box1, mats.concreteMat, 0, 0.36, 0, 1.6, 0.52, 1.5);
      addPart(g, _box1, mats.redAccentMat, 0, 0.32, 0.78, 0.56, 0.16, 0.18); // Emergency entrance canopy
      addPart(g, _box1, winMat, 0, 0.5 + h / 2, 0, 0.66, h, 1.26);
      addPart(g, _box1, winMat, 0, 0.5 + h / 2, 0, 1.26, h, 0.66);
      addPart(g, _cyl1, mats.darkConcreteMat, 0, 0.5 + h + 0.05, 0, 0.48, 0.08, 0.48); // Helipad
      addPart(g, _box1, mats.redAccentMat, 0, 0.5 + h + 0.11, 0, 0.35, 0.03, 0.08);
      addPart(g, _box1, mats.redAccentMat, 0, 0.5 + h + 0.11, 0, 0.08, 0.03, 0.35);
      break;
    }

    case 'centro_profissionalizante': {
      const h = 1.0 + lvlBonus * 0.5;
      addPart(g, _box1, mats.concreteMat, 0, 0.05, 0, 1.82, 0.1, 1.82);
      addPart(g, _box1, winMat, -0.24, 0.1 + h / 2, -0.16, 1.16, h, 1.02);
      addPart(g, _box1, mats.blueAccentMat, 0.48, 0.42, 0.32, 0.64, 0.66, 0.78);
      addPart(g, _box1, mats.glassMat, -0.24, 0.1 + h + 0.1, -0.16, 0.96, 0.18, 0.78);
      break;
    }

    case 'praca': {
      // Pilot Neighborhood Plaza: stone crosspaths, tiered fountain, slatted benches & 4 organic multi-cluster trees
      addPart(g, _bevelBox1, mats.concreteMat, 0, 0.04, 0, 1.86, 0.08, 1.86);
      addPart(g, _bevelBox1, lawnMat, 0, 0.082, 0, 1.48, 0.028, 1.48);
      // Stone crosspaths connecting all 4 street edges to central fountain circle
      addPart(g, _box1, mats.concreteMat, 0, 0.095, 0, 0.34, 0.018, 1.82);
      addPart(g, _box1, mats.concreteMat, 0, 0.095, 0, 1.82, 0.018, 0.34);
      addPart(g, _cyl1, mats.concreteMat, 0, 0.096, 0, 0.42, 0.02, 0.42);
      // Tiered central stone fountain
      addPart(g, _cyl1, mats.concreteMat, 0, 0.16, 0, 0.38, 0.14, 0.38);
      addPart(g, _cyl1, mats.waterPoolMat, 0, 0.24, 0, 0.34, 0.031, 0.34);
      addPart(g, _rim1, mats.stuccoWarmMats[0], 0, 0.254, 0, 0.35, 0.2, 0.35);
      addPart(g, _rim1, mats.brickMat, 0, 0.108, 0, 0.415, 0.075, 0.415);
      addPart(g, _cyl1, mats.concreteMat, 0, 0.36, 0, 0.085, 0.24, 0.085);
      addPart(g, _cyl1, mats.concreteMat, 0, 0.414, 0, 0.15, 0.03, 0.15);
      addPart(g, _dome1, mats.waterPoolMat, 0, 0.43, 0, 0.13, 0.025, 0.13);
      addPart(g, _rim1, mats.concreteMat, 0, 0.439, 0, 0.137, 0.11, 0.137);
      addPart(g, _cyl1, mats.waterPoolMat, 0, 0.474, 0, 0.017, 0.081, 0.017);
      // Park benches facing central fountain (aligned with worldRegistry InteractionSpots)
      addParkBench(g, mats, 0, 0.09, 0.5, 0);
      addParkBench(g, mats, 0, 0.09, -0.5, Math.PI);
      addParkBench(g, mats, 0.5, 0.09, 0, Math.PI / 2);
      addParkBench(g, mats, -0.5, 0.09, 0, -Math.PI / 2);
      addHedgeAndFlowerbed(g, mats, -0.55, 0.08, 0.24, 0.22, 0.12, true);
      addHedgeAndFlowerbed(g, mats, 0.55, 0.08, -0.24, 0.22, 0.12, true);
      for (const [tx, tz] of [
        [-0.6, -0.6],
        [0.6, -0.6],
        [-0.6, 0.6],
        [0.6, 0.6],
      ]) {
        addBrazilianTree(g, mats, tx, 0.08, tz, 1.05);
      }
      break;
    }

    case 'parque': {
      addPart(g, _bevelBox1, lawnMat, 0, 0.05, 0, 1.9, 0.1, 1.9);
      addPart(g, _gardenPath, mats.concreteMat, 0.30, 0.104, 0.28, 0.64, 1, 0.57, 0, false);
      addPart(g, _cyl1, mats.waterPoolMat, 0.3, 0.11, 0.28, 0.5, 0.03, 0.44);
      addPart(g, _cyl1, mats.woodMat, -0.35, 0.24, -0.25, 0.28, 0.3, 0.28);
      addPart(g, _coneRound, mats.terracottaRoofMat, -0.35, 0.46, -0.25, 0.36, 0.22, 0.36);
      addParkBench(g, mats, -0.16, 0.1, 0.54, -0.22);
      addParkBench(g, mats, 0.52, 0.1, -0.18, Math.PI * 0.45);
      for (const [tx, tz, sc] of [
        [-0.65, 0.48, 1.05],
        [-0.18, 0.62, 0.9],
        [0.62, -0.55, 1.2],
        [0.18, -0.62, 0.95],
        [-0.68, -0.62, 1.1],
      ]) {
        addBrazilianTree(g, mats, tx, 0.09, tz, sc);
      }
      break;
    }

    case 'centro_esportivo': {
      addPart(g, _box1, mats.darkConcreteMat, 0, 0.04, 0, 1.84, 0.08, 1.84);
      addPart(g, _box1, mats.concreteMat, 0, 0.42, -0.28, 1.5, 0.64, 0.92);
      addPart(g, _box1, mats.blueAccentMat, 0, 0.78, -0.28, 1.56, 0.16, 0.98);
      addPart(g, _box1, mats.terracottaRoofMat, 0, 0.09, 0.48, 1.4, 0.03, 0.66);
      break;
    }

    case 'estadio': {
      addPart(g, _box1, mats.darkConcreteMat, 0, 0.06, 0, 1.92, 0.12, 1.92);
      addPart(g, _box1, mats.concreteMat, 0, 0.38, -0.68, 1.74, 0.58, 0.38);
      addPart(g, _box1, mats.concreteMat, 0, 0.38, 0.68, 1.74, 0.58, 0.38);
      addPart(g, _box1, mats.concreteMat, -0.68, 0.38, 0, 0.38, 0.58, 1.15);
      addPart(g, _box1, mats.concreteMat, 0.68, 0.38, 0, 0.38, 0.58, 1.15);
      addPart(g, _box1, mats.emeraldAccentMat, 0, 0.13, 0, 1.0, 0.04, 0.96);
      for (const [fx, fz] of [
        [-0.78, -0.78],
        [0.78, -0.78],
        [-0.78, 0.78],
        [0.78, 0.78],
      ]) {
        addPart(g, _cyl1, mats.metalSteelMat, fx, 0.64, fz, 0.04, 1.08, 0.04);
        addPart(g, _box1, mats.coolNightGlowMat, fx, 1.2, fz, 0.2, 0.12, 0.08);
      }
      break;
    }

    case 'centro_assistencia': {
      addPart(g, _box1, mats.darkConcreteMat, 0, 0.04, 0, 1.82, 0.08, 1.76);
      addPart(g, _box1, lawnMat, 0, 0.085, 0.56, 1.66, 0.03, 0.48);
      addPart(g, _bevelBox1, wallMat, 0, 0.42 + lvlBonus * 0.2, -0.1, 1.38, 0.68 + lvlBonus * 0.3, 0.98);
      addPart(g, _box1, mats.terracottaRoofMat, 0, 0.82 + lvlBonus * 0.35, -0.1, 1.48, 0.14, 1.08);
      addPart(g, _box1, mats.woodMat, 0, 0.48, 0.46, 0.62, 0.05, 0.24);
      addPart(g, _cyl1, mats.woodMat, -0.26, 0.26, 0.54, 0.035, 0.4, 0.035);
      addPart(g, _cyl1, mats.woodMat, 0.26, 0.26, 0.54, 0.035, 0.4, 0.035);
      addPart(g, _box1, mats.blueAccentMat, 0, 0.72 + lvlBonus * 0.2, 0.4, 0.86, 0.11, 0.04);
      addWindowWithTrim(g, mats, winMat, -0.44, 0.42, 0.4, 0.24, 0.24);
      addWindowWithTrim(g, mats, winMat, 0.44, 0.42, 0.4, 0.24, 0.24);
      addParkBench(g, mats, -0.52, 0.09, 0.62, 0);
      addHedgeAndFlowerbed(g, mats, 0.5, 0.09, 0.64, 0.44, 0.12);
      break;
    }

    case 'abrigo_municipal': {
      addPart(g, _box1, mats.darkConcreteMat, 0, 0.04, 0, 1.88, 0.08, 1.84);
      addPart(g, _box1, lawnMat, 0, 0.085, 0.36, 1.72, 0.03, 0.88);
      // Left and right dormitory wings + central community reception
      addPart(g, _bevelBox1, wallMat, -0.48, 0.4 + lvlBonus * 0.2, -0.14, 0.58, 0.64 + lvlBonus * 0.3, 1.12);
      addPart(g, _bevelBox1, wallMat, 0.48, 0.4 + lvlBonus * 0.2, -0.14, 0.58, 0.64 + lvlBonus * 0.3, 1.12);
      addPart(g, _bevelBox1, wallMat, 0, 0.36 + lvlBonus * 0.15, -0.34, 0.56, 0.56 + lvlBonus * 0.25, 0.64);
      addPart(g, _box1, mats.terracottaRoofMat, -0.48, 0.78 + lvlBonus * 0.35, -0.14, 0.66, 0.12, 1.2);
      addPart(g, _box1, mats.terracottaRoofMat, 0.48, 0.78 + lvlBonus * 0.35, -0.14, 0.66, 0.12, 1.2);
      addPart(g, _box1, mats.terracottaRoofMat, 0, 0.7 + lvlBonus * 0.25, -0.34, 0.64, 0.11, 0.72);
      addPart(g, _box1, mats.emeraldAccentMat, 0, 0.56, -0.01, 0.44, 0.1, 0.04);
      addWindowWithTrim(g, mats, winMat, -0.48, 0.42, 0.43, 0.26, 0.22);
      addWindowWithTrim(g, mats, winMat, 0.48, 0.42, 0.43, 0.26, 0.22);
      addPart(g, _box1, mats.glassMat, 0, 0.28, -0.01, 0.28, 0.36, 0.05);
      addParkBench(g, mats, -0.28, 0.09, 0.56, 0.2);
      addParkBench(g, mats, 0.28, 0.09, 0.56, -0.2);
      break;
    }

    case 'restaurante_popular': {
      addPart(g, _box1, mats.darkConcreteMat, 0, 0.04, 0, 1.84, 0.08, 1.76);
      addPart(g, _box1, mats.concreteMat, 0, 0.09, 0.56, 1.66, 0.03, 0.52);
      addPart(g, _bevelBox1, mats.brickMat, 0, 0.42 + lvlBonus * 0.2, -0.12, 1.46, 0.68 + lvlBonus * 0.3, 0.96);
      addPart(g, _box1, mats.slateRoofMat, 0, 0.8 + lvlBonus * 0.35, -0.12, 1.56, 0.1, 1.06);
      addPart(g, _box1, mats.metalSteelMat, -0.38, 0.94 + lvlBonus * 0.35, -0.3, 0.34, 0.18, 0.28);
      addPart(g, _box1, mats.amberAccentMat, 0, 0.52, 0.44, 1.24, 0.06, 0.26, 0.14);
      addPart(g, _box1, winMat, 0, 0.32, 0.37, 1.12, 0.34, 0.05);
      addPart(g, _box1, mats.emeraldAccentMat, 0, 0.68 + lvlBonus * 0.2, 0.37, 0.96, 0.1, 0.04);
      addPart(g, _cyl1, mats.woodMat, -0.46, 0.16, 0.58, 0.16, 0.03, 0.16);
      addPart(g, _cyl1, mats.woodMat, 0.46, 0.16, 0.58, 0.16, 0.03, 0.16);
      break;
    }

    case 'centro_qualificacao': {
      addPart(g, _box1, mats.darkConcreteMat, 0, 0.04, 0, 1.86, 0.08, 1.78);
      addPart(g, _bevelBox1, wallMat, 0, 0.46 + lvlBonus * 0.25, -0.08, 1.48, 0.76 + lvlBonus * 0.4, 1.04);
      // Sawtooth vocational workshop skylights
      for (const sx of [-0.4, 0, 0.4]) {
        addPart(g, _box1, mats.slateRoofMat, sx, 0.92 + lvlBonus * 0.4, -0.08, 0.34, 0.14, 1.08);
        addPart(g, _box1, mats.glassMat, sx + 0.15, 0.94 + lvlBonus * 0.4, -0.08, 0.05, 0.12, 0.96);
      }
      addPart(g, _box1, mats.blueAccentMat, 0, 0.76 + lvlBonus * 0.35, 0.46, 1.18, 0.1, 0.05);
      addPart(g, _box1, winMat, -0.38, 0.46, 0.45, 0.42, 0.36, 0.05);
      addPart(g, _box1, winMat, 0.38, 0.46, 0.45, 0.42, 0.36, 0.05);
      addPart(g, _box1, mats.glassMat, 0, 0.3, 0.46, 0.24, 0.42, 0.05);
      addBrazilianTree(g, mats, -0.68, 0.08, 0.62, 0.75);
      addBrazilianTree(g, mats, 0.68, 0.08, 0.62, 0.75);
      break;
    }

    case 'conjunto_habitacional': {
      const hBlock = 1.08 + lvlBonus * 0.65;
      addPart(g, _box1, mats.darkConcreteMat, 0, 0.04, 0, 1.9, 0.08, 1.88);
      addPart(g, _box1, lawnMat, 0, 0.085, 0, 1.78, 0.03, 1.76);
      // Two warm Brazilian contemporary residential blocks framing a shared green courtyard
      addPart(g, _bevelBox1, wallMat, -0.44, 0.08 + hBlock * 0.5, -0.1, 0.64, hBlock, 1.18);
      addPart(g, _bevelBox1, wallMat, 0.44, 0.08 + hBlock * 0.5, -0.1, 0.64, hBlock, 1.18);
      addPart(g, _box1, mats.terracottaRoofMat, -0.44, 0.12 + hBlock, -0.1, 0.7, 0.1, 1.24);
      addPart(g, _box1, mats.terracottaRoofMat, 0.44, 0.12 + hBlock, -0.1, 0.7, 0.1, 1.24);
      addPart(g, _box1, mats.concreteMat, 0, 0.26, -0.32, 0.34, 0.36, 0.44);
      const floors = level + 2;
      for (let f = 0; f < floors; f++) {
        const fy = 0.28 + f * ((hBlock - 0.26) / floors);
        addPart(g, _box1, winMat, -0.44, fy, 0.5, 0.42, 0.15, 0.04);
        addPart(g, _box1, winMat, 0.44, fy, 0.5, 0.42, 0.15, 0.04);
        addPart(g, _box1, mats.amberAccentMat, -0.44, fy - 0.08, 0.53, 0.46, 0.035, 0.06);
        addPart(g, _box1, mats.amberAccentMat, 0.44, fy - 0.08, 0.53, 0.46, 0.035, 0.06);
      }
      addParkBench(g, mats, 0, 0.09, 0.36, 0);
      addBrazilianTree(g, mats, 0, 0.09, 0.68, 0.72);
      break;
    }

    default: {
      addPart(g, _box1, mats.concreteMat, 0, 0.35, 0, 1.2, 0.7, 1.2);
      break;
    }
  }

  if (isPrecarious) {
    // Visual deterioration cues (boarded / weathered trim using shared materials so zero GPU leaks)
    addPart(g, _box1, mats.woodMat, -0.22, 0.28, 0.52, 0.32, 0.04, 0.04, 0.24);
    addPart(g, _box1, mats.woodMat, 0.22, 0.34, 0.52, 0.3, 0.04, 0.04, -0.2);
    if (isAbandoned) {
      addPart(g, _box1, mats.darkConcreteMat, 0, 0.14, 0.64, 0.74, 0.08, 0.05);
    }
  }

  return g;
}

/**
 * Small procedural camp / protest tents when a tile has an active land conflict.
 */
export function buildConflictMarkerMesh(mats: BuildingMaterialLibrary, conflict?: TileConflict): THREE.Group {
  const g = new THREE.Group();
  addContactShadow(g, mats.shadowPlaneMat, 1.4);
  if (conflict?.type === 'occupation') {
    const houses = conflict.severity >= 3;
    for (const [index, shelter] of OCCUPATION_SHELTERS.slice(0, conflict.severity).entries()) {
      const {x, z, w, d} = shelter;
      const tarp = index % 2 ? mats.blueAccentMat : mats.amberAccentMat;
      if (houses) {
        addPart(g, _bevelBox1, index % 2 ? mats.woodMat : mats.brickMat, x, 0.14, z, w, 0.28, d);
        addPart(g, _gable1, mats.metalCorrugatedMat, x, 0.28, z, w * 1.06, 0.19, d * 1.06);
        addPart(g, _box1, mats.darkConcreteMat, x + 0.085, 0.105, z + d / 2, 0.095, 0.19, 0.014);
      } else {
        addPart(g, _gable1, tarp, x, 0.015, z, w, 0.52, d);
        addPart(g, _bevelBox1, mats.woodMat, x, 0.025, z, w * 0.94, 0.045, d * 0.86);
      }
    }
    return g;
  }
  addPart(g, _cone4, mats.amberAccentMat, -0.35, 0.22, -0.2, 0.32, 0.42, 0.32, Math.PI / 4);
  addPart(g, _cone4, mats.blueAccentMat, 0.32, 0.2, 0.25, 0.28, 0.38, 0.28, 0.2);
  addPart(g, _cyl1, mats.woodMat, 0, 0.45, -0.45, 0.03, 0.9, 0.03);
  addPart(g, _box1, mats.redAccentMat, 0.18, 0.8, -0.45, 0.36, 0.2, 0.03);
  return g;
}
