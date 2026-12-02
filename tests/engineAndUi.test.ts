import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { batchBuildingMeshes } from '../src/engine/buildingModels';
import { getQualityProfile, detectGraphicsCapabilities } from '../src/engine/graphicsConfig';
import {
  createRoadTileSurfaces,
  getTilePadElevation,
  groundHeightAt,
  tileToWorld,
  worldToTile,
} from '../src/engine/terrainAndRoads';
import { createInitialTiles } from '../src/simulation/cityGenerator';
import { GRID_SIZE, TILE_WORLD_SIZE } from '../src/types/game';
import { useGameStore } from '../src/store/useGameStore';
import { createDefaultTimeConfig, SimulationClock } from '../src/simulation/core/simulationClock';

test('Perfis gráficos respeitam limites de hardware e fallback de software WebGL', () => {
  const caps = detectGraphicsCapabilities();
  const capsAgain = detectGraphicsCapabilities();
  assert.ok(['low', 'medium', 'high', 'ultra'].includes(caps.recommendedQuality));
  assert.deepEqual(capsAgain, caps);

  const ultraGpu = getQualityProfile('ultra', false);
  assert.equal(ultraGpu.enablePostProcessing, true);
  assert.equal(ultraGpu.enableBloom, true);
  assert.equal(ultraGpu.shadowMapSize, 4096);
  assert.equal(ultraGpu.textureSize, 1024);

  const highGpu = getQualityProfile('high', false);
  assert.equal(highGpu.enablePostProcessing, false);
  assert.equal(highGpu.shadowMapSize, 2048);

  const softwareUltra = getQualityProfile('ultra', true);
  assert.equal(softwareUltra.enablePostProcessing, false);
  assert.equal(softwareUltra.shadowsEnabled, false);
  assert.equal(softwareUltra.enableWindSway, false);
  assert.ok(getQualityProfile('low', true).pixelRatioCap < softwareUltra.pixelRatioCap);
});

test('Queda de quadros desacopla a passagem do calendário da distância dos agentes', () => {
  const clock = new SimulationClock();
  const config = createDefaultTimeConfig();
  const slowFrame = clock.step(0.1, 1, config, 0.27);
  assert.equal(slowFrame.calendarSimSeconds, 0.27);
  assert.equal(slowFrame.physicalDt, 0.1);
  const afterSuspension = clock.step(0.1, 1, config, 30);
  assert.equal(afterSuspension.calendarSimSeconds, 0.5);
  assert.equal(afterSuspension.physicalDt, 0.1);
  assert.equal(clock.step(0.1, 0, config, 0.27).calendarSimSeconds, 0);
});

test('Terreno contínuo e conversões de coordenadas mantêm consistência e alinhamento', () => {
  const tiles = createInitialTiles();

  const [wx, wz] = tileToWorld(12, 12);
  const back = worldToTile(wx, wz);
  assert.deepEqual(back, [12, 12]);
  assert.equal(worldToTile(100, 100), null);

  // Highland mountains outside playable area rise smoothly above sea level
  const outerMountainY = groundHeightAt(-48, -48, tiles);
  assert.ok(outerMountainY > 2.0, `Expected mountain elevation > 2.0, got ${outerMountainY}`);

  // Bay water drops smoothly below 0 along +Z shoreline
  const bayDepthY = groundHeightAt(0, 38, tiles);
  assert.ok(bayDepthY < 0, `Expected bay depth < 0, got ${bayDepthY}`);

  // Road/developed tiles match deterministic pad elevation
  const roadTile = tiles.find((t) => t.road !== 'none')!;
  const [rwx, rwz] = tileToWorld(roadTile.x, roadTile.z);
  assert.equal(groundHeightAt(rwx, rwz, tiles), getTilePadElevation(roadTile));
});

test('Rua e avenida encontram a mesma borda sem fechar a passagem com meio-fio', () => {
  const tiles = createInitialTiles();
  const getTile = (x: number, z: number) => tiles[z * GRID_SIZE + x];
  const street = getTile(3, 3);
  const avenue = getTile(4, 3);
  street.road = 'rua';
  avenue.road = 'avenida';
  getTile(3, 4).road = 'rua';
  const left = createRoadTileSurfaces(tiles, street);
  const right = createRoadTileSurfaces(tiles, avenue);
  const sharedEdge = tileToWorld(street.x, street.z)[0] + TILE_WORLD_SIZE / 2;

  const seamZ = (geometry: THREE.BufferGeometry) => {
    const position = geometry.getAttribute('position');
    const values = new Set<number>();
    for (let i = 0; i < position.count; i++) {
      if (Math.abs(position.getX(i) - sharedEdge) < 1e-5) values.add(position.getZ(i));
    }
    return [...values].sort((a, b) => a - b);
  };
  assert.equal(seamZ(left.pavement).length, 2);
  assert.deepEqual(seamZ(left.pavement), seamZ(right.pavement));
  assert.deepEqual(seamZ(left.curb), seamZ(right.curb));

  for (const { pavement, curb } of [left, right]) {
    const positions = curb.getAttribute('position');
    const indices = curb.getIndex()!;
    for (let i = 0; i < indices.count; i += 3) {
      const edgeVertices = [0, 1, 2].filter((offset) => {
        return Math.abs(positions.getX(indices.getX(i + offset)) - sharedEdge) < 1e-5;
      });
      assert.ok(edgeVertices.length < 3, 'O meio-fio não deve atravessar a junção');
    }
    pavement.dispose();
    curb.dispose();
  }
});

