import { BUILDING_CATALOG, GRID_SIZE, type EconomyState, type TileData } from '../../types/game';
import { getBuildingRepairCost } from '../urban/buildingLifecycle';
import { pavementLevel, potholeCount, roadRepairCost } from '../urban/roadMaintenance';

export type CivilDefenseWork = 'drainage' | 'clean' | 'repair' | 'rehabilitate' | 'patch' | 'resurface';

export const CIVIL_DEFENSE_WORK_LABELS: Record<CivilDefenseWork, string> = {
  drainage: 'Obra de drenagem',
  clean: 'Limpeza de bueiros',
  repair: 'Recuperação de imóvel alagado',
  rehabilitate: 'Reforma de prédio público',
  patch: 'Tapa-buracos',
  resurface: 'Recapeamento',
};

export const CIVIL_DEFENSE_DAILY_LIMIT = 4;

interface WorkOrder {
  kind: CivilDefenseWork;
  x: number;
  z: number;
  cost: number;
}

export interface CivilDefensePlan {
  active: boolean;
  lastDay: number;
  expenditure: number;
  orders: WorkOrder[];
}

interface WorkCandidate extends WorkOrder {
  tile: TileData;
  priority: number;
}

export function normalizeCivilDefense(raw: unknown): CivilDefensePlan {
  const value = raw as Partial<CivilDefensePlan> | null | undefined;
  const orders: WorkOrder[] = [];
  if (Array.isArray(value?.orders)) {
    for (const job of value.orders.slice(0, CIVIL_DEFENSE_DAILY_LIMIT)) {
      if (job && Object.hasOwn(CIVIL_DEFENSE_WORK_LABELS, job.kind) &&
        Number.isInteger(job.x) && job.x >= 0 && job.x < GRID_SIZE &&
        Number.isInteger(job.z) && job.z >= 0 && job.z < GRID_SIZE &&
        Number.isSafeInteger(job.cost) && job.cost >= 0) {
        orders.push({ kind: job.kind, x: job.x, z: job.z, cost: job.cost });
      }
    }
  }
  return {
    active: value?.active === true,
    lastDay: Number.isSafeInteger(value?.lastDay) ? Math.max(0, value!.lastDay!) : 0,
    expenditure: Number.isSafeInteger(value?.expenditure) ? Math.max(0, value!.expenditure!) : 0,
    orders,
  };
}

export function recoveryWorkCost(tile: TileData, kind: CivilDefenseWork): number | null {
  const civic = tile.civic;
  const wet = (civic?.depth ?? 0) >= 0.15;
  switch (kind) {
    case 'drainage':
      return (civic?.worksDays ?? 0) > 0 || (civic?.drainage ?? 0) >= 85 ? null : 12000;
    case 'clean':
      return 600;
    case 'repair': {
      const b = tile.building;
      return !b || wet || !(b.floodDamage! > 0)
        ? null
        : Math.round(BUILDING_CATALOG[b.type].cost * (b.floodDamage! / 100) * 0.6);
    }
    case 'rehabilitate':
      return !tile.building || wet ? null : getBuildingRepairCost(tile.building);
    case 'patch':
    case 'resurface':
      return tile.road === 'none' || wet || (civic?.pavingDays ?? 0) > 0 || pavementLevel(tile) >= 98
        ? null
        : roadRepairCost(tile, kind);
  }
}

/** The tile already has normalized civic data and the caller has authorized the cost. */
export function startRecoveryWork(tile: TileData, kind: CivilDefenseWork): void {
  const civic = tile.civic!;
  switch (kind) {
    case 'drainage':
      civic.worksDays = 3;
      break;
    case 'clean':
      civic.litter = 0;
      civic.upkeep = 100;
      break;
    case 'repair':
    case 'rehabilitate': {
      const b = tile.building!;
      b.floodDamage = 0;
      b.condition = 100;
      b.conservationState = 'excelente';
      b.abandonedSinceMonth = undefined;
      b.constructionStage = 'remodeling';
      b.constructionProgress = 0;
      break;
    }
    case 'patch':
      civic.pavement = Math.min(100, civic.pavement + 24);
      break;
    case 'resurface':
      civic.pavingDays = 2;
      break;
  }
}

