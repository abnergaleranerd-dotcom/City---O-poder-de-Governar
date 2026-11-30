import React, { useEffect, useState } from 'react';
import {
  Activity,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Circle,
  Compass,
  Hammer,
  Home,
  Landmark,
  Search,
} from 'lucide-react';
import { TutorialStepId } from '../types/game';
import { useGameStore } from '../store/useGameStore';

export const TUTORIAL_STORAGE_KEY = 'city_tycoon_tutorial_dismissed_v1';

interface TutorialStep {
  id: TutorialStepId;
  title: string;
  hint: string;
  icon: 'camera' | 'inspect' | 'road' | 'residence' | 'demand' | 'admin';
}

export const TUTORIAL_STEPS: TutorialStep[] = [
  {
    id: 'cameraMoved',
    title: 'Mover a câmera',
    hint: 'Arraste o mapa, use W/A/S/D ou escolha um preset no topo.',
    icon: 'camera',
  },
  {
    id: 'citizenInspected',
    title: 'Inspecionar um cidadão',
    hint: 'Clique em qualquer morador caminhando pelas calçadas ou praças.',
    icon: 'inspect',
  },
  {
    id: 'roadBuilt',
    title: 'Construir uma via',
    hint: 'Em Obras e Construção, selecione Rua ou Avenida e clique no mapa.',
    icon: 'road',
  },
  {
    id: 'residenceBuilt',
    title: 'Construir uma residência',
    hint: 'Construa uma Casa Popular, Casa Média ou Condomínio junto a uma via.',
    icon: 'residence',
  },
  {
    id: 'demandChecked',
    title: 'Verificar necessidade da população',
    hint: 'Abra Indicadores na lateral esquerda ou clique nos alertas do rodapé.',
    icon: 'demand',
  },
  {
    id: 'adminDecisionMade',
    title: 'Tomar decisão administrativa',
    hint: 'Ajuste tributos/orçamento, aprove uma lei ou resolva um conflito.',
    icon: 'admin',
  },
];

function loadDismissed(): boolean {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return false;
    return window.localStorage.getItem(TUTORIAL_STORAGE_KEY) === '1';
  } catch {
    return false;
  }
}

function persistDismissed(val: boolean): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    if (val) {
      window.localStorage.setItem(TUTORIAL_STORAGE_KEY, '1');
    } else {
      window.localStorage.removeItem(TUTORIAL_STORAGE_KEY);
    }
  } catch {
    // Ignore storage errors in sandboxed/private contexts
  }
}

