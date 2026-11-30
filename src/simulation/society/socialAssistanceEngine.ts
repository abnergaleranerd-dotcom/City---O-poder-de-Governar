import {
  CitizenAgent,
  EconomyState,
  Household,
  PoliticsState,
  SocialAssistanceSummary,
  SocialProgramId,
  SocialProgramStatus,
  TileData,
} from '../../types/game';
import { SOCIAL_CONFIG } from './socialConfig';

export interface HouseholdAssistanceAllocation {
  householdId: string;
  foodAid: number;
  cashTransfer: number;
  emergencyAid: number;
  housingSupport: number;
  totalAid: number;
  programs: SocialProgramId[];
  eligible: boolean;
  waiting: boolean;
  priorityScore: number;
}

export interface SocialAssistanceBatchResult {
  allocationsByHouseholdId: Map<string, HouseholdAssistanceAllocation>;
  summary: SocialAssistanceSummary;
}

/**
 * Allocates municipal social assistance strictly inside a bounded share (<=35%)
 * of the already-budgeted municipal `socialPrograms` expenditure.
 * Prioritizes households by vulnerability, food insecurity, dependents, and homelessness.
 * Never deducts money from economy.treasury a second time.
 */
export function allocateMonthlySocialAssistance(params: {
  households: Household[];
  citizensById: Map<string, CitizenAgent>;
  economy: EconomyState;
  politics: PoliticsState;
  tiles: TileData[];
  totalPopulation: number;
}): SocialAssistanceBatchResult {
  const { households, citizensById, economy, politics, tiles, totalPopulation } = params;

  const allocatedBudget = Math.max(
    0,
    Math.round(
      economy.expenseBreakdown.socialPrograms > 0
        ? economy.expenseBreakdown.socialPrograms
        : (5500 + totalPopulation * 32) * economy.budgetSocial,
    ),
  );
  const assistanceCap = Math.round(allocatedBudget * SOCIAL_CONFIG.assistanceBudgetCapShare);

  const samplePeople = Math.max(
    1,
    households.reduce((acc, h) => acc + Math.max(1, h.memberIds.length), 0),
  );
  const popScale = Math.max(1, totalPopulation / samplePeople);
  // Scaled cap per simulated sample household so city-wide budget translates proportionally
  // to the simulated sample while strictly respecting assistanceCap at municipal scale.
  const effectiveSampleCap = Math.max(0, Math.round(assistanceCap / popScale));

  const hasHousingPolicy = politics.activePolicies.includes('bill_housing_sub');
  const operationalCrasCount = tiles.filter(
    (t) =>
      t.building?.type === 'centro_assistencia' &&
      (!t.building.constructionStage || t.building.constructionStage === 'operational') &&
      (t.building.condition ?? 100) >= 15 &&
      t.building.connectedRoad &&
      t.building.powered &&
      t.building.watered,
  ).length;
  const vocationalCenters = tiles.filter(
    (t) =>
      (t.building?.type === 'centro_qualificacao' ||
        t.building?.type === 'centro_profissionalizante') &&
      (!t.building.constructionStage || t.building.constructionStage === 'operational') &&
      (t.building.condition ?? 100) >= 15 &&
      t.building.connectedRoad &&
      t.building.powered &&
      t.building.watered,
  );
  const hasVocationalCenter =
    politics.activePolicies.includes('bill_school_full') || vocationalCenters.length > 0;
  const crasEfficiencyBoost = 1 + Math.min(0.35, operationalCrasCount * 0.14);
  const crasSampleReachBonus = Math.round(effectiveSampleCap * Math.min(0.25, operationalCrasCount * 0.12));

  interface Candidate {
    hh: Household;
    members: CitizenAgent[];
    dependents: number;
    perCapitaIncome: number;
    vulnerability: number;
    foodSecurity: number;
    reserves: number;
    unemployedMonths: number;
    wantsFoodAid: boolean;
    wantsCashTransfer: boolean;
    wantsEmergencyAid: boolean;
    wantsHousingSupport: boolean;
    priorityScore: number;
  }

  const candidates: Candidate[] = [];
  const allocationsByHouseholdId = new Map<string, HouseholdAssistanceAllocation>();

  for (const hh of households) {
    const members = hh.memberIds
      .map((id) => citizensById.get(id))
      .filter((c): c is CitizenAgent => Boolean(c));
    const memberCount = Math.max(1, members.length);
    const dependents = members.filter((m) => m.age < 18 || m.age >= 64).length;

    const totalIncome = members.reduce((sum, m) => {
      const wage = m.employedAtId ? Math.max(0, m.salary ?? m.income ?? 0) : 0;
      const pension = m.age >= 64 ? Math.max(0, m.pensionIncome ?? 1900) : 0;
      return sum + wage + pension;
    }, 0);

    const perCapitaIncome = totalIncome / memberCount;
    const vulnerability = hh.vulnerabilityScore ?? 35;
    const foodSecurity = hh.foodSecurityScore ?? 72;
    const reserves = hh.reserves ?? members.reduce((s, m) => s + (m.balance ?? 0), 0);
    const unemployedMonths = members.reduce((mMax, m) => Math.max(mMax, m.unemploymentMonths ?? 0), 0);
    const isUnhoused = hh.occupancyMode === 'sem_moradia' || !hh.residenceBuildingId;

    const wantsFoodAid =
      foodSecurity < 64 ||
      perCapitaIncome < SOCIAL_CONFIG.povertyPerCapita * 1.15 ||
      (hh.unmetExpenses ?? 0) > 150;
    const wantsCashTransfer =
      perCapitaIncome < SOCIAL_CONFIG.povertyPerCapita ||
      vulnerability >= 50 ||
      (dependents > 0 && perCapitaIncome < 960);
    const wantsEmergencyAid =
      unemployedMonths >= 2 && reserves < 200 && perCapitaIncome < 900;
    const wantsHousingSupport =
      hasHousingPolicy &&
      (isUnhoused || ((hh.housingCost ?? hh.monthlyRent) > totalIncome * 0.35 && totalIncome < 3200));

    const eligible = wantsFoodAid || wantsCashTransfer || wantsEmergencyAid || wantsHousingSupport;

    const priorityScore =
      vulnerability * 1.45 +
      (100 - foodSecurity) * 1.15 +
      dependents * 8 +
      (isUnhoused ? 20 : 0) +
      (operationalCrasCount > 0 ? 6 : 0) +
      Math.max(0, (SOCIAL_CONFIG.povertyPerCapita - perCapitaIncome) / 40);

    if (!eligible) {
      allocationsByHouseholdId.set(hh.id, {
        householdId: hh.id,
        foodAid: 0,
        cashTransfer: 0,
        emergencyAid: 0,
        housingSupport: 0,
        totalAid: 0,
        programs: [],
        eligible: false,
        waiting: false,
        priorityScore: 0,
      });
      continue;
    }

    candidates.push({
      hh,
      members,
      dependents,
      perCapitaIncome,
      vulnerability,
      foodSecurity,
      reserves,
      unemployedMonths,
      wantsFoodAid,
      wantsCashTransfer,
      wantsEmergencyAid,
      wantsHousingSupport,
      priorityScore,
    });
  }

  // Transparent priority ordering: highest vulnerability & unmet basic needs first
  candidates.sort((a, b) => b.priorityScore - a.priorityScore);

  let remainingSampleBudget = Math.min(
    Math.round(effectiveSampleCap * crasEfficiencyBoost),
    effectiveSampleCap + crasSampleReachBonus,
  );
  let foodAidSampleSpend = 0;
  let cashTransferSampleSpend = 0;
  let emergencySampleSpend = 0;
  let housingSampleSpend = 0;

  let foodAidHouseholds = 0;
  let cashTransferHouseholds = 0;
  let emergencyHouseholds = 0;
  let housingSupportHouseholds = 0;
  let beneficiaryHouseholds = 0;
  let beneficiarySamplePeople = 0;
  let waitingHouseholds = 0;
  let waitingSamplePeople = 0;

  for (const cand of candidates) {
    const memberCount = Math.max(1, cand.members.length);
    let desiredFood = 0;
    let desiredCash = 0;
    let desiredEmergency = 0;
    let desiredHousing = 0;

    if (cand.wantsFoodAid) {
      desiredFood = Math.min(
        SOCIAL_CONFIG.foodAidMaxPerHousehold,
        memberCount * SOCIAL_CONFIG.foodAidBasePerMember,
      );
    }
    if (cand.wantsCashTransfer) {
      desiredCash = Math.min(
        SOCIAL_CONFIG.cashTransferMaxPerHousehold,
        SOCIAL_CONFIG.cashTransferBase + cand.dependents * SOCIAL_CONFIG.cashTransferPerDependent,
      );
    }
    if (cand.wantsEmergencyAid) {
      desiredEmergency = SOCIAL_CONFIG.emergencyAidAmount;
    }
    if (cand.wantsHousingSupport) {
      desiredHousing = SOCIAL_CONFIG.housingSupportMaxSubsidy;
    }

    const policyIntensity = Math.max(0.65, Math.min(1.25, economy.budgetSocial));
    desiredFood = Math.round(desiredFood * policyIntensity);
    desiredCash = Math.round(desiredCash * policyIntensity);
    desiredEmergency = Math.round(desiredEmergency * policyIntensity);
    desiredHousing = Math.round(desiredHousing * policyIntensity);

    if (remainingSampleBudget < 120) {
      waitingHouseholds++;
      waitingSamplePeople += memberCount;
      allocationsByHouseholdId.set(cand.hh.id, {
        householdId: cand.hh.id,
        foodAid: 0,
        cashTransfer: 0,
        emergencyAid: 0,
        housingSupport: 0,
        totalAid: 0,
        programs: [],
        eligible: true,
        waiting: true,
        priorityScore: cand.priorityScore,
      });
      continue;
    }

    const grantedPrograms: SocialProgramId[] = [];
    let foodAid = 0;
    let cashTransfer = 0;
    let emergencyAid = 0;
    let housingSupport = 0;

    if (desiredFood > 0 && remainingSampleBudget >= 80) {
      foodAid = Math.min(desiredFood, remainingSampleBudget);
      remainingSampleBudget -= foodAid;
      foodAidSampleSpend += foodAid;
      foodAidHouseholds++;
      grantedPrograms.push('auxilio_alimentar');
    }

    if (desiredCash > 0 && remainingSampleBudget >= 100) {
      cashTransfer = Math.min(desiredCash, remainingSampleBudget);
      remainingSampleBudget -= cashTransfer;
      cashTransferSampleSpend += cashTransfer;
      cashTransferHouseholds++;
      grantedPrograms.push('transferencia_renda');
    }

    if (desiredEmergency > 0 && remainingSampleBudget >= 120) {
      emergencyAid = Math.min(desiredEmergency, remainingSampleBudget);
      remainingSampleBudget -= emergencyAid;
      emergencySampleSpend += emergencyAid;
      emergencyHouseholds++;
      grantedPrograms.push('auxilio_emergencial');
    }

    if (desiredHousing > 0 && remainingSampleBudget >= 100) {
      housingSupport = Math.min(desiredHousing, remainingSampleBudget);
      remainingSampleBudget -= housingSupport;
      housingSampleSpend += housingSupport;
      housingSupportHouseholds++;
      grantedPrograms.push('apoio_habitacional');
    }

    const totalAid = foodAid + cashTransfer + emergencyAid + housingSupport;
    if (totalAid > 0) {
      beneficiaryHouseholds++;
      beneficiarySamplePeople += memberCount;
    } else {
      waitingHouseholds++;
      waitingSamplePeople += memberCount;
    }

    allocationsByHouseholdId.set(cand.hh.id, {
      householdId: cand.hh.id,
      foodAid,
      cashTransfer,
      emergencyAid,
      housingSupport,
      totalAid,
      programs: grantedPrograms,
      eligible: true,
      waiting: totalAid === 0,
      priorityScore: cand.priorityScore,
    });
  }

  const totalSampleSpent =
    foodAidSampleSpend + cashTransferSampleSpend + emergencySampleSpend + housingSampleSpend;
  const scaledTotalSpent = Math.min(assistanceCap, Math.round(totalSampleSpent * popScale));
  const eligibleCount = candidates.length;
  const coverageRate =
    eligibleCount === 0 ? 100 : Math.round((beneficiaryHouseholds / eligibleCount) * 100);
  const averageBenefitPerHousehold =
    beneficiaryHouseholds > 0 ? Math.round(totalSampleSpent / beneficiaryHouseholds) : 0;

  const enrolledQualificationCount = Array.from(citizensById.values()).filter(
    (c) => Boolean(c.enrolledQualificationId) || (c.qualificationTier ?? 0) > 0,
  ).length;

  const programs: SocialProgramStatus[] = [
    {
      id: 'auxilio_alimentar',
      name: 'Auxílio Alimentar Municipal',
      active: economy.budgetSocial >= 0.4,
      operational: true,
      beneficiaries: Math.round(foodAidHouseholds * popScale),
      spent: Math.round(foodAidSampleSpend * popScale),
      description: 'Complemento nutricional para famílias em insegurança alimentar.',
    },
    {
      id: 'transferencia_renda',
      name: 'Transferência de Renda Básica',
      active: economy.budgetSocial >= 0.4,
      operational: true,
      beneficiaries: Math.round(cashTransferHouseholds * popScale),
      spent: Math.round(cashTransferSampleSpend * popScale),
      description: 'Benefício mensal condicionado à vulnerabilidade e dependentes.',
    },
    {
      id: 'auxilio_emergencial',
      name: 'Auxílio Emergencial Transitório',
      active: economy.budgetSocial >= 0.6,
      operational: true,
      beneficiaries: Math.round(emergencyHouseholds * popScale),
      spent: Math.round(emergencySampleSpend * popScale),
      description: 'Proteção temporária para desemprego prolongado sem reservas.',
    },
    {
      id: 'apoio_habitacional',
      name: 'Apoio Habitacional',
      active: hasHousingPolicy,
      operational: hasHousingPolicy,
      beneficiaries: Math.round(housingSupportHouseholds * popScale),
      spent: Math.round(housingSampleSpend * popScale),
      description: hasHousingPolicy
        ? 'Subsídio de aluguel e proteção habitacional para famílias vulneráveis.'
        : 'Requer aprovação do Projeto de Subsídio Habitacional na Câmara.',
    },
    {
      id: 'qualificacao_profissional',
      name: 'Qualificação Profissional',
      active: hasVocationalCenter,
      operational: vocationalCenters.length > 0,
      beneficiaries: Math.round(enrolledQualificationCount * popScale),
      spent: 0,
      description:
        vocationalCenters.length > 0
          ? 'Cursos técnicos ativos ampliando escolaridade, empregabilidade e salários.'
          : hasVocationalCenter
            ? 'Estrutura escolar em tempo integral; construa Centro de Qualificação para cursos técnicos.'
            : 'Construa Centro de Qualificação Profissional para capacitar trabalhadores.',
    },
  ];

  return {
    allocationsByHouseholdId,
    summary: {
      allocatedBudget,
      assistanceCap,
      assistanceSpent: scaledTotalSpent,
      remainingAssistanceBudget: Math.max(0, assistanceCap - scaledTotalSpent),
      foodAidSpend: Math.round(foodAidSampleSpend * popScale),
      cashTransferSpend: Math.round(cashTransferSampleSpend * popScale),
      beneficiaryHouseholds,
      beneficiaryPopulationEstimate: Math.round(beneficiarySamplePeople * popScale),
      waitingHouseholds,
      waitingPopulationEstimate: Math.round(waitingSamplePeople * popScale),
      eligibleHouseholds: eligibleCount,
      coverageRate,
      averageBenefitPerHousehold,
      programs,
    },
  };
}
