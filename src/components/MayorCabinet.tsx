import { useMemo, useState } from 'react';
import { ArrowRight, CloudRain, MapPin } from 'lucide-react';
import { useGameStore } from '../store/useGameStore';
import { civicSummary, findHeavyRain, POLICY_COSTS } from '../simulation/civic/civicEngine';
import {
  CIVIL_DEFENSE_DAILY_LIMIT, CIVIL_DEFENSE_WORK_LABELS, getCivilDefenseQueue,
  getRainWorkBudget, getRecoveryMapStatus, RAIN_BUDGET_OPTIONS, RAIN_PRIORITIES, RAIN_PROGRAM_DAYS, SHELTER_CAPACITY,
  type RainPriority,
} from '../simulation/civic/civilDefense';
import { DISTRICT_NAMES, districtAt, OCCURRENCE_LABELS, type District } from '../simulation/civic/publicSafety';
import type { compareRainResponses } from '../simulation/civic/rainProjection';
import { CONTRACT_PHASE_LABELS, contractCommitment, createDrainageContract, isContractActive } from '../simulation/civic/drainageContract';

const money = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL', maximumFractionDigits: 0 });
const card = 'rounded-lg border border-[#CBC5B5] bg-[#FCFAF4] p-3';
const findings = {
  none: '',
  price_alert: 'A proposta ficou acima da estimativa. A Controladoria está verificando o preço.',
  price_corrected: 'A revisão da Controladoria corrigiu o preço antes da assinatura.',
  scope_adjusted: 'A fiscalização descontou trechos que ficaram fora da entrega.',
  no_bid: 'A seleção terminou sem proposta válida. A prefeitura pode autorizar outro processo.',
  no_work: 'O projeto perdeu o objeto. O processo foi encerrado sem pagamento.',
};

function DrainageContractPanel() {
  const contract = useGameStore(s => s.civic.drainageContract);
  const tiles = useGameStore(s => s.tiles);
  const treasury = useGameStore(s => s.economy.treasury);
  const day = useGameStore(s => (s.year - 1) * 360 + (s.month - 1) * 30 + s.day);
  const ended = useGameStore(s => Boolean(s.endGameReport));
  const authorize = useGameStore(s => s.authorizeDrainageContract);
  const [district, setDistrict] = useState<District>(1);
  const active = isContractActive(contract);
  const estimate = active ? null : createDrainageContract(tiles, district, day);
  const committed = contractCommitment(contract);

  return (
    <section className={card} aria-label="Contratação de drenagem">
      <h3 className="font-semibold">Contratação de drenagem</h3>
      {contract && (
        <>
          <p className="mt-1.5 font-semibold">{DISTRICT_NAMES[contract.district]} · {CONTRACT_PHASE_LABELS[contract.phase]}</p>
          <dl className="mt-2 grid grid-cols-2 gap-2">
            <div><dt>Verba autorizada</dt><dd className="font-semibold">{money.format(contract.authorized)}</dd></div>
            <div><dt>Comprometido</dt><dd className="font-semibold">{money.format(committed)}</dd></div>
            <div><dt>Caixa após compromisso</dt><dd className="font-semibold">{money.format(Math.max(0, treasury - committed))}</dd></div>
            <div><dt>Pago</dt><dd className="font-semibold">{money.format(contract.spent)}</dd></div>
          </dl>
          {findings[contract.finding] && <p className="mt-2">{findings[contract.finding]}</p>}
          {contract.extensionDays > 0 && <p className="mt-2">Prazo prorrogado em {contract.extensionDays} d por alagamento.</p>}
          {contract.blocker === 'cash' && <p className="mt-2 font-semibold text-[#795122]">Pagamento aguarda saldo no caixa.</p>}
          {contract.blocker === 'flood' && <p className="mt-2 font-semibold text-[#795122]">A obra aguarda a água baixar.</p>}
          {active && contract.blocker === 'none' && (
            <p className="mt-2">Próxima etapa {contract.dueDay > day ? `em ${contract.dueDay - day} d` : 'no próximo avanço do calendário'}.</p>
          )}
        </>
      )}
      {!active && (
        <div className="mt-2 space-y-2">
          <label className="flex items-center gap-2">
            Bairro
            <select value={district} onChange={event => setDistrict(Number(event.target.value) as District)}
              className="rounded border border-[#CBC5B5] bg-white px-2 py-1">
              {DISTRICT_NAMES.map((name, index) => <option key={name} value={index}>{name}</option>)}
            </select>
          </label>
          <p>{estimate ? `${estimate.sites.length} trechos · estimativa de ${money.format(estimate.reference)}.`
            : 'O bairro está sem trechos disponíveis para esta obra.'}</p>
          {estimate && treasury < estimate.authorized && <p>Caixa insuficiente para autorizar a obra.</p>}
          <button type="button" onClick={() => authorize(district)}
            disabled={ended || !estimate || treasury < estimate.authorized}
            className="w-full rounded border border-[#9DAFA2] px-2.5 py-2 text-left font-semibold text-[#2D4D42] hover:bg-[#E9EEE8] disabled:opacity-50">
            Autorizar contratação de drenagem
          </button>
        </div>
      )}
    </section>
  );
}

