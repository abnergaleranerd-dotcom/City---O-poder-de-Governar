import test from 'node:test';
import assert from 'node:assert/strict';
import type { RoadVehicleSim } from '../src/types/game';
import { SimulationClock, FIXED_SIM_DT, createDefaultTimeConfig } from '../src/simulation/core/simulationClock';
import { buildUrbanWorldRegistry, isCircleBlocked, sweepSegmentCapsule } from '../src/simulation/navigation/worldRegistry';
import { createInitialTiles, createInitialCitizens, createInitialIndicators, createInitialEconomy } from '../src/simulation/cityGenerator';
import { UrbanNavigationCache } from '../src/simulation/navigation/routeCache';
import { createInitialTrafficState, stepTrafficEngine } from '../src/simulation/traffic/trafficEngine';
import { stepCitizenBehaviorAndMotion } from '../src/simulation/agents/citizenStateMachine';
import { canPlaceVehicle, sweepVehicle, vehiclesOverlap } from '../src/simulation/traffic/vehicleCollision';

function vehicle(id: string, x: number, z: number, yaw = 0, role: RoadVehicleSim['role'] = 'commuter'): RoadVehicleSim {
  return { id, role, color: 0, x, z, yaw, prevX: x, prevZ: z, prevYaw: yaw, speed: 0.5,
    maxSpeed: 0.9, originTileKey: '1,1', destTileKey: '1,2', path: [{x,z},{x,z:z+1}], pathIndex: 1,
    waitingAtSignal: false, waitingForCrosswalk: false, braking: false, stoppedTime: 0 };
}

test('Clock provides finite physical time for every fixed movement step', () => {
  for (const speed of [0.5, 1, 8] as const) {
    const step = new SimulationClock().step(0.1, speed, createDefaultTimeConfig());
    const dt = FIXED_SIM_DT * step.physicalScale;
    assert.ok(Number.isFinite(dt) && dt > 0);
    assert.ok(Math.abs(dt * step.fixedSteps - step.physicalDt) < 1e-10);
  }
  assert.equal(new SimulationClock().step(NaN, 1, createDefaultTimeConfig()).physicalDt, 0);
});

test('Destination building walls stay solid in all four rotations, including its front corridor', () => {
  for (const rotation of [0, 1, 2, 3]) {
    const tiles = createInitialTiles();
    const house = tiles.find(t => t.building?.type === 'casa_popular')!;
    assert.ok(house?.building);
    house.building.rotation = rotation;
    const registry = buildUrbanWorldRegistry(tiles);
    const body = registry.objects.find(o => o.kind === 'building' && o.buildingId === house.building!.id)!;
    const opts = { allowedBuildingId: house.building.id };
    const forwardX = Math.sin(body.rotationRad), forwardZ = Math.cos(body.rotationRad);
    const frontX = body.x + forwardX * (body.halfD - 0.03);
    const frontZ = body.z + forwardZ * (body.halfD - 0.03);
    assert.equal(isCircleBlocked(registry, tiles, frontX, frontZ, 0.06, opts).blocked, true);
    const sweep = sweepSegmentCapsule(registry, tiles,
      body.x + forwardX, body.z + forwardZ, body.x - forwardX, body.z - forwardZ, 0.06, opts);
    assert.equal(sweep.hit, true);
    assert.equal(isCircleBlocked(registry, tiles, NaN, body.z, 0.06).blocked, true);
    assert.equal(sweepSegmentCapsule(registry, tiles, body.x, body.z, NaN, body.z, 0.06).hit, true);
  }
});

test('Spawn admission rejects occupied spaces for cars, buses and emergency vehicles', () => {
  for (const role of ['commuter', 'bus', 'fire', 'ambulance', 'cargo'] as const) {
    const parked = vehicle('parked', 10, 10, 0, role);
    assert.equal(canPlaceVehicle(vehicle('new', 10, 10, 0, role), [parked]), false);
    assert.equal(canPlaceVehicle(vehicle('new', 10, 13, 0, role), [parked]), true);
  }
});

test('Swept body prevents a fast car from tunneling through a stopped car or bus', () => {
  for (const role of ['commuter', 'bus'] as const) {
    const stopped = vehicle('stopped', 10, 11, 0, role);
    const moving = vehicle('moving', 10, 9);
    const result = sweepVehicle(moving, 10, 13, 0, [stopped]);
    assert.equal(result.blocked, true);
    assert.ok(result.z < stopped.z);
    assert.equal(vehiclesOverlap({...moving,...result}, stopped), false);
  }
});

