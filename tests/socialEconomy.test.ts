import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildFreshCityState,
  hydrateFromSnapshot,
  useGameStore,
} from '../src/store/useGameStore';
import { reconcileHouseholds } from '../src/simulation/agents/householdEngine';
import { reconcileWorkplaces } from '../src/simulation/agents/employmentEngine';
import { stepCitizenNeeds } from '../src/simulation/agents/citizenNeeds';
import { processHouseholdMonthlyEconomy } from '../src/simulation/society/householdEconomyEngine';
import { evaluateCityFoodSupply } from '../src/simulation/society/foodSecurityEngine';
import { allocateMonthlySocialAssistance } from '../src/simulation/society/socialAssistanceEngine';
import { SOCIAL_CONFIG } from '../src/simulation/society/socialConfig';
import { CitizenAgent, Household } from '../src/types/game';

function resetStore(cityName = 'Nova Esperança', mayorName = 'Prefeita Clara') {
  useGameStore.getState().startNewCity(cityName, mayorName);
}

test('Cenário A: Perda de emprego -> queda gradual, auxílio social amortece, recolocação recupera reservas e segurança alimentar', () => {
  const fresh = buildFreshCityState('Teste A', 'Prefeito');
  const workers = fresh.citizens.filter((c) => c.employedAtId && c.age >= 22 && c.age < 58);
  assert.ok(workers.length >= 2);
  const targetWorker = workers[0];
  const hh = fresh.households.find((h) => h.memberIds.includes(targetWorker.id));
  assert.ok(hh);

  // Isolate household with just targetWorker and one dependent child, low initial reserve
  const dependent: CitizenAgent = {
    ...fresh.citizens[0],
    id: 'c_dep_a',
    name: `Lucas ${hh.surname}`,
    age: 9,
    profession: 'Estudante',
    education: 'Básico',
    income: 0,
    salary: 0,
    pensionIncome: 0,
    employedAtId: null,
    employedAtName: null,
    employmentStatus: 'estudante',
    homeTileKey: hh.homeTileKey,
    residenceBuildingId: hh.residenceBuildingId,
    householdId: hh.id,
    balance: 0,
  };
  const testCitizens = [targetWorker, dependent];
  const testHh: Household = {
    ...hh,
    memberIds: [targetWorker.id, dependent.id],
    reserves: 250,
    lastProcessedPeriodKey: undefined,
  };
  targetWorker.salary = 2800;
  targetWorker.income = 2800;

  // Month 1 (Employed baseline)
  const m1 = processHouseholdMonthlyEconomy({
    households: [testHh],
    citizens: testCitizens,
    tiles: fresh.tiles,
    economy: fresh.economy,
    politics: fresh.politics,
    population: testCitizens.length,
    housingDeficit: 0,
    day: 30,
    month: 1,
    year: 1,
  });
  const afterM1 = m1.households[0];
  const m1FoodScore = afterM1.foodSecurityScore ?? 0;
  const m1Reserves = afterM1.reserves ?? 0;
  assert.ok(m1FoodScore >= 60, `Esperado segurança alimentar estável empregado, obtido ${m1FoodScore}`);

  // Month 2 & 3: Layoff with tight/low social budget -> reserves burn down & food security drops
  const origWorkId = targetWorker.employedAtId;
  const origWorkName = targetWorker.employedAtName;
  targetWorker.employedAtId = null;
  targetWorker.employedAtName = null;
  targetWorker.income = 0;
  targetWorker.salary = 0;

  const m2 = processHouseholdMonthlyEconomy({
    households: m1.households,
    citizens: testCitizens,
    tiles: fresh.tiles,
    economy: { ...fresh.economy, budgetSocial: 0.4, expenseBreakdown: { ...fresh.economy.expenseBreakdown, socialPrograms: 200 } },
    politics: fresh.politics,
    population: testCitizens.length,
    housingDeficit: 0,
    day: 30,
    month: 2,
    year: 1,
  });
  assert.equal(targetWorker.employmentStatus, 'desempregado');
  assert.equal(targetWorker.unemploymentMonths, 1);
  assert.ok((m2.households[0].reserves ?? 0) <= m1Reserves, 'Perda de emprego consome reservas familiares');

  const m3 = processHouseholdMonthlyEconomy({
    households: m2.households,
    citizens: testCitizens,
    tiles: fresh.tiles,
    economy: { ...fresh.economy, budgetSocial: 0.4, expenseBreakdown: { ...fresh.economy.expenseBreakdown, socialPrograms: 200 } },
    politics: fresh.politics,
    population: testCitizens.length,
    housingDeficit: 0,
    day: 30,
    month: 3,
    year: 1,
  });
  assert.equal(targetWorker.unemploymentMonths, 2);
  assert.ok(
    (m3.households[0].foodSecurityScore ?? 100) < m1FoodScore,
    'Sem proteção suficiente, desemprego prolongado pressiona segurança alimentar',
  );

  // Month 4: Active social protection buffers and stabilizes family food security
  const m4 = processHouseholdMonthlyEconomy({
    households: m3.households,
    citizens: testCitizens,
    tiles: fresh.tiles,
    economy: { ...fresh.economy, budgetSocial: 1.4, expenseBreakdown: { ...fresh.economy.expenseBreakdown, socialPrograms: 18000 } },
    politics: fresh.politics,
    population: testCitizens.length,
    housingDeficit: 0,
    day: 30,
    month: 4,
    year: 1,
  });
  const afterM4 = m4.households[0];
  assert.equal(targetWorker.unemploymentMonths, 3);
  assert.ok((afterM4.socialBenefits ?? 0) > 0, 'Programa social deve atuar quando família perde renda');
  assert.ok(
    (afterM4.foodSecurityScore ?? 0) >= (m3.households[0].foodSecurityScore ?? 0),
    'Auxílio social deve amortecer/estabilizar segurança alimentar',
  );

  // Month 5: Rehire worker and verify gradual recovery
  targetWorker.employedAtId = origWorkId;
  targetWorker.employedAtName = origWorkName;
  targetWorker.salary = 4600;
  targetWorker.income = 4600;

  const m5 = processHouseholdMonthlyEconomy({
    households: m4.households,
    citizens: testCitizens,
    tiles: fresh.tiles,
    economy: fresh.economy,
    politics: fresh.politics,
    population: testCitizens.length,
    housingDeficit: 0,
    day: 30,
    month: 5,
    year: 1,
  });
  const afterM5 = m5.households[0];
  assert.equal(targetWorker.employmentStatus, 'empregado');
  assert.equal(targetWorker.unemploymentMonths, 0);
  assert.ok(
    (afterM5.foodSecurityScore ?? 0) > (m3.households[0].foodSecurityScore ?? 0),
    'Recolocação deve recuperar segurança alimentar',
  );
  assert.ok(
    (afterM5.reserves ?? 0) >= (afterM4.reserves ?? 0),
    'Recolocação deve cessar queima de reservas',
  );
});

