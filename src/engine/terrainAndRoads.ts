import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import {
  GRID_SIZE,
  TILE_WORLD_SIZE,
  ThematicMapMode,
  TileData,
  BUILDING_CATALOG,
  Household,
  CitizenAgent,
} from '../types/game';
import { WORLD_SCALE } from '../simulation/worldScale';
import { BUS_SHELTER_OFFSET_TILE, resolveBusShelterSide } from '../simulation/navigation/obstacleSystem';
import { ProceduralTextureSet } from './proceduralTextures';
import { BuildingMaterialLibrary } from './buildingModels';

export interface ThematicOverlayContext {
  households?: Household[];
  citizens?: CitizenAgent[];
}

export function tileToWorld(tx: number, tz: number): [number, number] {
  return [
    (tx - (GRID_SIZE - 1) / 2) * TILE_WORLD_SIZE,
    (tz - (GRID_SIZE - 1) / 2) * TILE_WORLD_SIZE,
  ];
}

export function worldToTile(wx: number, wz: number): [number, number] | null {
  const tx = Math.round(wx / TILE_WORLD_SIZE + (GRID_SIZE - 1) / 2);
  const tz = Math.round(wz / TILE_WORLD_SIZE + (GRID_SIZE - 1) / 2);
  if (tx < 0 || tz < 0 || tx >= GRID_SIZE || tz >= GRID_SIZE) return null;
  return [tx, tz];
}

function hashCoord(x: number, z: number): number {
  const n = Math.sin(x * 12.9898 + z * 78.233) * 43758.5453;
  return n - Math.floor(n);
}

function smoothNoise(x: number, z: number): number {
  const xi = Math.floor(x);
  const zi = Math.floor(z);
  const xf = x - xi;
  const zf = z - zi;
  const u = xf * xf * (3 - 2 * xf);
  const v = zf * zf * (3 - 2 * zf);

  const a = hashCoord(xi, zi);
  const b = hashCoord(xi + 1, zi);
  const c = hashCoord(xi, zi + 1);
  const d = hashCoord(xi + 1, zi + 1);

  return (a + (b - a) * u) + (c - a) * v + (a - b - c + d) * u * v;
}

/**
 * Deterministic natural terrain height at any world (wx, wz).
 * Flattens cleanly on developed/road tiles so buildings & cars sit flush.
 */
export function getTilePadElevation(tile: TileData): number {
  if (tile.terrain === 'waterfront') return 0.04;
  if (tile.terrain === 'hill') {
    const hillWave = 0.24 + smoothNoise(tile.x * 0.25, tile.z * 0.25) * 0.28;
    return tile.road !== 'none' ? Math.min(0.26, hillWave * 0.6) : hillWave;
  }
  return 0.06;
}

export function groundHeightAt(wx: number, wz: number, tiles: TileData[]): number {
  const halfPlayable = (GRID_SIZE * TILE_WORLD_SIZE) / 2; // 24

  // Bay shoreline drop along +Z
  if (wz > halfPlayable - 1.5) {
    const shoreDist = wz - (halfPlayable - 1.5);
    const shoreDrop = Math.min(1.4, shoreDist * 0.14);
    const waveNoise = (smoothNoise(wx * 0.15, wz * 0.15) - 0.5) * 0.12;
    return Math.max(-1.1, 0.04 - shoreDrop + waveNoise);
  }

  // Natural continuous noise outside playable area (rolling Brazilian highlands / serras)
  if (Math.abs(wx) > halfPlayable || wz < -halfPlayable) {
    const dx = Math.max(0, Math.abs(wx) - halfPlayable);
    const dz = Math.max(0, -halfPlayable - wz);
    const distOut = Math.hypot(dx, dz);
    const ridge1 = smoothNoise(wx * 0.045 + 3.1, wz * 0.045 - 1.7);
    const ridge2 = smoothNoise(wx * 0.11 - 4.2, wz * 0.11 + 2.4);
    const serraRise = Math.pow(Math.min(1, distOut / 68), 1.35) * (12 + ridge1 * 18);
    const localHill = (ridge1 * 2.2 + ridge2 * 0.85) * Math.min(1, distOut / 10);
    // Taper down smoothly near the southern bay edge
    const bayTaper = THREE.MathUtils.clamp((halfPlayable + 2 - wz) / 14, 0, 1);
    return 0.06 + (serraRise + localHill) * bayTaper;
  }

  // Inside playable 24x24 area: bilinear/smooth blend around tile pads
  const gx = wx / TILE_WORLD_SIZE + (GRID_SIZE - 1) / 2;
  const gz = wz / TILE_WORLD_SIZE + (GRID_SIZE - 1) / 2;
  const tx = THREE.MathUtils.clamp(Math.round(gx), 0, GRID_SIZE - 1);
  const tz = THREE.MathUtils.clamp(Math.round(gz), 0, GRID_SIZE - 1);
  const tile = tiles[tz * GRID_SIZE + tx];

  const basePad = getTilePadElevation(tile);
  const micro = (smoothNoise(wx * 0.35, wz * 0.35) - 0.5) * 0.08;

  if (tile.building || tile.road !== 'none') {
    return basePad;
  }
  if (tile.terrain === 'waterfront') {
    const edgeT = THREE.MathUtils.clamp((wz - (halfPlayable - 3.6)) / 3.2, 0, 1);
    return THREE.MathUtils.lerp(0.06 + micro * 0.5, -0.04, edgeT);
  }
  return basePad + micro;
}

export interface ContinuousTerrainRig {
  terrainMesh: THREE.Mesh;
  gridOverlayInst: THREE.InstancedMesh;
  hitPlaneInst: THREE.InstancedMesh;
  updateTerrainForTiles: (tiles: TileData[]) => void;
  updateGridOverlay: (
    tiles: TileData[],
    mode: ThematicMapMode,
    showGridLines: boolean,
    overlayContext?: ThematicOverlayContext,
  ) => void;
  dispose: () => void;
}

function createGridCellTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 128;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = 'rgba(255,255,255,0.82)';
  ctx.fillRect(0, 0, 128, 128);
  ctx.strokeStyle = 'rgba(15,23,42,0.55)';
  ctx.lineWidth = 4;
  ctx.strokeRect(2, 2, 124, 124);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

interface TileOverlayAggregate {
  householdCount: number;
  avgVulnerability: number;
  avgIncome: number;
  avgFoodSecurity: number;
  waitingAssistCount: number;
  assistedCount: number;
  evictionRiskCount: number;
  arrearsCount: number;
  residentsCount: number;
  assistProximity: number;
  foodProximity: number;
}

export function getThematicTileColor(
  tile: TileData,
  mode: ThematicMapMode,
  out: THREE.Color,
  agg?: TileOverlayAggregate,
): THREE.Color {
  if (mode === 'flood') return out.setHSL(0.58,0.8,0.75-Math.min(1,(tile.civic?.depth ?? 0)/1.5)*0.5);
  if (mode === 'drainage') return out.setHSL((tile.civic?.drainage ?? 0)/100*0.34,0.75,0.45);
  if (mode === 'territory') return out.setHSL((1-(tile.civic?.influence ?? 5)/100)*0.34,0.75,0.45);
  if (mode === 'normal') {
    if (tile.plannedDistrict) return out.setHex(0x38bdf8);
    if (tile.concessionActive) return out.setHex(0xa855f7);
    if (tile.ownerType === 'public') return out.setHex(0x22c55e);
    if (tile.ownerType === 'available') return out.setHex(0xf59e0b);
    return out.setHex(0x64748b);
  }

  let t = 0.5;
  if (mode === 'landValue') {
    t = Math.min(1, Math.max(0, (tile.landValue - 15000) / 95000));
    return out.setHSL(0.32 * t + 0.02, 0.72, 0.45);
  }
  if (mode === 'safety') {
    t = Math.min(1, Math.max(0, tile.safetyCoverage / 100));
    return out.setHSL(0.34 * t, 0.75, 0.44);
  }
  if (mode === 'traffic') {
    if (tile.road === 'none') return out.setHex(0x475569);
    t = Math.min(1, Math.max(0, 1 - tile.trafficLoad / 100));
    return out.setHSL(0.34 * t, 0.78, 0.48);
  }
  if (mode === 'pollution') {
    t = Math.min(1, Math.max(0, 1 - tile.pollution / 60));
    return out.setHSL(0.34 * t, 0.74, 0.45);
  }
  if (mode === 'education') {
    t = Math.min(1, Math.max(0, tile.educationCoverage / 100));
    return out.setHSL(0.56 - (1 - t) * 0.48, 0.72, 0.46);
  }
  if (mode === 'health') {
    t = Math.min(1, Math.max(0, tile.healthCoverage / 100));
    return out.setHSL(0.38 * t, 0.72, 0.46);
  }
  if (mode === 'employment') {
    const jobs = tile.building ? BUILDING_CATALOG[tile.building.type].jobsProvided : 0;
    return jobs > 0 ? out.setHex(0x10b981) : out.setHex(0x475569);
  }
  if (mode === 'happiness') {
    t = Math.min(1, Math.max(0, tile.leisureCoverage / 90));
    return out.setHSL(0.35 * t, 0.75, 0.46);
  }
  if (mode === 'coverage') {
    const ok = tile.hasPower && tile.hasWater ? 1 : tile.hasPower || tile.hasWater ? 0.5 : 0;
    return ok === 1 ? out.setHex(0x0ea5e9) : ok === 0.5 ? out.setHex(0xf59e0b) : out.setHex(0xef4444);
  }
  if (mode === 'vulnerability') {
    if (tile.conflict) return out.setHex(0xdc2626);
    if (agg && agg.householdCount > 0) {
      t = Math.min(1, Math.max(0, 1 - agg.avgVulnerability / 100));
      return out.setHSL(0.34 * t, 0.76, 0.45);
    }
    const infraScore = (tile.hasPower ? 0.3 : 0) + (tile.hasWater ? 0.3 : 0) + (tile.safetyCoverage / 100) * 0.4;
    return out.setHSL(0.34 * Math.min(1, Math.max(0, infraScore)), 0.55, 0.44);
  }
  if (mode === 'income') {
    if (agg && agg.householdCount > 0) {
      t = Math.min(1, Math.max(0, agg.avgIncome / 9500));
      return out.setHSL(0.35 * t, 0.74, 0.44);
    }
    if (tile.building && BUILDING_CATALOG[tile.building.type].jobsProvided > 0) {
      return out.setHex(0x2563eb);
    }
    t = Math.min(1, Math.max(0, (tile.landValue - 15000) / 95000));
    return out.setHSL(0.34 * t, 0.5, 0.42);
  }
  if (mode === 'foodSecurity') {
    if (agg && agg.householdCount > 0) {
      t = Math.min(1, Math.max(0, agg.avgFoodSecurity / 100));
      return out.setHSL(0.35 * t, 0.78, 0.45);
    }
    t = agg ? Math.min(1, Math.max(0, agg.foodProximity)) : 0.35;
    return out.setHSL(0.35 * t, 0.65, 0.44);
  }
  if (mode === 'assistanceAccess') {
    if (
      tile.building &&
      (tile.building.type === 'centro_assistencia' ||
        tile.building.type === 'abrigo_municipal' ||
        tile.building.type === 'restaurante_popular' ||
        tile.building.type === 'centro_qualificacao' ||
        tile.building.type === 'prefeitura')
    ) {
      return out.setHex(0x0284c7);
    }
    if (agg && agg.waitingAssistCount > 0) return out.setHex(0xef4444);
    if (agg && agg.assistedCount > 0) return out.setHex(0x22c55e);
    t = agg ? Math.min(1, Math.max(0, agg.assistProximity)) : 0.25;
    return out.setHSL(0.55 * t, 0.68, 0.45);
  }
  if (mode === 'housingPressure') {
    if (tile.conflict) return out.setHex(0xdc2626);
    if (tile.building?.type === 'abrigo_municipal') return out.setHex(0x0ea5e9);
    if (tile.building?.type === 'conjunto_habitacional') return out.setHex(0x10b981);
    if (agg && agg.householdCount > 0) {
      const cap = tile.building ? BUILDING_CATALOG[tile.building.type].housingCapacity * tile.building.level : 0;
      const crowd = cap > 0 ? agg.residentsCount / cap : 0;
      const stress = Math.min(
        1,
        (agg.evictionRiskCount > 0 ? 0.5 : 0) + (agg.arrearsCount > 0 ? 0.3 : 0) + Math.max(0, crowd - 0.85),
      );
      return out.setHSL(0.34 * (1 - stress), 0.78, 0.46);
    }
    return tile.zone === 'residential' ? out.setHex(0x64748b) : out.setHex(0x475569);
  }
  if (mode === 'buildingConservation') {
    if (!tile.building) return out.setHex(0x475569);
    const cond = tile.building.condition ?? 90;
    if (cond < 15 || tile.building.conservationState === 'abandonado') return out.setHex(0x7f1d1d);
    if (cond < 35 || tile.building.conservationState === 'precario') return out.setHex(0xef4444);
    if (cond < 65 || tile.building.conservationState === 'desgastado') return out.setHex(0xf59e0b);
    return out.setHex(0x22c55e);
  }
  return out.setHex(0x5a8e4b);
}

