import * as THREE from 'three';
import { GRID_SIZE, type CitizenAgent, type PathPoint, type RoadVehicleSim, type TileData } from '../types/game';
import { districtAt, type PatrolAssignment, type SafetyOccurrence } from '../simulation/civic/publicSafety';
import type { UrbanNavigationCache } from '../simulation/navigation/routeCache';
import { getVehicleObb, testObbVsCircle } from '../simulation/navigation/spatialSafety';
import { potholeCount } from '../simulation/urban/roadMaintenance';
import { getTilePadElevation, groundHeightAt, tileToWorld } from './terrainAndRoads';

interface FootPatrol {
  actor: CitizenAgent;
  route: PathPoint[];
  next: number;
  direction: number;
}

export function createFootPatrols() {
  let signature = '';
  let teams: FootPatrol[] = [];
  let actors: CitizenAgent[] = [];
  return (assignment: PatrolAssignment, nav: UrbanNavigationCache, dt: number, vehicles: RoadVehicleSim[]) => {
    const nextSignature = `${nav.builtVersion}:${assignment.district}:${assignment.foot}`;
    if (signature !== nextSignature) {
      signature = nextSignature;
      teams = [];
      const nodes = assignment.foot > 0 ? [...nav.pedestrianGraph.nodes.values()]
        .filter(n => n.kind === 'sidewalk' && districtAt(n.tileX) === assignment.district && n.edges.length > 0) : [];
      for (let i = 0; i < assignment.foot && nodes.length > 1; i++) {
        const startIndex = Math.floor(i * nodes.length / assignment.foot);
        const start = nodes[startIndex];
        for (const distance of [0.48, 0.3, 0.16, 0.07]) {
          const goal = nodes[(startIndex + Math.max(1, Math.floor(nodes.length * distance))) % nodes.length];
          const route = nav.getPedestrianPath(start.id, goal.id);
          if (!route.found || route.points.length < 2) continue;
          const actor: CitizenAgent = {
            id: `patrol_foot_${i}`, name: `Guarda municipal ${i + 1}`, age: 34, profession: 'Guarda municipal',
            education: 'Médio', income: 0, employedAtId: null, employedAtName: null, homeTileKey: null,
            health: 100, happiness: 70, needs: { housing: 100, job: 100, health: 100, education: 100, safety: 100 },
            state: 'commuting', opinion: 50, thought: 'Em patrulha a pé.',
            x: start.x, z: start.z, targetX: goal.x, targetZ: goal.z, speed: 0.12,
            currentSpeed: 0.12, shirtColor: 0x183248, movementState: 'walking', animState: 'Walk',
            appearance: {
              shirtColor: 0x183248, pantsColor: 0x121c27, skinColor: i % 2 ? 0x95633f : 0xb47d55,
              ageVariant: 'adult', skinTone: 'pardo', hairColor: 0x27201e, shoesColor: 0x121c27, hairStyle: 'curto', outfitStyle: 'uniforme', heightScale: 1,
            },
          };
          teams.push({ actor, route: route.points, next: 1, direction: 1 });
          break;
        }
      }
      actors = teams.map(team => team.actor);
    }
    if (dt <= 0) return actors;
    for (const team of teams) {
      const { actor } = team;
      const next = team.route[team.next];
      const dx = next.x - actor.x;
      const dz = next.z - actor.z;
      const distance = Math.hypot(dx, dz);
      const ratio = distance ? Math.min(1, dt * actor.speed / distance) : 1;
      const x = actor.x + dx * ratio;
      const z = actor.z + dz * ratio;
      const blocked = vehicles.some(vehicle => Math.hypot(vehicle.x - x, vehicle.z - z) < 1 &&
        testObbVsCircle(getVehicleObb(vehicle), x, z, 0.065).overlap);
      actor.currentSpeed = blocked ? 0 : actor.speed;
      actor.movementState = blocked ? 'waiting' : 'walking';
      actor.animState = blocked ? 'Wait' : 'Walk';
      if (blocked) continue;
      actor.x = x;
      actor.z = z;
      if (distance > 0.001) actor.yaw = Math.atan2(dx, dz);
      if (ratio === 1) {
        if (team.next === team.route.length - 1 || team.next === 0) team.direction *= -1;
        team.next += team.direction;
      }
    }
    return actors;
  };
}

