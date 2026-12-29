import { HALL, ROOM, halfWidthAt, hallOf, laddersOf, pillarsOf, pitEnd, pitStart, sectionAt, WORLD_END_Z } from "./shared/layout.js";
import { MAZES } from "./shared/mazes.js";
import { PipeNet } from "./shared/pipes.js";
import { GUARD, HANG, MOVE, ST } from "./shared/rules.js";

// One pipe graph per hall, shared by every room of the process.
// Harder runs have wider gaps, so there is one set per difficulty.
const sets = new Map<number, PipeNet[]>();
export function netsFor(rule: { gapExtra: number; gapMax: number } | null): PipeNet[] {
  const key = rule?.gapExtra ?? 0;
  let set = sets.get(key);
  if (!set) sets.set(key, (set = MAZES.map((maze: any, i: number) => new PipeNet(maze, hallOf(i).z0, rule as any))));
  return set;
}
export const nets = netsFor(null);

export interface Vec { x: number; y: number; z: number }

// Checks reported movement. The client moves itself (that keeps the controls instant), but it
// can only claim places a real player could have reached: speed, walls, floors and pipes.
export class Guard {
  pos: Vec;
  private budget = GUARD.slack; // metres the player may still move
  private rise = GUARD.slack;
  private last: number;
  private strikes = 0;
  private airTime = 0;
  speedFactor = 1;

  constructor(start: Vec, now: number, private map: PipeNet[] = nets, pace = 1) {
    this.speedFactor = pace;
    this.pos = { ...start };
    this.last = now;
  }

  // The server put the player somewhere: start counting from there.
  reset(p: Vec, now: number) {
    this.pos = { ...p };
    this.last = now;
    this.budget = this.rise = GUARD.slack;
    this.strikes = 0;
    this.airTime = 0;
  }

  // Returns "ok", "ignored" (not believed yet) or "correct" (send the player back to `pos`).
  check(p: Vec, st: number, now: number): "ok" | "ignored" | "correct" {
    const dt = Math.min(GUARD.window, Math.max(0, (now - this.last) / 1000));
    this.last = now;
    this.budget = Math.min(GUARD.maxSpeed * this.speedFactor * GUARD.window + GUARD.slack, this.budget + GUARD.maxSpeed * this.speedFactor * dt);
    this.rise = Math.min(GUARD.maxRise * this.speedFactor * GUARD.window + GUARD.slack, this.rise + GUARD.maxRise * this.speedFactor * dt);
    this.airTime = st === ST.air ? this.airTime + dt : 0;

    const flat = Math.hypot(p.x - this.pos.x, p.z - this.pos.z);
    const up = p.y - this.pos.y;
    if (flat <= this.budget && up <= this.rise && this.airTime < 4 && placeOk(p, st, this.map) && wayOk(this.pos, p)) {
      this.budget -= flat;
      if (up > 0) this.rise -= up;
      this.pos = { ...p };
      this.strikes = Math.max(0, this.strikes - 0.2);
      return "ok";
    }
    if (++this.strikes < GUARD.strikes) return "ignored";
    this.strikes = 0;
    this.budget = this.rise = GUARD.slack;
    this.airTime = 0;
    return "correct";
  }
}

// Could anyone be here, doing this?
export function placeOk(p: Vec, st: number, map: PipeNet[] = nets): boolean {
  if (!(p.z < ROOM.depth + 0.3 && p.z > WORLD_END_Z - 0.3)) return false;
  if (Math.abs(p.x) > halfWidthAt(p.z) + 0.3) return false;
  const s: any = sectionAt(p.z);
  const pit = s.kind === "hall" && p.z < pitStart(s) + 0.25 && p.z > pitEnd(s) - 0.25;
  if (p.y < (pit ? HALL.floorY : 0) - 0.6 || p.y > 4.2) return false;
  if (st === ST.ground) {
    // The only floors are the walking level and the bottom of the pit.
    const onTop = Math.abs(p.y) < 0.5;
    const onFloor = pit && Math.abs(p.y - HALL.floorY) < 0.5;
    const inside = pit && p.z < pitStart(s) - 0.6 && p.z > pitEnd(s) + 0.6;
    return onFloor || (onTop && !inside);
  }
  if (st === ST.hang) {
    if (s.kind !== "hall") return false;
    const t = GUARD.hangTolerance;
    return !!map[s.index].nearest(p.x, p.y + HANG.reach, p.z, t, t, t);
  }
  if (st === ST.ladder) return s.kind === "hall" && laddersOf(s).some((l: any) => Math.abs(l.x - p.x) < 1.3 && Math.abs(l.z - p.z) < 1.8);
  return st === ST.air;
}

// No walking through pillars, or through the wall between a tunnel and a hall.
function wayOk(a: Vec, b: Vec): boolean {
  const sa: any = sectionAt(a.z);
  const sb: any = sectionAt(b.z);
  if (sa !== sb) {
    const edge = sa.z0 < sb.z0 ? sa.z0 : sb.z0;
    const k = Math.abs(b.z - a.z) > 1e-3 ? (edge - a.z) / (b.z - a.z) : 0;
    if (Math.abs(a.x + (b.x - a.x) * k) > 4) return false;
  }
  if (sb.kind === "hall") for (const p of pillarsOf(sb)) if (Math.hypot(b.x - p.x, b.z - p.z) < HALL.pillarRadius - 0.35) return false;
  return true;
}

export const eyeHeight = MOVE.height * 0.9;
