import assert from 'node:assert/strict';
import test from 'node:test';
import { createFootPatrols } from '../src/engine/livingCityVisuals';
import { createCivicState, normalizeCivicTile, stepCivicDay } from '../src/simulation/civic/civicEngine';
import { patrolAtHour, stepSafetyOccurrences } from '../src/simulation/civic/publicSafety';
import { buildUrbanWorldRegistry } from '../src/simulation/navigation/worldRegistry';
import { UrbanNavigationCache } from '../src/simulation/navigation/routeCache';
import { createInitialTrafficState, stepTrafficEngine } from '../src/simulation/traffic/trafficEngine';
import { stepOccupations } from '../src/simulation/urban/livingCity';
import { pavementSpeedFactor } from '../src/simulation/urban/roadMaintenance';
import { useGameStore } from '../src/store/useGameStore';
import type { Household } from '../src/types/game';

const state = useGameStore.getState;
const fresh = () => state().startNewCity('Nova Aurora', 'Prefeito');
const houseProject = () => state().tiles.find(tile => tile.building?.id.startsWith('private_'));

test('A cidade inicia e termina uma obra particular sem gastar dinheiro público', () => {
  fresh();
  const initialCash = state().economy.treasury;
  for (let i = 0; i < 4; i++) state().advanceToNextDay();
  const lot = houseProject();
  assert.ok(lot?.building);
  assert.equal(lot.building.ownerType, 'private');
  assert.equal(lot.building.constructionStage, 'construction_site');
  assert.equal(state().economy.treasury, initialCash);
  assert.ok(lot.building.entranceTile);
  assert.ok(state().tiles.find(tile => tile.x === lot.building!.entranceTile!.x && tile.z === lot.building!.entranceTile!.z)?.road !== 'none');
  assert.ok(state().news.some(news => news.headline.includes('iniciou a obra')));
  state().advanceToNextDay();
  assert.equal(houseProject()?.building?.constructionStage, 'operational');
});

test('Via degradada perde velocidade e recapeamento pago leva dois dias e sobrevive ao save', () => {
  fresh();
  const road = state().tiles.find(t => t.road === 'avenida')!;
  const pick = () => state().tiles.find(t => t.x === road.x && t.z === road.z)!;
  const roadWithWear = { ...road, civic: normalizeCivicTile({ pavement: 40 }) };
  useGameStore.setState(s => ({ tiles: s.tiles.map(t => t === road ? roadWithWear : t) }));
  assert.ok(Math.abs(pavementSpeedFactor(pick()) - 0.68) < 1e-9);
  const cash = state().economy.treasury;
  state().maintainRoad(road.x, road.z, 'resurface');
  assert.equal(state().economy.treasury, cash - 13000);
  assert.equal(pick().civic?.pavingDays, 2);
  state().maintainRoad(road.x, road.z, 'resurface');
  assert.equal(state().economy.treasury, cash - 13000);
  const snapshot = JSON.parse(JSON.stringify(state().exportSnapshot()));
  assert.equal(state().importSnapshot(snapshot), true);
  assert.equal(pick().civic?.pavingDays, 2);
  state().advanceToNextDay();
  assert.equal(pick().civic?.pavement, 40);
  state().advanceToNextDay();
  assert.equal(pick().civic?.pavement, 100);
  assert.equal(pavementSpeedFactor(pick()), 1);
});

