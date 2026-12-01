import type { TileData } from '../../types/game';

export type RoadRepair = 'patch' | 'resurface';

export function pavementLevel(tile: TileData): number {
  return tile.civic?.pavement ?? 100;
}

export function potholeCount(tile: TileData): number {
  const level = pavementLevel(tile);
  return level < 35 ? 3 : level < 55 ? 2 : level < 76 ? 1 : 0;
}

export function pavementSpeedFactor(tile: TileData | null | undefined): number {
  return tile ? 1 - potholeCount(tile) * 0.16 : 1;
}

export function roadRepairCost(tile: TileData, kind: RoadRepair): number {
  return (tile.road === 'avenida' ? 2 : 1) * (kind === 'patch' ? 1600 : 6500);
}

export function stepPavement(tile: TileData, rain: number, budget: number): void {
  if (tile.road === 'none' || !tile.civic) return;
  const civic = tile.civic;
  if (civic.pavingDays > 0) {
    civic.pavingDays -= 1;
    if (civic.pavingDays === 0) civic.pavement = 100;
    return;
  }
  const wear = 0.32 + tile.trafficLoad * 0.024 + rain * 0.018 + civic.depth * 0.85;
  const maintenance = Math.max(0, budget - 0.55) * 2.8;
  civic.pavement = Math.max(0, Math.min(100, civic.pavement - wear + maintenance));
}
