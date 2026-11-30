import {
  BUILDING_CATALOG,
  BuildingTypeId,
  CitizenAgent,
  DEVELOPMENT_LEVELS,
  GRID_SIZE,
  RoadVehicleSim,
  TileData,
} from '../../types/game';
import {
  CARDINAL_DIRS,
  computeBuildingAccess,
  computeFacingRoadRotation,
  isWaterObstacle,
  tileAt,
  tileKey,
} from '../navigation/obstacleSystem';
import {
  getVehicleObb,
  Obb2D,
  testObbOverlap,
  testObbVsCircle,
  testObbVsWorldObject,
} from '../navigation/spatialSafety';
import { UrbanWorldRegistry } from '../navigation/worldRegistry';
import { getTile } from '../tickEngine';
import { WORLD_SCALE } from '../worldScale';

export const BUILDING_MOVE_FEE = 6000;

export interface PlacementValidationOptions {
  registry?: UrbanWorldRegistry;
  citizens?: CitizenAgent[];
  vehicles?: RoadVehicleSim[];
  excludeBuildingId?: string | null;
}

export type PlacementBlockerKind = 'pedestrian' | 'vehicle' | 'static' | 'water' | null;

export interface BuildPlacementEvaluation {
  valid: boolean;
  reason: string | null;
  buildType: BuildingTypeId;
  name: string;
  isRoad: boolean;
  totalCost: number;
  landCost: number;
  buildCost: number;
  monthlyCost: number;
  monthlyRevenue: number;
  hasPower: boolean;
  hasWater: boolean;
  hasRoadAccess: boolean;
  impactSummary: string;
  effectiveRotation: number;
  collisionReason?: string | null;
  blockedByAgent?: PlacementBlockerKind;
  footprintObb?: Obb2D;
  hasDoorClearance?: boolean;
}

export interface MovePlacementEvaluation {
  valid: boolean;
  reason: string | null;
  moveFee: number;
  effectiveRotation: number;
  hasRoadAccess: boolean;
  hasDoorClearance: boolean;
  collisionReason: string | null;
  blockedByAgent: PlacementBlockerKind;
  footprintObb?: Obb2D;
}

function checkDynamicAndStaticFootprint(
  tiles: TileData[],
  x: number,
  z: number,
  footprintObb: Obb2D,
  isRoad: boolean,
  existingRoadOnTile: TileData['road'],
  allowLeisureWaterfront: boolean,
  options?: PlacementValidationOptions,
): { collisionReason: string | null; blockedByAgent: PlacementBlockerKind } {
  // Static registry check (nearby props/structures overhanging lot boundary)
  if (!isRoad && options?.registry) {
    const checked = new Set<string>();
    for (let dz = -1; dz <= 1; dz++) {
      for (let dx = -1; dx <= 1; dx++) {
        const tx = x + dx;
        const tz = z + dz;
        if (tx < 0 || tz < 0 || tx >= GRID_SIZE || tz >= GRID_SIZE) continue;
        const bucket = options.registry.spatialBuckets.get(tileKey(tx, tz));
        if (!bucket) continue;
        for (let i = 0; i < bucket.length; i++) {
          const obj = bucket[i];
          if (checked.has(obj.id)) continue;
          checked.add(obj.id);
          if (obj.walkable || obj.category === 'terrain') continue;
          if (options.excludeBuildingId && obj.buildingId === options.excludeBuildingId) continue;
          if (allowLeisureWaterfront && obj.kind === 'water_shore') continue;
          if (testObbVsWorldObject(footprintObb, obj, -0.025)) {
            const msg = `Conflito físico com ${obj.label ?? obj.kind} nas proximidades.`;
            return {
              collisionReason: msg,
              blockedByAgent: obj.kind === 'water_shore' ? 'water' : 'static',
            };
          }
        }
      }
    }
  }

  const checkAgents = !isRoad || existingRoadOnTile === 'none';
  if (checkAgents && options?.citizens && options.citizens.length > 0) {
    const pedPad = WORLD_SCALE.pedestrianRadiusTile * 1.1;
    for (let i = 0; i < options.citizens.length; i++) {
      const c = options.citizens[i];
      if (c.insideBuildingId || !Number.isFinite(c.x) || !Number.isFinite(c.z)) continue;
      if (Math.abs(c.x - x) > 0.7 || Math.abs(c.z - z) > 0.7) continue;
      if (testObbVsCircle(footprintObb, c.x, c.z, pedPad).overlap) {
        return {
          collisionReason: 'Há cidadãos circulando sobre este terreno.',
          blockedByAgent: 'pedestrian',
        };
      }
    }
  }

  if (checkAgents && options?.vehicles && options.vehicles.length > 0) {
    for (let i = 0; i < options.vehicles.length; i++) {
      const v = options.vehicles[i];
      if (Math.hypot(v.x - x, v.z - z) > 1.35) continue;
      if (testObbOverlap(footprintObb, getVehicleObb(v), 0.005).overlap) {
        return {
          collisionReason: 'Há veículos trafegando sobre a área selecionada.',
          blockedByAgent: 'vehicle',
        };
      }
    }
  }

  void tiles;
  return { collisionReason: null, blockedByAgent: null };
}