test('Assentamentos crescem, têm abrigos sólidos e a desocupação preserva as famílias', () => {
  fresh();
  const families: Household[] = state().households.slice(0, 2).map(h => ({
    ...h, residenceBuildingId: null, homeTileKey: null, shelterBuildingId: null,
  }));
  const tiles = state().tiles.map(t => ({ ...t }));
  for (let d = 3; d <= 15; d++) stepOccupations(tiles, families, d);
  const camp = tiles.find(t => t.conflict?.type === 'occupation');
  assert.ok(camp?.conflict);
  assert.equal(camp.conflict.severity, 3);
  assert.deepEqual(camp.conflict.householdIds, families.map(h => h.id));
  const registry = buildUrbanWorldRegistry(tiles);
  assert.equal(registry.objects.filter(obj => obj.id.startsWith(camp.conflict!.id)).length, 3);
  useGameStore.setState({ tiles });
  const findCamp = () => state().tiles.find(t => t.x === camp.x && t.z === camp.z)!.conflict;
  const population = state().indicators.population;
  const citizenIds = state().citizens.map(c => c.id);
  state().requestOccupationClearance(camp.x, camp.z);
  state().dispatchOccupationClearance(camp.x, camp.z);
  assert.equal(findCamp()?.evictionScheduledDay, undefined);
  for (let i = 0; i < 3; i++) state().advanceToNextDay();
  state().dispatchOccupationClearance(camp.x, camp.z);
  assert.ok(findCamp()?.evictionScheduledDay);
  state().advanceToNextDay();
  assert.equal(findCamp(), null);
  assert.equal(state().indicators.population, population);
  assert.deepEqual(state().citizens.map(c => c.id), citizenIds);
});

test('Escala municipal persiste e gera patrulhas na malha viária do bairro', () => {
  fresh();
  state().setPatrolAssignment('day', { district: 1, foot: 2, cars: 1 });
  state().setPatrolAssignment('night', { district: 1, foot: 0, cars: 0 });
  const snapshot = JSON.parse(JSON.stringify(state().exportSnapshot()));
  assert.equal(state().importSnapshot(snapshot), true);
  const { tiles, civic, citizens, timeConfig } = state();
  const nav = new UrbanNavigationCache();
  nav.ensureFresh(tiles, 1, citizens);
  const shift = patrolAtHour(civic.patrol, 10);
  const pedestrianRender = createFootPatrols();
  assert.equal(pedestrianRender(shift, nav, 0.2, []).length, 2);
  assert.equal(pedestrianRender(patrolAtHour(civic.patrol, 22), nav, 0.2, []).length, 0);
  const traffic = createInitialTrafficState();
  for (let i = 0; i < 15; i++) stepTrafficEngine(traffic, tiles, [], nav, 0.05, timeConfig, shift);
  assert.ok(traffic.vehicles.some(v => v.role === 'police' && v.id.startsWith('patrol_')));
  const economy = { ...state().economy };
  const before = economy.treasury;
  stepCivicDay(tiles, [], economy, state().indicators, civic, 1, 0);
  assert.equal(before - economy.treasury, Math.floor((2 * 1800 + 3200) / 30));
});

test('Ocorrências são influenciadas pela escala local e não dependem da renda da pessoa', () => {
  fresh();
  const { tiles } = state();
  const civic = createCivicState();
  const noPatrol = stepSafetyOccurrences(tiles, [], 2, civic.patrol, [], () => 0.12);
  const plan = { ...civic.patrol, day: { district: 1 as const, foot: 6, cars: 4 } };
  const withPatrol = stepSafetyOccurrences(tiles, [], 2, plan, [], () => 0.12);
  assert.ok(noPatrol.length > withPatrol.length);
});

test('Apoio estadual e acolhimento avançam em prazos diferentes e sobrevivem ao save', () => {
  fresh();
  useGameStore.setState(s => ({ civic: { ...s.civic, occurrences: [
    { id: 'reported', x: 10, z: 11, day: 1, kind: 'violencia', armed: false, response: 'aguardando' },
  ] } }));
  state().referSafetyOccurrence('reported', 'stateSupport');
  state().referSafetyOccurrence('reported', 'victimSupport');
  const snapshot = JSON.parse(JSON.stringify(state().exportSnapshot()));
  assert.equal(state().importSnapshot(snapshot), true);
  const reported = () => state().civic.occurrences.find(event => event.id === 'reported')!;
  assert.equal(reported().stateSupport?.dueDay, 4);
  assert.equal(reported().victimSupport?.dueDay, 2);
  state().advanceToNextDay();
  state().advanceToNextDay();
  assert.equal(reported().victimSupport?.received, true);
  assert.equal(reported().stateSupport?.received, false);
  state().advanceToNextDay();
  state().advanceToNextDay();
  assert.equal(reported().stateSupport?.received, true);
  assert.equal(reported().response, 'aguardando');
});
