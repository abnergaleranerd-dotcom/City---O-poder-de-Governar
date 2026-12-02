import {
  CitizenAgent,
  EmergencyDispatch,
  GameTimeConfig,
  RoadVehicleSim,
  TileData,
  TrafficSignalNode,
  TransitLine,
} from '../../types/game';
import { tileAt, tileKey } from '../navigation/obstacleSystem';
import { UrbanNavigationCache } from '../navigation/routeCache';
import {
  getVehicleObb,
  getVehiclePedestrianProbe,
  hasForwardVehicleConflict,
  testObbVsCircle,
  testObbOverlap,
  IntersectionReservationMap,
  reconcileIntersectionReservations,
  releaseVehicleIntersectionReservations,
  smoothVehicleCornerPath,
  tryReserveIntersection,
  wouldVehicleOverlapAny,
  vehicleTouchesSolid,
} from '../navigation/spatialSafety';
import { WORLD_SCALE } from '../worldScale';
import { districtAt, type PatrolAssignment, type SafetyOccurrence } from '../civic/publicSafety';
import { pavementSpeedFactor } from '../urban/roadMaintenance';
import { buildTransitLines, stepPublicTransport } from './publicTransport';
import { getSignalAspectForDirection, reconcileTrafficSignals, stepTrafficSignals } from './trafficSignals';
import { dispatchEmergencyIfNeeded, spawnPurposefulVehicle } from './vehicleRoutes';

// Keep the front of the longest vehicle clear of the turn, including braking distance.
const JUNCTION_STOP_DISTANCE = 1.06;

function lerpAngle(current: number, target: number, t: number): number {
  let diff = ((target - current + Math.PI) % (Math.PI * 2)) - Math.PI;
  if (diff < -Math.PI) diff += Math.PI * 2;
  return current + diff * Math.min(1, t);
}

/** Do not enter a junction without enough space for the whole vehicle on exit. */
function canClearJunction(
  vehicle: RoadVehicleSim,
  junction: { x: number; z: number },
  waypointIndex: number,
  vehicles: RoadVehicleSim[],
): boolean {
  for (let index = waypointIndex + 1; index < vehicle.path.length; index++) {
    const point = vehicle.path[index];
    const dx = Math.round(point.x) - junction.x;
    const dz = Math.round(point.z) - junction.z;
    const distance = Math.hypot(dx, dz);
    if (distance === 0) continue;
    const clearance = 0.33 + getVehicleObb(vehicle).halfD;
    const exitBody = getVehicleObb({
      ...vehicle,
      x: junction.x + dx / distance * clearance,
      z: junction.z + dz / distance * clearance,
      yaw: Math.atan2(dx, dz),
    });
    return !vehicles.some(other => other.id !== vehicle.id &&
      Math.hypot(other.x - exitBody.x, other.z - exitBody.z) < 1.2 &&
      testObbOverlap(exitBody, getVehicleObb(other), 0.015).overlap);
  }
  return true;
}

export interface TrafficSystemState {
  vehicles: RoadVehicleSim[];
  signals: TrafficSignalNode[];
  transitLines: TransitLine[];
  dispatches: EmergencyDispatch[];
  reservedIntersections: IntersectionReservationMap;
  simTime: number;
  spawnCursor: number;
  nextGridlockRecoveryAt?: number;
}

export function createInitialTrafficState(): TrafficSystemState {
  return {
    vehicles: [],
    signals: [],
    transitLines: [],
    dispatches: [],
    reservedIntersections: new Map(),
    simTime: 0,
    spawnCursor: 1,
  };
}

