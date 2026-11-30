import {
  CitizenAgent,
  CityIndicators,
  GameEvent,
  Household,
  PoliticsState,
  TileData,
} from '../../types/game';
import { recordCitizenLifeEvent } from '../agents/citizenHistory';
import { createEmptyDebtBreakdown, SOCIAL_CONFIG, sumDebtBreakdown } from './socialConfig';

export interface HousingCrisisResult {
  evictedHouseholdIds: string[];
  riskHouseholds: number;
  inadimplentHouseholds: number;
}

/**
 * Steps progressive arrears escalation (1 -> 2 -> 3 -> 4+ months) and eviction protection.
 * - Month 1-2: pressure only (NEVER auto-evicts on month 1!)
 * - Month 3: high eviction risk unless renegotiated or protected
 * - Month 4+: market tenants without renegotiation or housing subsidy lose residence -> sem_moradia
 * - Proprietors ('propria'), 'cedida', and 'habitacao_social' are protected from landlord eviction
 */
export function stepHouseholdArrearsAndHousingCrisis(params: {
  households: Household[];
  citizensById: Map<string, CitizenAgent>;
  politics: PoliticsState;
  day: number;
  month: number;
  year: number;
  syncOnly?: boolean;
}): HousingCrisisResult {
  const { households, citizensById, politics, day, month, year, syncOnly = false } = params;
  const hasHousingSubsidyPolicy = politics.activePolicies.includes('bill_housing_sub');

  const evictedHouseholdIds: string[] = [];
  let riskHouseholds = 0;
  let inadimplentHouseholds = 0;

  for (const hh of households) {
    const arrears = Math.max(0, Math.round(hh.arrears ?? 0));
    const breakdown = hh.arrearsBreakdown ?? createEmptyDebtBreakdown();
    const housingArrears = (breakdown.rent ?? 0) + (breakdown.mortgage ?? 0);
    const isHoused = Boolean(hh.residenceBuildingId);

    if (arrears <= 0) {
      if (!syncOnly) {
        hh.arrearsMonths = 0;
        hh.evictionRisk = Math.max(0, (hh.evictionRisk ?? 0) - 25);
      }
      if (!isHoused) {
        hh.housingStatus = hh.shelterBuildingId ? 'abrigada' : 'sem_moradia';
      } else if (hh.renegotiationPlan?.active) {
        hh.housingStatus = 'pressionada';
      } else {
        hh.housingStatus = 'estavel';
      }
      continue;
    }

    inadimplentHouseholds++;

    if (syncOnly) {
      if (!isHoused) {
        hh.housingStatus = hh.shelterBuildingId ? 'abrigada' : 'sem_moradia';
      } else if ((hh.arrearsMonths ?? 0) >= SOCIAL_CONFIG.arrearsEvictionRiskMonths) {
        riskHouseholds++;
        hh.housingStatus = 'risco_despejo';
      } else {
        hh.housingStatus = hh.housingStatus ?? 'pressionada';
      }
      continue;
    }

    const prevMonths = hh.arrearsMonths ?? 0;
    const nextMonths = housingArrears > 0 || arrears > 150 ? prevMonths + 1 : prevMonths;
    hh.arrearsMonths = nextMonths;

    if (!isHoused) {
      hh.housingStatus = hh.shelterBuildingId ? 'abrigada' : 'sem_moradia';
      hh.evictionRisk = 0;
      continue;
    }

    const isRenegotiating = Boolean(hh.renegotiationPlan?.active);
    const isProtectedTenure =
      hh.occupancyMode === 'propria' ||
      hh.occupancyMode === 'cedida' ||
      hh.occupancyMode === 'habitacao_social';
    const hasSubsidyShield =
      hasHousingSubsidyPolicy && (hh.socialBenefits ?? 0) > 0 && nextMonths < 6;

    if (nextMonths <= SOCIAL_CONFIG.arrearsGraceMonths) {
      // Month 1-2: pressure only, never auto-evict
      hh.housingStatus = 'pressionada';
      hh.evictionRisk = nextMonths === 1 ? 18 : 42;
    } else if (nextMonths === SOCIAL_CONFIG.arrearsEvictionRiskMonths) {
      // Month 3: explicit eviction risk warning
      if (isRenegotiating || isProtectedTenure) {
        hh.housingStatus = 'pressionada';
        hh.evictionRisk = 25;
      } else {
        hh.housingStatus = 'risco_despejo';
        hh.evictionRisk = hasSubsidyShield ? 48 : 74;
        riskHouseholds++;
      }
    } else {
      // Month 4+: eviction on unprotected private market rentals/mortgages
      if (isRenegotiating || isProtectedTenure || hasSubsidyShield) {
        hh.housingStatus = isProtectedTenure || isRenegotiating ? 'pressionada' : 'risco_despejo';
        hh.evictionRisk = isRenegotiating ? 20 : isProtectedTenure ? 15 : 58;
        if (hh.housingStatus === 'risco_despejo') riskHouseholds++;
      } else {
        // Eviction happens -> intact family becomes unhoused together
        hh.residenceBuildingId = null;
        hh.homeTileKey = null;
        hh.occupancyMode = 'sem_moradia';
        hh.housingStatus = 'sem_moradia';
        hh.housingCost = 0;
        hh.monthlyRent = 0;
        hh.evictionRisk = 0;
        evictedHouseholdIds.push(hh.id);

        for (const mId of hh.memberIds) {
          const m = citizensById.get(mId);
          if (m) {
            m.residenceBuildingId = null;
            m.homeTileKey = null;
            m.needs.housing = Math.min(m.needs.housing, 18);
            recordCitizenLifeEvent(m, {
              day,
              month,
              year,
              category: 'moradia',
              text: 'Família perdeu a moradia por inadimplência habitacional prolongada.',
            });
          }
        }
      }
    }
  }

  return {
    evictedHouseholdIds,
    riskHouseholds,
    inadimplentHouseholds,
  };
}

