import { isBuildingUsable } from '../civic/civicEngine';
import {
  BUILDING_CATALOG,
  CitizenAgent,
  FoodSecurityState,
  Household,
  TileData,
} from '../../types/game';

export interface CityFoodSupplyStatus {
  operationalFoodStores: number;
  operationalSchools: number;
  operationalPopularRestaurants: number;
  foodSupplyRatio: number; // 0..1.2 (local store capacity vs city population)
  localPriceMultiplier: number; // 0.92..1.35
}

export function evaluateCityFoodSupply(tiles: TileData[], population: number): CityFoodSupplyStatus {
  let foodCapacity = 0;
  let operationalFoodStores = 0;
  let operationalSchools = 0;
  let operationalPopularRestaurants = 0;

  for (const t of tiles) {
    const b = t.building;
    if (!b || !isBuildingUsable(t)) continue;
    if (b.constructionStage && b.constructionStage !== 'operational') continue;
    if ((b.condition ?? 100) < 15) continue;
    const isPowered = b.powered || BUILDING_CATALOG[b.type].powerDemand === 0;
    const isWatered = b.watered || BUILDING_CATALOG[b.type].waterDemand === 0;
    if (!isPowered || !isWatered || !b.connectedRoad) continue;

    if (b.type === 'mercado') {
      operationalFoodStores++;
      foodCapacity += 140 * b.level;
    } else if (b.type === 'padaria') {
      operationalFoodStores++;
      foodCapacity += 75 * b.level;
    } else if (b.type === 'restaurante') {
      operationalFoodStores++;
      foodCapacity += 65 * b.level;
    } else if (b.type === 'restaurante_popular') {
      operationalFoodStores++;
      operationalPopularRestaurants++;
      foodCapacity += 120 * b.level;
    } else if (b.type === 'shopping') {
      operationalFoodStores++;
      foodCapacity += 180 * b.level;
    } else if (b.type === 'escola') {
      operationalSchools++;
    }
  }

  const safePop = Math.max(30, population);
  const foodSupplyRatio =
    operationalFoodStores === 0 ? 0.35 : Math.min(1.2, Math.max(0.45, foodCapacity / safePop));
  // Lower supply increases effective local food price pressure; strong supply eases prices slightly
  const localPriceMultiplier =
    operationalFoodStores === 0
      ? 1.28
      : Number(Math.max(0.92, Math.min(1.32, 1.15 - foodSupplyRatio * 0.2)).toFixed(2));

  return {
    operationalFoodStores,
    operationalSchools,
    operationalPopularRestaurants,
    foodSupplyRatio,
    localPriceMultiplier,
  };
}

export function mapFoodSecurityState(score: number): FoodSecurityState {
  if (score >= 75) return 'segura';
  if (score >= 52) return 'inseguranca_leve';
  if (score >= 28) return 'inseguranca_moderada';
  return 'inseguranca_grave';
}

export interface FoodSecurityEvaluationResult {
  score: number;
  state: FoodSecurityState;
  insecurityMonths: number;
  requiredCost: number;
  ownSpend: number;
  aidUsed: number;
  foodAcquired: number;
  unmetNeed: number;
  financialCoveragePct: number; // exact 0..100+ financial food basket coverage without double counting
  provisionRatio: number; // 0..1
  stockMeals: number;
}

