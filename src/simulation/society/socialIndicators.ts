import {
  CitizenAgent,
  CitySocialIndicators,
  CommercialDemandSummary,
  Household,
  MigrationSummary,
  SocialAssistanceSummary,
  SocialMonthlySnapshot,
  SocialServicesMonthlySummary,
  SocialSystemHooks,
  SocioeconomicClass,
  TileData,
} from '../../types/game';
import { getBuildingConservationState, SOCIAL_CONFIG } from './socialConfig';

const MONTH_ABBR = ['Jan', 'Fev', 'Mar', 'Abr', 'Mai', 'Jun', 'Jul', 'Ago', 'Set', 'Out', 'Nov', 'Dez'];

function computeMedian(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) return Math.round(sorted[mid]);
  return Math.round((sorted[mid - 1] + sorted[mid]) / 2);
}

/**
 * Computes commercial demand derived from actual household food, essential,
 * and non-essential consumption & purchasing power.
 */
export function computeCommercialDemandSummary(
  households: Household[],
  citizens: CitizenAgent[],
  population: number,
): CommercialDemandSummary {
  const samplePeople = Math.max(
    1,
    households.reduce((acc, h) => acc + Math.max(1, h.memberIds.length), 0),
  );
  const popScale = Math.max(1, population / samplePeople);

  let foodConsumption = 0;
  let essentialConsumption = 0;
  let nonEssentialConsumption = 0;

  for (const hh of households) {
    foodConsumption += hh.foodOwnSpend ?? hh.foodAcquired ?? hh.foodExpense ?? 0;
    essentialConsumption += hh.essentialExpenses ?? 0;
    nonEssentialConsumption += hh.nonEssentialExpenses ?? 0;
  }

  const purchasingPowerAvg =
    citizens.length > 0
      ? Math.round(citizens.reduce((a, c) => a + (c.purchasingPower ?? 55), 0) / citizens.length)
      : 55;

  const demandRealizationFactor = Number(
    Math.max(0.55, Math.min(1.25, 0.58 + (purchasingPowerAvg / 100) * 0.62)).toFixed(2),
  );

  return {
    foodConsumption: Math.round(foodConsumption * popScale),
    essentialConsumption: Math.round(essentialConsumption * popScale),
    nonEssentialConsumption: Math.round(nonEssentialConsumption * popScale),
    totalHouseholdDemand: Math.round((essentialConsumption + nonEssentialConsumption) * popScale),
    purchasingPowerAvg,
    demandRealizationFactor,
  };
}

/**
 * Computes city-wide socioeconomic indicators extrapolated from simulated agents/households
 * while transparently flagging small sample sizes (<30 agents).
 */
