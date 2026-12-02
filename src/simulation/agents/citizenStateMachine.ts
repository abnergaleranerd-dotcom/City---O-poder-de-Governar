import {
  BUILDING_CATALOG,
  CitizenAgent,
  CitizenBehaviorState,
  CitizenState,
  CityIndicators,
  EconomyState,
  GameTimeConfig,
  GRID_SIZE,
  PathPoint,
  RoadVehicleSim,
  TileData,
} from '../../types/game';
import { computeBuildingAccess, tileKey } from '../navigation/obstacleSystem';
import {
  findNearestPedestrianNode,
  isCrosswalkPoint,
} from '../navigation/pedestrianGraph';
import { smoothPedestrianPath } from '../navigation/pathfinding';
import { getVehicleObb, getVehiclePedestrianProbe, testObbVsCircle } from '../navigation/spatialSafety';
import { UrbanNavigationCache } from '../navigation/routeCache';
import {
  findAvailableInteractionSpot,
  hasLineOfSight,
  isCircleBlocked,
  recordCollisionEvent,
  releaseCitizenSpots,
  reserveInteractionSpot,
  sweepSegmentCapsule,
} from '../navigation/worldRegistry';
import { getHumanSpeedTilesPerSec, metersToTile, WORLD_SCALE } from '../worldScale';
import { recordCitizenLifeEvent } from './citizenHistory';
import { evaluateCitizenIntent, findBuildingTileById, findNearestMatchingBuilding } from './citizenNeeds';
import { getScheduledSlot } from './citizenSchedule';

const PEDESTRIAN_RADIUS = WORLD_SCALE.pedestrianRadiusTile;

function mapBehaviorToLegacyState(b: CitizenBehaviorState): CitizenState {
  switch (b) {
    case 'Working':
      return 'working';
    case 'Studying':
      return 'studying';
    case 'Shopping':
    case 'Eating':
      return 'shopping';
    case 'SeekingJob':
      return 'seeking_job';
    case 'SeekingHome':
      return 'seeking_home';
    case 'Protesting':
      return 'protesting';
    case 'WalkingToDestination':
    case 'WaitingForTransport':
    case 'RidingTransport':
    case 'Driving':
    case 'CrossingStreet':
    case 'ReturningHome':
      return 'commuting';
    default:
      return 'idle';
  }
}

function getTargetBehaviorForGoal(
  goal: ReturnType<typeof evaluateCitizenIntent>['goalType'],
): CitizenBehaviorState {
  switch (goal) {
    case 'sleep':
      return 'Sleeping';
    case 'home':
      return 'AtHome';
    case 'work':
      return 'Working';
    case 'study':
      return 'Studying';
    case 'eat':
      return 'Eating';
    case 'shop':
      return 'Shopping';
    case 'exercise':
      return 'Exercising';
    case 'socialize':
      return 'Socializing';
    case 'health':
      return 'ReceivingMedicalCare';
    case 'seek_job':
      return 'SeekingJob';
    case 'seek_home':
      return 'SeekingHome';
    case 'protest':
      return 'Protesting';
    default:
      return 'AtHome';
  }
}

function mapGoalToUnmetDemand(
  goal: ReturnType<typeof evaluateCitizenIntent>['goalType'],
): NonNullable<CitizenAgent['unmetDemandCategory']> {
  switch (goal) {
    case 'health':
      return 'health';
    case 'study':
      return 'education';
    case 'eat':
    case 'shop':
      return 'food';
    case 'seek_job':
    case 'work':
      return 'work';
    case 'seek_home':
    case 'sleep':
    case 'home':
      return 'housing';
    default:
      return 'leisure';
  }
}

function getUnmetThought(cat: NonNullable<CitizenAgent['unmetDemandCategory']>): string {
  switch (cat) {
    case 'health':
      return 'Preciso de atendimento médico, falta posto de saúde ou hospital acessível!';
    case 'education':
      return 'Falta vaga ou acesso a escola na vizinhança.';
    case 'food':
      return 'Falta padaria, restaurante ou mercado acessível no bairro.';
    case 'work':
      return 'Procuro emprego, mas faltam estabelecimentos ou acesso.';
    case 'housing':
      return 'Falta moradia disponível ou acesso residencial.';
    case 'leisure':
      return 'Seria bom ter uma praça ou parque acessível por perto.';
  }
}

function lerpAngle(current: number, target: number, t: number): number {
  let diff = ((target - current + Math.PI) % (Math.PI * 2)) - Math.PI;
  if (diff < -Math.PI) diff += Math.PI * 2;
  return current + diff * Math.min(1, t);
}

function angleDiff(a: number, b: number): number {
  let diff = ((b - a + Math.PI) % (Math.PI * 2)) - Math.PI;
  if (diff < -Math.PI) diff += Math.PI * 2;
  return Math.abs(diff);
}

function shouldStayInsideBuilding(tile: TileData | null): boolean {
  if (!tile || !tile.building) return false;
  return tile.building.type !== 'praca' && tile.building.type !== 'parque';
}

function recordTrailPoint(c: CitizenAgent): void {
  if (!c.trailHistory) c.trailHistory = [];
  const last = c.trailHistory[c.trailHistory.length - 1];
  if (!last || Math.hypot(c.x - last.x, c.z - last.z) >= 0.18) {
    c.trailHistory.push({ x: c.x, z: c.z });
    if (c.trailHistory.length > 16) {
      c.trailHistory.shift();
    }
  }
}

