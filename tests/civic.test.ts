import test from 'node:test';
import assert from 'node:assert/strict';
import { civicSummary, createCivicState, normalizeCivicTile, stepCivicDay, isBuildingUsable } from '../src/simulation/civic/civicEngine';
import { buildFreshCityState, hydrateFromSnapshot, useGameStore } from '../src/store/useGameStore';
import { processMonthlyCycle } from '../src/simulation/tickEngine';
import { getResidenceCapacity } from '../src/simulation/agents/householdEngine';
import { getWorkplaceSlotCapacity } from '../src/simulation/agents/employmentEngine';

function scenario() {
  const s = buildFreshCityState();
  const t = s.tiles.find(t => t.building?.type === 'casa_popular')!;
  assert.ok(t);
  t.terrain = 'grass';
  t.civic = normalizeCivicTile(undefined);
  return {s,t};
}

test('A mesma chuva causa menos água e dano com drenagem conservada', () => {
  const a = scenario(), b = scenario();
  b.t.civic!.drainage = 100;
  let ca=createCivicState(), cb=createCivicState();
  for(let d=1; d<=8; d++) {
    ca=stepCivicDay([a.t],[],a.s.economy,a.s.indicators,ca,d,100).civic;
    cb=stepCivicDay([b.t],[],b.s.economy,b.s.indicators,cb,d,100).civic;
  }
  assert.ok(a.t.civic!.depth > b.t.civic!.depth);
  assert.ok((a.t.building!.floodDamage ?? 0) > (b.t.building!.floodDamage ?? 0));
  assert.equal(a.t.building!.floodDamage,100);
  assert.equal(isBuildingUsable(a.t),false);
  assert.equal(getResidenceCapacity(a.t),0);
});

test('Conservação e resíduos alteram a eficiência da rede', () => {
  const a=scenario(), b=scenario();
  a.t.civic!.drainage=b.t.civic!.drainage=100;
  a.t.civic!.upkeep=0; a.t.civic!.litter=100;
  stepCivicDay([a.t],[],a.s.economy,a.s.indicators,createCivicState(),1,100);
  stepCivicDay([b.t],[],b.s.economy,b.s.indicators,createCivicState(),1,100);
  assert.ok(a.t.civic!.depth>b.t.civic!.depth);
});

test('A recuperação acelera o recuo da cheia e as vias reabrem antes de todos os imóveis serem recuperados', () => {
  const s = buildFreshCityState();
  let civic = s.civic;
  for (let day = 1; day <= 12; day++) {
    civic = stepCivicDay(s.tiles, [], s.economy, s.indicators, civic, day, 100).civic;
  }
  assert.ok(civicSummary(s.tiles, s.indicators).blockedRoads > 0);
  civic.defense.active = true;
  for (let day = 13; day <= 17; day++) {
    civic = stepCivicDay(s.tiles, [], s.economy, s.indicators, civic, day, 0).civic;
  }
  const after = civicSummary(s.tiles, s.indicators);
  assert.equal(after.blockedRoads, 0);
  assert.equal(after.urbanFlooded, 0);
  assert.ok(after.destroyed > 0);
  assert.equal(civic.history.at(-1)?.urbanFlooded, 0);
});

test('Evacuação retira vínculos e atividades de uma casa interditada', () => {
  const {s,t}=scenario();
  t.building!.floodDamage=59; t.civic!.depth=0.7;
  const citizen=s.citizens[0]; citizen.homeTileKey=`${t.x},${t.z}`; citizen.residenceBuildingId=t.building!.id;
  citizen.insideBuildingId=t.building!.id;
  stepCivicDay([t],[citizen],s.economy,s.indicators,createCivicState(),1,100);
  assert.equal(citizen.homeTileKey,null);
  assert.equal(citizen.insideBuildingId,null);
  assert.equal(isBuildingUsable(t),false);
  t.building!.type='padaria';
  assert.equal(getWorkplaceSlotCapacity(t),0);
});

test('A previsão e a simulação continuam de forma determinística', () => {
  const a=scenario(), b=scenario();
  let ca=createCivicState(),cb=createCivicState();
  for(let d=1;d<90;d++) {
    ca=stepCivicDay([a.t],[],a.s.economy,a.s.indicators,ca,d).civic;
    cb=stepCivicDay([b.t],[],b.s.economy,b.s.indicators,cb,d).civic;
  }
  assert.deepEqual(ca,cb); assert.deepEqual(a.t.civic,b.t.civic);
});

