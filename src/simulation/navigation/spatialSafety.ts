import {
  CitizenAgent,
  GRID_SIZE,
  PathPoint,
  RoadVehicleSim,
  TileData,
} from '../../types/game';
import { WORLD_SCALE, worldToTileOffset } from '../worldScale';
import { isWaterObstacle, tileKey } from './obstacleSystem';
import { RoadNode } from './roadGraph';
import {
  isCircleBlocked,
  UrbanWorldObject,
  UrbanWorldRegistry,
  WorldObjectCategory,
  WorldObjectKind,
} from './worldRegistry';

export type CollisionCategory =
  | 'pedestrian'
  | 'vehicle'
  | 'building'
  | 'wall'
  | 'fence'
  | 'vegetation'
  | 'street_furniture'
  | 'infrastructure'
  | 'water'
  | 'terrain'
  | 'interior_object';

const ALL_SOLID_CATEGORIES: CollisionCategory[] = [
  'pedestrian',
  'vehicle',
  'building',
  'wall',
  'fence',
  'vegetation',
  'street_furniture',
  'infrastructure',
  'water',
];

const COLLISION_MATRIX: Record<CollisionCategory, ReadonlySet<CollisionCategory>> = {
  pedestrian: new Set<CollisionCategory>([...ALL_SOLID_CATEGORIES, 'interior_object']),
  vehicle: new Set<CollisionCategory>(ALL_SOLID_CATEGORIES),
  building: new Set<CollisionCategory>([
    'pedestrian',
    'vehicle',
    'building',
    'wall',
    'fence',
    'vegetation',
    'street_furniture',
    'infrastructure',
    'water',
  ]),
  wall: new Set<CollisionCategory>([
    'pedestrian',
    'vehicle',
    'building',
    'wall',
    'fence',
    'vegetation',
    'street_furniture',
    'infrastructure',
    'water',
  ]),
  fence: new Set<CollisionCategory>([
    'pedestrian',
    'vehicle',
    'building',
    'wall',
    'fence',
    'vegetation',
    'street_furniture',
    'infrastructure',
    'water',
  ]),
  vegetation: new Set<CollisionCategory>([
    'pedestrian',
    'vehicle',
    'building',
    'wall',
    'fence',
    'vegetation',
    'street_furniture',
    'infrastructure',
    'water',
  ]),
  street_furniture: new Set<CollisionCategory>([
    'pedestrian',
    'vehicle',
    'building',
    'wall',
    'fence',
    'vegetation',
    'street_furniture',
    'infrastructure',
    'water',
  ]),
  infrastructure: new Set<CollisionCategory>([
    'pedestrian',
    'vehicle',
    'building',
    'wall',
    'fence',
    'vegetation',
    'street_furniture',
    'infrastructure',
    'water',
  ]),
  water: new Set<CollisionCategory>(ALL_SOLID_CATEGORIES),
  terrain: new Set<CollisionCategory>(),
  interior_object: new Set<CollisionCategory>(['pedestrian', 'interior_object']),
};

export function canCategoriesCollide(a: CollisionCategory, b: CollisionCategory): boolean {
  return COLLISION_MATRIX[a]?.has(b) ?? false;
}

export function mapWorldObjectToCollisionCategory(
  kind: WorldObjectKind,
  category: WorldObjectCategory,
): CollisionCategory {
  if (kind === 'water_shore') return 'water';
  if (kind === 'vehicle') return 'vehicle';
  if (kind === 'building') return 'building';
  if (kind === 'perimeter_wall') return 'fence';
  if (kind === 'tree' || kind === 'hedge') return 'vegetation';
  if (kind === 'bench' || kind === 'fountain' || kind === 'bus_shelter') return 'street_furniture';
  if (kind === 'street_lamp' || kind === 'traffic_signal') return 'infrastructure';
  if (category === 'terrain') return 'terrain';
  return 'street_furniture';
}

export interface Obb2D {
  x: number;
  z: number;
  halfW: number;
  halfD: number;
  rotationRad: number;
}

export interface ObbOverlapResult {
  overlap: boolean;
  minPenetration: number;
  normalX: number;
  normalZ: number;
}

function getObbAxes(obb: Obb2D): {
  ux: number;
  uz: number;
  vx: number;
  vz: number;
} {
  const c = Math.cos(obb.rotationRad);
  const s = Math.sin(obb.rotationRad);
  // Matches Three.js group.rotation.y = rad:
  // local +X -> (cos, -sin), local +Z -> (sin, cos)
  return {
    ux: c,
    uz: -s,
    vx: s,
    vz: c,
  };
}

