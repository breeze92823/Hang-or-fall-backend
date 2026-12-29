import { HALL, gridZ, pillarsOf, pitEnd, pitStart, laddersOf } from "./shared/layout.js";
import { pillarHit } from "./shared/pipes.js";
import { HANG, MONSTER as M, MS, ST } from "./shared/rules.js";
import { FLOOD } from "./shared/hazards.js";
import type { Place, Vec } from "./guard.js";

// What a monster needs to know about a player.
export interface Prey extends Vec {
  id: string;
  st: number;
  speed: number;
  quiet?: boolean; // silent boots: steps make no sound
  safe: boolean; // shielded, away, dead or already caught
}

const F = HALL.floorY;
const rand = (a: number, b: number) => a + Math.random() * (b - a);
const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));
const HANG_BODY = 1.25; // the body's middle hangs this far under the pipe

// One monster. All decisions are made here; clients only draw the result.
export class Monster {
  readonly area = 0; // one hall per room
  x = 0;
  y = F;
  z = 0;
  yaw = 0;
  speed = 0;
  state: number = MS.patrol;
  target = "";
  private hall: any;
  private pillars: { x: number; z: number }[];
  private goal: Vec = { x: 0, y: F, z: 0 };
  private timer = 0; // time in the state
  private seenAgo = 99;
  private wait = 0;
  private stuck = 0;
  private vx = 0;
  private vz = 0;
  tripIn = rand(M.climbEvery[0] * 0.6, M.climbEvery[1]);
  // Pipe trips.
  private pipe: any = null;
  private s = 0;
  private dir = 1;
  private from: Vec = { x: 0, y: 0, z: 0 };
  private swingFor = 0;
  private folk: Prey[] = []; // everyone in this hall, also on the platforms

  private climb = 1; // time between pipe trips, times this
  // Air horn.
  stunFor = 0;
  private immuneFor = 0;
  private linger = M.investigateTime; // how long it searches the place of a noise

  constructor(private place: Place, readonly index: number, private rule = { speed: 1, sight: 1, hear: 1 }) {
    this.hall = place.layout.hall;
    const maze: any = place.layout.maze;
    // Water carries every sound; deeper worlds have monsters that climb more often.
    if (maze?.flood) this.rule = { ...rule, hear: rule.hear * FLOOD.hear };
    this.climb = maze?.climb ?? 1;
    this.tripIn *= this.climb;
    this.pillars = pillarsOf(this.hall);
    const z = this.hall.z0 + (index % 2 ? gridZ(this.hall.rows - 4) : gridZ(1)) - 2.7;
    this.x = index % 2 ? 11 : index ? -16 : 3;
    this.z = index === 2 ? this.hall.z0 + gridZ(Math.floor(this.hall.rows / 2) - 1) - 2.7 : z;
    this.newPatrol();
  }

  get onPipe() {
    return this.state >= MS.warn && this.state <= MS.drop;
  }
  // What the others see: stunned, or what it is doing.
  get shown() {
    return this.stunFor > 0 ? MS.stun : this.state;
  }
  // Knocked out for a moment; false when it just was, or cannot be (climbing, falling).
  stun(seconds: number, immunity: number): boolean {
    if (this.stunFor > 0 || this.immuneFor > 0 || this.state === MS.climb || this.state === MS.drop || this.state === MS.catch) return false;
    this.stunFor = seconds;
    this.immuneFor = seconds + immunity;
    this.vx = this.vz = this.speed = 0;
    if (!this.onPipe) {
      this.target = "";
      this.set(MS.investigate);
      this.goal = { x: this.x, y: F, z: this.z };
      this.wait = 0;
    }
    return true;
  }
  private set(state: number) {
    this.state = state;
    this.timer = 0;
  }

  // --- Senses ------------------------------------------------------------------------------
  private clearTo(x: number, z: number) {
    return !pillarHit(this.pillars, this.x, this.z, x, z, HALL.pillarRadius);
  }

  private sees(p: Prey): boolean {
    if (p.safe || p.y > -3.2 || !this.place.layout.inPit(p.x, p.z)) return false;
    const dx = p.x - this.x;
    const dz = p.z - this.z;
    const d = Math.hypot(dx, dz);
    if (d < M.feelRange) return this.clearTo(p.x, p.z) || d < 3;
    if (d > M.sightRange * this.rule.sight) return false;
    const off = Math.abs(wrap(Math.atan2(dx, dz) - this.yaw));
    return off < M.sightAngle && this.clearTo(p.x, p.z);
  }

