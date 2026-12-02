import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import {
  CitizenAgent,
  CitizenAnimState,
  GRID_SIZE,
  RoadVehicleSim,
  TileData,
  TrafficSignalNode,
} from '../types/game';
import {
  getTilePadElevation,
  groundHeightAt,
  tileToWorld,
  worldToTile,
} from './terrainAndRoads';
import { getSignalAspectForDirection } from '../simulation/traffic/trafficSignals';
import { WORLD_SCALE, getCitizenHeightWorld, metersToTile } from '../simulation/worldScale';
import { getVehicleRenderKind } from '../simulation/navigation/spatialSafety';
import {
  CityAssetManager,
  LOCAL_ASSET_MANIFEST,
  LoadedGltfAsset,
  cloneGltfAsset,
} from './assetLoader';

export type VehicleKind =
  | 'hatch'
  | 'sedan'
  | 'suv'
  | 'pickup'
  | 'van'
  | 'moto'
  | 'bus'
  | 'truck'
  | 'ambulance'
  | 'fire'
  | 'police';

export interface VehicleEntity {
  id: string;
  kind: VehicleKind;
  x: number; // world X
  z: number; // world Z
  rotY: number;
  currentSpeed: number;
  braking: boolean;
  color: number;
}

const _dummy = new THREE.Object3D();
const _color = new THREE.Color();

const SKIN_TONES = [0xf2c9ac, 0xdca57d, 0xb87b52, 0x7c4d30, 0xe8b996, 0x9b6440];
const PANTS_TONES = [0x1e293b, 0x334155, 0x3f3f46, 0x1e3a5f, 0x4b5563, 0x57534e];
const HAIR_TONES = [0x1c1917, 0x443226, 0x785a3c, 0x52525b, 0x27272a, 0x92400e];
const HAT_TONES = [0x496b57, 0x283b49, 0xd2a97b, 0xb45309, 0x475569];
const BACKPACK_TONES = [0x334155, 0x496b57, 0x9a3412, 0x1e3a5f, 0x57534e];

interface VehicleDimensions {
  bodyW: number;
  bodyH: number;
  bodyL: number;
  cabW: number;
  cabH: number;
  cabL: number;
  cabZOffset: number;
  wheelR: number;
  wheelW: number;
  axleSpread: number;
}

const VS = WORLD_SCALE.vehicleSpecs;

const VEHICLE_SPECS: Record<VehicleKind, VehicleDimensions> = {
  hatch: {
    bodyW: VS.hatch.width,
    bodyH: VS.hatch.height * 0.43,
    bodyL: VS.hatch.length,
    cabW: VS.hatch.width * 0.85,
    cabH: VS.hatch.height * 0.35,
    cabL: VS.hatch.length * 0.56,
    cabZOffset: -0.04,
    wheelR: 0.054,
    wheelW: 0.038,
    axleSpread: VS.hatch.length * 0.3,
  },
  sedan: {
    bodyW: VS.sedan.width,
    bodyH: VS.sedan.height * 0.42,
    bodyL: VS.sedan.length,
    cabW: VS.sedan.width * 0.84,
    cabH: VS.sedan.height * 0.35,
    cabL: VS.sedan.length * 0.48,
    cabZOffset: -0.03,
    wheelR: 0.056,
    wheelW: 0.038,
    axleSpread: VS.sedan.length * 0.31,
  },
  suv: {
    bodyW: VS.suv.width,
    bodyH: VS.suv.height * 0.42,
    bodyL: VS.suv.length,
    cabW: VS.suv.width * 0.87,
    cabH: VS.suv.height * 0.35,
    cabL: VS.suv.length * 0.56,
    cabZOffset: -0.06,
    wheelR: 0.066,
    wheelW: 0.044,
    axleSpread: VS.suv.length * 0.3,
  },
  pickup: {
    bodyW: VS.pickup.width,
    bodyH: VS.pickup.height * 0.44,
    bodyL: VS.pickup.length,
    cabW: VS.pickup.width * 0.86,
    cabH: VS.pickup.height * 0.34,
    cabL: VS.pickup.length * 0.38,
    cabZOffset: VS.pickup.length * 0.14,
    wheelR: 0.068,
    wheelW: 0.044,
    axleSpread: VS.pickup.length * 0.31,
  },
  van: {
    bodyW: VS.van.width,
    bodyH: VS.van.height * 0.52,
    bodyL: VS.van.length,
    cabW: VS.van.width * 0.9,
    cabH: VS.van.height * 0.28,
    cabL: VS.van.length * 0.66,
    cabZOffset: -VS.van.length * 0.04,
    wheelR: 0.064,
    wheelW: 0.044,
    axleSpread: VS.van.length * 0.3,
  },
  moto: {
    bodyW: VS.moto.width,
    bodyH: VS.moto.height * 0.44,
    bodyL: VS.moto.length,
    cabW: VS.moto.width * 0.84,
    cabH: VS.moto.height * 0.3,
    cabL: VS.moto.length * 0.36,
    cabZOffset: 0.02,
    wheelR: 0.052,
    wheelW: 0.026,
    axleSpread: VS.moto.length * 0.34,
  },
  bus: {
    bodyW: VS.bus.width,
    bodyH: VS.bus.height * 0.65,
    bodyL: VS.bus.length,
    cabW: VS.bus.width * 0.94,
    cabH: VS.bus.height * 0.21,
    cabL: VS.bus.length * 0.92,
    cabZOffset: 0.0,
    wheelR: 0.072,
    wheelW: 0.048,
    axleSpread: VS.bus.length * 0.3,
  },
  truck: {
    bodyW: VS.truck.width,
    bodyH: VS.truck.height * 0.55,
    bodyL: VS.truck.length,
    cabW: VS.truck.width * 0.92,
    cabH: VS.truck.height * 0.3,
    cabL: VS.truck.length * 0.28,
    cabZOffset: VS.truck.length * 0.32,
    wheelR: 0.072,
    wheelW: 0.048,
    axleSpread: VS.truck.length * 0.29,
  },
  ambulance: {
    bodyW: VS.ambulance.width,
    bodyH: VS.ambulance.height * 0.56,
    bodyL: VS.ambulance.length,
    cabW: VS.ambulance.width * 0.88,
    cabH: VS.ambulance.height * 0.28,
    cabL: VS.ambulance.length * 0.32,
    cabZOffset: VS.ambulance.length * 0.28,
    wheelR: 0.064,
    wheelW: 0.044,
    axleSpread: VS.ambulance.length * 0.3,
  },
  fire: {
    bodyW: VS.fire.width,
    bodyH: VS.fire.height * 0.57,
    bodyL: VS.fire.length,
    cabW: VS.fire.width * 0.9,
    cabH: VS.fire.height * 0.29,
    cabL: VS.fire.length * 0.28,
    cabZOffset: VS.fire.length * 0.3,
    wheelR: 0.07,
    wheelW: 0.048,
    axleSpread: VS.fire.length * 0.3,
  },
  police: {
    bodyW: VS.police.width,
    bodyH: VS.police.height * 0.42,
    bodyL: VS.police.length,
    cabW: VS.police.width * 0.84,
    cabH: VS.police.height * 0.36,
    cabL: VS.police.length * 0.48,
    cabZOffset: -0.02,
    wheelR: 0.056,
    wheelW: 0.04,
    axleSpread: VS.police.length * 0.31,
  },
};

export interface TrafficAndCitizenSystem {
  vehicles: VehicleEntity[];
  syncRoads: (tiles: TileData[]) => void;
  update: (
    dt: number,
    simPaused: boolean,
    speedMultiplier: number,
    nightGlow: number,
    tiles: TileData[],
    citizens: CitizenAgent[],
    simVehicles: RoadVehicleSim[],
    signals: TrafficSignalNode[],
    pedestrianDensity: number,
    cameraTarget: THREE.Vector3,
    detailDistance: number,
    alpha?: number,
  ) => void;
  pickVehicleAt: (wx: number, wz: number) => VehicleEntity | null;
  getVehicleById: (id: string) => VehicleEntity | null;
  dispose: () => void;
}