/**
 * Renegotiates household arrears + formal debt into an affordable installment plan
 * capped at <=18% of household income, lifting immediate eviction risk.
 */
export function renegotiateHouseholdDebt(
  hh: Household,
  month: number,
  year: number,
): Household {
  const arrearsAmt = Math.max(0, Math.round(hh.arrears ?? 0));
  const debtAmt = Math.max(0, Math.round(hh.debt ?? 0));
  const combined = arrearsAmt + debtAmt;
  if (combined <= 0) return hh;

  // 25% penalty/interest relief on consolidated overdue arrears
  const discountedArrears = Math.round(arrearsAmt * 0.75);
  const consolidated = discountedArrears + debtAmt;
  const months = SOCIAL_CONFIG.renegotiationMonths;
  const monthlyCap = Math.max(
    90,
    Math.round(Math.max(500, hh.totalIncome ?? 1200) * SOCIAL_CONFIG.renegotiationMaxIncomeShare),
  );
  const installment = Math.min(monthlyCap, Math.max(60, Math.ceil(consolidated / months)));
  const effectiveMonths = Math.max(months, Math.ceil(consolidated / Math.max(1, installment)));

  const updatedBreakdown = { ...(hh.debtBreakdown ?? createEmptyDebtBreakdown()) };
  if (hh.arrearsBreakdown) {
    updatedBreakdown.rent += Math.round(hh.arrearsBreakdown.rent * 0.75);
    updatedBreakdown.mortgage += Math.round(hh.arrearsBreakdown.mortgage * 0.75);
    updatedBreakdown.energy += Math.round(hh.arrearsBreakdown.energy * 0.75);
    updatedBreakdown.water += Math.round(hh.arrearsBreakdown.water * 0.75);
    updatedBreakdown.credit += Math.round(hh.arrearsBreakdown.credit * 0.75);
    updatedBreakdown.other += Math.round(hh.arrearsBreakdown.other * 0.75);
  } else {
    updatedBreakdown.other += discountedArrears;
  }

  return {
    ...hh,
    arrears: 0,
    arrearsBreakdown: createEmptyDebtBreakdown(),
    arrearsMonths: 0,
    debt: Math.max(consolidated, sumDebtBreakdown(updatedBreakdown)),
    debtBreakdown: updatedBreakdown,
    evictionRisk: hh.residenceBuildingId ? 12 : 0,
    housingStatus: hh.residenceBuildingId ? 'pressionada' : hh.shelterBuildingId ? 'abrigada' : 'sem_moradia',
    renegotiationPlan: {
      active: true,
      originalAmount: consolidated,
      remainingAmount: consolidated,
      monthlyInstallment: installment,
      monthsLeft: effectiveMonths,
      startedMonth: month,
      startedYear: year,
    },
  };
}

