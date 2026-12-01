import { BUILDING_CATALOG, GRID_SIZE, type BuildingTypeId, type CityIndicators, type Household, type TileData } from '../../types/game';
import { CARDINAL_DIRS, computeFacingRoadRotation } from '../navigation/obstacleSystem';
import { initializeBuildingLifecycle } from './buildingLifecycle';
import { inferBuildingZone } from './zoningEngine';

export function adjacentRoads(tiles: TileData[], tile: TileData): TileData[] {
  const neighbors: TileData[] = [];
  for (const [dx, dz] of [[0, 1], [1, 0], [0, -1], [-1, 0]]) {
    const x = tile.x + dx;
    const z = tile.z + dz;
    if (x < 0 || x >= GRID_SIZE || z < 0 || z >= GRID_SIZE) continue;
    const next = tiles[z * GRID_SIZE + x];
    if (next && next.road !== 'none') neighbors.push(next);
  }
  return neighbors;
}

interface UtilityCapacity {
  totalPowerCapacity: number;
  totalPowerDemand: number;
  totalWaterCapacity: number;
  totalWaterDemand: number;
}

export function stepPrivateDevelopment(
  tiles: TileData[],
  households: Household[],
  indicators: CityIndicators,
  utilities: UtilityCapacity,
  day: number,
): string | undefined {
  if (day % 4 !== 0) return;
  const occupiedHomes = tiles.reduce((n, tile) => n + (tile.building && BUILDING_CATALOG[tile.building.type].housingCapacity > 0 ? 1 : 0), 0);
  const markets = tiles.reduce((n, tile) => n + (tile.building && BUILDING_CATALOG[tile.building.type].category === 'commercial' && tile.building.constructionStage !== 'abandoned' ? 1 : 0), 0);
  const housingDemand = indicators.housingDeficit > 0 || households.some(h => !h.residenceBuildingId) ||
    indicators.population >= indicators.housingCapacity * 0.82 || occupiedHomes < 9;
  const retailDemand = indicators.population >= (markets + 1) * 42;
  const projectSites = tiles.filter(tile => {
    if (tile.building || tile.road !== 'none' || tile.conflict || tile.terrain === 'waterfront' ||
      !tile.hasPower || !tile.hasWater || (tile.civic?.depth ?? 0) >= 0.15) return false;
    const zonedPublicLot = tile.ownerType === 'public' && (tile.zone === 'residential' || tile.zone === 'commercial');
    if (!zonedPublicLot && !tile.concessionActive && tile.ownerType !== 'available' && tile.ownerType !== 'private') return false;
    return adjacentRoads(tiles, tile).some(road => (road.civic?.depth ?? 0) < 0.45 && (road.civic?.pavement ?? 100) >= 28);
  });

  const projects = projectSites.flatMap(tile => {
    const type: BuildingTypeId | undefined =
      tile.zone === 'commercial' ? (retailDemand ? (tile.landValue >= 56000 ? 'mercado' : 'loja') : undefined) :
      !tile.zone || tile.zone === 'none' || tile.zone === 'residential' ?
        (housingDemand ? (tile.landValue >= 65000 ? 'casa_media' : 'casa_popular') :
          retailDemand && (!tile.zone || tile.zone === 'none') ? 'loja' : undefined) : undefined;
    if (!type) return [];
    const def = BUILDING_CATALOG[type];
    if (utilities.totalPowerDemand + def.powerDemand > utilities.totalPowerCapacity ||
        utilities.totalWaterDemand + def.waterDemand > utilities.totalWaterCapacity) return [];
    const score = (tile.zone && tile.zone !== 'none' ? 20 : 0) + (tile.concessionActive ? 14 : 0) +
      (tile.plannedDistrict ? 5 : 0) + Math.min(14, tile.landValue / 6500) + ((tile.x * 19 + tile.z * 31 + day) % 11);
    return [{ tile, type, score }];
  }).sort((a, b) => b.score - a.score);
  const project = projects[0];
  if (!project) return;

  const { tile, type } = project;
  const residential = BUILDING_CATALOG[type].category === 'residential';
  const previousBuilders = new Set(tiles.map(t => t.building?.builderHouseholdId));
  const household = residential ? households.find(h => !h.residenceBuildingId && !previousBuilders.has(h.id) &&
    (h.totalIncome ?? 0) >= (type === 'casa_media' ? 6000 : 2200) &&
    h.memberIds.length <= Math.max(2, Math.round(BUILDING_CATALOG[type].housingCapacity / 8))) : undefined;
  const ownerName = household ? `Família ${household.surname}` : residential ? 'Cooperativa de Moradores' : 'Comerciantes do bairro';
  const rotation = computeFacingRoadRotation(tiles, tile.x, tile.z, 0);
  const roads = adjacentRoads(tiles, tile);
  const facing = CARDINAL_DIRS.find(dir => dir.rotation === rotation);
  const road = roads.find(r => r.x === tile.x + (facing?.dx ?? 0) && r.z === tile.z + (facing?.dz ?? 0)) ?? roads[0];
  if (tile.ownerType !== 'public') {
    tile.ownerType = 'private';
    tile.ownerName = ownerName;
  }
  tile.concessionActive = false;
  tile.building = initializeBuildingLifecycle({
    id: `private_${tile.x}_${tile.z}_${day}`, type, level: 1, rotation, ownerType: 'private', ownerName,
    builderHouseholdId: household?.id, powered: true, watered: true, connectedRoad: true, condition: 100, builtAtDay: day,
    variantSeed: tile.x * 41 + tile.z * 83 + day,
    entranceTile: { x: road.x, z: road.z },
    occupantIds: [],
  }, false);
  tile.zone = inferBuildingZone(tile);
  tile.building.zone = tile.zone;
  return `${ownerName} iniciou a obra de ${BUILDING_CATALOG[type].name} no lote (${tile.x}, ${tile.z}).`;
}