export const TutorialCoachmark: React.FC = () => {
  const [visible, setVisible] = useState(false);
  const [collapsed, setCollapsed] = useState(false);

  const zenMode = useGameStore((s) => s.zenMode);
  const activeEvent = useGameStore((s) => s.activeEvent);
  const endGameReport = useGameStore((s) => s.endGameReport);
  const tutorialProgress = useGameStore((s) => s.tutorialProgress);

  useEffect(() => {
    setVisible(!loadDismissed());
  }, []);

  if (!visible || zenMode || activeEvent || endGameReport) return null;

  const completedCount = TUTORIAL_STEPS.filter((s) => tutorialProgress[s.id]).length;
  const allCompleted = completedCount === TUTORIAL_STEPS.length;
  const currentStep = TUTORIAL_STEPS.find((s) => !tutorialProgress[s.id]) ?? null;

  const dismiss = (neverShowAgain: boolean) => {
    if (neverShowAgain) {
      persistDismissed(true);
    }
    setVisible(false);
  };

  return (
    <div
      className="fixed bottom-12 left-3 z-20 pointer-events-none"
      role="region"
      aria-label="Checklist interativo do prefeito"
    >
      <div className="pointer-events-auto w-[328px] max-w-[calc(100vw-24px)] bg-[#F2F0E8] border border-[#CBC5B5] rounded-lg shadow-xl overflow-hidden text-[#283B49]">
        <div className="px-3 py-2 bg-[#283B49] text-[#F2F0E8] flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <Compass className="w-3.5 h-3.5 text-[#D2A97B] shrink-0" />
            <span className="font-display font-semibold text-xs truncate">
              Guia do Prefeito
            </span>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <span className="font-mono-num text-[10px] text-[#D2A97B] font-semibold">
              {completedCount}/{TUTORIAL_STEPS.length} concluídos
            </span>
            <button
              type="button"
              onClick={() => setCollapsed((v) => !v)}
              title={collapsed ? 'Expandir guia' : 'Recolher guia'}
              className="p-0.5 rounded hover:bg-[#354E61] text-[#CBC5B5] transition-colors"
            >
              {collapsed ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
            </button>
          </div>
        </div>

        {!collapsed && (
          <div className="p-2.5 space-y-2 text-xs">
            <div className="w-full h-1.5 rounded-full bg-[#E6E2D6] overflow-hidden">
              <div
                className="h-full bg-[#496B57] transition-all duration-300"
                style={{ width: `${(completedCount / TUTORIAL_STEPS.length) * 100}%` }}
              />
            </div>

            <ul className="space-y-1">
              {TUTORIAL_STEPS.map((step) => {
                const done = Boolean(tutorialProgress[step.id]);
                const isNext = currentStep?.id === step.id;
                return (
                  <li
                    key={step.id}
                    className={`rounded px-2 py-1.5 border transition-colors ${
                      done
                        ? 'bg-[#E6E2D6]/65 border-[#CBC5B5]/70 text-[#536877]'
                        : isNext
                          ? 'bg-[#FFFDF7] border-[#496B57] text-[#283B49]'
                          : 'bg-[#F2F0E8] border-transparent text-[#536877]'
                    }`}
                  >
                    <div className="flex items-center gap-2">
                      {done ? (
                        <CheckCircle2 className="w-3.5 h-3.5 text-[#496B57] shrink-0" />
                      ) : (
                        <Circle className="w-3.5 h-3.5 text-[#A77642] shrink-0" />
                      )}
                      <span className="shrink-0 text-[#536877]">
                        {step.icon === 'camera' && <Compass className="w-3 h-3" />}
                        {step.icon === 'inspect' && <Search className="w-3 h-3" />}
                        {step.icon === 'road' && <Hammer className="w-3 h-3" />}
                        {step.icon === 'residence' && <Home className="w-3 h-3" />}
                        {step.icon === 'demand' && <Activity className="w-3 h-3" />}
                        {step.icon === 'admin' && <Landmark className="w-3 h-3" />}
                      </span>
                      <span
                        className={`text-[11px] font-semibold leading-tight ${
                          done ? 'line-through' : ''
                        }`}
                      >
                        {step.title}
                      </span>
                    </div>
                    {isNext && !done && (
                      <p className="mt-1 pl-5 text-[10.5px] leading-snug text-[#536877]">
                        {step.hint}
                      </p>
                    )}
                  </li>
                );
              })}
            </ul>

            {allCompleted && (
              <div className="rounded bg-[#496B57]/12 border border-[#496B57]/40 px-2.5 py-1.5 text-[11px] text-[#385443] font-medium">
                Mandato iniciado com sucesso! Todos os passos básicos foram concluídos.
              </div>
            )}

            <div className="flex items-center justify-between gap-2 pt-0.5">
              <button
                type="button"
                onClick={() => dismiss(true)}
                className="text-[11px] text-[#536877] hover:text-[#283B49] underline-offset-2 hover:underline"
              >
                Não mostrar mais
              </button>
              <button
                type="button"
                onClick={() => dismiss(allCompleted)}
                className="px-2.5 py-1 rounded bg-[#496B57] hover:bg-[#3A5645] text-[#F2F0E8] text-[11px] font-semibold transition-colors"
              >
                {allCompleted ? 'Concluir' : 'Fechar'}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
