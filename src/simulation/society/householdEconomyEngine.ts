import {
  CitizenAgent,
  DebtBreakdown,
  EconomyState,
  Household,
  HousingOccupancyMode,
  PoliticsState,
  SocialAssistanceSummary,
  TileData,
} from '../../types/game';
import { recordCitizenLifeEvent } from '../agents/citizenHistory';
import {
  applyFoodSecurityEffectsToMember,
  evaluateCityFoodSupply,
  evaluateHouseholdFoodSecurity,
} from './foodSecurityEngine';
import { stepHouseholdArrearsAndHousingCrisis } from './housingEngine';
import { evaluateHouseholdPoverty } from './povertyEngine';
import { allocateMonthlySocialAssistance } from './socialAssistanceEngine';
import {
  classifySocioeconomicTier,
  computeHouseholdHousingCost,
  createEmptyDebtBreakdown,
  getCitizenEffectivePersonalIncome,
  inferCitizenEmploymentStatus,
  SOCIAL_CONFIG,
  sumDebtBreakdown,
} from './socialConfig';
import { evaluateHouseholdVulnerability } from './socialVulnerabilityEngine';

function inferOccupancyMode(tile: TileData | null, index: number): HousingOccupancyMode {
  if (!tile || !tile.building) return 'sem_moradia';
  if (tile.building.type === 'conjunto_habitacional') return 'habitacao_social';
  if (tile.building.type === 'casa_popular') {
    return index % 3 === 0 ? 'propria' : index % 5 === 0 ? 'cedida' : 'alugada';
  }
  if (tile.building.type === 'casa_media') {
    return index % 3 === 0 ? 'propria' : index % 2 === 0 ? 'financiada' : 'alugada';
  }
  return index % 2 === 0 ? 'financiada' : 'alugada';
}

function reduceBreakdownProportionally(
  breakdown: DebtBreakdown,
  paymentAmount: number,
): DebtBreakdown {
  const total = sumDebtBreakdown(breakdown);
  if (total <= 0 || paymentAmount <= 0) return { ...breakdown };
  const payRatio = Math.min(1, paymentAmount / total);
  const next: DebtBreakdown = {
    rent: Math.max(0, Math.round(breakdown.rent * (1 - payRatio))),
    mortgage: Math.max(0, Math.round(breakdown.mortgage * (1 - payRatio))),
    energy: Math.max(0, Math.round(breakdown.energy * (1 - payRatio))),
    water: Math.max(0, Math.round(breakdown.water * (1 - payRatio))),
    credit: Math.max(0, Math.round(breakdown.credit * (1 - payRatio))),
    other: Math.max(0, Math.round(breakdown.other * (1 - payRatio))),
  };
  return next;
}

export interface HouseholdEconomyProcessResult {
  households: Household[];
  assistanceSummary: SocialAssistanceSummary;
  processedNewPeriod: boolean;
  evictedHouseholdIds: string[];
}

/**
 * Executes the deterministic 12-step monthly household financial closing strictly once per period.
 * Supports multi-month fast-forward cleanly via early idempotent periodKey guard.
 * When `syncOnly: true`, never mutates persisted reserves, debts, arrears, health, hunger,
 * unemploymentMonths, or histories — only backfills missing derived metadata.
 */