  // A noise at x, z that carries `range` metres.
  hear(x: number, z: number, range: number, lure = 1) {
    if (this.state !== MS.patrol && this.state !== MS.investigate) return;
    if (this.stunFor > 0 || Math.hypot(x - this.x, z - this.z) > range * this.rule.hear) return;
    this.linger = M.investigateTime * lure;
    this.goal = this.keepInside({ x: x + rand(-1.5, 1.5), y: F, z: z + rand(-1.5, 1.5) });
    this.set(MS.investigate);
    this.wait = 0;
  }

  // --- Main step -----------------------------------------------------------------------------
  // Returns the id of a player caught in this step, or "".
  step(dt: number, prey: Prey[], mayClimb: boolean): string {
    this.timer += dt;
    this.seenAgo += dt;
    this.folk = prey;
    this.immuneFor = Math.max(0, this.immuneFor - dt);
    if (this.stunFor > 0) {
      this.stunFor -= dt;
      this.timer -= dt;
      this.speed = 0;
      return "";
    }
    if (this.onPipe) return this.pipeStep(dt, prey);

    if (this.state === MS.catch) {
      this.slow(dt);
      if (this.timer > M.catchTime) {
        this.target = "";
        this.set(MS.rest);
      }
      return "";
    }
    if (this.state === MS.rest) {
      this.slow(dt);
      if (this.timer > M.restTime) this.newPatrol();
      return "";
    }

    // Look for the best prey: the one being chased, else the nearest in sight.
    let best: Prey | null = null;
    let bestD = Infinity;
    for (const p of prey) {
      if (!this.sees(p)) continue;
      const d = Math.hypot(p.x - this.x, p.z - this.z) - (p.id === this.target ? 5 : 0);
      if (d < bestD) (best = p), (bestD = d);
    }
    if (best) {
      this.seenAgo = 0;
      this.goal = { x: best.x, y: F, z: best.z };
      if (this.state !== MS.chase || this.target !== best.id) {
        if (this.state !== MS.chase) this.set(MS.chase);
        this.target = best.id;
      }
    } else if (this.state === MS.chase) {
      const t = prey.find((p) => p.id === this.target);
      // Out of reach (climbed out, rescued, safe): give up at once. Hidden: search a while.
      if (!t || t.safe || t.y > -3.2 || !this.place.layout.inPit(t.x, t.z)) {
        this.target = "";
        this.set(MS.investigate);
        this.wait = 0;
      } else if (this.seenAgo < M.loseTime) this.goal = { x: t.x, y: F, z: t.z }; // still hears the steps
      else {
        this.target = "";
        this.set(MS.investigate);
        this.wait = 0;
      }
    }
    // Running feet nearby.
    if (this.state === MS.patrol) {
      for (const p of prey) {
        if (p.safe || p.quiet || p.y > -3.2 || p.speed < 3.5) continue;
        if (Math.hypot(p.x - this.x, p.z - this.z) < M.hearRun) this.hear(p.x, p.z, M.hearRun);
      }
    }

    const speed = (this.state === MS.chase ? M.chaseSpeed : this.state === MS.investigate ? M.investigateSpeed : M.patrolSpeed) * this.rule.speed;
    const left = this.walk(dt, speed);
    if (this.state === MS.patrol) {
      this.tripIn -= dt;
      if (this.pipe) {
        // On the way to a pillar for a pipe trip.
        if (left < 0.7) return this.startTrip(), "";
        if (this.timer > 25) this.newPatrol();
      } else if (this.tripIn <= 0 && mayClimb && this.planTrip()) return "";
      else if (left < 1.2 || this.timer > 22) {
        this.wait -= dt;
        if (this.wait <= 0) this.newPatrol();
      }
    } else if (this.state === MS.investigate && (left < 1.3 || this.timer > 9)) {
      this.wait += dt;
      this.yaw = wrap(this.yaw + Math.sin(this.wait * 1.9) * dt * 1.7); // sniffing around
      if (this.wait > this.linger) this.newPatrol();
    }

    // Touching is catching.
    for (const p of prey) {
      if (p.safe || !this.place.layout.inPit(p.x, p.z)) continue;
      if (p.y - F > 1.9 || Math.hypot(p.x - this.x, p.z - this.z) > M.catchRange) continue;
      return this.catch(p);
    }
    return "";
  }