interface HumanoidRig {
  group: THREE.Group;
  mixer: THREE.AnimationMixer;
  actions: Record<CitizenAnimState, THREE.AnimationAction>;
  activeState: CitizenAnimState;
  citizenId: string;
  leftLegPivot: THREE.Group;
  rightLegPivot: THREE.Group;
  leftShinPivot: THREE.Group;
  rightShinPivot: THREE.Group;
  leftArmPivot: THREE.Group;
  rightArmPivot: THREE.Group;
  leftForeArmPivot: THREE.Group;
  rightForeArmPivot: THREE.Group;
  headMesh: THREE.Mesh;
  hairMesh: THREE.Mesh;
  bunMesh: THREE.Mesh;
  hatBrimMesh: THREE.Mesh;
  hatCrownMesh: THREE.Mesh;
  backpackMesh: THREE.Mesh;
  torsoMesh: THREE.Mesh;
  leftLegMesh: THREE.Mesh;
  rightLegMesh: THREE.Mesh;
  leftShinMesh: THREE.Mesh;
  rightShinMesh: THREE.Mesh;
  leftArmMesh: THREE.Mesh;
  rightArmMesh: THREE.Mesh;
  leftForeArmMesh: THREE.Mesh;
  rightForeArmMesh: THREE.Mesh;
  hatMat: THREE.MeshStandardMaterial;
  backpackMat: THREE.MeshStandardMaterial;
}

type CharacterVariantKey = 'adult' | 'elder' | 'youth';

interface GlbCharacterRig {
  variant: CharacterVariantKey;
  citizenId: string;
  group: THREE.Group;
  mixer: THREE.AnimationMixer;
  actions: Partial<Record<CitizenAnimState, THREE.AnimationAction>>;
  activeState: CitizenAnimState;
  shirtMat?: THREE.MeshStandardMaterial;
  pantsMat?: THREE.MeshStandardMaterial;
  skinMat?: THREE.MeshStandardMaterial;
  hairMat?: THREE.MeshStandardMaterial;
  shoesMat?: THREE.MeshStandardMaterial;
}

interface GlbVehicleRig {
  kind: 'hatch' | 'sedan' | 'bus' | 'truck';
  group: THREE.Group;
  bodyMat?: THREE.MeshStandardMaterial;
}

/**
 * Builds a normalized [-0.5..0.5]^3 sculpted automotive lower-chassis BufferGeometry
 * with tapered front hood nose (+Z) and chamfered rocker panels for crisp non-box vehicles.
 */
function createSculptedVehicleBodyGeometry(): THREE.BufferGeometry {
  const geo = new THREE.BoxGeometry(1, 1, 1, 2, 1, 4);
  const pos = geo.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    let nx = x;
    let ny = y;
    // Taper front hood slightly downward/inward at +Z
    if (z > 0.24 && y > 0.1) {
      ny -= (z - 0.24) * 0.42;
      nx *= 0.94;
    }
    // Slight inward tumblehome along top edge
    if (y > 0.1) {
      nx *= 0.95;
    }
    // Subtle bumper tuck at extreme front/rear
    if (Math.abs(z) > 0.45 && y < -0.1) {
      ny += 0.12;
    }
    pos.setXYZ(i, nx, ny, z);
  }
  geo.computeVertexNormals();
  return geo;
}

/**
 * Builds a normalized [-0.5..0.5]^3 sloped-windshield cabin BufferGeometry.
 */
function createSlopedCabinGeometry(): THREE.BufferGeometry {
  const geo = new THREE.BoxGeometry(1, 1, 1, 1, 1, 2);
  const pos = geo.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    let nx = x;
    let nz = z;
    if (y > 0.1) {
      nx *= 0.86;
      if (z > 0.2) nz *= 0.72;
      if (z < -0.2) nz *= 0.78;
    }
    pos.setXYZ(i, nx, y, nz);
  }
  geo.computeVertexNormals();
  return geo;
}

