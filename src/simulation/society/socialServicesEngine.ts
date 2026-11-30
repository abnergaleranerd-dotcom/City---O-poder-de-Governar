import { isBuildingUsable } from '../civic/civicEngine';
import {
  BUILDING_CATALOG,
  CitizenAgent,
  EconomyState,
  Household,
  SocialServicesMonthlySummary,
  TileData,
} from '../../types/game';
import { recordCitizenLifeEvent } from '../agents/citizenHistory';
import { SOCIAL_CONFIG } from './socialConfig';

export interface OperationalSocialServices {
  crasTiles: TileData[];
  shelterTiles: TileData[];
  restaurantTiles: TileData[];
  qualificationTiles: TileData[];
  socialHousingTiles: TileData[];
  crasCapacityHouseholds: number;
  shelterCapacityPeople: number;
  restaurantMealCapacity: number;
  qualificationCapacity: number;
  socialHousingUnits: number;
}

export function isSocialBuildingOperational(tile: TileData): boolean {
  const b = tile.building;
  if (!b || !isBuildingUsable(tile)) return false;
  if (b.constructionStage && b.constructionStage !== 'operational') return false;
  if ((b.condition ?? 100) < 15 || b.conservationState === 'abandonado') return false;
  const def = BUILDING_CATALOG[b.type];
  if (!def) return false;
  const hasRoad = def.isRoad || b.connectedRoad;
  const hasPower = def.powerDemand === 0 || b.powered;
  const hasWater = def.waterDemand === 0 || b.watered;
  return hasRoad && hasPower && hasWater;
}

export function evaluateOperationalSocialServices(tiles: TileData[]): OperationalSocialServices {
  const crasTiles: TileData[] = [];
  const shelterTiles: TileData[] = [];
  const restaurantTiles: TileData[] = [];
  const qualificationTiles: TileData[] = [];
  const socialHousingTiles: TileData[] = [];

  let crasCapacityHouseholds = 0;
  let shelterCapacityPeople = 0;
  let restaurantMealCapacity = 0;
  let qualificationCapacity = 0;
  let socialHousingUnits = 0;

  for (const t of tiles) {
    if (!t.building || !isSocialBuildingOperational(t)) continue;
    const b = t.building;
    const lvlMult = b.level === 1 ? 1 : b.level === 2 ? 1.35 : 1.7;

    if (b.type === 'centro_assistencia') {
      crasTiles.push(t);
      crasCapacityHouseholds += Math.round(SOCIAL_CONFIG.crasHouseholdsPerUnit * lvlMult);
    } else if (b.type === 'abrigo_municipal') {
      shelterTiles.push(t);
      shelterCapacityPeople += Math.round(SOCIAL_CONFIG.shelterCapacityPerUnit * lvlMult);
    } else if (b.type === 'restaurante_popular') {
      restaurantTiles.push(t);
      restaurantMealCapacity += Math.round(SOCIAL_CONFIG.popularRestaurantMealsPerUnit * lvlMult);
    } else if (b.type === 'centro_qualificacao' || b.type === 'centro_profissionalizante') {
      qualificationTiles.push(t);
      qualificationCapacity += Math.round(SOCIAL_CONFIG.qualificationCapacityPerUnit * lvlMult);
    } else if (b.type === 'conjunto_habitacional') {
      socialHousingTiles.push(t);
      const def = BUILDING_CATALOG.conjunto_habitacional;
      socialHousingUnits += Math.max(2, Math.round((def.housingCapacity * lvlMult) / 8));
    }
  }

  return {
    crasTiles,
    shelterTiles,
    restaurantTiles,
    qualificationTiles,
    socialHousingTiles,
    crasCapacityHouseholds,
    shelterCapacityPeople,
    restaurantMealCapacity,
    qualificationCapacity,
    socialHousingUnits,
  };
}

/**
 * Executes monthly operation of municipal social services:
 * - Municipal Shelter: keeps intact unhoused families together without masking permanent housing deficit
 * - Popular Restaurant: serves prioritized food-insecure/poor citizens under municipal social budget
 * - Qualification Center: trains working-age adults to raise tier, employability, and wages
 * Never double-deducts from economy.treasury.
 */