export const OCCUPATION_SHELTERS = [
  { x: -0.35, z: -0.20, w: 0.54, d: 0.48 },
  { x: 0.32, z: 0.25, w: 0.47, d: 0.46 },
  { x: 0.35, z: -0.45, w: 0.41, d: 0.43 },
] as const;

export function stepOccupations(tiles: TileData[], households: Household[], day: number): string[] {
  const alerts: string[] = [];
  const unhoused = new Set(households.filter(h => !h.residenceBuildingId && !h.shelterBuildingId).map(h => h.id));
  const assigned = new Set<string>();
  for (const tile of tiles) {
    const conflict = tile.conflict;
    if (!conflict || conflict.type !== 'occupation') continue;
    const occupants = (conflict.householdIds ?? []).filter(id => unhoused.has(id));
    for (const id of occupants) assigned.add(id);
    const daysActive = conflict.daysActive + 1;
    const severity = daysActive >= 12 && occupants.length >= 2 ? 3 : daysActive >= 5 ? 2 : conflict.severity;
    tile.conflict = {
      ...conflict, daysActive, severity, householdIds: occupants,
      title: severity === 3 ? 'Assentamento informal' : conflict.title,
    };
    if (severity === 3 && conflict.severity < 3) alerts.push(`A ocupação em (${tile.x}, ${tile.z}) passou a ter moradias improvisadas.`);
  }
  if (day % 3 !== 0) return alerts;
  const newcomers = [...unhoused].filter(id => !assigned.has(id));
  const camp = tiles.find(tile => tile.conflict?.type === 'occupation' &&
    (tile.conflict.householdIds?.length ?? 0) < 8 && !tile.conflict.evictionRequestedDay && (tile.civic?.depth ?? 0) < 0.25);
  if (camp?.conflict && newcomers.length > 0) {
    const current = camp.conflict.householdIds ?? [];
    camp.conflict.householdIds = [...current, ...newcomers.slice(0, Math.min(2, 8 - current.length))];
    return alerts;
  }
  if (newcomers.length < 2) return alerts;

  const lot = tiles.find(tile => !tile.building && tile.road === 'none' && !tile.conflict &&
    tile.terrain !== 'waterfront' && !tile.concessionActive && !tile.plannedDistrict &&
    (!tile.zone || tile.zone === 'none' || tile.zone === 'residential') &&
    (tile.civic?.depth ?? 0) < 0.15 && adjacentRoads(tiles, tile).length > 0);
  if (!lot) return alerts;
  lot.conflict = {
    id: `occupation_${lot.x}_${lot.z}_${day}`, type: 'occupation', title: 'Ocupação por Moradia Digna',
    groupName: 'Famílias do bairro', severity: 1, daysActive: 0, householdIds: newcomers.slice(0, 3),
  };
  alerts.push(`Famílias sem moradia montaram uma ocupação no lote (${lot.x}, ${lot.z}).`);
  return alerts;
}
