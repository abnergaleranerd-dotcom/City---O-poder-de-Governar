import {
  CitizenAgent,
  EmergencyDispatch,
  GameTimeConfig,
  RoadVehicleSim,
  TileData,
  TrafficSignalNode,
  TransitLine,
} from '../../types/game';
import { tileKey } from '../navigation/obstacleSystem';
import { UrbanNavigationCache } from '../navigation/routeCache';
import {
  hasForwardVehicleConflict,
  IntersectionReservationMap,
  reconcileIntersectionReservations,
  releaseVehicleIntersectionReservations,
  smoothVehicleCornerPath,
  tryReserveIntersection,
  wouldVehicleOverlapAny,
} from '../navigation/spatialSafety';
import { WORLD_SCALE } from '../worldScale';
import { buildTransitLines, stepPublicTransport } from './publicTransport';
import { getSignalAspectForDirection, reconcileTrafficSignals, stepTrafficSignals } from './trafficSignals';
import { dispatchEmergencyIfNeeded, spawnPurposefulVehicle } from './vehicleRoutes';

function lerpAngle(current: number, target: number, t: number): number {
  let diff = ((target - current + Math.PI) % (Math.PI * 2)) - Math.PI;
  if (diff < -Math.PI) diff += Math.PI * 2;
  return current + diff * Math.min(1, t);
}

