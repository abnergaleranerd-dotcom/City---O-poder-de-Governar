import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  BarChart3,
  HandHeart,
  Home,
  ShieldAlert,
  Users,
  Utensils,
} from 'lucide-react';
import { SocioeconomicClass } from '../types/game';
import { useGameStore } from '../store/useGameStore';

type ObservatorySubTab = 'overview' | 'classes' | 'assistance' | 'demands';

const CLASS_META: { id: SocioeconomicClass; label: string; bar: string; text: string }[] = [
  { id: 'alta_vulnerabilidade', label: 'Alta Vulnerabilidade', bar: 'bg-[#B43B3B]', text: 'text-[#B43B3B]' },
  { id: 'baixa_renda', label: 'Baixa Renda', bar: 'bg-[#A77642]', text: 'text-[#A77642]' },
  { id: 'classe_media_baixa', label: 'Classe Média Baixa', bar: 'bg-[#D2A97B]', text: 'text-[#7A5124]' },
  { id: 'classe_media', label: 'Classe Média', bar: 'bg-[#3B6D8C]', text: 'text-[#3B6D8C]' },
  { id: 'classe_alta', label: 'Classe Alta', bar: 'bg-[#496B57]', text: 'text-[#496B57]' },
];

export const SocialObservatoryDrawer: React.FC = () => {
  const [subTab, setSubTab] = useState<ObservatorySubTab>('overview');
  const indicators = useGameStore((s) => s.indicators);
  const households = useGameStore((s) => s.households);
  const citizens = useGameStore((s) => s.citizens);
  const socialHistory = useGameStore((s) => s.socialHistory);
  const selectCitizen = useGameStore((s) => s.selectCitizen);
  const sendCameraCommand = useGameStore((s) => s.sendCameraCommand);

  const social = indicators.socialIndicators;

  const topStressedHouseholds = useMemo(() => {
    return [...households]
      .filter((h) => (h.vulnerabilityScore ?? 0) >= 35 || h.waitingForAssistance || h.occupancyMode === 'sem_moradia')
      .sort((a, b) => (b.vulnerabilityScore ?? 0) - (a.vulnerabilityScore ?? 0))
      .slice(0, 5);
  }, [households]);

  if (!social) {
    return (
      <div className="bg-[#E6E2D6] border border-[#CBC5B5] rounded p-3 text-xs text-[#536877]">
        Dados socioeconômicos em consolidação no fechamento do ciclo.
      </div>
    );
  }

  const assist = social.assistanceSummary;

  // Build SVG polyline paths for 12-month history
  const chartPoints = socialHistory.slice(-12);
  const svgW = 272;
  const svgH = 92;
  const padX = 10;
  const padY = 10;
  const buildPath = (extractor: (p: (typeof chartPoints)[number]) => number) => {
    if (chartPoints.length === 0) return '';
    if (chartPoints.length === 1) {
      const y = padY + (1 - Math.min(100, Math.max(0, extractor(chartPoints[0]))) / 100) * (svgH - padY * 2);
      return `M ${padX} ${y.toFixed(1)} L ${svgW - padX} ${y.toFixed(1)}`;
    }
    return chartPoints
      .map((pt, idx) => {
        const x = padX + (idx / (chartPoints.length - 1)) * (svgW - padX * 2);
        const val = Math.min(100, Math.max(0, extractor(pt)));
        const y = padY + (1 - val / 100) * (svgH - padY * 2);
        return `${idx === 0 ? 'M' : 'L'} ${x.toFixed(1)} ${y.toFixed(1)}`;
      })
      .join(' ');
  };

  return (
    <div className="space-y-2.5 text-xs">
      {/* Sub-navigation */}
      <div className="grid grid-cols-4 gap-1 bg-[#E6E2D6] border border-[#CBC5B5] rounded p-1">
        {(
          [
            { id: 'overview', label: 'Geral' },
            { id: 'classes', label: 'Classes' },
            { id: 'assistance', label: 'Auxílios' },
            { id: 'demands', label: 'Demandas' },
          ] as const
        ).map((item) => (
          <button
            key={item.id}
            onClick={() => setSubTab(item.id)}
            className={`py-1 px-1 rounded text-[11px] font-semibold transition-colors ${
              subTab === item.id
                ? 'bg-[#283B49] text-[#F2F0E8]'
                : 'text-[#283B49] hover:bg-[#F2F0E8]'
            }`}
          >
            {item.label}
          </button>
        ))}
      </div>

      {social.isSmallSampleEstimate && (
        <div className="flex items-center justify-between gap-2 px-2 py-1 rounded bg-[#D2A97B]/20 border border-[#A77642]/50 text-[10px] text-[#7A5124]">
          <span>Amostra simulada ({social.agentSampleSize} moradores / {social.householdSampleSize} famílias)</span>
          <span className="font-mono-num font-semibold">Pop. {indicators.population}</span>
        </div>
      )}

      {/* TAB 1: VISÃO GERAL */}
      {subTab === 'overview' && (
        <>
          <div className="grid grid-cols-2 gap-1.5">
            <div className="bg-[#E6E2D6] border border-[#CBC5B5] rounded p-2">
              <div className="text-[10px] text-[#536877]">Pobreza / Extrema</div>
              <div className="font-mono-num text-sm font-bold text-[#A77642]">
                {social.povertyRate}%{' '}
                <span className="text-[11px] font-normal text-[#B43B3B]">
                  ({social.extremePovertyRate}%)
                </span>
              </div>
            </div>
            <div className="bg-[#E6E2D6] border border-[#CBC5B5] rounded p-2">
              <div className="text-[10px] text-[#536877]">Inseg. Alimentar</div>
              <div
                className={`font-mono-num text-sm font-bold ${
                  social.foodInsecurityRate >= 20
                    ? 'text-[#B43B3B]'
                    : social.foodInsecurityRate >= 10
                      ? 'text-[#A77642]'
                      : 'text-[#496B57]'
                }`}
              >
                {social.foodInsecurityRate}%{' '}
                <span className="text-[10px] font-normal text-[#536877]">
                  (grave {social.severeFoodInsecurityRate}%)
                </span>
              </div>
            </div>
            <div className="bg-[#E6E2D6] border border-[#CBC5B5] rounded p-2">
              <div className="text-[10px] text-[#536877]">Desemprego Real</div>
              <div className="font-mono-num text-sm font-bold text-[#283B49]">
                {social.realUnemploymentRate}%{' '}
                <span className="text-[10px] font-normal text-[#536877]">
                  (longo {social.longTermUnemploymentRate}%)
                </span>
              </div>
            </div>
            <div className="bg-[#E6E2D6] border border-[#CBC5B5] rounded p-2">
              <div className="text-[10px] text-[#536877]">Pressão Habitação</div>
              <div className="font-mono-num text-sm font-bold text-[#3B6D8C]">
                {social.housingStressRate}%{' '}
                <span className="text-[10px] font-normal text-[#536877]">
                  (déf. {indicators.housingDeficit})
                </span>
              </div>
            </div>
          </div>

          <div className="bg-[#E6E2D6] border border-[#CBC5B5] rounded p-2.5 space-y-1.5 text-[11px]">
            <div className="font-semibold text-[#283B49] flex items-center gap-1.5">
              <Users className="w-3.5 h-3.5 text-[#3B6D8C]" />
              <span>Condições Financeiras das Famílias</span>
            </div>
            <div className="flex justify-between">
              <span className="text-[#536877]">Renda domiciliar média:</span>
              <span className="font-mono-num font-semibold text-[#496B57]">
                R$ {social.averageHouseholdIncome.toLocaleString('pt-BR')}
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-[#536877]">Renda domiciliar mediana:</span>
              <span className="font-mono-num font-semibold">
                R$ {social.medianHouseholdIncome.toLocaleString('pt-BR')}
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-[#536877]">Reservas médias familiares:</span>
              <span className="font-mono-num font-semibold">
                R$ {social.averageHouseholdReserves.toLocaleString('pt-BR')}
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-[#536877]">Famílias c/ dívida ou atraso:</span>
              <span className="font-mono-num font-semibold text-[#A77642]">
                {social.householdDebtRate}%
              </span>
            </div>
          </div>

          <div className="bg-[#E6E2D6] border border-[#CBC5B5] rounded p-2.5 space-y-2 text-[11px]">
            <div>
              <div className="flex justify-between mb-0.5">
                <span className="text-[#536877] flex items-center gap-1">
                  <Utensils className="w-3 h-3 text-[#496B57]" /> Segurança Alimentar Média
                </span>
                <span className="font-mono-num font-semibold">{social.averageFoodSecurity}/100</span>
              </div>
              <div className="h-1.5 bg-[#D4CFC2] rounded overflow-hidden">
                <div
                  className={`h-full ${
                    social.averageFoodSecurity >= 70
                      ? 'bg-[#496B57]'
                      : social.averageFoodSecurity >= 50
                        ? 'bg-[#D2A97B]'
                        : 'bg-[#B43B3B]'
                  }`}
                  style={{ width: `${social.averageFoodSecurity}%` }}
                />
              </div>
            </div>

            <div>
              <div className="flex justify-between mb-0.5">
                <span className="text-[#536877] flex items-center gap-1">
                  <ShieldAlert className="w-3 h-3 text-[#A77642]" /> Vulnerabilidade Média
                </span>
                <span className="font-mono-num font-semibold">{social.averageVulnerability}/100</span>
              </div>
              <div className="h-1.5 bg-[#D4CFC2] rounded overflow-hidden">
                <div
                  className={`h-full ${
                    social.averageVulnerability <= 30
                      ? 'bg-[#496B57]'
                      : social.averageVulnerability <= 55
                        ? 'bg-[#D2A97B]'
                        : 'bg-[#B43B3B]'
                  }`}
                  style={{ width: `${social.averageVulnerability}%` }}
                />
              </div>
            </div>

            <div>
              <div className="flex justify-between mb-0.5">
                <span className="text-[#536877] flex items-center gap-1">
                  <HandHeart className="w-3 h-3 text-[#3B6D8C]" /> Cobertura Assistencial
                </span>
                <span className="font-mono-num font-semibold">{social.socialAssistanceCoverage}%</span>
              </div>
              <div className="h-1.5 bg-[#D4CFC2] rounded overflow-hidden">
                <div
                  className="h-full bg-[#3B6D8C]"
                  style={{ width: `${social.socialAssistanceCoverage}%` }}
                />
              </div>
            </div>
          </div>
        </>
      )}

      {/* TAB 2: CLASSES & TENDÊNCIA */}
      {subTab === 'classes' && (
        <>
          <div className="bg-[#E6E2D6] border border-[#CBC5B5] rounded p-2.5 space-y-2">
            <div className="font-semibold text-[#283B49]">Estratificação Socioeconômica</div>
            {CLASS_META.map((cls) => {
              const share = social.classSharesPct[cls.id] ?? 0;
              const pop = social.populationByClass[cls.id] ?? 0;
              return (
                <div key={cls.id} className="space-y-0.5 text-[11px]">
                  <div className="flex justify-between">
                    <span className={`font-medium ${cls.text}`}>{cls.label}</span>
                    <span className="font-mono-num font-semibold">
                      {share}% <span className="text-[#536877] font-normal">({pop} hab.)</span>
                    </span>
                  </div>
                  <div className="h-1.5 bg-[#D4CFC2] rounded overflow-hidden">
                    <div
                      className={`h-full ${cls.bar}`}
                      style={{ width: `${Math.min(100, Math.max(2, share))}%` }}
                    />
                  </div>
                </div>
              );
            })}
          </div>

          <div className="bg-[#E6E2D6] border border-[#CBC5B5] rounded p-2.5 space-y-2">
            <div className="flex items-center justify-between">
              <span className="font-semibold text-[#283B49] flex items-center gap-1">
                <BarChart3 className="w-3.5 h-3.5 text-[#3B6D8C]" />
                Evolução (12 meses)
              </span>
              <span className="text-[10px] font-mono-num text-[#536877]">
                {chartPoints.length} período(s)
              </span>
            </div>

            <div className="bg-[#F2F0E8] border border-[#D4CFC2] rounded p-1.5">
              <svg viewBox={`0 0 ${svgW} ${svgH}`} className="w-full h-24 overflow-visible">
                {[25, 50, 75].map((pct) => {
                  const y = padY + (1 - pct / 100) * (svgH - padY * 2);
                  return (
                    <line
                      key={pct}
                      x1={padX}
                      y1={y}
                      x2={svgW - padX}
                      y2={y}
                      stroke="#D4CFC2"
                      strokeDasharray="2 2"
                      strokeWidth="0.8"
                    />
                  );
                })}
                <path
                  d={buildPath((p) => p.assistanceCoverageRate)}
                  fill="none"
                  stroke="#496B57"
                  strokeWidth="2"
                  strokeLinecap="round"
                />
                <path
                  d={buildPath((p) => p.povertyRate)}
                  fill="none"
                  stroke="#A77642"
                  strokeWidth="2"
                  strokeLinecap="round"
                />
                <path
                  d={buildPath((p) => p.foodInsecurityRate)}
                  fill="none"
                  stroke="#B43B3B"
                  strokeWidth="2"
                  strokeLinecap="round"
                />
              </svg>
              <div className="flex justify-between text-[9px] font-mono-num text-[#536877] px-1">
                <span>{chartPoints[0]?.label ?? '-'}</span>
                <span>{chartPoints[chartPoints.length - 1]?.label ?? '-'}</span>
              </div>
            </div>

            <div className="grid grid-cols-3 gap-1 text-[10px]">
              <div className="flex items-center gap-1">
                <span className="w-2 h-2 rounded-full bg-[#A77642] shrink-0" />
                <span>Pobreza {social.povertyRate}%</span>
              </div>
              <div className="flex items-center gap-1">
                <span className="w-2 h-2 rounded-full bg-[#B43B3B] shrink-0" />
                <span>Inseg. {social.foodInsecurityRate}%</span>
              </div>
              <div className="flex items-center gap-1">
                <span className="w-2 h-2 rounded-full bg-[#496B57] shrink-0" />
                <span>Cobertura {social.socialAssistanceCoverage}%</span>
              </div>
            </div>
          </div>
        </>
      )}

      {/* TAB 3: ASSISTÊNCIA SOCIAL */}
      {subTab === 'assistance' && (
        <>
          <div className="bg-[#E6E2D6] border border-[#CBC5B5] rounded p-2.5 space-y-1 text-[11px]">
            <div className="font-semibold text-[#283B49]">Orçamento & Teto de Transferência</div>
            <div className="flex justify-between">
              <span className="text-[#536877]">Orçamento Assistência Social:</span>
              <span className="font-mono-num">R$ {assist.allocatedBudget.toLocaleString('pt-BR')}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-[#536877]">Teto de Transferências (35%):</span>
              <span className="font-mono-num font-semibold text-[#3B6D8C]">
                R$ {assist.assistanceCap.toLocaleString('pt-BR')}
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-[#536877]">Executado no mês:</span>
              <span className="font-mono-num font-semibold text-[#496B57]">
                R$ {assist.assistanceSpent.toLocaleString('pt-BR')}
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-[#536877]">Famílias atendidas / Fila:</span>
              <span className="font-mono-num font-semibold">
                {assist.beneficiaryHouseholds} atend. ·{' '}
                <span className={assist.waitingHouseholds > 0 ? 'text-[#B43B3B]' : 'text-[#496B57]'}>
                  {assist.waitingHouseholds} fila ({assist.waitingPopulationEstimate} hab.)
                </span>
              </span>
            </div>
          </div>

          <div className="space-y-1.5">
            {assist.programs.map((prog) => (
              <div
                key={prog.id}
                className={`p-2 rounded border space-y-1 ${
                  prog.active && prog.operational
                    ? 'bg-[#E6E2D6] border-[#CBC5B5]'
                    : 'bg-[#E6E2D6]/60 border-[#D4CFC2]'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-[#283B49]">{prog.name}</span>
                  <span
                    className={`px-1.5 py-0.5 rounded text-[10px] font-semibold shrink-0 ${
                      prog.operational
                        ? prog.active
                          ? 'bg-[#496B57] text-[#F2F0E8]'
                          : 'bg-[#D2A97B]/30 text-[#7A5124]'
                        : 'bg-[#D4CFC2] text-[#536877]'
                    }`}
                  >
                    {!prog.operational
                      ? 'Fase Futura'
                      : prog.active
                        ? 'Ativo'
                        : 'Orçamento Baixo'}
                  </span>
                </div>
                <p className="text-[11px] text-[#536877] leading-snug">{prog.description}</p>
                {prog.operational && (
                  <div className="flex justify-between text-[10px] font-mono-num text-[#283B49] pt-0.5 border-t border-[#D4CFC2]">
                    <span>Beneficiários: ~{prog.beneficiaries} famílias</span>
                    <span>Gasto: R$ {prog.spent.toLocaleString('pt-BR')}/mês</span>
                  </div>
                )}
              </div>
            ))}
          </div>
        </>
      )}

      {/* TAB 4: DEMANDAS PRIORITÁRIAS */}
      {subTab === 'demands' && (
        <>
          <div className="bg-[#E6E2D6] border border-[#CBC5B5] rounded p-2.5 space-y-1.5 text-[11px]">
            <div className="flex items-center justify-between">
              <span className="font-semibold text-[#283B49] flex items-center gap-1">
                <AlertTriangle className="w-3.5 h-3.5 text-[#A77642]" />
                Pressão Social Municipal
              </span>
              <span className="font-mono-num font-bold text-[#A77642]">
                {social.socialDemandPressure}/100
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-[#536877]">Tensão social / Informalidade:</span>
              <span className="font-mono-num">
                {social.hooks.socialTensionIndex}/100 · {social.hooks.informalityPressure}%
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-[#536877]">Impacto na confiança pública:</span>
              <span
                className={`font-mono-num font-semibold ${
                  social.hooks.institutionalTrustDelta >= 0 ? 'text-[#496B57]' : 'text-[#B43B3B]'
                }`}
              >
                {social.hooks.institutionalTrustDelta >= 0 ? '+' : ''}
                {social.hooks.institutionalTrustDelta} pts
              </span>
            </div>
          </div>

          <div className="bg-[#E6E2D6] border border-[#CBC5B5] rounded p-2.5 space-y-1.5">
            <div className="font-semibold text-[#283B49]">Famílias em Maior Vulnerabilidade</div>
            {topStressedHouseholds.length === 0 ? (
              <p className="text-[11px] text-[#496B57]">
                Nenhuma família em vulnerabilidade crítica ou fila de espera no momento.
              </p>
            ) : (
              <div className="space-y-1.5">
                {topStressedHouseholds.map((hh) => {
                  const leadMember = citizens.find((c) => hh.memberIds.includes(c.id));
                  const coords = hh.homeTileKey ? hh.homeTileKey.split(',').map(Number) : null;
                  return (
                    <div
                      key={hh.id}
                      className="p-2 rounded bg-[#F2F0E8] border border-[#D4CFC2] space-y-1 text-[11px]"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold text-[#283B49]">
                          Família {hh.surname} ({hh.memberIds.length})
                        </span>
                        <span className="font-mono-num text-[10px] font-semibold text-[#B43B3B]">
                          Vuln. {hh.vulnerabilityScore ?? 0}/100
                        </span>
                      </div>
                      <div className="flex justify-between text-[10px] text-[#536877]">
                        <span>
                          {hh.occupancyMode === 'sem_moradia'
                            ? 'Sem moradia fixa'
                            : hh.waitingForAssistance
                              ? 'Na fila de assistência'
                              : `Seg. alimentar: ${hh.foodSecurityScore ?? 0}/100`}
                        </span>
                        <span className="font-mono-num">
                          R$ {(hh.totalIncome ?? 0).toLocaleString('pt-BR')}
                        </span>
                      </div>
                      <div className="flex gap-1.5 pt-0.5">
                        {leadMember && (
                          <button
                            onClick={() => selectCitizen(leadMember.id)}
                            className="px-2 py-0.5 rounded bg-[#E6E2D6] border border-[#CBC5B5] hover:border-[#283B49] text-[10px] font-semibold text-[#3B6D8C]"
                          >
                            Inspecionar {leadMember.name.split(' ')[0]}
                          </button>
                        )}
                        {coords && coords.length === 2 && Number.isFinite(coords[0]) && (
                          <button
                            onClick={() =>
                              sendCameraCommand({ type: 'focus_tile', x: coords[0], z: coords[1] })
                            }
                            className="flex items-center gap-1 px-2 py-0.5 rounded bg-[#E6E2D6] border border-[#CBC5B5] hover:border-[#496B57] text-[10px] font-medium text-[#496B57]"
                          >
                            <Home className="w-2.5 h-2.5" />
                            <span>Ver Casa</span>
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
};
