import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildFreshCityState,
  evaluateBuildPlacement,
  hydrateFromSnapshot,
  useGameStore,
  validateMovePlacement,
} from '../src/store/useGameStore';
import { getTile } from '../src/simulation/tickEngine';
import { UrbanNavigationCache } from '../src/simulation/navigation/routeCache';
import { findNearestPedestrianNode } from '../src/simulation/navigation/pedestrianGraph';
import fs from 'node:fs';
import path from 'node:path';
import {
  computeBuildingAccess,
  isPointBlockedForPedestrian,
  tileKey,
} from '../src/simulation/navigation/obstacleSystem';
import {
  buildUrbanWorldRegistry,
  findAvailableInteractionSpot,
  isCircleBlocked,
  reconcileInteractionSpotReservations,
  reserveInteractionSpot,
  sweepSegmentCapsule,
} from '../src/simulation/navigation/worldRegistry';
import { computeSpatialAudioMix } from '../src/audio/ambientAudio';
import {
  canCategoriesCollide,
  doesTreeBlockAtHeight,
  getVehicleObb,
  scanWorldPhysicalOverlaps,
  smoothVehicleCornerPath,
  testObbOverlap,
  tryReserveIntersection,
} from '../src/simulation/navigation/spatialSafety';
import {
  WORLD_SCALE,
  getCitizenHeightWorld,
  getHumanSpeedMps,
} from '../src/simulation/worldScale';
import { reconcileHouseholds, getResidenceCapacity } from '../src/simulation/agents/householdEngine';
import { reconcileWorkplaces, getWorkplaceSlotCapacity } from '../src/simulation/agents/employmentEngine';
import {
  normalizeCitizensForLivingWorld,
  stepCitizenEcosystem,
  stepSocialInteractions,
} from '../src/simulation/agents/citizenEngine';
import { buildCitizenAppearance, recordCitizenLifeEvent } from '../src/simulation/agents/citizenHistory';
import { stepCitizenBehaviorAndMotion } from '../src/simulation/agents/citizenStateMachine';
import {
  createInitialTrafficState,
  stepTrafficEngine,
} from '../src/simulation/traffic/trafficEngine';
import {
  SimulationClock,
  createDefaultTimeConfig,
} from '../src/simulation/core/simulationClock';
import {
  CityAssetManager,
  LOCAL_ASSET_MANIFEST,
} from '../src/engine/assetLoader';
import * as THREE from 'three';
import { BUILDING_CATALOG, CitizenAgent } from '../src/types/game';

function resetStore() {
  useGameStore.getState().startNewCity('Aurora Viva', 'Prefeito Teste');
}

test('1. A* PedestrianGraph evita água e prédios sólidos no caminho entre residência e trabalho', () => {
  const fresh = buildFreshCityState('Teste A*', 'Prefeito');
  const cache = new UrbanNavigationCache();
  cache.ensureFresh(fresh.tiles, 1);

  assert.ok(cache.pedestrianGraph.nodes.size > 50, 'PedestrianGraph deve possuir nós de calçada');
  assert.ok(cache.roadGraph.nodes.size > 10, 'RoadGraph deve possuir nós viários');

  const residence = fresh.tiles.find(
    (t) => t.building && (t.building.type === 'casa_popular' || t.building.type === 'casa_media'),
  );
  const workplace = fresh.tiles.find(
    (t) => t.building && (t.building.type === 'padaria' || t.building.type === 'prefeitura'),
  );
  assert.ok(residence?.building && workplace?.building);

  const startId = cache.pedestrianGraph.buildingEntranceNode.get(residence.building.id)!;
  const goalId = cache.pedestrianGraph.buildingEntranceNode.get(workplace.building.id)!;
  assert.ok(startId && goalId);

  const route = cache.getPedestrianPath(startId, goalId);
  assert.equal(route.found, true);
  assert.ok(route.points.length >= 2);

  for (const pt of route.points) {
    assert.equal(
      isPointBlockedForPedestrian(fresh.tiles, pt.x, pt.z),
      false,
      `Ponto (${pt.x.toFixed(2)}, ${pt.z.toFixed(2)}) não pode atravessar água ou prédio sólido`,
    );
  }
});

test('2. Demolir via intermediária força recálculo de rota ou WaitingForPath sem teleporte', () => {
  const fresh = buildFreshCityState('Teste Rota', 'Prefeito');
  const cache = new UrbanNavigationCache();
  cache.ensureFresh(fresh.tiles, 1);

  const citizen: CitizenAgent = {
    ...fresh.citizens[0],
    insideBuildingId: null,
    behaviorState: 'WalkingToDestination',
    movementState: 'walking',
  };
  const startNode = findNearestPedestrianNode(cache.pedestrianGraph, citizen.x, citizen.z, 3)!;
  citizen.x = startNode.x;
  citizen.z = startNode.z;

  // Find another road tile far from startNode and path to it
  const roadTiles = fresh.tiles.filter((t) => t.road !== 'none');
  const destRoad = roadTiles[roadTiles.length - 1];
  const destNode = findNearestPedestrianNode(cache.pedestrianGraph, destRoad.x, destRoad.z, 2)!;
  const pathRes = cache.getPedestrianPath(startNode.id, destNode.id);
  assert.equal(pathRes.found, true);
  assert.ok(pathRes.points.length > 4);

  citizen.path = pathRes.points;
  citizen.pathIndex = 1;

  // Turn an upcoming road tile along the path into a solid building and water barrier
  const midPt = pathRes.points[Math.min(2, pathRes.points.length - 1)];
  const midTile = getTile(fresh.tiles, Math.round(midPt.x), Math.round(midPt.z));
  assert.ok(midTile);
  midTile.road = 'none';
  midTile.terrain = 'waterfront';

  // Rebuild navigation cache after grid change
  cache.ensureFresh(fresh.tiles, 2);
  const xBefore = citizen.x;
  const zBefore = citizen.z;

  stepCitizenEcosystem({
    tiles: fresh.tiles,
    citizens: [citizen],
    households: fresh.households,
    workplaces: fresh.workplaces,
    navCache: cache,
    hourOfDay: 10,
    day: 2,
    year: 1,
    physicalDt: 0.1,
    calendarHoursDelta: 0.01,
    timeConfig: createDefaultTimeConfig(),
    indicators: fresh.indicators,
    economy: fresh.economy,
    batchCursor: 0,
    runNeedsAndStructure: false,
  });

  // Citizen must NOT teleport to destination
  const jumpedDist = Math.hypot(citizen.x - xBefore, citizen.z - zBefore);
  assert.ok(jumpedDist < 1.0, `Cidadão não deve teleportar após bloqueio (deslocou ${jumpedDist})`);
});

test('3. Entrada e saída de edifícios oculta NPC dentro do prédio (occupantIds) e respeita permanência', () => {
  const fresh = buildFreshCityState('Teste Entrada', 'Prefeito');
  const cache = new UrbanNavigationCache();
  cache.ensureFresh(fresh.tiles, 1);

  const workTile = fresh.tiles.find((t) => t.building?.type === 'padaria')!;
  const workplace = workTile.building!;
  const access = computeBuildingAccess(fresh.tiles, workTile);
  const c: CitizenAgent = {
    ...fresh.citizens[0],
    employedAtId: workplace.id,
    employedAtName: 'Padaria',
    scheduleProfile: 'clt',
    staggerMinutes: 0,
    insideBuildingId: null,
    x: access.sidewalkPoint.x,
    z: access.sidewalkPoint.z,
    lastValidX: access.sidewalkPoint.x,
    lastValidZ: access.sidewalkPoint.z,
    path: [{ x: access.entrancePoint.x, z: access.entrancePoint.z }],
    pathIndex: 0,
    targetBuildingId: workplace.id,
    behaviorState: 'WalkingToDestination',
    intent: 'work',
    activityUntilHour: 0,
    activityMinDurationHours: 2.0,
    decisionCooldown: 5,
  };

  // Walk from sidewalk into front door entrance along realistic human pace
  for (let i = 0; i < 20 && !c.insideBuildingId; i++) {
    stepCitizenEcosystem({
      tiles: fresh.tiles,
      citizens: [c],
      households: [],
      workplaces: [],
      navCache: cache,
      hourOfDay: 9.5 + i * 0.005,
      day: 2,
      year: 1,
      physicalDt: 0.25,
      calendarHoursDelta: 0.005,
      timeConfig: createDefaultTimeConfig(),
      indicators: fresh.indicators,
      economy: fresh.economy,
      batchCursor: 0,
      runNeedsAndStructure: i === 0,
    });
  }

  assert.equal(c.insideBuildingId, workplace.id);
  assert.ok(workTile.building!.occupantIds?.includes(c.id));
  assert.ok((c.activityUntilHour ?? 0) > 1.0, 'Deve manter janela de permanência mínima');

  // Remain inside on subsequent short ticks
  stepCitizenEcosystem({
    tiles: fresh.tiles,
    citizens: [c],
    households: [],
    workplaces: [],
    navCache: cache,
    hourOfDay: 9.6,
    day: 2,
    year: 1,
    physicalDt: 0.25,
    calendarHoursDelta: 0.05,
    timeConfig: createDefaultTimeConfig(),
    indicators: fresh.indicators,
    economy: fresh.economy,
    batchCursor: 0,
    runNeedsAndStructure: false,
  });
  assert.equal(c.insideBuildingId, workplace.id);
});

test('4. reconcileHouseholds respeita capacidade residencial estrita e desvincula após demolição', () => {
  const fresh = buildFreshCityState('Teste Residência', 'Prefeito');
  // Keep only ONE casa_popular
  let keptHouseId = '';
  let keptHouseTile = fresh.tiles[0];
  for (const t of fresh.tiles) {
    if (t.building && getResidenceCapacity(t) > 0) {
      if (!keptHouseId) {
        keptHouseId = t.building.id;
        keptHouseTile = t;
      } else {
        t.building = null;
      }
    }
  }
  const cap = getResidenceCapacity(keptHouseTile);
  assert.ok(cap > 0);

  const households = reconcileHouseholds(fresh.tiles, fresh.citizens, []);
  const housedCount = fresh.citizens.filter((c) => c.residenceBuildingId === keptHouseId).length;
  assert.ok(housedCount <= cap, `Moradores (${housedCount}) não podem exceder capacidade (${cap})`);
  assert.ok(households.every((h) => h.memberIds.length <= 3));

  // Demolish the last house -> all citizens must be cleanly unlinked
  keptHouseTile.building = null;
  const afterDemolish = reconcileHouseholds(fresh.tiles, fresh.citizens, households);
  assert.equal(afterDemolish.length, 0);
  assert.equal(fresh.citizens.every((c) => c.residenceBuildingId === null && c.homeTileKey === null), true);
});

test('5. reconcileWorkplaces limita trabalhadores às vagas reais e demite ao demolir empresa', () => {
  const fresh = buildFreshCityState('Teste Empregos', 'Prefeito');
  let keptWpId = '';
  let keptWpTile = fresh.tiles[0];
  for (const t of fresh.tiles) {
    if (t.building && getWorkplaceSlotCapacity(t) > 0) {
      if (!keptWpId) {
        keptWpId = t.building.id;
        keptWpTile = t;
      } else {
        t.building = null;
      }
    }
  }
  const cap = getWorkplaceSlotCapacity(keptWpTile);
  assert.ok(cap > 0);

  const workplaces = reconcileWorkplaces(fresh.tiles, fresh.citizens);
  assert.equal(workplaces.length, 1);
  assert.ok(workplaces[0].workerIds.length <= cap);
  const employedCount = fresh.citizens.filter((c) => c.employedAtId === keptWpId).length;
  assert.equal(employedCount, workplaces[0].workerIds.length);

  // Demolish workplace -> all workers must become unemployed cleanly
  keptWpTile.building = null;
  const afterDemolish = reconcileWorkplaces(fresh.tiles, fresh.citizens);
  assert.equal(afterDemolish.length, 0);
  assert.equal(fresh.citizens.every((c) => c.employedAtId === null && c.income === 0), true);
});