export interface TrafficSystemState {
  vehicles: RoadVehicleSim[];
  signals: TrafficSignalNode[];
  transitLines: TransitLine[];
  dispatches: EmergencyDispatch[];
  reservedIntersections: IntersectionReservationMap;
  simTime: number;
  spawnCursor: number;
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
): void {
  if (!state.reservedIntersections) state.reservedIntersections = new Map();
  if (state.simTime === undefined) state.simTime = 0;

  const roadGraph = navCache.roadGraph;
  if (roadGraph.nodes.size === 0) {
    state.vehicles = [];
    state.signals = [];
    state.transitLines = [];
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

  // Target active vehicle pool: moderate, realistic Pilot Neighborhood & city flow
  const roadCount = roadGraph.nodes.size;
  const desiredCount = Math.min(
    26,
    Math.max(4, Math.round((roadCount * 0.22 + citizens.length * 0.1) * timeConfig.trafficIntensity)),
  );

  // Maintain bus line & spawn purposeful vehicles up to desiredCount without overlapping
  stepPublicTransport(state.transitLines, state.vehicles, citizens, navCache);
  dispatchEmergencyIfNeeded(tiles, state.vehicles, state.dispatches, navCache);

  let guard = 0;
  while (state.vehicles.length < desiredCount && guard < 8) {
    guard++;
    const idx = state.spawnCursor++;
    const role = idx % 5 === 0 ? 'cargo' : idx % 11 === 0 ? 'police' : 'commuter';
    const v = spawnPurposefulVehicle(`veh_${idx}`, role, tiles, navCache, idx, state.vehicles);
    if (v) state.vehicles.push(v);
  }
  if (state.vehicles.length > desiredCount + 4) {
    state.vehicles = state.vehicles.filter((v, i) => v.role !== 'commuter' || i < desiredCount);
  }

  reconcileIntersectionReservations(state.reservedIntersections, state.vehicles, state.simTime);

  if (physicalDt <= 0) return;

  // Step each vehicle along its RoadGraph path with signals, intersection reservation, OBB gap, and crosswalk yielding
  const surviving: RoadVehicleSim[] = [];

  for (const v of state.vehicles) {
    const currentRoadKey = tileKey(Math.round(v.x), Math.round(v.z));
    if (!roadGraph.nodes.has(currentRoadKey)) {
      releaseVehicleIntersectionReservations(state.reservedIntersections, v.id);
      continue;
    }

    // Verify current road node or next waypoint is still valid road (never teleport off-road)
    if (!v.path || v.path.length < 2 || v.pathIndex >= v.path.length) {
      if (v.role === 'bus' && v.lineId) {
        const line = state.transitLines.find((l) => l.id === v.lineId);
        if (line && line.stopTileKeys.length >= 2) {
          const curIdx = Math.max(0, line.stopTileKeys.indexOf(v.destTileKey));
          const nextIdx = (curIdx + 1) % line.stopTileKeys.length;
          const nextRoute = navCache.getRoadPath(v.destTileKey, line.stopTileKeys[nextIdx]);
          if (nextRoute.found && nextRoute.points.length >= 2) {
            v.originTileKey = v.destTileKey;
            v.destTileKey = line.stopTileKeys[nextIdx];
            v.path = smoothVehicleCornerPath(nextRoute.points);
            v.pathIndex = 1;
            surviving.push(v);
            continue;
          }
        }
      }

      if (v.role === 'ambulance' || v.role === 'fire' || (v.role === 'police' && v.incidentTileKey)) {
        const disp = state.dispatches.find((d) => d.vehicleId === v.id);
        if (disp && !v.returningToBase) {
          disp.status = 'returning';
          v.returningToBase = true;
          const retRoute = navCache.getRoadPath(v.destTileKey, v.originTileKey);
          if (retRoute.found && retRoute.points.length >= 2) {
            v.destTileKey = v.originTileKey;
            v.path = smoothVehicleCornerPath(retRoute.points);
            v.pathIndex = 1;
            surviving.push(v);
            continue;
          }
        }
        state.dispatches = state.dispatches.filter((d) => d.vehicleId !== v.id);
        releaseVehicleIntersectionReservations(state.reservedIntersections, v.id);
        continue;
      }

      const nextTrip = navCache.getRoadPath(v.destTileKey, v.originTileKey);
      if (nextTrip.found && nextTrip.points.length >= 2) {
        const prevOrigin = v.originTileKey;
        v.originTileKey = v.destTileKey;
        v.destTileKey = prevOrigin;
        v.path = smoothVehicleCornerPath(nextTrip.points);
        v.pathIndex = 1;
        surviving.push(v);
      } else {
        releaseVehicleIntersectionReservations(state.reservedIntersections, v.id);
      }
      continue;
    }

    const wp = v.path[v.pathIndex];
    const wpKey = tileKey(Math.round(wp.x), Math.round(wp.z));
    if (!roadGraph.nodes.has(wpKey)) {
      const reroute = navCache.getRoadPath(currentRoadKey, v.destTileKey);
      if (reroute.found && reroute.points.length >= 2) {
        v.path = smoothVehicleCornerPath(reroute.points);
        v.pathIndex = 1;
      } else {
        v.speed = 0;
        v.braking = true;
        v.stoppedTime += physicalDt;
        if (v.stoppedTime < 4.0) surviving.push(v);
        else releaseVehicleIntersectionReservations(state.reservedIntersections, v.id);
        continue;
      }
    }

    const dx = wp.x - v.x;
    const dz = wp.z - v.z;
    const distToWp = Math.hypot(dx, dz);

    if (distToWp < 0.12) {
      v.pathIndex += 1;
      surviving.push(v);
      continue;
    }

    const dirX = dx / distToWp;
    const dirZ = dz / distToWp;

    // 0. Dynamic intersection reservation: keep current intersection reserved & reserve upcoming intersection before entry
    const curNode = roadGraph.nodes.get(currentRoadKey);
    if (curNode?.isIntersection) {
      tryReserveIntersection(
        state.reservedIntersections,
        currentRoadKey,
        v,
        dirX,
        dirZ,
        roadGraph.nodes,
        state.simTime,
      );
    }

    let mustYieldIntersection = false;
    let upcomingIntKey: string | undefined;
    for (let wi = v.pathIndex; wi < Math.min(v.path.length, v.pathIndex + 4); wi++) {
      const lookWp = v.path[wi];
      const lk = tileKey(Math.round(lookWp.x), Math.round(lookWp.z));
      const ln = roadGraph.nodes.get(lk);
      if (ln?.isIntersection) {
        const distCenter = Math.hypot(ln.x - v.x, ln.z - v.z);
        if (lk !== currentRoadKey && distCenter < 0.94) {
          upcomingIntKey = lk;
          const granted = tryReserveIntersection(
            state.reservedIntersections,
            lk,
            v,
            dirX,
            dirZ,
            roadGraph.nodes,
            state.simTime,
          );
          if (!granted && distCenter > 0.42) {
            mustYieldIntersection = true;
          }
          break;
        }
      }
    }
    releaseVehicleIntersectionReservations(
      state.reservedIntersections,
      v.id,
      curNode?.isIntersection ? currentRoadKey : upcomingIntKey,
    );

    // 1. Check traffic signal ahead (emergencies ignore red with caution)
    let mustStopSignal = false;
    const nextNode = roadGraph.nodes.get(wpKey);
    if (nextNode?.isSignalized && distToWp < 0.72 && distToWp > 0.25 && v.role !== 'ambulance' && v.role !== 'fire') {
      const sig = signalMap.get(wpKey);
      const aspect = getSignalAspectForDirection(sig, dirX, dirZ);
      if (aspect === 'red' || (aspect === 'yellow' && distToWp > 0.42)) {
        mustStopSignal = true;
      }
    }

    // 2. Yield for pedestrians in or entering the forward street corridor ahead
    let mustYieldPed = false;
    for (let i = 0; i < citizens.length; i++) {
      const ped = citizens[i];
      if (ped.insideBuildingId) continue;
      const px = ped.x - v.x;
      const pz = ped.z - v.z;
      const pDist = Math.hypot(px, pz);
      const forwardDot = px * dirX + pz * dirZ;
      const lateralDist = Math.abs(px * dirZ - pz * dirX);
      if (pDist < 0.88 && forwardDot > 0.08 && lateralDist < 0.36) {
        mustYieldPed = true;
        break;
      }
    }

    // 3. Maintain safe OBB SAT following gap & cross-traffic bumper separation
    let mustBrakeAhead = hasForwardVehicleConflict(v, dirX, dirZ, state.vehicles, 0.21);
    if (!mustBrakeAhead) {
      for (let i = 0; i < state.vehicles.length; i++) {
        const other = state.vehicles[i];
        if (other.id === v.id) continue;
        const ox = other.x - v.x;
        const oz = other.z - v.z;
        const oDist = Math.hypot(ox, oz);
        if (oDist < 0.78 && ox * dirX + oz * dirZ > 0.15) {
          const sameHeading = Math.cos(other.yaw - v.yaw) > 0.55;
          if (sameHeading) {
            mustBrakeAhead = true;
            break;
          }
        }
      }
    }

    v.waitingAtSignal = mustStopSignal || mustYieldIntersection;
    v.waitingForCrosswalk = mustYieldPed;
    v.braking = mustStopSignal || mustYieldIntersection || mustYieldPed || mustBrakeAhead;

    const roadLimit = nextNode?.speedLimit ?? WORLD_SCALE.vehicleSpeedsTile.ruaLimit;
    let cornerFactor = 1.0;
    const nextWp = v.path[v.pathIndex + 1];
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

    if (v.speed < 0.02) {
      v.stoppedTime += physicalDt;
    } else {
      v.stoppedTime = 0;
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

    const currentlyOverlapping = wouldVehicleOverlapAny(v, state.vehicles, 0.0, 0.0);
    const candOverlapping = wouldVehicleOverlapAny(
      { ...v, x: candX, z: candZ, yaw: candYaw },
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
      (!currentlyOverlapping && candOverlapping) ||
      (currentlyOverlapping && candOverlapping && minDistCand <= minDistNow + 0.0005)
    ) {
      v.speed = 0;
      v.braking = true;
      v.stoppedTime += physicalDt;
    } else {
      v.x = candX;
      v.z = candZ;
      v.yaw = candYaw;
    }

    surviving.push(v);
  }

  state.vehicles = surviving;
}