/**
 * Exact 2D Separating Axis Theorem (SAT) overlap test between two oriented bounding boxes.
 */
export function testObbOverlap(a: Obb2D, b: Obb2D, padding = 0): ObbOverlapResult {
  const ax = getObbAxes(a);
  const bx = getObbAxes(b);

  const aHW = Math.max(0.001, a.halfW + padding);
  const aHD = Math.max(0.001, a.halfD + padding);
  const bHW = Math.max(0.001, b.halfW + padding);
  const bHD = Math.max(0.001, b.halfD + padding);

  const dx = b.x - a.x;
  const dz = b.z - a.z;

  const axes: Array<[number, number]> = [
    [ax.ux, ax.uz],
    [ax.vx, ax.vz],
    [bx.ux, bx.uz],
    [bx.vx, bx.vz],
  ];

  let minPen = Infinity;
  let bestNx = 0;
  let bestNz = 0;

  for (let i = 0; i < axes.length; i++) {
    const [nx, nz] = axes[i];
    const centerProj = Math.abs(dx * nx + dz * nz);
    const projA = aHW * Math.abs(ax.ux * nx + ax.uz * nz) + aHD * Math.abs(ax.vx * nx + ax.vz * nz);
    const projB = bHW * Math.abs(bx.ux * nx + bx.uz * nz) + bHD * Math.abs(bx.vx * nx + bx.vz * nz);
    const pen = projA + projB - centerProj;
    if (pen <= 0) {
      return { overlap: false, minPenetration: 0, normalX: 0, normalZ: 0 };
    }
    if (pen < minPen) {
      minPen = pen;
      const sign = dx * nx + dz * nz >= 0 ? 1 : -1;
      bestNx = nx * sign;
      bestNz = nz * sign;
    }
  }

  return {
    overlap: true,
    minPenetration: minPen,
    normalX: bestNx,
    normalZ: bestNz,
  };
}

export function testObbVsCircle(
  obb: Obb2D,
  cx: number,
  cz: number,
  radius: number,
): { overlap: boolean; dist: number; normalX: number; normalZ: number } {
  const c = Math.cos(obb.rotationRad);
  const s = Math.sin(obb.rotationRad);
  const relX = cx - obb.x;
  const relZ = cz - obb.z;
  const lx = relX * c - relZ * s;
  const lz = relX * s + relZ * c;

  const clampedX = Math.max(-obb.halfW, Math.min(obb.halfW, lx));
  const clampedZ = Math.max(-obb.halfD, Math.min(obb.halfD, lz));
  const dlx = lx - clampedX;
  const dlz = lz - clampedZ;
  const dSq = dlx * dlx + dlz * dlz;

  if (dSq >= radius * radius) {
    return { overlap: false, dist: Math.sqrt(dSq), normalX: 0, normalZ: 0 };
  }

  let lnx = 0;
  let lnz = 0;
  if (dSq > 1e-8) {
    const d = Math.sqrt(dSq);
    lnx = dlx / d;
    lnz = dlz / d;
  } else {
    const penX = obb.halfW - Math.abs(lx);
    const penZ = obb.halfD - Math.abs(lz);
    if (penX < penZ) lnx = lx >= 0 ? 1 : -1;
    else lnz = lz >= 0 ? 1 : -1;
  }

  const nx = lnx * c + lnz * s;
  const nz = -lnx * s + lnz * c;
  return { overlap: true, dist: Math.sqrt(dSq), normalX: nx, normalZ: nz };
}

export function testObbVsWorldObject(
  obb: Obb2D,
  obj: UrbanWorldObject,
  padding = 0,
): boolean {
  if (obj.shape === 'circle') {
    const r = (obj.kind === 'tree' ? obj.trunkRadius ?? obj.radius : obj.radius) + padding;
    return testObbVsCircle(obb, obj.x, obj.z, Math.max(0.001, r)).overlap;
  }
  const objObb: Obb2D = {
    x: obj.x,
    z: obj.z,
    halfW: obj.halfW,
    halfD: obj.halfD,
    rotationRad: obj.rotationRad,
  };
  return testObbOverlap(obb, objObb, padding).overlap;
}

/**
 * Checks whether a tree blocks a circle at height `agentHeightM` (using trunk vs canopy clearance).
 */
