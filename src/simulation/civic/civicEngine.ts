import { BUILDING_CATALOG, CitizenAgent, CityIndicators, EconomyState, TileData } from '../../types/game';
import { districtAt, normalizeOccurrences, normalizePatrol, patrolMonthlyCost, stepSafetyOccurrences, type PatrolPlan, type SafetyOccurrence } from './publicSafety';
import { stepPavement } from '../urban/roadMaintenance';
import { getCitizenDistrict, normalizeFoodSupplyPlan, stepFoodSupply, type FoodSupplyPlan } from '../society/foodSupply';
import { countRainRisk, getRainWorkBudget, isEssentialFloodService, normalizeCivilDefense, normalizeEvacuees, normalizeRainResponse, RAIN_PROGRAM_DAYS, runCivilDefense, SHELTER_CAPACITY, type CivilDefensePlan, type RainResponse } from './civilDefense';
import { contractCommitment, isContractActive, normalizeDrainageContract, stepDrainageContract, type DrainageContract } from './drainageContract';

export type CivicPolicy = 'collection' | 'shelters' | 'foodAid' | 'audit' | 'prevention';
export interface CivicState {
  seed: number;
  rain: number;
  forecast: number;
  corruption: number;
  patrol: PatrolPlan;
  defense: CivilDefensePlan;
  foodSupply: FoodSupplyPlan;
  rainResponse: RainResponse | null;
  evacueeIds: string[];
  drainageContract: DrainageContract | null;
  occurrences: SafetyOccurrence[];
  policies: Record<CivicPolicy, boolean>;
  history: {
    day: number; flooded: number; displaced: number; food: number; influence: number; cost: number;
    urbanWater?: number;
    urbanFlooded?: number;
  }[];
}
export interface CivicTile {
  drainage: number;
  upkeep: number;
  worksDays: number;
  depth: number;
  floodDays: number;
  litter: number;
  food: number;
  foodStock?: number;
  influence: number;
  incidents: number;
  pavement: number;
  pavingDays: number;
  roadRecoveryDay?: number;
  serviceRecoveryDay?: number;
  interruptedService?: boolean;
  repairingFloodHome?: boolean;
}
export const POLICY_LABELS: Record<CivicPolicy, string> = {
  collection: 'Coleta e limpeza preventiva', shelters: 'Abrigos e Defesa Civil',
  foodAid: 'Assistência alimentar', audit: 'Auditoria de contratos', prevention: 'Prevenção e investigação',
};
export const POLICY_COSTS: Record<CivicPolicy, number> = {
  collection: 6000, shelters: 9000, foodAid: 8000, audit: 5000, prevention: 7000,
};
const clamp = (n: number, max = 100) => Math.max(0, Math.min(max, n));
export function createCivicState(): CivicState {
  return { seed: 41729, rain: 0, forecast: 0, corruption: 15,
    defense: normalizeCivilDefense(undefined), rainResponse: null, drainageContract: null, evacueeIds: [],
    foodSupply: normalizeFoodSupplyPlan(undefined),
    patrol: { day: normalizePatrol(undefined), night: normalizePatrol(undefined) }, occurrences: [],
    policies: { collection: false, shelters: false, foodAid: false, audit: false, prevention: false }, history: [] };
}
export function normalizeCivic(raw: unknown): CivicState {
  const s = createCivicState();
  if (!raw || typeof raw !== 'object') return s;
  const r = raw as Record<string, any>;
  for (const k of ['rain', 'forecast', 'corruption'] as const) if (Number.isFinite(r[k])) s[k] = clamp(r[k], k === 'corruption' ? 100 : 150);
  if (Number.isFinite(r.seed)) s.seed = Math.trunc(r.seed) >>> 0;
  for (const k of Object.keys(s.policies) as CivicPolicy[]) s.policies[k] = r.policies?.[k] === true;
  s.patrol = { day: normalizePatrol(r.patrol?.day), night: normalizePatrol(r.patrol?.night) };
  s.occurrences = normalizeOccurrences(r.occurrences);
  s.defense = normalizeCivilDefense(r.defense);
  s.foodSupply = normalizeFoodSupplyPlan(r.foodSupply);
  s.rainResponse = normalizeRainResponse(r.rainResponse);
  s.evacueeIds = normalizeEvacuees(r.evacueeIds);
  s.drainageContract = normalizeDrainageContract(r.drainageContract);
  s.history = Array.isArray(r.history) ? r.history.slice(-90)
    .filter((h: any) => h && ['day', 'flooded', 'displaced', 'food', 'influence', 'cost'].every(k => Number.isFinite(h[k]) && h[k] >= 0))
    .map((h: any) => ({
      day: h.day, flooded: h.flooded, displaced: h.displaced, food: h.food, influence: h.influence, cost: h.cost,
      ...(Number.isFinite(h.urbanWater) && h.urbanWater >= 0 && { urbanWater: h.urbanWater }),
      ...(Number.isInteger(h.urbanFlooded) && h.urbanFlooded >= 0 && { urbanFlooded: h.urbanFlooded }),
    })) : [];
  return s;
}
export function normalizeCivicTile(raw: unknown): CivicTile {
  const defaults: CivicTile = { drainage: 0, upkeep: 100, worksDays: 0, depth: 0, floodDays: 0, litter: 10, food: 10, influence: 5, incidents: 0, pavement: 100, pavingDays: 0 };
  if (raw && typeof raw === 'object') for (const k of Object.keys(defaults) as (keyof Omit<CivicTile, 'interruptedService' | 'repairingFloodHome'>)[]) {
    const n = (raw as any)[k];
    if (Number.isFinite(n)) defaults[k] = clamp(n, k === 'depth' ? 3 : k === 'floodDays' ? 99999 : k === 'worksDays' ? 3 : k === 'pavingDays' ? 2 : 100);
  }
  if (isFiniteFoodStock(raw)) defaults.foodStock = clamp(raw.foodStock);
  if (raw && typeof raw === 'object') {
    const value = raw as Partial<CivicTile>;
    for (const key of ['roadRecoveryDay', 'serviceRecoveryDay'] as const) {
      const day = value[key];
      if (typeof day === 'number' && Number.isSafeInteger(day) && day > 0) defaults[key] = day;
    }
    if (value.interruptedService === true) defaults.interruptedService = true;
    if (value.repairingFloodHome === true) defaults.repairingFloodHome = true;
  }
  return defaults;
}