test('Cenário B: Família grande de renda básica vs família menor de alta renda — cesta essencial e gasto discricionário progressivo', () => {
  const fresh = buildFreshCityState('Teste B', 'Prefeito');
  const homeTile = fresh.tiles.find((t) => t.building?.type === 'casa_popular');
  assert.ok(homeTile?.building);

  // Household 1: 1 basic worker + 2 children (salary R$ 2.100)
  const wLow: CitizenAgent = {
    ...fresh.citizens[0],
    id: 'b_wlow',
    name: 'Maria Silva',
    age: 34,
    employedAtId: 'work_b1',
    employedAtName: 'Padaria',
    income: 2100,
    salary: 2100,
    balance: 100,
    homeTileKey: `${homeTile.x},${homeTile.z}`,
    residenceBuildingId: homeTile.building.id,
    householdId: 'hh_b_low',
  };
  const d1: CitizenAgent = { ...wLow, id: 'b_d1', name: 'Pedro Silva', age: 8, employedAtId: null, income: 0, salary: 0, balance: 0 };
  const d2: CitizenAgent = { ...wLow, id: 'b_d2', name: 'Ana Silva', age: 12, employedAtId: null, income: 0, salary: 0, balance: 0 };

  // Household 2: 1 high earner (salary R$ 12.000)
  const wHigh: CitizenAgent = {
    ...wLow,
    id: 'b_whigh',
    name: 'Carlos Mendes',
    age: 40,
    employedAtId: 'work_b2',
    income: 12000,
    salary: 12000,
    balance: 5000,
    householdId: 'hh_b_high',
  };

  const hhLow: Household = {
    id: 'hh_b_low',
    surname: 'Silva',
    residenceBuildingId: homeTile.building.id,
    homeTileKey: `${homeTile.x},${homeTile.z}`,
    memberIds: [wLow.id, d1.id, d2.id],
    monthlyRent: 540,
    happiness: 70,
    reserves: 100,
  };
  const hhHigh: Household = {
    id: 'hh_b_high',
    surname: 'Mendes',
    residenceBuildingId: homeTile.building.id,
    homeTileKey: `${homeTile.x},${homeTile.z}`,
    memberIds: [wHigh.id],
    monthlyRent: 540,
    happiness: 80,
    reserves: 5000,
  };

  const res = processHouseholdMonthlyEconomy({
    households: [hhLow, hhHigh],
    citizens: [wLow, d1, d2, wHigh],
    tiles: fresh.tiles,
    economy: { ...fresh.economy, budgetSocial: 0.4, expenseBreakdown: { ...fresh.economy.expenseBreakdown, socialPrograms: 0 } },
    politics: fresh.politics,
    population: 120,
    housingDeficit: 0,
    day: 30,
    month: 1,
    year: 1,
  });

  const lowOut = res.households.find((h) => h.id === 'hh_b_low')!;
  const highOut = res.households.find((h) => h.id === 'hh_b_high')!;

  const foodSupply = evaluateCityFoodSupply(fresh.tiles, 120);
  const expectedLowFood = Math.round((SOCIAL_CONFIG.foodCostAdult + 2 * SOCIAL_CONFIG.foodCostChild) * foodSupply.localPriceMultiplier);
  assert.equal(lowOut.foodExpense, expectedLowFood);
  assert.equal(lowOut.nonEssentialExpenses, 0, 'Sem sobra após essenciais, gasto não essencial deve ser 0');
  assert.ok((highOut.nonEssentialExpenses ?? 0) > 0, 'Família com excedente após essenciais realiza gasto não essencial progressivo');
  assert.ok((lowOut.vulnerabilityScore ?? 0) > (highOut.vulnerabilityScore ?? 0));
});

