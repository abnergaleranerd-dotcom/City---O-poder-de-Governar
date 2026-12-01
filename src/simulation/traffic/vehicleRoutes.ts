import {
  BUILDING_CATALOG,
  EmergencyDispatch,
  RoadVehicleSim,
  TileData,
  VehicleRole,
} from '../../types/game';
import { computeBuildingAccess, tileKey } from '../navigation/obstacleSystem';
import { UrbanNavigationCache } from '../navigation/routeCache';
import { smoothVehicleCornerPath, wouldVehicleOverlapAny } from '../navigation/spatialSafety';
import { WORLD_SCALE } from '../worldScale';
import { districtAt, type District, type SafetyOccurrence } from '../civic/publicSafety';
import { isBuildingUsable } from '../civic/civicEngine';

const COMMUTER_COLORS = [0x334155, 0x475569, 0x1e40af, 0x0f766e, 0x991b1b, 0x78350f, 0xd97706, 0xe2e8f0];
const CARGO_COLORS = [0x64748b, 0x0369a1, 0xb45309];

export function pickVehicleEndpointTiles(tiles: TileData[], role: VehicleRole): {
  origins: string[];
  destinations: string[];
} {
  const resRoads: string[] = [];
  const workRoads: string[] = [];
  const cargoOrigins: string[] = [];
  const cargoDests: string[] = [];
  const policeStations: string[] = [];
  const anyRoads: string[] = [];

  for (const t of tiles) {
    if (t.road !== 'none') anyRoads.push(tileKey(t.x, t.z));
    if (!t.building) continue;
    const access = computeBuildingAccess(tiles, t);
    if (!access.adjacentRoadTile) continue;
    const rk = tileKey(access.adjacentRoadTile.x, access.adjacentRoadTile.z);
    const cat = BUILDING_CATALOG[t.building.type].category;

    if (cat === 'residential') resRoads.push(rk);
    if (cat === 'commercial' || cat === 'public') workRoads.push(rk);
    if (cat === 'industrial') cargoOrigins.push(rk);
    if (cat === 'commercial') cargoDests.push(rk);
    if (t.building.type === 'delegacia') policeStations.push(rk);
  }

  if (role === 'cargo') {
    return {
      origins: cargoOrigins.length > 0 ? cargoOrigins : anyRoads,
      destinations: cargoDests.length > 0 ? cargoDests : anyRoads,
    };
  }
  if (role === 'police') {
    return {
      origins: policeStations.length > 0 ? policeStations : anyRoads,
      destinations: anyRoads,
    };
  }
  return {
    origins: resRoads.length > 0 ? resRoads : anyRoads,
    destinations: workRoads.length > 0 ? workRoads : anyRoads,
  };
}

export function spawnPurposefulVehicle(
  id: string,
  role: VehicleRole,
  tiles: TileData[],
  navCache: UrbanNavigationCache,
  seedHint: number,
  existingVehicles: RoadVehicleSim[] = [],
  admit: (vehicle: RoadVehicleSim) => boolean = () => true,
  patrolDistrict?: District,
): RoadVehicleSim | null {
  const endpoints = pickVehicleEndpointTiles(tiles, role);
  const localRoads = patrolDistrict === undefined ? undefined :
    [...navCache.roadGraph.nodes.values()].filter(node => districtAt(node.x) === patrolDistrict).map(node => node.id);
  const destinations = localRoads ?? endpoints.destinations;
  const origins = localRoads && endpoints.origins.every(key => !localRoads.includes(key)) ? localRoads : endpoints.origins;
  if (origins.length === 0 || destinations.length === 0) return null;

  for (let attempt = 0; attempt < 10; attempt++) {
    const oKey = origins[(seedHint + attempt * 5) % origins.length];
    const dKey = destinations[(seedHint * 3 + attempt * 7 + 1) % destinations.length];
    if (oKey === dKey) continue;

    const route = navCache.getRoadPath(oKey, dKey);
    if (!route.found || route.points.length < 2) continue;

    const smoothPoints = smoothVehicleCornerPath(route.points, role);
    const p0 = smoothPoints[0];
    const p1 = smoothPoints[1];
    const yaw = Math.atan2(p1.x - p0.x, p1.z - p0.z);

    let color = COMMUTER_COLORS[seedHint % COMMUTER_COLORS.length];
    let maxSpeed: number = WORLD_SCALE.vehicleSpeedsTile.commuterMax;
    if (role === 'cargo') {
      color = CARGO_COLORS[seedHint % CARGO_COLORS.length];
      maxSpeed = WORLD_SCALE.vehicleSpeedsTile.cargoMax;
    } else if (role === 'police') {
      color = 0x1e293b;
      maxSpeed = WORLD_SCALE.vehicleSpeedsTile.policeMax;
    } else if (role === 'ambulance') {
      color = 0xf8fafc;
      maxSpeed = WORLD_SCALE.vehicleSpeedsTile.emergencyMax;
    } else if (role === 'fire') {
      color = 0xdc2626;
      maxSpeed = WORLD_SCALE.vehicleSpeedsTile.emergencyMax;
    }

    const candidate: RoadVehicleSim = {
      id,
      role,
      color,
      x: p0.x,
      z: p0.z,
      prevX: p0.x,
      prevZ: p0.z,
      yaw,
      prevYaw: yaw,
      speed: 0.25,
      maxSpeed,
      originTileKey: oKey,
      destTileKey: dKey,
      path: smoothPoints,
      pathIndex: 1,
      waitingAtSignal: false,
      waitingForCrosswalk: false,
      braking: false,
      stoppedTime: 0,
    };

    if (existingVehicles.length > 0 && wouldVehicleOverlapAny(candidate, existingVehicles, 0.08, 0.02)) {
      continue;
    }

    if (admit(candidate)) return candidate;
  }
  return null;
}

