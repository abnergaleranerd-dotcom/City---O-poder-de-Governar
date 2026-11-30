import {
  CitizenAgent,
  FoodSecurityState,
  Household,
  HousingStatus,
  PovertyLevel,
} from '../../types/game';
import { SOCIAL_CONFIG } from './socialConfig';

export interface PovertyEvaluationResult {
  povertyLevel: PovertyLevel;
  isPoor: boolean;
  isExtremePoor: boolean;
  isVulnerable: boolean;
  perCapitaResources: number;
}

/**
 * Classifies a household's multidimensional poverty level without ever equating
 * poverty, homelessness, or vulnerability with criminality.
 */
export function evaluateHouseholdPoverty(params: {
  household: Household;
  members: CitizenAgent[];
  perCapitaTotalResources: number;
  foodSecurityState: FoodSecurityState;
  housingStatus: HousingStatus;
  vulnerabilityScore: number;
  unmetExpenses: number;
}): PovertyEvaluationResult {
  const {
    household,
    perCapitaTotalResources,
    foodSecurityState,
    housingStatus,
    vulnerabilityScore,
    unmetExpenses,
  } = params;

  const reserves = Math.max(0, household.reserves ?? 0);
  const arrears = Math.max(0, household.arrears ?? 0);

  let povertyLevel: PovertyLevel = 'nao_pobre';

  if (
    perCapitaTotalResources < SOCIAL_CONFIG.extremePovertyPerCapita ||
    (perCapitaTotalResources < SOCIAL_CONFIG.povertyPerCapita &&
      (foodSecurityState === 'inseguranca_grave' ||
        housingStatus === 'sem_moradia' ||
        housingStatus === 'abrigada'))
  ) {
    povertyLevel = 'pobreza_extrema';
  } else if (
    perCapitaTotalResources < SOCIAL_CONFIG.povertyPerCapita ||
    (perCapitaTotalResources < SOCIAL_CONFIG.vulnerablePerCapita &&
      (foodSecurityState === 'inseguranca_moderada' ||
        arrears >= 800 ||
        (reserves < 100 && unmetExpenses > 200)))
  ) {
    povertyLevel = 'pobre';
  } else if (
    perCapitaTotalResources < SOCIAL_CONFIG.vulnerablePerCapita ||
    vulnerabilityScore >= 46 ||
    foodSecurityState === 'inseguranca_leve' ||
    housingStatus === 'pressionada' ||
    housingStatus === 'risco_despejo'
  ) {
    povertyLevel = 'vulneravel';
  }

  return {
    povertyLevel,
    isPoor: povertyLevel === 'pobre' || povertyLevel === 'pobreza_extrema',
    isExtremePoor: povertyLevel === 'pobreza_extrema',
    isVulnerable: povertyLevel !== 'nao_pobre',
    perCapitaResources: perCapitaTotalResources,
  };
}