  private catch(p: Prey): string {
    this.target = p.id;
    this.yaw = Math.atan2(p.x - this.x, p.z - this.z);
    this.vx = this.vz = this.speed = 0;
    if (this.onPipe) return p.id; // a grab on the pipes: it swings on afterwards
    this.pipe = null;
    this.set(MS.catch);
    return p.id;
  }

  // --- Walking ---------------------------------------------------------------------------------
  private keepInside(p: Vec): Vec {
    const m = 1.6;
    const x = Math.max(-HALL.halfX + m, Math.min(HALL.halfX - m, p.x));
    const z = Math.min(pitStart(this.hall) - m, Math.max(pitEnd(this.hall) + m, p.z));
    let out = { x, y: F, z };
    for (const q of this.pillars) {
      const d = Math.hypot(out.x - q.x, out.z - q.z);
      const r = HALL.pillarRadius + 1.1;
      if (d < r) out = { x: q.x + ((out.x - q.x) / (d || 1)) * r, y: F, z: q.z + ((out.z - q.z) / (d || 1)) * r };
    }
    return out;
  }

  private newPatrol() {
    this.target = "";
    this.pipe = null;
    this.set(MS.patrol);
    this.wait = rand(0.4, 2.2);
    // The other one prowls below whoever is in the hall.
    if (!(this.index % 2) && this.folk.length && Math.random() < M.stalkShare) {
      const p = this.folk[Math.floor(Math.random() * this.folk.length)];
      const a = Math.random() * Math.PI * 2;
      const r = rand(M.stalkRange[0], M.stalkRange[1]);
      this.goal = this.keepInside({ x: p.x + Math.cos(a) * r, y: F, z: p.z + Math.sin(a) * r });
      return;
    }
    // One of the pair keeps to the open space by the far ladder, so the floor is no shortcut.
    const bias = this.index % 2 ? 1 : M.farLadderBias * 0.5;
    const end = pitEnd(this.hall);
    if (Math.random() < bias * M.farLadderBias + (this.index % 2 ? 0.25 : 0)) {
      const l = laddersOf(this.hall).find((q: any) => q.far)!;
      this.goal = this.keepInside({ x: l.x + rand(-13, 13), y: F, z: end + rand(3, 20) });
    } else this.goal = this.keepInside({ x: rand(-HALL.halfX, HALL.halfX), y: F, z: rand(end, pitStart(this.hall)) });
  }

  private slow(dt: number) {
    const k = Math.exp(-8 * dt);
    this.vx *= k;
    this.vz *= k;
    this.speed = Math.hypot(this.vx, this.vz);
  }