export function stepTrafficEngine(
  state: TrafficSystemState,
  tiles: TileData[],
  citizens: CitizenAgent[],
  navCache: UrbanNavigationCache,
  physicalDt: number,
  timeConfig: GameTimeConfig,
  patrol?: PatrolAssignment,
  occurrences: SafetyOccurrence[] = [],
): void {
  if (!state.reservedIntersections) state.reservedIntersections = new Map();
  if (state.simTime === undefined) state.simTime = 0;

  const roadGraph = navCache.roadGraph;
  // A flooded road stays on the map and can reopen. A demolished road has no
  // vehicle position to resume from, so explicitly cancel the affected trip.
  state.vehicles = state.vehicles.filter(vehicle => {
    const tile = tileAt(tiles, Math.round(vehicle.x), Math.round(vehicle.z));
    return tile && tile.road !== 'none';
  });
  const activeVehicleIds = new Set(state.vehicles.map(vehicle => vehicle.id));
  state.dispatches = state.dispatches.filter(dispatch => activeVehicleIds.has(dispatch.vehicleId));
  for (const line of state.transitLines) {
    line.activeBusIds = line.activeBusIds.filter(id => activeVehicleIds.has(id));
  }
  if (roadGraph.nodes.size === 0) {
    for (const vehicle of state.vehicles) {
      vehicle.routeBlocked = true;
      vehicle.speed = 0;
      vehicle.braking = true;
    }
    state.signals = [];
    state.reservedIntersections.clear();
    return;
  }

  state.simTime += Math.max(0, physicalDt);

  // Reconcile intersection signals & public transit lines
  state.signals = reconcileTrafficSignals(roadGraph, state.signals);
  if (state.transitLines.length === 0) {
    state.transitLines = buildTransitLines(tiles, navCache);
  }

  stepTrafficSignals(state.signals, physicalDt);
  const signalMap = new Map(state.signals.map((s) => [s.tileKey, s]));

  // Leave space between junctions for queues, especially on small road networks.
  const roadCount = roadGraph.nodes.size;
  const desiredCount = Math.min(
    Math.min(26, Math.max(4, Math.floor(roadCount / 7))),
    Math.max(4, Math.round((roadCount * 0.22 + citizens.length * 0.1) * timeConfig.trafficIntensity)),
  );

  reconcileIntersectionReservations(state.reservedIntersections, state.vehicles, state.simTime);

  // A vehicle spawning at a stop or depot inside a junction needs the same
  // clearance as traffic entering from an adjacent tile.
  const admit = (vehicle: RoadVehicleSim) => {
    if (vehicleTouchesSolid(getVehicleObb(vehicle), navCache.worldRegistry)) return false;
    const origin = roadGraph.nodes.get(vehicle.originTileKey);
    if (!origin?.isIntersection) return true;
    return canClearJunction(vehicle, origin, 0, state.vehicles) && tryReserveIntersection(
      state.reservedIntersections, origin.id, vehicle, Math.sin(vehicle.yaw),
      Math.cos(vehicle.yaw), roadGraph.nodes, state.simTime,
    );
  };
  stepPublicTransport(state.transitLines, state.vehicles, citizens, navCache, admit);
  dispatchEmergencyIfNeeded(tiles, state.vehicles, state.dispatches, navCache, admit, occurrences);
  const activePatrols = () => state.vehicles.filter(v => v.role === 'police' && !v.incidentTileKey).length;
  if (patrol && patrol.cars > activePatrols() && state.vehicles.length < desiredCount) {
    const idx = state.spawnCursor++;
    const vehicle = spawnPurposefulVehicle(`patrol_${idx}`, 'police', tiles, navCache, idx, state.vehicles, admit, patrol.district);
    if (vehicle) state.vehicles.push(vehicle);
  }

  let guard = 0;
  while (state.vehicles.length < desiredCount && guard < 8) {
    guard++;
    const idx = state.spawnCursor++;
    const role = idx % 5 === 0 ? 'cargo' : !patrol && idx % 11 === 0 ? 'police' : 'commuter';
    const v = spawnPurposefulVehicle(`veh_${idx}`, role, tiles, navCache, idx, state.vehicles, admit);
    if (v) state.vehicles.push(v);
  }

  if (physicalDt <= 0) return;

  // Step each vehicle along its RoadGraph path with signals, intersection reservation, OBB gap, and crosswalk yielding
  const surviving: RoadVehicleSim[] = [];

  for (const v of state.vehicles) {
    const currentRoadKey = tileKey(Math.round(v.x), Math.round(v.z));
    if (!roadGraph.nodes.has(currentRoadKey) || v.routeBlocked) {
      releaseVehicleIntersectionReservations(state.reservedIntersections, v.id);
      v.routeBlocked = true;
      v.speed = 0;
      v.braking = true;
      v.waitingAtSignal = false;
      v.waitingForCrosswalk = false;
      surviving.push(v);
      continue;
    }

    // A valid, traversed route can arrive. A disconnected route waits above.
    if (v.pathIndex >= v.path.length) {
      let approachKey: string | undefined;
      for (let i = (v.path?.length ?? 0) - 2; i >= 0; i--) {
        const point = v.path[i];
        const key = tileKey(Math.round(point.x), Math.round(point.z));
        if (key !== currentRoadKey) {
          approachKey = key;
          break;
        }
      }
      const continueRoute = (destination: string) => {
        const route = navCache.getRoadPath(currentRoadKey, destination, approachKey);
        return route.found ? route : navCache.getRoadPath(currentRoadKey, destination);
      };
      if (v.role === 'bus' && v.lineId) {
        const line = state.transitLines.find((l) => l.id === v.lineId);
        if (line && line.stopTileKeys.length >= 2) {
          const curIdx = Math.max(0, line.stopTileKeys.indexOf(v.destTileKey));
          for (let offset = 1; offset < line.stopTileKeys.length; offset++) {
            const nextKey = line.stopTileKeys[(curIdx + offset) % line.stopTileKeys.length];
            const nextRoute = continueRoute(nextKey);
            if (!nextRoute.found || nextRoute.points.length < 2) continue;
            v.originTileKey = currentRoadKey;
            v.destTileKey = nextKey;
            v.path = smoothVehicleCornerPath(nextRoute.points, v.role);
            v.pathIndex = 1;
            break;
          }
          v.speed = 0;
          surviving.push(v);
          continue;
        }
      }

      if (v.role === 'ambulance' || v.role === 'fire' || (v.role === 'police' && v.incidentTileKey)) {
        const disp = state.dispatches.find((d) => d.vehicleId === v.id);
        if (disp && !v.returningToBase) {
          const retRoute = continueRoute(v.originTileKey);
          if (retRoute.found && retRoute.points.length >= 2) {
            disp.status = 'returning';
            v.returningToBase = true;
            v.destTileKey = v.originTileKey;
            v.path = smoothVehicleCornerPath(retRoute.points, v.role);
            v.pathIndex = 1;
            surviving.push(v);
            continue;
          }
          disp.status = 'on_scene';
          v.speed = 0;
          surviving.push(v);
          continue;
        }
        state.dispatches = state.dispatches.filter((d) => d.vehicleId !== v.id);
        releaseVehicleIntersectionReservations(state.reservedIntersections, v.id);
        continue;
      }

      // A delivery or commute finishes when it reaches its destination. The
      // traffic pool generates new trips without an in-place U-turn here.
      releaseVehicleIntersectionReservations(state.reservedIntersections, v.id);
      continue;
    }

    let wp = v.path[v.pathIndex];
    let wpKey = tileKey(Math.round(wp.x), Math.round(wp.z));
    if (!roadGraph.nodes.has(wpKey)) {
      if (!navCache.replanVehicleRoute(v)) {
        releaseVehicleIntersectionReservations(state.reservedIntersections, v.id);
        v.speed = 0;
        v.braking = true;
        surviving.push(v);
        continue;
      }
      wp = v.path[v.pathIndex];
      wpKey = tileKey(Math.round(wp.x), Math.round(wp.z));
    }

    const dx = wp.x - v.x;
    const dz = wp.z - v.z;
    const distToWp = Math.hypot(dx, dz);

    if (distToWp < 0.025) {
      v.pathIndex += 1;
      surviving.push(v);
      continue;
    }

    const dirX = dx / distToWp;
    const dirZ = dz / distToWp;

    // A junction belongs to one vehicle until its rear clears the turn. A granted
    // crossing is committed: a light changing during the maneuver must not stop it inside.
    let committed = false;
    for (const reservation of state.reservedIntersections.values()) {
      if (reservation.vehicleId === v.id) {
        committed = true;
        break;
      }
    }
    let mustYieldIntersection = false;
    let mustStopSignal = false;
    if (!committed) {
      for (let wi = v.pathIndex; wi < v.path.length; wi++) {
        const look = v.path[wi];
        if (Math.hypot(look.x - v.x, look.z - v.z) > 1.8) break;
        const key = tileKey(Math.round(look.x),Math.round(look.z));
        const node = roadGraph.nodes.get(key);
        if (!node?.isIntersection) continue;
        const distance = Math.hypot(node.x - v.x, node.z - v.z);
        const stopDistance = JUNCTION_STOP_DISTANCE;
        if (distance > stopDistance + 0.08) break;
        const aspect = getSignalAspectForDirection(signalMap.get(key), dirX, dirZ);
        const emergency = v.role === 'ambulance' || v.role === 'fire';
        const red = node.isSignalized && !emergency && aspect !== 'green' && distance > 0.5;
        mustStopSignal = red && distance <= stopDistance;
        if (!red) {
          committed = tryReserveIntersection(state.reservedIntersections, key, v, dirX, dirZ, roadGraph.nodes, state.simTime);
          mustYieldIntersection = !committed && distance <= stopDistance;
        }
        break;
      }
    }

    // Yield in the actual lane, using the same offset and dimensions as
    // rendering and vehicle collisions.
    const pedestrianRadius = WORLD_SCALE.pedestrianBodyRadiusTile;
    const nextWp = v.path[v.pathIndex + 1];
    const headingChanges = nextWp && Math.abs(dirX * (nextWp.z - wp.z) - dirZ * (nextWp.x - wp.x)) > 0.035;
    const forwardBody = getVehiclePedestrianProbe(v, headingChanges ? distToWp : undefined);
    const mustYieldPed = citizens.some(ped => !ped.insideBuildingId &&
      Math.abs(ped.x - forwardBody.x) < 1.15 && Math.abs(ped.z - forwardBody.z) < 1.15 &&
      testObbVsCircle(forwardBody, ped.x, ped.z, pedestrianRadius).overlap);

    // 3. Maintain safe OBB SAT following gap & cross-traffic bumper separation
    // Inside a reserved maneuver use the exact proposed body below instead of
    // an oversized forward probe that also sees cars waiting outside the junction.
    const mustBrakeAhead = !committed && hasForwardVehicleConflict(v, dirX, dirZ, state.vehicles, 0.16);

    v.waitingAtSignal = mustStopSignal || mustYieldIntersection;
    v.waitingForCrosswalk = mustYieldPed;
    v.braking = mustStopSignal || mustYieldIntersection || mustYieldPed || mustBrakeAhead;

    const nextNode = roadGraph.nodes.get(wpKey);
    const roadCondition = tileAt(tiles, Math.round(v.x), Math.round(v.z));
    const roadLimit = (nextNode?.speedLimit ?? WORLD_SCALE.vehicleSpeedsTile.ruaLimit) * pavementSpeedFactor(roadCondition);
    let cornerFactor = 1.0;
    if (nextWp && distToWp < 0.62) {
      const ndx = nextWp.x - wp.x;
      const ndz = nextWp.z - wp.z;
      const nLen = Math.hypot(ndx, ndz);
      if (nLen > 0.01) {
        const dot = (dirX * ndx + dirZ * ndz) / nLen;
        if (dot < 0.7) {
          cornerFactor = 0.56;
        }
      }
    }
    const targetSpeed = v.braking ? 0 : Math.min(v.maxSpeed, roadLimit) * cornerFactor;

    const accel = v.braking ? 2.1 : 0.95;
    if (v.speed < targetSpeed) {
      v.speed = Math.min(targetSpeed, v.speed + accel * physicalDt);
    } else {
      v.speed = Math.max(targetSpeed, v.speed - accel * physicalDt);
    }

    const moveStep = Math.min(distToWp, v.speed * physicalDt);
    const candX = v.x + dirX * moveStep;
    const candZ = v.z + dirZ * moveStep;

    let desiredYaw = Math.atan2(dirX, dirZ);
    if (nextWp && distToWp < 0.28) {
      const nextYaw = Math.atan2(nextWp.x - wp.x, nextWp.z - wp.z);
      desiredYaw = lerpAngle(desiredYaw, nextYaw, 0.35 * (1 - distToWp / 0.28));
    }
    const candYaw = lerpAngle(v.yaw, desiredYaw, physicalDt * 8.5);

    const candidate = { ...v, x: candX, z: candZ, yaw: candYaw };
    const candidateBody = getVehicleObb(candidate);
    const intermediateBody = getVehicleObb({
      ...v,
      x: (v.x + candX) / 2,
      z: (v.z + candZ) / 2,
      yaw: lerpAngle(v.yaw, candYaw, 0.5),
    });
    const solidAtCandidate = vehicleTouchesSolid(candidateBody, navCache.worldRegistry) ||
      vehicleTouchesSolid(intermediateBody, navCache.worldRegistry);
    const pedestrianAtCandidate = citizens.some(ped => !ped.insideBuildingId &&
      Math.abs(ped.x - candidateBody.x) < 0.8 && Math.abs(ped.z - candidateBody.z) < 0.8 &&
      (testObbVsCircle(candidateBody, ped.x, ped.z, pedestrianRadius).overlap ||
        testObbVsCircle(intermediateBody, ped.x, ped.z, pedestrianRadius).overlap));
    const currentlyOverlapping = wouldVehicleOverlapAny(v, state.vehicles, 0.0, 0.0);
    const candOverlapping = wouldVehicleOverlapAny(
      candidate,
      state.vehicles,
      0.012,
      0.004,
    );

    let minDistNow = Infinity;
    let minDistCand = Infinity;
    if (currentlyOverlapping) {
      for (let oi = 0; oi < state.vehicles.length; oi++) {
        const o = state.vehicles[oi];
        if (o.id === v.id) continue;
        minDistNow = Math.min(minDistNow, Math.hypot(v.x - o.x, v.z - o.z));
        minDistCand = Math.min(minDistCand, Math.hypot(candX - o.x, candZ - o.z));
      }
    }

    if (
      solidAtCandidate || pedestrianAtCandidate || (!currentlyOverlapping && candOverlapping) ||
      (currentlyOverlapping && candOverlapping && minDistCand <= minDistNow + 0.0005)
    ) {
      v.speed = 0;
      v.braking = true;
    } else {
      v.x = candX;
      v.z = candZ;
      v.yaw = candYaw;
    }

    v.waitingForCrosswalk ||= pedestrianAtCandidate;
    v.stoppedTime = v.speed < 0.02 ? v.stoppedTime + physicalDt : 0;
    surviving.push(v);
  }

  if (state.simTime >= (state.nextGridlockRecoveryAt ?? 0)) {
    for (const vehicle of surviving) {
      if (vehicle.stoppedTime <= 32 || vehicle.routeBlocked || vehicle.waitingForCrosswalk) continue;
      const currentX = Math.round(vehicle.x);
      const currentZ = Math.round(vehicle.z);
      if (Math.hypot(vehicle.x - currentX, vehicle.z - currentZ) > 0.2) continue;
      const blockedExit = vehicle.path.slice(vehicle.pathIndex).find(point =>
        Math.round(point.x) !== currentX || Math.round(point.z) !== currentZ);
      if (!blockedExit) continue;
      if (navCache.replanVehicleRoute(vehicle, tileKey(Math.round(blockedExit.x), Math.round(blockedExit.z)))) {
        releaseVehicleIntersectionReservations(state.reservedIntersections, vehicle.id);
        state.nextGridlockRecoveryAt = state.simTime + 5;
        break;
      }
    }
  }
  state.vehicles = surviving;
}
