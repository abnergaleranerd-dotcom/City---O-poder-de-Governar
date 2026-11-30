import {
  CitizenAgent,
  CityIndicators,
  EconomyState,
  GameTimeConfig,
  Household,
  SocialInteraction,
  SocialInteractionKind,
  TileData,
  Workplace,
} from '../../types/game';
import { getBatchSlice } from '../core/simulationScheduler';
import { tileAt } from '../navigation/obstacleSystem';
import { UrbanNavigationCache } from '../navigation/routeCache';
import { buildCitizenAppearance, recordCitizenLifeEvent } from './citizenHistory';
import { normalizeCitizenNeeds, stepCitizenNeeds } from './citizenNeeds';
import { assignPersonality, assignScheduleProfile } from './citizenSchedule';
import { stepCitizenBehaviorAndMotion } from './citizenStateMachine';
import { reconcileWorkplaces } from './employmentEngine';
import { reconcileHouseholds } from './householdEngine';

/**
 * Ensures any legacy-loaded or freshly generated CitizenAgent has all Living World fields populated.
 */
export function normalizeCitizensForLivingWorld(
  citizens: CitizenAgent[],
  currentYear: number,
  currentDay: number,
): void {
  for (let i = 0; i < citizens.length; i++) {
    const c = citizens[i];
    normalizeCitizenNeeds(c);
    if (!c.personality) c.personality = assignPersonality(i);
    if (!c.scheduleProfile) c.scheduleProfile = assignScheduleProfile(c, i);
    if (c.staggerMinutes === undefined) c.staggerMinutes = ((i * 13) % 50) - 25;
    if (c.birthYear === undefined) c.birthYear = Math.max(1, currentYear - c.age);
    if (c.birthDay === undefined) c.birthDay = ((i * 7 + currentDay) % 30) + 1;
    if (c.yaw === undefined) c.yaw = 0;
    if (c.currentSpeed === undefined) c.currentSpeed = 0;
    if (!c.behaviorState) c.behaviorState = c.insideBuildingId ? 'AtHome' : 'WalkingToDestination';
    if (!c.movementState) c.movementState = 'stopped';
    if (!c.animState) c.animState = 'Idle';
    if (!c.transportMode) c.transportMode = 'walk';
    if (!c.history) c.history = ['Cidadão(ã) registrado(a) no município.'];
    if (c.blockedTicks === undefined) c.blockedTicks = 0;
    if (c.unreachableCount === undefined) c.unreachableCount = 0;
    if (c.decisionCooldown === undefined) c.decisionCooldown = (i % 6) * 0.08;
    if (c.appearanceSeed === undefined) c.appearanceSeed = i * 97 + c.age * 13;
    if (!c.appearance) c.appearance = buildCitizenAppearance(c, i);
    if (!c.lifeEvents) {
      c.lifeEvents = [
        {
          day: c.birthDay ?? Math.max(1, currentDay),
          year: currentYear,
          category: 'cidade',
          text: c.residenceBuildingId
            ? 'Estabeleceu moradia no bairro.'
            : 'Cidadão(ã) registrado(a) no município.',
        },
      ];
    }
    if (c.lastValidX === undefined) c.lastValidX = c.x;
    if (c.lastValidZ === undefined) c.lastValidZ = c.z;
    if (c.prevX === undefined) c.prevX = c.x;
    if (c.prevZ === undefined) c.prevZ = c.z;
    if (c.prevYaw === undefined) c.prevYaw = c.yaw;
    if (c.benchPhase === undefined) c.benchPhase = null;
    if (c.salary === undefined) c.salary = c.employedAtId ? c.income : 0;
    if (c.pensionIncome === undefined) c.pensionIncome = c.age >= 64 ? 1900 : 0;
    if (c.benefitsReceived === undefined) c.benefitsReceived = 0;
    if (!c.employmentStatus) {
      c.employmentStatus = c.employedAtId
        ? 'empregado'
        : c.age >= 64
          ? 'aposentado'
          : c.age < 18
            ? 'estudante'
            : 'desempregado';
    }
    if (c.unemploymentMonths === undefined) c.unemploymentMonths = 0;
    if (c.debt === undefined) c.debt = 0;
    if (c.arrears === undefined) c.arrears = 0;
    if (c.patrimony === undefined) c.patrimony = c.balance ?? 0;
    if (!c.financialHistory) c.financialHistory = [];
  }
}