test('6. TrafficEngine mantém veículos nas vias, alterna semáforos, freia no vermelho e evita teleporte', () => {
  const fresh = buildFreshCityState('Teste Trânsito', 'Prefeito');
  const cache = new UrbanNavigationCache();
  cache.ensureFresh(fresh.tiles, 1);
  const traffic = createInitialTrafficState();
  const cfg = createDefaultTimeConfig();

  // Warm up traffic spawning
  for (let i = 0; i < 6; i++) {
    stepTrafficEngine(traffic, fresh.tiles, fresh.citizens, cache, 0.25, cfg);
  }
  assert.ok(traffic.vehicles.length >= 4, 'Deve gerar frota de veículos com origem/destino');
  assert.ok(traffic.signals.length >= 1, 'Deve detectar cruzamentos semaforizados');

  // Verify vehicles are on/near valid road tiles and signals change phases over time
  const initialPhase = traffic.signals[0].phase;
  let phaseChanged = false;
  for (let i = 0; i < 60; i++) {
    stepTrafficEngine(traffic, fresh.tiles, fresh.citizens, cache, 0.25, cfg);
    if (traffic.signals[0]?.phase !== initialPhase) {
      phaseChanged = true;
    }
  }
  assert.equal(phaseChanged, true, 'Semáforos devem alternar de fase com o tempo');

  for (const v of traffic.vehicles) {
    assert.ok(Number.isFinite(v.x) && Number.isFinite(v.z));
    assert.ok(v.originTileKey.includes(',') && v.destTileKey.includes(','));
    const curKey = tileKey(Math.round(v.x), Math.round(v.z));
    assert.ok(cache.roadGraph.nodes.has(curKey), `Veículo ${v.id} deve permanecer sobre via (${curKey})`);
  }

  // Demolish road under first vehicle -> safely despawns/reroutes without teleporting off-road
  const v0 = traffic.vehicles[0];
  const v0Tile = getTile(fresh.tiles, Math.round(v0.x), Math.round(v0.z))!;
  v0Tile.road = 'none';
  cache.ensureFresh(fresh.tiles, 2);
  stepTrafficEngine(traffic, fresh.tiles, fresh.citizens, cache, 0.1, cfg);
  for (const v of traffic.vehicles) {
    const k = tileKey(Math.round(v.x), Math.round(v.z));
    assert.ok(cache.roadGraph.nodes.has(k), 'Nenhum veículo deve permanecer em tile sem via');
  }
});

test('7. Velocidade 0 (Pausa) congela tempo, cidadãos e veículos completamente', () => {
  resetStore();
  useGameStore.getState().setSpeed(1);
  useGameStore.getState().advanceSimulation(0.2);

  useGameStore.getState().setSpeed(0);
  const before = useGameStore.getState();
  const h0 = before.hourOfDay;
  const d0 = before.day;
  const citizensBefore = before.citizens.map((c) => ({ id: c.id, x: c.x, z: c.z }));
  const vehiclesBefore = before.vehicles.map((v) => ({ id: v.id, x: v.x, z: v.z }));

  useGameStore.getState().advanceSimulation(2.0);
  const after = useGameStore.getState();

  assert.equal(after.hourOfDay, h0);
  assert.equal(after.day, d0);
  assert.deepEqual(
    after.citizens.map((c) => ({ id: c.id, x: c.x, z: c.z })),
    citizensBefore,
  );
  assert.deepEqual(
    after.vehicles.map((v) => ({ id: v.id, x: v.x, z: v.z })),
    vehiclesBefore,
  );
});

test('8. Fixed-timestep mantém consistência temporal entre 30 FPS e 60 FPS', () => {
  resetStore();
  useGameStore.getState().setTimeConfig({ secondsPerDay: 180 });
  useGameStore.getState().setSpeed(1);
  useGameStore.setState({ hourOfDay: 8.0, day: 1, dayAccumulator: 0 });

  // Simulate 3 seconds at 30 FPS (90 frames of 1/30)
  for (let i = 0; i < 90; i++) {
    useGameStore.getState().advanceSimulation(1 / 30);
  }
  const hour30 = useGameStore.getState().hourOfDay;

  resetStore();
  useGameStore.getState().setTimeConfig({ secondsPerDay: 180 });
  useGameStore.getState().setSpeed(1);
  useGameStore.setState({ hourOfDay: 8.0, day: 1, dayAccumulator: 0 });

  // Simulate 3 seconds at 60 FPS (180 frames of 1/60)
  for (let i = 0; i < 180; i++) {
    useGameStore.getState().advanceSimulation(1 / 60);
  }
  const hour60 = useGameStore.getState().hourOfDay;

  assert.ok(
    Math.abs(hour30 - hour60) < 0.05,
    `Relógio a 30 FPS (${hour30}) e 60 FPS (${hour60}) deve permanecer consistente`,
  );
});

test('9. Padrão temporal de 180s/dia, presets e avanços rápidos (+1d / fim de mês) funcionam', () => {
  resetStore();
  const s0 = useGameStore.getState();
  assert.equal(s0.timeConfig.secondsPerDay, 180);
  assert.equal(s0.timeConfig.preset, 'balanced');

  s0.setTimePreset('relaxed');
  assert.equal(useGameStore.getState().timeConfig.secondsPerDay, 300);

  s0.setTimePreset('strategic');
  assert.equal(useGameStore.getState().timeConfig.secondsPerDay, 60);

  // Advance +1d
  const dBefore = useGameStore.getState().day;
  useGameStore.getState().advanceToNextDay();
  assert.equal(useGameStore.getState().day, dBefore + 1);
  assert.equal(useGameStore.getState().hourOfDay, 7.0);

  // Advance to month end
  const mBefore = useGameStore.getState().month;
  useGameStore.getState().advanceToMonthEnd();
  assert.equal(useGameStore.getState().day, 1);
  assert.equal(useGameStore.getState().month, mBefore + 1);
});

test('10. Retrocompatibilidade: hydrateFromSnapshot aceita saves legados v2 sem campos do Mundo Vivo', () => {
  resetStore();
  const v3Snap = useGameStore.getState().exportSnapshot();

  // Strip v3 Living World fields to simulate an older v2 save
  const legacyTiles = (v3Snap.tiles as Record<string, unknown>[]).map((t) => {
    const copy = { ...t };
    delete copy.zone;
    delete copy.busStop;
    if (copy.building && typeof copy.building === 'object') {
      const b = { ...(copy.building as Record<string, unknown>) };
      delete b.constructionStage;
      delete b.constructionProgress;
      delete b.occupantIds;
      delete b.entranceTile;
      delete b.variantSeed;
      delete b.zone;
      copy.building = b;
    }
    return copy;
  });

  const legacyCitizens = (v3Snap.citizens as Record<string, unknown>[]).map((c) => {
    const copy = { ...c };
    delete copy.personality;
    delete copy.scheduleProfile;
    delete copy.behaviorState;
    delete copy.animState;
    delete copy.insideBuildingId;
    delete copy.birthDay;
    delete copy.birthYear;
    delete copy.history;
    return copy;
  });

  const legacySnapshot: Record<string, unknown> = {
    version: 2,
    cityName: v3Snap.cityName,
    day: v3Snap.day,
    month: v3Snap.month,
    year: v3Snap.year,
    hourOfDay: v3Snap.hourOfDay,
    speed: 2,
    developmentLevel: v3Snap.developmentLevel,
    hadDebtBefore: false,
    tiles: legacyTiles,
    citizens: legacyCitizens,
    economy: v3Snap.economy,
    indicators: v3Snap.indicators,
    politics: v3Snap.politics,
    news: v3Snap.news,
    achievements: v3Snap.achievements,
    decisionLogs: v3Snap.decisionLogs,
    activeEvent: null,
  };

  const hydrated = hydrateFromSnapshot(legacySnapshot);
  assert.ok(hydrated, 'Snapshot legado v2 deve ser restaurado sem falhas');
  assert.equal(hydrated.timeConfig.secondsPerDay, 180);
  assert.ok(hydrated.households.length >= 1, 'Households devem ser reconstruídos no hydrate');
  assert.ok(hydrated.citizens.every((c) => Boolean(c.personality && c.scheduleProfile)));
});

test('11. SweepSegmentCapsule garante trajeto casa-trabalho sem atravessar muros, árvores, postes ou prédios', () => {
  const fresh = buildFreshCityState('Teste Colisão Contínua', 'Prefeito');
  const cache = new UrbanNavigationCache();
  cache.ensureFresh(fresh.tiles, 1);

  const residence = fresh.tiles.find((t) => t.building?.type === 'casa_popular')!;
  const workplace = fresh.tiles.find((t) => t.building?.type === 'padaria')!;
  const startId = cache.pedestrianGraph.buildingEntranceNode.get(residence.building!.id)!;
  const goalId = cache.pedestrianGraph.buildingEntranceNode.get(workplace.building!.id)!;
  const route = cache.getPedestrianPath(startId, goalId);
  assert.equal(route.found, true);
  assert.ok(route.points.length >= 2);

  for (let i = 0; i < route.points.length - 1; i++) {
    const a = route.points[i];
    const b = route.points[i + 1];
    const swept = sweepSegmentCapsule(
      cache.worldRegistry,
      fresh.tiles,
      a.x,
      a.z,
      b.x,
      b.z,
      WORLD_SCALE.pedestrianRadiusTile * 0.85,
      {
        allowedBuildingId: i === 0 ? residence.building!.id : workplace.building!.id,
      },
    );
    assert.equal(
      swept.hit,
      false,
      `Segmento ${i} (${a.x.toFixed(2)},${a.z.toFixed(2)})->(${b.x.toFixed(2)},${b.z.toFixed(2)}) colidiu com ${swept.hitObjectId} (${swept.reason})`,
    );
  }

  // Verify back/side wall blocking: even with allowedBuildingId, back wall entry MUST be blocked
  const workAccess = computeBuildingAccess(fresh.tiles, workplace);
  const backDirX = workplace.x - workAccess.entrancePoint.x;
  const backDirZ = workplace.z - workAccess.entrancePoint.z;
  const backLen = Math.hypot(backDirX, backDirZ) || 1;
  const backX = workplace.x + (backDirX / backLen) * 0.42;
  const backZ = workplace.z + (backDirZ / backLen) * 0.42;
  const backWallSweep = sweepSegmentCapsule(
    cache.worldRegistry,
    fresh.tiles,
    backX,
    backZ,
    workplace.x,
    workplace.z,
    WORLD_SCALE.pedestrianRadiusTile * 0.85,
    { allowedBuildingId: workplace.building!.id },
  );
  assert.equal(
    backWallSweep.hit,
    true,
    'Entrada pelas costas do edifício deve continuar bloqueada mesmo com allowedBuildingId',
  );
});

test('12. Dois pedestres em sentido oposto mantêm separação e não se atravessam', () => {
  const fresh = buildFreshCityState('Teste Separação NPCs', 'Prefeito');
  const cache = new UrbanNavigationCache();
  cache.ensureFresh(fresh.tiles, 1);
  const cfg = createDefaultTimeConfig();

  // Clear avenue sidewalk stretch along z=11 (x=9 -> x=13)
  const a: CitizenAgent = {
    ...fresh.citizens[0],
    id: 'ped_sep_a',
    insideBuildingId: null,
    x: 10.0,
    z: 11 + WORLD_SCALE.sidewalkWalkableOffsetTile,
    lastValidX: 10.0,
    lastValidZ: 11 + WORLD_SCALE.sidewalkWalkableOffsetTile,
    path: [{ x: 11.2, z: 11 + WORLD_SCALE.sidewalkWalkableOffsetTile }],
    pathIndex: 0,
    behaviorState: 'WalkingToDestination',
    movementState: 'walking',
    animState: 'Walk',
    currentSpeed: 0.18,
    decisionCooldown: 5,
    activityUntilHour: 0,
  };
  const b: CitizenAgent = {
    ...fresh.citizens[1],
    id: 'ped_sep_b',
    insideBuildingId: null,
    x: 10.42,
    z: 11 + WORLD_SCALE.sidewalkWalkableOffsetTile,
    lastValidX: 10.42,
    lastValidZ: 11 + WORLD_SCALE.sidewalkWalkableOffsetTile,
    path: [{ x: 9.2, z: 11 + WORLD_SCALE.sidewalkWalkableOffsetTile }],
    pathIndex: 0,
    behaviorState: 'WalkingToDestination',
    movementState: 'walking',
    animState: 'Walk',
    currentSpeed: 0.18,
    decisionCooldown: 5,
    activityUntilHour: 0,
  };

  let minSeparation = Infinity;
  for (let step = 0; step < 30; step++) {
    stepCitizenBehaviorAndMotion(
      a,
      [a, b],
      fresh.tiles,
      cache,
      10,
      2,
      0.08,
      0.002,
      cfg,
      fresh.indicators,
      fresh.economy,
      false,
      false,
      [],
    );
    stepCitizenBehaviorAndMotion(
      b,
      [a, b],
      fresh.tiles,
      cache,
      10,
      2,
      0.08,
      0.002,
      cfg,
      fresh.indicators,
      fresh.economy,
      false,
      false,
      [],
    );
    const sep = Math.hypot(a.x - b.x, a.z - b.z);
    if (sep < minSeparation) minSeparation = sep;
  }

  assert.ok(
    minSeparation >= 0.08,
    `Pedestres devem manter separação mínima sem sobreposição severa (mínimo observado: ${minSeparation.toFixed(3)})`,
  );
});