export function evaluateHouseholdFoodSecurity(params: {
  household: Household;
  members: CitizenAgent[];
  requiredFoodCost: number;
  ownFoodSpend?: number;
  foodAidUsed?: number;
  /** @deprecated pass ownFoodSpend + foodAidUsed; if passed alone, treated as already including foodAidReceived */
  paidFoodCost?: number;
  foodAidReceived?: number;
  foodSupply: CityFoodSupplyStatus;
  hasFullTimeSchoolBill: boolean;
  hasCommunityMealAccess?: boolean;
  syncOnly?: boolean;
}): FoodSecurityEvaluationResult {
  const {
    household,
    members,
    requiredFoodCost,
    ownFoodSpend,
    foodAidUsed,
    paidFoodCost,
    foodAidReceived = 0,
    foodSupply,
    hasFullTimeSchoolBill,
    hasCommunityMealAccess = false,
    syncOnly = false,
  } = params;

  const safeRequired = Math.max(1, Math.round(requiredFoodCost));
  let resolvedAidUsed = 0;
  let resolvedOwnSpend = 0;
  let foodAcquired = 0;

  if (ownFoodSpend !== undefined || foodAidUsed !== undefined) {
    resolvedAidUsed = Math.max(0, Math.min(safeRequired, Math.round(foodAidUsed ?? 0)));
    resolvedOwnSpend = Math.max(0, Math.round(ownFoodSpend ?? 0));
    foodAcquired = Math.min(safeRequired, resolvedAidUsed + resolvedOwnSpend);
    // Re-attribute own spend up to acquired amount in case excess own spend was supplied
    resolvedOwnSpend = Math.max(0, foodAcquired - resolvedAidUsed);
  } else {
    // Legacy callers passed paidFoodCost = min(requiredFoodCost, foodAid + paidFoodFromCash)
    foodAcquired = Math.min(safeRequired, Math.max(0, Math.round(paidFoodCost ?? 0)));
    resolvedAidUsed = Math.min(foodAcquired, Math.max(0, Math.round(foodAidReceived)));
    resolvedOwnSpend = Math.max(0, foodAcquired - resolvedAidUsed);
  }

  const unmetNeed = Math.max(0, safeRequired - foodAcquired);
  const financialCoveragePct = Number(((foodAcquired / safeRequired) * 100).toFixed(1));
  const basketCoverage = Math.min(1.0, foodAcquired / safeRequired);
  const provisionRatio = Math.max(0, Math.min(1, Number((foodAcquired / safeRequired).toFixed(3))));
  const stockMeals = Math.round(provisionRatio * Math.max(1, members.length) * 90);

  // 1. Financial basket coverage is primary driver (0..76 pts)
  let targetScore = basketCoverage * 76;

  // 2. Local food infrastructure & stock access
  if (foodSupply.operationalFoodStores === 0) {
    targetScore -= 14;
  } else {
    targetScore += Math.min(15, foodSupply.foodSupplyRatio * 13);
  }

  // 3. School meals protective buffer for families with children/youth
  const hasSchoolAgeChild = members.some((m) => m.age <= 17);
  if (hasSchoolAgeChild && foodSupply.operationalSchools > 0) {
    targetScore += hasFullTimeSchoolBill ? 11 : 6;
  }

  // 4. Community meal access (Restaurante Popular) & institutional nutrition support
  if (hasCommunityMealAccess) {
    targetScore += 10;
  } else if (resolvedAidUsed > 0) {
    targetScore += 4;
  }

  // 5. Severe housing homelessness stress lowers kitchen/storage food stability
  if (household.occupancyMode === 'sem_moradia') {
    targetScore -= 8;
  } else if (household.occupancyMode === 'abrigo') {
    targetScore += 3; // organized shelter kitchen support
  }

  const boundedTarget = Math.max(4, Math.min(100, Math.round(targetScore)));
  const prevScore = household.foodSecurityScore ?? boundedTarget;

  // Gradual inertia so food security transitions smoothly rather than snapping abruptly
  const finalScore = syncOnly
    ? (household.foodSecurityScore ?? boundedTarget)
    : Math.max(4, Math.min(100, Math.round(prevScore * 0.4 + boundedTarget * 0.6)));
  const state = syncOnly && household.foodSecurityState ? household.foodSecurityState : mapFoodSecurityState(finalScore);

  const prevMonths = household.foodInsecurityMonths ?? 0;
  const insecurityMonths = syncOnly
    ? prevMonths
    : state === 'segura'
      ? Math.max(0, prevMonths - 1)
      : prevMonths + 1;

  return {
    score: finalScore,
    state,
    insecurityMonths,
    requiredCost: safeRequired,
    ownSpend: resolvedOwnSpend,
    aidUsed: resolvedAidUsed,
    foodAcquired,
    unmetNeed,
    financialCoveragePct,
    provisionRatio,
    stockMeals,
  };
}

/**
 * Applies gradual monthly health, energy, happiness, and productivity consequences
 * of household food security on individual members without artificial instant drops.
 * Persists chronic malnutrition penalty in `c.chronicHealthPenalty` so tick updates never erase it.
 */
export function applyFoodSecurityEffectsToMember(
  c: CitizenAgent,
  score: number,
  state: FoodSecurityState,
  insecurityMonths: number,
  provisionRatio = 1,
): void {
  c.foodSecurityScore = score;
  c.foodSecurityState = state;
  c.foodProvisionRatio = Math.max(0, Math.min(1, provisionRatio));

  const prevChronic = Math.max(0, c.chronicHealthPenalty ?? 0);

  if (state === 'segura') {
    c.chronicHealthPenalty = Math.max(0, Number((prevChronic - 1.5).toFixed(2)));
    if (c.foodProvisionRatio > 0 || c.hasCommunityMealAccess) {
      c.needs.hunger = Math.min(95, Math.max(c.needs.hunger ?? 75, 72));
    }
    c.health = Math.min(100, Math.round((c.health + 1.5) * 10) / 10);
    c.happiness = Math.min(100, Math.round((c.happiness + 1.5) * 10) / 10);
    return;
  }

  if (state === 'inseguranca_leve') {
    c.chronicHealthPenalty = Math.min(35, Number((prevChronic + 0.35).toFixed(2)));
    c.needs.hunger = Math.min(c.needs.hunger ?? 70, 68);
    c.happiness = Math.max(12, c.happiness - 2);
  } else if (state === 'inseguranca_moderada') {
    const durationFactor = Math.min(2.2, 1 + insecurityMonths * 0.2);
    c.chronicHealthPenalty = Math.min(35, Number((prevChronic + 1.6 * durationFactor).toFixed(2)));
    c.needs.hunger = Math.min(c.needs.hunger ?? 55, 50);
    c.needs.energy = Math.max(15, (c.needs.energy ?? 70) - 4 * durationFactor);
    c.health = Math.max(15, c.health - 2.5 * durationFactor);
    c.happiness = Math.max(10, c.happiness - 4 * durationFactor);
    if (c.jobSatisfaction !== undefined) {
      c.jobSatisfaction = Math.max(15, c.jobSatisfaction - 4);
    }
  } else {
    // inseguranca_grave
    const durationFactor = Math.min(2.5, 1 + insecurityMonths * 0.25);
    c.chronicHealthPenalty = Math.min(35, Number((prevChronic + 3.0 * durationFactor).toFixed(2)));
    c.needs.hunger = Math.min(c.needs.hunger ?? 35, c.foodProvisionRatio === 0 && !c.hasCommunityMealAccess ? 12 : 30);
    c.needs.energy = Math.max(10, (c.needs.energy ?? 60) - 7 * durationFactor);
    c.health = Math.max(10, c.health - 5 * durationFactor);
    c.happiness = Math.max(6, c.happiness - 7 * durationFactor);
    if (c.jobSatisfaction !== undefined) {
      c.jobSatisfaction = Math.max(10, c.jobSatisfaction - 8);
    }
  }
}
