import { HALL, hallOf, pillarsOf, pitEnd, pitStart } from "./shared/layout.js";
import type { Vec } from "./guard.js";

export const STEP = 0.08; // s between two points of a path

// Where a thrown thing flies: real gravity, bounces off walls, pillars and the metal floor.
// `hits` = indexes of the points where it struck the floor (the noises).
export function throwPath(area: number, from: Vec, yaw: number, pitch: number, speed: number, bounces: number) {
  const hall: any = hallOf(area);
  const pillars = pillarsOf(hall);
  const p = { ...from };
  const v = { x: -Math.sin(yaw) * Math.cos(pitch) * speed, y: Math.sin(pitch) * speed + 1.6, z: -Math.cos(yaw) * Math.cos(pitch) * speed };
  const path: number[][] = [[p.x, p.y, p.z]];
  const hits: number[] = [];
  const G = 16;
  for (let i = 0; i < 75 && hits.length < bounces; i++) {
    v.y -= G * STEP;
    p.x += v.x * STEP;
    p.y += v.y * STEP;
    p.z += v.z * STEP;
    if (Math.abs(p.x) > HALL.halfX - 0.2) (p.x = Math.sign(p.x) * (HALL.halfX - 0.2)), (v.x *= -0.35);
    const lo = pitEnd(hall) + 0.2;
    const hi = pitStart(hall) - 0.2;
    const inPit = p.z < hi && p.z > lo;
    if (p.y < -0.1 && !inPit && from.z < hi && from.z > lo) (p.z = p.z >= hi ? hi : lo), (v.z *= -0.35);
    for (const q of pillars) {
      const d = Math.hypot(p.x - q.x, p.z - q.z);
      if (d >= HALL.pillarRadius + 0.1 || d < 1e-3) continue;
      const nx = (p.x - q.x) / d;
      const nz = (p.z - q.z) / d;
      const into = v.x * nx + v.z * nz;
      if (into < 0) (v.x -= 1.4 * into * nx), (v.z -= 1.4 * into * nz);
      p.x = q.x + nx * (HALL.pillarRadius + 0.1);
      p.z = q.z + nz * (HALL.pillarRadius + 0.1);
    }
    const ground = p.z < pitStart(hall) && p.z > pitEnd(hall) ? HALL.floorY : 0;
    if (p.y <= ground + 0.08 && v.y < 0) {
      p.y = ground + 0.08;
      hits.push(path.length);
      v.y = Math.min(4.2, -v.y * 0.45);
      v.x *= 0.62;
      v.z *= 0.62;
    }
    path.push([p.x, p.y, p.z]);
  }
  if (!hits.length) hits.push(path.length - 1);
  return { path, hits };
}