test('13. Banco de praça usa InteractionSpot exclusivo e ativa animação Sit ao sentar', () => {
  const fresh = buildFreshCityState('Teste Banco Praça', 'Prefeito');
  const cache = new UrbanNavigationCache();
  cache.ensureFresh(fresh.tiles, 1);
  const cfg = createDefaultTimeConfig();

  const pracaTile = fresh.tiles.find((t) => t.building?.type === 'praca')!;
  const pracaId = pracaTile.building!.id;
  const spot1 = findAvailableInteractionSpot(cache.worldRegistry, pracaId, 'seat', 'cit_bench_1')!;
  assert.ok(spot1, 'Praça deve possuir assentos registrados');
  assert.equal(reserveInteractionSpot(cache.worldRegistry, spot1.id, 'cit_bench_1'), true);
  // Second citizen cannot steal the exact same reserved seat
  const spot2 = findAvailableInteractionSpot(cache.worldRegistry, pracaId, 'seat', 'cit_bench_2')!;
  assert.ok(spot2 && spot2.id !== spot1.id, 'Segundo cidadão deve receber outro banco livre');

  const sitter: CitizenAgent = {
    ...fresh.citizens[0],
    id: 'cit_bench_1',
    insideBuildingId: null,
    targetBuildingId: pracaId,
    occupiedSpotId: spot1.id,
    sittingYaw: spot1.yaw,
    intent: 'socialize',
    activityMinDurationHours: 1.2,
    x: spot1.approachX,
    z: spot1.approachZ,
    lastValidX: spot1.approachX,
    lastValidZ: spot1.approachZ,
    path: [{ x: spot1.approachX, z: spot1.approachZ }],
    pathIndex: 0,
    behaviorState: 'WalkingToDestination',
    movementState: 'walking',
    animState: 'Walk',
    currentSpeed: 0.14,
    decisionCooldown: 5,
  };

  // Progress smoothly through Bench FSM: WalkSlow (approaching) -> Idle (turning) -> Sit
  for (let step = 0; step < 30 && sitter.benchPhase !== 'sitting'; step++) {
    stepCitizenBehaviorAndMotion(
      sitter,
      [sitter],
      fresh.tiles,
      cache,
      15,
      2,
      0.1,
      0.002,
      cfg,
      fresh.indicators,
      fresh.economy,
      false,
      false,
      [],
    );
  }

  assert.equal(sitter.benchPhase, 'sitting');
  assert.equal(sitter.animState, 'Sit');
  assert.equal(sitter.insideBuildingId, null);
  assert.equal(sitter.movementState, 'stopped');
  assert.ok(Math.hypot(sitter.x - spot1.x, sitter.z - spot1.z) < 0.05);

  // Expire sitting duration -> transitions cleanly to StandUp -> releases InteractionSpot
  sitter.activityUntilHour = 0.01;
  let sawStandUp = false;
  for (let step = 0; step < 12 && sitter.occupiedSpotId !== null; step++) {
    stepCitizenBehaviorAndMotion(
      sitter,
      [sitter],
      fresh.tiles,
      cache,
      16,
      2,
      0.1,
      0.01,
      cfg,
      fresh.indicators,
      fresh.economy,
      false,
      false,
      [],
    );
    if ((sitter.animState as string) === 'StandUp') sawStandUp = true;
  }

  assert.equal(sawStandUp, true, 'Ao encerrar descanso, cidadão deve passar por StandUp');
  assert.equal(sitter.occupiedSpotId, null, 'Assento deve ser liberado após levantar');
  assert.equal(sitter.benchPhase, null);
});

test('14. Pedestre na faixa reduz velocidade e aguarda veículo próximo', () => {
  const fresh = buildFreshCityState('Teste Faixa Pedestre', 'Prefeito');
  const cache = new UrbanNavigationCache();
  cache.ensureFresh(fresh.tiles, 1);
  const cfg = createDefaultTimeConfig();

  const cwSeg = cache.pedestrianGraph.crosswalkSegments[0];
  assert.ok(cwSeg, 'Deve existir segmento de faixa de pedestre');
  const cwX = (cwSeg.ax + cwSeg.bx) * 0.5;
  const cwZ = (cwSeg.az + cwSeg.bz) * 0.5;

  const ped: CitizenAgent = {
    ...fresh.citizens[0],
    id: 'ped_cw',
    insideBuildingId: null,
    x: cwX,
    z: cwZ,
    lastValidX: cwX,
    lastValidZ: cwZ,
    path: [{ x: cwSeg.bx, z: cwSeg.bz }],
    pathIndex: 0,
    behaviorState: 'WalkingToDestination',
    movementState: 'walking',
    animState: 'Walk',
    currentSpeed: 0.18,
    decisionCooldown: 5,
  };

  const oncomingVehicle = {
    id: 'veh_cw_test',
    role: 'commuter' as const,
    color: 0x3b82f6,
    x: cwX,
    z: cwZ - 0.3,
    yaw: 0, // Moving toward +Z (+dirZ) right into pedestrian
    speed: 0.85,
    maxSpeed: 1.0,
    originTileKey: '11,9',
    destTileKey: '11,13',
    path: [],
    pathIndex: 0,
    waitingAtSignal: false,
    waitingForCrosswalk: false,
    braking: false,
    stoppedTime: 0,
  };

  stepCitizenBehaviorAndMotion(
    ped,
    [ped],
    fresh.tiles,
    cache,
    10,
    2,
    0.1,
    0.005,
    cfg,
    fresh.indicators,
    fresh.economy,
    false,
    false,
    [oncomingVehicle],
  );

  assert.equal(ped.animState, 'Wait');
  assert.equal(ped.behaviorState, 'CrossingStreet');
  assert.equal(ped.currentSpeed, 0);
});

test('15. Build UX: evaluateBuildPlacement, Undo anti-exploit e confirmação de demolição funcionam', () => {
  resetStore();
  const s0 = useGameStore.getState();
  // Find an empty lot adjacent to a starter road
  const emptyLot = s0.tiles.find(
    (t) =>
      !t.building &&
      t.road === 'none' &&
      t.terrain !== 'waterfront' &&
      !t.conflict &&
      (t.ownerType === 'available' || t.ownerType === 'public') &&
      s0.tiles.some((nb) => nb.road !== 'none' && Math.abs(nb.x - t.x) + Math.abs(nb.z - t.z) === 1),
  )!;
  assert.ok(emptyLot, 'Deve existir lote livre adjacente a via para teste');

  const evalRes = evaluateBuildPlacement(
    s0.tiles,
    emptyLot.x,
    emptyLot.z,
    'casa_popular',
    s0.economy.treasury,
    s0.developmentLevel,
    false,
    0,
  );
  assert.equal(evalRes.valid, true);
  assert.ok(evalRes.totalCost > 0);

  const treasuryBefore = s0.economy.treasury;
  s0.setActiveTool('build', 'casa_popular');
  s0.interactWithTile(emptyLot.x, emptyLot.z);

  const afterBuild = useGameStore.getState();
  const builtTile = getTile(afterBuild.tiles, emptyLot.x, emptyLot.z)!;
  assert.equal(builtTile.building?.type, 'casa_popular');
  assert.equal(afterBuild.buildUndoStack.length, 1);
  assert.equal(afterBuild.economy.treasury, treasuryBefore - evalRes.totalCost);

  // Undo immediately refunds exact amount
  afterBuild.undoLastBuild();
  const afterUndo = useGameStore.getState();
  assert.equal(getTile(afterUndo.tiles, emptyLot.x, emptyLot.z)!.building, null);
  assert.equal(afterUndo.economy.treasury, treasuryBefore);

  // Rebuild and advance day -> anti-exploit clears Undo stack
  afterUndo.setActiveTool('build', 'casa_popular');
  afterUndo.interactWithTile(emptyLot.x, emptyLot.z);
  assert.equal(useGameStore.getState().buildUndoStack.length, 1);
  useGameStore.getState().advanceToNextDay();
  assert.equal(useGameStore.getState().buildUndoStack.length, 0);
  useGameStore.getState().undoLastBuild();
  assert.equal(getTile(useGameStore.getState().tiles, emptyLot.x, emptyLot.z)!.building?.type, 'casa_popular');

  // Request & confirm demolition modal flow
  useGameStore.getState().requestDemolition(emptyLot.x, emptyLot.z);
  assert.ok(useGameStore.getState().pendingDemolition);
  useGameStore.getState().confirmDemolition();
  assert.equal(useGameStore.getState().pendingDemolition, null);
  assert.equal(getTile(useGameStore.getState().tiles, emptyLot.x, emptyLot.z)!.building, null);
});

test('16. Escala métrica e estado inicial humanizado mantêm viewport aberto (>= 80%) e proporções reais', () => {
  resetStore();
  const s = useGameStore.getState();
  assert.equal(s.activeLeftTab, null, 'Dock esquerdo inicia fechado para viewport >= 80% livre');
  const adultH = getCitizenHeightWorld(30, 17);
  const childH = getCitizenHeightWorld(10, 17);
  assert.ok(adultH > childH, 'Adulto deve ser mais alto que criança em metros');
  assert.ok(
    adultH >= 0.24 && adultH <= 0.34,
    `Altura adulta em unidades Three.js (${adultH.toFixed(3)}u) deve respeitar escala 1u=6m`,
  );
  assert.ok(WORLD_SCALE.vehicleSpecs.bus.length > WORLD_SCALE.vehicleSpecs.sedan.length);
});

test('17. Velocidades métricas reais e SimulationClock invariante (nunca NaN entre 1x e 8x)', () => {
  const adultMps = getHumanSpeedMps(32, 'normal', 11);
  const elderMps = getHumanSpeedMps(72, 'normal', 11);
  const runMps = getHumanSpeedMps(25, 'run', 11);
  assert.ok(adultMps >= 1.0 && adultMps <= 1.5, `Adulto normal esperado 1.0..1.5 m/s, obteve ${adultMps}`);
  assert.ok(elderMps >= 0.7 && elderMps <= 1.0, `Idoso esperado 0.7..1.0 m/s, obteve ${elderMps}`);
  assert.ok(runMps >= 2.5 && runMps <= 3.0, `Corrida esperada 2.5..3.0 m/s, obteve ${runMps}`);

  const clock = new SimulationClock();
  const cfg = createDefaultTimeConfig();
  for (const spd of [1, 2, 4, 8] as const) {
    assert.equal(clock.computePhysicalScale(spd), 1.0);
    const step = clock.step(0.05, spd, cfg);
    assert.ok(Number.isFinite(step.physicalScale) && step.physicalScale === 1.0);
    assert.ok(Number.isFinite(step.physicalDt) && step.physicalDt > 0);
    assert.ok(Number.isFinite(step.alpha) && step.alpha >= 0 && step.alpha < 1);
  }
});

