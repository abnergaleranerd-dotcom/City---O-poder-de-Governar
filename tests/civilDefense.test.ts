import assert from 'node:assert/strict';
import test from 'node:test';
import { CIVIL_DEFENSE_DAILY_LIMIT, getCivilDefenseQueue, normalizeCivilDefense, recoveryWorkCost, runCivilDefense } from '../src/simulation/civic/civilDefense';
import { normalizeCivicTile } from '../src/simulation/civic/civicEngine';
import { useGameStore } from '../src/store/useGameStore';
import type { TileData } from '../src/types/game';

const state = useGameStore.getState;
const fresh = () => {
  state().startNewCity('Vila da Ponte', 'Prefeito');
  return state();
};

test('Ordem geral inicia reparos sem selecionar lotes e contabiliza o gasto uma vez', () => {
  const initial = fresh();
  const road = initial.tiles.find(t => t.road === 'avenida')!;
  const house = initial.tiles.find(t => t.building?.type === 'casa_popular')!;
  const key = (tile: TileData) => initial.tiles.indexOf(tile);
  const tiles = initial.tiles.map(t => ({ ...t, building: t.building ? { ...t.building } : null }));
  tiles[key(road)].civic = normalizeCivicTile({ pavement: 40 });
  tiles[key(house)].building!.floodDamage = 68;
  tiles[key(house)].building!.condition = 32;
  const expected = recoveryWorkCost(tiles[key(road)], 'resurface')! + recoveryWorkCost(tiles[key(house)], 'repair')!;
  const treasury = initial.economy.treasury;
  useGameStore.setState({ tiles, selectedTileCoords: null });
  state().setCivilDefenseActive(true);
  state().advanceToNextDay();
  const started = state();
  assert.equal(started.selectedTileCoords, null);
  assert.equal(started.tiles[key(road)].civic?.pavingDays, 2);
  assert.equal(started.tiles[key(house)].building?.constructionStage, 'remodeling');
  assert.equal(started.economy.treasury, treasury - expected);
  assert.equal(started.economy.civicCostsThisMonth, expected);
  assert.equal(started.civic.history.at(-1)?.cost, expected);
  assert.deepEqual(started.civic.defense.orders.map(work => work.kind), ['repair', 'resurface']);

  const snapshot = JSON.parse(JSON.stringify(started.exportSnapshot()));
  state().setCivilDefenseActive(false);
  assert.equal(state().importSnapshot(snapshot), true);
  assert.equal(state().civic.defense.active, true);
  assert.equal(state().civic.defense.expenditure, expected);
  assert.equal(state().tiles[key(road)].civic?.pavingDays, 2);

  state().setCivilDefenseActive(false);
  state().advanceToNextDay();
  state().advanceToNextDay();
  assert.equal(state().tiles[key(road)].civic?.pavement, 100);
  assert.equal(state().tiles[key(house)].building?.constructionStage, 'operational');
  assert.equal(state().civic.defense.expenditure, expected);
});

test('Equipes priorizam áreas alagadas e respeitam o limite diário sem cobrar duas vezes', () => {
  const initial = fresh();
  const roads = initial.tiles.filter(t => t.road !== 'none').slice(0, 7).map(t => ({
    ...t,
    civic: normalizeCivicTile({ pavement: 45 }),
  }));
  roads[0].civic = normalizeCivicTile({ pavement: 40, depth: 0.45, drainage: 85, upkeep: 20 });
  roads[1].civic = normalizeCivicTile({ pavement: 40, depth: 0.4, floodDays: 3 });
  const economy = { ...initial.economy };
  const first = runCivilDefense(roads, economy, normalizeCivilDefense({ active: true }), 6);
  assert.equal(first.orders.length, CIVIL_DEFENSE_DAILY_LIMIT);
  assert.deepEqual(first.orders.slice(0, 2).map(order => order.kind), ['clean', 'drainage']);
  assert.equal(roads[0].civic.upkeep, 100);
  assert.equal(roads[1].civic.worksDays, 3);
  assert.equal(roads[0].civic.pavingDays, 0);
  assert.equal(roads[1].civic.pavingDays, 0);
  const spent = first.expenditure;
  assert.strictEqual(runCivilDefense(roads, economy, first, 6), first);
  assert.equal(economy.treasury, initial.economy.treasury - spent);
});

test('Com pouco caixa a equipe executa os serviços viáveis e deixa os demais na fila', () => {
  const initial = fresh();
  const road = initial.tiles.find(t => t.road === 'rua')!;
  const school = initial.tiles.find(t => t.building?.type === 'escola')!;
  const tiles = [
    { ...school, building: { ...school.building!, condition: 20 }, civic: normalizeCivicTile(undefined) },
    { ...road, civic: normalizeCivicTile({ pavement: 70 }) },
  ];
  const economy = { ...initial.economy, treasury: 1800 };
  const plan = normalizeCivilDefense({ active: true });
  const result = runCivilDefense(tiles, economy, plan, 1);
  assert.deepEqual(result.orders.map(job => job.kind), ['patch']);
  assert.equal(tiles[0].building!.condition, 20);
  assert.equal(tiles[1].civic.pavement, 94);
  assert.equal(economy.treasury, 200);
  assert.equal(economy.debt, initial.economy.debt);
  assert.equal(getCivilDefenseQueue(tiles).jobs[0]?.kind, 'rehabilitate');
});