export function doesTreeBlockAtHeight(
  px: number,
  pz: number,
  circleRadius: number,
  tree: UrbanWorldObject,
  agentHeightM: number = WORLD_SCALE.adultAvgHeightM,
): { hit: boolean; normalX: number; normalZ: number } {
  const trunkRadius = tree.trunkRadius ?? tree.radius;
  const canopyRadius = tree.canopyRadius ?? trunkRadius;
  const canopyMinY = tree.canopyMinY ?? 2.05;
  const effectiveRadius = agentHeightM > canopyMinY ? Math.max(trunkRadius, canopyRadius) : trunkRadius;

  const dx = px - tree.x;
  const dz = pz - tree.z;
  const minDist = circleRadius + effectiveRadius;
  const dSq = dx * dx + dz * dz;
  if (dSq < minDist * minDist) {
    const d = Math.sqrt(dSq) || 0.0001;
    return { hit: true, normalX: dx / d, normalZ: dz / d };
  }
  return { hit: false, normalX: 0, normalZ: 0 };
}

function hashStr(str: string): number {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return Math.abs(h);
}

export type VehicleRenderKind = keyof typeof WORLD_SCALE.vehicleSpecs;

export function getVehicleRenderKind(v: RoadVehicleSim): VehicleRenderKind {
  if (v.role === 'bus') return 'bus';
  if (v.role === 'cargo') return 'truck';
  if (v.role === 'police') return 'police';
  if (v.role === 'ambulance') return 'ambulance';
  if (v.role === 'fire') return 'fire';
  const seed = hashStr(v.id);
  const commuterKinds: VehicleRenderKind[] = ['moto', 'hatch', 'sedan', 'suv', 'pickup', 'van'];
  return commuterKinds[seed % commuterKinds.length];
}

export function getVehicleSpecAndLane(v: RoadVehicleSim): {
  kind: VehicleRenderKind;
  widthU: number;
  lengthU: number;
  heightU: number;
  laneOffU: number;
  centerX: number;
  centerZ: number;
  obb: Obb2D;
} {
  const kind = getVehicleRenderKind(v);
  const spec = WORLD_SCALE.vehicleSpecs[kind];
  const laneOffU =
    kind === 'moto'
      ? 0.17
      : kind === 'bus' || kind === 'truck' || kind === 'fire'
        ? 0.27
        : 0.24;
  const dirX = Math.sin(v.yaw);
  const dirZ = Math.cos(v.yaw);
  const centerX = v.x - dirZ * worldToTileOffset(laneOffU);
  const centerZ = v.z + dirX * worldToTileOffset(laneOffU);
  return {
    kind,
    widthU: spec.width,
    lengthU: spec.length,
    heightU: spec.height,
    laneOffU,
    centerX,
    centerZ,
    obb: {
      x: centerX,
      z: centerZ,
      halfW: worldToTileOffset(spec.width) * 0.5,
      halfD: worldToTileOffset(spec.length) * 0.5,
      rotationRad: v.yaw,
    },
  };
}

export function getVehicleObb(v: RoadVehicleSim, padWidth = 0, padLength = 0): Obb2D {
  const info = getVehicleSpecAndLane(v);
  return {
    ...info.obb,
    halfW: Math.max(0.01, info.obb.halfW + padWidth),
    halfD: Math.max(0.01, info.obb.halfD + padLength),
  };
}

export function vehicleTouchesSolid(obb: Obb2D, registry: UrbanWorldRegistry): boolean {
  const bucket = registry.spatialBuckets.get(tileKey(Math.round(obb.x), Math.round(obb.z)));
  if (!bucket) return false;
  return bucket.some(object => !object.walkable && object.kind !== 'vehicle' &&
    testObbVsWorldObject(obb, object));
}

export function getVehiclePedestrianProbe(vehicle: RoadVehicleSim, distanceToTurn = Infinity): Obb2D {
  const body = getVehicleObb(vehicle);
  const lookAhead = Math.min(distanceToTurn, 0.22 + vehicle.speed * 0.3);
  return {
    ...body,
    x: body.x + Math.sin(vehicle.yaw) * lookAhead / 2,
    z: body.z + Math.cos(vehicle.yaw) * lookAhead / 2,
    halfD: body.halfD + lookAhead / 2,
  };
}

