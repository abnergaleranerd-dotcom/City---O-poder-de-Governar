import assert from 'node:assert/strict';
import test from 'node:test';
import { UrbanNavigationCache } from '../src/simulation/navigation/routeCache';
import { getVehicleObb, testObbOverlap } from '../src/simulation/navigation/spatialSafety';
import { createInitialTiles } from '../src/simulation/cityGenerator';
import { createDefaultTimeConfig } from '../src/simulation/core/simulationClock';
import { createInitialTrafficState, stepTrafficEngine } from '../src/simulation/traffic/trafficEngine';

test('Ônibus completam voltas e caminhões chegam ao destino sem colisões no tráfego intenso', () => {
  const tiles = createInitialTiles();
  const cache = new UrbanNavigationCache();
  cache.ensureFresh(tiles, 1);
  const traffic = createInitialTrafficState();
  traffic.spawnCursor = 47;
  const config = { ...createDefaultTimeConfig(), trafficIntensity: 1.5 };
  const completedDeliveries = new Set<string>();
  let previousBusDestination: string | undefined;
  let busLegs = 0;

  for (let frame = 0; frame < 12_000; frame++) {
    stepTrafficEngine(traffic, tiles, [], cache, 0.05, config);

    const bodies = traffic.vehicles.map(vehicle => getVehicleObb(vehicle));
    for (let i = 0; i < bodies.length; i++) {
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
