import { GRID_SIZE, type EconomyState, type TileData } from '../../types/game';
import { recoveryWorkCost } from './civilDefense';
import { districtAt, type District } from './publicSafety';

const PHASES = ['project', 'bidding', 'review', 'building', 'measurement', 'payment', 'paid', 'failed'] as const;
type Phase = typeof PHASES[number];
type Site = { x: number; z: number };

export interface DrainageContract {
  district: District;
  sites: Site[];
  phase: Phase;
  dueDay: number;
  reference: number;
  authorized: number;
  bid: number;
  spent: number;
  extensionDays: number;
  finding: 'none' | 'price_alert' | 'price_corrected' | 'scope_adjusted' | 'no_bid' | 'no_work';
  blocker: 'none' | 'cash' | 'flood';
}

export const CONTRACT_PHASE_LABELS: Record<Phase, string> = {
  project: 'Projeto e estimativa', bidding: 'Seleção de propostas', review: 'Em análise pela Controladoria',
  building: 'Obra em execução', measurement: 'Medição pela fiscalização', payment: 'Pagamento pendente',
  paid: 'Entregue e pago', failed: 'Processo encerrado',
};

export function normalizeDrainageContract(raw: unknown): DrainageContract | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Partial<DrainageContract>;
  const count = (n: unknown) => typeof n === 'number' && Number.isSafeInteger(n) && n >= 0 ? n : 0;
  if (r.district !== 0 && r.district !== 1 && r.district !== 2) return null;
  if (!r.phase || !PHASES.includes(r.phase) || !Array.isArray(r.sites)) return null;
  const sites = r.sites.slice(0, 4).filter(site => site && Number.isInteger(site.x) && site.x >= 0 &&
    site.x < GRID_SIZE && Number.isInteger(site.z) && site.z >= 0 && site.z < GRID_SIZE && districtAt(site.x) === r.district)
    .filter((site, index, list) => list.findIndex(s => s.x === site.x && s.z === site.z) === index)
    .map(({ x, z }) => ({ x, z }));
  const authorized = count(r.authorized);
  const reference = count(r.reference);
  if (!sites.length || !reference || authorized < reference || !count(r.dueDay)) return null;
  const finding = r.finding && ['price_alert', 'price_corrected', 'scope_adjusted', 'no_bid', 'no_work'].includes(r.finding)
    ? r.finding : 'none';
  return { district: r.district, sites, phase: r.phase, dueDay: count(r.dueDay), reference, authorized,
    bid: Math.min(authorized, count(r.bid)), spent: r.phase === 'paid' ? Math.min(authorized, count(r.spent)) : 0,
    extensionDays: count(r.extensionDays),
    finding, blocker: r.blocker === 'cash' || r.blocker === 'flood' ? r.blocker : 'none' };
}

export function createDrainageContract(tiles: TileData[], district: District, day: number): DrainageContract | null {
  const candidates = tiles.filter(tile => tile.road !== 'none' && districtAt(tile.x) === district &&
      recoveryWorkCost(tile, 'drainage') !== null)
    .sort((a, b) => (b.civic?.depth ?? 0) - (a.civic?.depth ?? 0) || b.trafficLoad - a.trafficLoad || a.z - b.z || a.x - b.x);
  const anchor = candidates[0];
  if (!anchor) return null;
  const sites = candidates.sort((a, b) => Math.abs(a.x - anchor.x) + Math.abs(a.z - anchor.z) -
      Math.abs(b.x - anchor.x) - Math.abs(b.z - anchor.z)).slice(0, 4).map(({ x, z }) => ({ x, z }));
  const reference = sites.length * recoveryWorkCost(anchor, 'drainage')!;
  return { district, sites, phase: 'project', dueDay: day + 1, reference, authorized: Math.ceil(reference * 1.25),
    bid: 0, spent: 0, extensionDays: 0, finding: 'none', blocker: 'none' };
}

export function isContractActive(contract: DrainageContract | null): contract is DrainageContract {
  return Boolean(contract && contract.phase !== 'paid' && contract.phase !== 'failed');
}

export function drainContractCovers(contract: DrainageContract | null, x: number, z: number): boolean {
  return isContractActive(contract) && contract.sites.some(site => site.x === x && site.z === z);
}

export function contractCommitment(contract: DrainageContract | null): number {
  return contract && ['building', 'measurement', 'payment'].includes(contract.phase) ? contract.bid : 0;
}

export function stepDrainageContract(
  contract: DrainageContract, tiles: TileData[], economy: EconomyState, day: number,
): { contract: DrainageContract; paid: number; notice?: string } {
  if (!isContractActive(contract) || day < contract.dueDay) return { contract, paid: 0 };
  const change = (phase: Phase, changes: Partial<DrainageContract> = {}, notice?: string) =>
    ({ contract: { ...contract, phase, dueDay: day + 1, blocker: 'none' as const, ...changes }, paid: 0, notice });
  switch (contract.phase) {
    case 'project':
      return change('bidding', { dueDay: day + 3 });
    case 'bidding': {
      const market = (day + contract.district * 3) % 7;
      if (market === 0) return change('failed', { finding: 'no_bid' }, 'Licitação de drenagem encerrada sem proposta válida.');
      if (market === 5) return change('review', { finding: 'price_alert', bid: Math.round(contract.reference * 1.2) },
        'Câmara pede explicações sobre o preço da drenagem. Controladoria abre análise.');
      return change('building', { bid: Math.round(contract.reference * 0.94), dueDay: day + 4 });
    }
    case 'review':
      return change('building', { bid: Math.round(contract.reference * 0.98), finding: 'price_corrected', dueDay: day + 4 },
        'Controle interno conclui a análise e obtém correção da proposta de drenagem.');
    case 'building': {
      const siteTiles = tiles.filter(tile => contract.sites.some(site => site.x === tile.x && site.z === tile.z));
      if (siteTiles.some(tile => (tile.civic?.depth ?? 0) >= 0.45)) {
        return change('building', { blocker: 'flood', extensionDays: contract.extensionDays + 1 }, contract.blocker === 'flood'
          ? undefined : 'Fiscalização registra prorrogação do prazo por alagamento no trecho da obra.');
      }
      return change('measurement');
    }
    case 'measurement': {
      const delivered = tiles.filter(tile => tile.road !== 'none' && (tile.civic?.drainage ?? 0) < 85 &&
        contract.sites.some(site => site.x === tile.x && site.z === tile.z));
      if (!delivered.length) return change('failed', { finding: 'no_work', bid: 0 });
      for (const tile of delivered) {
        if (tile.civic) {
          tile.civic.drainage = 85;
          tile.civic.upkeep = 100;
        }
      }
      const partial = delivered.length < contract.sites.length;
      return change('payment', { sites: delivered.map(({ x, z }) => ({ x, z })),
        bid: Math.round(contract.bid * delivered.length / contract.sites.length),
        finding: partial ? 'scope_adjusted' : contract.finding },
        partial ? 'Fiscalização desconta trechos não executados da medição de drenagem.' : undefined);
    }
    case 'payment': {
      if (economy.treasury < contract.bid) return change('payment', { blocker: 'cash' });
      economy.treasury -= contract.bid;
      economy.civicCostsThisMonth = (economy.civicCostsThisMonth ?? 0) + contract.bid;
      return { contract: { ...contract, phase: 'paid', blocker: 'none', spent: contract.bid }, paid: contract.bid,
        notice: 'Contrato de drenagem concluído. A prefeitura pagou o valor medido.' };
    }
    default:
      return { contract, paid: 0 };
  }
}