export function wouldVehicleOverlapAny(
  candidate: RoadVehicleSim,
  vehicles: RoadVehicleSim[],
  extraLengthMargin = 0.06,
  extraWidthMargin = 0.015,
): boolean {
  const candObb = getVehicleObb(candidate, extraWidthMargin, extraLengthMargin);
  for (let i = 0; i < vehicles.length; i++) {
    const other = vehicles[i];
    if (other.id === candidate.id) continue;
    if (Math.hypot(other.x - candidate.x, other.z - candidate.z) > 1.45) continue;
    const otherObb = getVehicleObb(other, 0.005, 0.02);
    if (testObbOverlap(candObb, otherObb).overlap) {
      return true;
    }
  }
  return false;
}

/**
 * Checks forward swept bumper box & same/crossing conflict against all other vehicles.
 */
export function hasForwardVehicleConflict(
  v: RoadVehicleSim,
  dirX: number,
  dirZ: number,
  vehicles: RoadVehicleSim[],
  lookAheadExtraTile = 0.19,
): boolean {
  const selfInfo = getVehicleSpecAndLane(v);
  const forwardLook = lookAheadExtraTile + Math.min(0.24, v.speed * 0.35);
  const probeObb: Obb2D = {
    x: selfInfo.centerX + dirX * (forwardLook * 0.5),
    z: selfInfo.centerZ + dirZ * (forwardLook * 0.5),
    halfW: selfInfo.obb.halfW + 0.018,
    halfD: selfInfo.obb.halfD + forwardLook * 0.5,
    rotationRad: v.yaw,
  };

  for (let i = 0; i < vehicles.length; i++) {
    const other = vehicles[i];
    if (other.id === v.id) continue;
    if (Math.hypot(other.x - v.x, other.z - v.z) > 1.5) continue;
    const otherObb = getVehicleObb(other, 0.012, 0.03);
    if (!testObbOverlap(probeObb, otherObb).overlap) continue;

    // Only brake if the other vehicle is ahead or laterally intersecting our forward path
    const relX = otherObb.x - selfInfo.centerX;
    const relZ = otherObb.z - selfInfo.centerZ;
    const aheadDot = relX * dirX + relZ * dirZ;
    if (aheadDot > -selfInfo.obb.halfD * 0.25) {
      return true;
    }
  }
  return false;
}

/**
 * Smooths 90-degree corners in a road tile path so vehicles curve around intersections
 * without sharp snapping or clipping corners.
 * All inserted intermediate points remain within ±0.44 tiles of the corner tile center,
 * so `tileKey(Math.round(pt.x), Math.round(pt.z))` still resolves to the corner road node.
 */
export function smoothVehicleCornerPath(points: PathPoint[], role?: RoadVehicleSim['role']): PathPoint[] {
  const radius = role === 'bus' || role === 'cargo' || role === 'fire' ? 0.44 : 0.32;
  if (points.length < 3) return points;
  const out: PathPoint[] = [points[0]];
  for (let i = 1; i < points.length - 1; i++) {
    const prev = points[i - 1];
    const curr = points[i];
    const next = points[i + 1];

    const inDx = curr.x - prev.x;
    const inDz = curr.z - prev.z;
    const outDx = next.x - curr.x;
    const outDz = next.z - curr.z;
    const inLen = Math.hypot(inDx, inDz);
    const outLen = Math.hypot(outDx, outDz);

    if (inLen > 0.2 && outLen > 0.2) {
      const dot = (inDx * outDx + inDz * outDz) / (inLen * outLen);
      if (dot < 0.55) {
        const pull = Math.min(radius, inLen * 0.44, outLen * 0.44);
        const ax = curr.x - (inDx / inLen) * pull;
        const az = curr.z - (inDz / inLen) * pull;
        const bx = curr.x + (outDx / outLen) * pull;
        const bz = curr.z + (outDz / outLen) * pull;
        for (const t of [0, 0.33, 0.67, 1]) {
          const omt = 1 - t;
          out.push({
            x: omt * omt * ax + 2 * omt * t * curr.x + t * t * bx,
            z: omt * omt * az + 2 * omt * t * curr.z + t * t * bz,
          });
        }
        continue;
      }
    }
    out.push(curr);
  }
  out.push(points[points.length - 1]);
  return out;
}

export interface IntersectionReservation {
  tileKey: string;
  vehicleId: string;
  dirX: number;
  dirZ: number;
  reservedAtSim: number;
  entered?: boolean;
}

export type IntersectionReservationMap = Map<string, IntersectionReservation>;

export function releaseVehicleIntersectionReservations(
  reservations: IntersectionReservationMap,
  vehicleId: string,
  keepTileKey?: string,
): void {
  for (const [k, res] of reservations.entries()) {
    if (res.vehicleId === vehicleId && k !== keepTileKey) {
      reservations.delete(k);
    }
  }
}