export function computeCitySocialIndicators(params: {
  households: Household[];
  citizens: CitizenAgent[];
  population: number;
  macroUnemploymentRate: number;
  assistanceSummary: SocialAssistanceSummary;
  tiles?: TileData[];
  socialServicesSummary?: SocialServicesMonthlySummary;
  migrationSummary?: MigrationSummary;
}): CitySocialIndicators {
  const {
    households,
    citizens,
    population,
    macroUnemploymentRate,
    assistanceSummary,
    tiles = [],
    socialServicesSummary,
    migrationSummary,
  } = params;

  const citizensById = new Map(citizens.map((c) => [c.id, c]));
  const sampleAgentCount = citizens.length;
  const safePop = Math.max(1, population);

  const classPopRaw: Record<SocioeconomicClass, number> = {
    alta_vulnerabilidade: 0,
    baixa_renda: 0,
    classe_media_baixa: 0,
    classe_media: 0,
    classe_alta: 0,
  };

  let samplePeopleTotal = 0;
  let poorPeople = 0;
  let extremePoorPeople = 0;
  let foodInsecurePeople = 0;
  let severeFoodInsecurePeople = 0;
  let homelessSamplePeople = 0;
  let shelteredSamplePeople = 0;
  let homelessHouseholds = 0;
  let shelteredHouseholds = 0;
  let socialHousingHouseholds = 0;
  let inadimplentHouseholds = 0;
  let renegotiatingHouseholds = 0;

  let hhDebtOrArrearsCount = 0;
  let hhHousingStressedCount = 0;
  let totalVulnerabilityWeighted = 0;
  let totalFoodSecurityWeighted = 0;
  const hhIncomes: number[] = [];
  const hhReserves: number[] = [];

  for (const hh of households) {
    const members = hh.memberIds
      .map((id) => citizensById.get(id))
      .filter((c): c is CitizenAgent => Boolean(c));
    const mCount = Math.max(1, members.length);
    samplePeopleTotal += mCount;

    const hhIncome = hh.totalIncome ?? 0;
    const hhBenefits = hh.socialBenefits ?? 0;
    const perCapita = (hhIncome + hhBenefits) / mCount;
    const cls = hh.socioeconomicClass ?? 'classe_media_baixa';

    classPopRaw[cls] += mCount;
    if (perCapita < SOCIAL_CONFIG.povertyPerCapita || hh.povertyLevel === 'pobre' || hh.povertyLevel === 'pobreza_extrema') {
      poorPeople += mCount;
    }
    if (perCapita < SOCIAL_CONFIG.extremePovertyPerCapita || hh.povertyLevel === 'pobreza_extrema') {
      extremePoorPeople += mCount;
    }

    const fsState = hh.foodSecurityState ?? 'segura';
    if (fsState !== 'segura') foodInsecurePeople += mCount;
    if (fsState === 'inseguranca_grave') severeFoodInsecurePeople += mCount;

    if ((hh.debt ?? 0) > 0 || (hh.arrears ?? 0) > 0) {
      hhDebtOrArrearsCount++;
    }
    if ((hh.arrears ?? 0) > 0) {
      inadimplentHouseholds++;
    }
    if (hh.renegotiationPlan?.active) {
      renegotiatingHouseholds++;
    }

    const isSheltered = hh.occupancyMode === 'abrigo' || hh.housingStatus === 'abrigada';
    const isUnhoused =
      !hh.residenceBuildingId ||
      hh.occupancyMode === 'sem_moradia' ||
      hh.housingStatus === 'sem_moradia' ||
      isSheltered;

    if (isSheltered) {
      shelteredHouseholds++;
      shelteredSamplePeople += mCount;
    }
    if (isUnhoused) {
      homelessHouseholds++;
      homelessSamplePeople += mCount;
    }
    if (hh.occupancyMode === 'habitacao_social') {
      socialHousingHouseholds++;
    }

    const rentRatio = hhIncome + hhBenefits > 0 ? (hh.housingCost ?? 0) / (hhIncome + hhBenefits) : 0;
    if (
      isUnhoused ||
      rentRatio > 0.32 ||
      (hh.arrears ?? 0) > 0 ||
      hh.housingStatus === 'risco_despejo' ||
      hh.housingStatus === 'pressionada'
    ) {
      hhHousingStressedCount++;
    }

    totalVulnerabilityWeighted += (hh.vulnerabilityScore ?? 30) * mCount;
    totalFoodSecurityWeighted += (hh.foodSecurityScore ?? 75) * mCount;
    hhIncomes.push(hhIncome + hhBenefits);
    hhReserves.push(hh.reserves ?? 0);
  }

  let activeOccupations = 0;
  let deterioratedBuildings = 0;
  let abandonedBuildings = 0;
  for (const t of tiles) {
    if (t.conflict?.type === 'occupation') activeOccupations++;
    if (t.building) {
      const cState = t.building.conservationState ?? getBuildingConservationState(t.building.condition ?? 100);
      if (cState === 'desgastado' || cState === 'precario') deterioratedBuildings++;
      if (cState === 'abandonado') abandonedBuildings++;
    }
  }

  const denomPeople = Math.max(1, samplePeopleTotal);
  const scale = safePop / denomPeople;

  const populationByClass: Record<SocioeconomicClass, number> = {
    alta_vulnerabilidade: Math.round(classPopRaw.alta_vulnerabilidade * scale),
    baixa_renda: Math.round(classPopRaw.baixa_renda * scale),
    classe_media_baixa: Math.round(classPopRaw.classe_media_baixa * scale),
    classe_media: Math.round(classPopRaw.classe_media * scale),
    classe_alta: Math.round(classPopRaw.classe_alta * scale),
  };

  const classSharesPct: Record<SocioeconomicClass, number> = {
    alta_vulnerabilidade: Number(((classPopRaw.alta_vulnerabilidade / denomPeople) * 100).toFixed(1)),
    baixa_renda: Number(((classPopRaw.baixa_renda / denomPeople) * 100).toFixed(1)),
    classe_media_baixa: Number(((classPopRaw.classe_media_baixa / denomPeople) * 100).toFixed(1)),
    classe_media: Number(((classPopRaw.classe_media / denomPeople) * 100).toFixed(1)),
    classe_alta: Number(((classPopRaw.classe_alta / denomPeople) * 100).toFixed(1)),
  };

  const workingAgeAgents = citizens.filter((c) => c.age >= 18 && c.age < 64);
  const unemployedAgents = workingAgeAgents.filter((c) => !c.employedAtId);
  const longTermUnempAgents = unemployedAgents.filter((c) => (c.unemploymentMonths ?? 0) >= 3);

  const agentUnemploymentRate =
    workingAgeAgents.length > 0 ? (unemployedAgents.length / workingAgeAgents.length) * 100 : macroUnemploymentRate;
  const realUnemploymentRate = Number(
    (macroUnemploymentRate * 0.55 + agentUnemploymentRate * 0.45).toFixed(1),
  );
  const longTermUnemploymentRate =
    workingAgeAgents.length > 0
      ? Number(((longTermUnempAgents.length / workingAgeAgents.length) * 100).toFixed(1))
      : 0;

  const hhCount = Math.max(1, households.length);
  const averageHouseholdIncome = Math.round(
    hhIncomes.reduce((a, b) => a + b, 0) / Math.max(1, hhIncomes.length),
  );
  const medianHouseholdIncome = computeMedian(hhIncomes);
  const averageHouseholdReserves = Math.round(
    hhReserves.reduce((a, b) => a + b, 0) / Math.max(1, hhReserves.length),
  );

  const povertyRate = Number(((poorPeople / denomPeople) * 100).toFixed(1));
  const extremePovertyRate = Number(((extremePoorPeople / denomPeople) * 100).toFixed(1));
  const foodInsecurityRate = Number(((foodInsecurePeople / denomPeople) * 100).toFixed(1));
  const severeFoodInsecurityRate = Number(((severeFoodInsecurePeople / denomPeople) * 100).toFixed(1));
  const householdDebtRate = Number(((hhDebtOrArrearsCount / hhCount) * 100).toFixed(1));
  const housingStressRate = Number(((hhHousingStressedCount / hhCount) * 100).toFixed(1));
  const homelessRate = Number(((homelessSamplePeople / denomPeople) * 100).toFixed(1));
  const inadimplencyRate = Number(((inadimplentHouseholds / hhCount) * 100).toFixed(1));
  const averageVulnerability = Math.round(totalVulnerabilityWeighted / denomPeople);
  const averageFoodSecurity = Math.round(totalFoodSecurityWeighted / denomPeople);

  const socialDemandPressure = Math.max(
    0,
    Math.min(
      100,
      Math.round(
        povertyRate * 0.65 +
          foodInsecurityRate * 0.6 +
          (100 - assistanceSummary.coverageRate) * 0.25 +
          housingStressRate * 0.25 +
          homelessRate * 0.4,
      ),
    ),
  );

  const hooks: SocialSystemHooks = {
    housingStressRatio: housingStressRate,
    informalityPressure: Math.min(100, Math.round(realUnemploymentRate * 1.4 + longTermUnemploymentRate * 1.8)),
    institutionalTrustDelta: Number(
      Math.max(
        -12,
        Math.min(
          10,
          (assistanceSummary.coverageRate - 50) * 0.08 -
            severeFoodInsecurityRate * 0.35 -
            extremePovertyRate * 0.2 -
            homelessRate * 0.15,
        ),
      ).toFixed(1),
    ),
    socialTensionIndex: Math.min(
      100,
      Math.round(
        severeFoodInsecurityRate * 1.4 +
          longTermUnemploymentRate * 1.1 +
          housingStressRate * 0.45 +
          homelessRate * 0.55 +
          (100 - assistanceSummary.coverageRate) * 0.2,
      ),
    ),
    migrationPushFactor: Number(
      Math.max(
        -25,
        Math.min(20, (averageFoodSecurity - 65) * 0.25 - realUnemploymentRate * 0.35 - homelessRate * 0.25),
      ).toFixed(1),
    ),
  };

  const commercialDemand = computeCommercialDemandSummary(households, citizens, safePop);

  return {
    populationByClass,
    classSharesPct,
    povertyRate,
    extremePovertyRate,
    foodInsecurityRate,
    severeFoodInsecurityRate,
    realUnemploymentRate,
    longTermUnemploymentRate,
    averageHouseholdIncome,
    medianHouseholdIncome,
    averageHouseholdReserves,
    householdDebtRate,
    housingStressRate,
    averageVulnerability,
    averageFoodSecurity,
    socialAssistanceCoverage: assistanceSummary.coverageRate,
    socialAssistanceQueue: assistanceSummary.waitingPopulationEstimate,
    socialDemandPressure,
    agentSampleSize: sampleAgentCount,
    householdSampleSize: households.length,
    isSmallSampleEstimate: sampleAgentCount < SOCIAL_CONFIG.smallSampleAgentThreshold,
    assistanceSummary,
    hooks,
    homelessHouseholds,
    homelessPeople: Math.round(homelessSamplePeople * scale),
    homelessRate,
    shelteredHouseholds,
    shelteredPeople: Math.round(shelteredSamplePeople * scale),
    socialHousingHouseholds,
    inadimplentHouseholds,
    inadimplencyRate,
    renegotiatingHouseholds,
    activeOccupations,
    deterioratedBuildings,
    abandonedBuildings,
    socialServicesSummary,
    migrationSummary,
    commercialDemand,
  };
}

export function buildSocialMonthlySnapshot(
  month: number,
  year: number,
  population: number,
  social: CitySocialIndicators,
): SocialMonthlySnapshot {
  const mAbbr = MONTH_ABBR[(Math.max(1, month) - 1) % 12];
  return {
    month,
    year,
    label: `${mAbbr}/A${year}`,
    population,
    povertyRate: social.povertyRate,
    extremePovertyRate: social.extremePovertyRate,
    foodInsecurityRate: social.foodInsecurityRate,
    severeFoodInsecurityRate: social.severeFoodInsecurityRate,
    unemploymentRate: social.realUnemploymentRate,
    averageHouseholdIncome: social.averageHouseholdIncome,
    averageFoodSecurity: social.averageFoodSecurity,
    averageVulnerability: social.averageVulnerability,
    assistanceCoverageRate: social.socialAssistanceCoverage,
    assistanceSpent: social.assistanceSummary.assistanceSpent,
    homelessRate: social.homelessRate ?? 0,
    inadimplencyRate: social.inadimplencyRate ?? 0,
    netMigration: social.migrationSummary?.netMigration ?? 0,
  };
}