export function processHouseholdMonthlyEconomy(params: {
  households: Household[];
  citizens: CitizenAgent[];
  tiles: TileData[];
  economy: EconomyState;
  politics: PoliticsState;
  population: number;
  housingDeficit: number;
  day: number;
  month: number;
  year: number;
  syncOnly?: boolean;
}): HouseholdEconomyProcessResult {
  const {
    households,
    citizens,
    tiles,
    economy,
    politics,
    population,
    housingDeficit,
    day,
    month,
    year,
    syncOnly = false,
  } = params;

  const periodKey = `${year}-${month}`;
  const citizensById = new Map<string, CitizenAgent>();
  for (const c of citizens) {
    citizensById.set(c.id, c);
  }
  const tileByBuildingId = new Map<string, TileData>();
  for (const t of tiles) {
    if (t.building) {
      tileByBuildingId.set(t.building.id, t);
    }
  }

  // Ensure every citizen belongs to exactly 1 household record without artificial <3 member caps
  const workingHouseholds: Household[] = households.map((h) => ({
    ...h,
    memberIds: [...h.memberIds],
    assistanceProgramIds: h.assistanceProgramIds ? [...h.assistanceProgramIds] : [],
    financialHistory: h.financialHistory ? [...h.financialHistory] : [],
    debtBreakdown: h.debtBreakdown ? { ...h.debtBreakdown } : createEmptyDebtBreakdown(),
    arrearsBreakdown: h.arrearsBreakdown ? { ...h.arrearsBreakdown } : createEmptyDebtBreakdown(),
    renegotiationPlan: h.renegotiationPlan ? { ...h.renegotiationPlan } : null,
  }));

  const coveredCitizenIds = new Set<string>();
  for (const hh of workingHouseholds) {
    const uniqueValid: string[] = [];
    for (const id of hh.memberIds) {
      if (citizensById.has(id) && !coveredCitizenIds.has(id)) {
        uniqueValid.push(id);
        coveredCitizenIds.add(id);
        citizensById.get(id)!.householdId = hh.id;
      }
    }
    hh.memberIds = uniqueValid;
  }

  for (const c of citizens) {
    if (coveredCitizenIds.has(c.id)) continue;
    const surname = c.name.split(' ').slice(-1)[0] || 'Morador';
    const existingById = c.householdId
      ? workingHouseholds.find((h) => h.id === c.householdId)
      : undefined;
    if (existingById) {
      existingById.memberIds.push(c.id);
    } else {
      const hhId = c.householdId || `hh_fam_${c.id}`;
      c.householdId = hhId;
      workingHouseholds.push({
        id: hhId,
        surname,
        residenceBuildingId: c.residenceBuildingId ?? null,
        homeTileKey: c.homeTileKey ?? null,
        memberIds: [c.id],
        monthlyRent: 0,
        happiness: c.happiness,
        occupancyMode: c.residenceBuildingId ? 'alugada' : 'sem_moradia',
        housingStatus: c.residenceBuildingId ? 'estavel' : 'sem_moradia',
        debtBreakdown: createEmptyDebtBreakdown(),
        arrearsBreakdown: createEmptyDebtBreakdown(),
      });
    }
    coveredCitizenIds.add(c.id);
  }

  const nonEmptyHouseholds = workingHouseholds.filter((h) => h.memberIds.length > 0);

  // EARLY IDEMPOTENCY GUARD: If not syncOnly and all households already processed this periodKey,
  // return immediately BEFORE mutating unemploymentMonths, benefits, reserves, or histories.
  if (!syncOnly && nonEmptyHouseholds.length > 0) {
    const hasPendingHousehold = nonEmptyHouseholds.some(
      (hh) => hh.lastProcessedPeriodKey !== periodKey,
    );
    if (!hasPendingHousehold) {
      const readOnlyAssistance = allocateMonthlySocialAssistance({
        households: nonEmptyHouseholds,
        citizensById,
        economy,
        politics,
        tiles,
        totalPopulation: population,
      });
      return {
        households: nonEmptyHouseholds,
        assistanceSummary: readOnlyAssistance.summary,
        processedNewPeriod: false,
        evictedHouseholdIds: [],
      };
    }
  }

  // Step 1: Identify members, employment status & track unemployment duration ONLY for pending period
  const pendingCitizenIds = new Set<string>();
  for (const hh of nonEmptyHouseholds) {
    if (!syncOnly && hh.lastProcessedPeriodKey !== periodKey) {
      for (const id of hh.memberIds) pendingCitizenIds.add(id);
    }
  }

  for (const c of citizens) {
    const status = inferCitizenEmploymentStatus(c);
    c.employmentStatus = status;
    if (syncOnly) {
      if (c.employmentStatus === 'empregado') {
        c.salary = Math.max(0, c.salary ?? c.income);
        c.unemploymentMonths = c.unemploymentMonths ?? 0;
      } else if (c.employmentStatus === 'aposentado') {
        c.salary = 0;
        c.income = 0;
        c.pensionIncome = c.pensionIncome ?? 1900;
        c.unemploymentMonths = c.unemploymentMonths ?? 0;
      } else {
        c.salary = 0;
        c.income = 0;
        c.unemploymentMonths = c.unemploymentMonths ?? 0;
      }
      continue;
    }

    if (!pendingCitizenIds.has(c.id) || c.lastEconomyPeriodKey === periodKey) {
      continue;
    }

    c.lastEconomyPeriodKey = periodKey;
    if (status === 'empregado') {
      c.unemploymentMonths = 0;
      c.salary = Math.max(0, c.salary ?? c.income);
      c.income = c.salary;
    } else if (status === 'desempregado') {
      c.salary = 0;
      c.income = 0;
      c.unemploymentMonths = (c.unemploymentMonths ?? 0) + 1;
    } else if (status === 'aposentado') {
      c.salary = 0;
      c.income = 0;
      c.pensionIncome = c.pensionIncome ?? 1900;
      c.unemploymentMonths = 0;
    } else {
      c.salary = 0;
      c.income = 0;
      c.unemploymentMonths = 0;
    }
  }

  // Step 3 (City-wide priority pass): Allocate eligible social benefits inside <=35% cap
  const assistanceBatch = allocateMonthlySocialAssistance({
    households: nonEmptyHouseholds,
    citizensById,
    economy,
    politics,
    tiles,
    totalPopulation: population,
  });

  const foodSupply = evaluateCityFoodSupply(tiles, population);
  const hasHousingSubsidyPolicy = politics.activePolicies.includes('bill_housing_sub');
  const hasFullTimeSchoolBill = politics.activePolicies.includes('bill_school_full');

  let anyProcessed = false;

  for (let hIdx = 0; hIdx < nonEmptyHouseholds.length; hIdx++) {
    const hh = nonEmptyHouseholds[hIdx];
    const members = hh.memberIds
      .map((id) => citizensById.get(id))
      .filter((c): c is CitizenAgent => Boolean(c));
    if (members.length === 0) continue;

    const alreadyProcessedThisPeriod = !syncOnly && hh.lastProcessedPeriodKey === periodKey;
    if (alreadyProcessedThisPeriod) {
      continue;
    }

    const homeTile = hh.residenceBuildingId
      ? tileByBuildingId.get(hh.residenceBuildingId) ?? null
      : null;

    if (!hh.occupancyMode) {
      hh.occupancyMode = homeTile
        ? inferOccupancyMode(homeTile, hIdx)
        : hh.shelterBuildingId
          ? 'abrigo'
          : 'sem_moradia';
    } else if (!homeTile && hh.occupancyMode !== 'sem_moradia' && hh.occupancyMode !== 'abrigo') {
      hh.occupancyMode = hh.shelterBuildingId ? 'abrigo' : 'sem_moradia';
    } else if (homeTile && (hh.occupancyMode === 'sem_moradia' || hh.occupancyMode === 'abrigo')) {
      hh.occupancyMode = inferOccupancyMode(homeTile, hIdx);
    }

    // Step 2: Salaries & personal incomes
    const totalIncome = members.reduce(
      (sum, m) => sum + getCitizenEffectivePersonalIncome(m),
      0,
    );

    const allocation = assistanceBatch.allocationsByHouseholdId.get(hh.id);
    const foodAid = allocation?.foodAid ?? 0;
    const cashBenefits =
      (allocation?.cashTransfer ?? 0) +
      (allocation?.emergencyAid ?? 0) +
      (allocation?.housingSupport ?? 0);
    const totalBenefits = foodAid + cashBenefits;

    // Step 4: Existing reserves
    const initialMemberSum = members.reduce((s, m) => s + Math.max(0, m.balance ?? 0), 0);
    const startingReserves = Math.max(0, Math.round(hh.reserves ?? initialMemberSum));

    // Step 5: Compute essential expenses
    const adultCount = members.filter((m) => m.age >= 18).length;
    const childCount = members.length - adultCount;
    const workerCount = members.filter((m) => m.employedAtId).length;
    const studentCount = members.filter((m) => m.age <= 17).length;

    const requiredFoodCost = Math.round(
      (adultCount * SOCIAL_CONFIG.foodCostAdult + childCount * SOCIAL_CONFIG.foodCostChild) *
        foodSupply.localPriceMultiplier,
    );
    const otherEssentialsCost = members.length * SOCIAL_CONFIG.otherEssentialsPerMember;

    const housingCost = computeHouseholdHousingCost({
      tile: homeTile,
      occupancyMode: hh.occupancyMode,
      housingDeficit,
      memberCount: members.length,
      hasHousingSubsidyPolicy,
      householdIncome: totalIncome,
    });
    hh.monthlyRent = housingCost;
    hh.housingCost = housingCost;

    const utilityFactor = homeTile
      ? (homeTile.hasPower ? 0.55 : 0.15) + (homeTile.hasWater ? 0.45 : 0.15)
      : 0.25;
    const energyAndWaterExpense = Math.round(
      members.length * SOCIAL_CONFIG.energyWaterPerMember * utilityFactor,
    );

    const transitRelief = Math.max(0.68, Math.min(1.15, 1.18 - economy.budgetTransit * 0.22));
    const transportExpense = Math.round(
      workerCount * SOCIAL_CONFIG.transportBasePerWorker * transitRelief,
    );

    const healthCov = homeTile ? homeTile.healthCoverage : 40;
    const eduCov = homeTile ? homeTile.educationCoverage : 40;
    const healthExpense = Math.round(
      members.length *
        SOCIAL_CONFIG.healthBasePerMember *
        Math.max(0.35, 1.15 - (healthCov / 100) * 0.65 - (economy.budgetHealth - 1) * 0.2),
    );
    const educationExpense = Math.round(
      studentCount *
        SOCIAL_CONFIG.educationBasePerStudent *
        Math.max(0.25, 1.05 - (eduCov / 100) * 0.7 - (hasFullTimeSchoolBill ? 0.25 : 0)),
    );

    const essentialExpenses =
      requiredFoodCost +
      otherEssentialsCost +
      housingCost +
      energyAndWaterExpense +
      transportExpense +
      healthExpense +
      educationExpense;

    const hasCommunityMealAccess = members.some((m) => Boolean(m.hasCommunityMealAccess));

    if (syncOnly) {
      // Read-only metadata & missing-field backfill ONLY (zero mutation to persisted balances/scores/months/history)
      const backfilledReserves = startingReserves;
      const foodEvalSync = evaluateHouseholdFoodSecurity({
        household: hh,
        members,
        requiredFoodCost,
        ownFoodSpend: Math.min(requiredFoodCost, Math.max(0, totalIncome + cashBenefits)),
        foodAidUsed: Math.min(requiredFoodCost, foodAid),
        foodSupply,
        hasFullTimeSchoolBill,
        hasCommunityMealAccess,
        syncOnly: true,
      });
      if (hh.totalIncome === undefined) hh.totalIncome = totalIncome;
      if (hh.socialBenefits === undefined) hh.socialBenefits = totalBenefits;
      if (hh.reserves === undefined) hh.reserves = backfilledReserves;
      if (hh.foodExpense === undefined) hh.foodExpense = requiredFoodCost;
      if (hh.foodRequiredCost === undefined) hh.foodRequiredCost = foodEvalSync.requiredCost;
      if (hh.foodOwnSpend === undefined) hh.foodOwnSpend = foodEvalSync.ownSpend;
      if (hh.foodAidUsed === undefined) hh.foodAidUsed = foodEvalSync.aidUsed;
      if (hh.foodAcquired === undefined) hh.foodAcquired = foodEvalSync.foodAcquired;
      if (hh.foodUnmetNeed === undefined) hh.foodUnmetNeed = foodEvalSync.unmetNeed;
      if (hh.foodStockMeals === undefined) hh.foodStockMeals = foodEvalSync.stockMeals;
      if (hh.foodProvisionRatio === undefined) hh.foodProvisionRatio = foodEvalSync.provisionRatio;
      if (hh.energyAndWaterExpense === undefined) hh.energyAndWaterExpense = energyAndWaterExpense;
      if (hh.transportExpense === undefined) hh.transportExpense = transportExpense;
      if (hh.healthExpense === undefined) hh.healthExpense = healthExpense;
      if (hh.educationExpense === undefined) hh.educationExpense = educationExpense;
      if (hh.essentialExpenses === undefined) hh.essentialExpenses = essentialExpenses;
      if (hh.nonEssentialExpenses === undefined) hh.nonEssentialExpenses = 0;
      if (hh.monthlyBalance === undefined) hh.monthlyBalance = totalIncome + totalBenefits - essentialExpenses;
      if (hh.unmetExpenses === undefined) hh.unmetExpenses = Math.max(0, essentialExpenses - (totalIncome + totalBenefits + backfilledReserves));
      if (hh.arrears === undefined) hh.arrears = 0;
      if (hh.debt === undefined) hh.debt = 0;
      if (hh.arrearsMonths === undefined) hh.arrearsMonths = 0;
      if (hh.evictionRisk === undefined) hh.evictionRisk = 0;
      if (hh.foodSecurityScore === undefined) hh.foodSecurityScore = foodEvalSync.score;
      if (hh.foodSecurityState === undefined) hh.foodSecurityState = foodEvalSync.state;
      if (hh.foodInsecurityMonths === undefined) hh.foodInsecurityMonths = foodEvalSync.insecurityMonths;

      const perCapitaSync = ((hh.totalIncome ?? totalIncome) + (hh.socialBenefits ?? totalBenefits)) / members.length;
      if (hh.vulnerabilityScore === undefined || hh.vulnerabilityLevel === undefined) {
        const vulnSync = evaluateHouseholdVulnerability({
          household: hh,
          members,
          perCapitaTotalResources: perCapitaSync,
          essentialExpenses: hh.essentialExpenses ?? essentialExpenses,
          housingCost,
          unmetExpenses: hh.unmetExpenses ?? 0,
          foodSecurityScore: hh.foodSecurityScore ?? foodEvalSync.score,
          homeTile,
          politics,
        });
        if (hh.vulnerabilityScore === undefined) hh.vulnerabilityScore = vulnSync.score;
        if (hh.vulnerabilityLevel === undefined) hh.vulnerabilityLevel = vulnSync.level;
      }
      if (hh.socioeconomicClass === undefined) {
        hh.socioeconomicClass = classifySocioeconomicTier(perCapitaSync, hh.vulnerabilityScore ?? 30);
      }
      if (hh.housingStatus === undefined) {
        hh.housingStatus = hh.residenceBuildingId ? 'estavel' : hh.shelterBuildingId ? 'abrigada' : 'sem_moradia';
      }
      if (hh.povertyLevel === undefined) {
        hh.povertyLevel = evaluateHouseholdPoverty({
          household: hh,
          members,
          perCapitaTotalResources: perCapitaSync,
          foodSecurityState: hh.foodSecurityState ?? 'segura',
          housingStatus: hh.housingStatus,
          vulnerabilityScore: hh.vulnerabilityScore ?? 30,
          unmetExpenses: hh.unmetExpenses ?? 0,
        }).povertyLevel;
      }
      hh.assistanceProgramIds = hh.assistanceProgramIds?.length
        ? hh.assistanceProgramIds
        : allocation?.programs ?? [];
      if (hh.waitingForAssistance === undefined) {
        hh.waitingForAssistance = allocation?.waiting ?? false;
      }

      for (const m of members) {
        if (m.foodProvisionRatio === undefined) m.foodProvisionRatio = hh.foodProvisionRatio ?? 1;
        if (m.foodSecurityScore === undefined) m.foodSecurityScore = hh.foodSecurityScore;
        if (m.foodSecurityState === undefined) m.foodSecurityState = hh.foodSecurityState;
        if (m.vulnerabilityScore === undefined) m.vulnerabilityScore = hh.vulnerabilityScore;
        if (m.vulnerabilityLevel === undefined) m.vulnerabilityLevel = hh.vulnerabilityLevel;
        if (m.povertyLevel === undefined) m.povertyLevel = hh.povertyLevel;
        if (m.chronicHealthPenalty === undefined) m.chronicHealthPenalty = 0;
      }
      continue;
    }

    // Active month closing
    anyProcessed = true;
    hh.lastProcessedPeriodKey = periodKey;

    // Step 6: Priority resource allocation (Income + Cash Benefits + Reserves)
    const cashAvailable = totalIncome + cashBenefits + startingReserves;
    let remainingCash = cashAvailable;

    // 6a. Food (Food Aid covers first, remainder from cash — NO double counting!)
    const foodAidUsed = Math.min(requiredFoodCost, foodAid);
    const foodNeedAfterAid = Math.max(0, requiredFoodCost - foodAidUsed);
    const paidFoodFromCash = Math.min(remainingCash, foodNeedAfterAid);
    remainingCash -= paidFoodFromCash;
    const totalFoodAcquired = Math.min(requiredFoodCost, foodAidUsed + paidFoodFromCash);
    const unmetFood = Math.max(0, requiredFoodCost - totalFoodAcquired);

    // 6b. Energy, water & basic essentials
    const basicUtilitiesNeed = energyAndWaterExpense + otherEssentialsCost;
    const paidUtilities = Math.min(remainingCash, basicUtilitiesNeed);
    remainingCash -= paidUtilities;
    const unmetUtilities = Math.max(0, basicUtilitiesNeed - paidUtilities);

    // 6c. Housing
    const paidHousing = Math.min(remainingCash, housingCost);
    remainingCash -= paidHousing;
    const unmetHousing = Math.max(0, housingCost - paidHousing);

    // 6d. Transport, health & education
    const supportServicesNeed = transportExpense + healthExpense + educationExpense;
    const paidSupport = Math.min(remainingCash, supportServicesNeed);
    remainingCash -= paidSupport;
    const unmetSupport = Math.max(0, supportServicesNeed - paidSupport);

    const unmetExpenses = unmetFood + unmetUtilities + unmetHousing + unmetSupport;

    // Step 9: Distinguish multi-category arrears vs formal debt + renegotiation installment
    let arrearsBreakdown: DebtBreakdown = hh.arrearsBreakdown
      ? { ...hh.arrearsBreakdown }
      : createEmptyDebtBreakdown();
    let debtBreakdown: DebtBreakdown = hh.debtBreakdown
      ? { ...hh.debtBreakdown }
      : createEmptyDebtBreakdown();

    let arrears = Math.max(0, Math.round(hh.arrears ?? sumDebtBreakdown(arrearsBreakdown)));
    let debt = Math.max(0, Math.round(hh.debt ?? sumDebtBreakdown(debtBreakdown)));

    // Keep breakdown aligned with legacy scalar fields if needed
    if (arrears > 0 && sumDebtBreakdown(arrearsBreakdown) === 0) {
      arrearsBreakdown.other = arrears;
    }
    if (debt > 0 && sumDebtBreakdown(debtBreakdown) === 0) {
      debtBreakdown.credit = debt;
    }

    // Interest on existing formal debt (frozen if active renegotiation plan is shielding the household)
    if (debt > 0 && !hh.renegotiationPlan?.active) {
      const interestFactor = 1 + SOCIAL_CONFIG.monthlyDebtInterestRate;
      debt = Math.round(debt * interestFactor);
      debtBreakdown = {
        rent: Math.round(debtBreakdown.rent * interestFactor),
        mortgage: Math.round(debtBreakdown.mortgage * interestFactor),
        energy: Math.round(debtBreakdown.energy * interestFactor),
        water: Math.round(debtBreakdown.water * interestFactor),
        credit: Math.round(debtBreakdown.credit * interestFactor),
        other: Math.round(debtBreakdown.other * interestFactor),
      };
    }

    // New unpaid housing/utility obligations create categorized arrears
    if (unmetHousing > 0) {
      if (hh.occupancyMode === 'financiada') {
        arrearsBreakdown.mortgage += unmetHousing;
      } else if (
        hh.occupancyMode === 'alugada' ||
        hh.occupancyMode === 'habitacao_social' ||
        hh.occupancyMode === 'moradia_temporaria'
      ) {
        arrearsBreakdown.rent += unmetHousing;
      } else {
        arrearsBreakdown.other += unmetHousing;
      }
      arrears += unmetHousing;
    }

    if (unmetUtilities > 0) {
      const unpaidEnergyWater = Math.min(unmetUtilities, energyAndWaterExpense);
      const energyShare = Math.round(unpaidEnergyWater * 0.55);
      const waterShare = Math.max(0, unpaidEnergyWater - energyShare);
      const otherShare = Math.max(0, unmetUtilities - unpaidEnergyWater);
      arrearsBreakdown.energy += energyShare;
      arrearsBreakdown.water += waterShare;
      arrearsBreakdown.other += otherShare;
      arrears += unmetUtilities;
    }

    // Prolonged high arrears roll partially into formal debt
    if (arrears > Math.max(1200, housingCost * 2)) {
      const rolled = Math.round(arrears * SOCIAL_CONFIG.arrearsToFormalDebtRatio);
      const beforeSum = Math.max(1, sumDebtBreakdown(arrearsBreakdown));
      const rollRatio = Math.min(1, rolled / beforeSum);
      debtBreakdown.rent += Math.round(arrearsBreakdown.rent * rollRatio);
      debtBreakdown.mortgage += Math.round(arrearsBreakdown.mortgage * rollRatio);
      debtBreakdown.energy += Math.round(arrearsBreakdown.energy * rollRatio);
      debtBreakdown.water += Math.round(arrearsBreakdown.water * rollRatio);
      debtBreakdown.credit += Math.round(arrearsBreakdown.credit * rollRatio);
      debtBreakdown.other += Math.round(arrearsBreakdown.other * rollRatio);
      arrearsBreakdown = reduceBreakdownProportionally(arrearsBreakdown, rolled);
      arrears = Math.max(0, arrears - rolled);
      debt += rolled;
    }

    // Pay active renegotiation installment if cash remains
    if (hh.renegotiationPlan?.active && remainingCash > 0) {
      const inst = Math.min(
        remainingCash,
        hh.renegotiationPlan.monthlyInstallment,
        hh.renegotiationPlan.remainingAmount,
        debt,
      );
      if (inst > 0) {
        remainingCash -= inst;
        debt = Math.max(0, debt - inst);
        debtBreakdown = reduceBreakdownProportionally(debtBreakdown, inst);
        hh.renegotiationPlan.remainingAmount = Math.max(
          0,
          hh.renegotiationPlan.remainingAmount - inst,
        );
        hh.renegotiationPlan.monthsLeft = Math.max(0, hh.renegotiationPlan.monthsLeft - 1);
        if (hh.renegotiationPlan.remainingAmount <= 0 || hh.renegotiationPlan.monthsLeft <= 0) {
          hh.renegotiationPlan.active = false;
        }
      }
    }

    // Service arrears and remaining formal debt if positive cash remains
    if (remainingCash > 0 && (arrears > 0 || debt > 0)) {
      const serviceBudget = Math.round(remainingCash * SOCIAL_CONFIG.debtServiceMaxShareOfSurplus);
      const payArrears = Math.min(arrears, serviceBudget);
      if (payArrears > 0) {
        arrears -= payArrears;
        arrearsBreakdown = reduceBreakdownProportionally(arrearsBreakdown, payArrears);
        remainingCash -= payArrears;
      }

      const leftService = Math.max(0, serviceBudget - payArrears);
      const payDebt = Math.min(debt, leftService);
      if (payDebt > 0) {
        debt -= payDebt;
        debtBreakdown = reduceBreakdownProportionally(debtBreakdown, payDebt);
        remainingCash -= payDebt;
      }
    }

    // Progressive non-essential spending ONLY out of remaining surplus after essentials & debt service
    const monthlySurplusAfterEssentials = Math.max(0, remainingCash - startingReserves);
    const provisionalClass = classifySocioeconomicTier(
      (totalIncome + totalBenefits) / members.length,
      hh.vulnerabilityScore ?? 35,
    );
    const discretionaryRate = SOCIAL_CONFIG.discretionarySpendRateByClass[provisionalClass];
    const nonEssentialExpenses =
      monthlySurplusAfterEssentials > 0
        ? Math.min(
            remainingCash,
            Math.round(monthlySurplusAfterEssentials * discretionaryRate),
          )
        : 0;
    remainingCash = Math.max(0, remainingCash - nonEssentialExpenses);

    // Step 7: Update reserves cleanly
    const endingReserves = Math.max(0, Math.round(remainingCash));
    const monthlyBalance = totalIncome + totalBenefits - (essentialExpenses + nonEssentialExpenses);

    hh.totalIncome = totalIncome;
    hh.socialBenefits = totalBenefits;
    hh.reserves = endingReserves;
    hh.foodExpense = requiredFoodCost;
    hh.foodRequiredCost = requiredFoodCost;
    hh.foodOwnSpend = paidFoodFromCash;
    hh.foodAidUsed = foodAidUsed;
    hh.foodAcquired = totalFoodAcquired;
    hh.foodUnmetNeed = unmetFood;
    hh.energyAndWaterExpense = energyAndWaterExpense;
    hh.transportExpense = transportExpense;
    hh.healthExpense = healthExpense;
    hh.educationExpense = educationExpense;
    hh.essentialExpenses = essentialExpenses;
    hh.nonEssentialExpenses = nonEssentialExpenses;
    hh.monthlyBalance = monthlyBalance;
    hh.unmetExpenses = unmetExpenses;
    hh.arrears = arrears;
    hh.debt = debt;
    hh.arrearsBreakdown = arrearsBreakdown;
    hh.debtBreakdown = debtBreakdown;
    hh.assistanceProgramIds = allocation?.programs ?? [];
    hh.waitingForAssistance = allocation?.waiting ?? false;
    hh.unmetDemandPriority = allocation?.priorityScore ?? 0;

    // Step 10: Food security evaluation (zero double counting!)
    const prevFoodState = hh.foodSecurityState ?? 'segura';
    const foodEval = evaluateHouseholdFoodSecurity({
      household: hh,
      members,
      requiredFoodCost,
      ownFoodSpend: paidFoodFromCash,
      foodAidUsed,
      foodSupply,
      hasFullTimeSchoolBill,
      hasCommunityMealAccess,
      syncOnly: false,
    });
    hh.foodSecurityScore = foodEval.score;
    hh.foodSecurityState = foodEval.state;
    hh.foodInsecurityMonths = foodEval.insecurityMonths;
    hh.foodStockMeals = foodEval.stockMeals;
    hh.foodProvisionRatio = foodEval.provisionRatio;

    // Step 11: Social vulnerability & multidimensional poverty evaluation
    const perCapitaResources = (totalIncome + totalBenefits) / members.length;
    const vulnEval = evaluateHouseholdVulnerability({
      household: hh,
      members,
      perCapitaTotalResources: perCapitaResources,
      essentialExpenses,
      housingCost,
      unmetExpenses,
      foodSecurityScore: foodEval.score,
      homeTile,
      politics,
    });
    hh.vulnerabilityScore = vulnEval.score;
    hh.vulnerabilityLevel = vulnEval.level;
    hh.socioeconomicClass = classifySocioeconomicTier(perCapitaResources, vulnEval.score);

    const provisionalStatus =
      hh.housingStatus ??
      (hh.residenceBuildingId ? 'estavel' : hh.shelterBuildingId ? 'abrigada' : 'sem_moradia');
    const povEval = evaluateHouseholdPoverty({
      household: hh,
      members,
      perCapitaTotalResources: perCapitaResources,
      foodSecurityState: foodEval.state,
      housingStatus: provisionalStatus,
      vulnerabilityScore: vulnEval.score,
      unmetExpenses,
    });
    hh.povertyLevel = povEval.povertyLevel;

    // Step 12: Sync member financials, purchasing power, patrimony & history
    const perMemberReserve = Math.round(endingReserves / members.length);
    const perMemberExpenses = Math.round((essentialExpenses + nonEssentialExpenses) / members.length);
    const perMemberBenefit = Math.round(totalBenefits / members.length);
    const perMemberDebt = Math.round((debt + arrears) / members.length);
    const purchasingPower = Math.max(
      5,
      Math.min(
        100,
        Math.round(
          ((totalIncome + totalBenefits) / Math.max(1, essentialExpenses)) * 52 +
            Math.min(25, endingReserves / 220) -
            Math.min(20, perMemberDebt / 300),
        ),
      ),
    );
    const consumptionCapacity = Math.max(
      4,
      Math.min(100, Math.round(purchasingPower * 0.75 + (nonEssentialExpenses / 400) * 15)),
    );
    const homeEquity =
      hh.occupancyMode === 'propria' && homeTile
        ? Math.round((homeTile.landValue * 1.4) / members.length)
        : hh.occupancyMode === 'financiada' && homeTile
          ? Math.round((homeTile.landValue * 0.45) / members.length)
          : 0;

    for (const m of members) {
      const mIncome = getCitizenEffectivePersonalIncome(m);
      m.balance = perMemberReserve;
      m.benefitsReceived = perMemberBenefit;
      m.monthlyExpenses = perMemberExpenses;
      m.debt = Math.round(debt / members.length);
      m.arrears = Math.round(arrears / members.length);
      m.purchasingPower = purchasingPower;
      m.consumptionCapacity = consumptionCapacity;
      m.patrimony = Math.max(0, perMemberReserve + homeEquity - perMemberDebt);
      m.vulnerabilityScore = vulnEval.score;
      m.vulnerabilityLevel = vulnEval.level;
      m.povertyLevel = povEval.povertyLevel;
      applyFoodSecurityEffectsToMember(
        m,
        foodEval.score,
        foodEval.state,
        foodEval.insecurityMonths,
        foodEval.provisionRatio,
      );

      if (!m.financialHistory) m.financialHistory = [];
      const eventSummary =
        totalBenefits > 0 && allocation?.programs.includes('auxilio_alimentar')
          ? 'Recebeu apoio de programa social municipal.'
          : unmetExpenses > 0
            ? 'Orçamento familiar não cobriu todos os essenciais.'
            : monthlyBalance >= 0
              ? 'Fechamento mensal com saldo positivo.'
              : 'Uso de reservas para fechar despesas do mês.';
      m.financialHistory.push({
        day,
        month,
        year,
        income: mIncome,
        benefits: perMemberBenefit,
        expenses: perMemberExpenses,
        balance: perMemberReserve,
        debt: m.debt + (m.arrears ?? 0),
        event: eventSummary,
      });
      if (m.financialHistory.length > 12) {
        m.financialHistory = m.financialHistory.slice(-12);
      }

      if (
        (foodEval.state === 'inseguranca_grave' || foodEval.state === 'inseguranca_moderada') &&
        prevFoodState === 'segura'
      ) {
        recordCitizenLifeEvent(m, {
          day,
          month,
          year,
          category: 'economia',
          text: 'Família entrou em situação de insegurança alimentar.',
        });
      } else if (foodEval.state === 'segura' && prevFoodState !== 'segura') {
        recordCitizenLifeEvent(m, {
          day,
          month,
          year,
          category: 'economia',
          text: 'Família recuperou segurança alimentar no mês.',
        });
      } else if ((m.unemploymentMonths ?? 0) === 3) {
        recordCitizenLifeEvent(m, {
          day,
          month,
          year,
          category: 'trabalho',
          text: 'Completou 3 meses em busca de recolocação profissional.',
        });
      }
    }

    hh.happiness = Math.round(members.reduce((acc, m) => acc + m.happiness, 0) / members.length);

    if (!hh.financialHistory) hh.financialHistory = [];
    hh.financialHistory.push({
      day,
      month,
      year,
      totalIncome,
      socialBenefits: totalBenefits,
      essentialExpenses,
      nonEssentialExpenses,
      housingCost,
      reserves: endingReserves,
      unmetExpenses,
      arrears,
      debt,
      foodSecurityScore: foodEval.score,
      vulnerabilityScore: vulnEval.score,
    });
    if (hh.financialHistory.length > 12) {
      hh.financialHistory = hh.financialHistory.slice(-12);
    }
  }

  // Step 13: Progressive arrears escalation & housing crisis transitions (strictly once per processed period)
  let evictedHouseholdIds: string[] = [];
  if (anyProcessed || syncOnly) {
    const crisis = stepHouseholdArrearsAndHousingCrisis({
      households: nonEmptyHouseholds,
      citizensById,
      politics,
      day,
      month,
      year,
      syncOnly,
    });
    evictedHouseholdIds = crisis.evictedHouseholdIds;

    // Re-evaluate poverty when eviction moved a family into sem_moradia
    if (evictedHouseholdIds.length > 0) {
      for (const hh of nonEmptyHouseholds) {
        if (!evictedHouseholdIds.includes(hh.id)) continue;
        const members = hh.memberIds
          .map((id) => citizensById.get(id))
          .filter((c): c is CitizenAgent => Boolean(c));
        if (members.length === 0) continue;
        const perCap = ((hh.totalIncome ?? 0) + (hh.socialBenefits ?? 0)) / members.length;
        const pov = evaluateHouseholdPoverty({
          household: hh,
          members,
          perCapitaTotalResources: perCap,
          foodSecurityState: hh.foodSecurityState ?? 'segura',
          housingStatus: hh.housingStatus ?? 'sem_moradia',
          vulnerabilityScore: hh.vulnerabilityScore ?? 60,
          unmetExpenses: hh.unmetExpenses ?? 0,
        });
        hh.povertyLevel = pov.povertyLevel;
        for (const m of members) m.povertyLevel = pov.povertyLevel;
      }
    }
  }

  return {
    households: nonEmptyHouseholds,
    assistanceSummary: assistanceBatch.summary,
    processedNewPeriod: anyProcessed,
    evictedHouseholdIds,
  };
}