test('Cenário C: Zero comércio alimentar vs comércio + escola operacional afetam localPriceMultiplier, segurança alimentar e recuperação de fome', () => {
  const withFoodCity = buildFreshCityState('Com Comércio', 'Prefeito');
  const noFoodCity = buildFreshCityState('Sem Comércio', 'Prefeito');

  // Remove all food commerce in noFoodCity
  for (const t of noFoodCity.tiles) {
    if (t.building && ['mercado', 'padaria', 'restaurante', 'shopping'].includes(t.building.type)) {
      t.building = null;
    }
  }

  const supplyWith = evaluateCityFoodSupply(withFoodCity.tiles, withFoodCity.indicators.population);
  const supplyWithout = evaluateCityFoodSupply(noFoodCity.tiles, noFoodCity.indicators.population);

  assert.ok(supplyWith.operationalFoodStores > 0);
  assert.equal(supplyWithout.operationalFoodStores, 0);
  assert.ok(supplyWithout.localPriceMultiplier > supplyWith.localPriceMultiplier);
  assert.ok(supplyWithout.foodSupplyRatio < supplyWith.foodSupplyRatio);

  // Hold the available portion constant to isolate the effect of food security on recovery.
  const hungrySafe: CitizenAgent = {
    ...withFoodCity.citizens[0],
    behaviorState: 'Eating',
    foodProvisionRatio: 1,
    hasCommunityMealAccess: false,
    foodSecurityScore: 85,
    needs: { ...withFoodCity.citizens[0].needs, hunger: 30 },
  };
  const hungryInsecure: CitizenAgent = {
    ...withFoodCity.citizens[0],
    behaviorState: 'Eating',
    foodProvisionRatio: 1,
    hasCommunityMealAccess: false,
    foodSecurityScore: 20,
    needs: { ...withFoodCity.citizens[0].needs, hunger: 30 },
  };

  stepCitizenNeeds(hungrySafe, 1.0, null, withFoodCity.indicators);
  stepCitizenNeeds(hungryInsecure, 1.0, null, noFoodCity.indicators);

  assert.ok((hungrySafe.needs.hunger ?? 0) > (hungryInsecure.needs.hunger ?? 0) + 25);
});