function assignRouteToTile(
  c: CitizenAgent,
  destTile: TileData,
  tiles: TileData[],
  navCache: UrbanNavigationCache,
): boolean {
  const pedGraph = navCache.pedestrianGraph;
  const registry = navCache.worldRegistry;
  const startNode = findNearestPedestrianNode(
    pedGraph,
    c.x,
    c.z,
    4,
    tiles,
    registry,
    c.insideBuildingId,
  );
  if (!startNode) return false;

  let goalNodeId: string | undefined;
  if (destTile.building) {
    goalNodeId = pedGraph.buildingEntranceNode.get(destTile.building.id);
  }
  if (!goalNodeId) {
    const nearestDest = findNearestPedestrianNode(pedGraph, destTile.x, destTile.z, 3, tiles, registry);
    goalNodeId = nearestDest?.id;
  }
  if (!goalNodeId) return false;

  const res = navCache.getPedestrianPath(startNode.id, goalNodeId);
  if (!res.found || res.points.length === 0) {
    return false;
  }

  // Smooth intermediate waypoints ONLY when physically obstacle-free (no wall tunneling)
  const smoothed = smoothPedestrianPath(res.points, (ax, az, bx, bz) =>
    hasLineOfSight(registry, tiles, ax, az, bx, bz, PEDESTRIAN_RADIUS * 0.92, {
      allowedBuildingId: destTile.building?.id ?? null,
    }),
  );

  // If heading to a plaza/park, reserve an unoccupied reachable bench seat spot (never teleporting)
  const finalPoints = [...smoothed];
  if (
    destTile.building &&
    (destTile.building.type === 'praca' || destTile.building.type === 'parque')
  ) {
    const seat = findAvailableInteractionSpot(registry, destTile.building.id, 'seat', c.id);
    if (seat) {
      const last = finalPoints[finalPoints.length - 1];
      const approachNode = findNearestPedestrianNode(pedGraph, seat.approachX, seat.approachZ, 1, tiles, registry);
      let seatPathAdded = false;
      if (hasLineOfSight(registry, tiles, last.x, last.z, seat.approachX, seat.approachZ, PEDESTRIAN_RADIUS * 0.8)) {
        finalPoints.push({ x: seat.approachX, z: seat.approachZ });
        seatPathAdded = true;
      } else if (approachNode) {
        const sub = navCache.getPedestrianPath(goalNodeId, approachNode.id);
        if (sub.found && sub.points.length > 0) {
          for (let i = 1; i < sub.points.length; i++) {
            finalPoints.push(sub.points[i]);
          }
          const subLast = finalPoints[finalPoints.length - 1];
          if (hasLineOfSight(registry, tiles, subLast.x, subLast.z, seat.approachX, seat.approachZ, PEDESTRIAN_RADIUS * 0.78)) {
            finalPoints.push({ x: seat.approachX, z: seat.approachZ });
            seatPathAdded = true;
          }
        }
      }
      if (seatPathAdded && reserveInteractionSpot(registry, seat.id, c.id)) {
        c.occupiedSpotId = seat.id;
        c.sittingYaw = seat.yaw;
        c.benchPhase = null;
        c.benchTimer = 0;
      }
    }
  }

  c.path = finalPoints;
  c.pathIndex = 0;
  const finalPt = finalPoints[finalPoints.length - 1];
  c.targetX = finalPt.x;
  c.targetZ = finalPt.z;
  c.targetBuildingId = destTile.building?.id ?? null;
  return true;
}