/**
 * Evaluates whether current housing crisis pressure triggers an urban land occupation
 * on an empty non-waterfront lot, returning a 6-option civic resolution event.
 * Never treats poverty or occupations as automatic criminality.
 */
export function maybeTriggerHousingOccupationEvent(params: {
  tiles: TileData[];
  indicators: CityIndicators;
  homelessHouseholds: number;
  housingStressRate: number;
  roll?: number;
}): GameEvent | null {
  const { tiles, indicators, homelessHouseholds, housingStressRate, roll = Math.random() } = params;
  const availableLots = tiles.filter(
    (t) => !t.building && t.road === 'none' && t.terrain !== 'waterfront' && !t.conflict,
  );
  if (availableLots.length === 0) return null;

  const pressureScore =
    homelessHouseholds * 0.12 +
    Math.max(0, indicators.housingDeficit) * 0.008 +
    Math.max(0, housingStressRate - 25) * 0.008;

  if (pressureScore <= 0.12 || roll > Math.min(0.65, pressureScore)) {
    return null;
  }

  const target = availableLots[Math.floor((roll * 997) % availableLots.length)];
  target.conflict = {
    id: `conf_${Date.now().toString(36)}_${target.x}_${target.z}`,
    title: 'Ocupação por Moradia Digna',
    groupName: 'Movimento Horizonte Livre',
    severity: homelessHouseholds >= 3 ? 3 : 2,
    daysActive: 0,
    type: 'occupation',
  };

  return {
    id: `evt_land_${Date.now().toString(36)}`,
    title: 'Crise Habitacional: Ocupação Pacífica de Lote Urbano',
    description: `Famílias sem moradia ligadas ao grupo "Movimento Horizonte Livre" ocuparam o terreno (${target.x}, ${target.z}) buscando abrigo e regularização fundiária.`,
    type: 'land_conflict',
    tileX: target.x,
    tileZ: target.z,
    choices: [
      {
        id: 'mediate',
        label: 'Mediação Social e Cadastro Habitacional',
        cost: 35000,
        description: 'Abre diálogo institucional e encaminha famílias ao CRAS sem conflito.',
        effects: { popularity: 4, treasury: -35000, councilSupport: 2, resolveConflictTile: true },
      },
      {
        id: 'regularize',
        label: 'Regularização Fundiária do Lote',
        cost: 85000,
        description: 'Converte a área ocupada em loteamento regularizado com infraestrutura básica.',
        effects: { popularity: 7, treasury: -85000, safety: 4, resolveConflictTile: true },
      },
      {
        id: 'resettlement',
        label: 'Reassentamento Assistido em Abrigo/Moradia',
        cost: 60000,
        description: 'Oferece acolhimento organizado às famílias e libera o lote municipal.',
        effects: { popularity: 5, treasury: -60000, health: 3, resolveConflictTile: true },
      },
      {
        id: 'housing_program',
        label: 'Construção de Conjunto Habitacional no Setor',
        cost: 155000,
        description: 'Investe em habitação de interesse social definitiva para reduzir o déficit.',
        effects: { popularity: 9, treasury: -155000, councilSupport: 5, resolveConflictTile: true },
      },
      {
        id: 'emergency_aid',
        label: 'Aluguel Social Temporário',
        cost: 48000,
        description: 'Concede benefício transitório de aluguel enquanto novas unidades são construídas.',
        effects: { popularity: 5, treasury: -48000, resolveConflictTile: true },
      },
      {
        id: 'judicial',
        label: 'Reintegração Jurídica',
        cost: 15000,
        description: 'Aciona via judicial; baixo custo imediato, mas agrava desgaste social e impopularidade.',
        effects: { popularity: -7, treasury: -15000, councilSupport: 2 },
      },
    ],
  };
}