export function stepSocialServicesMonthly(params: {
  households: Household[];
  citizens: CitizenAgent[];
  tiles: TileData[];
  economy: EconomyState;
  population: number;
  day: number;
  month: number;
  year: number;
  syncOnly?: boolean;
}): SocialServicesMonthlySummary {
  const { households, citizens, tiles, economy, population, day, month, year, syncOnly = false } = params;
  const services = evaluateOperationalSocialServices(tiles);
  const citizensById = new Map(citizens.map((c) => [c.id, c]));

  // 1. Municipal Shelter allocation (intact households only; never overwrites residenceBuildingId)
  const shelterFreeById = new Map<string, number>();
  for (const st of services.shelterTiles) {
    if (!st.building) continue;
    const lvlMult = st.building.level === 1 ? 1 : st.building.level === 2 ? 1.35 : 1.7;
    shelterFreeById.set(
      st.building.id,
      Math.round(SOCIAL_CONFIG.shelterCapacityPerUnit * lvlMult),
    );
  }

  let shelteredPeople = 0;
  let shelteredHouseholds = 0;
  let socialHousingOccupied = 0;

  // Validate existing shelter assignments first, then admit unhoused intact families
  const shelterCandidates: Household[] = [];
  for (const hh of households) {
    const mCount = hh.memberIds.length;
    if (hh.residenceBuildingId) {
      hh.shelterBuildingId = null;
      if (hh.occupancyMode === 'habitacao_social') {
        socialHousingOccupied += mCount;
      }
      continue;
    }

    if (hh.shelterBuildingId && shelterFreeById.has(hh.shelterBuildingId)) {
      const free = shelterFreeById.get(hh.shelterBuildingId)!;
      if (free >= mCount) {
        shelterFreeById.set(hh.shelterBuildingId, free - mCount);
        hh.occupancyMode = 'abrigo';
        hh.housingStatus = 'abrigada';
        shelteredPeople += mCount;
        shelteredHouseholds++;
        continue;
      }
    }

    hh.shelterBuildingId = null;
    if (hh.occupancyMode === 'abrigo') {
      hh.occupancyMode = 'sem_moradia';
      hh.housingStatus = 'sem_moradia';
    }
    shelterCandidates.push(hh);
  }

  // Sort unhoused families: highest vulnerability / dependents first
  shelterCandidates.sort((a, b) => {
    const depA = a.memberIds.filter((id) => {
      const m = citizensById.get(id);
      return m && (m.age < 18 || m.age >= 64);
    }).length;
    const depB = b.memberIds.filter((id) => {
      const m = citizensById.get(id);
      return m && (m.age < 18 || m.age >= 64);
    }).length;
    return (b.vulnerabilityScore ?? 0) + depB * 12 - ((a.vulnerabilityScore ?? 0) + depA * 12);
  });

  for (const hh of shelterCandidates) {
    const mCount = hh.memberIds.length;
    let chosenShelterId: string | null = null;
    for (const [sId, free] of shelterFreeById.entries()) {
      if (free >= mCount) {
        chosenShelterId = sId;
        shelterFreeById.set(sId, free - mCount);
        break;
      }
    }
    if (chosenShelterId) {
      hh.shelterBuildingId = chosenShelterId;
      hh.occupancyMode = 'abrigo';
      hh.housingStatus = 'abrigada';
      shelteredPeople += mCount;
      shelteredHouseholds++;
      if (!syncOnly) {
        for (const id of hh.memberIds) {
          const m = citizensById.get(id);
          if (m) {
            recordCitizenLifeEvent(m, {
              day,
              month,
              year,
              category: 'moradia',
              text: 'Família acolhida unida no Abrigo Municipal.',
            });
          }
        }
      }
    }
  }

  const shelterOccupancyPct =
    services.shelterCapacityPeople > 0
      ? Math.min(100, Math.round((shelteredPeople / services.shelterCapacityPeople) * 100))
      : 0;

  // 2. Popular Restaurant (community meal access within social budget cap; never double-deducts treasury)
  const restaurantOperational = services.restaurantTiles.length > 0 && economy.budgetSocial >= 0.35;
  let restaurantMealsServed = 0;
  let restaurantQueue = 0;

  const hhById = new Map(households.map((h) => [h.id, h]));
  for (const c of citizens) {
    c.hasCommunityMealAccess = false;
  }

  if (restaurantOperational) {
    const needyCitizens = citizens
      .filter((c) => {
        const hh = c.householdId ? hhById.get(c.householdId) : undefined;
        const fs = c.foodSecurityState ?? hh?.foodSecurityState ?? 'segura';
        const pov = c.povertyLevel ?? hh?.povertyLevel ?? 'nao_pobre';
        return (
          fs !== 'segura' ||
          pov === 'pobre' ||
          pov === 'pobreza_extrema' ||
          hh?.occupancyMode === 'sem_moradia' ||
          hh?.occupancyMode === 'abrigo'
        );
      })
      .sort((a, b) => (a.foodSecurityScore ?? 70) - (b.foodSecurityScore ?? 70));

    for (const c of needyCitizens) {
      if (restaurantMealsServed < services.restaurantMealCapacity) {
        c.hasCommunityMealAccess = true;
        restaurantMealsServed++;
      } else {
        restaurantQueue++;
      }
    }
  }

  const samplePeople = Math.max(1, citizens.length);
  const popScale = Math.max(1, population / samplePeople);
  const municipalSocialBudget = Math.max(
    0,
    economy.expenseBreakdown.socialPrograms > 0
      ? economy.expenseBreakdown.socialPrograms
      : (5500 + population * 32) * economy.budgetSocial,
  );
  const maxRestaurantBudget = Math.round(municipalSocialBudget * 0.22);
  const rawSubsidyCost = Math.round(
    restaurantMealsServed * popScale * 30 * SOCIAL_CONFIG.popularRestaurantSubsidyPerMeal,
  );
  const restaurantSubsidyCost = Math.min(maxRestaurantBudget, rawSubsidyCost);

  // 3. Qualification Centers (enroll unemployed or low-skill adults, graduate tier after required months)
  let qualificationEnrolled = 0;
  let qualificationCompletedTotal = citizens.filter((c) => (c.qualificationTier ?? 0) > 0).length;

  if (services.qualificationTiles.length > 0) {
    const primaryCenterId = services.qualificationTiles[0].building?.id ?? null;
    const eligibleStudents = citizens
      .filter((c) => c.age >= 18 && c.age < 64 && (c.qualificationTier ?? 0) < 2)
      .sort((a, b) => {
        const aUnemp = a.employedAtId ? 0 : 1;
        const bUnemp = b.employedAtId ? 0 : 1;
        if (bUnemp !== aUnemp) return bUnemp - aUnemp;
        return (b.unemploymentMonths ?? 0) - (a.unemploymentMonths ?? 0);
      });

    for (const c of eligibleStudents) {
      if (qualificationEnrolled >= services.qualificationCapacity) {
        c.enrolledQualificationId = null;
        continue;
      }
      c.enrolledQualificationId = primaryCenterId;
      qualificationEnrolled++;

      if (!syncOnly) {
        const prevProg = c.qualificationProgress ?? 0;
        const nextProg = prevProg + 1;
        if (nextProg >= SOCIAL_CONFIG.qualificationMonthsRequired) {
          const nextTier = Math.min(2, (c.qualificationTier ?? 0) + 1) as 0 | 1 | 2;
          c.qualificationTier = nextTier;
          c.qualificationProgress = 0;
          if (c.education === 'Básico') {
            c.education = 'Médio';
          } else if (c.education === 'Médio' && nextTier === 2) {
            c.education = 'Superior';
          }
          if (c.employedAtId && (c.salary ?? 0) > 0) {
            const lift = nextTier === 1 ? 1 + SOCIAL_CONFIG.qualificationWageBoostTier1 : 1 + 0.16;
            c.salary = Math.round((c.salary ?? c.income) * lift);
            c.income = c.salary;
          }
          c.needs.education = Math.min(100, (c.needs.education ?? 60) + 18);
          qualificationCompletedTotal++;
          recordCitizenLifeEvent(c, {
            day,
            month,
            year,
            category: 'educacao',
            text: `Concluiu módulo ${nextTier} de qualificação profissional.`,
          });
        } else {
          c.qualificationProgress = nextProg;
        }
      }
    }
  } else {
    for (const c of citizens) {
      c.enrolledQualificationId = null;
    }
  }

  return {
    crasCount: services.crasTiles.length,
    crasCapacityHouseholds: services.crasCapacityHouseholds,
    shelterCount: services.shelterTiles.length,
    shelterCapacityPeople: services.shelterCapacityPeople,
    shelteredPeople,
    shelteredHouseholds,
    shelterOccupancyPct,
    restaurantCount: services.restaurantTiles.length,
    restaurantOperational,
    restaurantMealCapacity: services.restaurantMealCapacity,
    restaurantMealsServed,
    restaurantQueue,
    restaurantSubsidyCost,
    qualificationCenterCount: services.qualificationTiles.length,
    qualificationEnrolled,
    qualificationCompletedTotal,
    socialHousingUnits: services.socialHousingUnits,
    socialHousingOccupied,
  };
}