function stepBenchSequence(
  c: CitizenAgent,
  registry: UrbanNavigationCache['worldRegistry'],
  tiles: TileData[],
  physicalDt: number,
  calendarHoursDelta: number,
): boolean {
  if (!c.benchPhase || !c.occupiedSpotId) return false;
  const seat = registry.spotById.get(c.occupiedSpotId);
  if (!seat) {
    // Bench or park was removed while interacting: cleanly exit bench state
    releaseCitizenSpots(registry, c.id);
    c.occupiedSpotId = null;
    c.sittingYaw = undefined;
    c.benchPhase = null;
    c.benchTimer = 0;
    c.animState = 'Idle';
    c.movementState = 'stopped';
    return false;
  }

  if (c.benchPhase === 'approaching') {
    const dx = seat.x - c.x;
    const dz = seat.z - c.z;
    const dist = Math.hypot(dx, dz);
    if (dist <= 0.04) {
      c.x = seat.x;
      c.z = seat.z;
      c.lastValidX = seat.x;
      c.lastValidZ = seat.z;
      c.currentSpeed = 0;
      c.benchPhase = 'turning';
      c.benchTimer = 0.28;
      c.animState = 'Idle';
      c.movementState = 'stopped';
    } else if (physicalDt > 0) {
      const spd = metersToTile(0.85);
      const step = Math.min(dist, spd * physicalDt);
      const dirX = dx / dist;
      const dirZ = dz / dist;
      const nx = c.x + dirX * step;
      const nz = c.z + dirZ * step;
      const swept = sweepSegmentCapsule(registry, tiles, c.x, c.z, nx, nz, PEDESTRIAN_RADIUS * 0.72, {
        allowedSpotId: seat.id,
      });
      if (!swept.hit) {
        c.x = nx;
        c.z = nz;
        c.lastValidX = nx;
        c.lastValidZ = nz;
        c.yaw = lerpAngle(c.yaw ?? seat.yaw, Math.atan2(dx, dz), physicalDt * 9);
        c.currentSpeed = spd;
        c.movementState = 'walking';
        c.animState = 'WalkSlow';
      } else {
        // Never snap to 'turning'/'sitting' after collision! Try lateral slide toward clear side first.
        const baseAngle = Math.atan2(dirZ, dirX);
        let slid = false;
        for (const aOff of [0.55, -0.55, 1.05, -1.05]) {
          const sx = Math.cos(baseAngle + aOff);
          const sz = Math.sin(baseAngle + aOff);
          const ax = c.x + sx * step * 0.75;
          const az = c.z + sz * step * 0.75;
          const altSwept = sweepSegmentCapsule(
            registry,
            tiles,
            c.x,
            c.z,
            ax,
            az,
            PEDESTRIAN_RADIUS * 0.72,
            { allowedSpotId: seat.id },
          );
          if (!altSwept.hit) {
            c.x = ax;
            c.z = az;
            c.lastValidX = ax;
            c.lastValidZ = az;
            c.yaw = lerpAngle(c.yaw ?? seat.yaw, Math.atan2(sx, sz), physicalDt * 8);
            c.currentSpeed = spd * 0.75;
            c.movementState = 'walking';
            c.animState = 'WalkSlow';
            slid = true;
            break;
          }
        }
        if (!slid) {
          c.x = swept.safeX;
          c.z = swept.safeZ;
          c.currentSpeed = 0;
          c.movementState = 'waiting';
          c.animState = 'Wait';
          c.benchTimer = Math.max(0, (c.benchTimer ?? 0.9) - physicalDt);
          if (c.benchTimer <= 0) {
            // Abort seat cleanly without premature sitting animation
            releaseCitizenSpots(registry, c.id);
            c.occupiedSpotId = null;
            c.sittingYaw = undefined;
            c.benchPhase = null;
            c.benchTimer = 0;
            c.animState = 'Idle';
            c.movementState = 'stopped';
            c.decisionCooldown = 0.25;
            return false;
          }
        }
      }
    }
    return true;
  }

  if (c.benchPhase === 'turning') {
    c.currentSpeed = 0;
    c.movementState = 'stopped';
    c.animState = 'Idle';
    c.yaw = lerpAngle(c.yaw ?? seat.yaw, seat.yaw, Math.max(0.15, physicalDt * 8));
    c.benchTimer = Math.max(0, (c.benchTimer ?? 0.25) - physicalDt);
    if (angleDiff(c.yaw ?? seat.yaw, seat.yaw) < 0.12 || c.benchTimer <= 0) {
      c.yaw = seat.yaw;
      c.benchPhase = 'sitting';
      c.animState = 'Sit';
    }
    return true;
  }

  if (c.benchPhase === 'sitting') {
    c.currentSpeed = 0;
    c.movementState = 'stopped';
    c.animState = 'Sit';
    c.yaw = lerpAngle(c.yaw ?? seat.yaw, seat.yaw, Math.max(0.1, physicalDt * 6));
    if ((c.activityUntilHour ?? 0) > 0) {
      c.activityUntilHour = Math.max(0, (c.activityUntilHour ?? 0) - calendarHoursDelta);
    }
    if ((c.activityUntilHour ?? 0) <= 0.02) {
      c.benchPhase = 'standing_up';
      c.benchTimer = 1.15;
      c.animState = 'StandUp';
    }
    return true;
  }

  if (c.benchPhase === 'standing_up') {
    c.animState = 'StandUp';
    c.benchTimer = Math.max(0, (c.benchTimer ?? 1.15) - physicalDt);
    // Physically step off bench planks along validated swept path before EVER releasing reservation
    const dx = seat.approachX - c.x;
    const dz = seat.approachZ - c.z;
    const dist = Math.hypot(dx, dz);
    if (dist > 0.02 && physicalDt > 0 && c.benchTimer < 1.72) {
      const spd = metersToTile(1.05);
      const step = Math.min(dist, spd * physicalDt);
      const dirX = dx / dist;
      const dirZ = dz / dist;
      const nx = c.x + dirX * step;
      const nz = c.z + dirZ * step;
      const swept = sweepSegmentCapsule(registry, tiles, c.x, c.z, nx, nz, PEDESTRIAN_RADIUS * 0.72, {
        allowedSpotId: seat.id,
      });
      let stepped = false;
      if (!swept.hit) {
        c.x = nx;
        c.z = nz;
        c.lastValidX = nx;
        c.lastValidZ = nz;
        c.yaw = lerpAngle(c.yaw ?? seat.yaw, Math.atan2(dx, dz), physicalDt * 9);
        stepped = true;
      } else {
        const baseAngle = Math.atan2(dirZ, dirX);
        for (const aOff of [0.55, -0.55, 1.05, -1.05]) {
          const sx = Math.cos(baseAngle + aOff);
          const sz = Math.sin(baseAngle + aOff);
          const ax = c.x + sx * step * 0.78;
          const az = c.z + sz * step * 0.78;
          const altSwept = sweepSegmentCapsule(
            registry,
            tiles,
            c.x,
            c.z,
            ax,
            az,
            PEDESTRIAN_RADIUS * 0.72,
            { allowedSpotId: seat.id },
          );
          if (!altSwept.hit) {
            c.x = ax;
            c.z = az;
            c.lastValidX = ax;
            c.lastValidZ = az;
            c.yaw = lerpAngle(c.yaw ?? seat.yaw, Math.atan2(sx, sz), physicalDt * 8);
            stepped = true;
            break;
          }
        }
      }
      if (stepped) {
        c.movementState = 'walking';
        c.currentSpeed = spd;
        c.blockedReason = undefined;
      } else {
        c.movementState = 'waiting';
        c.animState = 'Wait';
        c.currentSpeed = 0;
        c.blockedReason = 'Saída do banco bloqueada';
      }
    } else {
      c.movementState = 'stopped';
      c.currentSpeed = 0;
    }

    const clearOfBench = !isCircleBlocked(registry, tiles, c.x, c.z, PEDESTRIAN_RADIUS * 0.72).blocked;
    const distFromSeat = Math.hypot(c.x - seat.x, c.z - seat.z);
    const reachedApproach = Math.hypot(seat.approachX - c.x, seat.approachZ - c.z) <= 0.045;

    if (clearOfBench && (reachedApproach || distFromSeat >= 0.08 || c.benchTimer <= 0)) {
      c.benchPhase = null;
      c.benchTimer = 0;
      releaseCitizenSpots(registry, c.id);
      c.occupiedSpotId = null;
      c.sittingYaw = undefined;
      c.animState = 'Idle';
      c.movementState = 'stopped';
      c.currentSpeed = 0;
      c.blockedReason = undefined;
      c.decisionCooldown = 0;
      return false;
    }

    if (c.benchTimer <= 0) {
      // Exit is blocked while still overlapping bench collider: wait safely & keep spot reserved (NO snap/teleport)
      c.benchPhase = 'standing_up';
      c.benchTimer = 0.65;
      c.movementState = 'waiting';
      c.animState = 'Wait';
      c.currentSpeed = 0;
      c.blockedReason = 'Saída do banco bloqueada';
      return true;
    }
    return true;
  }

  return false;
}