test('Cenário D: Despesas essenciais não pagas viram atrasos (arrears), rolam para dívida formal com juros 2%/mês e nunca geram caixa positivo mágico', () => {
  const fresh = buildFreshCityState('Teste D', 'Prefeito');
  const homeTile = fresh.tiles.find((t) => t.building?.type === 'casa_media');
  assert.ok(homeTile?.building);

  const brokeCitizen: CitizenAgent = {
    ...fresh.citizens[0],
    id: 'd_broke',
    name: 'João Costa',
    age: 35,
    employedAtId: null,
    income: 0,
    salary: 0,
    balance: 0,
    homeTileKey: `${homeTile.x},${homeTile.z}`,
    residenceBuildingId: homeTile.building.id,
    householdId: 'hh_d',
  };
  const hh: Household = {
    id: 'hh_d',
    surname: 'Costa',
    residenceBuildingId: homeTile.building.id,
    homeTileKey: `${homeTile.x},${homeTile.z}`,
    memberIds: [brokeCitizen.id],
    monthlyRent: 1050,
    happiness: 50,
    reserves: 0,
    arrears: 0,
    debt: 0,
  };

  const zeroSocialEcon = {
    ...fresh.economy,
    budgetSocial: 0,
    expenseBreakdown: { ...fresh.economy.expenseBreakdown, socialPrograms: 0 },
  };

  let curHhs = [hh];
  for (let m = 1; m <= 4; m++) {
    const out = processHouseholdMonthlyEconomy({
      households: curHhs,
      citizens: [brokeCitizen],
      tiles: fresh.tiles,
      economy: zeroSocialEcon,
      politics: fresh.politics,
      population: 30,
      housingDeficit: 0,
      day: 30,
      month: m,
      year: 1,
    });
    curHhs = out.households;
  }

  const finalHh = curHhs[0];
  assert.equal(finalHh.reserves, 0, 'Reservas nunca devem ficar negativas nem receber dinheiro mágico');
  assert.ok((finalHh.arrears ?? 0) > 0, 'Contas essenciais não pagas acumulam atrasos (arrears)');
  assert.ok((finalHh.debt ?? 0) > 0, 'Atrasos prolongados rolam para dívida formal');

  // Verify 2% monthly debt interest grows formal debt when no surplus pays it down
  const debtBefore = finalHh.debt ?? 0;
  const out5 = processHouseholdMonthlyEconomy({
    households: curHhs,
    citizens: [brokeCitizen],
    tiles: fresh.tiles,
    economy: zeroSocialEcon,
    politics: fresh.politics,
    population: 30,
    housingDeficit: 0,
    day: 30,
    month: 5,
    year: 1,
  });
  assert.ok((out5.households[0].debt ?? 0) > debtBefore, 'Dívida formal deve acumular juros de 2%/mês');
});