test('Programas melhoram alimentação e influência ao longo de dias', () => {
  const a=scenario(),b=scenario();
  a.t.safetyCoverage=b.t.safetyCoverage=5;
  a.s.indicators.unemploymentRate=b.s.indicators.unemploymentRate=90;
  let ca=createCivicState(), cb=createCivicState();
  cb.policies.foodAid=true;cb.policies.prevention=true;cb.policies.audit=true;
  for(let d=1;d<=60;d++) {
    ca=stepCivicDay([a.t],[],a.s.economy,a.s.indicators,ca,d,0).civic;
    cb=stepCivicDay([b.t],[],b.s.economy,b.s.indicators,cb,d,0).civic;
  }
  assert.ok(a.t.civic!.food>b.t.civic!.food);
  assert.ok(a.t.civic!.influence>b.t.civic!.influence);
  assert.ok(ca.corruption>cb.corruption);
  assert.ok(a.s.economy.treasury>b.s.economy.treasury);
});

test('Custos diários entram no relatório mensal sem cobrança duplicada', () => {
  const {s,t}=scenario();
  const initial=s.economy.treasury;
  const civic=createCivicState();civic.policies.audit=true;
  stepCivicDay([t],[],s.economy,s.indicators,civic,1,0);
  const paid=s.economy.civicCostsThisMonth!;
  assert.equal(s.economy.treasury,initial-paid);
  const result=processMonthlyCycle({...s, day:1, month:2});
  assert.equal(result.economy.treasury,initial+result.economy.lastMonthlyNet);
  assert.equal(result.economy.civicCostsThisMonth,0);
});

test('Obras, políticas, danos e custos sobrevivem ao salvamento; partidas antigas migram', () => {
  useGameStore.getState().startNewCity();
  const s=useGameStore.getState();
  const t=s.tiles.find(t => t.building)!;
  s.civicAction(t.x,t.z,'drainage');s.toggleCivicPolicy('shelters');
  useGameStore.getState().advanceToNextDay();
  const snapshot=useGameStore.getState().exportSnapshot();
  const restored=hydrateFromSnapshot(snapshot)!;
  assert.ok(restored);
  assert.equal(restored.civic.policies.shelters,true);
  const r=restored.tiles.find(r => r.x===t.x && r.z===t.z)!;
  assert.equal(r.civic!.worksDays,2);
  assert.ok(restored.economy.civicCostsThisMonth!>0);
  delete snapshot.civic;
  (snapshot.tiles as any[]).forEach(t => delete t.civic);
  assert.equal(hydrateFromSnapshot(snapshot)!.civic.policies.shelters,false);
});

test('Sem caixa não é possível executar obras e reparos exigem água baixa', () => {
  useGameStore.getState().startNewCity();
  let s=useGameStore.getState();const t=s.tiles.find(t => t.building)!;
  useGameStore.setState({economy:{...s.economy,treasury:0}});
  s.civicAction(t.x,t.z,'drainage');
  assert.equal(useGameStore.getState().tiles.find(r=>r.x===t.x&&r.z===t.z)!.civic,undefined);
  s=useGameStore.getState();
  t.civic=normalizeCivicTile({depth:0.5});t.building!.floodDamage=100;
  useGameStore.setState({economy:{...s.economy,treasury:1e6}});
  s.civicAction(t.x,t.z,'repair');assert.equal(t.building!.floodDamage,100);
});

test('Dias seguintes e avanço rápido processam a mesma sequência climática', () => {
  useGameStore.getState().startNewCity();
  const snapshot=useGameStore.getState().exportSnapshot();
  useGameStore.getState().advanceToMonthEnd();
  const fast=useGameStore.getState().civic;
  useGameStore.getState().importSnapshot(snapshot);
  for(let i=0;i<30;i++) useGameStore.getState().advanceToNextDay();
  assert.deepEqual(useGameStore.getState().civic,fast);
});

test('Parcelas diárias totalizam exatamente o custo anunciado para o mês', () => {
  const {s,t}=scenario();
  const initial=s.economy.treasury;
  let civic=createCivicState();civic.policies.audit=true;
  for(let d=1;d<=30;d++) civic=stepCivicDay([t],[],s.economy,s.indicators,civic,d,0).civic;
  assert.equal(initial-s.economy.treasury,5000);
  assert.equal(s.economy.civicCostsThisMonth,5000);
});