  // Steers round the pillars toward the goal; returns the distance left.
  private walk(dt: number, speed: number): number {
    let gx = this.goal.x;
    let gz = this.goal.z;
    const left = Math.hypot(gx - this.x, gz - this.z);
    const R = HALL.pillarRadius + M.radius + 0.25;
    let near: { x: number; z: number } | null = null;
    let nearD = Infinity;
    const dx = gx - this.x;
    const dz = gz - this.z;
    const L = left || 1;
    for (const p of this.pillars) {
      const along = ((p.x - this.x) * dx + (p.z - this.z) * dz) / L;
      if (along < 0 || along > L + R) continue;
      const side = Math.abs((p.x - this.x) * dz - (p.z - this.z) * dx) / L;
      if (side < R && along < nearD) (near = p), (nearD = along);
    }
    if (near) {
      // Pass on the side the straight line already leans to.
      const cross = (near.x - this.x) * dz - (near.z - this.z) * dx;
      const s = cross > 0 ? -1 : 1;
      const px = near.x - this.x;
      const pz = near.z - this.z;
      const d = Math.hypot(px, pz) || 1;
      gx = near.x + (pz / d) * s * (R + 0.7);
      gz = near.z - (px / d) * s * (R + 0.7);
    }
    let tx = gx - this.x;
    let tz = gz - this.z;
    const t = Math.hypot(tx, tz) || 1;
    // Turn first, then run: it cannot skid sideways.
    const want = Math.atan2(tx, tz);
    const turn = wrap(want - this.yaw);
    const rate = M.turnSpeed * (this.state === MS.chase ? 1.25 : 0.7) * dt;
    this.yaw = wrap(this.yaw + Math.max(-rate, Math.min(rate, turn)));
    const slowForTurn = Math.max(0.15, Math.cos(Math.min(Math.PI / 2, Math.abs(turn))));
    const v = left < 0.6 ? 0 : speed * slowForTurn;
    const a = M.accel * dt;
    const cur = Math.hypot(this.vx, this.vz);
    const next = cur + Math.max(-a * 1.6, Math.min(a, v - cur));
    this.vx = Math.sin(this.yaw) * next;
    this.vz = Math.cos(this.yaw) * next;
    tx /= t;
    tz /= t;
    const bx = this.x;
    const bz = this.z;
    const p = this.keepOut({ x: this.x + this.vx * dt, y: F, z: this.z + this.vz * dt });
    this.x = p.x;
    this.z = p.z;
    this.y = F;
    this.speed = Math.hypot(this.x - bx, this.z - bz) / dt;
    this.stuck = v > 1 && this.speed < 0.4 ? this.stuck + dt : 0;
    if (this.stuck > 1.2 && this.state !== MS.chase) {
      this.stuck = 0;
      this.newPatrol();
    }
    return left;
  }