function computeDoorClearance(tiles: TileData[], x: number, z: number, rotation: number): boolean {
  const dir = CARDINAL_DIRS.find((d) => d.rotation === ((rotation % 4) + 4) % 4) ?? CARDINAL_DIRS[0];
  const front = tileAt(tiles, x + dir.dx, z + dir.dz);
  if (!front || isWaterObstacle(front)) return false;
  if (front.building && front.building.type !== 'praca' && front.building.type !== 'parque') {
    return false;
  }
  return true;
}

export function validateBuildPlacement(
  tiles: TileData[],
  x: number,
  z: number,
  buildType: BuildingTypeId,
  treasury: number,
  developmentLevel: number,
  manualRotated: boolean,
  buildRotation: number,
  options?: PlacementValidationOptions,
): BuildPlacementEvaluation {
  const def = BUILDING_CATALOG[buildType];
  const tile = getTile(tiles, x, z);

  const emptyEval: BuildPlacementEvaluation = {
    valid: false,
    reason: 'Terreno fora dos limites do mapa.',
    buildType,
    name: def?.name ?? buildType,
    isRoad: Boolean(def?.isRoad),
    totalCost: def?.cost ?? 0,
    landCost: 0,
    buildCost: def?.cost ?? 0,
    monthlyCost: def?.monthlyMaintenance ?? 0,
    monthlyRevenue: def?.monthlyRevenue ?? 0,
    hasPower: false,
    hasWater: false,
    hasRoadAccess: false,
    impactSummary: '',
    effectiveRotation: buildRotation,
    collisionReason: null,
    blockedByAgent: null,
    hasDoorClearance: false,
  };

  if (!def || !tile) return emptyEval;

  const isRoad = Boolean(def.isRoad);
  const landCost =
    !isRoad && tile.ownerType === 'available' ? Math.round(tile.landValue * 0.65) : 0;
  const totalCost = def.cost + landCost;
  const hasAdjacentRoad = [
    getTile(tiles, x + 1, z),
    getTile(tiles, x - 1, z),
    getTile(tiles, x, z + 1),
    getTile(tiles, x, z - 1),
  ].some((n) => Boolean(n && n.road !== 'none'));

  const effectiveRotation = isRoad
    ? 0
    : manualRotated
      ? ((buildRotation % 4) + 4) % 4
      : computeFacingRoadRotation(tiles, x, z, buildRotation);

  const footprintObb: Obb2D = {
    x,
    z,
    halfW: isRoad ? 0.48 : 0.42,
    halfD: isRoad ? 0.48 : 0.42,
    rotationRad: effectiveRotation * (Math.PI / 2),
  };

  const hasDoorClearance = isRoad ? true : computeDoorClearance(tiles, x, z, effectiveRotation);

  const impactParts: string[] = [];
  if (def.housingCapacity > 0) impactParts.push(`+${def.housingCapacity} moradias`);
  if (def.jobsProvided > 0) impactParts.push(`+${def.jobsProvided} vagas`);
  if (def.powerProvided > 0) impactParts.push(`+${def.powerProvided} energia`);
  if (def.waterProvided > 0) impactParts.push(`+${def.waterProvided} água`);
  if (def.happinessBonus > 0) impactParts.push(`+${def.happinessBonus} lazer`);
  if (def.safetyBonus > 0) impactParts.push(`+${def.safetyBonus} seg.`);
  if (def.healthBonus > 0) impactParts.push(`+${def.healthBonus} saúde`);
  if (def.educationBonus > 0) impactParts.push(`+${def.educationBonus} educ.`);
  if (isRoad) impactParts.push('Conexão viária');
  const impactSummary = impactParts.join(' · ') || 'Infraestrutura urbana';

  let reason: string | null = null;
  let collisionReason: string | null = null;
  let blockedByAgent: PlacementBlockerKind = null;

  if (developmentLevel < def.unlockLevel) {
    const reqName = DEVELOPMENT_LEVELS.find((d) => d.level === def.unlockLevel)?.name || '';
    reason = `Desbloqueado no nível ${def.unlockLevel} (${reqName}).`;
  } else if (tile.conflict) {
    reason = 'Resolva o conflito fundiário antes de construir.';
  } else if (isRoad) {
    const roadType = def.id === 'avenida' ? 'avenida' : 'rua';
    if (tile.building) {
      reason = 'Demolir o imóvel antes de pavimentar este lote.';
      blockedByAgent = 'static';
    } else if (tile.road === roadType) {
      reason = 'Via deste padrão já instalada aqui.';
    } else {
      const footprintCheck = checkDynamicAndStaticFootprint(
        tiles,
        x,
        z,
        footprintObb,
        true,
        tile.road,
        false,
        options,
      );
      if (footprintCheck.collisionReason) {
        reason = footprintCheck.collisionReason;
        collisionReason = footprintCheck.collisionReason;
        blockedByAgent = footprintCheck.blockedByAgent;
      } else if (treasury < def.cost) {
        reason = 'Orçamento público insuficiente.';
      }
    }
  } else if (tile.building || tile.road !== 'none') {
    reason = 'Este terreno já está ocupado.';
    blockedByAgent = 'static';
  } else if (tile.terrain === 'waterfront' && def.category !== 'leisure') {
    reason = 'Área de orla reservada para praças, parques e lazer.';
    blockedByAgent = 'water';
  } else if (def.id === 'prefeitura' && tiles.some((t) => t.building?.type === 'prefeitura')) {
    reason = 'A cidade já possui uma Prefeitura Municipal.';
  } else {
    const footprintCheck = checkDynamicAndStaticFootprint(
      tiles,
      x,
      z,
      footprintObb,
      false,
      tile.road,
      def.category === 'leisure',
      options,
    );
    if (footprintCheck.collisionReason) {
      reason = footprintCheck.collisionReason;
      collisionReason = footprintCheck.collisionReason;
      blockedByAgent = footprintCheck.blockedByAgent;
    } else if (treasury < totalCost) {
      reason = `Saldo insuficiente (necessário R$ ${totalCost.toLocaleString('pt-BR')}).`;
    }
  }

  return {
    valid: reason === null,
    reason,
    buildType,
    name: def.name,
    isRoad,
    totalCost,
    landCost,
    buildCost: def.cost,
    monthlyCost: def.monthlyMaintenance,
    monthlyRevenue: def.monthlyRevenue,
    hasPower: tile.hasPower || def.powerProvided > 0,
    hasWater: tile.hasWater || def.waterProvided > 0,
    hasRoadAccess: isRoad || hasAdjacentRoad,
    impactSummary,
    effectiveRotation,
    collisionReason,
    blockedByAgent,
    footprintObb,
    hasDoorClearance,
  };
}

