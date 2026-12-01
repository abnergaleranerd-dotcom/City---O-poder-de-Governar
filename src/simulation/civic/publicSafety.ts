import { GRID_SIZE, type CitizenAgent, type TileData } from '../../types/game';

export const DISTRICT_NAMES = ['Oeste', 'Centro', 'Leste'] as const;
export type District = 0 | 1 | 2;
export type PatrolShift = 'day' | 'night';
export const MAX_FOOT_TEAMS = 6;
export const MAX_PATROL_CARS = 4;

export interface PatrolAssignment {
  district: District;
  foot: number;
  cars: number;
}
export type PatrolPlan = Record<PatrolShift, PatrolAssignment>;
export type OccurrenceKind = 'furto' | 'violencia' | 'mercado_ilicito';

export interface SafetyOccurrence {
  id: string;
  x: number;
  z: number;
  day: number;
  kind: OccurrenceKind;
  armed: boolean;
  citizenId?: string;
  response: 'aguardando' | 'encaminhada' | 'atendida';
  stateSupport?: { dueDay: number; received: boolean };
  victimSupport?: { dueDay: number; received: boolean };
}

export const OCCURRENCE_LABELS: Record<OccurrenceKind, string> = {
  furto: 'Furto', violencia: 'Violência', mercado_ilicito: 'Comércio ilícito de drogas',
};

function normalizeReferral(raw: SafetyOccurrence['stateSupport']) {
  return raw && Number.isSafeInteger(raw.dueDay) && raw.dueDay > 0
    ? { dueDay: raw.dueDay, received: raw.received === true } : undefined;
}

export function districtAt(x: number): District {
  return Math.min(2, Math.max(0, Math.floor(x * 3 / GRID_SIZE))) as District;
}

export function normalizePatrol(raw: unknown, defaultDistrict: District = 1): PatrolAssignment {
  const r = raw as Partial<PatrolAssignment> | undefined;
  const limit = (n: number | undefined, max: number) => Number.isFinite(n) ? Math.max(0, Math.min(max, Math.round(n!))) : 0;
  return {
    district: Number.isInteger(r?.district) && r!.district! >= 0 && r!.district! <= 2 ? r!.district! : defaultDistrict,
    foot: limit(r?.foot, MAX_FOOT_TEAMS),
    cars: limit(r?.cars, MAX_PATROL_CARS),
  };
}

export function patrolMonthlyCost(plan: PatrolPlan): number {
  return (plan.day.foot + plan.night.foot) * 1800 + (plan.day.cars + plan.night.cars) * 3200;
}

export function patrolAtHour(plan: PatrolPlan, hour: number): PatrolAssignment {
  return hour >= 7 && hour < 19 ? plan.day : plan.night;
}

export function normalizeOccurrences(raw: unknown): SafetyOccurrence[] {
  if (!Array.isArray(raw)) return [];
  return raw.slice(0, 16).filter((r): r is SafetyOccurrence => r && typeof r.id === 'string' &&
    Number.isInteger(r.x) && Number.isInteger(r.z) && r.x >= 0 && r.x < GRID_SIZE && r.z >= 0 && r.z < GRID_SIZE &&
    Number.isInteger(r.day) && r.day >= 1 && Object.hasOwn(OCCURRENCE_LABELS, r.kind))
    .map(r => ({
      id: r.id.slice(0, 80), x: r.x, z: r.z, day: r.day, kind: r.kind,
      armed: r.armed === true, citizenId: typeof r.citizenId === 'string' ? r.citizenId.slice(0, 100) : undefined,
      response: r.response === 'atendida' || r.response === 'encaminhada' ? r.response : 'aguardando',
      ...(r.stateSupport && { stateSupport: normalizeReferral(r.stateSupport) }),
      ...(r.victimSupport && { victimSupport: normalizeReferral(r.victimSupport) }),
    }));
}

export function stepSafetyOccurrences(
  tiles: TileData[], citizens: CitizenAgent[], day: number, plan: PatrolPlan,
  previous: SafetyOccurrence[], random: () => number,
): SafetyOccurrence[] {
  const recent = previous
    .filter(event => day - event.day < (event.stateSupport || event.victimSupport ? 14 : 7))
    .map(event => {
      const stateSupport = event.stateSupport;
      const victimSupport = event.victimSupport;
      return {
        ...event,
        ...(stateSupport && { stateSupport: { ...stateSupport, received: stateSupport.received || day >= stateSupport.dueDay } }),
        ...(victimSupport && { victimSupport: { ...victimSupport, received: victimSupport.received || day >= victimSupport.dueDay } }),
      };
    });
  const kinds: OccurrenceKind[] = ['furto', 'violencia', 'mercado_ilicito'];
  for (let district = 0; district < 3; district++) {
    const local = tiles.filter(t => districtAt(t.x) === district && (t.road !== 'none' || t.building));
    if (local.length === 0) continue;
    const assignment = day % 2 === 0 ? plan.day : plan.night;
    const staffing = assignment.district === district ? assignment.foot + assignment.cars * 2 : 0;
    const roll = random();
    const tile = local[Math.min(local.length - 1, Math.floor(random() * local.length))];
    const influence = tile.civic?.influence ?? 5;
    const chance = Math.max(0.015, (tile.crimeRisk + influence * 0.7 - staffing * 5) / 350);
    if (roll >= chance) continue;
    const kind = kinds[Math.min(2, Math.floor(random() * kinds.length))];
    const armed = kind === 'violencia' && random() < 0.35;
    // A simulated suspect is chosen separately from socioeconomic indicators.
    const actors = citizens.filter(c => c.age >= 18 && !c.insideBuildingId &&
      districtAt(c.x) === district && Math.hypot(c.x - tile.x, c.z - tile.z) < 5);
    const citizenId = actors[Math.floor(random() * actors.length)]?.id;
    recent.unshift({ id: `occ_${district}_${day}`, x: tile.x, z: tile.z, day, kind, armed, citizenId, response: 'aguardando' });
  }
  return recent.sort((a, b) =>
    Number(Boolean(b.stateSupport && !b.stateSupport.received || b.victimSupport && !b.victimSupport.received)) -
    Number(Boolean(a.stateSupport && !a.stateSupport.received || a.victimSupport && !a.victimSupport.received))
  ).slice(0, 16);
}
