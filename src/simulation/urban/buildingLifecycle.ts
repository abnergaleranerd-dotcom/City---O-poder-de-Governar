import { BUILDING_CATALOG, EconomyState, PlacedBuilding, TileData } from '../../types/game';
import { getBuildingConservationState } from '../society/socialConfig';

/**
 * Advances constructionProgress for newly placed buildings through realistic visual stages:
 * 'construction_site' (0-30%) -> 'under_construction' (30-99%) -> 'operational' (100%).
 * Creative instant build or starter buildings skip straight to 'operational'.
 */
export function initializeBuildingLifecycle(
  building: PlacedBuilding,
  instantOperational: boolean,
): PlacedBuilding {
  const def = BUILDING_CATALOG[building.type];
  const isInstantType = Boolean(def?.isRoad) || building.type === 'praca' || building.type === 'parque';
  if (instantOperational || isInstantType) {
    return {
      ...building,
      conservationState: getBuildingConservationState(building.condition ?? 100),
      constructionStage: 'operational',
      constructionProgress: 100,
    };
  }
  return {
    ...building,
    conservationState: getBuildingConservationState(building.condition ?? 100),
    constructionStage: 'construction_site',
    constructionProgress: 10,
  };
}

export function stepBuildingLifecycles(
  tiles: TileData[],
  calendarHoursDelta: number,
  creativeInstantBuild: boolean,
): boolean {
  let anyCompleted = false;
  if (calendarHoursDelta <= 0 && !creativeInstantBuild) return false;

  for (const tile of tiles) {
    const b = tile.building;
    if (!b) continue;
    if (!b.constructionStage) {
      b.constructionStage = 'operational';
      b.constructionProgress = 100;
      continue;
    }
    if (b.constructionStage === 'operational' || b.constructionStage === 'abandoned') continue;

    if (creativeInstantBuild) {
      b.constructionStage = 'operational';
      b.constructionProgress = 100;
      anyCompleted = true;
      continue;
    }

    const def = BUILDING_CATALOG[b.type];
    const hoursNeeded = Math.max(4, Math.min(18, (def?.unlockLevel ?? 1) * 3.5));
    const gain = (calendarHoursDelta / hoursNeeded) * 100;
    const nextProgress = Math.min(100, (b.constructionProgress ?? 10) + gain);
    b.constructionProgress = nextProgress;

    if (nextProgress >= 100) {
      b.constructionStage = 'operational';
      anyCompleted = true;
    } else if (nextProgress >= 35) {
      b.constructionStage = 'under_construction';
    } else {
      b.constructionStage = 'construction_site';
    }
  }

  return anyCompleted;
}

/**
 * Computes repair/rehabilitation cost for a deteriorated or abandoned building.
 */
export function getBuildingRepairCost(building: PlacedBuilding): number {
  const def = BUILDING_CATALOG[building.type];
  const missingCond = Math.max(0, 100 - (building.condition ?? 100));
  if (missingCond <= 0) return 0;
  return Math.max(1500, Math.round(def.cost * 0.35 * (missingCond / 100)));
}

/**
 * Restores a building's condition and operational status after municipal or private rehabilitation.
 */
export function repairPlacedBuilding(building: PlacedBuilding): PlacedBuilding {
  return {
    ...building,
    condition: 100,
    conservationState: 'excelente',
    abandonedSinceMonth: undefined,
    constructionStage:
      building.constructionStage === 'abandoned' ? 'operational' : building.constructionStage ?? 'operational',
    constructionProgress:
      building.constructionStage === 'abandoned' ? 100 : building.constructionProgress ?? 100,
  };
}

/**
 * Steps gradual monthly conservation/deterioration for operational buildings.
 * - Operational, serviced buildings keep stable/high condition
 * - Unserviced buildings (no power/water/road), heavy pollution, or underfunded public maintenance decay gradually
 * - Condition < 15 transitions to 'abandonado' (reversible via repair!)
 */
export function stepBuildingConservation(
  tiles: TileData[],
  economy: EconomyState,
  monthSeq: number,
  options?: { purchasingPowerAvg?: number; economicStress?: number },
): { deterioratedCount: number; abandonedCount: number; newlyAbandoned: number } {
  let deterioratedCount = 0;
  let abandonedCount = 0;
  let newlyAbandoned = 0;

  const avgInfraFunding =
    (economy.budgetTransit + economy.budgetHealth + economy.budgetEducation + economy.budgetSafety) / 4;
  const purchasingPowerAvg = options?.purchasingPowerAvg ?? 60;
  const economicStress = options?.economicStress ?? 0;

  for (const tile of tiles) {
    const b = tile.building;
    if (!b) continue;
    const def = BUILDING_CATALOG[b.type];
    if (def.isRoad) {
      b.conservationState = getBuildingConservationState(b.condition ?? 100);
      continue;
    }
    if (b.constructionStage && b.constructionStage !== 'operational' && b.constructionStage !== 'abandoned') {
      continue;
    }

    const prevState = b.conservationState ?? getBuildingConservationState(b.condition ?? 100);
    const hasPower = def.powerDemand === 0 || b.powered;
    const hasWater = def.waterDemand === 0 || b.watered;
    const hasRoad = def.id === 'rede_energia' || def.id === 'saneamento' || b.connectedRoad;

    let delta = 0;
    if (!hasPower || !hasWater || !hasRoad) {
      delta -= 8;
    }
    if (tile.pollution > 45) {
      delta -= Math.min(4, (tile.pollution - 45) * 0.12);
    }
    if (b.ownerType === 'public' && avgInfraFunding < 0.7) {
      delta -= (0.7 - avgInfraFunding) * 10;
    }
    if (b.ownerType === 'private' && (purchasingPowerAvg < 35 || economicStress > 50)) {
      delta -= 3.5;
    }

    // Well-serviced buildings with healthy funding recover gently up to 100 (unless already abandoned)
    if (delta === 0 && b.constructionStage !== 'abandoned') {
      if (hasPower && hasWater && hasRoad && (b.ownerType === 'private' || avgInfraFunding >= 0.9)) {
        delta = 1.5;
      } else {
        delta = -0.35; // gentle natural aging when maintenance is minimal
      }
    }

    const nextCondition = Math.max(0, Math.min(100, Math.round((b.condition ?? 100) + delta)));
    b.condition = nextCondition;
    const nextState = getBuildingConservationState(nextCondition);
    b.conservationState = nextState;

    if (nextState === 'abandonado') {
      abandonedCount++;
      b.constructionStage = 'abandoned';
      if (b.abandonedSinceMonth === undefined) {
        b.abandonedSinceMonth = monthSeq;
      }
      if (prevState !== 'abandonado') {
        newlyAbandoned++;
      }
    } else if (nextState === 'desgastado' || nextState === 'precario') {
      deterioratedCount++;
    }
  }

  return { deterioratedCount, abandonedCount, newlyAbandoned };
}