export function validateMovePlacement(
  tiles: TileData[],
  srcX: number,
  srcZ: number,
  dstX: number,
  dstZ: number,
  treasury: number,
  manualRotated: boolean,
  buildRotation: number,
  options?: PlacementValidationOptions,
): MovePlacementEvaluation {
  const srcTile = getTile(tiles, srcX, srcZ);
  const dstTile = getTile(tiles, dstX, dstZ);

  if (!srcTile || !srcTile.building) {
    return {
      valid: false,
      reason: 'Nenhum edifício válido selecionado para realocação.',
      moveFee: BUILDING_MOVE_FEE,
      effectiveRotation: buildRotation,
      hasRoadAccess: false,
      hasDoorClearance: false,
      collisionReason: null,
      blockedByAgent: null,
    };
  }

  if (srcTile.building.type === 'prefeitura') {
    return {
      valid: false,
      reason: 'A Prefeitura Municipal é um marco histórico fixo.',
      moveFee: BUILDING_MOVE_FEE,
      effectiveRotation: srcTile.building.rotation,
      hasRoadAccess: true,
      hasDoorClearance: true,
      collisionReason: null,
      blockedByAgent: null,
    };
  }

  if (!dstTile) {
    return {
      valid: false,
      reason: 'Terreno de destino fora dos limites do mapa.',
      moveFee: BUILDING_MOVE_FEE,
      effectiveRotation: buildRotation,
      hasRoadAccess: false,
      hasDoorClearance: false,
      collisionReason: null,
      blockedByAgent: null,
    };
  }

  if (srcX === dstX && srcZ === dstZ) {
    return {
      valid: false,
      reason: 'Selecione um lote diferente do lote atual.',
      moveFee: BUILDING_MOVE_FEE,
      effectiveRotation: srcTile.building.rotation,
      hasRoadAccess: Boolean(srcTile.building.connectedRoad),
      hasDoorClearance: true,
      collisionReason: null,
      blockedByAgent: null,
    };
  }

  const def = BUILDING_CATALOG[srcTile.building.type];
  const effectiveRotation = manualRotated
    ? ((buildRotation % 4) + 4) % 4
    : computeFacingRoadRotation(tiles, dstX, dstZ, srcTile.building.rotation);

  const footprintObb: Obb2D = {
    x: dstX,
    z: dstZ,
    halfW: 0.42,
    halfD: 0.42,
    rotationRad: effectiveRotation * (Math.PI / 2),
  };

  const hasAdjacentRoad = [
    getTile(tiles, dstX + 1, dstZ),
    getTile(tiles, dstX - 1, dstZ),
    getTile(tiles, dstX, dstZ + 1),
    getTile(tiles, dstX, dstZ - 1),
  ].some((n) => Boolean(n && n.road !== 'none'));
  const hasDoorClearance = computeDoorClearance(tiles, dstX, dstZ, effectiveRotation);

  let reason: string | null = null;
  let collisionReason: string | null = null;
  let blockedByAgent: PlacementBlockerKind = null;

  if (dstTile.building || dstTile.road !== 'none' || dstTile.conflict) {
    reason = 'Terreno de destino inválido ou ocupado.';
    blockedByAgent = 'static';
  } else if (dstTile.terrain === 'waterfront' && def?.category !== 'leisure') {
    reason = 'Área de orla reservada para praças, parques e lazer.';
    blockedByAgent = 'water';
  } else {
    const check = checkDynamicAndStaticFootprint(
      tiles,
      dstX,
      dstZ,
      footprintObb,
      false,
      dstTile.road,
      def?.category === 'leisure',
      {
        ...options,
        excludeBuildingId: srcTile.building.id,
      },
    );
    if (check.collisionReason) {
      reason = check.collisionReason;
      collisionReason = check.collisionReason;
      blockedByAgent = check.blockedByAgent;
    } else if (treasury < BUILDING_MOVE_FEE) {
      reason = `Saldo insuficiente para custo de realocação (R$ ${BUILDING_MOVE_FEE.toLocaleString('pt-BR')}).`;
    }
  }

  return {
    valid: reason === null,
    reason,
    moveFee: BUILDING_MOVE_FEE,
    effectiveRotation,
    hasRoadAccess: hasAdjacentRoad,
    hasDoorClearance,
    collisionReason,
    blockedByAgent,
    footprintObb,
  };
}

export function alignMovedBuildingAccess(tiles: TileData[], dstTile: TileData, effectiveRotation: number): void {
  if (!dstTile.building) return;
  dstTile.building.rotation = effectiveRotation;
  const access = computeBuildingAccess(tiles, dstTile);
  dstTile.building.entranceTile = access.adjacentRoadTile ?? { x: dstTile.x, z: dstTile.z };
  dstTile.building.connectedRoad = Boolean(access.adjacentRoadTile);
}