test('18. Necessidades não atendidas são registradas estritamente sem fallback falso para praça/prefeitura', () => {
  const fresh = buildFreshCityState('Teste Demanda Saúde', 'Prefeito');
  const cache = new UrbanNavigationCache();
  cache.ensureFresh(fresh.tiles, 1);
  const cfg = createDefaultTimeConfig();

  // Ensure no posto_saude or hospital exists on starter neighborhood
  assert.equal(
    fresh.tiles.some((t) => t.building?.type === 'posto_saude' || t.building?.type === 'hospital'),
    false,
  );

  const sickCitizen: CitizenAgent = {
    ...fresh.citizens[0],
    health: 22,
    insideBuildingId: null,
    path: [],
    pathIndex: 0,
    decisionCooldown: 0,
    activityUntilHour: 0,
    unmetDemandCategory: null,
  };

  stepCitizenBehaviorAndMotion(
    sickCitizen,
    [sickCitizen],
    fresh.tiles,
    cache,
    11,
    2,
    0.1,
    0.01,
    cfg,
    fresh.indicators,
    fresh.economy,
    false,
    true,
    [],
  );

  assert.equal(sickCitizen.unmetDemandCategory, 'health');
  assert.notEqual(sickCitizen.targetBuildingId, 'b_praca_init_praca');
});

test('19. Todos os modelos .glb do manifesto existem, possuem cabeçalho glTF 2.0 válido e rigs/animações corretas', () => {
  const allEntries: [string, string][] = [
    ...Object.entries(LOCAL_ASSET_MANIFEST.buildings).map(([k, v]) => [`building:${k}`, v] as [string, string]),
    ...Object.entries(LOCAL_ASSET_MANIFEST.vehicles).map(([k, v]) => [`vehicle:${k}`, v] as [string, string]),
    ...Object.entries(LOCAL_ASSET_MANIFEST.characters).map(([k, v]) => [`character:${k}`, v] as [string, string]),
    ...Object.entries(LOCAL_ASSET_MANIFEST.vegetation).map(([k, v]) => [`vegetation:${k}`, v] as [string, string]),
    ...Object.entries(LOCAL_ASSET_MANIFEST.urban).map(([k, v]) => [`urban:${k}`, v] as [string, string]),
  ];

  assert.ok(allEntries.length >= 17, `Esperado >=17 ativos no manifesto, obteve ${allEntries.length}`);

  const requiredClips = [
    'Idle', 'WalkSlow', 'Walk', 'WalkFast', 'Run', 'Sit', 'StandUp', 'Talk', 'Wait', 'Shop', 'Work',
  ];

  for (const [label, webPath] of allEntries) {
    const absPath = path.resolve(process.cwd(), 'public', webPath.replace(/^\/+/, ''));
    assert.equal(fs.existsSync(absPath), true, `Arquivo GLB ausente em disco: ${absPath}`);
    const buf = fs.readFileSync(absPath);
    assert.ok(buf.byteLength > 128, `GLB vazio: ${label}`);
    // Binary glTF header: magic 'glTF' (0x46546C67), version 2
    assert.equal(buf.readUInt32LE(0), 0x46546c67, `Magic glTF inválido em ${label}`);
    assert.equal(buf.readUInt32LE(4), 2, `Versão glTF != 2 em ${label}`);
    const jsonChunkLen = buf.readUInt32LE(12);
    assert.equal(buf.readUInt32LE(16), 0x4e4f534a, `Chunk JSON inválido em ${label}`);
    const gltf = JSON.parse(buf.subarray(20, 20 + jsonChunkLen).toString('utf8'));
    assert.ok(Array.isArray(gltf.meshes) && gltf.meshes.length > 0, `GLB sem meshes: ${label}`);

    if (label.startsWith('character:')) {
      assert.ok(Array.isArray(gltf.skins) && gltf.skins.length > 0, `${label} deve possuir skin (SkinnedMesh)`);
      const clipNames = (gltf.animations || []).map((a: { name?: string }) => a.name);
      for (const req of requiredClips) {
        assert.ok(clipNames.includes(req), `${label} precisa da animação ${req}`);
      }
      const matNames = (gltf.materials || []).map((m: { name?: string }) => m.name);
      assert.ok(matNames.includes('mat_shirt'), `${label} precisa do material mat_shirt`);
    }
  }
});

test('20. Bairro Piloto inicial possui diversidade residencial, serviços, lazer e 24 NPCs visíveis', () => {
  const fresh = buildFreshCityState('Bairro Piloto', 'Prefeito');
  const typeCounts = new Map<string, number>();
  for (const t of fresh.tiles) {
    if (t.building) {
      typeCounts.set(t.building.type, (typeCounts.get(t.building.type) ?? 0) + 1);
    }
  }

  const totalHomes =
    (typeCounts.get('casa_popular') ?? 0) +
    (typeCounts.get('casa_media') ?? 0) +
    (typeCounts.get('condominio') ?? 0);
  assert.equal(totalHomes, 6, 'Bairro Piloto deve iniciar com 6 moradias variadas');
  assert.ok((typeCounts.get('casa_popular') ?? 0) >= 1);
  assert.ok((typeCounts.get('casa_media') ?? 0) >= 1);
  assert.ok((typeCounts.get('condominio') ?? 0) >= 1);
  assert.ok((typeCounts.get('praca') ?? 0) >= 1);
  assert.ok((typeCounts.get('parque') ?? 0) >= 1);
  assert.ok((typeCounts.get('padaria') ?? 0) >= 1);
  assert.ok((typeCounts.get('mercado') ?? 0) >= 1);
  assert.ok((typeCounts.get('escola') ?? 0) >= 1);
  assert.ok((typeCounts.get('prefeitura') ?? 0) >= 1);

  assert.equal(fresh.citizens.length, 24, 'Deve iniciar com exatamente 24 NPCs visíveis');
  assert.equal(fresh.indicators.population, 150, 'População estatística separada de NPCs visíveis (150)');
  assert.equal(fresh.indicators.housingCapacity, 400);
});

test('21. GLBs humanizados possuem 14 articulações (cotovelos e joelhos) e materiais segmentados', () => {
  const requiredJoints = [
    'Root', 'Hips', 'Spine', 'Chest', 'Neck', 'Head',
    'UpperArmL', 'ForeArmL', 'UpperArmR', 'ForeArmR',
    'ThighL', 'ShinL', 'ThighR', 'ShinR',
  ];
  const requiredMats = ['mat_shirt', 'mat_pants', 'mat_skin', 'mat_hair', 'mat_shoes'];

  for (const [variant, webPath] of Object.entries(LOCAL_ASSET_MANIFEST.characters)) {
    const absPath = path.resolve(process.cwd(), 'public', webPath.replace(/^\/+/, ''));
    const buf = fs.readFileSync(absPath);
    const jsonChunkLen = buf.readUInt32LE(12);
    const gltf = JSON.parse(buf.subarray(20, 20 + jsonChunkLen).toString('utf8'));
    const nodeNames = (gltf.nodes || []).map((n: { name?: string }) => n.name);
    for (const j of requiredJoints) {
      assert.ok(nodeNames.includes(j), `Personagem ${variant} deve conter articulação ${j}`);
    }
    const matNames = (gltf.materials || []).map((m: { name?: string }) => m.name);
    for (const m of requiredMats) {
      assert.ok(matNames.includes(m), `Personagem ${variant} deve conter material ${m}`);
    }
  }
});

test('22. Banco: allowedSpotId isenta apenas o banco reservado e approaching/standing_up validam colisões', () => {
  const fresh = buildFreshCityState('Teste Banco Seguro', 'Prefeito');
  const cache = new UrbanNavigationCache();
  cache.ensureFresh(fresh.tiles, 1);
  const cfg = createDefaultTimeConfig();

  const pracaTile = fresh.tiles.find((t) => t.building?.type === 'praca')!;
  assert.ok(pracaTile && pracaTile.building);
  const bId = pracaTile.building.id;
  const reg = cache.worldRegistry;

  const spot0 = reg.spotById.get(`spot_seat_${bId}_0`)!;
  const spot1 = reg.spotById.get(`spot_seat_${bId}_1`)!;
  assert.ok(spot0 && spot1);

  // With allowedSpotId = spot_seat_..._0, spot 0 center is exempt, while bench 1 remains solid!
  assert.equal(
    isCircleBlocked(reg, fresh.tiles, spot0.x, spot0.z, 0.04, { allowedSpotId: spot0.id }).blocked,
    false,
  );
  assert.equal(
    isCircleBlocked(reg, fresh.tiles, spot1.x, spot1.z, 0.04, { allowedSpotId: spot0.id }).blocked,
    true,
  );

  // If citizen collides while approaching a bench (e.g. obstacle on path), NEVER snap to 'turning' or 'sitting'
  const c = { ...fresh.citizens[0] };
  assert.equal(reserveInteractionSpot(reg, spot0.id, c.id), true);
  c.occupiedSpotId = spot0.id;
  c.sittingYaw = spot0.yaw;
  c.benchPhase = 'approaching';
  c.benchTimer = 0.05;
  c.insideBuildingId = null;
  c.targetBuildingId = bId;
  // Place a solid wide barrier directly in front of c so straight step AND lateral slides are blocked
  reg.objects.push({
    id: 'test_wide_wall',
    kind: 'perimeter_wall',
    category: 'fence',
    tileX: pracaTile.x,
    tileZ: pracaTile.z,
    x: spot0.x,
    z: spot0.z - 0.1,
    rotationRad: 0,
    shape: 'box',
    halfW: 0.4,
    halfD: 0.02,
    radius: 0.4,
    walkable: false,
    label: 'Muro Teste',
  });
  const bucketKey = tileKey(pracaTile.x, pracaTile.z);
  const bucket = reg.spatialBuckets.get(bucketKey) ?? [];
  bucket.push(reg.objects[reg.objects.length - 1]);
  reg.spatialBuckets.set(bucketKey, bucket);

  c.x = spot0.x;
  c.z = spot0.z - 0.165;
  c.lastValidX = c.x;
  c.lastValidZ = c.z;

  stepCitizenBehaviorAndMotion(
    c, [c], fresh.tiles, cache, 12, 2, 0.1, 0.005, cfg, fresh.indicators, fresh.economy, false, false, [],
  );
  assert.notEqual(c.benchPhase, 'turning');
  assert.notEqual(c.benchPhase, 'sitting');
  assert.notEqual(c.animState, 'Sit');
  assert.equal(c.occupiedSpotId, null, 'Reserva deve ser liberada com segurança ao abortar aproximação bloqueada');

  // Standing up must clear the bench collider before releasing spot reservation
  const cStand = { ...fresh.citizens[1] };
  assert.equal(reserveInteractionSpot(reg, spot0.id, cStand.id), true);
  cStand.occupiedSpotId = spot0.id;
  cStand.sittingYaw = spot0.yaw;
  cStand.benchPhase = 'standing_up';
  cStand.benchTimer = 1.65;
  cStand.insideBuildingId = null;
  cStand.targetBuildingId = bId;
  cStand.x = spot0.x;
  cStand.z = spot0.z;
  cStand.lastValidX = spot0.x;
  cStand.lastValidZ = spot0.z;

  stepCitizenBehaviorAndMotion(
    cStand, [cStand], fresh.tiles, cache, 12, 2, 0.1, 0.005, cfg, fresh.indicators, fresh.economy, false, false, [],
  );
  assert.equal(cStand.benchPhase, 'standing_up');
  assert.equal(cStand.occupiedSpotId, spot0.id, 'Não deve liberar reserva antes de sair do colisor do banco');
});

