import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { CivicPanel, CivicLotPanel } from '../src/components/CivicPanel';
import { useGameStore } from '../src/store/useGameStore';

test('Painéis exibem clima, programas, bairros e ações de drenagem', () => {
  useGameStore.getState().startNewCity();
  const panel=renderToStaticMarkup(React.createElement(CivicPanel));
  for(const text of ['Chuva hoje','Amanhã','Coleta e limpeza preventiva','Abrigos e Defesa Civil','Auditoria de contratos','Oeste','Centro','Leste']) assert.ok(panel.includes(text),text);
  const tile=useGameStore.getState().tiles.find(t=>t.building)!;
  const lot=renderToStaticMarkup(React.createElement(CivicLotPanel,{tile}));
  assert.ok(lot.includes('Construir drenagem'));
  assert.ok(lot.includes('Limpar bueiros'));
});