function CityServicesPanel() {
  const indicators = useGameStore(s => s.indicators);
  const occurrences = useGameStore(s => s.civic.occurrences);
  const ended = useGameStore(s => Boolean(s.endGameReport));
  const refer = useGameStore(s => s.referSafetyOccurrence);
  const openTab = useGameStore(s => s.setActiveLeftTab);
  const social = indicators.socialIndicators;
  const cases = occurrences.filter(event => event.kind !== 'furto').slice(0, 3);
  const button = 'rounded border border-[#CBC5B5] px-2 py-1 font-semibold text-[#2D4D42] hover:bg-[#E9EEE8] disabled:opacity-50';

  return (
    <section className={card} aria-label="Serviços e segurança">
      <h3 className="font-semibold">Serviços e segurança</h3>
      <dl className="mt-2 grid grid-cols-2 gap-2">
        <div><dt>Déficit habitacional</dt><dd className="font-semibold">{indicators.housingDeficit}</dd></div>
        <div><dt>Desemprego</dt><dd className="font-semibold">{indicators.unemploymentRate}%</dd></div>
        {social && <div><dt>Insegurança alimentar</dt><dd className="font-semibold">{social.foodInsecurityRate}%</dd></div>}
        <div><dt>Ocorrências recentes</dt><dd className="font-semibold">{occurrences.length}</dd></div>
      </dl>
      <div className="mt-2 flex flex-wrap gap-2">
        <button type="button" className={button} onClick={() => openTab('social')}>Observatório Social</button>
        <button type="button" className={button} onClick={() => openTab('defense')}>Patrulhas e abastecimento</button>
        <button type="button" className={button} onClick={() => openTab('politics')}>Câmara</button>
      </div>
      {cases.length > 0 && <ul className="mt-3 space-y-2">
        {cases.map(event => <li key={event.id} className="space-y-1.5 border-t border-[#E7E1D4] pt-2">
          <p className="font-semibold">{OCCURRENCE_LABELS[event.kind]} · {DISTRICT_NAMES[districtAt(event.x)]}</p>
          <div className="flex flex-wrap gap-2">
            {event.stateSupport
              ? <span>{event.stateSupport.received ? 'Resposta do Estado recebida' : 'Aguardando resposta do Estado'}</span>
              : <button type="button" className={button} disabled={ended} onClick={() => refer(event.id, 'stateSupport')}>Solicitar apoio do Estado</button>}
            {event.victimSupport
              ? <span>{event.victimSupport.received ? 'Acolhimento iniciado' : 'Aguardando acolhimento'}</span>
              : <button type="button" className={button} disabled={ended} onClick={() => refer(event.id, 'victimSupport')}>Encaminhar para acolhimento</button>}
          </div>
        </li>)}
      </ul>}
    </section>
  );
}

