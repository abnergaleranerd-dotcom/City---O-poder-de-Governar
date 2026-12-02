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
export const RAIN_PROGRAM_DAYS = 90;
export const SHELTER_CAPACITY = 80;
export const RAIN_BUDGET_OPTIONS = [60_000, 120_000, 240_000] as const;
export const RAIN_PRIORITIES = {
  shelter: { label: 'Abrigo e alimentação', detail: 'Reforça acolhimento, ajuda alimentar e reparo de moradias.' },
  roads: { label: 'Reabertura de vias', detail: 'Mobiliza bombeamento nas vias alagadas e prioriza o reparo de ruas e avenidas.' },
  drainage: { label: 'Drenagem permanente', detail: 'Prioriza bueiros e redes que protegem moradias, vias e serviços nas próximas chuvas.' },
} as const;
export type RainPriority = keyof typeof RAIN_PRIORITIES;

export function parseRainPriority(value: unknown): RainPriority | null {
  return typeof value === 'string' && Object.hasOwn(RAIN_PRIORITIES, value) ? value as RainPriority : null;
}

export function normalizeEvacuees(raw: unknown): string[] {
  return Array.isArray(raw)
    ? [...new Set(raw.slice(0, 1200).filter((id): id is string => typeof id === 'string' && id.length <= 128))]
    : [];
}

export interface RainResponse {
  startedDay: number;
  lastDay: number;
  worksStarted: number;
  spent: number;
  peakFlooded: number;
  destroyedHomes: number;
  displacedIds: string[];
  sheltered: number;
  unhoused: number;
  shelterOpen: boolean;
  shelterBlocked: boolean;
  priority: RainPriority | null;
  budget: number;
  budgetSpent: number;
  emergencySpent: number;
  closureDays: number;
  assistedFamilyIds: string[];
  initialRisk: number | null;
  finalRisk: number | null;
}

export function normalizeRainResponse(raw: unknown): RainResponse | null {
  if (!raw || typeof raw !== 'object') return null;
  const value = raw as Partial<RainResponse>;
  const count = (n: unknown) => typeof n === 'number' && Number.isSafeInteger(n) && n >= 0 ? n : 0;
  const startedDay = count(value.startedDay);
  if (startedDay === 0) return null;
  const lastDay = Math.max(startedDay - 1, Math.min(count(value.lastDay), startedDay + RAIN_PROGRAM_DAYS - 1));
  const displacedIds = normalizeEvacuees(value.displacedIds);
  const priority = parseRainPriority(value.priority);
  const budget = priority ? Math.min(RAIN_BUDGET_OPTIONS[2], count(value.budget)) : 0;
  return {
    startedDay, lastDay, displacedIds, priority, budget,
    budgetSpent: Math.min(budget, count(value.budgetSpent)),
    emergencySpent: Math.min(budget, count(value.budgetSpent), count(value.emergencySpent)),
    closureDays: count(value.closureDays), assistedFamilyIds: normalizeEvacuees(value.assistedFamilyIds),
    initialRisk: value.initialRisk == null ? null : count(value.initialRisk),
    finalRisk: value.finalRisk == null ? null : count(value.finalRisk),
    worksStarted: count(value.worksStarted), spent: count(value.spent),
    peakFlooded: count(value.peakFlooded), destroyedHomes: count(value.destroyedHomes),
    sheltered: Math.min(SHELTER_CAPACITY, count(value.sheltered)), unhoused: count(value.unhoused),
    shelterOpen: value.shelterOpen === true, shelterBlocked: value.shelterBlocked === true,
  };
}

export function getRainWorkBudget(response: RainResponse | null, emergencyToday = 0): number {
  if (!response?.priority) return Infinity;
  const reserve = response.priority === 'drainage'
    ? 0 : Math.max(0, Math.floor(response.budget / 4) - response.emergencySpent - emergencyToday);
  return Math.max(0, response.budget - response.budgetSpent - emergencyToday - reserve);
}

export function isEssentialFloodService(tile: TileData): boolean {
  const service = tile.building && BUILDING_CATALOG[tile.building.type];
  return Boolean(service && (service.healthBonus > 0 || service.educationBonus > 0 ||
    service.powerProvided > 0 || service.waterProvided > 0));
}

export function countRainRisk(tiles: TileData[]): number {
  return tiles.filter(tile => tile.terrain !== 'hill' &&
    (tile.road !== 'none' || isEssentialFloodService(tile) ||
      (tile.building && BUILDING_CATALOG[tile.building.type].housingCapacity > 0)) &&
    (tile.civic?.drainage ?? 0) * (tile.civic?.upkeep ?? 100) / 100 < 60).length;
}

export const RECOVERY_MAP_LEGEND = {
  blocked: { label: 'Via bloqueada', color: '#f27570' },
  road: { label: 'Via reaberta', color: '#69d3a9' },
  serviceClosed: { label: 'Serviço interrompido', color: '#c3a2f4' },
  serviceOpen: { label: 'Serviço retomado', color: '#72d8ed' },
  home: { label: 'Moradia em recuperação', color: '#f8bd64' },
} as const;
export type RecoveryMapStatus = keyof typeof RECOVERY_MAP_LEGEND;