function syncBuildingOccupants(tiles: TileData[], citizens: CitizenAgent[]): void {
  const byBuilding = new Map<string, string[]>();
  for (const c of citizens) {
    if (!c.insideBuildingId) continue;
    const list = byBuilding.get(c.insideBuildingId) ?? [];
    list.push(c.id);
    byBuilding.set(c.insideBuildingId, list);
  }
  for (const tile of tiles) {
    if (!tile.building) continue;
    tile.building.occupantIds = byBuilding.get(tile.building.id) ?? [];
  }
}

let socialSeq = 1;

function findNearbyVenueTile(tiles: TileData[], x: number, z: number): TileData | null {
  let best: TileData | null = null;
  let bestDist = 1.45;
  for (const t of tiles) {
    if (!t.building) continue;
    const tp = t.building.type;
    if (tp !== 'padaria' && tp !== 'restaurante' && tp !== 'praca' && tp !== 'parque') continue;
    const d = Math.hypot(t.x - x, t.z - z);
    if (d < bestDist) {
      bestDist = d;
      best = t;
    }
  }
  return best;
}

export function stepSocialInteractions(
  citizens: CitizenAgent[],
  tiles: TileData[],
  existing: SocialInteraction[],
  calendarHoursDelta: number,
  day: number,
  year: number,
  month = 1,
): SocialInteraction[] {
  const byId = new Map<string, CitizenAgent>();
  for (const c of citizens) byId.set(c.id, c);

  const active: SocialInteraction[] = [];
  const activeIds = new Set<string>();

  // 1. Update & prune existing structured social interactions
  for (const inter of existing) {
    const participants = inter.participantIds
      .map((id) => byId.get(id))
      .filter((c): c is CitizenAgent => Boolean(c && !c.insideBuildingId));

    const validCount = participants.length === 2;
    const distBetween = validCount
      ? Math.hypot(participants[0].x - participants[1].x, participants[0].z - participants[1].z)
      : 999;
    const maxSpan = inter.kind === 'group_walk' ? 1.45 : 1.75;
    const nextRemaining = inter.remainingHours - Math.max(0, calendarHoursDelta);

    if (!validCount || distBetween > maxSpan || nextRemaining <= 0.01) {
      const completedNaturally = validCount && nextRemaining <= 0.01 && inter.targetDurationHours >= 0.4;
      for (let k = 0; k < inter.participantIds.length; k++) {
        const member = byId.get(inter.participantIds[k]);
        if (!member) continue;
        const other = byId.get(inter.participantIds[1 - k]);
        activeIds.add(member.id);
        if (member.socialInteractionId === inter.id) {
          member.socialInteractionId = null;
          member.socialRole = null;
        }
        if (member.talkingWithId && inter.participantIds.includes(member.talkingWithId)) {
          member.talkingWithId = null;
        }
        if (completedNaturally && other) {
          recordCitizenLifeEvent(member, {
            day: ((Math.max(1, day) - 1) % 30) + 1,
            month,
            year,
            category: 'social',
            text:
              inter.kind === 'cafe_hangout'
                ? `Encontrou ${other.name.split(' ')[0]} na padaria.`
                : inter.kind === 'group_walk'
                  ? `Caminhou pelo bairro com ${other.name.split(' ')[0]}.`
                  : `Conversou com ${other.name.split(' ')[0]} na praça.`,
          });
        }
      }
      continue;
    }

    const [a, b] = participants;
    const midX = (a.x + b.x) * 0.5;
    const midZ = (a.z + b.z) * 0.5;
    inter.x = midX;
    inter.z = midZ;
    inter.remainingHours = nextRemaining;

    if (inter.kind === 'greeting' || inter.kind === 'conversation' || inter.kind === 'cafe_hangout') {
      if (!a.benchPhase && !b.benchPhase && a.movementState === 'stopped' && b.movementState === 'stopped') {
        a.yaw = Math.atan2(b.x - a.x, b.z - a.z);
        b.yaw = Math.atan2(a.x - b.x, a.z - b.z);
        a.animState = 'Talk';
        b.animState = 'Talk';
      }
    } else if (inter.kind === 'group_walk') {
      const syncSpeed = Math.min(a.currentSpeed ?? 0.2, b.currentSpeed ?? 0.2);
      if (syncSpeed > 0.02) {
        a.currentSpeed = syncSpeed;
        b.currentSpeed = syncSpeed;
      }
    }

    active.push(inter);
    activeIds.add(a.id);
    activeIds.add(b.id);
  }

  // 2. Pair nearby eligible neighbors cleanly (cap at 6 concurrent groups so neighborhood feels lively not noisy)
  if (active.length < 6) {
    const freeOutdoor = citizens.filter(
      (c) =>
        !c.insideBuildingId &&
        !c.socialInteractionId &&
        !activeIds.has(c.id) &&
        !c.talkingWithId &&
        c.behaviorState !== 'Protesting',
    );

    for (let i = 0; i < freeOutdoor.length && active.length < 6; i++) {
      const a = freeOutdoor[i];
      if (activeIds.has(a.id)) continue;

      for (let j = i + 1; j < freeOutdoor.length; j++) {
        const b = freeOutdoor[j];
        if (activeIds.has(b.id)) continue;

        const dist = Math.hypot(a.x - b.x, a.z - b.z);
        if (dist > 1.25) continue;

        const bothStopped = a.movementState === 'stopped' && b.movementState === 'stopped';
        const bothWalking =
          (a.movementState === 'walking' || a.movementState === 'jogging') &&
          (b.movementState === 'walking' || b.movementState === 'jogging');

        let kind: SocialInteractionKind | null = null;
        let duration = 0.55;
        let animState: SocialInteraction['animState'] = 'Talk';
        let purpose = 'Conversando na vizinhança';
        const venue = findNearbyVenueTile(tiles, (a.x + b.x) * 0.5, (a.z + b.z) * 0.5);

        if (a.benchPhase === 'sitting' && b.benchPhase === 'sitting') {
          kind = 'plaza_rest';
          duration = 0.65;
          animState = 'Sit';
          purpose = 'Descansando juntos na praça';
        } else if (bothStopped && venue && (venue.building?.type === 'padaria' || venue.building?.type === 'restaurante')) {
          kind = 'cafe_hangout';
          duration = 0.55;
          animState = 'Talk';
          purpose = `Bate-papo na ${venue.building.type === 'padaria' ? 'padaria' : 'lanchonete'}`;
        } else if (bothStopped && dist < 1.15 && (a.behaviorState === 'Socializing' || b.behaviorState === 'Socializing')) {
          kind = dist < 0.75 ? 'conversation' : 'greeting';
          duration = kind === 'conversation' ? 0.65 : 0.35;
          animState = 'Talk';
          purpose = kind === 'conversation' ? 'Conversando na praça' : 'Cumprimentando vizinho';
        } else if (bothStopped && a.behaviorState === 'WaitingForPath' && dist < 1.0) {
          kind = 'waiting_friend';
          duration = 0.35;
          animState = 'Wait';
          purpose = 'Aguardando companhia';
        } else if (
          bothWalking &&
          dist < 0.7 &&
          Math.cos((a.yaw ?? 0) - (b.yaw ?? 0)) > 0.78 &&
          a.targetBuildingId &&
          a.targetBuildingId === b.targetBuildingId
        ) {
          kind = 'group_walk';
          duration = 0.45;
          animState = 'Walk';
          purpose = 'Caminhando em companhia';
        }

        if (!kind) continue;

        const interId = `soc_${day}_${socialSeq++}`;
        const inter: SocialInteraction = {
          id: interId,
          kind,
          participantIds: [a.id, b.id],
          x: (a.x + b.x) * 0.5,
          z: (a.z + b.z) * 0.5,
          remainingHours: duration,
          targetDurationHours: duration,
          animState,
          purpose,
          venueBuildingId: venue?.building?.id ?? null,
        };

        a.socialInteractionId = interId;
        b.socialInteractionId = interId;
        a.socialRole = 'initiator';
        b.socialRole = 'partner';

        if (kind !== 'group_walk' && kind !== 'plaza_rest') {
          a.talkingWithId = b.id;
          b.talkingWithId = a.id;
          a.animState = animState;
          b.animState = animState;
          a.yaw = Math.atan2(b.x - a.x, b.z - a.z);
          b.yaw = Math.atan2(a.x - b.x, a.z - b.z);
          a.activityUntilHour = Math.max(a.activityUntilHour ?? duration, duration);
          b.activityUntilHour = Math.max(b.activityUntilHour ?? duration, duration);
        }
        a.thought = `${purpose} com ${b.name.split(' ')[0]}.`;
        b.thought = `${purpose} com ${a.name.split(' ')[0]}.`;

        active.push(inter);
        activeIds.add(a.id);
        activeIds.add(b.id);
        break;
      }
    }
  }

  return active;
}

