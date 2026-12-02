import type { CitizenAgent, CityIndicators, EconomyState, TileData } from '../../types/game';
import { stepBuildingLifecycles } from '../urban/buildingLifecycle';
import { countRainRisk, normalizeRainResponse, type RainPriority, type RainResponse } from './civilDefense';
import { stepCivicDay, type CivicState } from './civicEngine';

interface RainProjectionInput {
  tiles: TileData[];
  citizens: CitizenAgent[];
  economy: EconomyState;
  indicators: CityIndicators;
  civic: CivicState;
  day: number;
  stormDay: number;
  priority: RainPriority;
  budget: number;
}

export const RAIN_PROJECTION_DAYS = 14;

export async function compareRainResponses(input: RainProjectionInput): Promise<{ early: RainResponse; late: RainResponse }> {
  const { day, stormDay, priority, budget } = input;
  function branch(delay: boolean) {
    const { tiles, citizens, economy, indicators, civic } = structuredClone({
      tiles: input.tiles, citizens: input.citizens, economy: input.economy, indicators: input.indicators, civic: input.civic,
    });
    civic.defense.active = !delay;
    civic.rainResponse = normalizeRainResponse({ startedDay: day, priority, budget, initialRisk: countRainRisk(tiles) });
    return { tiles, citizens, economy, indicators, civic };
  }
  const early = branch(false);
  const late = branch(true);
  for (let date = day; date < day + RAIN_PROJECTION_DAYS; date++) {
    if (date === stormDay) late.civic.defense.active = true;
    for (const model of [early, late]) {
      stepBuildingLifecycles(model.tiles, 24, false);
      model.civic = stepCivicDay(model.tiles, model.citizens, model.economy, model.indicators, model.civic, date).civic;
    }
    await new Promise<void>(resolve => setTimeout(resolve, 0));
  }
  return { early: early.civic.rainResponse!, late: late.civic.rainResponse! };
}