export function getRecoveryMapStatus(tile: TileData, day: number): RecoveryMapStatus | null {
  const civic = tile.civic;
  const recent = (change?: number) => change !== undefined && change <= day && day - change < 14;
  if (tile.road !== 'none') {
    if ((civic?.depth ?? 0) >= 0.45) return 'blocked';
    if (recent(civic?.roadRecoveryDay)) return 'road';
  }
  if (isEssentialFloodService(tile)) {
    if (civic?.interruptedService || (civic?.depth ?? 0) >= 0.45 || (tile.building?.floodDamage ?? 0) >= 60) return 'serviceClosed';
    if (recent(civic?.serviceRecoveryDay)) return 'serviceOpen';
  }
  if (tile.building && BUILDING_CATALOG[tile.building.type].housingCapacity > 0 &&
      ((tile.building.floodDamage ?? 0) >= 1 || civic?.repairingFloodHome)) return 'home';
  return null;
}

export function preventiveDrainagePriority(tile: TileData): number {
  if (tile.terrain === 'hill' || (!tile.building && tile.road === 'none')) return 0;
  const drainage = tile.civic?.drainage ?? 0;
  if (drainage >= 85 || (tile.civic?.worksDays ?? 0) > 0) return 0;
  const building = tile.building && BUILDING_CATALOG[tile.building.type];
  if (building) {
    if (building.powerProvided > 0 || building.waterProvided > 0) return 145;
    if (building.housingCapacity > 0) return 109 + Math.min(25, building.housingCapacity / 10);
    if (building.healthBonus > 0 || building.educationBonus > 0) return 126;
  }
  return tile.road !== 'none' ? 90 + Math.min(24, tile.trafficLoad * 0.3) : 0;
}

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
      if (kind === 'repair' && BUILDING_CATALOG[b.type].housingCapacity > 0) civic.repairingFloodHome = true;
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

export function getCivilDefenseQueue(tiles: TileData[], preventive = false, contractedSites: readonly { x: number; z: number }[] = [], priorityFocus: RainPriority | null = null) {
  const jobs: WorkCandidate[] = [];
  let awaitingDry = 0;
  let inProgress = 0;

  for (const tile of tiles) {
    const civic = tile.civic;
    if (!tile.building && tile.road === 'none') continue;
    if (!civic && !preventive) continue;
    const b = tile.building;
    const severity = b?.floodDamage ?? 0;
    const deteriorated = b?.ownerType === 'public' && b.condition <= 35 &&
      (!b.constructionStage || b.constructionStage === 'operational' || b.constructionStage === 'abandoned');
    const roadWear = potholeCount(tile);
    const flood = (civic?.depth ?? 0) >= 0.15;
    if (civic?.worksDays || civic?.pavingDays || tile.building?.constructionStage === 'remodeling') {
      inProgress++;
      continue;
    }

    let kind: CivilDefenseWork;
    let priority: number;
    const clogged = Boolean(civic && civic.drainage > 0 && (civic.upkeep < 48 || civic.litter >= 45));
    const depth = civic?.depth ?? 0;
    const priorityFlooding = (civic?.floodDays ?? 0) >= 2 || depth >= 0.35;
    const contracted = contractedSites.some(site => tile.x === site.x && tile.z === site.z);
    const prevention = preventive && !flood && !contracted ? preventiveDrainagePriority(tile) : 0;
    if (flood && (severity > 0 || roadWear > 0 || deteriorated)) awaitingDry++;

    if (clogged && (flood || severity > 0 || (civic?.litter ?? 0) >= 60 || preventive)) {
      kind = 'clean';
      priority = flood ? 250 + depth * 20 : preventive ? 152 : 105;
    } else if (priorityFlooding && !contracted && (civic?.drainage ?? 0) < 85) {
      kind = 'drainage';
      priority = 150 + depth * 30 + severity * 0.4 + tile.trafficLoad * 0.3;
    } else if (!flood && severity > 0) {
      kind = 'repair';
      const building = BUILDING_CATALOG[tile.building!.type];
      const essential = building.healthBonus > 0 || building.housingCapacity > 0;
      priority = 80 + severity + (essential && severity >= 60 ? 82 : 0);
    } else if (!flood && deteriorated) {
      kind = 'rehabilitate';
      priority = 105 + (35 - b.condition) + (BUILDING_CATALOG[b.type].healthBonus > 0 ? 18 : 0);
    } else if (prevention > 0 && (roadWear < 2 || priorityFocus === 'drainage')) {
      kind = 'drainage';
      priority = prevention;
    } else if (!flood && tile.road !== 'none' && roadWear > 0) {
      kind = roadWear >= 2 ? 'resurface' : 'patch';
      priority = 50 + roadWear * 22 + tile.trafficLoad * 0.5 + (tile.road === 'avenida' ? 15 : 0);
    } else {
      continue;
    }

    if (priorityFocus === 'roads' && tile.road !== 'none') priority += 160;
    if (priorityFocus === 'drainage' && (kind === 'drainage' || kind === 'clean')) priority += 160;
    if (priorityFocus === 'shelter' && kind === 'repair' && BUILDING_CATALOG[b!.type].housingCapacity > 0) priority += 160;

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
  preventive = false,
  contractedSites: readonly { x: number; z: number }[] = [],
  committed = 0,
  priority: RainPriority | null = null,
  limit = Infinity,
): CivilDefensePlan {
  if (!plan.active || plan.lastDay >= absoluteDay) return plan;
  const orders: WorkOrder[] = [];
  let spent = 0;
  for (const { tile, kind, x, z, cost } of getCivilDefenseQueue(tiles, preventive, contractedSites, priority).jobs) {
    if (orders.length >= CIVIL_DEFENSE_DAILY_LIMIT) break;
    if (spent + cost > Math.min(economy.treasury - committed, limit)) continue;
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
