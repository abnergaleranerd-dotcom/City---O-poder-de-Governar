import type { RoadVehicleSim } from '../../types/game';
import { WORLD_SCALE } from '../worldScale';

export function getVehicleKind(v: Pick<RoadVehicleSim, 'id' | 'role'>) {
  if (v.role === 'bus') return 'bus';
  if (v.role === 'cargo') return 'truck';
  if (v.role === 'ambulance') return 'ambulance';
  if (v.role === 'fire') return 'fire';
  if (v.role === 'police') return 'police';
  let seed = 2166136261;
  for (let i = 0; i < v.id.length; i++) seed = Math.imul(seed ^ v.id.charCodeAt(i), 16777619);
  const variant = (seed >>> 0) % 5;
  return variant === 0 ? 'suv' : variant === 1 ? 'hatch' : variant === 2 ? 'moto' : 'sedan';
}

// Same lane centers and dimensions as the renderer, expressed in tile coordinates.
export function getVehicleBody(v: Pick<RoadVehicleSim, 'id' | 'role' | 'x' | 'z' | 'yaw'>) {
  const kind = getVehicleKind(v);
  const spec = WORLD_SCALE.vehicleSpecs[kind];
  const lane = (kind === 'moto' ? 0.17 : ['bus', 'truck', 'fire'].includes(kind) ? 0.27 : 0.24)
    / WORLD_SCALE.tileWorldSize;
  return {
    x: v.x - Math.cos(v.yaw) * lane,
    z: v.z + Math.sin(v.yaw) * lane,
    yaw: v.yaw,
    halfWidth: spec.width / WORLD_SCALE.tileWorldSize / 2 + 0.015,
    halfLength: spec.length / WORLD_SCALE.tileWorldSize / 2 + 0.015,
  };
}

export function vehiclesOverlap(a: RoadVehicleSim, b: RoadVehicleSim): boolean {
  const aa = getVehicleBody(a);
  const bb = getVehicleBody(b);
  if (![aa.x, aa.z, aa.yaw, bb.x, bb.z, bb.yaw].every(Number.isFinite)) return true;
  const axes = (yaw: number) => [[Math.cos(yaw), -Math.sin(yaw)], [Math.sin(yaw), Math.cos(yaw)]];
  const aAxes = axes(aa.yaw);
  const bAxes = axes(bb.yaw);
  for (const axis of [...aAxes, ...bAxes]) {
    const project = (body: typeof aa, basis: number[][]) =>
      body.halfWidth * Math.abs(axis[0] * basis[0][0] + axis[1] * basis[0][1]) +
      body.halfLength * Math.abs(axis[0] * basis[1][0] + axis[1] * basis[1][1]);
    const distance = Math.abs((bb.x - aa.x) * axis[0] + (bb.z - aa.z) * axis[1]);
    if (distance >= project(aa, aAxes) + project(bb, bAxes)) return false;
  }
  return true;
}

export function canPlaceVehicle(v: RoadVehicleSim, others: RoadVehicleSim[]): boolean {
  return [v.x, v.z, v.yaw].every(Number.isFinite) &&
    !others.some(other => other.id !== v.id && vehiclesOverlap(v, other));
}

/** Check the entire translation and turn, including the lane offset's swept arc. */
export function sweepVehicle(v: RoadVehicleSim, x: number, z: number, yaw: number, others: RoadVehicleSim[]) {
  const start = { x: v.x, z: v.z, yaw: v.yaw };
  if (![x, z, yaw].every(Number.isFinite) || !canPlaceVehicle(v, others)) return { ...start, blocked: true };
  const body = getVehicleBody(v);
  const deltaYaw = Math.atan2(Math.sin(yaw - v.yaw), Math.cos(yaw - v.yaw));
  const distance = Math.hypot(x - v.x, z - v.z);
  const turnTravel = Math.abs(deltaYaw) * (Math.hypot(body.halfLength, body.halfWidth) + 0.14);
  const steps = Math.max(1, Math.ceil((distance + turnTravel) / 0.01));
  let safe = start;
  for (let i = 1; i <= steps; i++) {
    const t = i / steps;
    const candidate = { ...v, x: v.x + (x - v.x) * t, z: v.z + (z - v.z) * t, yaw: v.yaw + deltaYaw * t };
    if (!canPlaceVehicle(candidate, others)) return { ...safe, blocked: true };
    safe = { x: candidate.x, z: candidate.z, yaw: candidate.yaw };
  }
  return { ...safe, blocked: false };
}