function hashStr(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function lerpAngle(a: number, b: number, t: number): number {
  let diff = ((b - a + Math.PI) % (Math.PI * 2)) - Math.PI;
  if (diff < -Math.PI) diff += Math.PI * 2;
  return a + diff * t;
}

function isWalkingAnimation(state: CitizenAnimState) {
  return state === 'Walk' || state === 'WalkSlow' || state === 'WalkFast' || state === 'Run';
}

function playCitizenAnimation(
  action: THREE.AnimationAction,
  state: CitizenAnimState,
  seed: number,
  previous?: THREE.AnimationAction,
  previousState?: CitizenAnimState,
) {
  if (action === previous) return;
  action.reset().setEffectiveTimeScale(1).setEffectiveWeight(1);
  if (isWalkingAnimation(state)) {
    const phase = previous && previousState && isWalkingAnimation(previousState)
      ? previous.time / Math.max(0.001, previous.getClip().duration)
      : ((seed >>> 0) % 997) / 997;
    action.time = (phase % 1) * action.getClip().duration;
  }
  action.play();
}

function buildHumanoidAnimationClips(): Record<CitizenAnimState, THREE.AnimationClip> {
  const times3 = [0, 0.25, 0.5, 0.75, 1.0];
  const makeCycle = (
    name: string,
    legAmp: number,
    kneeSwing: number,
    armAmp: number,
    elbowBend: number,
    bobAmp: number,
    armBias = 0,
    legBias = 0,
    bodyBaseY = 0,
  ) => {
    const lLeg = new THREE.NumberKeyframeTrack('leftLeg.rotation[x]', times3, [
      legBias,
      legBias - legAmp,
      legBias,
      legBias + legAmp,
      legBias,
    ]);
    const rLeg = new THREE.NumberKeyframeTrack('rightLeg.rotation[x]', times3, [
      legBias,
      legBias + legAmp,
      legBias,
      legBias - legAmp,
      legBias,
    ]);
    const lShin = new THREE.NumberKeyframeTrack('leftShin.rotation[x]', times3, [
      kneeSwing * 0.4,
      kneeSwing * 0.2,
      kneeSwing * 0.1,
      kneeSwing,
      kneeSwing * 0.4,
    ]);
    const rShin = new THREE.NumberKeyframeTrack('rightShin.rotation[x]', times3, [
      kneeSwing * 0.1,
      kneeSwing,
      kneeSwing * 0.4,
      kneeSwing * 0.2,
      kneeSwing * 0.1,
    ]);
    const lArm = new THREE.NumberKeyframeTrack('leftArm.rotation[x]', times3, [
      armBias,
      armBias + armAmp,
      armBias,
      armBias - armAmp,
      armBias,
    ]);
    const rArm = new THREE.NumberKeyframeTrack('rightArm.rotation[x]', times3, [
      armBias,
      armBias - armAmp,
      armBias,
      armBias + armAmp,
      armBias,
    ]);
    const lFore = new THREE.NumberKeyframeTrack('leftForeArm.rotation[x]', times3, [
      elbowBend,
      elbowBend + 0.08,
      elbowBend,
      elbowBend - 0.14,
      elbowBend,
    ]);
    const rFore = new THREE.NumberKeyframeTrack('rightForeArm.rotation[x]', times3, [
      elbowBend,
      elbowBend - 0.14,
      elbowBend,
      elbowBend + 0.08,
      elbowBend,
    ]);
    const bodyBob = new THREE.NumberKeyframeTrack('bodyRoot.position[y]', times3, [
      bodyBaseY,
      bodyBaseY + bobAmp,
      bodyBaseY,
      bodyBaseY + bobAmp,
      bodyBaseY,
    ]);
    return new THREE.AnimationClip(name, 1.0, [lLeg, rLeg, lShin, rShin, lArm, rArm, lFore, rFore, bodyBob]);
  };

  const standUpClip = new THREE.AnimationClip('StandUp', 0.65, [
    new THREE.NumberKeyframeTrack('leftLeg.rotation[x]', [0, 0.25, 0.5, 0.65], [-1.38, -0.82, -0.25, 0]),
    new THREE.NumberKeyframeTrack('rightLeg.rotation[x]', [0, 0.25, 0.5, 0.65], [-1.38, -0.82, -0.25, 0]),
    new THREE.NumberKeyframeTrack('leftShin.rotation[x]', [0, 0.25, 0.5, 0.65], [1.35, 0.9, 0.3, 0]),
    new THREE.NumberKeyframeTrack('rightShin.rotation[x]', [0, 0.25, 0.5, 0.65], [1.35, 0.9, 0.3, 0]),
    new THREE.NumberKeyframeTrack('leftArm.rotation[x]', [0, 0.25, 0.5, 0.65], [-0.25, -0.45, -0.18, 0]),
    new THREE.NumberKeyframeTrack('rightArm.rotation[x]', [0, 0.25, 0.5, 0.65], [-0.25, -0.45, -0.18, 0]),
    new THREE.NumberKeyframeTrack('leftForeArm.rotation[x]', [0, 0.25, 0.5, 0.65], [-0.55, -0.4, -0.2, -0.1]),
    new THREE.NumberKeyframeTrack('rightForeArm.rotation[x]', [0, 0.25, 0.5, 0.65], [-0.55, -0.4, -0.2, -0.1]),
    new THREE.NumberKeyframeTrack('bodyRoot.position[y]', [0, 0.25, 0.5, 0.65], [-0.03, -0.015, 0, 0]),
  ]);

  const sitClip = new THREE.AnimationClip('Sit', 1.0, [
    new THREE.NumberKeyframeTrack('leftLeg.rotation[x]', times3, [-1.4, -1.38, -1.4, -1.38, -1.4]),
    new THREE.NumberKeyframeTrack('rightLeg.rotation[x]', times3, [-1.4, -1.38, -1.4, -1.38, -1.4]),
    new THREE.NumberKeyframeTrack('leftShin.rotation[x]', times3, [1.38, 1.36, 1.38, 1.36, 1.38]),
    new THREE.NumberKeyframeTrack('rightShin.rotation[x]', times3, [1.38, 1.36, 1.38, 1.36, 1.38]),
    new THREE.NumberKeyframeTrack('leftArm.rotation[x]', times3, [-0.24, -0.21, -0.24, -0.22, -0.24]),
    new THREE.NumberKeyframeTrack('rightArm.rotation[x]', times3, [-0.24, -0.22, -0.24, -0.21, -0.24]),
    new THREE.NumberKeyframeTrack('leftForeArm.rotation[x]', times3, [-0.58, -0.52, -0.58, -0.54, -0.58]),
    new THREE.NumberKeyframeTrack('rightForeArm.rotation[x]', times3, [-0.58, -0.54, -0.58, -0.52, -0.58]),
    new THREE.NumberKeyframeTrack('bodyRoot.position[y]', times3, [-0.032, -0.03, -0.032, -0.03, -0.032]),
  ]);

  return {
    Idle: makeCycle('Idle', 0.012, 0.05, 0.03, -0.14, 0.004, 0),
    Wait: makeCycle('Wait', 0.0, 0.04, 0.045, -0.24, 0.003, -0.14),
    Sit: sitClip,
    StandUp: standUpClip,
    WalkSlow: makeCycle('WalkSlow', 0.36, 0.42, 0.28, -0.22, 0.01, 0),
    Walk: makeCycle('Walk', 0.54, 0.64, 0.44, -0.32, 0.015, 0),
    WalkFast: makeCycle('WalkFast', 0.68, 0.82, 0.58, -0.46, 0.02, 0),
    Run: makeCycle('Run', 0.86, 1.05, 0.78, -0.88, 0.028, -0.2),
    Talk: makeCycle('Talk', 0.02, 0.05, 0.24, -0.64, 0.005, -0.36),
    Shop: makeCycle('Shop', 0.02, 0.05, 0.18, -0.52, 0.005, -0.28),
    Work: makeCycle('Work', 0.02, 0.05, 0.3, -0.72, 0.006, -0.45),
  };
}

function mapRoleToVehicleKind(sim: RoadVehicleSim): VehicleKind {
  return getVehicleRenderKind(sim);
}

export function createTrafficAndCitizenSystem(
  scene: THREE.Scene,
  isSoftwareGl: boolean,
  assetManager?: CityAssetManager,
): TrafficAndCitizenSystem {
  let systemDisposed = false;
  const maxVehicles = 52;
  const maxSignals = 48;
  const maxDetailedCitizens = isSoftwareGl ? 10 : 44;
  const maxFarCitizens = 120;
  const _weatheredClothColor = new THREE.Color(0x76694e);

  // --- 1. Multi-Part Sculpted Instanced Vehicles + Traffic Signals ---
  const roundedDetailsGeo = new RoundedBoxGeometry(1, 1, 1, 1, 0.16);
  const signalPostGeo = new THREE.CylinderGeometry(0.38, 0.5, 1, 8);
  const signalLensGeo = new THREE.SphereGeometry(0.5, 8, 6);
  const sculptedBodyGeo = createSculptedVehicleBodyGeometry();
  const slopedCabGeo = createSlopedCabinGeometry();
  const wheelGeo = new THREE.CylinderGeometry(1, 1, 1, 16);
  wheelGeo.rotateZ(Math.PI / 2);
  const rimGeo = new THREE.CylinderGeometry(0.56, 0.56, 1.05, 12);
  rimGeo.rotateZ(Math.PI / 2);

  const carPaintMat = new THREE.MeshPhysicalMaterial({
    color: 0xffffff,
    roughness: 0.28,
    metalness: 0.45,
    clearcoat: isSoftwareGl ? 0.25 : 0.85,
    clearcoatRoughness: 0.14,
  });
  const cabinGlassMat = new THREE.MeshStandardMaterial({
    color: 0x1e293b,
    roughness: 0.14,
    metalness: 0.35,
  });
  const tireMat = new THREE.MeshStandardMaterial({
    color: 0x18181b,
    roughness: 0.88,
    metalness: 0.08,
  });
  const rimMat = new THREE.MeshStandardMaterial({
    color: 0xcbd5e1,
    roughness: 0.28,
    metalness: 0.78,
  });
  const headlightMat = new THREE.MeshStandardMaterial({
    color: 0xfef9c3,
    emissive: new THREE.Color(0xfffbeb),
    emissiveIntensity: 0.2,
    roughness: 0.2,
  });
  const taillightMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    emissive: new THREE.Color(0xef4444),
    emissiveIntensity: 0.35,
    roughness: 0.28,
  });
  const beaconMat = new THREE.MeshStandardMaterial({
    color: 0x38bdf8,
    emissive: new THREE.Color(0xef4444),
    emissiveIntensity: 0.65,
  });
  const signalPoleMat = new THREE.MeshStandardMaterial({
    color: 0x1e293b,
    roughness: 0.55,
    metalness: 0.4,
  });
  const signalLensMat = new THREE.MeshBasicMaterial({ color: 0xffffff });

  const bodyInst = new THREE.InstancedMesh(sculptedBodyGeo, carPaintMat, maxVehicles);
  const cabInst = new THREE.InstancedMesh(slopedCabGeo, cabinGlassMat, maxVehicles);
  const wheelInst = new THREE.InstancedMesh(wheelGeo, tireMat, maxVehicles * 4);
  const rimInst = new THREE.InstancedMesh(rimGeo, rimMat, maxVehicles * 4);
  const headLightInst = new THREE.InstancedMesh(roundedDetailsGeo, headlightMat, maxVehicles * 2);
  const tailLightInst = new THREE.InstancedMesh(roundedDetailsGeo, taillightMat, maxVehicles * 2);
  const beaconInst = new THREE.InstancedMesh(roundedDetailsGeo, beaconMat, maxVehicles);
  const signalPoleInst = new THREE.InstancedMesh(signalPostGeo, signalPoleMat, maxSignals * 2);
  const signalHousingInst = new THREE.InstancedMesh(roundedDetailsGeo, signalPoleMat, maxSignals * 2);
  const signalLensInst = new THREE.InstancedMesh(signalLensGeo, signalLensMat, maxSignals * 2);

  bodyInst.castShadow = !isSoftwareGl;
  bodyInst.receiveShadow = true;
  [
    bodyInst,
    cabInst,
    wheelInst,
    rimInst,
    headLightInst,
    tailLightInst,
    beaconInst,
    signalPoleInst,
    signalHousingInst,
    signalLensInst,
  ].forEach((inst) => {
    inst.frustumCulled = false;
    scene.add(inst);
  });

  const vehicles: VehicleEntity[] = [];
  const vehicleWheelPhase = new Map<string, number>();
  const vehicleVisY = new Map<string, number>();
  const vehiclePitch = new Map<string, number>();
  const citizenVisY = new Map<string, number>();

  // --- 2. Optional Loaded GLB Pools for Rigged Citizens & Vehicles ---
  const glbCharTemplates: Partial<Record<CharacterVariantKey, LoadedGltfAsset>> = {};
  const glbCharPools: Record<CharacterVariantKey, GlbCharacterRig[]> = {
    adult: [],
    elder: [],
    youth: [],
  };
  const glbCharGroup = new THREE.Group();
  scene.add(glbCharGroup);

  const glbVehTemplates: Partial<Record<'hatch' | 'sedan' | 'bus' | 'truck', LoadedGltfAsset>> = {};
  const glbVehPools: Record<'hatch' | 'sedan' | 'bus' | 'truck', GlbVehicleRig[]> = {
    hatch: [],
    sedan: [],
    bus: [],
    truck: [],
  };
  const glbVehGroup = new THREE.Group();
  scene.add(glbVehGroup);

  const createGlbCharacterRig = (variant: CharacterVariantKey, tpl: LoadedGltfAsset): GlbCharacterRig => {
    const cloned = cloneGltfAsset(tpl, {
      cloneMaterials: true,
      tracker: assetManager?.resourceTracker,
    });
    let shirtMat: THREE.MeshStandardMaterial | undefined;
    let pantsMat: THREE.MeshStandardMaterial | undefined;
    let skinMat: THREE.MeshStandardMaterial | undefined;
    let hairMat: THREE.MeshStandardMaterial | undefined;
    let shoesMat: THREE.MeshStandardMaterial | undefined;

    cloned.scene.traverse((obj) => {
      if ((obj as THREE.Mesh).isMesh) {
        const mesh = obj as THREE.Mesh;
        mesh.castShadow = !isSoftwareGl;
        mesh.receiveShadow = true;
        const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
        for (const m of mats) {
          const sm = m as THREE.MeshStandardMaterial;
          if (!sm) continue;
          if (sm.name === 'mat_shirt') shirtMat = sm;
          else if (sm.name === 'mat_pants') pantsMat = sm;
          else if (sm.name === 'mat_skin') skinMat = sm;
          else if (sm.name === 'mat_hair') hairMat = sm;
          else if (sm.name === 'mat_shoes') shoesMat = sm;
        }
      }
    });

    const mixer = new THREE.AnimationMixer(cloned.scene);
    const actions: Partial<Record<CitizenAnimState, THREE.AnimationAction>> = {};
    const stateNames: CitizenAnimState[] = [
      'Idle', 'Wait', 'Sit', 'StandUp', 'WalkSlow', 'Walk', 'WalkFast', 'Run', 'Talk', 'Shop', 'Work',
    ];
    for (const sName of stateNames) {
      const clip = THREE.AnimationClip.findByName(cloned.animations, sName);
      if (clip) {
        const act = mixer.clipAction(clip);
        act.setLoop(sName === 'StandUp' ? THREE.LoopOnce : THREE.LoopRepeat, sName === 'StandUp' ? 1 : Infinity);
        act.clampWhenFinished = sName === 'StandUp';
        actions[sName] = act;
      }
    }
    actions.Idle?.play();
    cloned.scene.visible = false;
    glbCharGroup.add(cloned.scene);

    return {
      variant,
      citizenId: '',
      group: cloned.scene,
      mixer,
      actions,
      activeState: 'Idle',
      shirtMat,
      pantsMat,
      skinMat,
      hairMat,
      shoesMat,
    };
  };

  const createGlbVehicleRig = (
    kind: 'hatch' | 'sedan' | 'bus' | 'truck',
    tpl: LoadedGltfAsset,
  ): GlbVehicleRig => {
    const cloned = cloneGltfAsset(tpl, {
      cloneMaterials: true,
      tracker: assetManager?.resourceTracker,
    });
    let bodyMat: THREE.MeshStandardMaterial | undefined;

    cloned.scene.traverse((obj) => {
      if ((obj as THREE.Mesh).isMesh) {
        const mesh = obj as THREE.Mesh;
        mesh.castShadow = !isSoftwareGl;
        mesh.receiveShadow = true;
        const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
        for (const m of mats) {
          const sm = m as THREE.MeshStandardMaterial;
          if (sm?.name === 'mat_body') bodyMat = sm;
        }
      }
    });
    cloned.scene.visible = false;
    glbVehGroup.add(cloned.scene);
    return {
      kind,
      group: cloned.scene,
      bodyMat,
    };
  };

  if (assetManager) {
    (['adult', 'elder', 'youth'] as CharacterVariantKey[]).forEach((variant) => {
      const url = LOCAL_ASSET_MANIFEST.characters[variant];
      if (assetManager.hasRegisteredAsset(url)) {
        void assetManager.loadGltf(`char_${variant}`, url).then((loaded) => {
          if (!loaded) return;
          if (systemDisposed) {
            assetManager.releaseInstance(loaded.scene);
            return;
          }
          glbCharTemplates[variant] = loaded;
        });
      }
    });
    (['hatch', 'sedan', 'bus', 'truck'] as const).forEach((vk) => {
      const url = LOCAL_ASSET_MANIFEST.vehicles[vk];
      if (assetManager.hasRegisteredAsset(url)) {
        void assetManager.loadGltf(`veh_${vk}`, url).then((loaded) => {
          if (!loaded) return;
          if (systemDisposed) {
            assetManager.releaseInstance(loaded.scene);
            return;
          }
          glbVehTemplates[vk] = loaded;
        });
      }
    });
  }

  // --- 3. Articulated Procedural Fallback Pooled 3D Humanoids with Knee/Elbow Joints ---
  const clips = buildHumanoidAnimationClips();
  const limbSegGeo = new THREE.CapsuleGeometry(0.024, 0.052, 4, 8);
  limbSegGeo.translate(0, -0.044, 0);
  const armSegGeo = new THREE.CapsuleGeometry(0.019, 0.045, 4, 8);
  armSegGeo.translate(0, -0.038, 0);
  const shoeGeo = new RoundedBoxGeometry(0.056, 0.032, 0.078, 1, 0.012);
  const torsoGeo = new THREE.CapsuleGeometry(0.068, 0.095, 5, 10);
  const backpackGeo = new RoundedBoxGeometry(0.102, 0.13, 0.052, 1, 0.018);
  const headGeo = new THREE.SphereGeometry(0.054, 12, 10);
  const eyeGeo = new THREE.SphereGeometry(0.0075, 6, 5);
  const hairGeo = new THREE.SphereGeometry(0.058, 12, 8, 0, Math.PI * 2, 0, Math.PI * 0.58);
  const bunGeo = new THREE.SphereGeometry(0.027, 8, 6);
  const hatBrimGeo = new THREE.CylinderGeometry(0.078, 0.078, 0.012, 10);
  const hatCrownGeo = new THREE.CylinderGeometry(0.052, 0.058, 0.04, 10);
  const sharedShoeMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.75 });
  const sharedEyeMat = new THREE.MeshStandardMaterial({ color: 0x111827, roughness: 0.4 });

  const detailedGroup = new THREE.Group();
  scene.add(detailedGroup);
  const humanPool: HumanoidRig[] = [];

  for (let i = 0; i < maxDetailedCitizens; i++) {
    const group = new THREE.Group();
    group.visible = false;

    const bodyRoot = new THREE.Group();
    bodyRoot.name = 'bodyRoot';
    group.add(bodyRoot);

    const torsoMat = new THREE.MeshStandardMaterial({ color: 0x3b82f6, roughness: 0.72 });
    const pantsMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.8 });
    const skinMat = new THREE.MeshStandardMaterial({ color: 0xdca57d, roughness: 0.68 });
    const hairMat = new THREE.MeshStandardMaterial({ color: 0x1c1917, roughness: 0.82 });
    const hatMat = new THREE.MeshStandardMaterial({ color: 0x496b57, roughness: 0.78 });
    const backpackMat = new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.78 });

    const torsoMesh = new THREE.Mesh(torsoGeo, torsoMat);
    torsoMesh.position.y = 0.27;
    torsoMesh.scale.set(1.05, 1.0, 0.72);
    torsoMesh.castShadow = !isSoftwareGl;
    bodyRoot.add(torsoMesh);

    const backpackMesh = new THREE.Mesh(backpackGeo, backpackMat);
    backpackMesh.position.set(0, 0.275, -0.068);
    backpackMesh.castShadow = !isSoftwareGl;
    bodyRoot.add(backpackMesh);

    const headMesh = new THREE.Mesh(headGeo, skinMat);
    headMesh.position.y = 0.425;
    headMesh.scale.set(0.92, 1.06, 0.96);
    headMesh.castShadow = !isSoftwareGl;
    bodyRoot.add(headMesh);

    const leftEye = new THREE.Mesh(eyeGeo, sharedEyeMat);
    leftEye.position.set(-0.018, 0.43, 0.047);
    const rightEye = new THREE.Mesh(eyeGeo, sharedEyeMat);
    rightEye.position.set(0.018, 0.43, 0.047);
    bodyRoot.add(leftEye, rightEye);

    const hairMesh = new THREE.Mesh(hairGeo, hairMat);
    hairMesh.position.y = 0.432;
    bodyRoot.add(hairMesh);

    const bunMesh = new THREE.Mesh(bunGeo, hairMat);
    bunMesh.position.set(0, 0.445, -0.05);
    bodyRoot.add(bunMesh);

    const hatBrimMesh = new THREE.Mesh(hatBrimGeo, hatMat);
    hatBrimMesh.position.set(0, 0.46, 0.01);
    bodyRoot.add(hatBrimMesh);

    const hatCrownMesh = new THREE.Mesh(hatCrownGeo, hatMat);
    hatCrownMesh.position.set(0, 0.483, 0);
    bodyRoot.add(hatCrownMesh);

    const leftLegPivot = new THREE.Group();
    leftLegPivot.name = 'leftLeg';
    leftLegPivot.position.set(-0.036, 0.175, 0);
    const leftLegMesh = new THREE.Mesh(limbSegGeo, pantsMat);
    const leftShinPivot = new THREE.Group();
    leftShinPivot.name = 'leftShin';
    leftShinPivot.position.set(0, -0.085, 0);
    const leftShinMesh = new THREE.Mesh(limbSegGeo, pantsMat);
    const leftShoeMesh = new THREE.Mesh(shoeGeo, sharedShoeMat);
    leftShoeMesh.position.set(0, -0.075, 0.014);
    leftShinPivot.add(leftShinMesh, leftShoeMesh);
    leftLegPivot.add(leftLegMesh, leftShinPivot);
    bodyRoot.add(leftLegPivot);

    const rightLegPivot = new THREE.Group();
    rightLegPivot.name = 'rightLeg';
    rightLegPivot.position.set(0.036, 0.175, 0);
    const rightLegMesh = new THREE.Mesh(limbSegGeo, pantsMat);
    const rightShinPivot = new THREE.Group();
    rightShinPivot.name = 'rightShin';
    rightShinPivot.position.set(0, -0.085, 0);
    const rightShinMesh = new THREE.Mesh(limbSegGeo, pantsMat);
    const rightShoeMesh = new THREE.Mesh(shoeGeo, sharedShoeMat);
    rightShoeMesh.position.set(0, -0.075, 0.014);
    rightShinPivot.add(rightShinMesh, rightShoeMesh);
    rightLegPivot.add(rightLegMesh, rightShinPivot);
    bodyRoot.add(rightLegPivot);

    const leftArmPivot = new THREE.Group();
    leftArmPivot.name = 'leftArm';
    leftArmPivot.position.set(-0.094, 0.35, 0);
    const leftArmMesh = new THREE.Mesh(armSegGeo, torsoMat);
    const leftForeArmPivot = new THREE.Group();
    leftForeArmPivot.name = 'leftForeArm';
    leftForeArmPivot.position.set(0, -0.074, 0);
    const leftForeArmMesh = new THREE.Mesh(armSegGeo, skinMat);
    leftForeArmPivot.add(leftForeArmMesh);
    leftArmPivot.add(leftArmMesh, leftForeArmPivot);
    bodyRoot.add(leftArmPivot);

    const rightArmPivot = new THREE.Group();
    rightArmPivot.name = 'rightArm';
    rightArmPivot.position.set(0.094, 0.35, 0);
    const rightArmMesh = new THREE.Mesh(armSegGeo, torsoMat);
    const rightForeArmPivot = new THREE.Group();
    rightForeArmPivot.name = 'rightForeArm';
    rightForeArmPivot.position.set(0, -0.074, 0);
    const rightForeArmMesh = new THREE.Mesh(armSegGeo, skinMat);
    rightForeArmPivot.add(rightForeArmMesh);
    rightArmPivot.add(rightArmMesh, rightForeArmPivot);
    bodyRoot.add(rightArmPivot);

    const mixer = new THREE.AnimationMixer(group);
    const actions = {} as Record<CitizenAnimState, THREE.AnimationAction>;
    (Object.keys(clips) as CitizenAnimState[]).forEach((stateKey) => {
      const action = mixer.clipAction(clips[stateKey]);
      action.setLoop(stateKey === 'StandUp' ? THREE.LoopOnce : THREE.LoopRepeat, stateKey === 'StandUp' ? 1 : Infinity);
      action.clampWhenFinished = stateKey === 'StandUp';
      actions[stateKey] = action;
    });
    actions.Idle.play();

    detailedGroup.add(group);
    humanPool.push({
      group,
      mixer,
      actions,
      activeState: 'Idle',
      citizenId: '',
      leftLegPivot,
      rightLegPivot,
      leftShinPivot,
      rightShinPivot,
      leftArmPivot,
      rightArmPivot,
      leftForeArmPivot,
      rightForeArmPivot,
      headMesh,
      hairMesh,
      bunMesh,
      hatBrimMesh,
      hatCrownMesh,
      backpackMesh,
      torsoMesh,
      leftLegMesh,
      rightLegMesh,
      leftShinMesh,
      rightShinMesh,
      leftArmMesh,
      rightArmMesh,
      leftForeArmMesh,
      rightForeArmMesh,
      hatMat,
      backpackMat,
    });
  }

  // Far LOD instanced multi-part humanoids
  const farLegsGeo = new THREE.CapsuleGeometry(0.024, 0.14, 2, 6);
  const farTorsoMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.7 });
  const farLegsMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.82 });
  const farHeadMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.72 });

  const farLegsInst = new THREE.InstancedMesh(farLegsGeo, farLegsMat, maxFarCitizens * 2);
  const farTorsoInst = new THREE.InstancedMesh(torsoGeo, farTorsoMat, maxFarCitizens);
  const farHeadInst = new THREE.InstancedMesh(headGeo, farHeadMat, maxFarCitizens);
  [farLegsInst, farTorsoInst, farHeadInst].forEach((inst) => {
    inst.frustumCulled = false;
    scene.add(inst);
  });

  const syncRoads = (_tiles: TileData[]) => {
    // Authoritative vehicles come from simulation TrafficEngine.
  };

  let animTime = 0;

  const update = (
    dt: number,
    simPaused: boolean,
    speedMultiplier: number,
    nightGlow: number,
    tiles: TileData[],
    citizens: CitizenAgent[],
    simVehicles: RoadVehicleSim[],
    signals: TrafficSignalNode[],
    pedestrianDensity: number,
    cameraTarget: THREE.Vector3,
    detailDistance: number,
    alpha = 1,
  ) => {
    const safeAlpha = Number.isFinite(alpha) ? Math.min(1, Math.max(0, alpha)) : 1;
    if (!simPaused) {
      animTime += dt * Math.max(0.5, Math.min(2.2, speedMultiplier));
    }

    headlightMat.emissiveIntensity = 0.18 + nightGlow * 2.3;
    taillightMat.emissiveIntensity = 0.25 + nightGlow * 1.4;
    beaconMat.emissiveIntensity = !simPaused && Math.sin(animTime * 14) > 0 ? 1.85 : 0.25;
    beaconMat.emissive.setHex(Math.sin(animTime * 14) > 0 ? 0xef4444 : 0x3b82f6);

    // --- 1. Render Traffic Signal Poles & LEDs ---
    const sigCount = Math.min(maxSignals, signals.length);
    let poleIdx = 0;
    let lensIdx = 0;
    for (let i = 0; i < sigCount; i++) {
      const sig = signals[i];
      const [wx, wz] = tileToWorld(sig.x, sig.z);
      const tile = tiles[sig.z * GRID_SIZE + sig.x];
      const baseY = (tile ? getTilePadElevation(tile) : 0.06) + 0.05;

      const nsAspect = getSignalAspectForDirection(sig, 0, 1);
      const ewAspect = getSignalAspectForDirection(sig, 1, 0);

      const sigOff = WORLD_SCALE.signalCornerOffsetU;
      const corners: Array<[number, number, 'green' | 'yellow' | 'red']> = [
        [wx - sigOff, wz - sigOff, nsAspect],
        [wx + sigOff, wz + sigOff, ewAspect],
      ];

      for (const [cx, cz, aspect] of corners) {
        _dummy.position.set(cx, baseY + 0.24, cz);
        _dummy.rotation.set(0, 0, 0);
        _dummy.scale.set(0.035, 0.48, 0.035);
        _dummy.updateMatrix();
        signalPoleInst.setMatrixAt(poleIdx++, _dummy.matrix);

        _dummy.position.set(cx, baseY + 0.50, cz);
        _dummy.scale.set(0.073, 0.117, 0.073);
        _dummy.updateMatrix();
        signalHousingInst.setMatrixAt(lensIdx, _dummy.matrix);

        _dummy.position.x += cx < wx ? 0.036 : -0.036;
        _dummy.position.z += cz < wz ? 0.036 : -0.036;
        _dummy.position.y += aspect === 'red' ? 0.033 : aspect === 'green' ? -0.033 : 0;
        _dummy.scale.set(0.037, 0.031, 0.037);
        _dummy.updateMatrix();
        signalLensInst.setMatrixAt(lensIdx, _dummy.matrix);
        _color.setHex(aspect === 'green' ? 0x22c55e : aspect === 'yellow' ? 0xf59e0b : 0xef4444);
        signalLensInst.setColorAt(lensIdx, _color);
        lensIdx++;
      }
    }
    signalPoleInst.count = poleIdx;
    signalHousingInst.count = lensIdx;
    signalLensInst.count = lensIdx;
    signalPoleInst.instanceMatrix.needsUpdate = true;
    signalHousingInst.instanceMatrix.needsUpdate = true;
    signalLensInst.instanceMatrix.needsUpdate = true;
    if (signalLensInst.instanceColor) signalLensInst.instanceColor.needsUpdate = true;

    // --- 2. Render Simulation-Driven Vehicles (Interpolated + GLB for Hatch/Sedan/Bus/Truck) ---
    vehicles.length = 0;
    const vCount = Math.min(maxVehicles, simVehicles.length);
    let instBodyCount = 0;
    let wheelCount = 0;
    let hlCount = 0;
    let tlCount = 0;
    let beaconCount = 0;
    const usedGlbVeh: Record<'hatch' | 'sedan' | 'bus' | 'truck', number> = {
      hatch: 0,
      sedan: 0,
      bus: 0,
      truck: 0,
    };

    for (let i = 0; i < vCount; i++) {
      const sv = simVehicles[i];
      if (!Number.isFinite(sv.x) || !Number.isFinite(sv.z)) continue;
      const kind = mapRoleToVehicleKind(sv);
      const spec = VEHICLE_SPECS[kind];

      const interpTx = sv.prevX !== undefined ? THREE.MathUtils.lerp(sv.prevX, sv.x, safeAlpha) : sv.x;
      const interpTz = sv.prevZ !== undefined ? THREE.MathUtils.lerp(sv.prevZ, sv.z, safeAlpha) : sv.z;
      const interpYaw = sv.prevYaw !== undefined ? lerpAngle(sv.prevYaw, sv.yaw, safeAlpha) : sv.yaw;

      const [wxCenter, wzCenter] = tileToWorld(interpTx, interpTz);
      const coords = worldToTile(wxCenter, wzCenter);
      const tile = coords ? tiles[coords[1] * GRID_SIZE + coords[0]] : null;
      const targetRoadY = (tile ? getTilePadElevation(tile) : 0.06) + 0.058;
      const prevVehY = vehicleVisY.get(sv.id);
      const roadBaseY =
        prevVehY !== undefined && !simPaused
          ? THREE.MathUtils.lerp(prevVehY, targetRoadY, Math.min(1, 1 - Math.exp(-14 * dt)))
          : targetRoadY;
      vehicleVisY.set(sv.id, roadBaseY);

      const dirX = Math.sin(interpYaw);
      const dirZ = Math.cos(interpYaw);
      const laneOff =
        kind === 'moto'
          ? 0.17
          : kind === 'bus' || kind === 'truck' || kind === 'fire'
            ? 0.27
            : 0.24;
      const px = wxCenter - dirZ * laneOff;
      const pz = wzCenter + dirX * laneOff;
      const isBraking = sv.braking || sv.waitingAtSignal || sv.waitingForCrosswalk || sv.speed < 0.05;
      const targetPitch = isBraking && sv.speed > 0.02 ? 0.022 : 0;
      const prevPitch = vehiclePitch.get(sv.id) ?? 0;
      const pitch = !simPaused
        ? THREE.MathUtils.lerp(prevPitch, targetPitch, Math.min(1, 1 - Math.exp(-12 * dt)))
        : prevPitch;
      vehiclePitch.set(sv.id, pitch);

      const rawYawDelta =
        sv.prevYaw !== undefined
          ? ((sv.yaw - sv.prevYaw + Math.PI * 3) % (Math.PI * 2)) - Math.PI
          : 0;
      const steerYaw = THREE.MathUtils.clamp(rawYawDelta * 2.4, -0.35, 0.35);

      vehicles.push({
        id: sv.id,
        kind,
        x: px,
        z: pz,
        rotY: interpYaw,
        currentSpeed: sv.speed,
        braking: isBraking,
        color: sv.color,
      });

      const camDist = Math.hypot(px - cameraTarget.x, pz - cameraTarget.z);
      const glbKind =
        kind === 'hatch' || kind === 'sedan' || kind === 'bus' || kind === 'truck' ? kind : null;
      const tpl = glbKind ? glbVehTemplates[glbKind] : undefined;

      if (glbKind && tpl && camDist <= detailDistance * 1.45) {
        const pool = glbVehPools[glbKind];
        const idx = usedGlbVeh[glbKind]++;
        if (!pool[idx]) {
          pool[idx] = createGlbVehicleRig(glbKind, tpl);
        }
        const vr = pool[idx];
        vr.group.visible = true;
        vr.group.position.set(px, roadBaseY, pz);
        vr.group.rotation.set(pitch, interpYaw, 0);
        if (vr.bodyMat) {
          vr.bodyMat.color.setHex(sv.color);
        }
        continue;
      }

      if (!simPaused) {
        const prevPhase = vehicleWheelPhase.get(sv.id) ?? 0;
        vehicleWheelPhase.set(sv.id, prevPhase + (sv.speed * dt * 2) / Math.max(0.03, spec.wheelR));
      }
      const wheelRotX = vehicleWheelPhase.get(sv.id) ?? 0;

      // Body
      _dummy.position.set(px, roadBaseY + spec.wheelR + spec.bodyH * 0.5, pz);
      _dummy.rotation.set(pitch, interpYaw, 0);
      _dummy.scale.set(spec.bodyW, spec.bodyH, spec.bodyL);
      _dummy.updateMatrix();
      bodyInst.setMatrixAt(instBodyCount, _dummy.matrix);
      _color.setHex(sv.color);
      bodyInst.setColorAt(instBodyCount, _color);

      // Cabin
      const cabX = px + dirX * spec.cabZOffset;
      const cabZ = pz + dirZ * spec.cabZOffset;
      _dummy.position.set(cabX, roadBaseY + spec.wheelR + spec.bodyH + spec.cabH * 0.45, cabZ);
      _dummy.rotation.set(pitch, interpYaw, 0);
      _dummy.scale.set(spec.cabW, spec.cabH, spec.cabL);
      _dummy.updateMatrix();
      cabInst.setMatrixAt(instBodyCount, _dummy.matrix);
      instBodyCount++;

      // 4 Wheels + alloy rims rotating cleanly with traveled distance (front wheels steer)
      const wxOff = spec.bodyW * 0.48;
      const wzOff = spec.axleSpread;
      const wheelOffsets: [number, number, boolean][] = [
        [-wxOff, wzOff, true],
        [wxOff, wzOff, true],
        [-wxOff, -wzOff, false],
        [wxOff, -wzOff, false],
      ];
      for (const [lx, lz, isFront] of wheelOffsets) {
        const wpx = px + lx * dirZ + lz * dirX;
        const wpz = pz - lx * dirX + lz * dirZ;
        _dummy.position.set(wpx, roadBaseY + spec.wheelR, wpz);
        _dummy.rotation.set(wheelRotX, interpYaw + (isFront ? steerYaw : 0), 0);
        _dummy.scale.set(spec.wheelW, spec.wheelR, spec.wheelR);
        _dummy.updateMatrix();
        wheelInst.setMatrixAt(wheelCount, _dummy.matrix);
        rimInst.setMatrixAt(wheelCount, _dummy.matrix);
        wheelCount++;
      }

      // Headlights & Taillights (brake lights flare brightly on deceleration)
      const lightW = spec.bodyW * 0.34;
      const halfL = spec.bodyL * 0.502;
      const lightY = roadBaseY + spec.wheelR + spec.bodyH * 0.48;
      for (const side of [-1, 1]) {
        const lx = side * lightW;
        _dummy.position.set(px + lx * dirZ + halfL * dirX, lightY, pz - lx * dirX + halfL * dirZ);
        _dummy.rotation.set(pitch, interpYaw, 0);
        _dummy.scale.set(0.05, 0.035, 0.02);
        _dummy.updateMatrix();
        headLightInst.setMatrixAt(hlCount++, _dummy.matrix);

        const tlScale = isBraking ? 1.65 : 1.0;
        _dummy.position.set(px + lx * dirZ - halfL * dirX, lightY, pz - lx * dirX - halfL * dirZ);
        _dummy.scale.set(0.055 * tlScale, 0.038 * tlScale, 0.02);
        _dummy.updateMatrix();
        tailLightInst.setMatrixAt(tlCount, _dummy.matrix);
        _color.setHex(isBraking ? 0xff453a : 0x8a1c1c);
        tailLightInst.setColorAt(tlCount, _color);
        tlCount++;
      }

      // Emergency lightbar
      if (kind === 'police' || kind === 'ambulance' || kind === 'fire') {
        _dummy.position.set(cabX, roadBaseY + spec.wheelR + spec.bodyH + spec.cabH + 0.025, cabZ);
        _dummy.rotation.set(pitch, interpYaw, 0);
        _dummy.scale.set(spec.cabW * 0.68, 0.035, 0.065);
        _dummy.updateMatrix();
        beaconInst.setMatrixAt(beaconCount++, _dummy.matrix);
      }
    }

    (['hatch', 'sedan', 'bus', 'truck'] as const).forEach((vk) => {
      const pool = glbVehPools[vk];
      for (let k = usedGlbVeh[vk]; k < pool.length; k++) {
        pool[k].group.visible = false;
      }
    });

    bodyInst.count = instBodyCount;
    cabInst.count = instBodyCount;
    wheelInst.count = wheelCount;
    rimInst.count = wheelCount;
    headLightInst.count = hlCount;
    tailLightInst.count = tlCount;
    beaconInst.count = beaconCount;

    bodyInst.instanceMatrix.needsUpdate = true;
    if (bodyInst.instanceColor) bodyInst.instanceColor.needsUpdate = true;
    cabInst.instanceMatrix.needsUpdate = true;
    wheelInst.instanceMatrix.needsUpdate = true;
    rimInst.instanceMatrix.needsUpdate = true;
    headLightInst.instanceMatrix.needsUpdate = true;
    tailLightInst.instanceMatrix.needsUpdate = true;
    if (tailLightInst.instanceColor) tailLightInst.instanceColor.needsUpdate = true;
    beaconInst.instanceMatrix.needsUpdate = true;

    // --- 3. Articulated Citizens (GLB SkinnedMesh + Procedural Fallback + Interpolation) ---
    let nearProcIdx = 0;
    let farIdx = 0;
    const usedGlbChar: Record<CharacterVariantKey, number> = {
      adult: 0,
      elder: 0,
      youth: 0,
    };
    const densityCap = Math.max(
      12,
      Math.round(citizens.length * Math.min(1.5, Math.max(0.2, pedestrianDensity))),
    );
    const citTotal = Math.min(maxFarCitizens, densityCap, citizens.length);

    for (let i = 0; i < citTotal; i++) {
      const cit = citizens[i];
      if (cit.insideBuildingId || !Number.isFinite(cit.x) || !Number.isFinite(cit.z)) continue;

      const interpTx = cit.prevX !== undefined ? THREE.MathUtils.lerp(cit.prevX, cit.x, safeAlpha) : cit.x;
      const interpTz = cit.prevZ !== undefined ? THREE.MathUtils.lerp(cit.prevZ, cit.z, safeAlpha) : cit.z;
      const rawYaw = cit.yaw ?? 0;
      const interpYaw = cit.prevYaw !== undefined ? lerpAngle(cit.prevYaw, rawYaw, safeAlpha) : rawYaw;

      const [wx, wz] = tileToWorld(interpTx, interpTz);
      const coords = worldToTile(wx, wz);
      const tile = coords ? tiles[coords[1] * GRID_SIZE + coords[0]] : null;
      let targetGroundY = groundHeightAt(wx, wz, tiles);
      if (tile && tile.road !== 'none') {
        const [rx, rz] = tileToWorld(tile.x, tile.z);
        const roadHalf =
          (tile.road === 'avenida' ? WORLD_SCALE.avenueAsphaltWidthU : WORLD_SCALE.streetAsphaltWidthU) * 0.5;
        const onAsphalt = Math.max(Math.abs(wx - rx), Math.abs(wz - rz)) < roadHalf;
        targetGroundY = getTilePadElevation(tile) + (onAsphalt ? 0.058 : 0.05);
      } else if (tile && tile.building) {
        const isLeisurePad = tile.building.type === 'praca' || tile.building.type === 'parque';
        targetGroundY = getTilePadElevation(tile) + (isLeisurePad ? 0.032 : 0.015);
      }
      const prevCitY = citizenVisY.get(cit.id);
      const groundY =
        prevCitY !== undefined && !simPaused
          ? THREE.MathUtils.lerp(prevCitY, targetGroundY, Math.min(1, 1 - Math.exp(-16 * dt)))
          : targetGroundY;
      citizenVisY.set(cit.id, groundY);

      const camDist = Math.hypot(wx - cameraTarget.x, wz - cameraTarget.z);
      const seed = cit.appearanceSeed ?? hashStr(cit.id);
      const shirtHex = cit.behaviorState === 'Protesting' || cit.state === 'protesting' ? 0xef4444 : cit.shirtColor;
      const targetHeightU = getCitizenHeightWorld(cit.age, seed);
      const baseVariantH = cit.age >= 64 ? 0.456 : cit.age <= 17 ? 0.38 : 0.475;
      const heightScale = targetHeightU / baseVariantH;
      const spd = cit.currentSpeed ?? 0;

      const rawAnim: CitizenAnimState = cit.animState ?? 'Idle';
      let desiredAnim: CitizenAnimState = rawAnim;
      if (
        rawAnim !== 'Sit' &&
        rawAnim !== 'StandUp' &&
        rawAnim !== 'Talk' &&
        rawAnim !== 'Work' &&
        rawAnim !== 'Shop' &&
        (cit.movementState === 'stopped' || cit.movementState === 'waiting' || spd < 0.015)
      ) {
        desiredAnim = cit.movementState === 'waiting' ? 'Wait' : 'Idle';
      }

      const sitElevation = desiredAnim === 'Sit' ? 0.072 : desiredAnim === 'StandUp' ? 0.036 : 0;
      const renderYaw = desiredAnim === 'Sit' ? (cit.sittingYaw ?? interpYaw) : interpYaw;
      const isLocomoting = isWalkingAnimation(desiredAnim);
      const walkRefTileSpeed = metersToTile(1.3);
      const speedRatio = isLocomoting ? Math.max(0.45, Math.min(2.1, spd / walkRefTileSpeed)) : 1.0;

      const variantKey: CharacterVariantKey = cit.age >= 64 ? 'elder' : cit.age <= 17 ? 'youth' : 'adult';
      const glbTpl = glbCharTemplates[variantKey];
      const totalDetailedUsed =
        nearProcIdx + usedGlbChar.adult + usedGlbChar.elder + usedGlbChar.youth;

      const app = cit.appearance;
      const pantsHex = app?.pantsColor ?? PANTS_TONES[Math.abs(seed) % PANTS_TONES.length];
      const skinHex = app?.skinColor ?? SKIN_TONES[Math.abs(seed >> 3) % SKIN_TONES.length];
      const hairHex = app?.hairColor ?? HAIR_TONES[Math.abs(seed >> 6) % HAIR_TONES.length];
      const shoesHex = app?.shoesColor ?? 0x1e293b;
      const clothesWeathered = !cit.homeTileKey && !cit.insideBuildingId && !cit.id.startsWith('patrol_foot_');
      const baseShirtHex =
        cit.behaviorState === 'Protesting' || cit.state === 'protesting'
          ? 0xef4444
          : app?.shirtColor ?? shirtHex;
      const persistedShirtHex = clothesWeathered
        ? _color.setHex(baseShirtHex).lerp(_weatheredClothColor, 0.42).getHex()
        : baseShirtHex;

      if (camDist <= detailDistance && totalDetailedUsed < maxDetailedCitizens) {
        if (glbTpl) {
          const pool = glbCharPools[variantKey];
          const idx = usedGlbChar[variantKey]++;
          if (!pool[idx]) {
            pool[idx] = createGlbCharacterRig(variantKey, glbTpl);
          }
          const grig = pool[idx];
          const identityChanged = grig.citizenId !== cit.id;
          grig.citizenId = cit.id;
          grig.group.visible = true;
          grig.group.position.set(wx, groundY + sitElevation, wz);
          grig.group.rotation.y = renderYaw;
          grig.group.scale.setScalar(heightScale * (app?.heightScale ?? 1.0));

          if (identityChanged) {
            grig.mixer.stopAllAction();
            const targetAct = grig.actions[desiredAnim] ?? grig.actions.Idle;
            if (targetAct) playCitizenAnimation(targetAct, desiredAnim, seed);
            grig.activeState = desiredAnim;
          } else if (grig.activeState !== desiredAnim) {
            const prevAction = grig.actions[grig.activeState];
            const nextAction = grig.actions[desiredAnim] ?? grig.actions.Idle;
            if (nextAction) {
              const fadeDur = desiredAnim === 'StandUp' || grig.activeState === 'StandUp' ? 0.12 : 0.22;
              playCitizenAnimation(nextAction, desiredAnim, seed, prevAction, grig.activeState);
              if (prevAction && prevAction !== nextAction) {
                prevAction.crossFadeTo(nextAction, fadeDur, true);
              }
              grig.activeState = desiredAnim;
            }
          }

          if (!simPaused) {
            grig.mixer.update(dt * speedRatio);
          }

          grig.shirtMat?.color.setHex(persistedShirtHex);
          grig.pantsMat?.color.setHex(pantsHex);
          grig.skinMat?.color.setHex(skinHex);
          grig.hairMat?.color.setHex(hairHex);
          grig.shoesMat?.color.setHex(shoesHex);
        } else {
          const rig = humanPool[nearProcIdx++];
          const identityChanged = rig.citizenId !== cit.id;
          rig.citizenId = cit.id;
          rig.group.visible = true;
          rig.group.position.set(wx, groundY + sitElevation, wz);
          rig.group.rotation.y = renderYaw;
          rig.group.scale.setScalar((targetHeightU / 0.475) * (app?.heightScale ?? 1.0));

          if (identityChanged) {
            rig.mixer.stopAllAction();
            const action = rig.actions[desiredAnim];
            if (action) playCitizenAnimation(action, desiredAnim, seed);
            rig.activeState = desiredAnim;
          } else if (rig.activeState !== desiredAnim) {
            const prevAction = rig.actions[rig.activeState];
            const nextAction = rig.actions[desiredAnim];
            if (nextAction) {
              const fadeDur = desiredAnim === 'StandUp' || rig.activeState === 'StandUp' ? 0.12 : 0.22;
              playCitizenAnimation(nextAction, desiredAnim, seed, prevAction, rig.activeState);
              if (prevAction && prevAction !== nextAction) {
                prevAction.crossFadeTo(nextAction, fadeDur, true);
              }
              rig.activeState = desiredAnim;
            }
          }

          if (!simPaused) {
            rig.mixer.update(dt * speedRatio);
          }

          const style = app?.hairStyle;
          rig.hairMesh.visible = style ? style !== 'careca' : Math.abs(seed) % 4 !== 3;
          rig.bunMesh.visible = style ? style === 'coque' : Math.abs(seed) % 4 === 1;
          const hasHat = style === 'careca' && Math.abs(seed) % 2 === 0;
          rig.hatBrimMesh.visible = hasHat;
          rig.hatCrownMesh.visible = hasHat;
          rig.backpackMesh.visible =
            clothesWeathered || app?.outfitStyle === 'esportivo' || cit.age <= 22 || (Math.abs(seed >> 4) % 5 === 0);

          (rig.torsoMesh.material as THREE.MeshStandardMaterial).color.setHex(persistedShirtHex);
          (rig.leftArmMesh.material as THREE.MeshStandardMaterial).color.setHex(persistedShirtHex);
          (rig.rightArmMesh.material as THREE.MeshStandardMaterial).color.setHex(persistedShirtHex);
          (rig.leftLegMesh.material as THREE.MeshStandardMaterial).color.setHex(pantsHex);
          (rig.headMesh.material as THREE.MeshStandardMaterial).color.setHex(skinHex);
          (rig.hairMesh.material as THREE.MeshStandardMaterial).color.setHex(hairHex);
          rig.hatMat.color.setHex(HAT_TONES[Math.abs(seed >> 9) % HAT_TONES.length]);
          rig.backpackMat.color.setHex(BACKPACK_TONES[Math.abs(seed >> 11) % BACKPACK_TONES.length]);
        }
      } else if (farIdx < maxFarCitizens) {
        const isMoving =
          (cit.movementState === 'walking' || cit.movementState === 'jogging') && spd >= 0.015;
        const bob = !simPaused && isMoving ? Math.abs(Math.sin(animTime * 6 + i)) * 0.016 : 0;
        const farScale = targetHeightU / 0.475 * (app?.heightScale ?? 1);
        const stepAngle = !simPaused && isMoving ? Math.sin(animTime * 6 + i) * 0.50 : 0;
        _dummy.scale.setScalar(farScale);
        _color.setHex(pantsHex);
        for (const side of [-1, 1]) {
          const offset = side * 0.033 * farScale;
          _dummy.position.set(
            wx + Math.cos(renderYaw) * offset,
            groundY + sitElevation + (0.092 + bob) * farScale,
            wz - Math.sin(renderYaw) * offset,
          );
          _dummy.rotation.set(side * stepAngle, renderYaw, 0, 'YXZ');
          _dummy.updateMatrix();
          const legIdx = farIdx * 2 + (side === 1 ? 1 : 0);
          farLegsInst.setMatrixAt(legIdx, _dummy.matrix);
          farLegsInst.setColorAt(legIdx, _color);
        }

        _dummy.rotation.set(0, renderYaw, 0);
        _dummy.position.set(wx, groundY + sitElevation + (0.26 + bob) * farScale, wz);
        _dummy.updateMatrix();
        farTorsoInst.setMatrixAt(farIdx, _dummy.matrix);
        _color.setHex(persistedShirtHex);
        farTorsoInst.setColorAt(farIdx, _color);

        _dummy.position.set(wx, groundY + sitElevation + (0.415 + bob) * farScale, wz);
        _dummy.updateMatrix();
        farHeadInst.setMatrixAt(farIdx, _dummy.matrix);
        _color.setHex(skinHex);
        farHeadInst.setColorAt(farIdx, _color);
        farIdx++;
      }
    }

    for (let k = nearProcIdx; k < maxDetailedCitizens; k++) {
      humanPool[k].group.visible = false;
    }
    (['adult', 'elder', 'youth'] as CharacterVariantKey[]).forEach((vk) => {
      const pool = glbCharPools[vk];
      for (let k = usedGlbChar[vk]; k < pool.length; k++) {
        pool[k].group.visible = false;
      }
    });

    farLegsInst.count = farIdx * 2;
    farTorsoInst.count = farIdx;
    farHeadInst.count = farIdx;
    farLegsInst.instanceMatrix.needsUpdate = true;
    farTorsoInst.instanceMatrix.needsUpdate = true;
    farHeadInst.instanceMatrix.needsUpdate = true;
    if (farLegsInst.instanceColor) farLegsInst.instanceColor.needsUpdate = true;
    if (farTorsoInst.instanceColor) farTorsoInst.instanceColor.needsUpdate = true;
    if (farHeadInst.instanceColor) farHeadInst.instanceColor.needsUpdate = true;
  };

  const pickVehicleAt = (wx: number, wz: number): VehicleEntity | null => {
    let best: VehicleEntity | null = null;
    let bestDist = 0.72;
    for (const v of vehicles) {
      const d = Math.hypot(v.x - wx, v.z - wz);
      if (d < bestDist) {
        bestDist = d;
        best = v;
      }
    }
    return best;
  };

  const getVehicleById = (id: string) => vehicles.find((v) => v.id === id) || null;

  return {
    vehicles,
    syncRoads,
    update,
    pickVehicleAt,
    getVehicleById,
    dispose: () => {
      systemDisposed = true;
      [
        bodyInst,
        cabInst,
        wheelInst,
        rimInst,
        headLightInst,
        tailLightInst,
        beaconInst,
        signalPoleInst,
        signalHousingInst,
        signalLensInst,
      ].forEach((inst) => {
        scene.remove(inst);
      });
      [farLegsInst, farTorsoInst, farHeadInst].forEach((inst) => {
        scene.remove(inst);
      });
      scene.remove(detailedGroup);
      scene.remove(glbCharGroup);
      scene.remove(glbVehGroup);

      (['adult', 'elder', 'youth'] as CharacterVariantKey[]).forEach((vk) => {
        glbCharPools[vk].forEach((grig) => {
          grig.mixer.stopAllAction();
          assetManager?.releaseInstance(grig.group);
        });
        const tpl = glbCharTemplates[vk];
        if (tpl) assetManager?.releaseInstance(tpl.scene);
      });
      (['hatch', 'sedan', 'bus', 'truck'] as const).forEach((vk) => {
        glbVehPools[vk].forEach((vr) => {
          assetManager?.releaseInstance(vr.group);
        });
        const tpl = glbVehTemplates[vk];
        if (tpl) assetManager?.releaseInstance(tpl.scene);
      });

      humanPool.forEach((rig) => {
        rig.mixer.stopAllAction();
        (rig.torsoMesh.material as THREE.Material).dispose();
        (rig.leftLegMesh.material as THREE.Material).dispose();
        (rig.headMesh.material as THREE.Material).dispose();
        (rig.hairMesh.material as THREE.Material).dispose();
        rig.hatMat.dispose();
        rig.backpackMat.dispose();
      });
      roundedDetailsGeo.dispose();
      signalPostGeo.dispose();
      signalLensGeo.dispose();
      sculptedBodyGeo.dispose();
      slopedCabGeo.dispose();
      wheelGeo.dispose();
      rimGeo.dispose();
      limbSegGeo.dispose();
      armSegGeo.dispose();
      shoeGeo.dispose();
      torsoGeo.dispose();
      backpackGeo.dispose();
      headGeo.dispose();
      eyeGeo.dispose();
      hairGeo.dispose();
      bunGeo.dispose();
      hatBrimGeo.dispose();
      hatCrownGeo.dispose();
      sharedShoeMat.dispose();
      sharedEyeMat.dispose();
      farLegsGeo.dispose();
      carPaintMat.dispose();
      cabinGlassMat.dispose();
      tireMat.dispose();
      rimMat.dispose();
      headlightMat.dispose();
      taillightMat.dispose();
      beaconMat.dispose();
      signalPoleMat.dispose();
      signalLensMat.dispose();
      farTorsoMat.dispose();
      farLegsMat.dispose();
      farHeadMat.dispose();
    },
  };
}