test('Cenário E: Idempotência — chamada duplicada para mesmo (year, month) retorna processedNewPeriod=false sem duplicar histórico', () => {
  const fresh = buildFreshCityState('Teste E', 'Prefeito');
  const hhs = fresh.households.map((h) => ({ ...h, lastProcessedPeriodKey: undefined }));

  const first = processHouseholdMonthlyEconomy({
    households: hhs,
    citizens: fresh.citizens,
    tiles: fresh.tiles,
    economy: fresh.economy,
    politics: fresh.politics,
    population: fresh.indicators.population,
    housingDeficit: fresh.indicators.housingDeficit,
    day: 30,
    month: 2,
    year: 1,
  });
  assert.equal(first.processedNewPeriod, true);
  const reserveAfterFirst = first.households[0].reserves;
  const historyLenAfterFirst = fresh.citizens[0].financialHistory?.length ?? 0;

  const second = processHouseholdMonthlyEconomy({
    households: first.households,
    citizens: fresh.citizens,
    tiles: fresh.tiles,
    economy: fresh.economy,
    politics: fresh.politics,
    population: fresh.indicators.population,
    housingDeficit: fresh.indicators.housingDeficit,
    day: 30,
    month: 2,
    year: 1,
  });
  assert.equal(second.processedNewPeriod, false);
  assert.equal(second.households[0].reserves, reserveAfterFirst);
  assert.equal(fresh.citizens[0].financialHistory?.length ?? 0, historyLenAfterFirst);
});

test('Cenário F: Orçamento social respeita teto <= 35%, prioriza mais vulneráveis, preenche fila de espera e não cobra tesouro duas vezes', () => {
  const fresh = buildFreshCityState('Teste F', 'Prefeito');
  // Create 8 unemployed/low-income households with varying vulnerability
  const testCitizens: CitizenAgent[] = [];
  const testHouseholds: Household[] = [];
  for (let i = 0; i < 8; i++) {
    const c: CitizenAgent = {
      ...fresh.citizens[0],
      id: `f_c_${i}`,
      name: `Cidadão Teste${i}`,
      age: 32,
      employedAtId: null,
      income: 0,
      salary: 0,
      balance: 0,
      householdId: `hh_f_${i}`,
      unemploymentMonths: i >= 4 ? 3 : 1,
    };
    testCitizens.push(c);
    testHouseholds.push({
      id: `hh_f_${i}`,
      surname: `Teste${i}`,
      residenceBuildingId: i === 7 ? null : fresh.citizens[0].residenceBuildingId ?? null,
      homeTileKey: i === 7 ? null : fresh.citizens[0].homeTileKey ?? null,
      occupancyMode: i === 7 ? 'sem_moradia' : 'alugada',
      memberIds: [c.id],
      monthlyRent: 600,
      happiness: 45,
      vulnerabilityScore: 30 + i * 9,
      foodSecurityScore: 65 - i * 7,
      reserves: 0,
    });
  }

  const tightBudgetEcon = {
    ...fresh.economy,
    treasury: 500000,
    budgetSocial: 0.5,
    expenseBreakdown: {
      ...fresh.economy.expenseBreakdown,
      socialPrograms: 3000, // 35% cap = R$ 1.050
    },
  };
  const treasuryBefore = tightBudgetEcon.treasury;

  const batch = allocateMonthlySocialAssistance({
    households: testHouseholds,
    citizensById: new Map(testCitizens.map((c) => [c.id, c])),
    economy: tightBudgetEcon,
    politics: fresh.politics,
    tiles: fresh.tiles,
    totalPopulation: 8, // 1:1 with sample
  });

  assert.equal(batch.summary.assistanceCap, 1050);
  assert.ok(
    batch.summary.assistanceSpent <= batch.summary.assistanceCap,
    `Gasto (${batch.summary.assistanceSpent}) não pode exceder teto de 35% (${batch.summary.assistanceCap})`,
  );
  assert.ok(batch.summary.waitingHouseholds > 0, 'Com orçamento apertado, famílias elegíveis excedentes entram em fila');
  assert.ok(batch.summary.waitingPopulationEstimate > 0);
  // Most vulnerable (hh_f_7, unhoused + highest score) must be served before least vulnerable (hh_f_0)
  const allocMost = batch.allocationsByHouseholdId.get('hh_f_7')!;
  const allocLeast = batch.allocationsByHouseholdId.get('hh_f_0')!;
  assert.ok(allocMost.totalAid > 0 && !allocMost.waiting);
  assert.ok(allocLeast.waiting || allocLeast.totalAid === 0);
  assert.equal(tightBudgetEcon.treasury, treasuryBefore, 'Assistência nunca debita economy.treasury novamente');
});