export function reconcileIntersectionReservations(
  reservations: IntersectionReservationMap,
  vehicles: RoadVehicleSim[],
  simTime: number,
): void {
  const byId = new Map<string, RoadVehicleSim>();
  for (let i = 0; i < vehicles.length; i++) {
    byId.set(vehicles[i].id, vehicles[i]);
  }
  for (const [key, res] of reservations.entries()) {
    const v = byId.get(res.vehicleId);
    if (!v) {
      reservations.delete(key);
      continue;
    }
    const [txStr, tzStr] = key.split(',');
    const tx = Number(txStr);
    const tz = Number(tzStr);
    const dist = Math.hypot(v.x - tx, v.z - tz);
    const occupiesJunction = testObbOverlap(getVehicleObb(v), {
      x: tx, z: tz, halfW: 0.32, halfD: 0.32, rotationRad: 0,
    }).overlap;
    if (occupiesJunction) res.entered = true;
    if ((res.entered && !occupiesJunction) || (!res.entered && (dist > 1.4 || simTime - res.reservedAtSim > 10))) {
      reservations.delete(key);
    }
  }
}

export function tryReserveIntersection(
  reservations: IntersectionReservationMap,
  nodeKey: string,
  vehicle: RoadVehicleSim,
  dirX: number,
  dirZ: number,
  roadNodes: Map<string, RoadNode>,
  simTime: number,
): boolean {
  const node = roadNodes.get(nodeKey);
  if (!node || !node.isIntersection) return true;

  const existing = reservations.get(nodeKey);
  if (!existing || existing.vehicleId === vehicle.id) {
    reservations.set(nodeKey, {
      tileKey: nodeKey,
      vehicleId: vehicle.id,
      dirX,
      dirZ,
      reservedAtSim: existing?.vehicleId === vehicle.id ? existing.reservedAtSim : simTime,
      entered: existing?.vehicleId === vehicle.id ? existing.entered : false,
    });
    return true;
  }

  return false;
}

export interface PhysicalOverlapItem {
  kind: 'vehicle-vehicle' | 'pedestrian-pedestrian' | 'pedestrian-static' | 'vehicle-static' | 'static-static';
  idA: string;
  idB: string;
  x: number;
  z: number;
  reason: string;
}

export interface WorldPhysicalOverlapReport {
  total: number;
  vehicleOverlaps: number;
  pedestrianOverlaps: number;
  staticOverlaps: number;
  items: PhysicalOverlapItem[];
}

/**
 * Counts actual invalid simultaneous spatial overlaps (strictly separated from `collisionHits`,
 * which tracks prevented collision attempts).
 */
