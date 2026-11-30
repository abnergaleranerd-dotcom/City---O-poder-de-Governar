import { useGameStore } from '../store/useGameStore';
import { TileData } from '../types/game';
import { civicSummary, damageLabel, normalizeCivicTile, POLICY_COSTS, POLICY_LABELS, CivicPolicy } from '../simulation/civic/civicEngine';
const box = 'bg-[#E6E2D6] border border-[#CBC5B5] rounded p-2.5 space-y-2';
const button = 'w-full rounded border border-[#CBC5B5] p-2 text-left hover:bg-[#D4CFC2] disabled:opacity-50';

export function CivicPanel() {
  const civic = useGameStore(s => s.civic);
  const tiles = useGameStore(s => s.tiles);
  const indicators = useGameStore(s => s.indicators);
  const toggle = useGameStore(s => s.toggleCivicPolicy);
  const summary = civicSummary(tiles,indicators);
  const monthly = (Object.keys(POLICY_COSTS) as CivicPolicy[]).reduce((n,k) => n + (civic.policies[k] ? POLICY_COSTS[k] : 0),0) + tiles.filter(t => (t.civic?.drainage ?? 0)>0).length*180;
  const districtRows = [0,1,2].map(d => {
    const district = tiles.filter(t => Math.min(2,Math.floor(t.x/8))===d);
    return { name:['Oeste','Centro','Leste'][d], ...civicSummary(district, {...indicators, population:Math.round(indicators.population/3)}) };
  });
  return <section className={box} aria-label="Gestão social e Defesa Civil">
    <h3 className="font-semibold">Gestão social e Defesa Civil</h3>
    <p>Chuva hoje: <b>{civic.rain} mm/dia</b> · Amanhã: <b>{civic.forecast} mm/dia</b></p>
    {civic.forecast >= 60 && <p role="status" className="text-red-700 font-semibold">Alerta de chuva forte: limpe bueiros e prepare abrigos.</p>}
    <p>{summary.flooded} lotes alagados · {summary.destroyed} imóveis residenciais destruídos</p>
    <p>Desalojados estimados: {summary.displaced} · Vagas em abrigos: {civic.policies.shelters ? 80 : 0}</p>
    <p>Insegurança alimentar: {summary.food}% · Influência criminal: {summary.influence}%</p>
    <p>Risco de corrupção: {Math.round(civic.corruption)}%</p>
    <p className="text-[11px]">Programas e drenagem: R$ {monthly.toLocaleString('pt-BR')}/mês, cobrados diariamente. Falta de caixa gera dívida.</p>
    {(Object.keys(POLICY_LABELS) as CivicPolicy[]).map(k => <button key={k} className={button} aria-pressed={civic.policies[k]} onClick={() => toggle(k)}>
      {civic.policies[k] ? '● Ativo' : '○ Inativo'} — {POLICY_LABELS[k]}<br/><small>R$ {POLICY_COSTS[k].toLocaleString('pt-BR')}/mês</small>
    </button>)}
    <h4 className="font-semibold">Bairros</h4>
    <table className="w-full text-[11px]"><thead><tr><th>Bairro</th><th>Alagados</th><th>Fome</th><th>Influência</th></tr></thead><tbody>{districtRows.map(d => <tr key={d.name}><td>{d.name}</td><td>{d.flooded}</td><td>{d.food}%</td><td>{d.influence}%</td></tr>)}</tbody></table>
    <h4 className="font-semibold">Últimos dias</h4>
    <table className="w-full text-[11px]"><thead><tr><th>Dia</th><th>Alagados</th><th>Desalojados</th><th>Custo</th></tr></thead><tbody>{civic.history.slice(-5).map(h => <tr key={h.day}><td>{h.day}</td><td>{h.flooded}</td><td>{h.displaced}</td><td>R$ {h.cost}</td></tr>)}</tbody></table>
    <p className="text-[11px]">Selecione um lote para construir drenagem, limpar bueiros ou reconstruir. A drenagem leva 3 dias. A influência criminal evolui gradualmente conforme serviços e prevenção.</p>
  </section>;
}

export function CivicLotPanel({tile}: {tile:TileData}) {
  const act = useGameStore(s => s.civicAction);
  const treasury = useGameStore(s => s.economy.treasury);
  const c = normalizeCivicTile(tile.civic);
  const b = tile.building;
  return <section className={box} aria-label="Drenagem e danos no lote">
    <h3 className="font-semibold">Drenagem e risco local</h3>
    <p>Água: {c.depth.toFixed(2)} m · Alagado há {c.floodDays} dia(s)</p>
    <p>Rede: {c.drainage.toFixed(0)}% · Conservação: {c.upkeep.toFixed(0)}% · Resíduos: {c.litter.toFixed(0)}%</p>
    {c.worksDays > 0 && <p>Obra de drenagem: faltam {c.worksDays} dias.</p>}
    <p>Insegurança alimentar: {c.food.toFixed(0)}% · Influência criminal: {c.influence.toFixed(0)}%</p>
    <p>Ocorrências estimadas por dia: {c.incidents}</p>
    {b && <p>{damageLabel(tile)} · Dano por inundação: {(b.floodDamage ?? 0).toFixed(0)}%</p>}
    <button className={button} disabled={treasury<12000 || c.worksDays>0 || c.drainage>=85} onClick={() => act(tile.x,tile.z,'drainage')}>Construir drenagem — R$ 12.000 + R$ 180/mês</button>
    <button className={button} disabled={treasury<600} onClick={() => act(tile.x,tile.z,'clean')}>Limpar bueiros e conservar rede — R$ 600</button>
    {b && (b.floodDamage ?? 0)>0 && <button className={button} disabled={c.depth>=0.15} onClick={() => act(tile.x,tile.z,'repair')}>Reparar / reconstruir — 60% do valor proporcional ao dano</button>}
  </section>;
}