export function createContinuousTerrain(
  scene: THREE.Scene,
  textures: ProceduralTextureSet,
  initialTiles: TileData[],
): ContinuousTerrainRig {
  const segs = 128;
  const worldSpan = 240;
  const terrainGeo = new THREE.PlaneGeometry(worldSpan, worldSpan, segs, segs);
  terrainGeo.rotateX(-Math.PI / 2);

  const count = terrainGeo.attributes.position.count;
  const colors = new Float32Array(count * 3);
  terrainGeo.setAttribute('color', new THREE.BufferAttribute(colors, 3));

  const terrainMat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    map: textures.terrain.map,
    normalMap: textures.terrain.normalMap,
    normalScale: new THREE.Vector2(0.45, 0.45),
    roughnessMap: textures.terrain.roughnessMap,
    roughness: 0.92,
    metalness: 0.02,
  });

  const terrainMesh = new THREE.Mesh(terrainGeo, terrainMat);
  terrainMesh.receiveShadow = true;
  terrainMesh.castShadow = false;
  scene.add(terrainMesh);

  // Invisible raycast plane per tile (layer 1) so tile picking remains 100% accurate
  const totalTiles = GRID_SIZE * GRID_SIZE;
  const cellGeo = new THREE.PlaneGeometry(TILE_WORLD_SIZE, TILE_WORLD_SIZE);
  cellGeo.rotateX(-Math.PI / 2);

  const hitMat = new THREE.MeshBasicMaterial({ visible: false });
  const hitPlaneInst = new THREE.InstancedMesh(cellGeo, hitMat, totalTiles);
  hitPlaneInst.layers.set(1);

  const gridCellTex = createGridCellTexture();
  const overlayMat = new THREE.MeshBasicMaterial({
    map: gridCellTex,
    transparent: true,
    opacity: 0.42,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });
  const gridOverlayInst = new THREE.InstancedMesh(cellGeo, overlayMat, totalTiles);
  gridOverlayInst.visible = false;
  gridOverlayInst.renderOrder = 3;

  const dummy = new THREE.Object3D();
  for (let z = 0; z < GRID_SIZE; z++) {
    for (let x = 0; x < GRID_SIZE; x++) {
      const idx = z * GRID_SIZE + x;
      const [wx, wz] = tileToWorld(x, z);
      const y = getTilePadElevation(initialTiles[idx]) + 0.018;
      dummy.position.set(wx, y, wz);
      dummy.updateMatrix();
      hitPlaneInst.setMatrixAt(idx, dummy.matrix);
      gridOverlayInst.setMatrixAt(idx, dummy.matrix);
    }
  }
  hitPlaneInst.instanceMatrix.needsUpdate = true;
  gridOverlayInst.instanceMatrix.needsUpdate = true;
  hitPlaneInst.computeBoundingSphere();
  gridOverlayInst.computeBoundingSphere();
  scene.add(hitPlaneInst);
  scene.add(gridOverlayInst);

  const colGrass = new THREE.Color(0x60904d);
  const colFertile = new THREE.Color(0x78a85b);
  const colHill = new THREE.Color(0x728952);
  const colRock = new THREE.Color(0x6c6e66);
  const colSand = new THREE.Color(0xcab68b);
  const colEarth = new THREE.Color(0x74624a);
  const colUrban = new THREE.Color(0x82926b);
  const tmpColor = new THREE.Color();

  const updateTerrainForTiles = (tiles: TileData[]) => {
    const pos = terrainGeo.attributes.position as THREE.BufferAttribute;
    const colAttr = terrainGeo.attributes.color as THREE.BufferAttribute;
    const halfPlayable = (GRID_SIZE * TILE_WORLD_SIZE) / 2;

    for (let i = 0; i < pos.count; i++) {
      const vx = pos.getX(i);
      const vz = pos.getZ(i);
      const vy = groundHeightAt(vx, vz, tiles);
      pos.setY(i, vy);

      // Organic color blending
      const n1 = smoothNoise(vx * 0.14 + 5, vz * 0.14 - 3);
      const n2 = smoothNoise(vx * 0.32 - 2, vz * 0.32 + 7);

      if (vz > halfPlayable - 2.6) {
        const beachT = THREE.MathUtils.clamp((vz - (halfPlayable - 2.6)) / 2.2, 0, 1);
        tmpColor.copy(colGrass).lerp(colSand, beachT);
        if (vy < -0.15) tmpColor.lerp(colEarth, 0.55);
      } else if (Math.abs(vx) <= halfPlayable && vz >= -halfPlayable) {
        const tx = THREE.MathUtils.clamp(Math.round(vx / TILE_WORLD_SIZE + (GRID_SIZE - 1) / 2), 0, GRID_SIZE - 1);
        const tz = THREE.MathUtils.clamp(Math.round(vz / TILE_WORLD_SIZE + (GRID_SIZE - 1) / 2), 0, GRID_SIZE - 1);
        const t = tiles[tz * GRID_SIZE + tx];

        if (t.terrain === 'fertile') tmpColor.copy(colFertile);
        else if (t.terrain === 'hill') tmpColor.copy(colHill).lerp(colRock, n1 * 0.42);
        else if (t.terrain === 'waterfront') tmpColor.copy(colSand).lerp(colGrass, 0.25);
        else tmpColor.copy(colGrass);

        // Earth/urban transition under structures or polluted industrial areas
        if (t.building || t.road !== 'none') {
          tmpColor.lerp(colUrban, 0.42);
        } else if (t.pollution > 18) {
          tmpColor.lerp(colEarth, Math.min(0.45, (t.pollution - 18) / 50));
        }
        tmpColor.offsetHSL((n1 - 0.5) * 0.025, (n2 - 0.5) * 0.06, (n1 - 0.5) * 0.05);
      } else {
        // Outer wilderness & mountains
        tmpColor.copy(colGrass).lerp(colHill, THREE.MathUtils.clamp(vy / 5, 0, 1));
        if (vy > 4.5) {
          tmpColor.lerp(colRock, THREE.MathUtils.clamp((vy - 4.5) / 8, 0, 0.72));
        }
        tmpColor.offsetHSL((n1 - 0.5) * 0.02, 0, (n2 - 0.5) * 0.05);
      }

      colAttr.setXYZ(i, tmpColor.r, tmpColor.g, tmpColor.b);
    }

    pos.needsUpdate = true;
    colAttr.needsUpdate = true;
    terrainGeo.computeVertexNormals();

    // Refresh hit/overlay pad heights to match developed tiles
    for (let z = 0; z < GRID_SIZE; z++) {
      for (let x = 0; x < GRID_SIZE; x++) {
        const idx = z * GRID_SIZE + x;
        const [wx, wz] = tileToWorld(x, z);
        const y = getTilePadElevation(tiles[idx]) + 0.018;
        dummy.position.set(wx, y, wz);
        dummy.updateMatrix();
        hitPlaneInst.setMatrixAt(idx, dummy.matrix);
        gridOverlayInst.setMatrixAt(idx, dummy.matrix);
      }
    }
    hitPlaneInst.instanceMatrix.needsUpdate = true;
    gridOverlayInst.instanceMatrix.needsUpdate = true;
  };

  const updateGridOverlay = (
    tiles: TileData[],
    mode: ThematicMapMode,
    showGridLines: boolean,
    overlayContext?: ThematicOverlayContext,
  ) => {
    const shouldShow = mode !== 'recovery' && (mode !== 'normal' || showGridLines);
    gridOverlayInst.visible = shouldShow;
    if (!shouldShow) return;

    const needsContext =
      mode === 'vulnerability' ||
      mode === 'income' ||
      mode === 'foodSecurity' ||
      mode === 'assistanceAccess' ||
      mode === 'housingPressure';
    const aggMap = needsContext ? new Map<string, TileOverlayAggregate>() : null;

    if (aggMap) {
      const getAgg = (key: string): TileOverlayAggregate => {
        let e = aggMap.get(key);
        if (!e) {
          e = {
            householdCount: 0,
            avgVulnerability: 0,
            avgIncome: 0,
            avgFoodSecurity: 0,
            waitingAssistCount: 0,
            assistedCount: 0,
            evictionRiskCount: 0,
            arrearsCount: 0,
            residentsCount: 0,
            assistProximity: 0,
            foodProximity: 0,
          };
          aggMap.set(key, e);
        }
        return e;
      };

      for (const hh of overlayContext?.households ?? []) {
        if (!hh.homeTileKey) continue;
        const a = getAgg(hh.homeTileKey);
        a.householdCount += 1;
        a.avgVulnerability += hh.vulnerabilityScore ?? 20;
        a.avgIncome += hh.totalIncome ?? 0;
        a.avgFoodSecurity += hh.foodSecurityScore ?? 75;
        if (hh.waitingForAssistance) a.waitingAssistCount += 1;
        if ((hh.socialBenefits ?? 0) > 0) a.assistedCount += 1;
        if (hh.evictionRisk) a.evictionRiskCount += 1;
        if ((hh.arrears ?? 0) > 0 || (hh.arrearsMonths ?? 0) > 0) a.arrearsCount += 1;
        a.residentsCount += hh.memberIds.length;
      }
      for (const a of aggMap.values()) {
        if (a.householdCount > 0) {
          a.avgVulnerability /= a.householdCount;
          a.avgIncome /= a.householdCount;
          a.avgFoodSecurity /= a.householdCount;
        }
      }

      if (mode === 'assistanceAccess' || mode === 'foodSecurity') {
        const assistAnchors: TileData[] = [];
        const foodAnchors: TileData[] = [];
        for (let ti = 0; ti < tiles.length; ti++) {
          const b = tiles[ti].building;
          if (!b || (b.constructionStage && b.constructionStage !== 'operational')) continue;
          if (
            b.type === 'centro_assistencia' ||
            b.type === 'abrigo_municipal' ||
            b.type === 'restaurante_popular' ||
            b.type === 'centro_qualificacao' ||
            b.type === 'prefeitura'
          ) {
            assistAnchors.push(tiles[ti]);
          }
          if (
            b.type === 'mercado' ||
            b.type === 'padaria' ||
            b.type === 'restaurante' ||
            b.type === 'restaurante_popular' ||
            b.type === 'shopping'
          ) {
            foodAnchors.push(tiles[ti]);
          }
        }
        for (let ti = 0; ti < tiles.length; ti++) {
          const tile = tiles[ti];
          const key = `${tile.x},${tile.z}`;
          const a = getAgg(key);
          for (const anc of assistAnchors) {
            const d = Math.hypot(tile.x - anc.x, tile.z - anc.z);
            a.assistProximity = Math.max(a.assistProximity, Math.max(0, 1 - d / 10));
          }
          for (const anc of foodAnchors) {
            const d = Math.hypot(tile.x - anc.x, tile.z - anc.z);
            a.foodProximity = Math.max(a.foodProximity, Math.max(0, 1 - d / 9));
          }
        }
      }
    }

    overlayMat.opacity = mode !== 'normal' ? 0.64 : 0.28;
    for (let i = 0; i < tiles.length; i++) {
      const tile = tiles[i];
      const agg = aggMap?.get(`${tile.x},${tile.z}`);
      getThematicTileColor(tile, mode, tmpColor, agg);
      gridOverlayInst.setColorAt(i, tmpColor);
    }
    if (gridOverlayInst.instanceColor) {
      gridOverlayInst.instanceColor.needsUpdate = true;
    }
  };

  updateTerrainForTiles(initialTiles);

  return {
    terrainMesh,
    gridOverlayInst,
    hitPlaneInst,
    updateTerrainForTiles,
    updateGridOverlay,
    dispose: () => {
      scene.remove(terrainMesh);
      scene.remove(hitPlaneInst);
      scene.remove(gridOverlayInst);
      terrainGeo.dispose();
      terrainMat.dispose();
      cellGeo.dispose();
      hitMat.dispose();
      gridCellTex.dispose();
      overlayMat.dispose();
    },
  };
}