export function scanWorldPhysicalOverlaps(
  tiles: TileData[],
  registry: UrbanWorldRegistry,
  citizens: CitizenAgent[],
  vehicles: RoadVehicleSim[],
): WorldPhysicalOverlapReport {
  const items: PhysicalOverlapItem[] = [];
  let vehicleOverlaps = 0;
  let pedestrianOverlaps = 0;
  let staticOverlaps = 0;

  // 1. Vehicle vs Vehicle SAT check (tiny negative tolerance -0.008 allows grazing without false-positive)
  const vehicleObbs = vehicles.map((v) => ({ v, obb: getVehicleObb(v) }));
  for (let i = 0; i < vehicleObbs.length; i++) {
    for (let j = i + 1; j < vehicleObbs.length; j++) {
      const a = vehicleObbs[i];
      const b = vehicleObbs[j];
      if (Math.hypot(a.obb.x - b.obb.x, a.obb.z - b.obb.z) > 1.35) continue;
      if (testObbOverlap(a.obb, b.obb, -0.008).overlap) {
        vehicleOverlaps += 1;
        items.push({
          kind: 'vehicle-vehicle',
          idA: a.v.id,
          idB: b.v.id,
          x: (a.obb.x + b.obb.x) * 0.5,
          z: (a.obb.z + b.obb.z) * 0.5,
          reason: `Sobreposição entre veículos (${a.v.id} / ${b.v.id})`,
        });
      }
    }
  }

  // 2. Pedestrian vs Pedestrian & Pedestrian vs Static Solid
  const pedR = WORLD_SCALE.pedestrianRadiusTile;
  const activePeds = citizens.filter(
    (c) => !c.insideBuildingId && !c.benchPhase && Number.isFinite(c.x) && Number.isFinite(c.z),
  );
  for (let i = 0; i < activePeds.length; i++) {
    const ca = activePeds[i];
    for (let j = i + 1; j < activePeds.length; j++) {
      const cb = activePeds[j];
      const d = Math.hypot(ca.x - cb.x, ca.z - cb.z);
      if (d < pedR * 1.35) {
        pedestrianOverlaps += 1;
        items.push({
          kind: 'pedestrian-pedestrian',
          idA: ca.id,
          idB: cb.id,
          x: (ca.x + cb.x) * 0.5,
          z: (ca.z + cb.z) * 0.5,
          reason: `Sobreposição física entre cidadãos (${ca.name} / ${cb.name})`,
        });
      }
    }

    const staticCheck = isCircleBlocked(registry, tiles, ca.x, ca.z, pedR * 0.72, {
      allowedBuildingId: ca.targetBuildingId,
      allowedSpotId: ca.occupiedSpotId,
    });
    if (staticCheck.blocked && staticCheck.kind !== 'vehicle') {
      pedestrianOverlaps += 1;
      items.push({
        kind: 'pedestrian-static',
        idA: ca.id,
        idB: staticCheck.objectId ?? 'static',
        x: ca.x,
        z: ca.z,
        reason: `Pedestre dentro de obstáculo (${staticCheck.reason ?? staticCheck.kind})`,
      });
    }
  }

  // 3. Vehicle vs Static Buildings/Fences/Water/Trees
  for (let i = 0; i < vehicleObbs.length; i++) {
    const { v, obb } = vehicleObbs[i];
    const cx = Math.max(0, Math.min(GRID_SIZE - 1, Math.round(obb.x)));
    const cz = Math.max(0, Math.min(GRID_SIZE - 1, Math.round(obb.z)));
    const checked = new Set<string>();
    for (let dz = -1; dz <= 1; dz++) {
      for (let dx = -1; dx <= 1; dx++) {
        const bucket = registry.spatialBuckets.get(tileKey(cx + dx, cz + dz));
        if (!bucket) continue;
        for (let bi = 0; bi < bucket.length; bi++) {
          const obj = bucket[bi];
          if (checked.has(obj.id)) continue;
          checked.add(obj.id);
          if (obj.walkable) continue;
          if (testObbVsWorldObject(obb, obj, -0.01)) {
            vehicleOverlaps += 1;
            items.push({
              kind: 'vehicle-static',
              idA: v.id,
              idB: obj.id,
              x: obb.x,
              z: obb.z,
              reason: `Veículo invadindo ${obj.label ?? obj.kind}`,
            });
          }
        }
      }
    }
  }

  // 4. Static vs Static (e.g. trees/furniture/buildings illegally intersecting roads, buildings, or water)
  for (let i = 0; i < registry.objects.length; i++) {
    const obj = registry.objects[i];
    if (obj.kind === 'tree' || obj.kind === 'bench' || obj.kind === 'bus_shelter' || obj.kind === 'street_lamp') {
      const tx = Math.round(obj.x);
      const tz = Math.round(obj.z);
      const tile = tx >= 0 && tz >= 0 && tx < GRID_SIZE && tz < GRID_SIZE ? tiles[tz * GRID_SIZE + tx] : null;
      if (tile && isWaterObstacle(tile)) {
        staticOverlaps += 1;
        items.push({
          kind: 'static-static',
          idA: obj.id,
          idB: `water_${tx}_${tz}`,
          x: obj.x,
          z: obj.z,
          reason: `${obj.label ?? obj.kind} sobre água`,
        });
      }
      if (obj.kind === 'tree' && tile && tile.road !== 'none') {
        const roadHalf = worldToTileOffset(
          tile.road === 'avenida' ? WORLD_SCALE.avenueAsphaltWidthU : WORLD_SCALE.streetAsphaltWidthU,
        ) * 0.5;
        const distCenter = Math.max(Math.abs(obj.x - tile.x), Math.abs(obj.z - tile.z));
        if (distCenter < roadHalf) {
          staticOverlaps += 1;
          items.push({
            kind: 'static-static',
            idA: obj.id,
            idB: `road_${tx}_${tz}`,
            x: obj.x,
            z: obj.z,
            reason: `${obj.label ?? obj.kind} sobre leito viário`,
          });
        }
      }
    }
  }

  return {
    total: vehicleOverlaps + pedestrianOverlaps + staticOverlaps,
    vehicleOverlaps,
    pedestrianOverlaps,
    staticOverlaps,
    items: items.slice(0, 48),
  };
}