  // Two of them never stand inside each other: the one further from its goal steps aside.
  static separate(list: Monster[], dt: number) {
    for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) {
      const a = list[i]!;
      const b = list[j]!;
      if (a.onPipe || b.onPipe) continue;
      const dx = b.x - a.x;
      const dz = b.z - a.z;
      const d = Math.hypot(dx, dz);
      if (d >= M.apart) continue;
      const step = Math.min(M.apartSpeed * dt, M.apart - d);
      const ux = d > 0.01 ? dx / d : 1;
      const uz = d > 0.01 ? dz / d : 0;
      const busy = (m: Monster) => m.stunFor > 0 || m.state === MS.catch || m.state === MS.rest;
      const far = (m: Monster) => (busy(m) ? -1 : Math.hypot(m.goal.x - m.x, m.goal.z - m.z));
      const [m, s] = far(a) > far(b) ? [a, -1] : [b, 1];
      if (busy(m)) continue;
      const p = m.keepOut({ x: m.x + ux * step * s, y: F, z: m.z + uz * step * s });
      m.x = p.x;
      m.z = p.z;
    }
  }

  private keepOut(p: Vec): Vec {
    const m = M.radius + 0.2;
    p.x = Math.max(-HALL.halfX + m, Math.min(HALL.halfX - m, p.x));
    p.z = Math.min(pitStart(this.hall) - m, Math.max(pitEnd(this.hall) + m, p.z));
    for (const q of this.pillars) {
      const dx = p.x - q.x;
      const dz = p.z - q.z;
      const d = Math.hypot(dx, dz);
      const r = HALL.pillarRadius + M.radius * 0.8;
      if (d < r && d > 1e-3) (p.x = q.x + (dx / d) * r), (p.z = q.z + (dz / d) * r);
    }
    return p;
  }

  // --- Pipe trips ----------------------------------------------------------------------------------
  // Picks a pipe that ends in a pillar nearby and walks to its foot.
  private planTrip(): boolean {
    const net = this.place.net;
    const list = net.nodes.filter((n: any) => n.type === "p" && Math.hypot(n.x - this.x, n.z - this.z) < 26);
    if (!list.length) {
      this.tripIn = 6;
      return false;
    }
    const n: any = list[Math.floor(Math.random() * list.length)];
    this.pipe = n.pipes[0];
    const inward = this.pipe.A === n ? 1 : -1;
    this.dir = inward;
    this.goal = { x: n.x + this.pipe.dx * inward * 0.95, y: F, z: n.z + this.pipe.dz * inward * 0.95 };
    this.timer = 0;
    return true;
  }

  private startTrip() {
    this.set(MS.warn);
    this.vx = this.vz = this.speed = 0;
    this.yaw = Math.atan2(-this.pipe.dx * this.dir, -this.pipe.dz * this.dir); // face the pillar
    this.from = { x: this.x, y: F, z: this.z };
  }

  private pipeStep(dt: number, prey: Prey[]): string {
    const net = this.place.net;
    this.speed = 0;
    if (this.state === MS.warn) {
      if (this.timer > M.warnTime) this.set(MS.climb);
      return "";
    }
    if (this.state === MS.climb) {
      // Up the pillar, then out onto the pipe.
      const k = Math.min(1, this.timer / M.climbTime);
      const start = this.dir > 0 ? this.pipe.minS : this.pipe.maxS;
      const top = net.pointAt(this.pipe, start) as Vec;
      const e = k * k * (3 - 2 * k);
      this.x = this.from.x + (top.x - this.from.x) * e;
      this.z = this.from.z + (top.z - this.from.z) * e;
      this.y = F + (top.y - F) * e;
      this.speed = (top.y - F) / M.climbTime;
      if (k >= 1) {
        this.s = start;
        this.swingFor = rand(M.swingTime[0], M.swingTime[1]);
        this.set(MS.swing);
      }
      return this.grabFromPipe(prey);
    }
    if (this.state === MS.swing) {
      this.s += this.dir * M.swingSpeed * dt;
      this.speed = M.swingSpeed;
      const p = this.pipe;
      const stop = (n: any) => (n.type === "p" ? M.pillarStop : 0);
      const atB = this.dir > 0 && this.s >= p.maxS - stop(p.B);
      if (atB || (this.dir < 0 && this.s <= p.minS + stop(p.A))) {
        const node = atB ? p.B : p.A;
        // Never onto the entry and exit pipes (they reach over the platforms), never across gaps.
        const ways = node.pipes.filter((q: any) => q !== p && net.other(q, node).type !== "e");
        const next: any = ways.length ? ways[Math.floor(Math.random() * ways.length)] : p;
        this.pipe = next;
        this.dir = next.A === node ? 1 : -1;
        if (next !== p) this.s = this.dir > 0 ? next.minS : next.maxS;
      }
      const at = net.pointAt(this.pipe, this.s) as Vec;
      this.x = at.x;
      this.y = at.y;
      this.z = at.z;
      const face = Math.atan2(this.pipe.dx * this.dir, this.pipe.dz * this.dir);
      this.yaw = wrap(this.yaw + Math.max(-6 * dt, Math.min(6 * dt, wrap(face - this.yaw))));
      const open = this.pillars.every((q) => Math.hypot(q.x - this.x, q.z - this.z) > HALL.pillarRadius + 1.2);
      if (this.timer > this.swingFor && open) this.set(MS.dropWarn);
      return this.grabFromPipe(prey);
    }
    if (this.state === MS.dropWarn) {
      if (this.timer > M.dropWarnTime) {
        this.from = { x: this.x, y: this.y, z: this.z };
        this.set(MS.drop);
      }
      return this.grabFromPipe(prey);
    }
    // MS.drop
    const k = Math.min(1, this.timer / M.dropTime);
    this.y = this.from.y + (F - this.from.y) * k * k;
    if (k >= 1) {
      this.y = F;
      this.tripIn = rand(M.climbEvery[0], M.climbEvery[1]) * this.climb;
      this.newPatrol();
    }
    return "";
  }

  // While hanging, y is the pipe: compare body middles.
  private grabFromPipe(prey: Prey[]): string {
    const body = this.y - HANG_BODY;
    for (const p of prey) {
      if (p.safe || !this.place.layout.inPit(p.x, p.z)) continue;
      const other = p.y + (p.st === ST.hang || p.st === ST.rescuer ? HANG.reach - 0.9 : 0.9);
      if (Math.abs(other - body) > 1.6 || Math.hypot(p.x - this.x, p.z - this.z) > M.pipeCatchRange) continue;
      return this.catch(p);
    }
    return "";
  }

  // Test hook: start a pipe trip from right here.
  __tripNow() {
    this.set(MS.patrol);
    if (this.planTrip()) {
      this.x = this.goal.x;
      this.z = this.goal.z;
      this.startTrip();
    }
  }
}