test('23. Colisão dinâmica entre pedestre e veículo em circulação bloqueia entrada no volume do veículo', () => {
  const fresh = buildFreshCityState('Teste Colisão Veículo', 'Prefeito');
  const cache = new UrbanNavigationCache();
  cache.ensureFresh(fresh.tiles, 1);

  const roadTile = fresh.tiles.find((t) => t.road !== 'none')!;
  const veh = {
    id: 'veh_test_col',
    role: 'bus' as const,
    x: roadTile.x,
    z: roadTile.z,
    yaw: 0,
    speed: 0,
    maxSpeed: 0.56,
    color: 0x3b82f6,
    originTileKey: tileKey(roadTile.x, roadTile.z),
    destTileKey: tileKey(roadTile.x, roadTile.z),
    path: [],
    pathIndex: 0,
    waitingAtSignal: false,
    waitingForCrosswalk: false,
    braking: false,
    stoppedTime: 0,
  };
  const hit = isCircleBlocked(cache.worldRegistry, fresh.tiles, roadTile.x - 0.135, roadTile.z, 0.06, {
    vehicles: [veh],
  });
  assert.equal(hit.blocked, true);
  assert.equal(hit.kind, 'vehicle');
});

test('24. stepCitizenEcosystem utiliza needsCalendarHoursDelta exato sem multiplicador artificial', () => {
  const fresh = buildFreshCityState('Teste Fome Exata', 'Prefeito');
  const cache = new UrbanNavigationCache();
  cache.ensureFresh(fresh.tiles, 1);
  const cfg = createDefaultTimeConfig();

  const c = { ...fresh.citizens[0] };
  c.insideBuildingId = 'b_fake';
  c.behaviorState = 'Working';
  c.needs = { ...(c.needs ?? { hunger: 80, energy: 80, hygiene: 80, social: 80, fun: 80, comfort: 80, health: 90 }), hunger: 80 };

  stepCitizenEcosystem({
    tiles: fresh.tiles,
    citizens: [c],
    households: [],
    workplaces: [],
    navCache: cache,
    hourOfDay: 14,
    day: 2,
    year: 1,
    physicalDt: 0,
    calendarHoursDelta: 0.05,
    needsCalendarHoursDelta: 1.0,
    timeConfig: cfg,
    indicators: fresh.indicators,
    economy: fresh.economy,
    batchCursor: 0,
    runNeedsAndStructure: true,
    vehicles: [],
  });

  // Working hunger decays at -4.6 / hour => 80 - 4.6 = 75.4 (not distorted by 4 * 0.05 = 0.2)
  assert.ok(
    Math.abs((c.needs?.hunger ?? 80) - 75.4) < 0.05,
    `Fome esperada ~75.4 após 1.0h exata, obteve ${c.needs?.hunger}`,
  );
});

test('25. Saída bloqueada de banco mantém cidadão em standing_up e libera após desobstrução sem teleporte', () => {
  const fresh = buildFreshCityState('Teste Saída Banco', 'Prefeito');
  const cache = new UrbanNavigationCache();
  cache.ensureFresh(fresh.tiles, 1);
  const cfg = createDefaultTimeConfig();

  const pracaTile = fresh.tiles.find((t) => t.building?.type === 'praca')!;
  const reg = cache.worldRegistry;
  const spot0 = reg.interactionSpots.find(
    (s) => s.buildingId === pracaTile.building!.id && s.kind === 'seat',
  )!;

  // Surround the bench's forward exit area with a temporary barrier
  const forwardX = Math.sin(spot0.yaw);
  const forwardZ = Math.cos(spot0.yaw);
  const blockX = spot0.x + forwardX * 0.16;
  const blockZ = spot0.z + forwardZ * 0.16;
  const barrierId = 'temp_exit_barrier';
  const barrierObj = {
    id: barrierId,
    tileX: pracaTile.x,
    tileZ: pracaTile.z,
    kind: 'perimeter_wall' as const,
    category: 'fence' as const,
    x: blockX,
    z: blockZ,
    halfW: 0.18,
    halfD: 0.18,
    radius: 0.18,
    rotationRad: 0,
    shape: 'box' as const,
    walkable: false,
    label: 'Barreira Saída',
  };
  reg.objects.push(barrierObj);
  const bKey = tileKey(pracaTile.x, pracaTile.z);
  const bucket = reg.spatialBuckets.get(bKey) ?? [];
  bucket.push(barrierObj);
  reg.spatialBuckets.set(bKey, bucket);

  const c: CitizenAgent = {
    ...fresh.citizens[0],
    insideBuildingId: null,
    targetBuildingId: pracaTile.building!.id,
    occupiedSpotId: spot0.id,
    sittingYaw: spot0.yaw,
    benchPhase: 'standing_up',
    benchTimer: 1.15,
    behaviorState: 'Socializing',
    x: spot0.x,
    z: spot0.z,
    lastValidX: spot0.x,
    lastValidZ: spot0.z,
  };
  assert.equal(reserveInteractionSpot(reg, spot0.id, c.id), true);

  for (let i = 0; i < 6; i++) {
    stepCitizenBehaviorAndMotion(
      c, [c], fresh.tiles, cache, 14, 2, 0.15, 0.01, cfg, fresh.indicators, fresh.economy, false, false, [],
    );
  }
  assert.equal(c.benchPhase, 'standing_up', 'Cidadão deve permanecer em standing_up enquanto saída estiver bloqueada');
  assert.equal(c.occupiedSpotId, spot0.id, 'Reserva não pode ser liberada enquanto saída está bloqueada');
  assert.ok(Math.hypot(c.x - spot0.x, c.z - spot0.z) < 0.25, 'Não deve teleportar ao encontrar saída bloqueada');

  // Remove barrier so physical exit path clears
  const objIdx = reg.objects.findIndex((o) => o.id === barrierId);
  if (objIdx >= 0) reg.objects.splice(objIdx, 1);
  reg.spatialBuckets.set(
    bKey,
    (reg.spatialBuckets.get(bKey) ?? []).filter((o) => o.id !== barrierId),
  );

  for (let i = 0; i < 20 && c.occupiedSpotId !== null; i++) {
    stepCitizenBehaviorAndMotion(
      c, [c], fresh.tiles, cache, 14, 2, 0.15, 0.01, cfg, fresh.indicators, fresh.economy, false, false, [],
    );
  }
  assert.equal(c.occupiedSpotId, null, 'Reserva deve ser liberada após cidadão sair fisicamente do banco');
  assert.equal(c.benchPhase, null);
});

test('26. Saída bloqueada de edifício mantém cidadão dentro do imóvel em WaitingForPath sem teleporte de 3 tiles', () => {
  const fresh = buildFreshCityState('Teste Saída Prédio', 'Prefeito');
  const cache = new UrbanNavigationCache();
  cache.ensureFresh(fresh.tiles, 1);
  const cfg = createDefaultTimeConfig();

  const resTile = fresh.tiles.find((t) => t.building?.type === 'casa_popular')!;
  const workTile = fresh.tiles.find((t) => t.building?.type === 'padaria')!;
  const bId = resTile.building!.id;
  const access = computeBuildingAccess(fresh.tiles, resTile);

  // Place a blocking obstacle covering both door corridor exit & sidewalk point
  const reg = cache.worldRegistry;
  const midX = (access.entrancePoint.x + access.sidewalkPoint.x) * 0.5;
  const midZ = (access.entrancePoint.z + access.sidewalkPoint.z) * 0.5;
  const blockerTileX = Math.round(access.sidewalkPoint.x);
  const blockerTileZ = Math.round(access.sidewalkPoint.z);
  const blocker = {
    id: 'door_exit_blocker',
    tileX: blockerTileX,
    tileZ: blockerTileZ,
    kind: 'perimeter_wall' as const,
    category: 'fence' as const,
    x: midX,
    z: midZ,
    halfW: 0.55,
    halfD: 0.55,
    radius: 0.55,
    rotationRad: 0,
    shape: 'box' as const,
    walkable: false,
    label: 'Obra na Porta',
  };
  reg.objects.push(blocker);
  const bKey = tileKey(blockerTileX, blockerTileZ);
  const bucket = reg.spatialBuckets.get(bKey) ?? [];
  bucket.push(blocker);
  reg.spatialBuckets.set(bKey, bucket);

  const c: CitizenAgent = {
    ...fresh.citizens[0],
    age: 30,
    scheduleProfile: 'clt',
    staggerMinutes: 0,
    residenceBuildingId: bId,
    employedAtId: workTile.building!.id,
    insideBuildingId: bId,
    behaviorState: 'AtHome',
    activityUntilHour: 0,
    x: resTile.x,
    z: resTile.z,
    lastValidX: resTile.x,
    lastValidZ: resTile.z,
    decisionCooldown: 0,
    needs: {
      ...fresh.citizens[0].needs,
      energy: 95,
      hunger: 90,
      health: 95,
    },
  };

  stepCitizenBehaviorAndMotion(
    c, [c], fresh.tiles, cache, 10.5, 2, 0.1, 0.01, cfg, fresh.indicators, fresh.economy, false, true, [],
  );

  assert.equal(c.insideBuildingId, bId, 'Cidadão não deve sair nem teleportar quando porta/calçada estão bloqueadas');
  assert.equal(c.behaviorState, 'WaitingForPath');

  // Clear blocker and step again -> citizen exits cleanly at door/sidewalk
  reg.objects.splice(reg.objects.indexOf(blocker), 1);
  reg.spatialBuckets.set(
    bKey,
    (reg.spatialBuckets.get(bKey) ?? []).filter((o) => o.id !== blocker.id),
  );
  c.decisionCooldown = 0;

  stepCitizenBehaviorAndMotion(
    c, [c], fresh.tiles, cache, 10.6, 2, 0.1, 0.01, cfg, fresh.indicators, fresh.economy, false, true, [],
  );
  assert.equal(c.insideBuildingId, null, 'Após desobstruir saída, cidadão deve sair do imóvel');
  assert.ok(
    Math.hypot(c.x - access.sidewalkPoint.x, c.z - access.sidewalkPoint.z) < 0.75,
    'Saída física deve posicionar cidadão próximo à porta/calçada',
  );
});

test('27. reconcileInteractionSpotReservations evita reservas duplicadas após reconstrução do WorldRegistry', () => {
  const fresh = buildFreshCityState('Teste Reconciliação', 'Prefeito');
  const cache = new UrbanNavigationCache();
  cache.ensureFresh(fresh.tiles, 1);

  const seatSpot = cache.worldRegistry.interactionSpots.find((s) => s.kind === 'seat')!;
  const c1: CitizenAgent = { ...fresh.citizens[0], occupiedSpotId: seatSpot.id, insideBuildingId: null };
  const c2: CitizenAgent = { ...fresh.citizens[1], occupiedSpotId: seatSpot.id, insideBuildingId: null };

  // Force registry rebuild + reconciliation with two citizens claiming the same spot
  cache.ensureFresh(fresh.tiles, 2, [c1, c2]);
  reconcileInteractionSpotReservations(cache.worldRegistry, [c1, c2]);

  const spotAfter = cache.worldRegistry.interactionSpots.find((s) => s.id === seatSpot.id)!;
  const claimants = [c1, c2].filter((c) => c.occupiedSpotId === seatSpot.id);
  assert.equal(claimants.length, 1, 'Apenas um cidadão pode manter reserva exclusiva de um banco');
  assert.equal(spotAfter.occupiedByCitizenId, claimants[0].id);
});

test('28. GpuResourceTracker mantém recursos compartilhados vivos entre clones até liberação final', () => {
  const manager = new CityAssetManager();
  const sharedGeo = new THREE.BoxGeometry(1, 1, 1);
  const sharedMat = new THREE.MeshStandardMaterial({ color: 0xccaa88 });
  const protoMesh = new THREE.Mesh(sharedGeo, sharedMat);
  const protoScene = new THREE.Group();
  protoScene.add(protoMesh);

  let geoDisposed = 0;
  const origDispose = sharedGeo.dispose.bind(sharedGeo);
  sharedGeo.dispose = () => {
    geoDisposed += 1;
    origDispose();
  };

  manager.registerPrototypeAsset('test_casa', { scene: protoScene, animations: [] });
  const cloneA = manager.cloneCachedAsset('test_casa', { cloneMaterials: true })!;
  const cloneB = manager.cloneCachedAsset('test_casa', { cloneMaterials: true })!;
  assert.ok(cloneA && cloneB);

  const statsActive = manager.getResourceTrackerStats();
  assert.equal(statsActive.activeGeometries, 1);
  assert.equal(statsActive.activeMaterials, 3); // prototype + 2 cloned materials

  // Demolish cloneA: shared prototype geometry must NOT be disposed
  manager.releaseInstance(cloneA.scene);
  assert.equal(geoDisposed, 0, 'Geometria compartilhada não pode ser descartada ao demolir apenas uma instância');
  assert.equal(manager.getResourceTrackerStats().activeGeometries, 1);

  // Demolish cloneB + dispose manager -> now refcount drops to 0 cleanly
  manager.releaseInstance(cloneB.scene);
  assert.equal(geoDisposed, 0, 'Protótipo em cache ainda retém geometria compartilhada');

  manager.dispose();
  assert.equal(geoDisposed, 1, 'Geometria deve ser descartada exatamente uma vez quando todas as referências encerram');
  assert.equal(manager.getResourceTrackerStats().activeGeometries, 0);
});