test('Cenário G: Modos de ocupação (propria vs alugada vs sem_moradia) e continuidade familiar após demolição de casas', () => {
  const fresh = buildFreshCityState('Teste G', 'Prefeito');
  const citizensBefore = fresh.citizens.map((c) => ({ ...c }));
  const originalFamilies = new Set(citizensBefore.map((c) => c.householdId).filter(Boolean));
  assert.ok(originalFamilies.size >= 5);

  // Demolish all residences
  for (const t of fresh.tiles) {
    if (t.building && ['casa_popular', 'casa_media', 'condominio', 'predio_residencial'].includes(t.building.type)) {
      t.building = null;
    }
  }

  const unhousedHhs = reconcileHouseholds(fresh.tiles, citizensBefore, fresh.households, 1, 1, { includeUnhoused: true });
  assert.ok(unhousedHhs.length > 0, 'Com includeUnhoused=true, famílias sem moradia continuam rastreadas');
  assert.ok(
    unhousedHhs.every((h) => h.occupancyMode === 'sem_moradia' && h.residenceBuildingId === null),
    'Todas famílias sem casa recebem occupancyMode sem_moradia',
  );

  // Ensure economic closing gives 0 housingCost to sem_moradia
  const closed = processHouseholdMonthlyEconomy({
    households: unhousedHhs,
    citizens: citizensBefore,
    tiles: fresh.tiles,
    economy: fresh.economy,
    politics: fresh.politics,
    population: fresh.indicators.population,
    housingDeficit: 120,
    day: 30,
    month: 1,
    year: 1,
  });
  assert.ok(closed.households.every((h) => (h.housingCost ?? 0) === 0));
});

test('Cenário H: Progressão multi-mês no store (advanceMonths + advanceToNextDay cruzando virada de mês) sem pular ou duplicar períodos', () => {
  resetStore('Cidade Progressão', 'Prefeita Ana');
  const s0 = useGameStore.getState();
  assert.equal(s0.month, 1);
  assert.equal(s0.year, 1);
  assert.equal(s0.socialHistory.length, 1);

  // Advance 4 months cleanly (dismissing any random civic event that pauses advanceMonths)
  for (let i = 0; i < 4; i++) {
    useGameStore.getState().advanceMonths(1);
    const ev = useGameStore.getState().activeEvent;
    if (ev) useGameStore.getState().resolveEventChoice(ev.choices[0].id);
  }
  const s4 = useGameStore.getState();
  assert.equal(s4.month, 5);
  assert.equal(s4.year, 1);
  assert.equal(s4.socialHistory.length, 5, 'Deve manter M1 inicial + fechamentos M2..M5');
  assert.ok(s4.indicators.socialIndicators);
  assert.ok(s4.households.every((h) => h.lastProcessedPeriodKey === '1-5'));

  // Set day to 30 and step day by day to verify day 30 -> day 1 month rollover processes month 6 cleanly
  useGameStore.setState({ day: 30 });
  useGameStore.getState().advanceToNextDay();
  const s5 = useGameStore.getState();
  assert.equal(s5.day, 1);
  assert.equal(s5.month, 6);
  assert.equal(s5.socialHistory.length, 6);
  assert.ok(s5.households.every((h) => h.lastProcessedPeriodKey === '1-6'));
});

