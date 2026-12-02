import assert from 'node:assert/strict';
import test from 'node:test';
import { CIVIL_DEFENSE_DAILY_LIMIT, getRecoveryMapStatus, getCivilDefenseQueue, normalizeCivilDefense, recoveryWorkCost, runCivilDefense } from '../src/simulation/civic/civilDefense';
import { findHeavyRain, normalizeCivicTile, stepCivicDay } from '../src/simulation/civic/civicEngine';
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

test('A ordem emitida antes da chuva reduz o pico de alagamentos e preserva moradias', () => {
  function simulate(orderDay: number) {
    const initial = fresh();
    const forecast = findHeavyRain(initial.civic, 1);
    assert.ok(forecast && forecast.day > 3);
    const tiles = initial.tiles.map(tile => ({
      ...tile, building: tile.building ? { ...tile.building } : null, civic: normalizeCivicTile(tile.civic),
    }));
    const economy = { ...initial.economy };
    const indicators = { ...initial.indicators };
    const citizens = initial.citizens.map(c => ({ ...c, needs: { ...c.needs } }));
    let civic = initial.civic;
    let peak = 0;
    for (let day = 1; day <= 15; day++) {
      if (day === orderDay) {
        useGameStore.setState({ civic, day });
        state().authorizeRainResponse();
        civic = state().civic;
      }
      const rain = day >= forecast.day && day < forecast.day + 8 ? 100 : 0;
      civic = stepCivicDay(tiles, citizens, economy, indicators, civic, day, rain).civic;
      peak = Math.max(peak, civic.history.at(-1)!.displaced);
    }
    return { peak, civic, damage: tiles.reduce((sum, t) => sum + (t.building?.floodDamage ?? 0), 0) };
  }
  const early = simulate(1);
  const late = simulate(11);
  const inactive = simulate(Infinity);
  assert.ok(early.peak < late.peak && early.damage < inactive.damage);
  assert.ok(late.civic.rainResponse!.shelterOpen && late.civic.rainResponse!.sheltered > 0);
  assert.ok(late.civic.rainResponse!.sheltered <= 80);
});

test('Balanço da ordem fecha em 90 dias e permanece no salvamento', () => {
  fresh();
  state().authorizeRainResponse();
  state().authorizeRainResponse();
  assert.equal(state().decisionLogs.filter(log => log.text.includes('Preparação para as chuvas autorizada')).length, 1);
  for (let i = 0; i < 3; i++) {
    state().advanceMonths(1);
    if (state().activeEvent) state().resolveEventChoice(state().activeEvent!.choices[0].id);
  }
  const report = state().civic.rainResponse;
  assert.equal(report?.lastDay, 90);
  assert.ok((report?.worksStarted ?? 0) > 0);
  const save = JSON.parse(JSON.stringify(state().exportSnapshot()));
  assert.equal(state().importSnapshot(save), true);
  state().advanceToNextDay();
  assert.deepEqual(state().civic.rainResponse, report);
});

test('Projeção compara a mesma chuva e mantém intactos o caixa e os lotes', async () => {
  const initial = fresh();
  const storm = findHeavyRain(initial.civic, 1)!;
  const { compareRainResponses } = await import('../src/simulation/civic/rainProjection');
  const before = JSON.stringify(initial.exportSnapshot());
  const { early, late } = await compareRainResponses({
    tiles: initial.tiles, citizens: initial.citizens, economy: initial.economy,
    indicators: initial.indicators, civic: initial.civic, day: 1, stormDay: storm.day,
    budget: 60_000, priority: 'drainage',
  });
  assert.equal(early.startedDay, late.startedDay);
  assert.equal(early.lastDay, late.lastDay);
  assert.equal(early.initialRisk, late.initialRisk);
  assert.ok(early.worksStarted > 0);
  assert.ok(early.budgetSpent <= 60_000 && late.budgetSpent <= 60_000);
  assert.equal(JSON.stringify(state().exportSnapshot()), before);
});

