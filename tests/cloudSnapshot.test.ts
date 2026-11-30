import test from 'node:test';
import assert from 'node:assert/strict';
import { encodeCloudSnapshot, decodeCloudSnapshot } from '../src/services/cloudSnapshot';
import { SimulationClock, createDefaultTimeConfig, FIXED_SIM_DT } from '../src/simulation/core/simulationClock';

test('Cloud saves preserve families, social history and nested routes', () => {
  const snapshot = { version:3, tiles:[], citizens:[{path:[[1,2],[3,4]]}], households:[{debt:120}], socialHistory:[{poverty:12}] };
  assert.deepEqual(decodeCloudSnapshot(encodeCloudSnapshot(snapshot)),snapshot);
});
test('Optional undefined fields do not reach Firestore', () => {
  const encoded=encodeCloudSnapshot({tiles:[],citizens:[{id:'a',sittingYaw:undefined}]});
  assert.equal(Object.keys(encoded).length,2);
  assert.deepEqual(decodeCloudSnapshot(encoded),{tiles:[],citizens:[{id:'a'}]});
});
test('Legacy Firestore map saves remain readable', () => {
  const old={tiles:[],cityName:'Cidade antiga'};
  assert.deepEqual(decodeCloudSnapshot(old),old);
});
test('Malformed or corrupted saves are rejected', () => {
  for (const value of [null,[],{}, {format:'city-json-v1',json:'{'}, {format:'city-json-v1',json:'{"cityName":"bad"}'}]) {
    assert.throws(()=>decodeCloudSnapshot(value));
  }
});
test('Oversized payloads fail explicitly before sending to Firestore', () => {
  assert.throws(()=>encodeCloudSnapshot({tiles:[],large:'x'.repeat(910000)}),/tamanho/);
});
test('Nonfinite movement data cannot corrupt cloud saves', () => {
  assert.throws(()=>encodeCloudSnapshot({tiles:[],x:NaN}),/inválidos/);
});
test('Fixed-step locomotion has finite physical time at every supported speed', () => {
  for (const speed of [0.5,1,2,4,8] as const) {
    const step=new SimulationClock().step(0.1,speed,createDefaultTimeConfig());
    assert.ok(Number.isFinite(FIXED_SIM_DT*step.physicalScale));
    assert.ok(Math.abs(step.fixedSteps*FIXED_SIM_DT*step.physicalScale-step.physicalDt)<1e-10);
  }
});