test('Cenário I: Hidratação retrocompatível de save legado v2 sem campos Sprint 01 e exportSnapshot <= 40 chaves Firestore', () => {
  const legacyFresh = buildFreshCityState('Save Legado', 'Prefeito Antigo');
  const legacySnapshot: Record<string, unknown> = {
    version: 2,
    cityName: 'Cidade Legada v2',
    mayorName: 'Prefeito Antigo',
    day: 12,
    month: 4,
    year: 3,
    developmentLevel: 1,
    tiles: legacyFresh.tiles,
    economy: legacyFresh.economy,
    indicators: {
      population: 120,
      jobsTotal: 90,
      employed: 80,
      unemploymentRate: 11,
      housingCapacity: 130,
      housingDeficit: 0,
      popularity: 68,
      safety: 70,
      health: 70,
      education: 65,
      housingIndex: 75,
      mobility: 70,
      qualityOfLife: 70,
      pollution: 15,
      economicDevelopment: 60,
      inequality: 28,
    },
    politics: legacyFresh.politics,
    citizens: legacyFresh.citizens.map((c) => {
      const clone = { ...c };
      delete clone.salary;
      delete clone.pensionIncome;
      delete clone.employmentStatus;
      delete clone.financialHistory;
      delete clone.foodSecurityScore;
      delete clone.vulnerabilityScore;
      return clone;
    }),
    news: [],
    achievements: legacyFresh.achievements,
    decisionLogs: [],
  };

  resetStore();
  const ok = useGameStore.getState().importSnapshot(legacySnapshot);
  assert.equal(ok, true);
  const hydrated = useGameStore.getState();

  assert.equal(hydrated.cityName, 'Cidade Legada v2');
  assert.ok(hydrated.indicators.socialIndicators, 'Deve calcular socialIndicators após hidratação');
  assert.ok(hydrated.households.length > 0, 'Deve reconstruir households na hidratação');
  assert.ok(hydrated.citizens.every((c) => typeof c.foodSecurityScore === 'number' && typeof c.vulnerabilityScore === 'number'));

  const exported = hydrated.exportSnapshot();
  assert.ok(
    Object.keys(exported).length <= 40,
    `exportSnapshot possui ${Object.keys(exported).length} chaves (limite Firestore <= 40)`,
  );
});

