import assert from 'node:assert/strict';
import test from 'node:test';
import { GRID_SIZE, type RoadVehicleSim } from '../src/types/game';
import {
  getLocalSaveForRecovery,
  preserveRejectedLocalSave,
  saveCityLocal,
} from '../src/services/persistence';
import { createInitialTiles } from '../src/simulation/cityGenerator';
import { createDefaultTimeConfig } from '../src/simulation/core/simulationClock';
import { UrbanNavigationCache } from '../src/simulation/navigation/routeCache';
import { createInitialTrafficState, stepTrafficEngine } from '../src/simulation/traffic/trafficEngine';
import { useGameStore } from '../src/store/useGameStore';

test('O autosave preserva o conteúdo rejeitado mesmo quando falta espaço para a cópia', () => {
  const key = 'city_tycoon_4d_save_v1';
  const original = '{"save-incompleto":';
  const entries = new Map([[key, original]]);
  let quotaExceeded = true;
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: {
      get length() { return entries.size; },
      key: (index: number) => Array.from(entries.keys())[index] ?? null,
      getItem: (name: string) => entries.get(name) ?? null,
      setItem: (name: string, value: string) => {
        if (quotaExceeded && name !== key) throw new Error('Armazenamento cheio');
        entries.set(name, value);
      },
    },
  });
  try {
    assert.equal(preserveRejectedLocalSave(), false);
    assert.equal(saveCityLocal({ cityName: 'Partida nova' }), false);
    assert.equal(entries.get(key), original);
    assert.equal(getLocalSaveForRecovery(), original);

    quotaExceeded = false;
    assert.equal(saveCityLocal({ cityName: 'Partida nova' }), true);
    assert.equal(getLocalSaveForRecovery(), original);
    assert.equal(JSON.parse(entries.get(key)!).cityName, 'Partida nova');
  } finally {
    if (descriptor) Object.defineProperty(globalThis, 'localStorage', descriptor);
    else Reflect.deleteProperty(globalThis, 'localStorage');
  }
});

test('Uma ambulância espera a via reabrir e libera o chamado se a via sob ela for demolida', () => {
  const tiles = createInitialTiles().map(tile => ({ ...tile, building: null, road: 'none' as typeof tile.road }));
  for (let x = 8; x <= 10; x++) tiles[8 * GRID_SIZE + x].road = 'rua';
  const road = tiles[8 * GRID_SIZE + 9];
  const origin = tiles[8 * GRID_SIZE + 8];
  const state = createInitialTrafficState();
  const cache = new UrbanNavigationCache();
  cache.ensureFresh(tiles, 1);

  const ambulance: RoadVehicleSim = {
    id: 'test-ambulance', role: 'ambulance', color: 0xffffff, x: 8, z: 8,
    yaw: Math.PI / 2, speed: 0.2, maxSpeed: 0.56, originTileKey: '8,8', destTileKey: '10,8',
    incidentTileKey: '10,8', path: cache.getRoadPath('8,8', '10,8').points,
    pathIndex: 1, waitingAtSignal: false, waitingForCrosswalk: false, braking: false, stoppedTime: 0,
  };
  state.vehicles.push(ambulance);
  state.dispatches.push({
    id: 'test-dispatch', kind: 'ambulance', stationTileKey: '8,8', targetTileKey: '10,8',
    vehicleId: ambulance.id, status: 'en_route', timer: 0, description: 'Atendimento de teste',
  });

  road.road = 'none';
  cache.ensureFresh(tiles, 2, undefined, state.vehicles);
  const settings = createDefaultTimeConfig();
  stepTrafficEngine(state, tiles, [], cache, 0.05, settings);
  assert.equal(ambulance.routeBlocked, true);
  assert.equal(ambulance.x, 8);
  assert.equal(ambulance.speed, 0);
  assert.equal(state.dispatches[0].status, 'en_route');
  assert.ok(state.vehicles.includes(ambulance));

  road.road = 'rua';
  cache.ensureFresh(tiles, 3, undefined, state.vehicles);
  stepTrafficEngine(state, tiles, [], cache, 0.05, settings);
  assert.equal(ambulance.routeBlocked, false);
  assert.ok(ambulance.x > 8, 'A mesma ambulância deve retomar a viagem');

  for (let x = 8; x <= 10; x++) tiles[8 * GRID_SIZE + x].road = 'none';
  assert.equal(origin.road, 'none');
  cache.ensureFresh(tiles, 4, undefined, state.vehicles);
  stepTrafficEngine(state, tiles, [], cache, 0.05, settings);
  assert.equal(state.dispatches.length, 0);
  assert.equal(state.vehicles.length, 0);
});

test('A primeira tempestade afeta a construção da mesma forma ao avançar dias ou fechar o mês', () => {
  useGameStore.getState().startNewCity();
  const { tiles, civic } = useGameStore.getState();
  const tile = tiles.find(item => item.building?.type === 'casa_popular')!;
  tile.terrain = 'grass';
  tile.building!.constructionStage = 'under_construction';
  tile.building!.constructionProgress = 80;
  useGameStore.setState({ day: 29, civic: { ...civic, forecast: 150 } });
  const snapshot = JSON.stringify(useGameStore.getState().exportSnapshot());
  const index = tile.z * GRID_SIZE + tile.x;
  const damage = () => useGameStore.getState().tiles[index].building?.floodDamage;

  useGameStore.getState().advanceToMonthEnd();
  const fastDamage = damage();

  assert.equal(useGameStore.getState().importSnapshot(JSON.parse(snapshot)), true);
  useGameStore.getState().advanceToNextDay();
  useGameStore.getState().advanceToNextDay();
  assert.ok((fastDamage ?? 0) > 0, 'A construção deve estar operacional quando a chuva forte chega');
  assert.equal(damage(), fastDamage);
});
