import {
  BUILDING_CATALOG,
  CitizenAgent,
  CitySocialIndicators,
  EconomyState,
  Household,
  MigrationSummary,
  TileData,
  Workplace,
} from '../../types/game';
import { createCitizenAgent } from '../cityGenerator';
import { computeBuildingAccess } from '../navigation/obstacleSystem';
import { createEmptyDebtBreakdown } from './socialConfig';

const MIGRANT_SURNAMES = [
  'Nogueira',
  'Mendes',
  'Farias',
  'Teixeira',
  'Cardoso',
  'Duarte',
  'Ramos',
  'Barreto',
];

/**
 * Deterministic family-level urban migration replacing arbitrary agent array slicing.
 * Inflow and outflow respond to housing, jobs, food security, homelessness, and taxes.
 * Always moves intact Household units and cleans up workplace/building references.
 */
export function stepCityMigration(params: {
  population: number;
  citizens: CitizenAgent[];
  households: Household[];
  tiles: TileData[];
  economy: EconomyState;
  qualityOfLife: number;
  housingCapacity: number;
  jobsTotal: number;
  socialIndicators?: CitySocialIndicators;
  workplaces?: Workplace[];
  month: number;
  year: number;
}): {
  newPopulation: number;
  citizens: CitizenAgent[];
  households: Household[];
  summary: MigrationSummary;
} {
  const {
    population,
    citizens,
    households,
    tiles,
    economy,
    qualityOfLife,
    housingCapacity,
    jobsTotal,
    socialIndicators,
    month,
    year,
  } = params;

  const housingGap = housingCapacity - population;
  const jobPull = jobsTotal - population * 0.72;
  const taxDrag = (economy.iptuRate - 1.5) * 6 + (economy.issRate - 2.5) * 4;
  const qolPull = (qualityOfLife - 50) * 0.55;
  const socialPush =
    (socialIndicators?.homelessRate ?? 0) * 0.35 +
    (socialIndicators?.severeFoodInsecurityRate ?? 0) * 0.4 +
    Math.max(0, (socialIndicators?.realUnemploymentRate ?? 0) - 12) * 0.45;
  const servicePull =
    (socialIndicators?.socialServicesSummary?.crasCount ?? 0) * 1.5 +
    (socialIndicators?.socialServicesSummary?.restaurantCount ?? 0) * 1.5 +
    (socialIndicators?.socialServicesSummary?.socialHousingUnits ?? 0) * 0.05;

  let popDelta = Math.round(
    Math.max(
      -42,
      Math.min(85, housingGap * 0.18 + jobPull * 0.12 + qolPull + servicePull - taxDrag - socialPush),
    ),
  );
  if (population + popDelta < 30) popDelta = 30 - population;
  const newPopulation = Math.max(30, population + popDelta);

  const targetAgentCount = Math.min(110, Math.max(18, Math.round(18 + Math.sqrt(newPopulation) * 1.45)));

  let nextCitizens = [...citizens];
  let nextHouseholds = households.map((h) => ({ ...h, memberIds: [...h.memberIds] }));
  const citizensById = new Map(nextCitizens.map((c) => [c.id, c]));

  let arrivedHouseholds = 0;
  let departedHouseholds = 0;
  let arrivedPeople = 0;
  let departedPeople = 0;

  // Outflow: remove complete households starting with most strained/unhoused families
  if (nextCitizens.length > targetAgentCount && nextHouseholds.length > 4) {
    const sortedForDeparture = [...nextHouseholds].sort((a, b) => {
      const score = (h: Household) => {
        const unhoused = h.occupancyMode === 'sem_moradia' ? 40 : h.occupancyMode === 'abrigo' ? 18 : 0;
        const vuln = (h.vulnerabilityScore ?? 30) * 0.6;
        const foodPenalty = Math.max(0, 60 - (h.foodSecurityScore ?? 75)) * 0.5;
        const happyPenalty = Math.max(0, 60 - h.happiness) * 0.4;
        return unhoused + vuln + foodPenalty + happyPenalty;
      };
      return score(b) - score(a);
    });

    const removedMemberIds = new Set<string>();
    const removedHouseholdIds = new Set<string>();

    for (const hh of sortedForDeparture) {
      if (nextCitizens.length - removedMemberIds.size <= targetAgentCount) break;
      if (nextHouseholds.length - removedHouseholdIds.size <= 4) break;
      // Only depart whole families when negative pressure exists or agent pool clearly exceeds target
      if (nextCitizens.length - removedMemberIds.size - hh.memberIds.length < 14) break;
      removedHouseholdIds.add(hh.id);
      for (const id of hh.memberIds) {
        removedMemberIds.add(id);
      }
      departedHouseholds++;
      departedPeople += hh.memberIds.length;
    }

    if (removedMemberIds.size > 0) {
      nextCitizens = nextCitizens.filter((c) => {
        if (!removedMemberIds.has(c.id)) return true;
        // Clean references
        c.occupiedSpotId = null;
        c.employedAtId = null;
        c.residenceBuildingId = null;
        return false;
      });
      nextHouseholds = nextHouseholds.filter((h) => !removedHouseholdIds.has(h.id));
      for (const c of nextCitizens) {
        if (c.talkingWithId && removedMemberIds.has(c.talkingWithId)) {
          c.talkingWithId = null;
          c.socialInteractionId = null;
        }
      }
    }
  } else if (nextCitizens.length < targetAgentCount) {
    // Inflow: arrive as intact family households (2-3 members) when housing exists
    const operationalHomes = tiles.filter(
      (t) =>
        t.building &&
        BUILDING_CATALOG[t.building.type].housingCapacity > 0 &&
        (!t.building.constructionStage || t.building.constructionStage === 'operational') &&
        (t.building.condition ?? 100) >= 15,
    );
    const operationalWorkplaces = tiles.filter(
      (t) =>
        t.building &&
        BUILDING_CATALOG[t.building.type].jobsProvided > 0 &&
        (!t.building.constructionStage || t.building.constructionStage === 'operational') &&
        t.building.powered &&
        t.building.watered,
    );

    if (operationalHomes.length > 0) {
      const deficitAgents = Math.min(6, targetAgentCount - nextCitizens.length);
      let created = 0;
      let famSeq = 0;
      while (created < deficitAgents) {
        const famSize = Math.min(deficitAgents - created, 2 + ((year + month + famSeq) % 2));
        const home = operationalHomes[(year * 7 + month + famSeq) % operationalHomes.length];
        const access = computeBuildingAccess(tiles, home);
        const surname = MIGRANT_SURNAMES[(year + month + famSeq) % MIGRANT_SURNAMES.length];
        const hhId = `hh_fam_mig_${year}_${month}_${famSeq}_${nextHouseholds.length}`;
        const memberIds: string[] = [];

        for (let m = 0; m < famSize; m++) {
          const seedIndex = nextCitizens.length + created + year * 100 + month * 10 + m;
          const work =
            m === 0 && operationalWorkplaces.length > 0
              ? operationalWorkplaces[(seedIndex + famSeq) % operationalWorkplaces.length]
              : null;
          const agent = createCitizenAgent(
            seedIndex,
            `${home.x},${home.z}`,
            work?.building?.id ?? null,
            work ? BUILDING_CATALOG[work.building!.type].name : null,
            access.sidewalkPoint.x,
            access.sidewalkPoint.z,
            home.building?.id ?? null,
          );
          const firstName = agent.name.split(' ')[0];
          agent.name = `${firstName} ${surname}`;
          agent.householdId = hhId;
          if (m > 0 && famSize >= 3 && m === famSize - 1) {
            agent.age = 9 + (seedIndex % 7);
            agent.profession = 'Estudante';
            agent.employedAtId = null;
            agent.employedAtName = null;
            agent.income = 0;
            agent.salary = 0;
            agent.employmentStatus = 'estudante';
          }
          nextCitizens.push(agent);
          memberIds.push(agent.id);
          created++;
        }

        nextHouseholds.push({
          id: hhId,
          surname,
          residenceBuildingId: home.building?.id ?? null,
          homeTileKey: `${home.x},${home.z}`,
          memberIds,
          monthlyRent: 0,
          reserves: 600,
          debt: 0,
          arrears: 0,
          debtBreakdown: createEmptyDebtBreakdown(),
          arrearsBreakdown: createEmptyDebtBreakdown(),
          occupancyMode: home.building?.type === 'conjunto_habitacional' ? 'habitacao_social' : 'alugada',
          housingStatus: 'estavel',
          happiness: 72,
        });
        arrivedHouseholds++;
        arrivedPeople += memberIds.length;
        famSeq++;
      }
    }
  }

  // Re-verify citizensById consistency
  for (const c of nextCitizens) {
    if (!citizensById.has(c.id)) citizensById.set(c.id, c);
  }

  const netMigration = popDelta;
  let driverSummary = 'Saldo populacional equilibrado.';
  if (netMigration >= 12) {
    driverSummary = 'Oferta de moradias, empregos e serviços atrai novas famílias.';
  } else if (netMigration <= -10) {
    driverSummary =
      (socialIndicators?.homelessRate ?? 0) > 10 || (socialIndicators?.realUnemploymentRate ?? 0) > 18
        ? 'Falta de moradia e desemprego pressionam saída de famílias.'
        : 'Pressão fiscal e custo de vida reduzem atratividade urbana.';
  }

  return {
    newPopulation,
    citizens: nextCitizens,
    households: nextHouseholds,
    summary: {
      arrivedHouseholds,
      departedHouseholds,
      arrivedPeople,
      departedPeople,
      netMigration,
      driverSummary,
    },
  };
}