export function stepCitizenBehaviorAndMotion(
  c: CitizenAgent,
  allCitizens: CitizenAgent[],
  tiles: TileData[],
  navCache: UrbanNavigationCache,
  hourOfDay: number,
  day: number,
  physicalDt: number,
  calendarHoursDelta: number,
  timeConfig: GameTimeConfig,
  indicators: CityIndicators,
  economy: EconomyState,
  hasActiveConflict: boolean,
  canMakeDecisionNow: boolean,
  vehicles: RoadVehicleSim[] = [],
  month = 1,
  year = 1,
): void {
  // Freeze completely when simulation is paused
  if (physicalDt <= 0 && calendarHoursDelta <= 0) {
    return;
  }

  const registry = navCache.worldRegistry;
  const isWeekend = day % 7 === 6 || day % 7 === 0;
  const currentBuilding = findBuildingTileById(tiles, c.insideBuildingId);

  // Initialize lastValid anchor safely on first step without bypassing building walls
  if (c.lastValidX === undefined || c.lastValidZ === undefined) {
    if (
      !c.insideBuildingId &&
      isCircleBlocked(registry, tiles, c.x, c.z, PEDESTRIAN_RADIUS * 0.85, {
        allowedBuildingId: c.targetBuildingId,
        allowedSpotId: c.benchPhase ? c.occupiedSpotId : null,
      }).blocked
    ) {
      const safeNode = findNearestPedestrianNode(navCache.pedestrianGraph, c.x, c.z, 3, tiles, registry);
      if (safeNode) {
        c.x = safeNode.x;
        c.z = safeNode.z;
      }
    }
    c.lastValidX = c.x;
    c.lastValidZ = c.z;
  }

  // If citizen was inside a building that got demolished, eject safely onto nearest clear sidewalk
  if (c.insideBuildingId && !currentBuilding) {
    releaseCitizenSpots(registry, c.id);
    c.occupiedSpotId = null;
    c.sittingYaw = undefined;
    c.benchPhase = null;
    c.benchTimer = 0;
    const safeNode = findNearestPedestrianNode(navCache.pedestrianGraph, c.x, c.z, 3, tiles, registry);
    if (safeNode) {
      c.x = safeNode.x;
      c.z = safeNode.z;
      c.lastValidX = safeNode.x;
      c.lastValidZ = safeNode.z;
    }
    c.insideBuildingId = null;
    c.behaviorState = 'AtHome';
    c.movementState = 'stopped';
    c.animState = 'Idle';
    c.currentSpeed = 0;
    c.decisionCooldown = 0;
  }

  // Decrement decision cooldown
  if ((c.decisionCooldown ?? 0) > 0) {
    c.decisionCooldown = Math.max(0, (c.decisionCooldown ?? 0) - calendarHoursDelta);
  }

  // Run explicit Bench FSM (approach -> turn -> sit -> stand_up -> release) if active
  if (stepBenchSequence(c, registry, tiles, physicalDt, calendarHoursDelta)) {
    c.state = mapBehaviorToLegacyState(c.behaviorState ?? 'Socializing');
    return;
  }

  // A pedestrian already in the street may be blocked by the vehicle that
  // is yielding to them. Walk back to a clear sidewalk before retrying their route.
  const radius = WORLD_SCALE.pedestrianBodyRadiusTile;
  const yieldingVehicle = !c.insideBuildingId && physicalDt > 0 &&
    (c.movementState === 'waiting' || c.movementState === 'stopped' || c.blockedReason === 'Retornando à calçada')
    ? vehicles.find(v => v.waitingForCrosswalk && v.stoppedTime > 0.5 &&
      Math.hypot(v.x - c.x, v.z - c.z) < 0.85 &&
      testObbVsCircle(getVehiclePedestrianProbe(v), c.x, c.z, radius + 0.13).overlap)
    : undefined;
  if (yieldingVehicle) {
    const graph = navCache.pedestrianGraph;
    const tileX = Math.round(c.x);
    const tileZ = Math.round(c.z);
    const probe = getVehiclePedestrianProbe(yieldingVehicle);
    // When wedged between stationary vehicles, let the pedestrian step only
    // away from each body already inside their personal-space envelope.
    const contacts = vehicles.filter(v => v.speed < 0.02 && Math.hypot(v.x - c.x, v.z - c.z) < 0.95)
      .map(vehicle => {
        const body = getVehicleObb(vehicle);
        return { vehicle, body, contact: testObbVsCircle(body, c.x, c.z, PEDESTRIAN_RADIUS) };
      }).filter(({ contact }) => contact.overlap);
    const nearbyVehicles = contacts.length ? vehicles.filter(v => !contacts.some(entry => entry.vehicle === v)) : vehicles;
    let refuge: PathPoint | undefined;
    let refugeDistance = 0.85;
    for (let dz = -1; dz <= 1; dz++) {
      for (let dx = -1; dx <= 1; dx++) {
        for (const id of graph.tileNodes.get(tileKey(tileX + dx, tileZ + dz)) ?? []) {
          const node = graph.nodes.get(id);
          if (node?.kind !== 'sidewalk') continue;
          const distance = Math.hypot(node.x - c.x, node.z - c.z);
          if (distance >= refugeDistance) continue;
          if (testObbVsCircle(probe, node.x, node.z, radius).overlap || contacts.some(({ body, contact }) =>
            (node.x - c.x) * contact.normalX + (node.z - c.z) * contact.normalZ <= 0 ||
            testObbVsCircle(body, node.x, node.z, radius).overlap
          )) continue;
          if (!hasLineOfSight(registry, tiles, c.x, c.z, node.x, node.z, radius, { vehicles: nearbyVehicles })) continue;
          refuge = node;
          refugeDistance = distance;
        }
      }
    }
    if (refuge) {
      const speed = metersToTile(1.25);
      const fraction = refugeDistance > 1e-6 ? Math.min(1, speed * physicalDt / refugeDistance) : 1;
      const nextX = c.x + (refuge.x - c.x) * fraction;
      const nextZ = c.z + (refuge.z - c.z) * fraction;
      const occupied = allCitizens.some(other =>
        other.id !== c.id && !other.insideBuildingId &&
        Math.hypot(nextX - other.x, nextZ - other.z) < radius * 2 &&
        Math.hypot(nextX - other.x, nextZ - other.z) < Math.hypot(c.x - other.x, c.z - other.z));
      if (!occupied) {
        const yaw = Math.atan2(nextX - c.x, nextZ - c.z);
        c.yaw = lerpAngle(c.yaw ?? yaw, yaw, physicalDt * 8.5);
        c.x = c.lastValidX = nextX;
        c.z = c.lastValidZ = nextZ;
        c.path = [];
        c.pathIndex = 0;
        c.currentSpeed = speed;
        c.behaviorState = 'WalkingToDestination';
        c.movementState = 'walking';
        c.animState = 'Walk';
        c.decisionCooldown = fraction === 1 ? 0.15 : 0;
        c.blockedReason = fraction === 1 ? undefined : 'Retornando à calçada';
        c.state = mapBehaviorToLegacyState(c.behaviorState);
        return;
      }
    }
  }

  // Check if current inside-building or stationary activity is still in progress
  const activityRemaining = c.activityUntilHour ?? 0;
  if (c.insideBuildingId || (c.movementState === 'stopped' && (!c.path || c.pathIndex === undefined || c.pathIndex >= c.path.length))) {
    if (activityRemaining > 0) {
      c.activityUntilHour = Math.max(0, activityRemaining - calendarHoursDelta);
    }

    if ((c.activityUntilHour ?? 0) > 0.02) {
      c.currentSpeed = 0;
      if (c.insideBuildingId && currentBuilding) {
        c.x = currentBuilding.x;
        c.z = currentBuilding.z;
        c.movementState = 'stopped';
        c.animState = c.behaviorState === 'Working' ? 'Work' : c.behaviorState === 'Shopping' ? 'Shop' : 'Idle';
      } else if (c.talkingWithId) {
        const partner = allCitizens.find((o) => o.id === c.talkingWithId);
        if (partner && !partner.insideBuildingId && Math.hypot(partner.x - c.x, partner.z - c.z) < 1.35) {
          c.yaw = lerpAngle(c.yaw ?? 0, Math.atan2(partner.x - c.x, partner.z - c.z), Math.max(0.15, physicalDt * 6));
          c.movementState = 'stopped';
          c.animState = c.socialInteractionId ? (c.animState === 'Idle' || c.animState === 'Wait' ? c.animState : 'Talk') : 'Talk';
        } else {
          c.talkingWithId = null;
          c.socialInteractionId = null;
          c.socialRole = null;
          c.animState = 'Idle';
        }
      }
      c.state = mapBehaviorToLegacyState(c.behaviorState ?? 'AtHome');
      return;
    }
  }

  // Decide next goal when ready (no active path, finished activity, cooldown expired)
  const hasActivePath = Boolean(c.path && c.pathIndex !== undefined && c.pathIndex < c.path.length);
  if (!hasActivePath && (c.decisionCooldown ?? 0) <= 0 && (canMakeDecisionNow || (c.activityUntilHour ?? 0) <= 0.02)) {
    releaseCitizenSpots(registry, c.id);
    c.occupiedSpotId = null;
    c.sittingYaw = undefined;
    c.benchPhase = null;
    c.benchTimer = 0;

    const slot = getScheduledSlot(c.scheduleProfile ?? 'clt', hourOfDay, c.staggerMinutes ?? 0, day);
    const intent = evaluateCitizenIntent(c, hourOfDay, isWeekend, slot, indicators, economy, hasActiveConflict);

    // Choose strict category-matched destination tile
    let destTile: TileData | null = null;
    if (intent.goalType === 'sleep' || intent.goalType === 'home') {
      destTile = findBuildingTileById(tiles, c.residenceBuildingId);
    } else if (intent.goalType === 'work') {
      destTile = findBuildingTileById(tiles, c.employedAtId);
    }
    if (!destTile && !c.residenceBuildingId && c.householdId &&
      (intent.goalType === 'seek_home' || intent.goalType === 'home' || intent.goalType === 'sleep')) {
      destTile = tiles.find(tile => tile.conflict?.type === 'occupation' && tile.conflict.householdIds?.includes(c.householdId!)) ?? null;
    }
    if (!destTile && intent.preferredBuildingTypes.length > 0) {
      destTile = findNearestMatchingBuilding(tiles, c.x, c.z, intent.preferredBuildingTypes);
    }
    // If hungry and no padaria/mercado/restaurante exists, only eat at own residence (never fallback to praca/prefeitura!)
    if (!destTile && intent.goalType === 'eat' && c.residenceBuildingId) {
      destTile = findBuildingTileById(tiles, c.residenceBuildingId);
    }

    if (!destTile) {
      // Record unmet demand transparently to mayor instead of routing to unrelated buildings
      const unmet = mapGoalToUnmetDemand(intent.goalType);
      c.unmetDemandCategory = unmet;
      c.behaviorState = 'WaitingForPath';
      c.movementState = 'stopped';
      c.animState = 'Wait';
      c.currentSpeed = 0;
      c.blockedReason = getUnmetThought(unmet);
      c.thought = c.blockedReason;
      c.decisionCooldown = 0.85;
      c.state = mapBehaviorToLegacyState(c.behaviorState);
      return;
    }

    c.unmetDemandCategory = null;

    if (destTile.building) {
      const access = computeBuildingAccess(tiles, destTile);
      const nearFrontDoor = Math.hypot(c.x - access.entrancePoint.x, c.z - access.entrancePoint.z) < 0.24;
      const isAlreadyAtDestination =
        c.insideBuildingId === destTile.building.id ||
        (nearFrontDoor &&
          hasLineOfSight(registry, tiles, c.x, c.z, access.entrancePoint.x, access.entrancePoint.z, PEDESTRIAN_RADIUS * 0.72, {
            allowedBuildingId: destTile.building.id,
          }));

      if (isAlreadyAtDestination) {
        const nextBehavior = getTargetBehaviorForGoal(intent.goalType);
        c.behaviorState = nextBehavior;
        c.intent = intent.goalType;
        c.activity = intent.thought;
        c.thought = intent.thought;
        c.talkingWithId = null;
        c.currentSpeed = 0;
        const dur =
          intent.minDurationHours +
          Math.random() * Math.max(0.2, intent.maxDurationHours - intent.minDurationHours);
        c.activityUntilHour = dur;
        c.decisionCooldown = 0.25;
        if (shouldStayInsideBuilding(destTile)) {
          c.insideBuildingId = destTile.building.id;
          c.x = destTile.x;
          c.z = destTile.z;
          c.movementState = 'stopped';
          c.animState = nextBehavior === 'Working' ? 'Work' : nextBehavior === 'Shopping' ? 'Shop' : 'Idle';
        } else {
          c.insideBuildingId = null;
          c.movementState = 'stopped';
          const seat = findAvailableInteractionSpot(registry, destTile.building.id, 'seat', c.id);
          if (seat && reserveInteractionSpot(registry, seat.id, c.id)) {
            c.occupiedSpotId = seat.id;
            c.sittingYaw = seat.yaw;
            c.targetBuildingId = destTile.building.id;
            // Walk smoothly to approach then step onto bench (no teleport)
            if (hasLineOfSight(registry, tiles, c.x, c.z, seat.approachX, seat.approachZ, PEDESTRIAN_RADIUS * 0.75)) {
              c.path = [{ x: seat.approachX, z: seat.approachZ }];
              c.pathIndex = 0;
              c.activityMinDurationHours = dur;
              c.behaviorState = 'WalkingToDestination';
            } else {
              c.benchPhase = 'approaching';
              c.benchTimer = 0.9;
            }
          } else {
            c.animState = nextBehavior === 'Protesting' ? 'Talk' : 'Idle';
          }
        }
        c.state = mapBehaviorToLegacyState(c.behaviorState);
        return;
      }

      // Exit current building onto its clear front entrance/sidewalk (validated against world colliders; NEVER teleport)
      if (c.insideBuildingId && currentBuilding) {
        const curAccess = computeBuildingAccess(tiles, currentBuilding);
        const dirX = curAccess.sidewalkPoint.x - curAccess.entrancePoint.x;
        const dirZ = curAccess.sidewalkPoint.z - curAccess.entrancePoint.z;
        const len = Math.hypot(dirX, dirZ) || 1;
        const tanX = -dirZ / len;
        const tanZ = dirX / len;
        const exitCandidates: PathPoint[] = [
          curAccess.entrancePoint,
          curAccess.sidewalkPoint,
          { x: curAccess.entrancePoint.x + tanX * 0.08, z: curAccess.entrancePoint.z + tanZ * 0.08 },
          { x: curAccess.entrancePoint.x - tanX * 0.08, z: curAccess.entrancePoint.z - tanZ * 0.08 },
          { x: curAccess.sidewalkPoint.x + tanX * 0.1, z: curAccess.sidewalkPoint.z + tanZ * 0.1 },
          { x: curAccess.sidewalkPoint.x - tanX * 0.1, z: curAccess.sidewalkPoint.z - tanZ * 0.1 },
        ];
        const minExitPedSep = PEDESTRIAN_RADIUS * 1.45;
        const exitPt = exitCandidates.find(
          (pt) =>
            Math.hypot(pt.x - currentBuilding.x, pt.z - currentBuilding.z) <= 0.92 &&
            !isCircleBlocked(registry, tiles, pt.x, pt.z, PEDESTRIAN_RADIUS * 0.8, {
              allowedBuildingId: currentBuilding.building?.id,
              vehicles,
            }).blocked &&
            !allCitizens.some(
              (o) =>
                o.id !== c.id &&
                !o.insideBuildingId &&
                !o.benchPhase &&
                Math.hypot(pt.x - o.x, pt.z - o.z) < minExitPedSep,
            ),
        );
        if (!exitPt) {
          c.x = currentBuilding.x;
          c.z = currentBuilding.z;
          c.lastValidX = currentBuilding.x;
          c.lastValidZ = currentBuilding.z;
          c.behaviorState = 'WaitingForPath';
          c.movementState = 'waiting';
          c.animState = 'Wait';
          c.currentSpeed = 0;
          c.blockedReason = 'Saída do edifício bloqueada';
          c.thought = 'Aguardando a saída do imóvel desobstruir.';
          c.decisionCooldown = 0.45;
          c.state = mapBehaviorToLegacyState(c.behaviorState);
          return;
        }
        c.x = exitPt.x;
        c.z = exitPt.z;
        c.lastValidX = c.x;
        c.lastValidZ = c.z;
        c.insideBuildingId = null;
        c.blockedReason = undefined;
      }

      const routed = assignRouteToTile(c, destTile, tiles, navCache);
      if (routed) {
        c.intent = intent.goalType;
        c.activity = intent.thought;
        c.thought = intent.thought;
        c.talkingWithId = null;
        c.blockedTicks = 0;
        c.blockedReason = undefined;
        c.behaviorState =
          intent.goalType === 'home' || intent.goalType === 'sleep'
            ? 'ReturningHome'
            : 'WalkingToDestination';
        c.activityMinDurationHours =
          intent.minDurationHours +
          Math.random() * Math.max(0.2, intent.maxDurationHours - intent.minDurationHours);
        const pathDist = c.path ? c.path.length : 1;
        c.transportMode = pathDist > 18 && tiles.some((t) => t.busStop) ? 'bus' : 'walk';
        c.decisionCooldown = 0.4;
      } else {
        const unmet = mapGoalToUnmetDemand(intent.goalType);
        c.unmetDemandCategory = unmet;
        c.behaviorState = 'WaitingForPath';
        c.movementState = 'waiting';
        c.animState = 'Wait';
        c.currentSpeed = 0;
        c.blockedTicks = (c.blockedTicks ?? 0) + 1;
        c.unreachableCount = (c.unreachableCount ?? 0) + 1;
        c.blockedReason = 'Sem calçada conectada';
        c.thought = 'Sem acesso viário ou calçada conectada até o destino.';
        c.decisionCooldown = 0.8;
        c.state = mapBehaviorToLegacyState(c.behaviorState);
        return;
      }
    }
  }

  // Follow active A* pedestrian path with continuous swept collision, braking & natural steering
  if (c.path && c.pathIndex !== undefined && c.pathIndex < c.path.length) {
    const wp: PathPoint = c.path[c.pathIndex];
    const dx = wp.x - c.x;
    const dz = wp.z - c.z;
    const dist = Math.hypot(dx, dz);

    if (dist < 0.08) {
      c.pathIndex += 1;
      if (c.pathIndex >= c.path.length) {
        c.path = [];
        c.pathIndex = 0;
        c.currentSpeed = 0;
        c.movementState = 'stopped';
        c.blockedReason = undefined;

        const destBuilding = findBuildingTileById(tiles, c.targetBuildingId);
        const goalType = (c.intent as ReturnType<typeof evaluateCitizenIntent>['goalType']) ?? 'home';
        const arrivedBehavior = getTargetBehaviorForGoal(goalType);
        c.behaviorState = arrivedBehavior;
        c.activityUntilHour = c.activityMinDurationHours ?? 1.5;

        if (destBuilding && destBuilding.building && shouldStayInsideBuilding(destBuilding)) {
          c.insideBuildingId = destBuilding.building.id;
          c.x = destBuilding.x;
          c.z = destBuilding.z;
          c.animState = arrivedBehavior === 'Working' ? 'Work' : arrivedBehavior === 'Shopping' ? 'Shop' : 'Idle';
          const eventDay = ((Math.max(1, day) - 1) % 30) + 1;
          const eventYear = Math.max(1, year);
          if (arrivedBehavior === 'ReceivingMedicalCare') {
            recordCitizenLifeEvent(c, {
              day: eventDay,
              month,
              year: eventYear,
              category: 'saude',
              text: `Recebeu atendimento médico em ${BUILDING_CATALOG[destBuilding.building.type].name}.`,
            });
          } else if (arrivedBehavior === 'Studying') {
            recordCitizenLifeEvent(c, {
              day: eventDay,
              month,
              year: eventYear,
              category: 'educacao',
              text: `Frequentou aulas em ${BUILDING_CATALOG[destBuilding.building.type].name}.`,
            });
          }
        } else {
          c.insideBuildingId = null;
          if (c.occupiedSpotId && c.sittingYaw !== undefined) {
            // Transition smoothly into approaching -> turning -> sitting (NEVER teleport)
            c.benchPhase = 'approaching';
            c.benchTimer = 0.9;
            c.animState = 'WalkSlow';
          } else {
            c.animState =
              arrivedBehavior === 'Socializing' || arrivedBehavior === 'Protesting' ? 'Talk' : 'Idle';
          }
          if (arrivedBehavior === 'Protesting') {
            const eventDay = ((Math.max(1, day) - 1) % 30) + 1;
            const eventYear = Math.max(1, year);
            recordCitizenLifeEvent(c, {
              day: eventDay,
              month,
              year: eventYear,
              category: 'cidade',
              text: 'Participou de manifestação por melhorias no bairro.',
            });
          }
        }
        c.state = mapBehaviorToLegacyState(c.behaviorState);
        return;
      }
    } else if (physicalDt > 0) {
      const dirX = dx / dist;
      const dirZ = dz / dist;

      // Crosswalk & near-field vehicle safety: yield cleanly if an active vehicle is approaching
      const crossingNow = isCrosswalkPoint(navCache.pedestrianGraph, wp) || isCrosswalkPoint(navCache.pedestrianGraph, { x: c.x, z: c.z });
      if (vehicles.length > 0) {
        for (let i = 0; i < vehicles.length; i++) {
          const v = vehicles[i];
          if (v.speed < 0.04) continue;
          const vx = c.x - v.x;
          const vz = c.z - v.z;
          const vDist = Math.hypot(vx, vz);
          const checkRange = crossingNow ? 0.56 : 0.36;
          if (vDist < checkRange) {
            const vDirX = Math.sin(v.yaw);
            const vDirZ = Math.cos(v.yaw);
            if (vx * vDirX + vz * vDirZ > -0.05) {
              c.currentSpeed = 0;
              c.movementState = 'waiting';
              c.animState = 'Wait';
              if (crossingNow) c.behaviorState = 'CrossingStreet';
              c.blockedReason = 'Aguardando veículo na faixa';
              c.state = mapBehaviorToLegacyState(c.behaviorState ?? 'CrossingStreet');
              return;
            }
          }
        }
      }

      // Metric physical speed calibrated to human pace (0.7–1.0 m/s elderly, 1.0–1.5 m/s adult, 1.6–1.8 brisk, 2.5–3.0 run)
      const isJogging = c.intent === 'exercise' && (c.personality === 'aventureiro' || (c.needs.energy ?? 70) > 65);
      const isBrisk =
        !isJogging &&
        (c.intent === 'work' || c.intent === 'health') &&
        c.age < 64 &&
        (c.personality === 'trabalhador' || c.personality === 'organizado' || c.personality === 'ambicioso');
      const baseSpeed = getHumanSpeedTilesPerSec(
        c.age,
        isJogging ? 'run' : isBrisk ? 'brisk' : 'normal',
        c.appearanceSeed ?? 0,
      );
      const clampedTuning = Math.min(1.35, Math.max(0.75, timeConfig.npcSpeedMultiplier));
      let targetSpeed = baseSpeed * clampedTuning;

      // Progressive deceleration near final destination or tight direction changes
      if (dist < 0.28 && c.pathIndex === c.path.length - 1) {
        targetSpeed *= Math.max(0.45, dist / 0.28);
      }

      // Reciprocal RVO-inspired personal-space avoidance, right-hand pass deflection, and strict queue discipline
      let steerX = dirX;
      let steerZ = dirZ;
      const rightX = -dirZ;
      const rightZ = dirX;
      const selfVx = dirX * targetSpeed;
      const selfVz = dirZ * targetSpeed;
      const safeSep = PEDESTRIAN_RADIUS * 2.4;

      for (let i = 0; i < allCitizens.length; i++) {
        const other = allCitizens[i];
        if (other.id === c.id || other.insideBuildingId) continue;
        const ox = c.x - other.x;
        const oz = c.z - other.z;
        const od = Math.hypot(ox, oz);
        if (od <= 0.0005 || od > 0.44) continue;

        const towardOtherDot = ((-ox / od) * dirX) + ((-oz / od) * dirZ);
        const otherSpd = other.currentSpeed ?? 0;
        const otherYaw = other.yaw ?? 0;
        const otherDirX = Math.sin(otherYaw);
        const otherDirZ = Math.cos(otherYaw);
        const otherVx = otherDirX * otherSpd;
        const otherVz = otherDirZ * otherSpd;
        const headingDot = otherDirX * dirX + otherDirZ * dirZ;

        // Relative velocity & time-to-closest-approach (RVO prediction)
        const relX = -ox;
        const relZ = -oz;
        const rvx = selfVx - otherVx;
        const rvz = selfVz - otherVz;
        const rvSq = rvx * rvx + rvz * rvz;
        const ttc = rvSq > 1e-6 ? Math.max(0, Math.min(1.4, -(relX * rvx + relZ * rvz) / rvSq)) : 0;
        const minSep = Math.hypot(relX + rvx * ttc, relZ + rvz * ttc);

        if (towardOtherDot > 0.32) {
          if (od < PEDESTRIAN_RADIUS * 2.15) {
            targetSpeed *= headingDot < -0.25 ? 0.55 : 0.12;
          } else if (otherSpd < 0.03 && od < 0.2) {
            targetSpeed *= 0.25;
          } else if (headingDot > 0.5 && od < 0.26) {
            // Queue following: pace behind pedestrian ahead without overtaking onto them
            targetSpeed = Math.min(targetSpeed, Math.max(metersToTile(0.5), otherSpd * 0.92));
          }

          if (headingDot < -0.25 || minSep < safeSep) {
            const urgency = Math.max((0.42 - od) / 0.42, (safeSep - minSep) / safeSep);
            const passWeight = Math.min(1.4, Math.max(0.15, urgency * 1.15));
            steerX += rightX * passWeight;
            steerZ += rightZ * passWeight;
          }
        }

        // Reciprocal separation force prevents body overlap even in dense crowds
        if (od < 0.28) {
          const push = ((0.28 - od) / 0.28) * (od < PEDESTRIAN_RADIUS * 2.0 ? 1.45 : 0.55);
          steerX += (ox / od) * push;
          steerZ += (oz / od) * push;
        }
      }

      // Strict collision options: front door corridor ONLY when on final waypoint toward target building + dynamic vehicles
      const isFinalWaypoint = c.pathIndex === c.path.length - 1;
      const collisionOpts = {
        allowedBuildingId: isFinalWaypoint ? c.targetBuildingId : null,
        vehicles,
        agentCategory: 'pedestrian' as const,
        agentHeightM: c.age <= 13 ? WORLD_SCALE.childAvgHeightM : WORLD_SCALE.adultAvgHeightM,
      };
      const lookX = c.x + dirX * 0.2;
      const lookZ = c.z + dirZ * 0.2;
      if (isCircleBlocked(registry, tiles, lookX, lookZ, PEDESTRIAN_RADIUS, collisionOpts).blocked) {
        targetSpeed *= 0.55;
      }

      const curSpd = c.currentSpeed ?? 0;
      const accel = targetSpeed > curSpd ? metersToTile(3.2) : metersToTile(6.0);
      const nextSpd =
        curSpd + Math.sign(targetSpeed - curSpd) * Math.min(Math.abs(targetSpeed - curSpd), accel * physicalDt);
      c.currentSpeed = nextSpd;

      const steerLen = Math.hypot(steerX, steerZ) || 1;
      steerX /= steerLen;
      steerZ /= steerLen;

      const step = Math.min(dist, nextSpd * physicalDt);
      const candX = Math.min(GRID_SIZE - 0.55, Math.max(0.55, c.x + steerX * step));
      const candZ = Math.min(GRID_SIZE - 0.55, Math.max(0.55, c.z + steerZ * step));

      const minPedSep = PEDESTRIAN_RADIUS * 1.45;
      const wouldOverlapPedestrian = (nx: number, nz: number): boolean => {
        for (let oi = 0; oi < allCitizens.length; oi++) {
          const o = allCitizens[oi];
          if (o.id === c.id || o.insideBuildingId || o.benchPhase) continue;
          const nextD = Math.hypot(nx - o.x, nz - o.z);
          if (nextD < minPedSep) {
            const curD = Math.hypot(c.x - o.x, c.z - o.z);
            if (curD >= minPedSep || nextD <= curD + 1e-4) {
              return true;
            }
          }
        }
        return false;
      };

      // Continuous swept-segment capsule check: NEVER allow entering solid obstacles, non-door walls, or another pedestrian
      const swept = sweepSegmentCapsule(
        registry,
        tiles,
        c.x,
        c.z,
        candX,
        candZ,
        PEDESTRIAN_RADIUS,
        collisionOpts,
      );
      const pedBlocked = !swept.hit && wouldOverlapPedestrian(candX, candZ);

      let finalX = candX;
      let finalZ = candZ;
      let moved = true;

      if (swept.hit || pedBlocked) {
        const tryAngles = [0.55, -0.55, 1.05, -1.05];
        let foundSlide = false;
        const baseAngle = Math.atan2(dirZ, dirX);
        for (const aOff of tryAngles) {
          const sx = Math.cos(baseAngle + aOff);
          const sz = Math.sin(baseAngle + aOff);
          const altX = Math.min(GRID_SIZE - 0.55, Math.max(0.55, c.x + sx * step * 0.72));
          const altZ = Math.min(GRID_SIZE - 0.55, Math.max(0.55, c.z + sz * step * 0.72));
          const altSwept = sweepSegmentCapsule(
            registry,
            tiles,
            c.x,
            c.z,
            altX,
            altZ,
            PEDESTRIAN_RADIUS,
            collisionOpts,
          );
          if (!altSwept.hit && !wouldOverlapPedestrian(altX, altZ)) {
            finalX = altX;
            finalZ = altZ;
            foundSlide = true;
            break;
          }
        }

        if (!foundSlide) {
          moved = false;
          c.x = c.lastValidX ?? swept.safeX;
          c.z = c.lastValidZ ?? swept.safeZ;
          c.currentSpeed = 0;
          c.movementState = 'waiting';
          c.animState = 'Wait';
          c.blockedTicks = (c.blockedTicks ?? 0) + 1;
          c.lastCollisionAt = Date.now();
          c.blockedReason = pedBlocked ? 'Passagem ocupada por pedestre' : (swept.reason ?? 'Obstáculo à frente');
          if (!pedBlocked) {
            recordCollisionEvent(
              registry,
              swept.safeX,
              swept.safeZ,
              swept.hitObjectId ?? 'obstacle',
              c.blockedReason,
            );
          }

          if ((c.blockedTicks ?? 0) >= 4) {
            c.path = [];
            c.pathIndex = 0;
            c.decisionCooldown = 0.2;
          }
          c.state = mapBehaviorToLegacyState(c.behaviorState ?? 'WalkingToDestination');
          return;
        }
      }

      if (moved) {
        const moveX = finalX - c.x;
        const moveZ = finalZ - c.z;
        if (Math.hypot(moveX, moveZ) > 0.0005) {
          const nextYaw = Math.atan2(moveX, moveZ);
          c.yaw = lerpAngle(c.yaw ?? nextYaw, nextYaw, physicalDt * 7);
        }
        c.x = finalX;
        c.z = finalZ;
        c.lastValidX = finalX;
        c.lastValidZ = finalZ;
        c.blockedTicks = 0;
        c.blockedReason = undefined;
        recordTrailPoint(c);
      }

      if (crossingNow) {
        c.behaviorState = 'CrossingStreet';
      } else if (c.intent === 'home' || c.intent === 'sleep') {
        c.behaviorState = 'ReturningHome';
      } else {
        c.behaviorState = 'WalkingToDestination';
      }

      c.movementState = isJogging ? 'jogging' : 'walking';
      // Synchronize animation state strictly with real metric speed (m/s -> tiles/s)
      if (nextSpd < metersToTile(0.25)) {
        c.movementState = 'waiting';
        c.animState = 'Wait';
      } else if (nextSpd < metersToTile(1.02)) {
        c.animState = 'WalkSlow';
      } else if (nextSpd < metersToTile(1.56)) {
        c.animState = 'Walk';
      } else if (nextSpd < metersToTile(2.15)) {
        c.animState = 'WalkFast';
      } else {
        c.animState = 'Run';
      }
    }
  } else {
    c.currentSpeed = 0;
    c.movementState = 'stopped';
    c.animState = c.behaviorState === 'WaitingForPath' ? 'Wait' : 'Idle';
  }

  c.state = mapBehaviorToLegacyState(c.behaviorState ?? 'AtHome');
  void BUILDING_CATALOG;
}