test('29. Aparência determinística e SocialInteraction pareia e conclui conversas entre vizinhos', () => {
  const fresh = buildFreshCityState('Teste Social', 'Prefeito');
  normalizeCitizensForLivingWorld(fresh.citizens, 1, 1);

  const a0 = buildCitizenAppearance(fresh.citizens[0], 0);
  const a1 = buildCitizenAppearance(fresh.citizens[0], 0);
  assert.deepEqual(a0, a1, 'Aparência gerada deve ser determinística por appearanceSeed');

  const plazaTile = fresh.tiles.find((t) => t.building?.type === 'praca')!;
  const c1: CitizenAgent = {
    ...fresh.citizens[0],
    insideBuildingId: null,
    behaviorState: 'Socializing',
    x: plazaTile.x + 0.1,
    z: plazaTile.z + 0.1,
    occupiedSpotId: null,
    socialInteractionId: null,
  };
  const c2: CitizenAgent = {
    ...fresh.citizens[1],
    insideBuildingId: null,
    behaviorState: 'Socializing',
    x: plazaTile.x + 0.45,
    z: plazaTile.z + 0.15,
    occupiedSpotId: null,
    socialInteractionId: null,
  };

  const started = stepSocialInteractions([c1, c2], fresh.tiles, [], 0.1, 2, 1);
  assert.equal(started.length, 1, 'Vizinhos próximos na praça devem iniciar interação social estruturada');
  assert.equal(c1.socialInteractionId, started[0].id);
  assert.equal(c2.socialInteractionId, started[0].id);

  // Advance until completion (> targetDurationHours)
  const finished = stepSocialInteractions([c1, c2], fresh.tiles, started, 2.5, 2, 1);
  assert.equal(finished.length, 0);
  assert.equal(c1.socialInteractionId, null);
  assert.ok(
    c1.lifeEvents?.some((e) => e.category === 'social'),
    'Conclusão de interação social deve registrar CitizenLifeEvent social',
  );
});

test('30. Eventos de vida emergentes (CitizenLifeEvent) sincronizam lifeEvents e history sem duplicatas e preservam marcos', () => {
  const fresh = buildFreshCityState('Teste Eventos Vida', 'Prefeito');
  const c: CitizenAgent = { ...fresh.citizens[0], lifeEvents: [], history: [] };

  recordCitizenLifeEvent(c, {
    day: 4,
    month: 1,
    year: 1,
    category: 'trabalho',
    text: 'Contratado(a) em Mercado Municipal.',
  });
  // Duplicate call on same day/month/year/category/text must be ignored
  recordCitizenLifeEvent(c, {
    day: 4,
    month: 1,
    year: 1,
    category: 'trabalho',
    text: 'Contratado(a) em Mercado Municipal.',
  });
  // Same day in a DIFFERENT month must be recorded cleanly
  recordCitizenLifeEvent(c, {
    day: 4,
    month: 2,
    year: 1,
    category: 'trabalho',
    text: 'Contratado(a) em Mercado Municipal.',
  });

  assert.equal(c.lifeEvents!.length, 2);
  assert.equal(c.lifeEvents![0].category, 'trabalho');
  assert.equal(c.lifeEvents![0].month, 1);
  assert.equal(c.lifeEvents![1].month, 2);
  assert.equal(c.history!.length, 2);
  assert.ok(c.history![0].includes('Ano 1 • Mês 1 • Dia 4: Contratado(a) em Mercado Municipal.'));
  assert.ok(c.history![1].includes('Ano 1 • Mês 2 • Dia 4: Contratado(a) em Mercado Municipal.'));

  // Flood with 18 repetitive social events -> milestone events must remain preserved
  for (let i = 1; i <= 18; i++) {
    recordCitizenLifeEvent(c, {
      day: i,
      month: 3,
      year: 1,
      category: 'social',
      text: `Conversou com vizinho ${i} na praça.`,
    });
  }
  assert.equal(c.lifeEvents!.length, 14);
  assert.ok(
    c.lifeEvents!.some(
      (e) => e.category === 'trabalho' && e.month === 1 && e.text === 'Contratado(a) em Mercado Municipal.',
    ),
    'Conversas repetitivas não devem apagar marcos importantes da vida do cidadão',
  );
});

test('31. MayorObjectives exigem construção operacional, energia, água, via e acesso real; recompensam uma única vez e preservam saves legados', () => {
  resetStore();
  const s0 = useGameStore.getState();
  assert.equal(s0.activeLeftTab, null, 'Painel esquerdo deve permanecer recolhido por padrão');
  const ubsObj = s0.mayorObjectives.find((o) => o.id === 'obj_health_ubs');
  assert.ok(ubsObj, 'Meta inicial de saúde (UBS) deve existir no Bairro Piloto');
  assert.equal(ubsObj!.completed, false);
  assert.equal(ubsObj!.currentValue, 0);

  // Building on an unserviced tile (0,0) in construction_site must NOT complete obj_health_ubs
  const isolatedLot = s0.tiles.find(
    (t) =>
      !t.building &&
      t.road === 'none' &&
      !t.conflict &&
      t.terrain !== 'waterfront' &&
      !t.hasPower &&
      !t.hasWater,
  )!;
  useGameStore.getState().setActiveTool('build', 'posto_saude');
  useGameStore.getState().interactWithTile(isolatedLot.x, isolatedLot.z);
  const sAfterIsolated = useGameStore.getState();
  const ubsIsolated = sAfterIsolated.mayorObjectives.find((o) => o.id === 'obj_health_ubs')!;
  assert.equal(ubsIsolated.completed, false, 'Obra sem via/energia/água e em construção não conclui meta');
  assert.equal(ubsIsolated.currentValue, 0);

  // Now build on a serviced lot adjacent to a road and let construction finish
  resetStore();
  const sFresh = useGameStore.getState();
  const treasuryBefore = sFresh.economy.treasury;
  const servicedLot = sFresh.tiles.find((t) => {
    if (t.building || t.road !== 'none' || t.conflict || t.terrain === 'waterfront') return false;
    if (!t.hasPower || !t.hasWater) return false;
    const adjRoad = [
      getTile(sFresh.tiles, t.x + 1, t.z),
      getTile(sFresh.tiles, t.x - 1, t.z),
      getTile(sFresh.tiles, t.x, t.z + 1),
      getTile(sFresh.tiles, t.x, t.z - 1),
    ].some((n) => Boolean(n && n.road !== 'none'));
    return adjRoad;
  })!;
  assert.ok(servicedLot, 'Deve existir lote atendido por via, energia e água para construir a UBS');

  const landCost = servicedLot.ownerType === 'available' ? Math.round(servicedLot.landValue * 0.65) : 0;
  const ubsCost = BUILDING_CATALOG.posto_saude.cost + landCost;

  useGameStore.getState().setActiveTool('build', 'posto_saude');
  useGameStore.getState().interactWithTile(servicedLot.x, servicedLot.z);

  // Immediately after placement, construction_site must NOT complete the objective yet
  const sUnderConstruction = useGameStore.getState();
  assert.equal(
    getTile(sUnderConstruction.tiles, servicedLot.x, servicedLot.z)?.building?.constructionStage,
    'construction_site',
  );
  assert.equal(
    sUnderConstruction.mayorObjectives.find((o) => o.id === 'obj_health_ubs')!.completed,
    false,
  );
  assert.equal(sUnderConstruction.economy.treasury, treasuryBefore - ubsCost);

  // Advance simulation until construction completes and becomes operational
  useGameStore.getState().setSpeed(8);
  for (let step = 0; step < 300; step++) {
    useGameStore.getState().advanceSimulation(0.25);
    const tileNow = getTile(useGameStore.getState().tiles, servicedLot.x, servicedLot.z);
    if (tileNow?.building?.constructionStage === 'operational') break;
  }
  useGameStore.getState().advanceSimulation(0.25);

  const s1 = useGameStore.getState();
  const ubsTile = getTile(s1.tiles, servicedLot.x, servicedLot.z)!;
  assert.equal(ubsTile.building?.constructionStage, 'operational');
  const ubsAfter = s1.mayorObjectives.find((o) => o.id === 'obj_health_ubs')!;
  assert.equal(ubsAfter.completed, true);
  assert.equal(ubsAfter.rewardClaimed, true);
  assert.equal(ubsAfter.progress, 100);
  assert.equal(s1.economy.treasury, treasuryBefore - ubsCost + 25000);

  // Demolishing UBS must revert continuous completion, and rebuilding must NOT grant duplicate reward
  useGameStore.getState().demolishAt(servicedLot.x, servicedLot.z);
  const sDemolished = useGameStore.getState();
  const ubsDemolished = sDemolished.mayorObjectives.find((o) => o.id === 'obj_health_ubs')!;
  assert.equal(ubsDemolished.completed, false, 'Meta contínua deve voltar a incompleta após demolição');
  assert.equal(ubsDemolished.rewardClaimed, true, 'Recompensa já reivindicada deve permanecer marcada');

  const treasuryBeforeRebuild = sDemolished.economy.treasury;
  const lotNow = getTile(sDemolished.tiles, servicedLot.x, servicedLot.z)!;
  const rebuildLandCost = lotNow.ownerType === 'available' ? Math.round(lotNow.landValue * 0.65) : 0;
  useGameStore.getState().setActiveTool('build', 'posto_saude');
  useGameStore.getState().interactWithTile(servicedLot.x, servicedLot.z);
  for (let step = 0; step < 300; step++) {
    useGameStore.getState().advanceSimulation(0.25);
    if (
      getTile(useGameStore.getState().tiles, servicedLot.x, servicedLot.z)?.building
        ?.constructionStage === 'operational'
    ) {
      break;
    }
  }
  useGameStore.getState().advanceSimulation(0.25);
  const sRebuilt = useGameStore.getState();
  assert.equal(sRebuilt.mayorObjectives.find((o) => o.id === 'obj_health_ubs')!.completed, true);
  assert.equal(
    sRebuilt.economy.treasury,
    treasuryBeforeRebuild - (BUILDING_CATALOG.posto_saude.cost + rebuildLandCost),
    'Reconstruir serviço não deve pagar recompensa duplicada',
  );

  // Legacy snapshot hydration without mayorObjectives, appearance, or lifeEvents
  const legacySnap = s1.exportSnapshot();
  delete legacySnap.mayorObjectives;
  const rawCitizens = (legacySnap.citizens as Record<string, unknown>[]).map((raw) => {
    const copy = { ...raw };
    delete copy.appearance;
    delete copy.lifeEvents;
    return copy;
  });
  legacySnap.citizens = rawCitizens;

  const hydrated = hydrateFromSnapshot(legacySnap);
  assert.ok(hydrated, 'Snapshot legado sem mayorObjectives/appearance/lifeEvents deve hidratar sem erro');
  assert.ok(hydrated!.mayorObjectives.length >= 4);
  assert.ok(hydrated!.citizens[0].appearance, 'Cidadãos hidratados recebem aparência determinística');
  assert.ok(
    hydrated!.citizens[0].lifeEvents && hydrated!.citizens[0].lifeEvents.length > 0,
    'Cidadãos hidratados recebem histórico estruturado inicial',
  );
});