export function dispatchEmergencyIfNeeded(
  tiles: TileData[],
  vehicles: RoadVehicleSim[],
  dispatches: EmergencyDispatch[],
  navCache: UrbanNavigationCache,
  admit: (vehicle: RoadVehicleSim) => boolean = () => true,
  occurrences: SafetyOccurrence[] = [],
): void {
  if (dispatches.length >= 2) return;

  // Check for real city incidents: conflict/fire risk OR low-health neighborhoods
  const clearance = tiles.find(t => t.conflict?.evictionScheduledDay);
  const occurrence = occurrences.find(event => event.response === 'encaminhada');
  const incident = clearance ?? (occurrence ? tiles.find(tile => tile.x === occurrence.x && tile.z === occurrence.z) : undefined);
  const fireRisk = tiles.find(t => t.conflict?.type === 'dispute');
  const sickTile = tiles.find((t) => t.building && t.healthCoverage < 35);

  const tryCreate = (
    kind: 'ambulance' | 'fire' | 'police',
    stationTypes: string[],
    targetTile: TileData | undefined,
    desc: string,
    occurrenceId?: string,
  ) => {
    if (!targetTile) return;
    const station = stationTypes.flatMap(type => tiles.filter(t => t.building?.type === type && isBuildingUsable(t)))
      .find(available => computeBuildingAccess(tiles, available).adjacentRoadTile);
    if (!station) return;
    const stAccess = computeBuildingAccess(tiles, station);
    const tgAccess = computeBuildingAccess(tiles, targetTile);
    const stKey = stAccess.adjacentRoadTile ? tileKey(stAccess.adjacentRoadTile.x, stAccess.adjacentRoadTile.z) : null;
    const tgKey = targetTile.road !== 'none' ? tileKey(targetTile.x, targetTile.z) :
      tgAccess.adjacentRoadTile ? tileKey(tgAccess.adjacentRoadTile.x, tgAccess.adjacentRoadTile.z) : null;
    if (!stKey || !tgKey || stKey === tgKey) return;
    if (dispatches.some((d) => d.kind === kind)) return;

    const route = navCache.getRoadPath(stKey, tgKey);
    if (!route.found || route.points.length < 2) return;

    const smoothPoints = smoothVehicleCornerPath(route.points, kind);
    const vehicleId = `emg_${kind}_${Date.now().toString(36).slice(-4)}`;
    const p0 = smoothPoints[0];
    const p1 = smoothPoints[1];
    const yaw = Math.atan2(p1.x - p0.x, p1.z - p0.z);
    const candidate: RoadVehicleSim = {
      id: vehicleId,
      role: kind,
      color: kind === 'fire' ? 0xdc2626 : kind === 'ambulance' ? 0xf8fafc : 0x1e293b,
      x: p0.x,
      z: p0.z,
      prevX: p0.x,
      prevZ: p0.z,
      yaw,
      prevYaw: yaw,
      speed: 0.45,
      maxSpeed: WORLD_SCALE.vehicleSpeedsTile.emergencyMax,
      originTileKey: stKey,
      destTileKey: tgKey,
      path: smoothPoints,
      pathIndex: 1,
      waitingAtSignal: false,
      waitingForCrosswalk: false,
      braking: false,
      stoppedTime: 0,
      incidentTileKey: tgKey,
      returningToBase: false,
    };
    if (wouldVehicleOverlapAny(candidate, vehicles, 0.05, 0.015)) return;

    if (!admit(candidate)) return;
    vehicles.push(candidate);

    dispatches.push({
      id: `disp_${vehicleId}`,
      kind,
      stationTileKey: stKey,
      targetTileKey: tgKey,
      vehicleId,
      status: 'en_route',
      timer: 0,
      description: desc,
      occurrenceId,
    });
  };

  if (incident) tryCreate('police', ['delegacia', 'prefeitura'], incident, 'Viatura em atendimento a ocorrência urbana.', clearance ? undefined : occurrence?.id);
  if (fireRisk) tryCreate('fire', ['bombeiros'], fireRisk, 'Caminhão dos bombeiros em deslocamento preventivo.');
  if (sickTile) {
    tryCreate('ambulance', ['hospital', 'posto_saude'], sickTile, 'Ambulância em atendimento domiciliar.');
  }
}