export function MayorCabinet() {
  const cityName = useGameStore(s => s.cityName);
  const civic = useGameStore(s => s.civic);
  const tiles = useGameStore(s => s.tiles);
  const population = useGameStore(s => s.indicators.population);
  const treasury = useGameStore(s => s.economy.treasury);
  const day = useGameStore(s => (s.year - 1) * 360 + (s.month - 1) * 30 + s.day);
  const ended = useGameStore(s => Boolean(s.endGameReport));
  const hasPendingDecision = useGameStore(s => Boolean(s.activeEvent));
  const paused = useGameStore(s => s.speed === 0);
  const authorize = useGameStore(s => s.authorizeRainResponse);
  const advanceDay = useGameStore(s => s.advanceToNextDay);
  const setDefenseActive = useGameStore(s => s.setCivilDefenseActive);
  const thematicMode = useGameStore(s => s.thematicMode);
  const [priority, setPriority] = useState<RainPriority>('drainage');
  const [budget, setBudget] = useState<number>(RAIN_BUDGET_OPTIONS[0]);
  const [projection, setProjection] = useState<{ key: string; reports: Awaited<ReturnType<typeof compareRainResponses>> } | null>(null);
  const [projectionBusy, setProjectionBusy] = useState(false);
  const [projectionError, setProjectionError] = useState(false);
  const setThematicMode = useGameStore(s => s.setThematicMode);
  const setActiveLeftTab = useGameStore(s => s.setActiveLeftTab);
  const sendCameraCommand = useGameStore(s => s.sendCameraCommand);

  const response = civic.rainResponse;
  const elapsed = response ? response.lastDay - response.startedDay + 1 : 0;
  const completed = elapsed >= RAIN_PROGRAM_DAYS;
  const preparing = Boolean(response && civic.defense.active && !completed);
  const priorityInEffect = response?.priority ?? null;
  const hasStrategy = priorityInEffect !== null;
  const remaining = response && hasStrategy ? response.budget - response.budgetSpent : Infinity;
  const offerStrategy = !completed && !hasStrategy;
  const contract = civic.drainageContract;
  const { jobs, inProgress, awaitingDry } = useMemo(() =>
    getCivilDefenseQueue(tiles, !completed && (!priorityInEffect || priorityInEffect === 'drainage'),
      isContractActive(contract) ? contract.sites : [], priorityInEffect),
  [tiles, completed, contract, priorityInEffect]);
  const summary = useMemo(() => civicSummary(tiles, { population }), [tiles, population]);
  const downpour = findHeavyRain(civic, day);
  const dayCost = response?.shelterOpen && !completed && !civic.policies.shelters ? POLICY_COSTS.shelters / 30 : 0;
  const nextJob = jobs.find(job => job.cost <= Math.min(getRainWorkBudget(response, dayCost), treasury - dayCost - contractCommitment(contract)));
  const focus = useMemo(() => tiles.reduce<(typeof tiles)[number] | undefined>((deepest, tile) =>
    (tile.building || tile.road !== 'none') && (tile.civic?.depth ?? 0) >= 0.15 &&
    (tile.civic?.depth ?? 0) > (deepest?.civic?.depth ?? 0) ? tile : deepest,
  undefined), [tiles]) ?? tiles.find(tile => getRecoveryMapStatus(tile, day)) ?? jobs[0]?.tile;
  const daysToRain = downpour ? downpour.day - day : -1;
  const projectionKey = `${day}:${priority}:${budget}`;
  const projected = projection?.key === projectionKey ? projection.reports : null;
  async function compareTiming() {
    if (!downpour) return;
    const { tiles, citizens, economy, indicators, civic } = useGameStore.getState();
    setProjectionBusy(true);
    setProjectionError(false);
    try {
      const { compareRainResponses } = await import('../simulation/civic/rainProjection');
      const reports = await compareRainResponses({ tiles, citizens, economy, indicators, civic, day, stormDay: downpour.day, priority, budget });
      setProjection({ key: projectionKey, reports });
    } catch {
      setProjectionError(true);
    } finally {
      setProjectionBusy(false);
    }
  }
  const previousWater = civic.history.at(-2)?.urbanWater;
  const receding = previousWater !== undefined &&
    summary.urbanWater < previousWater - Math.max(0.1, previousWater * 0.03);
  const wasFlooded = civic.history.some(report => (report.urbanFlooded ?? report.flooded) > 0);
  const brief = completed
    ? { title: 'Prestação de contas', message: 'Passaram-se 90 dias desde a primeira ordem. Confira os serviços iniciados, o gasto e as famílias que ainda precisam de ajuda.' }
    : summary.urbanFlooded > 0
      ? receding
        ? { title: 'A água está baixando', message: 'Obras pode voltar aos pontos que secaram. A Defesa Civil acompanha as vias que ainda estão bloqueadas.' }
        : { title: 'Alagamentos em andamento', message: 'Acompanhe as vias bloqueadas, o abrigo e os imóveis que precisam de vistoria.' }
      : wasFlooded
        ? { title: 'A água recuou', message: 'Já dá para circular pelas ruas. Imóveis danificados ainda podem precisar de reparo e as famílias desalojadas seguem em acompanhamento.' }
        : preparing
          ? { title: 'Equipes em campo', message: 'A ordem foi registrada. Acompanhe os trabalhos e a verba disponível para os próximos dias.' }
          : { title: 'Primeiro desafio do mandato', message: `A Defesa Civil de ${cityName} entregou o boletim de verão. Você pode mobilizar as equipes antes que a chuva interrompa as ruas e os serviços.` };
  const forecastText = daysToRain === 0 ? 'Chuva forte prevista para hoje'
    : daysToRain > 0 ? `Chuva forte prevista em ${daysToRain} ${daysToRain === 1 ? 'dia' : 'dias'}`
      : null;

  function showRiskArea() {
    if (!focus) return;
    setThematicMode(tiles.some(tile => getRecoveryMapStatus(tile, day)) ? 'recovery' : summary.urbanFlooded ? 'flood' : 'drainage');
    sendCameraCommand({ type: 'focus_tile', x: focus.x, z: focus.z });
    if (window.matchMedia('(max-width: 639px)').matches) setActiveLeftTab(null);
  }

  return (
    <section aria-label="Antes das Chuvas" className="space-y-3">
      <div className="rounded-lg border border-[#426057] bg-linear-to-br from-[#29493F] to-[#182F30] p-3.5 text-[#F8F5E9]">
        <p className="flex items-center gap-1.5 font-semibold text-[#CDE4D3]"><CloudRain size={16} aria-hidden /> Antes das Chuvas</p>
        <h3 className="mt-2 font-display text-xl font-semibold leading-tight">{brief.title}</h3>
        <p className="mt-1.5 leading-relaxed text-[#DDE8DF]">{brief.message}</p>
        {forecastText && <p className="mt-2.5 border-t border-[#739589]/45 pt-2 font-semibold text-[#EAD2A4]">
          {forecastText} · {downpour?.millimeters} mm
        </p>}
        {offerStrategy && (
          <div className="mt-3 space-y-2 border-t border-[#739589]/45 pt-2.5">
            <label className="block font-semibold" htmlFor="rain-priority">Prioridade da operação</label>
            <select id="rain-priority" value={priority} onChange={e => setPriority(e.target.value as RainPriority)}
              className="w-full rounded-md border border-[#739589] bg-[#223D37] p-2 text-[#F8F5E9]">
              {Object.entries(RAIN_PRIORITIES).map(([id, option]) => <option key={id} value={id}>{option.label}</option>)}
            </select>
            <p className="text-[#DDE8DF]">{RAIN_PRIORITIES[priority].detail}</p>
            <label className="flex flex-wrap items-center justify-between gap-1.5 font-semibold" htmlFor="rain-budget">
              Limite de gasto
              <select id="rain-budget" value={budget} onChange={e => setBudget(Number(e.target.value))}
                className="rounded-md border border-[#739589] bg-[#223D37] p-1.5 text-[#F8F5E9]">
                {RAIN_BUDGET_OPTIONS.map(limit => <option key={limit} value={limit}>{money.format(limit)}</option>)}
              </select>
            </label>
            <button type="button" onClick={() => authorize(priority, budget)} disabled={ended || hasPendingDecision}
              className="w-full rounded-md bg-[#F8F5E9] px-3 py-2 text-left font-semibold text-[#234237] hover:bg-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#EAD2A4] disabled:opacity-60">
              {response ? 'Autorizar prioridade e verba' : 'Preparar a cidade para as chuvas'}
            </button>
            {!response && daysToRain > 0 && (
              <details className="text-[#DDE8DF]">
                <summary className="cursor-pointer font-semibold">Comparar os prazos de resposta</summary>
                <p className="mt-1">Projeção de 14 dias com a mesma previsão de chuva.</p>
                <button type="button" onClick={compareTiming} disabled={projectionBusy}
                  className="mt-1.5 rounded border border-[#739589] px-2 py-1 font-semibold text-[#F8F5E9] disabled:opacity-60">
                  {projectionBusy ? 'Calculando…' : 'Comparar agir hoje e no dia da chuva'}
                </button>
                {projectionError && <p role="status" className="mt-1">A projeção falhou. Tente novamente.</p>}
                {projected && <table aria-label="Comparação de resposta à chuva" className="mt-2 w-full border-collapse text-left text-xs">
                  <thead>
                    <tr><th scope="col" className="pr-1">Indicador</th><th scope="col" className="pr-1">Hoje</th><th scope="col">Na chuva</th></tr>
                  </thead>
                  <tbody>
                    {([
                      ['Gasto da operação', money.format(projected.early.budgetSpent), money.format(projected.late.budgetSpent)],
                      ['Dias com vias fechadas', projected.early.closureDays, projected.late.closureDays],
                      ['Famílias atendidas', projected.early.assistedFamilyIds.length, projected.late.assistedFamilyIds.length],
                      ['Pontos com drenagem insuficiente', projected.early.finalRisk, projected.late.finalRisk],
                    ] as const).map(([label, early, late]) => (
                      <tr key={label} className="border-t border-[#739589]/45">
                        <th scope="row" className="py-1 pr-1 font-medium">{label}</th><td className="pr-1">{early}</td><td>{late}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>}
              </details>
            )}
          </div>
        )}
        {hasStrategy && response && (
          <div className="mt-3 border-t border-[#739589]/45 pt-2.5">
            <p className="font-semibold">{RAIN_PRIORITIES[priorityInEffect!].label}</p>
            <p className="text-[#DDE8DF]">{money.format(remaining)} disponíveis de {money.format(response.budget)}</p>
            <progress aria-label="Verba da operação utilizada" className="mt-1.5 h-1.5 w-full accent-[#EAD2A4]" max={response.budget} value={response.budgetSpent} />
          </div>
        )}
        {!completed && !preparing && hasStrategy && (
          <button type="button" onClick={() => authorize()} disabled={ended || hasPendingDecision}
            className="mt-2 w-full rounded-md bg-[#F8F5E9] px-3 py-2 text-left font-semibold text-[#234237] hover:bg-white disabled:opacity-60">
            Retomar operação
          </button>
        )}
        {preparing && <div className="mt-3 space-y-2">
          <button type="button" onClick={advanceDay} disabled={ended || hasPendingDecision}
            className="flex w-full items-center justify-between rounded-md bg-[#F8F5E9] px-3 py-2.5 text-left font-semibold text-[#234237] hover:bg-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#EAD2A4] disabled:opacity-60">
            Ver o próximo dia <ArrowRight size={15} aria-hidden />
          </button>
          <div className="flex flex-wrap items-center justify-between gap-2 text-[#DDE8DF]">
            {paused && <span>Calendário pausado</span>}
            <button type="button" onClick={() => setDefenseActive(false)} disabled={ended} className="underline underline-offset-2 hover:text-white">
              Suspender novos serviços
            </button>
          </div>
        </div>}
      </div>

      <section aria-label="Situação da cidade" className={card}>
        <dl className="grid grid-cols-2 gap-x-2 gap-y-3">
          <div><dt>Pontos urbanos alagados</dt><dd className="text-base font-semibold">{summary.urbanFlooded}</dd></div>
          <div><dt>Vias bloqueadas pela água</dt><dd className="text-base font-semibold">{summary.blockedRoads}</dd></div>
          <div><dt>Moradias destruídas</dt><dd className="text-base font-semibold">{summary.destroyed}</dd></div>
          <div><dt>Desalojados estimados</dt><dd className="text-base font-semibold">{summary.displaced}</dd></div>
          <div><dt>Caixa municipal</dt><dd className="text-base font-semibold">{money.format(treasury)}</dd></div>
        </dl>
        <button type="button" aria-pressed={thematicMode === 'recovery'}
          onClick={() => {
            setThematicMode(thematicMode === 'recovery' ? 'normal' : 'recovery');
            if (thematicMode !== 'recovery' && window.matchMedia('(max-width: 639px)').matches) setActiveLeftTab(null);
          }}
          className="mt-3 rounded border border-[#A9BCAC] bg-[#E9F1E8] px-2.5 py-1.5 font-semibold text-[#29493F]">
          {thematicMode === 'recovery' ? 'Voltar ao mapa normal' : 'Ver mapa de recuperação'}
        </button>
        {focus && <button type="button" onClick={showRiskArea}
          className="mt-3 flex items-center gap-1.5 font-semibold text-[#2D4D42] underline underline-offset-2">
          <MapPin size={14} aria-hidden /> Ver bairro {DISTRICT_NAMES[districtAt(focus.x)]} no mapa
        </button>}
      </section>

      <section aria-label="Execução da ordem" className={card}>
        <h3 className="font-semibold">Frentes de trabalho</h3>
        <dl className="mt-2 space-y-2 leading-relaxed">
          <div className="border-b border-[#E7E1D4] pb-2">
            <dt className="font-semibold">Defesa Civil</dt>
            <dd>{preparing ? (remaining === 0 ? 'Verba da operação utilizada. As equipes acompanham os serviços em andamento.' : 'Equipes em campo executam as prioridades autorizadas.')
              : completed ? 'Balanço dos 90 dias disponível abaixo.' : 'Aguardando autorização para iniciar a prevenção.'}</dd>
          </div>
          <div className="border-b border-[#E7E1D4] pb-2">
            <dt className="font-semibold">Obras e manutenção</dt>
            <dd>{jobs.length} na fila · {inProgress} em andamento · até {CIVIL_DEFENSE_DAILY_LIMIT} novos serviços por dia.</dd>
            {awaitingDry > 0 && <dd>{awaitingDry} locais aguardando a água baixar.</dd>}
            {preparing && jobs.length > 0 && <dd>{nextJob
              ? `Próximo serviço viável: ${CIVIL_DEFENSE_WORK_LABELS[nextJob.kind]} · ${money.format(nextJob.cost)}.`
              : 'Serviços aguardando verba disponível.'}</dd>}
          </div>
          <div>
            <dt className="font-semibold">Assistência Social</dt>
            <dd>{response?.shelterBlocked && !completed ? 'Abertura do abrigo aguardando verba disponível.'
              : (response?.shelterOpen && !completed) || civic.policies.shelters
                ? `Abrigo disponível · ${response?.sheltered ?? 0} de ${SHELTER_CAPACITY} vagas ocupadas no último registro.`
                : 'Abrigo temporário abre quando há risco imediato ou pessoas desalojadas.'}</dd>
          </div>
        </dl>
      </section>

      <DrainageContractPanel />

      {response && (
        <section className={card} aria-label="Balanço de 90 dias">
          <h3 className="font-semibold">{completed ? 'Balanço dos 90 dias' : `Acompanhamento · ${elapsed}/${RAIN_PROGRAM_DAYS} dias`}</h3>
          <dl className="mt-2 grid grid-cols-2 gap-x-2 gap-y-2">
            <div><dt>Serviços iniciados</dt><dd className="font-semibold">{response.worksStarted}</dd></div>
            <div><dt>Gasto acumulado</dt><dd className="font-semibold">{money.format(response.spent)}</dd></div>
            <div><dt>Pico de lotes alagados</dt><dd className="font-semibold">{response.peakFlooded}</dd></div>
            <div><dt>Moradias destruídas no período</dt><dd className="font-semibold">{response.destroyedHomes}</dd></div>
            <div><dt>Dias com vias bloqueadas</dt><dd className="font-semibold">{response.closureDays}</dd></div>
            <div><dt>Famílias acolhidas ou com ajuda alimentar</dt><dd className="font-semibold">{response.assistedFamilyIds.length}</dd></div>
            {response.initialRisk !== null && response.finalRisk !== null && (
              <div><dt>Pontos com drenagem insuficiente</dt><dd className="font-semibold">{response.initialRisk} → {response.finalRisk}</dd></div>
            )}
            <div><dt>Pessoas atingidas</dt><dd className="font-semibold">{response.displacedIds.length}</dd></div>
            <div><dt>Ainda sem moradia ou abrigo</dt><dd className="font-semibold">{response.unhoused}</dd></div>
          </dl>
        </section>
      )}
      <CityServicesPanel />
    </section>
  );
}