test('Limite da operação persiste e a fila respeita a verba restante', () => {
  fresh();
  state().authorizeRainResponse('drainage', 60_000);
  for (let i = 0; i < 6; i++) state().advanceToNextDay();
  const report = state().civic.rainResponse!;
  assert.equal(report.priority, 'drainage');
  assert.equal(report.budget, 60_000);
  assert.ok(report.budgetSpent > 0 && report.budgetSpent <= report.budget);
  assert.ok(report.finalRisk! < report.initialRisk!);
  assert.equal(state().importSnapshot(JSON.parse(JSON.stringify(state().exportSnapshot()))), true);
  assert.deepEqual(state().civic.rainResponse, report);
});

test('Vias reabertas, serviços retomados e reparo de moradias deixam marcas distintas', () => {
  const initial = fresh();
  const road = initial.tiles.find(t => t.road !== 'none')!;
  const service = initial.tiles.find(t => t.building?.type === 'escola')!;
  const house = initial.tiles.find(t => t.building?.type === 'casa_popular')!;
  const testTiles = [
    { ...road, terrain: 'grass' as const, civic: normalizeCivicTile({ depth: 0.5 }) },
    { ...service, terrain: 'grass' as const, civic: normalizeCivicTile({ depth: 0.5 }), building: { ...service.building! } },
    { ...house, civic: normalizeCivicTile(undefined), building: { ...house.building!, floodDamage: 20 } },
  ];
  assert.deepEqual(testTiles.map(tile => getRecoveryMapStatus(tile, 1)), ['blocked', 'serviceClosed', 'home']);
  stepCivicDay(testTiles, [], { ...initial.economy }, { ...initial.indicators }, initial.civic, 2, 0);
  assert.deepEqual(testTiles.map(tile => getRecoveryMapStatus(tile, 2)), ['road', 'serviceOpen', 'home']);
  assert.deepEqual(testTiles.map(tile => getRecoveryMapStatus(tile, 16)), [null, null, 'home']);
});

test('Bombeamento reabre rua e debita a verba reservada uma vez', () => {
  const initial = fresh();
  state().authorizeRainResponse('roads', 60_000);
  const road = {
    ...initial.tiles.find(tile => tile.road === 'rua')!,
    terrain: 'grass' as const,
    civic: normalizeCivicTile({ depth: 1.05, floodDays: 3 }),
  };
  const economy = { ...initial.economy };
  const { civic } = stepCivicDay([road], [], economy, { ...initial.indicators }, state().civic, 1, 0);
  assert.ok(road.civic.depth < 0.45);
  assert.equal(road.civic.roadRecoveryDay, 1);
  assert.equal(civic.rainResponse?.emergencySpent, 1_200);
  assert.equal(civic.rainResponse?.budgetSpent, 1_200);
  assert.equal(initial.economy.treasury - economy.treasury, 1_200);
});

test('Duas pessoas da mesma família acolhidas contam como uma família atendida', () => {
  const initial = fresh();
  state().authorizeRainResponse('shelter', 60_000);
  const house = initial.tiles.find(tile => tile.building?.type === 'casa_popular')!;
  const citizens = initial.citizens.slice(0, 2).map(citizen => ({
    ...citizen, homeTileKey: `${house.x},${house.z}`, householdId: 'mesma-familia', needs: { ...citizen.needs },
  }));
  const flooded = {
    ...house, building: { ...house.building! }, civic: normalizeCivicTile({ depth: 1.5, floodDays: 2, drainage: 85 }),
  };
  const { civic } = stepCivicDay([flooded], citizens, { ...initial.economy }, { ...initial.indicators }, state().civic, 1, 75);
  assert.equal(civic.rainResponse?.sheltered, 2);
  assert.deepEqual(civic.rainResponse?.assistedFamilyIds, ['mesma-familia']);
  assert.equal(civic.rainResponse?.budgetSpent, 300);
});
