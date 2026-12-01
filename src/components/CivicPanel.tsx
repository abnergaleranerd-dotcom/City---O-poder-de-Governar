import { useGameStore } from '../store/useGameStore';
import { TileData, type ZoningType } from '../types/game';
import { civicSummary, damageLabel, normalizeCivicTile, POLICY_COSTS, POLICY_LABELS, CivicPolicy } from '../simulation/civic/civicEngine';
import { DISTRICT_NAMES, districtAt, MAX_FOOT_TEAMS, MAX_PATROL_CARS, OCCURRENCE_LABELS, patrolMonthlyCost, type District, type PatrolShift, type SafetyOccurrence } from '../simulation/civic/publicSafety';
import { adjacentRoads } from '../simulation/urban/livingCity';
import { CIVIL_DEFENSE_DAILY_LIMIT, CIVIL_DEFENSE_WORK_LABELS, getCivilDefenseQueue } from '../simulation/civic/civilDefense';
import { pavementLevel, potholeCount } from '../simulation/urban/roadMaintenance';
const box = 'bg-[#E6E2D6] border border-[#CBC5B5] rounded p-2.5 space-y-2';
const button = 'w-full rounded border border-[#CBC5B5] p-2 text-left hover:bg-[#D4CFC2] disabled:opacity-50';

