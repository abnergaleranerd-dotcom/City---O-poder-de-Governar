import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { CivicPanel, CivicLotPanel } from '../src/components/CivicPanel';
import { useGameStore } from '../src/store/useGameStore';

test('Ordem geral aparece no painel e o inspetor encaminha para a Defesa Civil', () => {
  useGameStore.getState().startNewCity();
  const panel=renderToStaticMarkup(React.createElement(CivicPanel));
  for(const text of ['Chuva hoje','Amanhã','Coleta e limpeza preventiva','Abrigos e Defesa Civil','Auditoria de contratos','Oeste','Centro','Leste']) assert.ok(panel.includes(text),text);
  const tile=useGameStore.getState().tiles.find(t=>t.building)!;
  const lot=renderToStaticMarkup(React.createElement(CivicLotPanel,{tile}));
  assert.ok(panel.includes('Autorizar a Defesa Civil a recuperar a cidade'));
  assert.ok(panel.includes('Aguardando autorização'));
  assert.ok(lot.includes('Abrir ordens da Defesa Civil'));
  assert.doesNotMatch(lot, /Construir drenagem|Limpar bueiros|Reparar \/ reconstruir/);
});
