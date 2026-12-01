import assert from 'node:assert/strict';
import test from 'node:test';
import { normalizeCivicTile, stepCivicDay } from '../src/simulation/civic/civicEngine';
import { contractCommitment, createDrainageContract, stepDrainageContract } from '../src/simulation/civic/drainageContract';
import { districtAt } from '../src/simulation/civic/publicSafety';
import { useGameStore } from '../src/store/useGameStore';

test('Contrato revisado reserva os trechos e paga a obra medida uma única vez após reabrir o save', () => {
  const state = useGameStore.getState;
  state().startNewCity();
  state().authorizeRainResponse();
  useGameStore.setState({ day: 5 }); // Produces a price alert in the deterministic bidding simulation.
  state().authorizeDrainageContract(1);
  const original = state().civic.drainageContract!;
  assert.equal(original.phase, 'project');
  state().authorizeDrainageContract(1);
  assert.strictEqual(state().civic.drainageContract, original);

  const tiles = state().tiles.map(t => ({ ...t, civic: normalizeCivicTile(t.civic) }));
  const economy = { ...state().economy };
  let civic = state().civic;
  for (let day = 5; day <= 15; day++) {
    civic = stepCivicDay(tiles, [], economy, state().indicators, civic, day, 0).civic;
    assert.ok(civic.defense.orders.every(order => order.kind !== 'drainage' ||
      original.sites.every(site => site.x !== order.x || site.z !== order.z)));
    if (day === 9) {
      assert.equal(civic.drainageContract?.finding, 'price_alert');
      assert.equal(contractCommitment(civic.drainageContract), 0);
    }
  }
  const measured = civic.drainageContract!;
  assert.equal(measured.phase, 'payment');
  assert.equal(measured.finding, 'price_corrected');
  assert.ok(measured.bid <= measured.reference);
  assert.equal(measured.spent, 0);
  for (const { x, z } of measured.sites) assert.equal(tiles.find(t => t.x === x && t.z === z)?.civic?.drainage, 85);

  useGameStore.setState({ tiles, civic, economy, day: 16 });
  const saved = JSON.parse(JSON.stringify(state().exportSnapshot()));
  assert.equal(state().importSnapshot(saved), true);
  assert.deepEqual(state().civic.drainageContract, measured);
  const after = stepDrainageContract(state().civic.drainageContract!, tiles, economy, 16);
  assert.equal(after.paid, measured.bid);
  assert.equal(after.contract.phase, 'paid');
  const treasury = economy.treasury;
  assert.equal(stepDrainageContract(after.contract, tiles, economy, 17).paid, 0);
  assert.equal(economy.treasury, treasury);
});

test('Seleção sem proposta encerra o processo sem compromisso nem cobrança', () => {
  useGameStore.getState().startNewCity();
  const { tiles, economy } = useGameStore.getState();
  const avenue = tiles.find(t => t.road === 'avenida')!;
  const district = districtAt(avenue.x);
  const contract = createDrainageContract(tiles, district, 14 - district * 3 - 4)!;
  const started = stepDrainageContract(contract, tiles, economy, contract.dueDay);
  const closed = stepDrainageContract(started.contract, tiles, economy, started.contract.dueDay);
  assert.equal(closed.contract.finding, 'no_bid');
  assert.equal(closed.contract.phase, 'failed');
  assert.equal(contractCommitment(closed.contract), 0);
  assert.equal(closed.paid, 0);
});