export function CivicPanel() {
  const civic = useGameStore(s => s.civic);
  const tiles = useGameStore(s => s.tiles);
  const indicators = useGameStore(s => s.indicators);
  const toggle = useGameStore(s => s.toggleCivicPolicy);
  const setPatrol = useGameStore(s => s.setPatrolAssignment);
  const setCivilDefenseActive = useGameStore(s => s.setCivilDefenseActive);
  const setEmergencyFoodSupply = useGameStore(s => s.setEmergencyFoodSupply);
  const treasury = useGameStore(s => s.economy.treasury);
  const endGame = useGameStore(s => s.endGameReport);
  const defense = civic.defense;
  const { jobs, inProgress, awaitingDry } = getCivilDefenseQueue(tiles);
  const spentToday = defense.orders.reduce((total, order) => total + order.cost, 0);
  const nextJob = jobs.find(job => job.cost <= treasury);
  const selectTile = useGameStore(s => s.selectTile);
  const focusTile = useGameStore(s => s.sendCameraCommand);
  const damagedRoads = tiles.filter(t => t.road !== 'none' && potholeCount(t) > 0).length;
  const summary = civicSummary(tiles,indicators);
  const monthly = (Object.keys(POLICY_COSTS) as CivicPolicy[]).reduce((n,k) => n + (civic.policies[k] ? POLICY_COSTS[k] : 0),0) + tiles.filter(t => (t.civic?.drainage ?? 0)>0).length*180;
  const districtRows = [0,1,2].map(d => {
    const district = tiles.filter(t => districtAt(t.x) === d);
    return { name:['Oeste','Centro','Leste'][d], ...civicSummary(district, {...indicators, population:Math.round(indicators.population/3)}) };
  });
  return <section className={box} aria-label="Gestão social e Defesa Civil">
    <h3 className="font-semibold">Gestão social e Defesa Civil</h3>
    <section aria-label="Ordem geral de recuperação" className="rounded border border-[#708B79] bg-[#F2F0E8] p-2.5 space-y-1.5">
      <h4 className="font-semibold">Recuperação da cidade</h4>
      <button type="button" disabled={Boolean(endGame)} className="w-full rounded bg-[#385347] px-2.5 py-2 text-left font-semibold text-white hover:bg-[#30473D] disabled:opacity-60"
        onClick={() => setCivilDefenseActive(!defense.active)}>
        {defense.active ? 'Suspender novas ordens' : 'Autorizar a Defesa Civil a recuperar a cidade'}
      </button>
      <p>Vistorias e até {CIVIL_DEFENSE_DAILY_LIMIT} atendimentos por dia de jogo, conforme o caixa municipal.</p>
      <p role="status">{defense.active ? 'Ordem ativa' : 'Aguardando autorização'} · {jobs.length} na fila · {inProgress} em obra
        {awaitingDry > 0 ? ` · ${awaitingDry} aguardando a água baixar` : ''}.</p>
      {defense.active && jobs.length > 0 && (nextJob
        ? <p>Próximo serviço disponível: {CIVIL_DEFENSE_WORK_LABELS[nextJob.kind]} · R$ {nextJob.cost.toLocaleString('pt-BR')}</p>
        : <p className="font-semibold text-[#7A5124]">Serviços aguardando saldo no caixa.</p>)}
      {defense.orders.length > 0 && <details>
        <summary className="cursor-pointer">Últimos serviços iniciados · R$ {spentToday.toLocaleString('pt-BR')}</summary>
        <ul className="mt-1 space-y-1">
          {defense.orders.map(order => <li key={`${order.kind}-${order.x}-${order.z}`}>
            {CIVIL_DEFENSE_WORK_LABELS[order.kind]} ({order.x}, {order.z}) · R$ {order.cost.toLocaleString('pt-BR')}
          </li>)}
        </ul>
      </details>}
      {defense.expenditure > 0 && <p>Total da recuperação: R$ {defense.expenditure.toLocaleString('pt-BR')}</p>}
    </section>
    <section aria-label="Abastecimento por bairro" className="rounded border border-[#708B79] bg-[#F2F0E8] p-2.5 space-y-2">
      <h4 className="font-semibold">Abastecimento por bairro</h4>
      {civic.foodSupply.day > 0 && <table className="w-full text-[11px]">
        <thead><tr><th scope="col">Bairro</th><th scope="col">Estoque</th><th scope="col">Sem entrega</th><th scope="col">Refeições</th></tr></thead>
        <tbody>{civic.foodSupply.districts.map((district, index) => <tr key={DISTRICT_NAMES[index]}>
          <th scope="row" className="text-left">{DISTRICT_NAMES[index]}</th>
          <td className="text-center">{district.shops ? `${district.stock}%` : '—'}</td>
          <td className="text-center">{district.blockedShops}</td>
          <td className="text-center">{district.emergencyMeals.toLocaleString('pt-BR')}</td>
        </tr>)}</tbody>
      </table>}
      {civic.foodSupply.day === 0 && <p>O primeiro relatório sai no próximo dia de jogo.</p>}
      <p>Com a ordem ativa, bairros com entregas interrompidas e estoque baixo recebem refeições de emergência conforme o caixa.</p>
      <button type="button" className={button} disabled={Boolean(endGame)} aria-pressed={civic.foodSupply.active}
        onClick={() => setEmergencyFoodSupply(!civic.foodSupply.active)}>
        {civic.foodSupply.active ? 'Suspender abastecimento emergencial' : 'Autorizar abastecimento emergencial'}
      </button>
      {civic.foodSupply.spent > 0 && <p>Gasto no último dia: R$ {civic.foodSupply.spent.toLocaleString('pt-BR')}.</p>}
    </section>
    <p>Chuva hoje: <b>{civic.rain} mm/dia</b> · Amanhã: <b>{civic.forecast} mm/dia</b></p>
    {civic.forecast >= 60 && <p role="status" className="text-red-700 font-semibold">Alerta de chuva forte. Acompanhe as áreas de risco e a capacidade dos abrigos.</p>}
    <p>{summary.flooded} lotes alagados · {summary.destroyed} imóveis residenciais destruídos</p>
    <p>Desalojados estimados: {summary.displaced} · Vagas em abrigos: {civic.policies.shelters ? 80 : 0}</p>
    <p>Insegurança alimentar: {summary.food}% · Influência criminal: {summary.influence}%</p>
    <p>Risco de corrupção: {Math.round(civic.corruption)}%</p>
    <p className="text-[11px]">Programas e drenagem: R$ {monthly.toLocaleString('pt-BR')}/mês, cobrados diariamente. Falta de caixa gera dívida.</p>
    {(Object.keys(POLICY_LABELS) as CivicPolicy[]).map(k => <button key={k} className={button} aria-pressed={civic.policies[k]} onClick={() => toggle(k)}>
      {civic.policies[k] ? '● Ativo' : '○ Inativo'} — {POLICY_LABELS[k]}<br/><small>R$ {POLICY_COSTS[k].toLocaleString('pt-BR')}/mês</small>
    </button>)}
    <h4 className="font-semibold">Vias e patrulhamento</h4>
    <p>{damagedRoads} trechos com buracos. A Defesa Civil encaminha a manutenção pela ordem geral.</p>
    <p>Escalas: R$ {patrolMonthlyCost(civic.patrol).toLocaleString('pt-BR')}/mês.</p>
    {([['day', 'Diurno · 7h–19h'], ['night', 'Noturno · 19h–7h']] as [PatrolShift, string][]).map(([shift, title]) => (
      <fieldset key={shift} className="rounded border border-[#CBC5B5] p-2 space-y-1">
        <legend className="font-medium">{title}</legend>
        <label className="block">Bairro <select value={civic.patrol[shift].district} onChange={e => setPatrol(shift, { district: Number(e.target.value) as District })}>
          {DISTRICT_NAMES.map((name, id) => <option key={name} value={id}>{name}</option>)}
        </select></label>
        <label className="block">Equipes a pé <select value={civic.patrol[shift].foot} onChange={e => setPatrol(shift, { foot: Number(e.target.value) })}>
          {Array.from({ length: MAX_FOOT_TEAMS + 1 }, (_, n) => <option key={n}>{n}</option>)}
        </select></label>
        <label className="block">Viaturas <select value={civic.patrol[shift].cars} onChange={e => setPatrol(shift, { cars: Number(e.target.value) })}>
          {Array.from({ length: MAX_PATROL_CARS + 1 }, (_, n) => <option key={n}>{n}</option>)}
        </select></label>
      </fieldset>
    ))}
    <h4 className="font-semibold">Ocorrências recentes</h4>
    {civic.occurrences.length === 0 && <p>Nenhuma ocorrência registrada na última semana.</p>}
    {civic.occurrences.slice(0, 5).map(occ => <button key={occ.id} className={button} onClick={() => {
      selectTile(occ.x, occ.z);
      focusTile({ type: 'focus_tile', x: occ.x, z: occ.z });
    }}>{OCCURRENCE_LABELS[occ.kind]} · {DISTRICT_NAMES[districtAt(occ.x)]} · {occ.response}</button>)}
    <h4 className="font-semibold">Bairros</h4>
    <table className="w-full text-[11px]"><thead><tr><th>Bairro</th><th>Alagados</th><th>Fome</th><th>Influência</th></tr></thead><tbody>{districtRows.map(d => <tr key={d.name}><td>{d.name}</td><td>{d.flooded}</td><td>{d.food}%</td><td>{d.influence}%</td></tr>)}</tbody></table>
    <h4 className="font-semibold">Últimos dias</h4>
    <table className="w-full text-[11px]"><thead><tr><th>Dia</th><th>Alagados</th><th>Desalojados</th><th>Custo</th></tr></thead><tbody>{civic.history.slice(-5).map(h => <tr key={h.day}><td>{h.day}</td><td>{h.flooded}</td><td>{h.displaced}</td><td>R$ {h.cost}</td></tr>)}</tbody></table>
  </section>;
}

