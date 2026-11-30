import { isBuildingUsable } from '../civic/civicEngine';
import { BUILDING_CATALOG, CitizenAgent, TileData, Workplace } from '../../types/game';
import { tileKey } from '../navigation/obstacleSystem';
import { recordCitizenLifeEvent } from './citizenHistory';
import { inferCitizenEmploymentStatus } from '../society/socialConfig';

function getRequiredEducation(type: string): 'Básico' | 'Médio' | 'Superior' {
  if (
    type === 'hospital' ||
    type === 'prefeitura' ||
    type === 'centro_profissionalizante' ||
    type === 'centro_qualificacao' ||
    type === 'escola'
  ) {
    return 'Superior';
  }
  if (
    type === 'shopping' ||
    type === 'centro_logistico' ||
    type === 'delegacia' ||
    type === 'bombeiros' ||
    type === 'centro_assistencia' ||
    type === 'abrigo_municipal'
  ) {
    return 'Médio';
  }
  return 'Básico';
}

function educationRank(ed: 'Básico' | 'Médio' | 'Superior'): number {
  if (ed === 'Superior') return 3;
  if (ed === 'Médio') return 2;
  return 1;
}

export function getWorkplaceSlotCapacity(tile: TileData): number {
  const b = tile.building;
  if (!b || !isBuildingUsable(tile)) return 0;
  if (b.constructionStage && b.constructionStage !== 'operational') return 0;
  if ((b.condition ?? 100) < 15 || b.conservationState === 'abandonado') return 0;
  const def = BUILDING_CATALOG[b.type];
  if (!def || def.jobsProvided <= 0) return 0;
  const levelMult = b.level === 1 ? 1 : b.level === 2 ? 1.25 : 1.55;
  return Math.max(1, Math.round((def.jobsProvided * levelMult) / 6));
}

/**
 * Reconciles Workplaces with active buildings and strictly bounds assigned workers
 * to available slots. Automatically lays off workers when a building closes or is demolished.
 */
export function reconcileWorkplaces(
  tiles: TileData[],
  citizens: CitizenAgent[],
  day = 1,
  year = 1,
  month = 1,
): Workplace[] {
  const workplaces = new Map<string, Workplace>();

  for (const tile of tiles) {
    const b = tile.building;
    if (!b) continue;
    const cap = getWorkplaceSlotCapacity(tile);
    if (cap <= 0) continue;
    const def = BUILDING_CATALOG[b.type];
    const operational =
      (!b.constructionStage || b.constructionStage === 'operational') &&
      (b.condition ?? 100) >= 15 &&
      b.conservationState !== 'abandonado' &&
      b.connectedRoad &&
      (def.powerDemand === 0 || b.powered) &&
      (def.waterDemand === 0 || b.watered);

    workplaces.set(b.id, {
      buildingId: b.id,
      tileKey: tileKey(tile.x, tile.z),
      type: b.type,
      name: def.name,
      capacity: cap,
      workerIds: [],
      requiredEducation: getRequiredEducation(b.type),
      averageWage: Math.round(1600 + def.unlockLevel * 650 + b.level * 400),
      operational,
    });
  }

  // First pass: keep valid existing employments within capacity
  for (const c of citizens) {
    if (!c.employedAtId) {
      c.employmentStatus = inferCitizenEmploymentStatus(c);
      if (c.age >= 64 && c.pensionIncome === undefined) {
        c.pensionIncome = 1900;
      }
      continue;
    }
    const wp = workplaces.get(c.employedAtId);
    const eligibleAge = c.age >= 18 && c.age < 64;
    if (!eligibleAge || !wp || !wp.operational || wp.workerIds.length >= wp.capacity) {
      c.employedAtId = null;
      c.employedAtName = null;
      c.income = 0;
      c.salary = 0;
      c.employmentStatus = inferCitizenEmploymentStatus(c);
      c.jobSatisfaction = 25;
      recordCitizenLifeEvent(c, {
        day,
        month,
        year,
        category: 'trabalho',
        text: 'Perdeu o vínculo de trabalho após fechamento do local.',
      });
      continue;
    }
    wp.workerIds.push(c.id);
    c.employedAtName = wp.name;
    const qualMult = (c.qualificationTier ?? 0) === 2 ? 1.32 : (c.qualificationTier ?? 0) === 1 ? 1.15 : 1.0;
    c.income = Math.max(c.income, Math.round(wp.averageWage * qualMult));
    c.salary = c.income;
    c.employmentStatus = 'empregado';
    c.unemploymentMonths = 0;
  }

  // Second pass: match unemployed adult citizens to open operational workplaces
  for (const c of citizens) {
    if (c.employedAtId) continue;
    if (c.age < 18 || c.age >= 64) {
      c.employmentStatus = inferCitizenEmploymentStatus(c);
      continue;
    }

    let bestWp: Workplace | null = null;
    let bestScore = -Infinity;
    const qualBonus = (c.qualificationTier ?? 0) * 14;

    for (const wp of workplaces.values()) {
      if (!wp.operational || wp.workerIds.length >= wp.capacity) continue;
      const [wx, wz] = wp.tileKey.split(',').map(Number);
      const dist = Math.hypot(wx - c.x, wz - c.z);
      const edDiff = educationRank(c.education) - educationRank(wp.requiredEducation);
      const edScore = edDiff >= 0 ? 20 : -18;
      const score = edScore + qualBonus + wp.averageWage * 0.004 - dist * 1.4;
      if (score > bestScore) {
        bestScore = score;
        bestWp = wp;
      }
    }

    if (bestWp && bestScore > -15) {
      const qualMult = (c.qualificationTier ?? 0) === 2 ? 1.32 : (c.qualificationTier ?? 0) === 1 ? 1.15 : 1.0;
      const hiredWage = Math.round(bestWp.averageWage * qualMult);
      bestWp.workerIds.push(c.id);
      c.employedAtId = bestWp.buildingId;
      c.employedAtName = bestWp.name;
      c.income = hiredWage;
      c.salary = hiredWage;
      c.employmentStatus = 'empregado';
      c.unemploymentMonths = 0;
      c.jobSatisfaction = 72;
      c.needs.job = 86;
      recordCitizenLifeEvent(c, {
        day,
        month,
        year,
        category: 'trabalho',
        text: `Contratado(a) em ${bestWp.name}.`,
      });
    } else {
      c.employmentStatus = 'desempregado';
    }
  }

  return Array.from(workplaces.values());
}