test('32. Matriz de colisão, copa vs tronco de árvore e SAT OBB diferenciam obstrução de sobreposição real', () => {
  assert.equal(canCategoriesCollide('pedestrian', 'terrain'), false);
  assert.equal(canCategoriesCollide('pedestrian', 'building'), true);
  assert.equal(canCategoriesCollide('pedestrian', 'vehicle'), true);
  assert.equal(canCategoriesCollide('vehicle', 'building'), true);

  // Tree trunk blocks at human height (~1.72m) only inside trunkRadius, while canopy above 2.05m clears
  const treeObj = {
    id: 'test_tree',
    kind: 'tree' as const,
    category: 'vegetation' as const,
    collisionCategory: 'vegetation' as const,
    tileX: 5,
    tileZ: 5,
    x: 5,
    z: 5,
    rotationRad: 0,
    shape: 'circle' as const,
    halfW: 0.045,
    halfD: 0.045,
    radius: 0.045,
    trunkRadius: 0.045,
    canopyRadius: 0.16,
    canopyMinY: 2.05,
    walkable: false,
  };
  assert.equal(doesTreeBlockAtHeight(5.12, 5.0, 0.06, treeObj, 1.72).hit, false, 'Pedestre passa sob a copa fora do tronco');
  assert.equal(doesTreeBlockAtHeight(5.05, 5.0, 0.06, treeObj, 1.72).hit, true, 'Tronco sólido bloqueia pedestre');
  assert.equal(doesTreeBlockAtHeight(5.12, 5.0, 0.06, treeObj, 2.4).hit, true, 'Copa acima de 2.05m bloqueia volume alto');

  // Exact SAT OBB test
  const boxA = { x: 4, z: 4, halfW: 0.2, halfD: 0.4, rotationRad: 0 };
  const boxB = { x: 4.35, z: 4, halfW: 0.2, halfD: 0.4, rotationRad: 0 };
  const boxC = { x: 4.5, z: 4, halfW: 0.2, halfD: 0.4, rotationRad: 0 };
  assert.equal(testObbOverlap(boxA, boxB).overlap, true);
  assert.equal(testObbOverlap(boxA, boxC).overlap, false);

  // Initial city boots with zero real physical overlaps (collisionHits = prevented attempts != physicalOverlaps)
  const fresh = buildFreshCityState('Teste Física Limpa', 'Prefeito');
  assert.equal(fresh.simStats.physicalOverlaps, 0, 'Cidade inicial deve ter zero sobreposições físicas reais');
});

test('33. Reserva dinâmica de cruzamento, distância de seguimento e suavização de curva evitam colisão veicular', () => {
  const fresh = buildFreshCityState('Teste Tráfego Seguro', 'Prefeito');
  const cache = new UrbanNavigationCache();
  cache.ensureFresh(fresh.tiles, 1);
  const cfg = createDefaultTimeConfig();
  const traffic = createInitialTrafficState();

  // Pick a real intersection node from roadGraph
  const intNode = Array.from(cache.roadGraph.nodes.values()).find((n) => n.isIntersection)!;
  assert.ok(intNode, 'Cidade piloto deve possuir cruzamentos');

  const vEast = {
    id: 'v_east',
    role: 'commuter' as const,
    color: 0x1e40af,
    x: intNode.x - 0.65,
    z: intNode.z,
    yaw: Math.PI / 2,
    speed: 0.45,
    maxSpeed: 0.68,
    originTileKey: tileKey(intNode.x, intNode.z),
    destTileKey: tileKey(intNode.x, intNode.z),
    path: [{ x: intNode.x - 0.65, z: intNode.z }, { x: intNode.x, z: intNode.z }],
    pathIndex: 1,
    waitingAtSignal: false,
    waitingForCrosswalk: false,
    braking: false,
    stoppedTime: 0,
  };
  const vNorth = {
    ...vEast,
    id: 'v_north',
    x: intNode.x,
    z: intNode.z + 0.65,
    yaw: Math.PI,
    path: [{ x: intNode.x, z: intNode.z + 0.65 }, { x: intNode.x, z: intNode.z }],
  };

  assert.equal(
    tryReserveIntersection(traffic.reservedIntersections, intNode.id, vEast, 1, 0, cache.roadGraph.nodes, 1.0),
    true,
  );
  assert.equal(
    tryReserveIntersection(traffic.reservedIntersections, intNode.id, vNorth, 0, -1, cache.roadGraph.nodes, 1.0),
    false,
    'Veículo perpendicular não pode reservar cruzamento já ocupado em direção conflitante',
  );

  // Corner smoothing keeps curve points inside the corner road tile
  const smoothed = smoothVehicleCornerPath([
    { x: intNode.x, z: intNode.z + 1 },
    { x: intNode.x, z: intNode.z },
    { x: intNode.x + 1, z: intNode.z },
  ]);
  assert.ok(smoothed.length > 3, 'Curva de 90 graus deve gerar pontos suaves intermediários');
  for (const pt of smoothed) {
    assert.ok(Number.isFinite(pt.x) && Number.isFinite(pt.z));
  }

  // Step full traffic engine across 4 seconds: vehicles stay OBB-disjoint (0 vehicleOverlaps)
  for (let i = 0; i < 80; i++) {
    stepTrafficEngine(traffic, fresh.tiles, fresh.citizens, cache, 0.05, cfg);
    const report = scanWorldPhysicalOverlaps(fresh.tiles, cache.worldRegistry, [], traffic.vehicles);
    assert.equal(report.vehicleOverlaps, 0, `Sobreposição veicular detectada no tick ${i}: ${report.items.map((x) => x.reason).join('; ')}`);
    // Check OBB validity
    for (const v of traffic.vehicles) {
      const obb = getVehicleObb(v);
      assert.ok(obb.halfW > 0 && obb.halfD > 0);
    }
  }
});

test('34. RVO recíproco mantém dois pedestres sem sobreposição ao cruzar um corredor estreito', () => {
  const fresh = buildFreshCityState('Teste RVO Pedestres', 'Prefeito');
  const cache = new UrbanNavigationCache();
  cache.ensureFresh(fresh.tiles, 1);
  const cfg = createDefaultTimeConfig();

  const swNode = Array.from(cache.pedestrianGraph.nodes.values()).find((n) => n.kind === 'sidewalk')!;
  const a: CitizenAgent = {
    ...fresh.citizens[0],
    insideBuildingId: null,
    benchPhase: null,
    occupiedSpotId: null,
    x: swNode.x - 0.8,
    z: swNode.z,
    yaw: Math.PI / 2,
    currentSpeed: 0.1,
    path: [{ x: swNode.x + 0.8, z: swNode.z }],
    pathIndex: 0,
    behaviorState: 'WalkingToDestination',
    decisionCooldown: 5,
    activityUntilHour: 0,
  };
  const b: CitizenAgent = {
    ...fresh.citizens[1],
    insideBuildingId: null,
    benchPhase: null,
    occupiedSpotId: null,
    x: swNode.x + 0.8,
    z: swNode.z,
    yaw: -Math.PI / 2,
    currentSpeed: 0.1,
    path: [{ x: swNode.x - 0.8, z: swNode.z }],
    pathIndex: 0,
    behaviorState: 'WalkingToDestination',
    decisionCooldown: 5,
    activityUntilHour: 0,
  };

  let minCenterDist = Infinity;
  for (let i = 0; i < 60; i++) {
    stepCitizenBehaviorAndMotion(
      a, [a, b], fresh.tiles, cache, 10, 2, 0.05, 0.002, cfg, fresh.indicators, fresh.economy, false, false, [],
    );
    stepCitizenBehaviorAndMotion(
      b, [a, b], fresh.tiles, cache, 10, 2, 0.05, 0.002, cfg, fresh.indicators, fresh.economy, false, false, [],
    );
    minCenterDist = Math.min(minCenterDist, Math.hypot(a.x - b.x, a.z - b.z));
  }
  assert.ok(
    minCenterDist >= WORLD_SCALE.pedestrianRadiusTile * 1.35,
    `Pedestres devem manter separação mínima sem sobreposição (dist=${minCenterDist.toFixed(4)})`,
  );
});

test('35. Sistema de posicionamento seguro rejeita colisão com pedestre, veículo, orla e registra rejectedPlacements', () => {
  resetStore();
  const s0 = useGameStore.getState();
  const cache = new UrbanNavigationCache();
  cache.ensureFresh(s0.tiles, 1);

  const freeLot = s0.tiles.find(
    (t) =>
      !t.building &&
      t.road === 'none' &&
      t.terrain !== 'waterfront' &&
      !t.conflict &&
      s0.tiles.some((nb) => nb.road !== 'none' && Math.abs(nb.x - t.x) + Math.abs(nb.z - t.z) === 1),
  )!;
  assert.ok(freeLot, 'Deve existir lote livre para testar posicionamento');

  // Pedestrian standing inside lot blocks placement
  const pedOnLot: CitizenAgent = {
    ...s0.citizens[0],
    insideBuildingId: null,
    x: freeLot.x + 0.05,
    z: freeLot.z - 0.04,
  };
  const pedEval = evaluateBuildPlacement(
    s0.tiles,
    freeLot.x,
    freeLot.z,
    'casa_popular',
    s0.economy.treasury,
    s0.developmentLevel,
    false,
    0,
    { registry: cache.worldRegistry, citizens: [pedOnLot], vehicles: [] },
  );
  assert.equal(pedEval.valid, false);
  assert.equal(pedEval.blockedByAgent, 'pedestrian');

  // Pedestrian walking on adjacent sidewalk does NOT falsely block empty lot
  const adjRoad = s0.tiles.find(
    (nb) => nb.road !== 'none' && Math.abs(nb.x - freeLot.x) + Math.abs(nb.z - freeLot.z) === 1,
  )!;
  const dirToLotX = freeLot.x - adjRoad.x;
  const dirToLotZ = freeLot.z - adjRoad.z;
  const pedOnSidewalk: CitizenAgent = {
    ...s0.citizens[0],
    insideBuildingId: null,
    x: adjRoad.x + dirToLotX * 0.445,
    z: adjRoad.z + dirToLotZ * 0.445,
  };
  const swEval = evaluateBuildPlacement(
    s0.tiles,
    freeLot.x,
    freeLot.z,
    'casa_popular',
    s0.economy.treasury,
    s0.developmentLevel,
    false,
    0,
    { registry: cache.worldRegistry, citizens: [pedOnSidewalk], vehicles: [] },
  );
  assert.equal(swEval.valid, true, 'Pedestre na calçada adjacente não deve bloquear lote vazio');

  // Vehicle inside lot blocks placement
  const vehOnLot = {
    ...s0.vehicles[0],
    id: 'veh_block_lot',
    role: 'commuter' as const,
    x: freeLot.x,
    z: freeLot.z,
    yaw: 0,
  };
  const vehEval = evaluateBuildPlacement(
    s0.tiles,
    freeLot.x,
    freeLot.z,
    'casa_popular',
    s0.economy.treasury,
    s0.developmentLevel,
    false,
    0,
    { registry: cache.worldRegistry, citizens: [], vehicles: [vehOnLot] },
  );
  assert.equal(vehEval.valid, false);
  assert.equal(vehEval.blockedByAgent, 'vehicle');

  // Store interactWithTile increments rejectedPlacements on invalid click (waterfront non-leisure)
  const waterfrontLot = s0.tiles.find(
    (t) => t.terrain === 'waterfront' && !t.building && t.road === 'none' && !t.conflict,
  )!;
  assert.ok(waterfrontLot, 'Deve existir lote de orla para testar rejeição');
  const rejectedBefore = s0.simStats.rejectedPlacements ?? 0;
  s0.setActiveTool('build', 'casa_popular');
  s0.interactWithTile(waterfrontLot.x, waterfrontLot.z);
  const afterReject = useGameStore.getState();
  assert.equal(
    afterReject.simStats.rejectedPlacements,
    rejectedBefore + 1,
    'Tentativa inválida de construção deve incrementar rejectedPlacements',
  );
  assert.equal(getTile(afterReject.tiles, waterfrontLot.x, waterfrontLot.z)?.building, null);
});