test('Perpendicular crossings yield while opposite lanes remain passable', () => {
  const stopped = vehicle('crossing', 10, 10, Math.PI / 2);
  const moving = vehicle('approach', 10, 8);
  const result = sweepVehicle(moving, 10, 12, 0, [stopped]);
  assert.equal(result.blocked, true);
  assert.equal(vehiclesOverlap({...moving,...result}, stopped), false);
  assert.equal(vehiclesOverlap(vehicle('north',10,10),vehicle('south',10,10,Math.PI)),false);
});

test('Real traffic stays finite and separated over repeated spawns and intersection turns', () => {
  const tiles = createInitialTiles();
  const citizens = createInitialCitizens(tiles);
  const cache = new UrbanNavigationCache();
  cache.ensureFresh(tiles, 1);
  const traffic = createInitialTrafficState();
  let moved = false;
  for (let tick = 0; tick < 400; tick++) {
    stepTrafficEngine(traffic, tiles, citizens, cache, 0.05, createDefaultTimeConfig());
    for (let i = 0; i < traffic.vehicles.length; i++) {
      const v = traffic.vehicles[i];
      assert.ok([v.x,v.z,v.yaw,v.speed].every(Number.isFinite));
      moved ||= v.speed > 0.3;
      for (let j = i + 1; j < traffic.vehicles.length; j++) {
        assert.equal(vehiclesOverlap(v,traffic.vehicles[j]),false, `Overlap at tick ${tick}: ${v.id}`);
      }
    }
  }
  assert.ok(traffic.vehicles.length > 0);
  assert.ok(moved, 'Traffic must move, rather than passing by freezing every vehicle');
});

test('Citizen already inside a solid lot recovers even when its lastValid anchor is also inside', () => {
  const tiles = createInitialTiles();
  const citizens = createInitialCitizens(tiles);
  const cache = new UrbanNavigationCache();
  cache.ensureFresh(tiles,1);
  const house = tiles.find(t=>t.building?.type === 'casa_popular')!;
  const c = {...citizens[0], insideBuildingId:null, x:house.x, z:house.z,
    lastValidX:house.x,lastValidZ:house.z};
  stepCitizenBehaviorAndMotion(c,[c],tiles,cache,10,2,0.05,0.001,createDefaultTimeConfig(),
    createInitialIndicators(),createInitialEconomy(),false,false,[]);
  assert.equal(isCircleBlocked(cache.worldRegistry,tiles,c.x,c.z,0.06).blocked,false);
  assert.equal(c.prevX,c.x);
  assert.equal(c.prevZ,c.z);
});

test('Solid walls still allow a citizen to reach work through the exterior entrance', () => {
  const tiles = createInitialTiles();
  const citizens = createInitialCitizens(tiles);
  const cache = new UrbanNavigationCache();
  cache.ensureFresh(tiles,1);
  const home = tiles.find(t=>t.building?.type === 'casa_popular')!;
  const work = tiles.find(t=>t.building?.type === 'padaria')!;
  const start = cache.pedestrianGraph.buildingEntranceNode.get(home.building!.id)!;
  const end = cache.pedestrianGraph.buildingEntranceNode.get(work.building!.id)!;
  const route = cache.getPedestrianPath(start,end);
  assert.ok(route.found);
  const c = {...citizens[0], insideBuildingId:null, targetBuildingId:work.building!.id,
    employedAtId:work.building!.id, x:route.points[0].x,z:route.points[0].z,
    path:route.points,pathIndex:1,decisionCooldown:999,activityUntilHour:0,benchPhase:null,
    intent:'work' as const};
  for (let i=0;i<4000 && c.insideBuildingId!==work.building!.id;i++) {
    stepCitizenBehaviorAndMotion(c,[c],tiles,cache,10,2,0.05,0.001,createDefaultTimeConfig(),
      createInitialIndicators(),createInitialEconomy(),false,false,[]);
    if (!c.insideBuildingId) assert.equal(isCircleBlocked(cache.worldRegistry,tiles,c.x,c.z,0.06).blocked,false);
  }
  assert.equal(c.insideBuildingId,work.building!.id);
});
