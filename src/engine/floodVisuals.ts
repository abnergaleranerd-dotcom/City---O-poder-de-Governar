import * as THREE from 'three';
import { getRecoveryMapStatus, RECOVERY_MAP_LEGEND } from '../simulation/civic/civilDefense';
import { GRID_SIZE, TILE_WORLD_SIZE, type TileData } from '../types/game';
import { getTilePadElevation, tileToWorld } from './terrainAndRoads';

export function createFloodSurface(scene: THREE.Scene) {
  const time = { value: 0 };
  const light = { value: 1 };
  const geometry = new THREE.PlaneGeometry(TILE_WORLD_SIZE, TILE_WORLD_SIZE);
  geometry.rotateX(-Math.PI / 2);
  const count = GRID_SIZE * GRID_SIZE;
  const corners = new THREE.InstancedBufferAttribute(new Float32Array(count * 4), 4).setUsage(THREE.DynamicDrawUsage);
  const banks = new THREE.InstancedBufferAttribute(new Float32Array(count * 4), 4).setUsage(THREE.DynamicDrawUsage);
  geometry.setAttribute('floodCorners', corners);
  geometry.setAttribute('floodBanks', banks);
  const material = new THREE.MeshBasicMaterial({ transparent: true, opacity: 0.69, depthWrite: false });
  material.onBeforeCompile = shader => {
    shader.uniforms.floodTime = time;
    shader.uniforms.floodLight = light;
    const varyings = `varying vec2 floodMapPosition;
      varying vec2 floodUv;
      varying vec4 floodShore;`;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>
        attribute vec4 floodCorners;
        attribute vec4 floodBanks;
        ${varyings}
      `)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        float north = mix(floodCorners.x, floodCorners.y, uv.x);
        float south = mix(floodCorners.z, floodCorners.w, uv.x);
        transformed.y = mix(south, north, uv.y);
        floodMapPosition = (modelMatrix * instanceMatrix * vec4(position, 1.0)).xz;
        floodUv = uv;
        floodShore = floodBanks;
      `);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
        ${varyings}
        uniform float floodTime;
        uniform float floodLight;
      `)
      .replace('#include <color_fragment>', `#include <color_fragment>
        float band = sin(dot(floodMapPosition, vec2(.7, 2.3)) - floodTime * .75);
        float ripple = sin(dot(floodMapPosition, vec2(2.3, -6.4)) + band * 1.2 + floodTime * 1.3);
        float reflection = smoothstep(.57, .98, ripple * .64 + band * .36);
        vec4 edge = vec4(floodUv.x, 1.0 - floodUv.x, 1.0 - floodUv.y, floodUv.y);
        edge += 1.0 - floodShore;
        vec2 bank = vec2(min(edge.x, edge.y), min(edge.z, edge.w));
        float shore = min(bank.x, bank.y) - max(0.16 - max(bank.x, bank.y), 0.0) * 0.54;
        shore -= 0.035 * band + 0.025 * ripple;
        diffuseColor.rgb *= .94 + band * .055;
        diffuseColor.rgb += vec3(.16, .21, .23) * reflection * floodLight;
        diffuseColor.a *= smoothstep(.015, .14, shore);
      `);
  };
  const mesh = new THREE.InstancedMesh(geometry, material, count);
  mesh.count = 0;
  mesh.frustumCulled = false;
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  scene.add(mesh);
  const transform = new THREE.Object3D();
  const color = new THREE.Color();
  const shallow = new THREE.Color(0x75b9cc);
  const deep = new THREE.Color(0x20566e);
  const surface = new Float32Array(count);
  const cornerStride = GRID_SIZE + 1;
  const cornerLevels = new Float32Array(cornerStride * cornerStride);
  const wet = (x: number, z: number) => x >= 0 && x < GRID_SIZE && z >= 0 && z < GRID_SIZE
    ? surface[z * GRID_SIZE + x] : NaN;
  const marked = (x: number, z: number) => Number(!Number.isFinite(wet(x, z)));
  return {
    time, light,
    sync(tiles: TileData[], depths: Float32Array) {
      surface.fill(NaN);
      let floodCount = 0;
      for (let i = 0; i < tiles.length; i++) {
        if (depths[i] < 0.025) continue;
        surface[i] = getTilePadElevation(tiles[i]) + 0.065 + depths[i] * 0.25;
        floodCount++;
      }
      mesh.count = floodCount;
      if (!floodCount) return;
      for (let z = 0; z <= GRID_SIZE; z++) {
        for (let x = 0; x <= GRID_SIZE; x++) {
          let sum = 0;
          let samples = 0;
          for (let dz = -1; dz <= 0; dz++) {
            for (let dx = -1; dx <= 0; dx++) {
              const height = wet(x + dx, z + dz);
              if (Number.isFinite(height)) {
                sum += height;
                samples++;
              }
            }
          }
          cornerLevels[z * cornerStride + x] = samples ? sum / samples : 0;
        }
      }
      let index = 0;
      for (let i = 0; i < tiles.length; i++) {
        if (!Number.isFinite(surface[i])) continue;
        const { x, z } = tiles[i];
        const [wx, wz] = tileToWorld(x, z);
        const top = z * cornerStride + x;
        const bottom = top + cornerStride;
        corners.setXYZW(index, cornerLevels[top], cornerLevels[top + 1], cornerLevels[bottom], cornerLevels[bottom + 1]);
        banks.setXYZW(index, marked(x - 1, z), marked(x + 1, z), marked(x, z - 1), marked(x, z + 1));
        transform.position.set(wx, 0, wz);
        transform.updateMatrix();
        mesh.setMatrixAt(index, transform.matrix);
        color.copy(shallow).lerp(deep, Math.min(1, depths[i] / 1.35));
        mesh.setColorAt(index++, color);
      }
      corners.needsUpdate = true;
      banks.needsUpdate = true;
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    },
    dispose() {
      scene.remove(mesh);
      mesh.dispose();
      geometry.dispose();
      material.dispose();
    },
  };
}

export function createRecoveryMarks(scene: THREE.Scene) {
  const geometry = new THREE.PlaneGeometry(1, 1);
  geometry.rotateX(-Math.PI / 2);
  const material = new THREE.MeshBasicMaterial({ toneMapped: false, fog: false, transparent: true, depthTest: false, depthWrite: false });
  const marks = new THREE.InstancedMesh(geometry, material, GRID_SIZE * GRID_SIZE);
  marks.count = 0;
  marks.renderOrder = 4;
  marks.frustumCulled = false;
  marks.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  scene.add(marks);
  const transform = new THREE.Object3D();
  const colors = Object.fromEntries(Object.entries(RECOVERY_MAP_LEGEND).map(([key, { color }]) => [key, new THREE.Color(color)]));

  return {
    sync(tiles: TileData[], day: number, visible: boolean) {
      marks.visible = visible;
      if (!visible) return;
      let count = 0;
      for (const tile of tiles) {
        const status = getRecoveryMapStatus(tile, day);
        if (!status) continue;
        const [x, z] = tileToWorld(tile.x, tile.z);
        const surface = getTilePadElevation(tile) + Math.max(0.15, 0.09 + (tile.civic?.depth ?? 0) * 0.29);
        const road = status === 'blocked' || status === 'road';
        const buildingOffset = road ? 0 : 0.71;
        transform.position.set(x + buildingOffset, surface, z + buildingOffset);
        transform.scale.set(road ? 0.66 : 0.39, 1, road ? 0.29 : 0.39);
        transform.rotation.y = road ? 0 : Math.PI / 4;
        transform.updateMatrix();
        marks.setMatrixAt(count, transform.matrix);
        marks.setColorAt(count++, colors[status]);
      }
      marks.count = count;
      marks.instanceMatrix.needsUpdate = true;
      if (marks.instanceColor) marks.instanceColor.needsUpdate = true;
    },
    dispose() {
      scene.remove(marks);
      marks.dispose();
      geometry.dispose();
      material.dispose();
    },
  };
}