export interface RoadNetworkBuildResult {
  dispose: () => void;
}

// Shared primitive geometries for smart connected roads & street furniture
const _box1 = new THREE.BoxGeometry(1, 1, 1);
const _cyl1 = new THREE.CylinderGeometry(1, 1, 1, 8);
const _plane1 = new THREE.PlaneGeometry(1, 1);

export interface RoadLampGeoms {
  poleGeo: THREE.BufferGeometry;
  bulbGeo: THREE.BufferGeometry;
}

const ROAD_DIRECTIONS = [[0, -1], [1, 0], [0, 1], [-1, 0]] as const;

function roadWidth(road: TileData['road']): number {
  return road === 'avenida' ? WORLD_SCALE.avenueAsphaltWidthU : WORLD_SCALE.streetAsphaltWidthU;
}

interface RoadOutlinePoint {
  point: THREE.Vector2;
  onSeam: boolean;
}

function roundedRoadOutline(halfWidth: number, connectionWidths: number[]): RoadOutlinePoint[] {
  const halfTile = TILE_WORLD_SIZE / 2;
  const anchors: RoadOutlinePoint[] = [];
  for (let side = 0; side < 4; side++) {
    const [dx, dz] = ROAD_DIRECTIONS[side];
    const addAnchor = (right: number, forward: number, onSeam: boolean) => {
      anchors.push({ point: new THREE.Vector2(-dz * right + dx * forward, dx * right + dz * forward), onSeam });
    };
    const opening = connectionWidths[side];
    // One corner between this side and the next. Seams must keep their full width.
    if (opening > 0) {
      addAnchor(-opening, halfTile, true);
      addAnchor(opening, halfTile, true);
    }
    addAnchor(halfWidth, halfWidth, false);
  }

  const outline: RoadOutlinePoint[] = [];
  anchors.forEach((anchor, index) => {
    if (anchor.onSeam) {
      outline.push(anchor);
      return;
    }
    const before = anchors[(index + anchors.length - 1) % anchors.length].point;
    const after = anchors[(index + 1) % anchors.length].point;
    const lead = anchor.point.clone().lerp(before, Math.min(0.44, 0.16 / anchor.point.distanceTo(before)));
    const exit = anchor.point.clone().lerp(after, Math.min(0.44, 0.16 / anchor.point.distanceTo(after)));
    for (let step = 0; step <= 4; step++) {
      const t = step / 4;
      const point = new THREE.Vector2()
        .addScaledVector(lead, (1 - t) ** 2)
        .addScaledVector(anchor.point, 2 * t * (1 - t))
        .addScaledVector(exit, t ** 2);
      outline.push({ point, onSeam: false });
    }
  });
  return outline;
}