function isFiniteFoodStock(value: unknown): value is { foodStock: number } {
  return !!value && typeof value === 'object' && 'foodStock' in value && typeof value.foodStock === 'number' && Number.isFinite(value.foodStock);
}
export function isBuildingUsable(tile: TileData): boolean {
  const b = tile.building;
  return Boolean(b && (b.floodDamage ?? 0) < 60 && (tile.civic?.depth ?? 0) < 0.45 && (!b.constructionStage || b.constructionStage === 'operational'));
}
export function damageLabel(tile: TileData): string {
  const d = tile.building?.floodDamage ?? 0;
  return d >= 100 ? 'Destruída' : d >= 60 ? 'Interditada' : d > 0 ? 'Danificada' : 'Habitável';
}
function elevation(t: TileData) { return t.terrain === 'hill' ? 1.5 : t.terrain === 'waterfront' ? 0 : 0.3; }
export function civicSummary(tiles: TileData[], indicators: Pick<CityIndicators, 'population'>) {
  const homes = tiles.filter(t => t.building && BUILDING_CATALOG[t.building.type].housingCapacity > 0);
  const capacity = homes.reduce((sum, t) => sum + BUILDING_CATALOG[t.building!.type].housingCapacity, 0);
  const lost = homes.filter(t => !isBuildingUsable(t) && ((t.building?.floodDamage ?? 0) >= 60 || (t.civic?.depth ?? 0) >= 0.45)).reduce((sum,t) => sum + BUILDING_CATALOG[t.building!.type].housingCapacity,0);
  const urban = tiles.filter(t => t.building || t.road !== 'none');
  const exposed = urban.concat(tiles.filter(t => !t.building && t.road === 'none' && t.conflict?.type === 'occupation'));
  return { flooded: tiles.filter(t => (t.civic?.depth ?? 0) >= 0.15).length,
    urbanFlooded: exposed.filter(t => (t.civic?.depth ?? 0) >= 0.15).length,
    urbanWater: Math.round(exposed.reduce((total, t) => total + (t.civic?.depth ?? 0), 0) * 100) / 100,
    blockedRoads: urban.filter(t => t.road !== 'none' && (t.civic?.depth ?? 0) >= 0.45).length,
    displaced: Math.round(lost * Math.min(1, indicators.population / Math.max(1,capacity))),
    destroyed: homes.filter(t => (t.building?.floodDamage ?? 0) >= 100).length,
    food: Math.round(urban.reduce((a,t) => a + (t.civic?.food ?? 10),0) / Math.max(1,urban.length)),
    influence: Math.round(urban.reduce((a,t) => a + (t.civic?.influence ?? 5),0) / Math.max(1,urban.length)) };
}

