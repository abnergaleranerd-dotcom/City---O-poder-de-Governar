import { CitizenAgent, RoadVehicleSim, TileData } from '../../types/game';
import { WORLD_SCALE } from '../worldScale';
import { tileKey } from './obstacleSystem';
import { buildPedestrianGraph, PedestrianGraph } from './pedestrianGraph';
import { buildRoadGraph, RoadGraph } from './roadGraph';
import { smoothVehicleCornerPath } from './spatialSafety';
import { findPedestrianPath, findRoadPath, PathResult } from './pathfinding';
import {
  buildUrbanWorldRegistry,
  reconcileInteractionSpotReservations,
  sweepSegmentCapsule,
  UrbanWorldRegistry,
} from './worldRegistry';

const MAX_CACHED_ROUTES = 1200;

/**
 * Holds compiled UrbanWorldRegistry, PedestrianGraph & RoadGraph alongside an LRU path cache.
 * Automatically rebuilds, reconciles InteractionSpots, and invalidates broken routes on grid changes.
 */
export class UrbanNavigationCache {
  public builtVersion = -1;
  public worldRegistry: UrbanWorldRegistry = {
    objects: [],
    spatialBuckets: new Map(),
    interactionSpots: [],
    spotById: new Map(),
    spotsByBuildingId: new Map(),
    doorCorridorsByBuildingId: new Map(),
    collisionHits: 0,
    recentCollisions: [],
  };
  public pedestrianGraph: PedestrianGraph = {
    nodes: new Map(),
    buildingEntranceNode: new Map(),
    tileNodes: new Map(),
    crosswalkSegments: [],
  };
  public roadGraph: RoadGraph = {
    nodes: new Map(),
    signalCandidates: [],
    allRoadTileKeys: [],
  };

  private pedRouteCache = new Map<string, PathResult>();
  private roadRouteCache = new Map<string, PathResult>();

  public ensureFresh(
    tiles: TileData[],
    version: number,
    citizens?: CitizenAgent[],
    vehicles?: RoadVehicleSim[],
  ): boolean {
    if (this.builtVersion === version && this.pedestrianGraph.nodes.size > 0) return false;
    this.worldRegistry = buildUrbanWorldRegistry(tiles);
    this.pedestrianGraph = buildPedestrianGraph(tiles, this.worldRegistry);
    this.roadGraph = buildRoadGraph(tiles);
    this.pedRouteCache.clear();
    this.roadRouteCache.clear();
    this.builtVersion = version;

    if (citizens) {
      reconcileInteractionSpotReservations(this.worldRegistry, citizens);
      this.invalidateBrokenCitizenRoutes(tiles, citizens);
    }
    if (vehicles) {
      this.invalidateBrokenVehicleRoutes(vehicles);
    }
    return true;
  }

  public invalidateBrokenCitizenRoutes(tiles: TileData[], citizens: CitizenAgent[]): void {
    const r = WORLD_SCALE.pedestrianRadiusTile * 0.85;
    for (const c of citizens) {
      if (!c.path || c.path.length === 0 || c.pathIndex === undefined || c.pathIndex >= c.path.length) {
        continue;
      }
      if (c.targetBuildingId && !this.pedestrianGraph.buildingEntranceNode.has(c.targetBuildingId)) {
        c.path = [];
        c.pathIndex = 0;
        c.targetBuildingId = null;
        c.decisionCooldown = 0;
        continue;
      }
      let prevX = c.x;
      let prevZ = c.z;
      let broken = false;
      for (let i = c.pathIndex; i < c.path.length; i++) {
        const wp = c.path[i];
        const isLast = i === c.path.length - 1;
        const swept = sweepSegmentCapsule(this.worldRegistry, tiles, prevX, prevZ, wp.x, wp.z, r, {
          allowedBuildingId: isLast ? c.targetBuildingId : null,
          allowedSpotId: isLast ? c.occupiedSpotId : null,
        });
        if (swept.hit) {
          broken = true;
          break;
        }
        prevX = wp.x;
        prevZ = wp.z;
      }
      if (broken) {
        c.path = [];
        c.pathIndex = 0;
        c.decisionCooldown = 0;
      }
    }
  }

  public invalidateBrokenVehicleRoutes(vehicles: RoadVehicleSim[]): void {
    for (const vehicle of vehicles) {
      const currentKey = tileKey(Math.round(vehicle.x), Math.round(vehicle.z));
      const remaining = vehicle.path.slice(vehicle.pathIndex);
      const broken = !this.roadGraph.nodes.has(currentKey) || remaining.some(point =>
        !this.roadGraph.nodes.has(tileKey(Math.round(point.x), Math.round(point.z))));
      if (vehicle.routeBlocked || broken) this.replanVehicleRoute(vehicle);
    }
  }

  public replanVehicleRoute(vehicle: RoadVehicleSim, avoidFirstNeighbor?: string): boolean {
    const currentKey = tileKey(Math.round(vehicle.x), Math.round(vehicle.z));
    const route = this.getRoadPath(currentKey, vehicle.destTileKey, avoidFirstNeighbor);
    if (!route.found) {
      if (avoidFirstNeighbor === undefined) vehicle.routeBlocked = true;
      return false;
    }
    if (avoidFirstNeighbor !== undefined && route.points.length > 1) {
      const firstExit = route.points[1];
      const direction = (firstExit.x - vehicle.x) * Math.sin(vehicle.yaw) +
        (firstExit.z - vehicle.z) * Math.cos(vehicle.yaw);
      if (direction < -0.15) return false;
    }
    vehicle.path = smoothVehicleCornerPath(route.points, vehicle.role);
    vehicle.pathIndex = vehicle.path.length === 1 ? 0 : 1;
    vehicle.routeBlocked = false;
    vehicle.stoppedTime = 0;
    return true;
  }

  public get cacheCount(): number {
    return this.pedRouteCache.size + this.roadRouteCache.size;
  }

  public getPedestrianPath(startNodeId: string, goalNodeId: string): PathResult {
    const key = `${startNodeId}->${goalNodeId}`;
    const hit = this.pedRouteCache.get(key);
    if (hit) {
      this.pedRouteCache.delete(key);
      this.pedRouteCache.set(key, hit);
      return hit;
    }
    const res = findPedestrianPath(this.pedestrianGraph, startNodeId, goalNodeId);
    if (this.pedRouteCache.size >= MAX_CACHED_ROUTES) {
      const oldest = this.pedRouteCache.keys().next().value;
      if (oldest) this.pedRouteCache.delete(oldest);
    }
    this.pedRouteCache.set(key, res);
    return res;
  }

  public getRoadPath(startTileKey: string, goalTileKey: string, avoidFirstNeighbor?: string): PathResult {
    const key = `${startTileKey}->${goalTileKey}:${avoidFirstNeighbor ?? ''}`;
    const hit = this.roadRouteCache.get(key);
    if (hit) {
      this.roadRouteCache.delete(key);
      this.roadRouteCache.set(key, hit);
      return hit;
    }
    const res = findRoadPath(this.roadGraph, startTileKey, goalTileKey, undefined, avoidFirstNeighbor);
    if (this.roadRouteCache.size >= MAX_CACHED_ROUTES) {
      const oldest = this.roadRouteCache.keys().next().value;
      if (oldest) this.roadRouteCache.delete(oldest);
    }
    this.roadRouteCache.set(key, res);
    return res;
  }
}