/** Returns world-space visual surfaces. Road graph and collision offsets use the tile topology. */
export function createRoadTileSurfaces(tiles: TileData[], tile: TileData) {
  const width = roadWidth(tile.road);
  const connections = ROAD_DIRECTIONS.map(([dx, dz]) => {
    const x = tile.x + dx;
    const z = tile.z + dz;
    if (x < 0 || x >= GRID_SIZE || z < 0 || z >= GRID_SIZE) return 0;
    const neighbor = tiles[z * GRID_SIZE + x];
    return neighbor.road === 'none' ? 0 : (width + roadWidth(neighbor.road)) / 4;
  });
  const outline = roundedRoadOutline(width / 2, connections);
  const lip = 0.042;
  const outer = roundedRoadOutline(width / 2 + lip, connections.map((w) => w ? w + lip : 0));
  const [wx, wz] = tileToWorld(tile.x, tile.z);
  const padY = getTilePadElevation(tile);
  const asphaltY = padY + 0.058;
  const pavement = new THREE.ShapeGeometry(new THREE.Shape(outline.map(({ point }) => new THREE.Vector2(point.x, -point.y))));
  pavement.rotateX(-Math.PI / 2);
  pavement.translate(wx, asphaltY, wz);

  const pavementPositions = pavement.getAttribute('position');
  const pavementUvs = pavement.getAttribute('uv');
  for (let i = 0; i < pavementPositions.count; i++) {
    pavementUvs.setXY(i, pavementPositions.getX(i) * 0.5, -pavementPositions.getZ(i) * 0.5);
  }

  const curbPositions: number[] = [];
  const curbNormals: number[] = [];
  const curbUvs: number[] = [];
  const curbIndices: number[] = [];
  outline.forEach(({ point }, index) => {
    const curbPoint = outer[index].point;
    curbPositions.push(wx + point.x, asphaltY, wz + point.y, wx + curbPoint.x, padY + 0.079, wz + curbPoint.y);
    curbNormals.push(0, 1, 0, 0, 1, 0);
    curbUvs.push(point.x, point.y, curbPoint.x, curbPoint.y);

    const nextIndex = (index + 1) % outline.length;
    if (!outline[index].onSeam || !outline[nextIndex].onSeam) {
      const i = index * 2;
      const j = nextIndex * 2;
      curbIndices.push(i, j, i + 1, j, j + 1, i + 1);
    }
  });
  const curb = new THREE.BufferGeometry();
  curb.setAttribute('position', new THREE.Float32BufferAttribute(curbPositions, 3));
  curb.setAttribute('normal', new THREE.Float32BufferAttribute(curbNormals, 3));
  curb.setAttribute('uv', new THREE.Float32BufferAttribute(curbUvs, 2));
  curb.setIndex(curbIndices);
  return { pavement, curb };
}