test('36. Realocação (move) valida destino, rejeita prefeitura e realinha entrada para a via adjacente', () => {
  resetStore();
  const s0 = useGameStore.getState();
  const movableHouse = s0.tiles.find((t) => t.building?.type === 'casa_popular')!;
  const prefeitura = s0.tiles.find((t) => t.building?.type === 'prefeitura')!;
  const destLot = s0.tiles.find(
    (t) =>
      !t.building &&
      t.road === 'none' &&
      t.terrain !== 'waterfront' &&
      !t.conflict &&
      (t.x !== movableHouse.x || t.z !== movableHouse.z) &&
      s0.tiles.some((nb) => nb.road !== 'none' && Math.abs(nb.x - t.x) + Math.abs(nb.z - t.z) === 1),
  )!;
  assert.ok(movableHouse && prefeitura && destLot);

  const prefEval = validateMovePlacement(
    s0.tiles,
    prefeitura.x,
    prefeitura.z,
    destLot.x,
    destLot.z,
    s0.economy.treasury,
    false,
    0,
  );
  assert.equal(prefEval.valid, false);

  const okEval = validateMovePlacement(
    s0.tiles,
    movableHouse.x,
    movableHouse.z,
    destLot.x,
    destLot.z,
    s0.economy.treasury,
    false,
    0,
  );
  assert.equal(okEval.valid, true);
  assert.equal(okEval.hasRoadAccess, true);

  s0.startMoveBuilding(movableHouse.x, movableHouse.z);
  s0.interactWithTile(destLot.x, destLot.z);
  const afterMove = useGameStore.getState();
  const oldTile = getTile(afterMove.tiles, movableHouse.x, movableHouse.z)!;
  const newTile = getTile(afterMove.tiles, destLot.x, destLot.z)!;
  assert.equal(oldTile.building, null);
  assert.equal(newTile.building?.type, 'casa_popular');
  assert.equal(newTile.building?.connectedRoad, true);
  assert.ok(newTile.building?.entranceTile, 'Edifício movido deve ter entranceTile recalculado');
});

test('37. Áudio espacial procedural responde à altitude da câmera, fontes próximas, dia/noite e pausa', () => {
  const muted = computeSpatialAudioMix({
    enabled: false,
    volume: 0.6,
    hourOfDay: 12,
    dt: 0.016,
    greenTiles: 4,
    cameraHeight: 6,
    nearbyVehicles: 5,
    nearbyPedestrians: 10,
    nearFountainOrWater: true,
    isPaused: false,
  });
  assert.equal(muted.masterGain, 0);
  assert.equal(muted.trafficGain, 0);
  assert.equal(muted.waterGain, 0);

  const streetDay = computeSpatialAudioMix({
    enabled: true,
    volume: 0.7,
    hourOfDay: 11,
    dt: 0.016,
    greenTiles: 4,
    cameraHeight: 5,
    nearbyVehicles: 6,
    nearbyPedestrians: 9,
    nearFountainOrWater: true,
    isPaused: false,
  });
  const aerialNight = computeSpatialAudioMix({
    enabled: true,
    volume: 0.7,
    hourOfDay: 23,
    dt: 0.016,
    greenTiles: 4,
    cameraHeight: 28,
    nearbyVehicles: 6,
    nearbyPedestrians: 9,
    nearFountainOrWater: false,
    isPaused: false,
  });
  const pausedStreet = computeSpatialAudioMix({
    enabled: true,
    volume: 0.7,
    hourOfDay: 11,
    dt: 0.016,
    greenTiles: 4,
    cameraHeight: 5,
    nearbyVehicles: 6,
    nearbyPedestrians: 9,
    nearFountainOrWater: true,
    isPaused: true,
  });

  assert.ok(streetDay.proximityFactor > aerialNight.proximityFactor);
  assert.ok(streetDay.trafficGain > aerialNight.trafficGain);
  assert.ok(streetDay.crowdGain > aerialNight.crowdGain);
  assert.ok(streetDay.waterGain > 0);
  assert.equal(aerialNight.waterGain, 0);
  assert.ok(streetDay.birdIntervalSec < 10 && aerialNight.birdIntervalSec >= 999);
  assert.ok(pausedStreet.trafficGain < streetDay.trafficGain);
  assert.ok(pausedStreet.crowdGain < streetDay.crowdGain);
});

test('38. Pontos de aproximação (bancos/paradas) e corredores frontais de portas estão desobstruídos', () => {
  const fresh = buildFreshCityState('Teste Alinhamento Mobiliário', 'Prefeito');
  // Place restaurante too so its terrace furniture and door corridor are validated alongside padaria/parque/residences
  const freeLot = fresh.tiles.find(
    (t) =>
      !t.building &&
      t.road === 'none' &&
      t.terrain !== 'waterfront' &&
      !t.conflict &&
      fresh.tiles.some((nb) => nb.road !== 'none' && Math.abs(nb.x - t.x) + Math.abs(nb.z - t.z) === 1),
  )!;
  assert.ok(freeLot);
  freeLot.building = {
    id: 'b_test_restaurante',
    type: 'restaurante',
    level: 1,
    rotation: 0,
    ownerType: 'private',
    ownerName: 'Restaurante Aurora',
    powered: true,
    watered: true,
    connectedRoad: true,
    builtAtDay: 1,
    condition: 100,
    constructionStage: 'operational',
    constructionProgress: 100,
  };

  const reg = buildUrbanWorldRegistry(fresh.tiles);
  const pedR = WORLD_SCALE.pedestrianRadiusTile;

  // Every seat and bus_wait approach point must be collision-free
  const spots = reg.interactionSpots.filter((s) => s.kind === 'seat' || s.kind === 'bus_wait');
  assert.ok(spots.length >= 4, 'Deve haver bancos e pontos de parada registrados');
  for (const sp of spots) {
    const hit = isCircleBlocked(reg, fresh.tiles, sp.approachX, sp.approachZ, pedR * 0.8, {
      allowedBuildingId: sp.buildingId,
      allowedSpotId: sp.id,
    });
    assert.equal(
      hit.blocked,
      false,
      `Ponto de aproximação ${sp.id} obstruído por ${hit.objectId ?? hit.kind}: ${hit.reason ?? ''}`,
    );
  }

  // Front door corridors for padaria, restaurante and residences must allow clear entry up to threshold
  for (const tile of fresh.tiles) {
    if (!tile.building) continue;
    const dc = reg.doorCorridorsByBuildingId.get(tile.building.id);
    if (!dc) continue;
    const c = Math.cos(dc.rotationRad);
    const s = Math.sin(dc.rotationRad);
    const lx = dc.corridor.localCenterX;
    const lz = dc.corridor.maxLocalZ - 0.08; // ~0.46 tiles (doorway threshold outside building)
    const wx = dc.tileX + lx * c + lz * s;
    const wz = dc.tileZ - lx * s + lz * c;
    const doorHit = isCircleBlocked(reg, fresh.tiles, wx, wz, pedR * 0.75, {
      allowedBuildingId: tile.building.id,
    });
    assert.equal(
      doorHit.blocked,
      false,
      `Corredor frontal de ${tile.building.type} (${tile.building.id}) obstruído por ${doorHit.objectId}: ${doorHit.reason}`,
    );
  }
});

test('39. Integração contínua (120 frames): cidade viva mantém zero sobreposições físicas e HUD limpo', () => {
  resetStore();
  const s0 = useGameStore.getState();
  assert.equal(s0.activeLeftTab, null);
  if (s0.speed === 0) s0.setSpeed(1);

  for (let frame = 0; frame < 120; frame++) {
    useGameStore.getState().advanceSimulation(0.05);
  }

  const sEnd = useGameStore.getState();
  assert.equal(sEnd.activeLeftTab, null);
  assert.ok(sEnd.vehicles.length >= 4, `Esperado >= 4 veículos em circulação, obteve ${sEnd.vehicles.length}`);
  assert.equal(
    sEnd.simStats.vehicleOverlaps ?? 0,
    0,
    'Veículos em circulação contínua não devem ter sobreposições SAT OBB',
  );
  assert.equal(
    sEnd.simStats.staticOverlaps ?? 0,
    0,
    'Objetos estáticos não devem ter sobreposições inválidas',
  );
  assert.equal(
    sEnd.simStats.physicalOverlaps ?? 0,
    0,
    `Simulação de 120 frames deve terminar com zero sobreposições físicas reais (obteve ${sEnd.simStats.physicalOverlaps})`,
  );
});

test('40. Realocação (move), upgradeBuilding e resolveLandConflict(housing) mantêm zonas, residências, empregos e indicadores sincronizados', () => {
  resetStore();
  const s0 = useGameStore.getState();

  // 1. Move an existing residence (casa_popular) to a valid free lot and check citizen homeTileKey, household homeTileKey, and tile.zone
  const homeTile = s0.tiles.find((t) => t.building?.type === 'casa_popular')!;
  const freeDst = s0.tiles.find(
    (t) =>
      !t.building &&
      t.road === 'none' &&
      !t.conflict &&
      t.terrain !== 'waterfront' &&
      [
        getTile(s0.tiles, t.x + 1, t.z),
        getTile(s0.tiles, t.x - 1, t.z),
        getTile(s0.tiles, t.x, t.z + 1),
        getTile(s0.tiles, t.x, t.z - 1),
      ].some((n) => Boolean(n && n.road !== 'none')),
  )!;
  const movedBuildingId = homeTile.building!.id;

  useGameStore.getState().startMoveBuilding(homeTile.x, homeTile.z);
  useGameStore.getState().interactWithTile(freeDst.x, freeDst.z);

  const sMoved = useGameStore.getState();
  const oldTileAfter = getTile(sMoved.tiles, homeTile.x, homeTile.z)!;
  const newTileAfter = getTile(sMoved.tiles, freeDst.x, freeDst.z)!;
  assert.equal(oldTileAfter.building, null);
  assert.equal(oldTileAfter.zone, 'none', 'Lote de origem após realocação deve limpar zone para none');
  assert.equal(newTileAfter.building?.id, movedBuildingId);
  assert.equal(newTileAfter.zone, 'residential');

  const expectedKey = tileKey(freeDst.x, freeDst.z);
  const movedResidents = sMoved.citizens.filter((c) => c.residenceBuildingId === movedBuildingId);
  assert.ok(movedResidents.length > 0, 'Residência movida deve manter moradores vinculados');
  for (const r of movedResidents) {
    assert.equal(r.homeTileKey, expectedKey, 'Morador deve apontar para novo tile após move');
  }
  const movedHh = sMoved.households.filter((h) => h.residenceBuildingId === movedBuildingId);
  assert.ok(movedHh.length > 0);
  for (const hh of movedHh) {
    assert.equal(hh.homeTileKey, expectedKey, 'Família deve apontar para novo tile após move');
  }

  // 2. Upgrade moved residence and verify jobs/housing capacity & households reconcile cleanly
  const capBeforeUpgrade = sMoved.indicators.housingCapacity;
  useGameStore.getState().upgradeBuilding(freeDst.x, freeDst.z);
  const sUpgraded = useGameStore.getState();
  assert.equal(getTile(sUpgraded.tiles, freeDst.x, freeDst.z)?.building?.level, 2);
  assert.ok(
    sUpgraded.indicators.housingCapacity > capBeforeUpgrade,
    'upgradeBuilding deve atualizar capacidade habitacional imediatamente',
  );

  // 3. Resolve a land conflict via housing and verify building lifecycle & zone initialization
  const conflictTile = sUpgraded.tiles.find((t) => Boolean(t.conflict));
  if (conflictTile) {
    useGameStore.getState().resolveLandConflict(conflictTile.x, conflictTile.z, 'housing');
    const sResolved = useGameStore.getState();
    const resolvedTile = getTile(sResolved.tiles, conflictTile.x, conflictTile.z)!;
    assert.equal(resolvedTile.conflict, null);
    assert.equal(resolvedTile.building?.type, 'casa_popular');
    assert.equal(resolvedTile.zone, 'residential');
    assert.ok(
      resolvedTile.building?.constructionStage,
      'Habitação criada via resolveLandConflict deve inicializar ciclo construtivo',
    );
  }
});