function nextRainForecast(seed: number, day: number) {
  const random = () => {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  const month = Math.floor(((day - 1) % 360) / 30);
  const wetSeason = month < 3 || month > 9;
  const roll = random();
  const forecast = Math.round(roll > (wetSeason ? 0.65 : 0.9) ? 45 + random() * 65 : roll > 0.4 ? random() * 18 : 0);
  return { seed, forecast };
}

export function findHeavyRain(civic: Pick<CivicState, 'seed' | 'forecast'>, day: number) {
  let weather = civic;
  for (let offset = 0; offset <= 7; offset++) {
    if (weather.forecast >= 60) return { day: day + offset, millimeters: weather.forecast };
    weather = nextRainForecast(weather.seed, day + offset);
  }
  return null;
}

/** One deterministic calendar day; runoff is transferred from a previous snapshot (order independent).
 * Depths are an abstract urban flood model, not an engineering hydrology prediction. */
export function stepCivicDay(tiles: TileData[], citizens: CitizenAgent[], economy: EconomyState, indicators: CityIndicators, previous: CivicState, absoluteDay: number, rainOverride?: number): { civic: CivicState; alerts: string[] } {
  const civic = normalizeCivic(previous);
  civic.rain = rainOverride === undefined ? civic.forecast : clamp(rainOverride,150);
  Object.assign(civic, nextRainForecast(civic.seed, absoluteDay));
  const response = civic.rainResponse;
  const reporting = response && absoluteDay > response.lastDay && absoluteDay < response.startedDay + RAIN_PROGRAM_DAYS;
  const preparing = Boolean(reporting && civic.defense.active);
  const priority = response && absoluteDay < response.startedDay + RAIN_PROGRAM_DAYS ? response.priority : null;
  const limit = response && priority ? Math.max(0, response.budget - response.budgetSpent) : Infinity;
  const reservedForContracts = contractCommitment(civic.drainageContract);
  let earmarkedCost = 0;
  const alerts: string[] = [];
  if (civic.forecast >= 60 && previous.forecast < 60) alerts.push('Defesa Civil prevê chuva forte amanhã. Acompanhe as áreas de risco e as ordens de recuperação.');
  civic.corruption = clamp(civic.corruption + (civic.policies.audit ? -0.6 : 0.08));
  const monthlyCost = tiles.reduce((s,t) => s + ((t.civic?.drainage ?? 0) > 0 ? 180 : 0),0) + (Object.keys(POLICY_COSTS) as CivicPolicy[]).reduce((s,k) => s + (civic.policies[k] ? POLICY_COSTS[k] : 0),0);
  const dailyPrograms = monthlyCost + patrolMonthlyCost(civic.patrol);
  const installment = ((absoluteDay-1)%30)+1;
  const cost = Math.floor(dailyPrograms*installment/30)-Math.floor(dailyPrograms*(installment-1)/30);
  economy.treasury -= cost;
  if (economy.treasury < 0) { economy.debt -= economy.treasury; economy.treasury = 0; }
  economy.civicCostsThisMonth = (economy.civicCostsThisMonth ?? 0) + cost;
  const budgetAvailable = () => Math.max(0, Math.min(limit - earmarkedCost, economy.treasury - reservedForContracts));
  const chargeResponse = (amount: number) => {
    economy.treasury -= amount;
    economy.civicCostsThisMonth = (economy.civicCostsThisMonth ?? 0) + amount;
    earmarkedCost += amount;
  };
  const pumps = preparing && priority === 'roads' && civic.rain < 10 && budgetAvailable() >= 1_200 &&
    tiles.some(tile => tile.road !== 'none' && (tile.civic?.depth ?? 0) >= 0.45);
  if (pumps) chargeResponse(1_200);
  const working = tiles.map(t => {
    const c = normalizeCivicTile(t.civic);
    if (c.worksDays > 0) { c.worksDays = Math.max(0,c.worksDays-1); if (!c.worksDays) { c.drainage = 85; c.upkeep = 100; } }
    c.litter = clamp(c.litter + (civic.policies.collection ? -4 : 0.6));
    c.upkeep = clamp(c.upkeep - (civic.policies.collection ? 0.05 : 0.7));
    const permeable = !t.building && t.road === 'none' || t.building?.type === 'parque' || t.building?.type === 'praca';
    const drainage = c.drainage / 100 * c.upkeep/100 * (1-c.litter/125);
    const intenseRunoff = Math.max(0, civic.rain - 80) * 0.014;
    const inflow = civic.rain / 150 * (permeable ? 0.25 : 0.85) + (permeable ? intenseRunoff * 0.2 : intenseRunoff);
    const naturalOutflow = t.terrain === 'hill' ? 0.41 : t.terrain === 'waterfront' ? 0.16 : 0.32;
    // Once the rain breaks, the authorized response helps clear deeper water
    // from streets and developed areas before repairs start.
    const recoveryOutflow = civic.defense.active && (!priority ? economy.treasury > 0 : preparing && budgetAvailable() > 0) && civic.rain < 10 &&
      c.floodDays >= 3 && c.depth >= 0.45 && (t.road !== 'none' || t.building)
      ? (1 - civic.rain / 10) * 0.26 : 0;
    const pumpOutflow = pumps && t.road !== 'none' && c.depth >= 0.45 ? (1 - civic.rain / 10) * 0.35 : 0;
    c.depth = clamp(c.depth + inflow - naturalOutflow - recoveryOutflow - pumpOutflow - drainage * 0.72, 3);
    return c;
  });
  const indices = new Map(tiles.map((t,i) => [`${t.x},${t.z}`,i]));
  const transfers = new Array(tiles.length).fill(0);
  tiles.forEach((t,i) => {
    const candidates = [[1,0],[-1,0],[0,1],[0,-1]].map(([x,z]) => indices.get(`${t.x+x},${t.z+z}`))
      .filter((j): j is number => j !== undefined && (
        elevation(tiles[j]) < elevation(t) ||
        (elevation(tiles[j]) === elevation(t) && (t.building || t.road !== 'none') &&
          !tiles[j].building && tiles[j].road === 'none' && working[j].depth < working[i].depth)
      ));
    if (!candidates.length) return;
    const flow = working[i].depth*0.2;
    transfers[i] -= flow;
    for (const j of candidates) transfers[j] += flow/candidates.length;
  });
  const patrolCoverage = [0, 0, 0];
  const accessibleDistricts = new Set(tiles.filter(tile => tile.road !== 'none' && (tile.civic?.depth ?? 0) < 0.45)
    .map(tile => districtAt(tile.x)));
  for (const team of [civic.patrol.day, civic.patrol.night]) {
    if (accessibleDistricts.has(team.district)) patrolCoverage[team.district] += team.foot * 1.2 + team.cars * 2;
  }
  let newlyEvacuated = 0;
  let destroyedHomes = 0;
  tiles.forEach((t,i) => {
    const c = working[i];
    c.depth = clamp(c.depth + transfers[i], 3);
    c.floodDays = c.depth >= 0.15 ? c.floodDays+1 : 0;
    const previousInfluence = t.civic?.influence ?? 5;
    const targetInfluence = clamp(25 + c.litter*0.15 - t.safetyCoverage*0.5 - patrolCoverage[districtAt(t.x)] - (civic.policies.prevention ? 25 : 0));
    c.influence = clamp(previousInfluence + (targetInfluence-previousInfluence)*0.035);
    c.incidents = Math.round(clamp(t.crimeRisk*0.08 + c.influence*0.12 - (civic.policies.prevention ? 3 : 0)));
    const foodTarget = clamp(8 + indicators.unemploymentRate*0.4 + (c.depth >= 0.45 ? 25 : 0) - economy.budgetSocial*8 - (civic.policies.foodAid ? 25 : 0));
    c.food = clamp(c.food + (foodTarget-c.food)*0.1);
    const b = t.building;
    if (b && c.depth > 0.25 && (!b.constructionStage || b.constructionStage === 'operational')) {
      const oldDamage = b.floodDamage ?? 0;
      const resistance = 0.8 + b.level*0.2;
      b.floodDamage = clamp(oldDamage + Math.max(0,c.depth-0.25)*(4 + Math.min(5,c.floodDays))/resistance);
      b.condition = Math.min(b.condition,100-b.floodDamage);
      if (oldDamage < 60 && b.floodDamage >= 60) newlyEvacuated++;
      if (oldDamage < 100 && b.floodDamage >= 100 && BUILDING_CATALOG[b.type].housingCapacity > 0) destroyedHomes++;
    }
    const priorDepth = t.civic?.depth ?? 0;
    if (t.road !== 'none' && c.depth < 0.45 && priorDepth >= 0.45) c.roadRecoveryDay = absoluteDay;
    t.civic = c;
    if (isEssentialFloodService(t)) {
      if (c.depth >= 0.45 || (b?.floodDamage ?? 0) >= 60) {
        c.interruptedService = true;
      } else if ((c.interruptedService || priorDepth >= 0.45) && isBuildingUsable(t)) {
        delete c.interruptedService;
        c.serviceRecoveryDay = absoluteDay;
      }
    } else {
      delete c.interruptedService;
      delete c.serviceRecoveryDay;
    }
    if (b?.constructionStage !== 'remodeling') delete c.repairingFloodHome;
    stepPavement(t, civic.rain, economy.budgetTransit);
    t.crimeRisk = clamp(t.crimeRisk + (c.influence-5)*0.15);
  });
  let safetySeed = (Math.imul(absoluteDay, 2654435761) ^ civic.seed) >>> 0;
  civic.occurrences = stepSafetyOccurrences(tiles, citizens, absoluteDay, civic.patrol, civic.occurrences, () => {
    safetySeed = (Math.imul(1664525, safetySeed) + 1013904223) >>> 0;
    return safetySeed / 4294967296;
  });
  const byKey = new Map(tiles.map(t => [`${t.x},${t.z}`,t]));
  const previousEvacuees = new Set(civic.evacueeIds);
  const evacueeIds = new Set(citizens.filter(c => previousEvacuees.has(c.id) && !c.homeTileKey).map(c => c.id));
  const displacedIds = new Set([...(response?.displacedIds ?? []), ...evacueeIds]);
  const needsEmergencyShelter = preparing && (tiles.some(tile => (tile.civic?.depth ?? 0) >= 0.15) || civic.rain >= 60 ||
    findHeavyRain(civic, absoluteDay + 1)?.day === absoluteDay + 1 ||
    evacueeIds.size > 0);
  const shelterDayCost = POLICY_COSTS.shelters / 30;
  const temporaryShelter = Boolean(needsEmergencyShelter && !civic.policies.shelters && budgetAvailable() >= shelterDayCost);
  if (temporaryShelter) chargeResponse(shelterDayCost);
  const priorSupplyDay = civic.foodSupply.day;
  civic.foodSupply = stepFoodSupply(tiles, citizens, indicators.population, economy, civic.foodSupply, absoluteDay,
    preparing && priority === 'shelter' ? budgetAvailable() : 0);
  const foodCost = priorSupplyDay < absoluteDay ? civic.foodSupply.spent : 0;
  const emergencyFoodCost = civic.foodSupply.active ? 0 : foodCost;
  earmarkedCost += emergencyFoodCost;
  for (const tile of tiles) {
    const district = civic.foodSupply.districts[districtAt(tile.x)];
    if (!tile.civic || district.blockedShops === 0 || district.stock >= 30) continue;
    const shortage = (30 - district.stock) / 30;
    tile.civic.food = clamp(tile.civic.food + shortage * (district.emergencyMeals > 0 ? 1 : 3));
  }
  const summary = civicSummary(tiles, indicators);
  const shelterOpen = civic.policies.shelters || temporaryShelter;
  const assistedFamilies = new Set(response?.assistedFamilyIds);
  let sheltered = 0;
  let unhoused = 0;
  for (const citizen of citizens) {
    const home = citizen.homeTileKey ? byKey.get(citizen.homeTileKey) : undefined;
    if (home && !isBuildingUsable(home)) {
      if ((home.civic?.depth ?? 0) >= 0.45 || (home.building?.floodDamage ?? 0) >= 60) {
        evacueeIds.add(citizen.id);
        displacedIds.add(citizen.id);
      }
      citizen.homeTileKey = null; citizen.residenceBuildingId = null; citizen.insideBuildingId = null;
      citizen.path = []; citizen.targetBuildingId = null; citizen.behaviorState = 'SeekingHome';
      citizen.needs.housing = 10; citizen.thought = 'Minha casa foi atingida. Preciso de abrigo e de uma moradia segura.';
    }
    const foodDistrict = civic.foodSupply.districts[getCitizenDistrict(citizen)];
    const receivesRelief = foodDistrict.emergencyMeals > 0;
    if (receivesRelief || (civic.policies.foodAid && (!citizen.employedAtId || (home?.civic?.food ?? 0) > 20))) {
      citizen.needs.hunger = clamp((citizen.needs.hunger ?? 50) + 15);
    }
    const isDisplaced = !citizen.homeTileKey && evacueeIds.has(citizen.id);
    if (isDisplaced && receivesRelief) assistedFamilies.add(citizen.householdId ?? citizen.id);
    const hasSpace = !citizen.homeTileKey && shelterOpen && sheltered < SHELTER_CAPACITY &&
      (civic.policies.shelters || evacueeIds.has(citizen.id));
    if (hasSpace) {
      citizen.needs.housing = Math.max(citizen.needs.housing, 35);
      sheltered++;
      if (isDisplaced) assistedFamilies.add(citizen.householdId ?? citizen.id);
    } else if (!citizen.homeTileKey && displacedIds.has(citizen.id)) {
      unhoused++;
    }
    if (home) {
      citizen.happiness = clamp(citizen.happiness - (home.civic?.depth ?? 0)*2,100);
      citizen.health = clamp(citizen.health - Math.max(0,(home.civic?.depth ?? 0)-0.3) * (hasSpace ? 0.3 : 1),100);
    }
  }
  civic.evacueeIds = [...evacueeIds];
  if (newlyEvacuated) alerts.push(`${newlyEvacuated} construção(ões) interditada(s) pela inundação. A Defesa Civil pode iniciar a recuperação quando a água baixar.`);
  const previousReport = previous.history.at(-1);
  const priorFloods = previousReport?.urbanFlooded ?? previousReport?.flooded ?? 0;
  if (summary.urbanFlooded && !priorFloods) {
    alerts.push(`Alagamento em ${summary.urbanFlooded} pontos da cidade. Consulte o mapa e prepare assistência.`);
  } else if (priorFloods && !summary.urbanFlooded) {
    alerts.push('A água recuou nas áreas urbanas. A prefeitura acompanha a recuperação dos imóveis atingidos.');
  }
  indicators.popularity = clamp(indicators.popularity + (summary.displaced > sheltered ? -0.15 : 0) - summary.food/1000);
  indicators.health = clamp(indicators.health - summary.flooded/Math.max(1,tiles.length)*0.5);
  const pendingContract = civic.drainageContract;
  let contractCost = 0;
  if (pendingContract) {
    const result = stepDrainageContract(pendingContract, tiles, economy, absoluteDay);
    civic.drainageContract = result.contract;
    contractCost = result.paid;
    if (result.notice) alerts.push(result.notice);
  }
  const contract = civic.drainageContract;
  const priorRecoverySpending = civic.defense.expenditure;
  const preventive = preparing && (!priority || priority === 'drainage');
  if (!priority || preparing) {
    civic.defense = runCivilDefense(tiles, economy, civic.defense, absoluteDay, preventive,
      isContractActive(contract) ? contract.sites : [], contractCommitment(contract), priority,
      priority ? getRainWorkBudget(response, earmarkedCost) : Infinity);
  }
  const recoveryCost = civic.defense.expenditure - priorRecoverySpending;
  if (reporting && response) {
    civic.rainResponse = {
      ...response, lastDay: absoluteDay, displacedIds: [...displacedIds],
      worksStarted: response.worksStarted + (civic.defense.lastDay === absoluteDay && previous.defense.lastDay < absoluteDay ? civic.defense.orders.length : 0),
      spent: response.spent + recoveryCost + contractCost + earmarkedCost + (civic.policies.shelters ? shelterDayCost : 0),
      budgetSpent: priority ? response.budgetSpent + earmarkedCost + recoveryCost : 0,
      emergencySpent: priority ? response.emergencySpent + earmarkedCost : 0,
      closureDays: response.closureDays + Number(summary.blockedRoads > 0),
      assistedFamilyIds: [...assistedFamilies],
      finalRisk: countRainRisk(tiles),
      peakFlooded: Math.max(response.peakFlooded, summary.flooded),
      destroyedHomes: response.destroyedHomes + destroyedHomes,
      sheltered, unhoused, shelterOpen,
      shelterBlocked: Boolean(needsEmergencyShelter && !shelterOpen),
    };
    if (priority && absoluteDay === response.startedDay + RAIN_PROGRAM_DAYS - 1) {
      civic.defense.active = false;
    }
  }
  civic.history.push({
    day: absoluteDay, flooded: summary.flooded, displaced: summary.displaced,
    urbanWater: summary.urbanWater, urbanFlooded: summary.urbanFlooded,
    food: summary.food, influence: summary.influence, cost: cost + recoveryCost + contractCost + earmarkedCost + foodCost - emergencyFoodCost,
  });
  civic.history = civic.history.slice(-90);
  return { civic, alerts };
}