/**
 * Builds connected seamless asphalt segments, curbs, sidewalks, crosswalks,
 * streetlights and avenue bus stops.
 */
export function buildConnectedRoadNetwork(
  targetGroup: THREE.Group,
  tiles: TileData[],
  textures: ProceduralTextureSet,
  mats: BuildingMaterialLibrary,
  transitBudget: number,
  lampGeoms?: RoadLampGeoms | null,
): RoadNetworkBuildResult {
  while (targetGroup.children.length > 0) {
    targetGroup.remove(targetGroup.children[0]);
  }

  const asphaltMat = new THREE.MeshStandardMaterial({
    map: textures.asphalt.map,
    normalMap: textures.asphalt.normalMap,
    normalScale: new THREE.Vector2(0.75, 0.75),
    roughnessMap: textures.asphalt.roughnessMap,
    color: transitBudget < 0.75 ? 0xa8adb1 : 0xd5d9de,
    roughness: 0.85,
    metalness: 0.06,
  });

  const sidewalkMat = new THREE.MeshStandardMaterial({
    map: textures.concrete.map,
    normalMap: textures.concrete.normalMap,
    normalScale: new THREE.Vector2(0.65, 0.65),
    roughnessMap: textures.concrete.roughnessMap,
    color: transitBudget < 0.75 ? 0xbab3a5 : 0xe2dacb,
    roughness: 0.84,
    metalness: 0.03,
  });

  const curbMat = new THREE.MeshStandardMaterial({
    color: 0xc0b8a8,
    roughness: 0.86,
    metalness: 0.05,
  });

  const yellowPaintMat = new THREE.MeshStandardMaterial({
    color: 0xeab308,
    roughness: 0.65,
    metalness: 0.05,
  });

  const whitePaintMat = new THREE.MeshStandardMaterial({
    color: 0xf1f5f9,
    roughness: 0.65,
    metalness: 0.05,
  });

  const medianGrassMat = new THREE.MeshStandardMaterial({
    color: 0x4d7c3f,
    roughness: 0.9,
  });

  const poleMat = new THREE.MeshStandardMaterial({
    color: 0x334155,
    roughness: 0.38,
    metalness: 0.78,
  });

  // Count road tiles to size instanced furniture pools
  const roadTiles: TileData[] = [];
  for (const t of tiles) {
    if (t.road !== 'none') roadTiles.push(t);
  }
  if (roadTiles.length === 0) {
    return {
      dispose: () => {
        asphaltMat.dispose();
        sidewalkMat.dispose();
        curbMat.dispose();
        yellowPaintMat.dispose();
        whitePaintMat.dispose();
        medianGrassMat.dispose();
        poleMat.dispose();
      },
    };
  }

  // Gather instance transforms for sidewalks, asphalt strips, markings, and props
  const sidewalkMatrices: THREE.Matrix4[] = [];
  const asphaltPieces: THREE.BufferGeometry[] = [];
  const yellowMatrices: THREE.Matrix4[] = [];
  const whiteMatrices: THREE.Matrix4[] = [];
  const curbPieces: THREE.BufferGeometry[] = [];
  const medianMatrices: THREE.Matrix4[] = [];
  const lampPostCoords: { wx: number; wy: number; wz: number; rotY: number }[] = [];
  const busStopCoords: { wx: number; wy: number; wz: number; rotY: number }[] = [];

  const dummy = new THREE.Object3D();
  const pushBox = (
    list: THREE.Matrix4[],
    x: number,
    y: number,
    z: number,
    sx: number,
    sy: number,
    sz: number,
  ) => {
    dummy.position.set(x, y, z);
    dummy.rotation.set(0, 0, 0);
    dummy.scale.set(sx, sy, sz);
    dummy.updateMatrix();
    list.push(dummy.matrix.clone());
  };

  const hasRoad = (x: number, z: number) => {
    if (x < 0 || z < 0 || x >= GRID_SIZE || z >= GRID_SIZE) return false;
    return tiles[z * GRID_SIZE + x].road !== 'none';
  };

  for (const tile of roadTiles) {
    const [wx, wz] = tileToWorld(tile.x, tile.z);
    const baseY = getTilePadElevation(tile);
    const isAve = tile.road === 'avenida';

    const n = hasRoad(tile.x, tile.z - 1);
    const s = hasRoad(tile.x, tile.z + 1);
    const w = hasRoad(tile.x - 1, tile.z);
    const e = hasRoad(tile.x + 1, tile.z);
    const degree = (n ? 1 : 0) + (s ? 1 : 0) + (w ? 1 : 0) + (e ? 1 : 0);

    // Sidewalk base slab filling full 2x2 footprint cleanly
    pushBox(sidewalkMatrices, wx, baseY + 0.025, wz, TILE_WORLD_SIZE, 0.05, TILE_WORLD_SIZE);

    const roadW = roadWidth(tile.road);
    const lampGap = WORLD_SCALE.lampCurbGapU;
    const busGap = WORLD_SCALE.busStopCurbGapU;
    const halfSpan = TILE_WORLD_SIZE / 2;
    const { pavement, curb } = createRoadTileSurfaces(tiles, tile);
    asphaltPieces.push(pavement);
    curbPieces.push(curb);

    // Center markings, medians & crosswalks
    const isStraightNS = (n || s) && !w && !e;
    const isStraightEW = (w || e) && !n && !s;

    if (isStraightNS || degree === 0) {
      if (isAve) {
        pushBox(medianMatrices, wx, baseY + 0.075, wz, 0.14, 0.06, TILE_WORLD_SIZE * 0.92);
        for (const zOff of [-0.45, 0.45]) {
          pushBox(whiteMatrices, wx - 0.4, baseY + 0.06, wz + zOff, 0.035, 0.004, 0.34);
          pushBox(whiteMatrices, wx + 0.4, baseY + 0.06, wz + zOff, 0.035, 0.004, 0.34);
        }
      } else {
        for (const zOff of [-0.55, 0.0, 0.55]) {
          pushBox(yellowMatrices, wx, baseY + 0.06, wz + zOff, 0.045, 0.004, 0.28);
        }
      }
      // Alternating streetlamp on sidewalk curb
      if ((tile.x + tile.z) % 2 === 0) {
        lampPostCoords.push({
          wx: wx + roadW / 2 + lampGap,
          wy: baseY + 0.05,
          wz,
          rotY: Math.PI,
        });
      }
      if (isAve && ((tile.x * 3 + tile.z) % 5 === 0 || tile.busStop)) {
        const side = resolveBusShelterSide(tiles, tile, 'NS');
        if (side !== 0) {
          busStopCoords.push({
            wx: wx + side * (roadW / 2 + busGap),
            wy: baseY + 0.05,
            wz: wz + BUS_SHELTER_OFFSET_TILE * TILE_WORLD_SIZE,
            rotY: side === -1 ? Math.PI / 2 : -Math.PI / 2,
          });
        }
      }
    } else if (isStraightEW) {
      if (isAve) {
        pushBox(medianMatrices, wx, baseY + 0.075, wz, TILE_WORLD_SIZE * 0.92, 0.06, 0.14);
        for (const xOff of [-0.45, 0.45]) {
          pushBox(whiteMatrices, wx + xOff, baseY + 0.06, wz - 0.4, 0.34, 0.004, 0.035);
          pushBox(whiteMatrices, wx + xOff, baseY + 0.06, wz + 0.4, 0.34, 0.004, 0.035);
        }
      } else {
        for (const xOff of [-0.55, 0.0, 0.55]) {
          pushBox(yellowMatrices, wx + xOff, baseY + 0.06, wz, 0.28, 0.004, 0.045);
        }
      }
      if ((tile.x + tile.z) % 2 === 0) {
        lampPostCoords.push({
          wx,
          wy: baseY + 0.05,
          wz: wz - roadW / 2 - lampGap,
          rotY: -Math.PI / 2,
        });
      }
      if (isAve && ((tile.x + tile.z * 3) % 5 === 0 || tile.busStop)) {
        const side = resolveBusShelterSide(tiles, tile, 'EW');
        if (side !== 0) {
          busStopCoords.push({
            wx: wx + BUS_SHELTER_OFFSET_TILE * TILE_WORLD_SIZE,
            wy: baseY + 0.05,
            wz: wz + side * (roadW / 2 + busGap),
            rotY: side === 1 ? Math.PI : 0,
          });
        }
      }
    } else if (degree >= 3) {
      // Crosswalks (faixas de pedestres) at 3-way & 4-way intersections
      const barOffsets = [-0.36, -0.18, 0.0, 0.18, 0.36];
      if (n) {
        for (const bx of barOffsets) {
          pushBox(whiteMatrices, wx + bx, baseY + 0.061, wz - halfSpan + 0.16, 0.08, 0.004, 0.24);
        }
      }
      if (s) {
        for (const bx of barOffsets) {
          pushBox(whiteMatrices, wx + bx, baseY + 0.061, wz + halfSpan - 0.16, 0.08, 0.004, 0.24);
        }
      }
      if (w) {
        for (const bz of barOffsets) {
          pushBox(whiteMatrices, wx - halfSpan + 0.16, baseY + 0.061, wz + bz, 0.24, 0.004, 0.08);
        }
      }
      if (e) {
        for (const bz of barOffsets) {
          pushBox(whiteMatrices, wx + halfSpan - 0.16, baseY + 0.061, wz + bz, 0.24, 0.004, 0.08);
        }
      }
    } else if (degree === 2) {
      // Curve / corner sidewalk accent lamp
      if ((tile.x + tile.z) % 2 === 0) {
        lampPostCoords.push({
          wx: wx + (e ? -roadW / 2 - lampGap : roadW / 2 + lampGap),
          wy: baseY + 0.05,
          wz: wz + (s ? -roadW / 2 - lampGap : roadW / 2 + lampGap),
          rotY: 0,
        });
      }
    }
  }

  const addInstancedBoxes = (
    matrices: THREE.Matrix4[],
    mat: THREE.Material,
    receiveShadow = true,
    castShadow = false,
  ) => {
    if (matrices.length === 0) return null;
    const inst = new THREE.InstancedMesh(_box1, mat, matrices.length);
    for (let i = 0; i < matrices.length; i++) {
      inst.setMatrixAt(i, matrices[i]);
    }
    inst.instanceMatrix.needsUpdate = true;
    inst.receiveShadow = receiveShadow;
    inst.castShadow = castShadow;
    inst.computeBoundingSphere();
    targetGroup.add(inst);
    return inst;
  };

  addInstancedBoxes(sidewalkMatrices, sidewalkMat, true, false);
  const roadGeometries = [
    [asphaltPieces, asphaltMat],
    [curbPieces, curbMat],
  ] as const;
  const surfaces = roadGeometries.map(([pieces, material]) => {
    const geometry = mergeGeometries(pieces)!;
    pieces.forEach((piece) => piece.dispose());
    const mesh = new THREE.Mesh(geometry, material);
    mesh.receiveShadow = true;
    targetGroup.add(mesh);
    return mesh;
  });
  addInstancedBoxes(yellowMatrices, yellowPaintMat, false, false);
  addInstancedBoxes(whiteMatrices, whitePaintMat, false, false);
  addInstancedBoxes(medianMatrices, medianGrassMat, true, false);

  // Instanced Streetlights (GLB fluted gooseneck lamp when loaded, procedural fallback otherwise)
  if (lampPostCoords.length > 0) {
    if (lampGeoms) {
      const poleInst = new THREE.InstancedMesh(lampGeoms.poleGeo, poleMat, lampPostCoords.length);
      const bulbInst = new THREE.InstancedMesh(lampGeoms.bulbGeo, mats.nightGlowMat, lampPostCoords.length);
      poleInst.castShadow = true;
      lampPostCoords.forEach((lp, idx) => {
        dummy.position.set(lp.wx, lp.wy, lp.wz);
        dummy.rotation.set(0, lp.rotY, 0);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        poleInst.setMatrixAt(idx, dummy.matrix);
        bulbInst.setMatrixAt(idx, dummy.matrix);
      });
      poleInst.instanceMatrix.needsUpdate = true;
      bulbInst.instanceMatrix.needsUpdate = true;
      poleInst.computeBoundingSphere();
      bulbInst.computeBoundingSphere();
      targetGroup.add(poleInst, bulbInst);
    } else {
      const poleInst = new THREE.InstancedMesh(_cyl1, poleMat, lampPostCoords.length);
      const armInst = new THREE.InstancedMesh(_box1, poleMat, lampPostCoords.length);
      const bulbInst = new THREE.InstancedMesh(_box1, mats.nightGlowMat, lampPostCoords.length);
      poleInst.castShadow = true;

      lampPostCoords.forEach((lp, idx) => {
        dummy.position.set(lp.wx, lp.wy + 0.38, lp.wz);
        dummy.rotation.set(0, lp.rotY, 0);
        dummy.scale.set(0.024, 0.76, 0.024);
        dummy.updateMatrix();
        poleInst.setMatrixAt(idx, dummy.matrix);

        const armOffX = Math.cos(lp.rotY) * 0.09;
        const armOffZ = -Math.sin(lp.rotY) * 0.09;
        dummy.position.set(lp.wx + armOffX, lp.wy + 0.745, lp.wz + armOffZ);
        dummy.rotation.set(0, lp.rotY, 0);
        dummy.scale.set(0.22, 0.02, 0.024);
        dummy.updateMatrix();
        armInst.setMatrixAt(idx, dummy.matrix);

        dummy.position.set(lp.wx + armOffX * 1.6, lp.wy + 0.735, lp.wz + armOffZ * 1.6);
        dummy.scale.set(0.07, 0.022, 0.045);
        dummy.updateMatrix();
        bulbInst.setMatrixAt(idx, dummy.matrix);
      });
      poleInst.instanceMatrix.needsUpdate = true;
      armInst.instanceMatrix.needsUpdate = true;
      bulbInst.instanceMatrix.needsUpdate = true;
      poleInst.computeBoundingSphere();
      armInst.computeBoundingSphere();
      bulbInst.computeBoundingSphere();
      targetGroup.add(poleInst, armInst, bulbInst);
    }
  }

  // Instanced Bus Stops along Avenues
  if (busStopCoords.length > 0) {
    const shelterRoofInst = new THREE.InstancedMesh(_box1, mats.glassMat, busStopCoords.length);
    const shelterBackInst = new THREE.InstancedMesh(_box1, mats.blueAccentMat, busStopCoords.length);
    busStopCoords.forEach((bs, idx) => {
      dummy.position.set(bs.wx, bs.wy + 0.34, bs.wz);
      dummy.rotation.set(0, bs.rotY, 0);
      dummy.scale.set(0.26, 0.03, 0.44);
      dummy.updateMatrix();
      shelterRoofInst.setMatrixAt(idx, dummy.matrix);

      dummy.position.set(bs.wx, bs.wy + 0.18, bs.wz);
      dummy.scale.set(0.04, 0.32, 0.36);
      dummy.updateMatrix();
      shelterBackInst.setMatrixAt(idx, dummy.matrix);
    });
    shelterRoofInst.instanceMatrix.needsUpdate = true;
    shelterBackInst.instanceMatrix.needsUpdate = true;
    targetGroup.add(shelterRoofInst, shelterBackInst);
  }

  return {
    dispose: () => {
      while (targetGroup.children.length > 0) {
        targetGroup.remove(targetGroup.children[0]);
      }
      for (const surface of surfaces) surface.geometry.dispose();
      asphaltMat.dispose();
      sidewalkMat.dispose();
      curbMat.dispose();
      yellowPaintMat.dispose();
      whitePaintMat.dispose();
      medianGrassMat.dispose();
      poleMat.dispose();
    },
  };
}