export interface CitizenStepContext {
  tiles: TileData[];
  citizens: CitizenAgent[];
  households: Household[];
  workplaces: Workplace[];
  navCache: UrbanNavigationCache;
  hourOfDay: number;
  day: number;
  month?: number;
  year: number;
  physicalDt: number;
  calendarHoursDelta: number;
  needsCalendarHoursDelta?: number;
  timeConfig: GameTimeConfig;
  indicators: CityIndicators;
  economy: EconomyState;
  batchCursor: number;
  runNeedsAndStructure: boolean;
  vehicles?: import('../../types/game').RoadVehicleSim[];
  socialInteractions?: SocialInteraction[];
}

export function stepCitizenEcosystem(ctx: CitizenStepContext): {
  households: Household[];
  workplaces: Workplace[];
  nextBatchCursor: number;
  socialInteractions: SocialInteraction[];
} {
  const currentMonth = ctx.month ?? 1;
  normalizeCitizensForLivingWorld(ctx.citizens, ctx.year, ctx.day);

  let households = ctx.households;
  let workplaces = ctx.workplaces;
  if (ctx.runNeedsAndStructure || households.length === 0 || workplaces.length === 0) {
    households = reconcileHouseholds(
      ctx.tiles,
      ctx.citizens,
      households,
      ctx.day,
      ctx.year,
      { includeUnhoused: true },
      currentMonth,
    );
    workplaces = reconcileWorkplaces(ctx.tiles, ctx.citizens, ctx.day, ctx.year, currentMonth);
  }

  const hasActiveConflict = ctx.tiles.some((t) => Boolean(t.conflict));
  const { slice: decisionBatch, nextCursor } = getBatchSlice(
    ctx.citizens,
    ctx.batchCursor,
    Math.max(8, Math.ceil(ctx.citizens.length / 4)),
  );
  const batchIds = new Set(decisionBatch.map((c) => c.id));

  for (const c of ctx.citizens) {
    const tileUnder = tileAt(ctx.tiles, Math.round(c.x), Math.round(c.z));
    if (ctx.runNeedsAndStructure) {
      stepCitizenNeeds(
        c,
        ctx.needsCalendarHoursDelta ?? ctx.calendarHoursDelta,
        tileUnder,
        ctx.indicators,
      );
    }
    stepCitizenBehaviorAndMotion(
      c,
      ctx.citizens,
      ctx.tiles,
      ctx.navCache,
      ctx.hourOfDay,
      ctx.day,
      ctx.physicalDt,
      ctx.calendarHoursDelta,
      ctx.timeConfig,
      ctx.indicators,
      ctx.economy,
      hasActiveConflict,
      batchIds.has(c.id),
      ctx.vehicles ?? [],
      currentMonth,
      ctx.year,
    );
  }

  const socialInteractions = ctx.runNeedsAndStructure
    ? stepSocialInteractions(
        ctx.citizens,
        ctx.tiles,
        ctx.socialInteractions ?? [],
        ctx.needsCalendarHoursDelta ?? ctx.calendarHoursDelta,
        ctx.day,
        ctx.year,
        currentMonth,
      )
    : ctx.socialInteractions ?? [];

  syncBuildingOccupants(ctx.tiles, ctx.citizens);

  return {
    households,
    workplaces,
    nextBatchCursor: nextCursor,
    socialInteractions,
  };
}