export function createLivingCityVisuals(scene: THREE.Scene) {
  const shape = new THREE.Shape();
  for (let i = 0; i < 9; i++) {
    const angle = i / 9 * Math.PI * 2;
    const radius = [1, 0.75, 0.95][i % 3];
    const x = Math.cos(angle) * radius;
    const y = Math.sin(angle) * radius;
    if (i === 0) shape.moveTo(x, y);
    else shape.lineTo(x, y);
  }
  shape.closePath();
  const patchGeo = new THREE.ShapeGeometry(shape).rotateX(-Math.PI / 2);
  const potholeMat = new THREE.MeshStandardMaterial({ color: 0x22262a, roughness: 0.97 });
  const rimMat = new THREE.MeshStandardMaterial({ color: 0x5a554e, roughness: 0.94 });
  const litterMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.92 });
  const potholes = new THREE.InstancedMesh(patchGeo, potholeMat, GRID_SIZE * GRID_SIZE * 3);
  const rims = new THREE.InstancedMesh(patchGeo, rimMat, GRID_SIZE * GRID_SIZE * 3);
  const debris = new THREE.InstancedMesh(patchGeo, litterMat, GRID_SIZE * GRID_SIZE);
  const markerGeo = new THREE.OctahedronGeometry(0.12);
  const markerMat = new THREE.MeshBasicMaterial({ color: 0xffffff, toneMapped: false });
  const markers = new THREE.InstancedMesh(markerGeo, markerMat, 16);
  const propGeo = new THREE.BoxGeometry(1, 1, 1);
  const propMat = new THREE.MeshStandardMaterial({ color: 0x34333a, roughness: 0.8 });
  const props = new THREE.InstancedMesh(propGeo, propMat, 32);
  const instances = [potholes, rims, debris, markers, props];
  for (const mesh of instances) {
    mesh.count = 0;
    mesh.frustumCulled = false;
    scene.add(mesh);
  }

  const dummy = new THREE.Object3D();
  const tint = new THREE.Color();
  const place = (mesh: THREE.InstancedMesh, index: number, x: number, y: number, z: number,
    dx: number, dy: number, dz: number, angle = 0) => {
    dummy.position.set(x, y, z);
    dummy.rotation.set(0, angle, 0);
    dummy.scale.set(dx, dy, dz);
    dummy.updateMatrix();
    mesh.setMatrixAt(index, dummy.matrix);
  };

  return {
    syncStreets(tiles: TileData[]) {
      let holes = 0;
      let litter = 0;
      for (const tile of tiles) {
        if (tile.road === 'none') continue;
        const [x, z] = tileToWorld(tile.x, tile.z);
        const y = getTilePadElevation(tile);
        const count = potholeCount(tile);
        for (let i = 0; i < count; i++) {
          const px = x + [-0.19, 0.32, 0.04][i];
          const pz = z + [0.31, -0.24, 0.08][i];
          const angle = (tile.x * 0.31 + tile.z * 0.7 + i) % (Math.PI * 2);
          const radius = (0.075 + i * 0.021) * (tile.road === 'avenida' ? 1.1 : 1);
          place(rims, holes, px, y + 0.0605, pz, radius * 1.22, 1, radius, angle);
          place(potholes, holes++, px, y + 0.0615, pz, radius, 1, radius * 0.73, angle);
        }
        if ((tile.civic?.litter ?? 0) >= 42) {
          place(debris, litter, x - 0.84, y + 0.054, z + 0.85, 0.045, 1, 0.025, tile.x);
          debris.setColorAt(litter++, tint.setHex(tile.z % 2 === 0 ? 0xcbc3a3 : 0x867765));
        }
      }
      rims.count = potholes.count = holes;
      debris.count = litter;
      for (const mesh of [rims, potholes, debris]) mesh.instanceMatrix.needsUpdate = true;
      if (debris.instanceColor) debris.instanceColor.needsUpdate = true;
    },

    update(tiles: TileData[], citizens: CitizenAgent[], occurrences: SafetyOccurrence[]) {
      let markerCount = 0;
      let propCount = 0;
      for (const occurrence of occurrences) {
        if (occurrence.response === 'atendida') continue;
        const tile = tiles[occurrence.z * GRID_SIZE + occurrence.x];
        if (!tile) continue;
        const [x, z] = tileToWorld(tile.x, tile.z);
        place(markers, markerCount, x, getTilePadElevation(tile) + 0.7, z, 1, 1, 1);
        markers.setColorAt(markerCount++, tint.setHex(occurrence.armed ? 0xd74337 : 0xefb14c));
        const actor = occurrence.armed ? citizens.find(c => c.id === occurrence.citizenId && !c.insideBuildingId) : undefined;
        if (actor) {
          const [ax, az] = tileToWorld(actor.x, actor.z);
          const yaw = actor.yaw ?? 0;
          place(props, propCount++, ax + Math.cos(yaw) * 0.072, groundHeightAt(ax, az, tiles) + 0.13, az - Math.sin(yaw) * 0.072,
            0.026, 0.026, 0.071, yaw);
          place(props, propCount++, ax + Math.cos(yaw) * 0.072, groundHeightAt(ax, az, tiles) + 0.112, az - Math.sin(yaw) * 0.072,
            0.018, 0.032, 0.025, yaw);
        }
      }
      for (const citizen of citizens) {
        if (propCount >= 29 || citizen.homeTileKey || citizen.insideBuildingId || citizen.movementState !== 'stopped') continue;
        const [x, z] = tileToWorld(citizen.x, citizen.z);
        const y = groundHeightAt(x + 0.16, z + 0.12, tiles);
        place(props, propCount++, x + 0.16, y + 0.022, z + 0.12, 0.105, 0.025, 0.057, citizen.yaw);
      }
      markers.count = markerCount;
      props.count = propCount;
      markers.instanceMatrix.needsUpdate = props.instanceMatrix.needsUpdate = true;
      if (markers.instanceColor) markers.instanceColor.needsUpdate = true;
    },

    dispose() {
      for (const mesh of instances) {
        scene.remove(mesh);
        mesh.dispose();
      }
      for (const geometry of [patchGeo, markerGeo, propGeo]) geometry.dispose();
      for (const material of [potholeMat, rimMat, litterMat, markerMat, propMat]) material.dispose();
    },
  };
}
