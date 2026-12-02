import assert from 'node:assert/strict';
import test from 'node:test';
import { useGameStore } from '../src/store/useGameStore';
import { UrbanNavigationCache } from '../src/simulation/navigation/routeCache';
import { getVehicleObb, testObbOverlap, vehicleTouchesSolid } from '../src/simulation/navigation/spatialSafety';
import { createInitialTiles } from '../src/simulation/cityGenerator';
import { createDefaultTimeConfig } from '../src/simulation/core/simulationClock';
import { createInitialTrafficState, stepTrafficEngine } from '../src/simulation/traffic/trafficEngine';
import { computeBuildingAccess } from '../src/simulation/navigation/obstacleSystem';

test('As entradas dos imóveis com acesso viário ligam-se à calçada sem cortar cercas', () => {
  const tiles = createInitialTiles();
  const cache = new UrbanNavigationCache();
  cache.ensureFresh(tiles, 1);
  const graph = cache.pedestrianGraph;
  const hub = graph.tileNodes.get('11,11')?.find(id => graph.nodes.get(id)!.edges.length > 0);
  assert.ok(hub);
  for (const tile of tiles) {
    if (!tile.building || !computeBuildingAccess(tiles, tile).adjacentRoadTile) continue;
    const entrance = graph.buildingEntranceNode.get(tile.building.id)!;
    assert.ok(cache.getPedestrianPath(hub, entrance).found, tile.building.id);
  }
});

for (const spawnCursor of [1, 47]) {
  test(`Ônibus e caminhões circulam sem colisões em tráfego intenso (sequência ${spawnCursor})`, () => {
    const tiles = createInitialTiles();
    const cache = new UrbanNavigationCache();
    cache.ensureFresh(tiles, 1);
    const traffic = createInitialTrafficState();
    traffic.spawnCursor = spawnCursor;
    const config = { ...createDefaultTimeConfig(), trafficIntensity: 1.5 };
    const completedDeliveries = new Set<string>();
    let previousBusDestination: string | undefined;
    let busLegs = 0;

    for (let frame = 0; frame < 12_000; frame++) {
      stepTrafficEngine(traffic, tiles, [], cache, 0.05, config);

      const bodies = traffic.vehicles.map(vehicle => getVehicleObb(vehicle));
      for (let i = 0; i < bodies.length; i++) {
        assert.equal(vehicleTouchesSolid(bodies[i], cache.worldRegistry), false, `Obstáculo atingido no quadro ${frame}`);
        for (let j = i + 1; j < bodies.length; j++) {
          assert.equal(testObbOverlap(bodies[i], bodies[j]).overlap, false, `Colisão no quadro ${frame}`);
        }
      }

      for (const vehicle of traffic.vehicles) {
        if (vehicle.role === 'bus' || vehicle.role === 'cargo') {
          assert.ok(vehicle.stoppedTime < 30, `${vehicle.id} travou no quadro ${frame}`);
        }
        if (vehicle.role === 'bus' && vehicle.destTileKey !== previousBusDestination) {
          previousBusDestination = vehicle.destTileKey;
          busLegs++;
        }
        if (vehicle.role === 'cargo' && vehicle.pathIndex === vehicle.path.length) {
          completedDeliveries.add(vehicle.id);
        }
      }
    }

    assert.ok(busLegs >= 12, `O ônibus percorreu apenas ${busLegs} trechos`);
    assert.ok(completedDeliveries.size >= 5, `Apenas ${completedDeliveries.size} entregas foram concluídas`);
  });
}

test('Ônibus mantém o circuito na cidade inicial com pedestres ativos', () => {
  const originalRandom = Math.random;
  let seed = 1;
  Math.random = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 2 ** 32;
  };

  try {
    useGameStore.getState().startNewCity();
    let previousBusDestination: string | undefined;
    let busLegs = 0;

    for (let frame = 0; frame < 3600; frame++) {
      const state = useGameStore.getState();
      if (state.activeEvent) state.resolveEventChoice(state.activeEvent.choices[0].id);
      state.advanceSimulation(0.05);

      const bus = useGameStore.getState().vehicles.find(vehicle => vehicle.role === 'bus');
      if (!bus) continue;
      assert.ok(bus.stoppedTime < 32, `O ônibus travou na cidade com pedestres no quadro ${frame}`);
      if (bus.destTileKey !== previousBusDestination) {
        previousBusDestination = bus.destTileKey;
        busLegs++;
      }
    }

    assert.ok(busLegs >= 5, `O ônibus percorreu apenas ${busLegs} trechos com pedestres ativos`);
  } finally {
    Math.random = originalRandom;
  }
});
