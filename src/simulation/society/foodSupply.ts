import { GRID_SIZE, type CitizenAgent, type EconomyState, type TileData } from '../../types/game';
import { buildRoadGraph } from '../navigation/roadGraph';
import { CARDINAL_DIRS, tileKey } from '../navigation/obstacleSystem';
import { districtAt, type District } from '../civic/publicSafety';

const FOOD_CAPACITY: Readonly<Partial<Record<NonNullable<TileData['building']>['type'], number>>> = {
  mercado: 140,
  padaria: 75,
  restaurante: 65,
  restaurante_popular: 120,
  shopping: 180,
};

export function getFoodCapacity(tile: TileData): number {
  const building = tile.building;
  return building ? (FOOD_CAPACITY[building.type] ?? 0) * building.level : 0;
}

export function getFoodStock(tile: TileData): number {
  return tile.civic?.foodStock ?? 100;
}

export function isFoodStoreOpen(tile: TileData): boolean {
  const building = tile.building;
  return Boolean(building && getFoodCapacity(tile) && building.connectedRoad && building.powered && building.watered &&
    (!building.constructionStage || building.constructionStage === 'operational') &&
    building.condition >= 15 && (building.floodDamage ?? 0) < 60 && (tile.civic?.depth ?? 0) < 0.45);
}

export interface DistrictFoodStatus {
  residents: number;
  shops: number;
  openShops: number;
  blockedShops: number;
  stock: number;
  emergencyMeals: number;
}

type Districts = [DistrictFoodStatus, DistrictFoodStatus, DistrictFoodStatus];

export interface FoodSupplyPlan {
  active: boolean;
  day: number;
  spent: number;
  districts: Districts;
}

export function normalizeFoodSupplyPlan(raw: unknown): FoodSupplyPlan {
  const p = raw as Partial<FoodSupplyPlan> | null | undefined;
  const districts: Districts = [0, 1, 2].map(i => {
    const item = Array.isArray(p?.districts) ? p.districts[i] : undefined;
    return {
      residents: count(item?.residents),
      shops: count(item?.shops),
      openShops: count(item?.openShops),
      blockedShops: count(item?.blockedShops),
      stock: Math.min(100, count(item?.stock)),
      emergencyMeals: count(item?.emergencyMeals),
    };
  }) as Districts;
  return { active: p?.active === true, day: count(p?.day), spent: count(p?.spent), districts };
}

function count(value: unknown): number {
  return typeof value === 'number' && Number.isSafeInteger(value) ? Math.max(0, value) : 0;
}

export function getCitizenDistrict(citizen: CitizenAgent): District {
  const homeX = citizen.homeTileKey ? Number(citizen.homeTileKey.split(',')[0]) : citizen.x;
  return districtAt(Number.isFinite(homeX) ? homeX : 0);
}

function connectedSupplyRoads(tiles: TileData[]): Set<string> {
  const graph = buildRoadGraph(tiles);
  const gateways = [...graph.nodes.values()]
    .filter(road => road.x === 0 || road.x === GRID_SIZE - 1 || road.z === 0 || road.z === GRID_SIZE - 1)
    .map(road => road.id);
  for (const tile of tiles) {
    const building = tile.building;
    if (!building || (building.type !== 'prefeitura' && building.type !== 'centro_logistico')) continue;
    if (building.condition < 15 || (building.floodDamage ?? 0) >= 60 || (tile.civic?.depth ?? 0) >= 0.45 ||
        (building.constructionStage && building.constructionStage !== 'operational')) continue;
    for (const { dx, dz } of CARDINAL_DIRS) {
      const key = tileKey(tile.x + dx, tile.z + dz);
      if (graph.nodes.has(key)) gateways.push(key);
    }
  }
  const visited = new Set(gateways);
  const queue = [...visited];
  for (let i = 0; i < queue.length; i++) {
    for (const next of graph.nodes.get(queue[i])?.neighbors ?? []) {
      if (!visited.has(next)) {
        visited.add(next);
        queue.push(next);
      }
    }
  }
  return visited;
}

export function stepFoodSupply(
  tiles: TileData[],
  citizens: CitizenAgent[],
  population: number,
  economy: EconomyState,
  previous: FoodSupplyPlan,
  day: number,
  emergencyBudget = 0,
): FoodSupplyPlan {
  if (previous.day >= day) return previous;
  const next = normalizeFoodSupplyPlan({ active: previous.active, day });
  const sample = [0, 0, 0];
  for (const citizen of citizens) sample[getCitizenDistrict(citizen)]++;
  const scale = population / Math.max(1, citizens.length);
  const roads = connectedSupplyRoads(tiles);
  const capacities = [0, 0, 0];

  for (const tile of tiles) {
    const capacity = getFoodCapacity(tile);
    if (!capacity) continue;
    const district = districtAt(tile.x);
    next.districts[district].shops++;
    if (isFoodStoreOpen(tile)) next.districts[district].openShops++;
    capacities[district] += capacity;
  }

  const weightedStock = [0, 0, 0];
  for (const tile of tiles) {
    const capacity = getFoodCapacity(tile);
    if (!capacity || !tile.civic) continue;
    const district = districtAt(tile.x);
    const report = next.districts[district];
    const open = isFoodStoreOpen(tile);
    const hasDelivery = open && CARDINAL_DIRS.some(({ dx, dz }) => roads.has(tileKey(tile.x + dx, tile.z + dz)));
    if (!hasDelivery) report.blockedShops++;
    const consumption = Math.min(42, 18 + sample[district] * scale / Math.max(1, report.openShops) * 0.16);
    tile.civic.foodStock = Math.round(Math.max(0, Math.min(100, getFoodStock(tile) - consumption + (hasDelivery ? 55 : 0))));
    if (open) weightedStock[district] += tile.civic.foodStock * capacity;
  }

  for (let i = 0; i < next.districts.length; i++) {
    const report = next.districts[i];
    report.residents = Math.round(sample[i] * scale);
    report.stock = Math.round(weightedStock[i] / Math.max(1, capacities[i]));
    const price = 900 + report.residents * 15;
    if ((next.active || next.spent + price <= emergencyBudget) && report.residents > 0 && report.blockedShops > 0 && report.stock < 30 && economy.treasury >= price) {
      report.emergencyMeals = report.residents;
      economy.treasury -= price;
      economy.civicCostsThisMonth = (economy.civicCostsThisMonth ?? 0) + price;
      next.spent += price;
    }
  }
  return next;
}