export function getCivilDefenseQueue(tiles: TileData[]) {
  const jobs: WorkCandidate[] = [];
  let awaitingDry = 0;
  let inProgress = 0;

  for (const tile of tiles) {
    const civic = tile.civic;
    if (!civic || (!tile.building && tile.road === 'none')) continue;
    const b = tile.building;
    const severity = b?.floodDamage ?? 0;
    const deteriorated = b?.ownerType === 'public' && b.condition <= 35 &&
      (!b.constructionStage || b.constructionStage === 'operational' || b.constructionStage === 'abandoned');
    const roadWear = potholeCount(tile);
    const flood = civic.depth >= 0.15;
    if (civic.worksDays || civic.pavingDays || tile.building?.constructionStage === 'remodeling') {
      inProgress++;
      continue;
    }

    let kind: CivilDefenseWork;
    let priority: number;
    const clogged = civic.drainage > 0 && (civic.upkeep < 48 || civic.litter >= 45);
    const priorityFlooding = civic.floodDays >= 2 || civic.depth >= 0.35;
    if (flood && (severity > 0 || roadWear > 0 || deteriorated)) awaitingDry++;

    if (clogged && (flood || severity > 0 || civic.litter >= 60)) {
      kind = 'clean';
      priority = flood ? 250 + civic.depth * 20 : 105;
    } else if (priorityFlooding && (civic.drainage < 85)) {
      kind = 'drainage';
      priority = 150 + civic.depth * 30 + severity * 0.4 + tile.trafficLoad * 0.3;
    } else if (!flood && severity > 0) {
      kind = 'repair';
      const building = BUILDING_CATALOG[tile.building!.type];
      const essential = building.healthBonus > 0 || building.housingCapacity > 0;
      priority = 80 + severity + (essential && severity >= 60 ? 82 : 0);
    } else if (!flood && deteriorated) {
      kind = 'rehabilitate';
      priority = 105 + (35 - b.condition) + (BUILDING_CATALOG[b.type].healthBonus > 0 ? 18 : 0);
    } else if (!flood && tile.road !== 'none' && roadWear > 0) {
      kind = roadWear >= 2 ? 'resurface' : 'patch';
      priority = 50 + roadWear * 22 + tile.trafficLoad * 0.5 + (tile.road === 'avenida' ? 15 : 0);
    } else {
      continue;
    }

    const cost = recoveryWorkCost(tile, kind);
    if (cost !== null) jobs.push({ tile, kind, priority, x: tile.x, z: tile.z, cost });
  }

  jobs.sort((a, b) => b.priority - a.priority || a.z - b.z || a.x - b.x);
  return { jobs, inProgress, awaitingDry };
}

export function runCivilDefense(
  tiles: TileData[],
  economy: EconomyState,
  plan: CivilDefensePlan,
  absoluteDay: number,
): CivilDefensePlan {
  if (!plan.active || plan.lastDay >= absoluteDay) return plan;
  const orders: WorkOrder[] = [];
  let spent = 0;
  for (const { tile, kind, x, z, cost } of getCivilDefenseQueue(tiles).jobs) {
    if (orders.length >= CIVIL_DEFENSE_DAILY_LIMIT) break;
    if (spent + cost > economy.treasury) continue;
    startRecoveryWork(tile, kind);
    orders.push({ kind, x, z, cost });
    spent += cost;
  }
  if (spent > 0) {
    economy.treasury -= spent;
    economy.civicCostsThisMonth = (economy.civicCostsThisMonth ?? 0) + spent;
  }
  return { ...plan, lastDay: absoluteDay, expenditure: plan.expenditure + spent, orders };
}
