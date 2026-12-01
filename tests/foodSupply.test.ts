import test from 'node:test';
import assert from 'node:assert/strict';
import { createInitialTiles } from '../src/simulation/cityGenerator';
import { stepCitizenNeeds } from '../src/simulation/agents/citizenNeeds';
import { normalizeCivic, normalizeCivicTile } from '../src/simulation/civic/civicEngine';
import { evaluateCityFoodSupply } from '../src/simulation/society/foodSecurityEngine';
import { normalizeFoodSupplyPlan, stepFoodSupply } from '../src/simulation/society/foodSupply';
import { recomputeCityGridMetrics } from '../src/simulation/tickEngine';
import { buildFreshCityState } from '../src/store/useGameStore';
import { GRID_SIZE } from '../src/types/game';

test('Bloqueio na rota reduz estoque e uma ordem geral mantém as refeições até a reabertura', () => {
  const fresh = buildFreshCityState();
  const tiles = createInitialTiles();
  const market = tiles.find(tile => tile.building?.type === 'mercado')!.building!;
  for (const tile of tiles) {
    if (tile.building?.type !== 'prefeitura') tile.building = null;
    tile.road = 'none';
  }
  const at = (x: number, z: number) => tiles[z * GRID_SIZE + x];
  for (let x = 11; x <= 18; x++) at(x, 10).road = 'rua';
  const destination = at(18, 11);
  destination.building = { ...market };
  destination.civic = normalizeCivicTile(undefined);
  at(15, 10).civic = normalizeCivicTile({ depth: 0.65 });

  const residents = [{ ...fresh.citizens[0], homeTileKey: '18,12' }];
  const economy = { ...fresh.economy };
  const startingCash = economy.treasury;
  const run = (plan: ReturnType<typeof normalizeFoodSupplyPlan>, day: number) =>
    stepFoodSupply(tiles, residents, 150, economy, plan, day);
  let plan = run(normalizeFoodSupplyPlan(undefined), 1);
  assert.equal(plan.districts[2].stock, 58);
  assert.equal(plan.districts[2].blockedShops, 1);
  assert.equal(economy.treasury, startingCash);
  plan = run({ ...plan, active: true }, 2);
  assert.equal(plan.districts[2].stock, 16);
  assert.equal(plan.districts[2].emergencyMeals, 150);
  assert.equal(economy.treasury, startingCash - 3150);
  assert.equal(economy.civicCostsThisMonth, 3150);
  assert.strictEqual(run(plan, 2), plan);
  assert.equal(economy.treasury, startingCash - 3150);

  const restored = normalizeCivic(JSON.parse(JSON.stringify({ foodSupply: plan }))).foodSupply;
  assert.deepEqual(restored, plan);
  at(15, 10).civic = normalizeCivicTile(undefined);
  plan = run(restored, 3);
  assert.equal(plan.districts[2].blockedShops, 0);
  assert.ok(plan.districts[2].stock > 16);
  assert.equal(plan.districts[2].emergencyMeals, 0);
  assert.equal(economy.treasury, startingCash - 3150);
});

test('Estoque disponível melhora a saciedade e falta de estoque encarece a cesta', () => {
  const fresh = buildFreshCityState();
  const market = fresh.tiles.find(tile => tile.building?.type === 'mercado')!;
  const makeCitizen = (score: number, provision: number) => ({
    ...fresh.citizens[0], behaviorState: 'Eating' as const, foodSecurityScore: score,
    foodProvisionRatio: provision, hasCommunityMealAccess: false,
    needs: { ...fresh.citizens[0].needs, hunger: 30 },
  });
  const secure = makeCitizen(85, 0.6);
  const insecure = makeCitizen(20, 0.6);
  const unableToEat = makeCitizen(85, 0);
  for (const citizen of [secure, insecure, unableToEat]) stepCitizenNeeds(citizen, 1, market, fresh.indicators);
  assert.ok(secure.needs.hunger! > insecure.needs.hunger! + 25);
  assert.equal(unableToEat.needs.hunger, 30);
  const normal = evaluateCityFoodSupply([market], 150);
  market.civic = normalizeCivicTile({ foodStock: 0 });
  const empty = evaluateCityFoodSupply([market], 150);
  const atEmptyShop = makeCitizen(85, 1);
  stepCitizenNeeds(atEmptyShop, 1, market, fresh.indicators);
  assert.equal(atEmptyShop.needs.hunger, 30);
  assert.equal(empty.operationalFoodStores, 0);
  assert.ok(empty.localPriceMultiplier > normal.localPriceMultiplier);
});

test('Vagas do comércio aparecem no total quando água e energia permitem a reabertura', () => {
  const fresh = buildFreshCityState();
  const tiles = createInitialTiles();
  const market = tiles.find(tile => tile.building?.type === 'mercado')!;
  const power = tiles.find(tile => tile.building?.type === 'rede_energia')!;
  const water = tiles.find(tile => tile.building?.type === 'saneamento')!;
  const powerPlant = power.building!;
  const waterPlant = water.building!;
  for (const tile of tiles) if (tile !== market) tile.building = null;
  assert.equal(recomputeCityGridMetrics(tiles, fresh.economy, fresh.politics).jobsTotal, 0);
  power.building = powerPlant;
  water.building = waterPlant;
  const grid = recomputeCityGridMetrics(tiles, fresh.economy, fresh.politics);
  assert.equal(market.building?.powered, true);
  assert.equal(market.building?.watered, true);
  assert.ok(grid.jobsTotal >= 36);
});