test('Agrupar fachadas mantém dimensões e posições e conserva o vidro separado', () => {
  const group = new THREE.Group();
  group.position.set(3, 0.05, 4);
  group.rotation.y = Math.PI / 2;
  const facade = new THREE.Group();
  facade.rotation.y = Math.PI / 2;
  group.add(facade);
  const material = new THREE.MeshStandardMaterial();
  const glass = new THREE.MeshStandardMaterial({ transparent: true });
  const geometry = new THREE.BoxGeometry(0.6, 0.6, 0.6);
  const wall = new THREE.Mesh(geometry, material);
  const frame = new THREE.Mesh(geometry, material);
  frame.position.set(0.2, 0.52, -0.15);
  facade.add(frame);
  const pane = new THREE.Mesh(geometry, glass);
  pane.position.set(0.2, 0.5, 0.7);
  group.add(wall, pane);
  const original = new THREE.Box3().setFromObject(group);
  const dispose = batchBuildingMeshes(group, false);
  const optimized = new THREE.Box3().setFromObject(group);
  assert.ok(original.min.distanceTo(optimized.min) < 1e-6);
  assert.ok(original.max.distanceTo(optimized.max) < 1e-6);
  const batch = group.children.find((child) => child instanceof THREE.Mesh && child.material === material);
  assert.ok(batch instanceof THREE.Mesh);
  assert.equal(batch.geometry.getAttribute('position').count, 72);
  assert.ok(group.children.includes(pane));
  let batchDisposed = false;
  batch.geometry.addEventListener('dispose', () => { batchDisposed = true; });
  dispose();
  assert.ok(batchDisposed);
  geometry.dispose();
  material.dispose();
  glass.dispose();
});

test('Store gerencia modos de câmera, qualidade gráfica e acompanhamento sem afetar snapshot', () => {
  useGameStore.getState().startNewCity('Teste Visual', 'Prefeito Visual');
  const store = useGameStore.getState();

  store.setCameraMode('drone');
  assert.equal(useGameStore.getState().cameraMode, 'drone');

  store.followVehicle('veh_0');
  assert.equal(useGameStore.getState().cameraMode, 'follow');
  assert.equal(useGameStore.getState().followedVehicleId, 'veh_0');

  store.selectTile(10, 10);
  assert.equal(useGameStore.getState().followedVehicleId, null);
  assert.equal(useGameStore.getState().cameraMode, 'strategic');

  store.setGraphicsQuality('high');
  assert.equal(useGameStore.getState().graphicsQuality, 'high');

  const snap = useGameStore.getState().exportSnapshot();
  assert.equal('graphicsQuality' in snap, false);
  assert.equal('cameraMode' in snap, false);
  assert.equal('tutorialProgress' in snap, false);
});

test('Checklist interativo de 6 passos valida ações reais do jogador no store', () => {
  useGameStore.getState().startNewCity('Teste Tutorial', 'Prefeito Tutorial');
  useGameStore.setState({
    tutorialProgress: {
      cameraMoved: false,
      citizenInspected: false,
      roadBuilt: false,
      residenceBuilt: false,
      demandChecked: false,
      adminDecisionMade: false,
    },
  });

  const s0 = useGameStore.getState();
  s0.markTutorialStep('cameraMoved');
  assert.equal(useGameStore.getState().tutorialProgress.cameraMoved, true);

  s0.selectCitizen(s0.citizens[0].id);
  assert.equal(useGameStore.getState().tutorialProgress.citizenInspected, true);

  s0.setActiveLeftTab('indicators');
  assert.equal(useGameStore.getState().tutorialProgress.demandChecked, true);

  // Build a road on an empty buildable tile
  const freeForRoad = useGameStore.getState().tiles.find(
    (t) => !t.building && t.road === 'none' && !t.conflict && t.terrain !== 'waterfront',
  )!;
  useGameStore.getState().setActiveTool('build', 'rua');
  useGameStore.getState().interactWithTile(freeForRoad.x, freeForRoad.z);
  assert.equal(useGameStore.getState().tutorialProgress.roadBuilt, true);

  // Build a residence on an empty lot
  const freeForHouse = useGameStore.getState().tiles.find(
    (t) => !t.building && t.road === 'none' && !t.conflict && t.terrain !== 'waterfront',
  )!;
  useGameStore.getState().setActiveTool('build', 'casa_popular');
  useGameStore.getState().interactWithTile(freeForHouse.x, freeForHouse.z);
  assert.equal(useGameStore.getState().tutorialProgress.residenceBuilt, true);

  useGameStore.getState().updateTaxRates({ iptuRate: 2.2 });
  assert.equal(useGameStore.getState().tutorialProgress.adminDecisionMade, true);
});