test('Simulações comparativas de 12 meses: Administração Eficiente vs Baixo Investimento Social vs Recessão + Recuperação', () => {
  interface SimPoint {
    month: number;
    pop: number;
    treasury: number;
    debt: number;
    povertyRate: number;
    foodInsecurityRate: number;
    avgVuln: number;
    unemp: number;
    coverage: number;
    qol: number;
  }

  function run12Months(mode: 'efficient' | 'low_investment' | 'recession_recovery'): SimPoint[] {
    resetStore(`Sim ${mode}`, 'Prefeito Sim');
    const st = useGameStore.getState();
    function placeOperational(type: 'rede_energia' | 'saneamento' | 'mercado' | 'fabrica_pequena' | 'casa_popular') {
      const cur = useGameStore.getState();
      const tiles = cur.tiles.map((t) => ({ ...t, building: t.building ? { ...t.building } : null }));
      const candidate = tiles.find(
        (t) =>
          !t.building &&
          t.road === 'none' &&
          t.terrain !== 'waterfront' &&
          !t.conflict &&
          tiles.some(
            (n) =>
              n.road !== 'none' &&
              Math.abs(n.x - t.x) + Math.abs(n.z - t.z) === 1,
          ),
      );
      if (!candidate) return;
      candidate.ownerType = type === 'rede_energia' || type === 'saneamento' ? 'public' : 'private';
      candidate.building = {
        id: `sim_${type}_${candidate.x}_${candidate.z}_${Math.random().toString(36).slice(2, 6)}`,
        type,
        level: 1,
        rotation: 0,
        ownerType: candidate.ownerType === 'public' ? 'public' : 'private',
        ownerName: 'Gestão Municipal',
        powered: true,
        watered: true,
        connectedRoad: true,
        builtAtDay: 1,
        condition: 100,
        constructionStage: 'operational',
        constructionProgress: 100,
      };
      const nextCitizens = cur.citizens.map((c) => ({ ...c }));
      reconcileWorkplaces(tiles, nextCitizens);
      useGameStore.setState({ tiles, citizens: nextCitizens });
    }

    if (mode === 'efficient') {
      st.updateBudgets({ budgetSocial: 1.45, budgetEducation: 1.3, budgetHealth: 1.3, budgetTransit: 1.2 });
      st.updateTaxRates({ iptuRate: 1.4, issRate: 2.2 });
      placeOperational('rede_energia');
      placeOperational('saneamento');
      placeOperational('mercado');
      placeOperational('casa_popular');
    } else if (mode === 'low_investment') {
      st.updateBudgets({ budgetSocial: 0.45, budgetEducation: 0.6, budgetHealth: 0.6, budgetTransit: 0.6 });
      st.updateTaxRates({ iptuRate: 3.4, issRate: 5.2 });
    } else {
      // Shock at month 1: close 2 workplaces & cut social budget; recover at month 7 with power + jobs + social boost
      st.updateBudgets({ budgetSocial: 0.6, budgetHealth: 0.85, budgetEducation: 0.85 });
      const tiles = st.tiles.map((t) => ({ ...t, building: t.building ? { ...t.building } : null }));
      let removed = 0;
      for (const t of tiles) {
        if (t.building && ['fabrica_pequena', 'mercado', 'loja'].includes(t.building.type) && removed < 2) {
          t.building = null;
          removed++;
        }
      }
      const nextCitizens = st.citizens.map((c) => ({ ...c }));
      reconcileWorkplaces(tiles, nextCitizens);
      useGameStore.setState({ tiles, citizens: nextCitizens });
    }

    const points: SimPoint[] = [];
    for (let m = 1; m <= 12; m++) {
      if (mode === 'recession_recovery' && m === 7) {
        useGameStore.getState().updateBudgets({ budgetSocial: 1.4, budgetEducation: 1.25 });
        placeOperational('rede_energia');
        placeOperational('saneamento');
        placeOperational('fabrica_pequena');
        placeOperational('mercado');
      }

      useGameStore.getState().advanceMonths(1);
      // Dismiss blocking random events if any appeared during simulation
      if (useGameStore.getState().activeEvent) {
        const ev = useGameStore.getState().activeEvent!;
        useGameStore.getState().resolveEventChoice(ev.choices[0].id);
      }
      const snap = useGameStore.getState();
      const soc = snap.indicators.socialIndicators!;
      points.push({
        month: m,
        pop: snap.indicators.population,
        treasury: Math.round(snap.economy.treasury),
        debt: Math.round(snap.economy.debt),
        povertyRate: soc.povertyRate,
        foodInsecurityRate: soc.foodInsecurityRate,
        avgVuln: soc.averageVulnerability,
        unemp: soc.realUnemploymentRate,
        coverage: soc.socialAssistanceCoverage,
        qol: snap.indicators.qualityOfLife,
      });
    }
    return points;
  }

  const eff = run12Months('efficient');
  const low = run12Months('low_investment');
  const rec = run12Months('recession_recovery');

  console.log('\n=== SIMULAÇÃO COMPARATIVA 12 MESES ===');
  for (const [label, arr] of [
    ['Administração Eficiente', eff],
    ['Baixo Investimento Social', low],
    ['Recessão (M1-6) -> Recuperação (M7-12)', rec],
  ] as const) {
    console.log(`\n[${label}]`);
    for (const idx of [0, 5, 11]) {
      const p = arr[idx];
      console.log(
        `  M${p.month}: pop=${p.pop}, caixa=${p.treasury}, div=${p.debt}, pobreza=${p.povertyRate}%, insegAlim=${p.foodInsecurityRate}%, vuln=${p.avgVuln}, desemp=${p.unemp}%, cob=${p.coverage}%, qol=${p.qol}`,
      );
    }
  }

  const effEnd = eff[11];
  const lowEnd = low[11];
  assert.ok(
    effEnd.coverage >= lowEnd.coverage,
    `Administração eficiente deve ter maior/igual cobertura assistencial (${effEnd.coverage}% vs ${lowEnd.coverage}%)`,
  );
  assert.ok(
    effEnd.qol > lowEnd.qol,
    `Administração eficiente deve alcançar maior QoL em 12 meses (${effEnd.qol} vs ${lowEnd.qol})`,
  );
  assert.ok(
    effEnd.foodInsecurityRate <= lowEnd.foodInsecurityRate,
    `Administração eficiente deve ter menos insegurança alimentar (${effEnd.foodInsecurityRate}% vs ${lowEnd.foodInsecurityRate}%)`,
  );
  assert.ok(
    rec[11].unemp < rec[5].unemp && rec[11].coverage >= rec[5].coverage,
    `Cenário de recessão + recuperação deve reduzir desemprego (${rec[5].unemp}% -> ${rec[11].unemp}%) e ampliar proteção (${rec[5].coverage}% -> ${rec[11].coverage}%)`,
  );
});