export function CivicLotPanel({tile}: {tile:TileData}) {
  const treasury = useGameStore(s => s.economy.treasury);
  const openCivilDefense = useGameStore(s => s.setActiveLeftTab);
  const setZone = useGameStore(s => s.setDevelopmentZone);
  const clearance = useGameStore(s => s.dispatchOccupationClearance);
  const absoluteDay = useGameStore(s => (s.year - 1) * 360 + (s.month - 1) * 30 + s.day);
  const occurrences = useGameStore(s => s.civic.occurrences);
  const tiles = useGameStore(s => s.tiles);
  const respond = useGameStore(s => s.respondToOccurrence);
  const c = normalizeCivicTile(tile.civic);
  const b = tile.building;
  const requested = tile.conflict?.evictionRequestedDay;
  const scheduled = tile.conflict?.evictionScheduledDay;
  const lotOccurrences = occurrences.filter(occ => occ.x === tile.x && occ.z === tile.z);
  const accessible = adjacentRoads(tiles, tile).some(road => pavementLevel(road) >= 28 && (road.civic?.depth ?? 0) < 0.45);
  const hasUtilities = tile.hasPower && tile.hasWater;
  const showZoning = !b && tile.road === 'none' && !tile.conflict && tile.terrain !== 'waterfront';
  return <section className={box} aria-label="O que aconteceu aqui?">
    <h3 className="font-semibold">O que aconteceu aqui?</h3>
    {tile.road !== 'none' && <div className="space-y-1">
      <p>Pavimento <b>{Math.round(pavementLevel(tile))}%</b> · {potholeCount(tile)} buraco(s)</p>
      {c.pavingDays > 0 && <p>Recapeamento em andamento · {c.pavingDays} dia(s)</p>}

    </div>}
    {showZoning && <label className="block">Zoneamento do lote <select value={tile.zone ?? 'none'} onChange={event => setZone(tile.x, tile.z, event.target.value as ZoningType)}>
      <option value="none">Sem destinação</option><option value="residential">Residencial</option>
      <option value="commercial">Comercial</option><option value="green">Área verde</option>
    </select></label>}
    {showZoning && tile.zone !== 'green' && <p className="text-[11px]">
      {!accessible ? 'Obras particulares aguardam uma via acessível.' :
        !hasUtilities ? 'Obras particulares aguardam rede de água e energia.' :
        tile.ownerType === 'public' && !tile.concessionActive && (!tile.zone || tile.zone === 'none')
          ? 'Defina o zoneamento ou conceda o lote para liberar obras particulares.'
          : 'Obras particulares dependem da demanda local e da capacidade das redes.'}
    </p>}
    {b?.id.startsWith('private_') && <p>Obra particular de {b.ownerName} · {Math.round(b.constructionProgress ?? 100)}%</p>}
    {tile.conflict?.type === 'occupation' && <div className="space-y-1">
      <p>{tile.conflict.householdIds?.length ?? 0} famílias cadastradas · {tile.conflict.severity >= 3 ? 'Moradias improvisadas' : 'Acampamento'}</p>
      {scheduled ? <p>Apoio policial solicitado · previsão em {Math.max(0, scheduled - absoluteDay)} dia(s), conforme acesso pela via.</p> :
        requested && (absoluteDay - requested < 3 ? <p>Autorização simulada em {3 - (absoluteDay - requested)} dia(s).</p> :
          <button className={button} onClick={() => clearance(tile.x, tile.z)}>Solicitar apoio policial para desocupação</button>)}
    </div>}
    {lotOccurrences.map((occ: SafetyOccurrence) => <div key={occ.id} className="space-y-1">
      <p>{OCCURRENCE_LABELS[occ.kind]}{occ.armed ? ' · arma registrada' : ''} · {occ.response}</p>
      {occ.response === 'aguardando' && <button className={button} disabled={treasury < 1200} onClick={() => respond(occ.id)}>Solicitar apoio — R$ 1.200</button>}
    </div>)}
    <h4 className="font-semibold">Drenagem e risco local</h4>
    <p>Água: {c.depth.toFixed(2)} m · Alagado há {c.floodDays} dia(s)</p>
    <p>Rede: {c.drainage.toFixed(0)}% · Conservação: {c.upkeep.toFixed(0)}% · Resíduos: {c.litter.toFixed(0)}%</p>
    {c.worksDays > 0 && <p>Obra de drenagem: faltam {c.worksDays} dias.</p>}
    <p>Insegurança alimentar: {c.food.toFixed(0)}% · Influência criminal: {c.influence.toFixed(0)}%</p>
    <p>Pressão por ocorrências: {c.incidents}</p>
    {b && <p>{damageLabel(tile)} · Dano por inundação: {(b.floodDamage ?? 0).toFixed(0)}%</p>}
    {b?.constructionStage === 'remodeling' && <p>Recuperação do imóvel em andamento.</p>}
    <button type="button" className={button} onClick={() => openCivilDefense('defense')}>Abrir ordens da Defesa Civil</button>
  </section>;
}
