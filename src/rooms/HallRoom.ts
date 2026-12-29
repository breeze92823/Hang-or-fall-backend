import { Room, ServerError, type Client, CloseCode } from "colyseus";

import { AVATAR_MAX_LEN, DRAIN_MS, EMOTE_ID, MAX_MESSAGES_PER_SECOND, NAME_MAX, ROOM_MAX_CLIENTS, SIM_HZ } from "../constants.js";
import { awardBadge, knob, knobValues, onKnobs, ownedBadges, reportScore, reportStats, reward, verifyReward, verifyToken, type Identity } from "../bloxity.js";
import { Guard, placeOf, type Place, type Vec } from "../guard.js";
import { closeRun, endRun, knownRun, type RunConfig, type RunPlayer } from "../hub/runs.js";
import { load as loadSave, towerFloor, towerOver, update as updateSave } from "../hub/store.js";
import { TOOLS, TOOL_VALUES, upgradeValue } from "../hub/shared/config.js";
import { ICE, RUST, STEAM, hazardTime, steamPhase } from "../shared/hazards.js";
import { TOWER, towerCoins, towerStage, weekOf } from "../shared/tower.js";
import { CHAIN, FX, LIGHT, STUD, TOOL, VOTE, VOTE_SECONDS, rulesOf } from "../shared/run.js";
import { STEP, throwPath } from "../tools.js";
import { Monster, type Prey } from "../monsters.js";
import { Profile } from "../profile.js";
import { HALL, ROOM } from "../shared/layout.js";
import { LAST_STAGE, highestCleared, stageOf, stageUnlocked, starsFor, starsNeeded, totalStars } from "../shared/stages.js";
import { C2S, S2C, dPos, dSpeed, dYaw, qPos, qSpeed, qYaw, stamp } from "../shared/protocol.js";
import { ABILITIES, AD_BREAK, COINS, HANG, MONSTER, MS, POSE_HZ, RECONNECT_SECONDS, RESCUE, REVIVE, ST } from "../shared/rules.js";
import { installTestHooks, testHooksOn } from "../testHooks.js";
import { HallState, MonsterState, PlayerState } from "./schema/HallState.js";

// What the server knows about a player beyond what everyone sees.
class Session {
  profile = new Profile();
  guard: Guard;
  // The current try at the stage, from the starting room until death.
  runStart: number;
  finished = false;
  nextOpen = false; // their save lets the team go on to the next stage
  missed = false; // the team moved on while they were disconnected
  paidRescues = 0;
  revives = 0;
  bankedRevive = false;
  touchedFloor = false;
  deadAt = 0;
  caughtBy = -1;
  shieldUntil = 0;
  // The server moved the player: ignore reports until one comes from there.
  expect: { at: Vec; until: number } | null = null;
  cooldown: Record<string, number> = {};
  immune: Record<string, number> = {};
  lastAd = 0;
  adBusy = false;
  badges: Set<string> | null = null;
  // An ad covers this player's game.
  breakAt: Vec | null = null;
  breakUntil = 0;
  nextBreak = 0;
  // From the hub: who sits here, what they brought, and the attempt that is being played.
  seat: RunPlayer | null = null;
  uses = new Map<string, number>();
  toolAt: Record<string, number> = {};
  ropeUsed = false;
  bootsUntil = 0;
  hookUntil = 0;
  attempt = { start: Date.now(), coins: 0, caught: false, done: false };
  // Red light: how far they moved on red, and until when they must let go.
  moved = 0;
  dropUntil = 0;
  still = 0; // s without moving on ice
  burnt = 0; // s in steam

  constructor(readonly client: Client, now: number, at: Vec, place: Place, pace: number) {
    this.guard = new Guard(at, now, place, pace);
    this.runStart = now;
  }
}

interface Rescue {
  h: string;
  t: string;
  time: number;
  gripped: boolean;
  hAt: Vec;
  tAt: Vec;
  end: Vec;
  range: number;
  total: number; // s
  rope: boolean; // with the bought rope
}

const FIRST_JOIN_SECONDS = 90; // a slow phone may need this long to load the game
const SEAT_KEEP_SECONDS = 45; // an empty run room waits this long: somebody may just be reloading the page
export const REFUSED = 4403; // not a member of this team (the client looks for this code)

const cleanName = (raw: unknown) => (typeof raw === "string" ? raw.replace(/[\u0000-\u001f<>]/g, "").trim().slice(0, NAME_MAX) : "");
const ease = (k: number) => k * k * (3 - 2 * k);

export class HallRoom extends Room<{ state: HallState }> {
  state = new HallState();
  maxClients = ROOM_MAX_CLIENTS;
  maxMessagesPerSecond = MAX_MESSAGES_PER_SECOND;
  patchRate = 1000 / POSE_HZ;

  sessions = new Map<string, Session>();
  monsters: Monster[] = [];
  rescues = new Map<string, Rescue>(); // by helper
  private pairs = new Map<string, number>(); // "helperId>targetId" -> last paid rescue
  private offKnobs: (() => void) | null = null;
  private draining = false;
  // What was chosen in the hub (shared/run.js); a room opened on its own is the plain game.
  run: RunConfig | null = null;
  rules = rulesOf(null);
  place!: Place; // the hall being played
  private week = weekOf(Date.now()); // a tower keeps its week, also past midnight
  private towerOver = false;
  private voteUntil = 0;
  private moving = false;
  private noises: { at: number; x: number; z: number; range: number; lure: number }[] = [];
  private lightUntil = 0;
  private lightSince = 0;
  // What a seat has left of its tools. Belongs to the seat, not the connection: a reload keeps it.
  private seatUses = new Map<string, Map<string, number>>();

  // --- Room life -----------------------------------------------------------------------------
  async onCreate(options: { run?: RunConfig } = {}) {
    this.run = knownRun(options?.run);
    this.rules = rulesOf(this.run);
    if (this.run?.tower) this.state.floor = 1;
    await this.setStage(this.run?.tower ? towerStage(this.week, 1) : this.run?.stage ?? 1);
    if (this.run) {
      // The seats are the limit (onAuth). A few more connections, so that a player whose old
      // connection has not been noticed as dead yet gets in again.
      this.autoDispose = false;
      for (const q of this.run.players) if (q.seat) this.seatUses.set(q.seat, new Map(q.loadout.map((id) => [id, q.uses[id] ?? 0])));
      this.waitForTeam(FIRST_JOIN_SECONDS);
    }
    if (testHooksOn) installTestHooks(this);
    this.setSimulationInterval((ms) => this.tick(Math.min(0.2, ms / 1000)), 1000 / SIM_HZ);
    this.offKnobs = onKnobs(() => this.broadcast(S2C.knobs, knobValues()));
    this.clock.setInterval(() => {
      for (const s of this.sessions.values()) this.report(s);
    }, 60_000);
  }

  onDispose() {
    this.offKnobs?.();
    if (this.emptyTimer) clearTimeout(this.emptyTimer);
    if (this.run) closeRun(this.run.runId);
  }

  // Puts another hall into the room. The players follow in moveOn().
  private async setStage(n: number) {
    const place = await placeOf(n, this.rules);
    this.place = place;
    this.state.stage = n;
    this.noises.length = 0;
    this.rust.clear();
    const maze: any = place.layout.maze;
    this.dangers = { rust: new Set(maze.rust ?? []), ice: new Set(maze.ice ?? []), steam: new Map((maze.steam ?? []).map((q: [number, number, number]) => [q[0], q])) };
    this.monsters = [];
    this.state.monsters.clear();
    for (let i = 0; i < Math.max(this.rules.monsters, stageOf(n)?.monsters ?? 1); i++) {
      const m = new Monster(place, i, this.rules.monster);
      this.monsters.push(m);
      const s = new MonsterState();
      this.state.monsters.push(s);
      this.writeMonster(m, s);
    }
  }

  // --- After a clear: the team decides together ------------------------------------------------
  private vote(client: Client, go: unknown) {
    const p = this.state.players.get(client.sessionId);
    if (this.state.floor) {
      // The tower is over: once more from the first floor.
      if (go === "again" && this.towerOver) void this.climb(1);
      return;
    }
    if (!p?.done || this.moving) return;
    if (go === "next" && !this.nextOpen()) return client.send(S2C.notice, { text: "The next stage is still locked." });
    p.vote = go === "next" ? VOTE.next : go === "again" ? VOTE.again : 0;
    this.countVotes(Date.now());
  }
  private nextOpen() {
    return !!this.run && this.place.n < LAST_STAGE && [...this.sessions.values()].some((s) => s.nextOpen);
  }
  // Everybody has chosen: go. Half have: the rest get a minute to finish.
  private countVotes(now: number) {
    const here = [...this.state.players.values()].filter((p) => !p.away);
    const votes = here.filter((p) => p.vote);
    if (this.moving || !votes.length || votes.length * 2 < here.length) {
      this.voteUntil = 0;
      if (this.state.go) this.state.go = 0;
      return;
    }
    this.voteUntil ||= now + VOTE_SECONDS * 1000;
    const left = Math.max(0, Math.ceil((this.voteUntil - now) / 1000));
    if (votes.length < here.length && left) {
      if (this.state.go !== left) this.state.go = left;
      return;
    }
    const next = votes.filter((p) => p.vote === VOTE.next).length;
    void this.moveOn(next * 2 >= votes.length && this.nextOpen() ? this.place.n + 1 : this.place.n);
  }
  // --- Endless Tower (shared/tower.js) ----------------------------------------------------------------------
  private stepTower(now: number) {
    if (this.moving || this.towerOver) return;
    const here = [...this.state.players.values()].filter((p) => !p.away);
    if (!here.length) return;
    const up = here.filter((p) => p.st !== ST.dead && p.st !== ST.caught);
    if (!up.length) {
      if (here.every((p) => p.st === ST.dead)) void this.endTower();
      return;
    }
    const done = up.filter((p) => p.done).length;
    if (!done) {
      this.voteUntil = 0;
      if (this.state.go) this.state.go = 0;
      return;
    }
    // The first one up starts the clock; when all are up it is only a short rest.
    this.voteUntil ||= now + TOWER.hurry * 1000;
    if (done === up.length) this.voteUntil = Math.min(this.voteUntil, now + TOWER.rest * 1000);
    const left = Math.max(0, Math.ceil((this.voteUntil - now) / 1000));
    if (left) {
      if (this.state.go !== left) this.state.go = left;
    } else void this.climb(this.state.floor + 1);
  }
  private async climb(floor: number) {
    if (this.moving) return;
    if (floor === 1) for (const s of this.sessions.values()) this.startAttempt(s);
    this.towerOver = false;
    this.state.floor = floor;
    await this.moveOn(towerStage(this.week, floor));
  }
  private async endTower() {
    this.towerOver = true;
    const floor = this.state.floor - 1; // floors cleared
    for (const s of this.sessions.values()) {
      const best = await this.closeTower(s);
      s.client.send(S2C.over, { floor, best, isBest: floor > 0 && floor >= best });
    }
  }
  // Books the tower run of one player, once. Returns their best floor of the week.
  private async closeTower(s: Session): Promise<number> {
    const a = s.attempt;
    const id = this.saveId(s);
    if (a.done || !id || !this.run) return 0;
    a.done = true;
    const earned = s.profile.coins - a.coins;
    a.coins = s.profile.coins;
    try {
      if (!s.profile.id && earned) await updateSave(id, (_save, doc) => ({ coins: Math.max(-(doc.coins ?? 0), earned) }));
      const out = await towerOver(id, this.state.floor - 1, Math.max(0, earned), (Date.now() - a.start) / 1000, this.run);
      return (out.doc.hub as any).tower.best;
    } catch (err) {
      console.warn("[room] tower result not saved", err);
      return 0;
    }
  }
  private clearFloor(client: Client, s: Session) {
    const floor = this.state.floor;
    this.pay(s, [{ text: `Floor ${floor}`, amount: reward(towerCoins(floor)) }]);
    client.send(S2C.clear, { stage: this.place.n, floor, ms: Date.now() - s.runStart, stars: 0, had: 0, gained: 0, best: false, next: null });
    reportScore(s.profile.id, "tower_floor", floor);
    if (floor >= 10) this.badge(s, "tower10");
    const id = this.saveId(s);
    if (id) void towerFloor(id, floor).catch((e) => console.warn("[room] floor not saved", e));
  }

  private async moveOn(n: number) {
    if (this.moving) return;
    this.moving = true;
    try {
      for (const r of [...this.rescues.values()]) this.endRescue(r, "left");
      if (!this.state.floor) await Promise.all([...this.sessions.values()].map((s) => this.endAttempt(s, s.attempt.caught ? "caught" : "left")));
      await this.setStage(n);
      this.broadcast(S2C.stage, { n, floor: this.state.floor, now: Date.now() });
      for (const [id, s] of this.sessions) {
        s.guard.at = this.place;
        s.nextOpen = false;
        s.missed = !!this.state.players.get(id)?.away;
        this.restart(id);
      }
    } catch (err) {
      console.warn("[room] could not change the stage", err);
      for (const p of this.state.players.values()) p.vote = 0;
      this.broadcast(S2C.notice, { text: "That did not work. Try again." });
    } finally {
      this.voteUntil = this.state.go = 0;
      this.moving = false;
    }
  }

  // A run room closes when its team has been gone for a while.
  private emptyTimer: ReturnType<typeof setTimeout> | null = null;
  private waitForTeam(seconds: number) {
    if (this.emptyTimer) clearTimeout(this.emptyTimer);
    this.emptyTimer = setTimeout(() => {
      if (!this.sessions.size && !this.clients.length) void this.disconnect();
    }, seconds * 1000);
    this.emptyTimer.unref();
  }

  // A deploy: no new players, running games may finish.
  onBeforeShutdown() {
    this.draining = true;
    void this.lock();
    this.broadcast(S2C.notice, { text: "The server restarts soon. Finish your run!" });
    const end = Date.now() + DRAIN_MS;
    this.clock.setInterval(() => {
      // Move on once nobody is in the middle of a hall.
      const busy = [...this.state.players.values()].some((p) => !p.away && this.place.layout.sectionAt(dPos(p.z)).kind === "hall");
      if (!busy || Date.now() > end) void this.disconnect(CloseCode.SERVER_SHUTDOWN);
    }, 2000);
  }

  // Identity comes from Bloxity's answer about the token, never from what the client says.
  // A team's hall is only for the players the hub sent there.
  async onAuth(_client: Client, options: { token?: unknown; seat?: unknown }): Promise<Identity> {
    if (this.run && !this.seatOf(options?.seat)) throw new ServerError(REFUSED, "This team is in a run.");
    return verifyToken(options?.token);
  }

  private seatOf(raw: unknown): RunPlayer | null {
    return (typeof raw === "string" && raw ? this.run?.players.find((q) => q.seat === raw) : null) ?? null;
  }

  onJoin(client: Client, options: { name?: unknown; avatar?: unknown; seat?: unknown } = {}, auth?: Identity) {
    const p = new PlayerState();
    p.name = auth?.name || cleanName(options.name) || `Guest ${client.sessionId.slice(0, 3)}`;
    this.setLook(p, options.avatar);
    const seat = this.seatOf(options.seat);
    // The same seat again (page reloaded, second tab): the newer one plays on.
    if (seat) for (const o of [...this.sessions.values()]) if (o.seat === seat) this.replace(o);
    const at = this.freeSpot();
    this.writePos(p, at);
    this.state.players.set(client.sessionId, p);
    const s = new Session(client, Date.now(), at, this.place, this.rules.pace);
    this.sessions.set(client.sessionId, s);
    s.expect = { at, until: Date.now() + 4000 };
    s.seat = seat;
    p.style = seat?.style ?? "";
    if (seat) s.uses = this.seatUses.get(seat.seat!) ?? s.uses;
    client.send(S2C.knobs, knobValues());
    client.send(S2C.run, { mode: this.rules.mode, difficulty: this.rules.difficulty, monsters: this.rules.monsters, stage: this.place.n, floor: this.state.floor, now: Date.now(), broken: this.brokenPipes(), hub: !!this.run, tools: this.toolList(s), at: [at.x, at.z] });
    void this.setIdentity(client, auth ?? { id: "", name: "", carriedFrom: [] });
  }

  // Connection lost without saying goodbye: keep the place for a while. Monsters leave the
  // player alone meanwhile, and a rescue with them is called off.
  onDrop(client: Client) {
    const p = this.state.players.get(client.sessionId);
    if (!p) return;
    p.away = true;
    this.cancelRescuesOf(client.sessionId, "left");
    void this.sessions.get(client.sessionId)?.profile.flush();
    this.allowReconnection(client, RECONNECT_SECONDS).catch(() => {});
  }

  onReconnect(client: Client) {
    const p = this.state.players.get(client.sessionId);
    const s = this.sessions.get(client.sessionId);
    if (!p || !s) return;
    p.away = false;
    (s as { client: Client }).client = client;
    s.guard.reset(this.posOf(p), Date.now());
    client.send(S2C.knobs, knobValues());
    client.send(S2C.profile, s.profile.view());
    if (s.missed) {
      s.missed = false;
      client.send(S2C.stage, { n: this.place.n, floor: this.state.floor, now: Date.now() });
      const at = this.posOf(p);
      return client.send(S2C.spawned, { x: at.x, y: 0, z: at.z, revived: false, shield: 0 });
    }
    if (p.st === ST.dead) client.send(S2C.dead, { revive: !this.state.floor && s.revives < REVIVE.perRun, tower: !!this.state.floor });
  }

  onLeave(client: Client) {
    this.cancelRescuesOf(client.sessionId, "left");
    const s = this.sessions.get(client.sessionId);
    this.sessions.delete(client.sessionId);
    this.state.players.delete(client.sessionId);
    if (this.run && !this.sessions.size) this.waitForTeam(SEAT_KEEP_SECONDS);
    if (s) {
      this.report(s);
      if (this.state.floor) return this.closeTower(s).then(() => s.profile.flush());
      return this.endAttempt(s, s.attempt.caught ? "caught" : "left").then(() => s.profile.flush());
    }
  }

  private replace(o: Session) {
    void this.onLeave(o.client);
    try {
      o.client.send(S2C.replaced, {});
      o.client.leave(CloseCode.CONSENTED);
    } catch {
      // Already gone.
    }
  }

  // Loads the save of a verified account (or starts a guest) and tells the client.
  private async setIdentity(client: Client, who: Identity) {
    const p = this.state.players.get(client.sessionId);
    const s = this.sessions.get(client.sessionId);
    if (!p || !s) return;
    if (who.id) {
      p.name = who.name || p.name;
      // One account, one live session: the older one goes.
      for (const [sid, other] of this.sessions) {
        if (sid === client.sessionId || other.profile.id !== who.id) continue;
        await other.profile.flush();
        this.replace(other);
      }
    }
    if (s.profile.loaded) await s.profile.flush();
    try {
      await s.profile.load(who.id, p.name, who.carriedFrom);
    } catch (err) {
      // The save could not be read. Play on without saving, so it is never overwritten.
      console.warn("[room] save could not be read", err);
      await s.profile.load("", p.name);
      client.send(S2C.notice, { text: "Your save could not be loaded. Progress is paused." });
    }
    if (this.sessions.get(client.sessionId) !== s) return;
    // Guests keep their coins between hub and run (in the server's memory).
    if (!s.profile.id && s.seat && !who.id) s.profile.doc.coins = (await loadSave(s.seat.id).catch((): null => null))?.coins ?? 0;
    s.attempt.coins = s.profile.coins;
    p.uid = s.profile.id;
    client.send(S2C.profile, s.profile.view());
    s.badges = null;
    const owned = await ownedBadges(s.profile.id);
    if (owned) {
      s.badges = new Set(owned);
      if ((s.profile.doc.rescues ?? 0) > 0) this.badge(s, "rescuer");
    }
  }

  // --- Runs from the hub ----------------------------------------------------------------------------
  // A place in the starting room nobody stands on.
  private freeSpot(): Vec {
    let best = { x: ROOM.spawn.x, y: 0, z: ROOM.spawn.z };
    let room = -1;
    for (let i = 0; i < 12; i++) {
      const at = { x: ROOM.spawn.x + ((i % 4) - 1.5) * 1.7, y: 0, z: ROOM.spawn.z + Math.floor(i / 4) * 1.7 - 1 };
      let d = 9;
      for (const p of this.state.players.values()) d = Math.min(d, Math.hypot(dPos(p.x) - at.x, dPos(p.z) - at.z));
      if (d > room + 0.01) (best = at), (room = d);
      if (d > 1.5) break;
    }
    return best;
  }
  private toolList(s: Session) {
    return (s.seat?.loadout ?? []).map((id) => ({ id, uses: s.uses.get(id) ?? 0 }));
  }
  private level(s: Session, id: string): number {
    return s.seat?.upgrades?.[id] ?? 0;
  }
  // The save this seat belongs to. An account's seat only counts for that verified account.
  private saveId(s: Session): string {
    if (!s.seat) return "";
    return /^(dev|guest):/.test(s.seat.id) || s.seat.id === s.profile.id ? s.seat.id : "";
  }
  // Reports one attempt (from the starting room until escape, or leaving) to the hub.
  private async endAttempt(s: Session, result: "escaped" | "caught" | "left", ms = 0, stars = 0): Promise<{ gained: number; best: boolean; had: number; trial: number; save: any } | null> {
    const a = s.attempt;
    const id = this.saveId(s);
    if (a.done || !this.run || !id) return null;
    a.done = true;
    const earned = s.profile.coins - a.coins;
    a.coins = s.profile.coins;
    try {
      // Accounts are paid through their own save (profile.ts); guests only exist in the hub's memory.
      if (!s.profile.id && earned) await updateSave(id, (_save, doc) => ({ coins: Math.max(-(doc.coins ?? 0), earned) }));
      const out: any = await endRun(this.run.runId, id, { result, ms, stage: this.place.n, stars, coins: Math.max(0, earned), seconds: (Date.now() - a.start) / 1000 });
      if (!out?.ok) return null;
      s.profile.doc.coins = s.profile.coins + out.gained; // already in the database
      a.coins = s.profile.coins;
      return { gained: out.gained, best: out.best, had: out.had, trial: out.trial ?? 0, save: out.doc.hub };
    } catch (err) {
      console.warn("[room] run result not saved", err);
      return null;
    }
  }
  private startAttempt(s: Session) {
    s.attempt = { start: Date.now(), coins: s.profile.coins, caught: false, done: false };
    s.ropeUsed = false;
  }

  // --- Tools --------------------------------------------------------------------------------------------
  private useTool(client: Client, m: any) {
    const id = String(m?.id ?? "");
    const p = this.state.players.get(client.sessionId);
    const s = this.sessions.get(client.sessionId);
    const spec: any = (TOOL as any)[id];
    const now = Date.now();
    if (!p || !s || !spec || !s.uses.has(id)) return;
    const no = (reason: string) => client.send(S2C.tool, { id, ok: false, reason, uses: s.uses.get(id) });
    const endless = TOOLS.find((t: any) => t.id === id)?.endless;
    if (!endless && s.uses.get(id)! < 1) return no("empty");
    if (now < (s.toolAt[id] ?? 0)) return no("wait");
    const at = this.posOf(p);
    if (p.st === ST.caught || p.st === ST.dead || p.st === ST.rescued || p.st === ST.rescuer) return no("busy");
    if (this.place.layout.sectionAt(at.z).kind !== "hall") return no("safe");
    let time = 0;
    if (id === "pebbles" || id === "bottles" || id === "toy") {
      const yaw = Number(m.yaw) || 0;
      const pitch = Math.max(-1.5, Math.min(1.5, Number(m.pitch) || 0));
      const from = { x: at.x - Math.sin(yaw) * 0.4, y: at.y + 1.45, z: at.z - Math.cos(yaw) * 0.4 };
      const far = id === "toy" ? 1 : 1 + upgradeValue("range", this.level(s, "range")) / 100;
      const { path, hits } = throwPath(this.place.layout.hall, from, yaw, pitch, spec.speed * Math.sqrt(far), id === "pebbles" ? upgradeValue("bounces", this.level(s, "bounces")) : 1);
      const noise = (i: number, extra = 0) => this.noises.push({ at: now + i * STEP * 1000 + extra, x: path[i][0], z: path[i][2], range: spec.range, lure: spec.lure ?? 1 });
      for (const i of hits) noise(i);
      let walk = 0;
      if (id === "toy") {
        // Waddles on from where it landed, rattling all the way.
        walk = upgradeValue("battery", this.level(s, "battery"));
        let a = Math.random() * Math.PI * 2;
        let [x, y, z] = path[hits[0]];
        path.length = hits[0] + 1;
        const steps = Math.round(walk / STEP);
        for (let i = 1; i <= steps; i++) {
          a += (Math.random() - 0.5) * 0.25;
          const nx = x + Math.sin(a) * spec.walk * STEP;
          const nz = z + Math.cos(a) * spec.walk * STEP;
          if (this.place.layout.inPit(nx, nz) && Math.abs(nx) < HALL.halfX - 1) (x = nx), (z = nz);
          else a += 1.2;
          path.push([x, y, z]);
          if (i % Math.round(spec.rattle / STEP) === 0) noise(path.length - 1);
        }
      }
      this.broadcast(S2C.thrown, { id, by: client.sessionId, step: STEP, hits, walk, path: path.map((q) => q.map(qPos)) });
    } else if (id === "horn") {
      const r = upgradeValue("radius", this.level(s, "radius")) * STUD;
      let hit = 0;
      for (const q of this.monsters) if (Math.hypot(q.x - at.x, q.z - at.z) <= r && q.stun(TOOL_VALUES.hornStun, TOOL_VALUES.hornImmunity)) hit++;
      if (!hit) return no("nobody");
      this.broadcast(S2C.horn, { x: at.x, y: at.y + 1.5, z: at.z, r, by: client.sessionId });
    } else if (id === "boots") {
      if (now < s.bootsUntil) return no("wait");
      time = upgradeValue("silent", this.level(s, "silent"));
      s.bootsUntil = now + time * 1000;
      p.fx |= FX.boots;
    } else if (id === "hook") {
      if (p.st !== ST.hang) return no("hang");
      if (now < s.hookUntil) return no("wait");
      time = upgradeValue("hold", this.level(s, "hold"));
      s.hookUntil = now + time * 1000;
      p.fx |= FX.hook;
    } else if (id === "rope") {
      if (s.ropeUsed) return no("once");
      if (p.st !== ST.hang) return no("hang");
      const reach = upgradeValue("reach", this.level(s, "reach")) * STUD;
      let best = "";
      let bestD = reach;
      for (const [sid, o] of this.state.players) {
        if (sid === client.sessionId || o.st !== ST.ground || o.away) continue;
        const b = this.posOf(o);
        const d = Math.hypot(b.x - at.x, b.z - at.z);
        if (b.y < -4 && d < bestD) (best = sid), (bestD = d);
      }
      const why = best ? this.startRescue(client.sessionId, best, reach, true) : "nobody";
      if (why) return no(why);
      s.ropeUsed = true;
    }
    s.toolAt[id] = now + spec.quiet * 1000;
    if (!endless) {
      s.uses.set(id, s.uses.get(id)! - 1);
      const save = this.saveId(s);
      if (save) void updateSave(save, (q) => { q.tools[id] = Math.max(0, (q.tools[id] ?? 0) - 1); return {}; }).catch((e) => console.warn("[room] tool use not saved", e));
    }
    client.send(S2C.tool, { id, ok: true, uses: s.uses.get(id), time });
  }

  // --- Dangers of the later worlds (shared/hazards.js) ---------------------------------------------------
  private dangers = { rust: new Set<number>(), ice: new Set<number>(), steam: new Map<number, [number, number, number]>() };
  private rust = new Map<number, { held: number; seen: number; until: number }>(); // red pipes somebody touched
  // Every browser lets go by itself; this makes sure of it, a little later.
  private stepHazards(dt: number, now: number) {
    const { net } = this.place;
    const t = hazardTime(now, this.rules.pace);
    net.move(t);
    const { rust, ice, steam } = this.dangers;
    if (!rust.size && !ice.size && !steam.size) return;
    for (const [id, r] of this.rust) {
      if (r.until ? now > r.until : now - r.seen > RUST.forget * 1000) this.rust.delete(id);
    }
    for (const [sid, p] of this.state.players) {
      const s = this.sessions.get(sid);
      if (!s || p.away || (p.st !== ST.hang && p.st !== ST.rescuer)) continue;
      const at = this.posOf(p);
      const hit: any = net.nearest(at.x, at.y + HANG.reach, at.z, 0.6, 0.6, 0.6);
      if (!hit) continue;
      const id = hit.pipe.id;
      // At a joint nobody can tell which pipe they hold: in doubt it is the harmless one.
      if (net.nearest(at.x, at.y + HANG.reach, at.z, 0.35, 0.35, 0.35, id)) {
        s.burnt = s.still = 0;
        continue;
      }
      const safe = p.shield || now < s.hookUntil;
      if (rust.has(id)) {
        const r = this.rust.get(id) ?? this.rust.set(id, { held: 0, seen: now, until: 0 }).get(id)!;
        r.seen = now;
        if (r.until) {
          // Broken under them, and they still claim to hang there.
          if (r.until - now < (RUST.back - 0.8) * 1000 && !safe) this.letGo(s, p, "rust");
        } else if ((r.held += dt * this.rules.pace) > RUST.hold) {
          r.until = now + RUST.back * 1000;
          this.broadcast(S2C.pipe, { id, back: RUST.back });
        }
      }
      const jet = steam.get(id);
      s.burnt = jet && !safe && Math.abs(hit.s - jet[1]) < STEAM.reach * 0.7 && steamPhase(jet, t) === 2 ? s.burnt + dt : 0;
      s.still = ice.has(id) && !safe && p.st === ST.hang && dSpeed(p.sp) < ICE.slow ? s.still + dt * this.rules.pace : 0;
      if (s.burnt > 0.5) this.letGo(s, p, "steam");
      else if (s.still > ICE.hold + 1) this.letGo(s, p, "ice");
    }
  }
  private brokenPipes() {
    const now = Date.now();
    return [...this.rust].filter(([, r]) => r.until > now).map(([id, r]) => [id, (r.until - now) / 1000]);
  }
  private letGo(s: Session, p: PlayerState, why: string) {
    s.burnt = s.still = 0;
    s.client.send(S2C.slip, { why });
    s.dropUntil ||= Date.now() + LIGHT.dropTime * 1000;
    this.cancelRescuesOf(s.client.sessionId, "moved");
    void p;
  }

  // --- Red Light Green Light, chain, noises: once per tick ------------------------------------------------
  private stepModes(now: number) {
    for (let i = this.noises.length - 1; i >= 0; i--) {
      const n = this.noises[i];
      if (n.at > now) continue;
      this.noises.splice(i, 1);
      for (const m of this.monsters) m.hear(n.x, n.z, n.range, n.lure);
    }
    for (const [sid, s] of this.sessions) {
      const p = this.state.players.get(sid);
      if (!p) continue;
      const fx = (now < s.bootsUntil ? FX.boots : 0) | (now < s.hookUntil ? FX.hook : 0);
      if (p.fx !== fx) p.fx = fx;
      // Spotted on red and still up there: down they go.
      if (s.dropUntil && now > s.dropUntil) {
        s.dropUntil = 0;
        if (p.st === ST.hang) this.throwDown(s, p);
      }
    }
    if (this.rules.light) this.stepLight(now);
    if (this.rules.chain) this.stepChain();
  }
  private stepLight(now: number) {
    const st = this.state;
    if (now < this.lightUntil) return;
    const rand = ([a, b]: number[]) => (a + Math.random() * (b - a)) * 1000;
    if (st.light === LIGHT.green) (st.light = LIGHT.yellow), (this.lightUntil = now + LIGHT.yellowTime * 1000);
    else if (st.light === LIGHT.yellow) (st.light = LIGHT.red), (this.lightUntil = now + rand(LIGHT.redTime));
    else (st.light = LIGHT.green), (this.lightUntil = now + rand(LIGHT.greenTime));
    this.lightSince = now;
    for (const s of this.sessions.values()) s.moved = 0;
  }
  // Counts what a player moves on red. Too much, and the monster has seen it.
  private movedOnRed(client: Client, s: Session, p: PlayerState, from: Vec, to: Vec, st: number) {
    const now = Date.now();
    if (this.state.light !== LIGHT.red || now - this.lightSince < LIGHT.grace * 1000 || !this.place.layout.inPit(to.x, to.z) || s.dropUntil) return;
    if (p.shield || p.st === ST.dangle || now < s.hookUntil) return;
    // Someone already in the air when it turned red cannot help it; letting go now counts.
    if (st === ST.air && p.st === ST.air) return;
    s.moved += Math.hypot(to.x - from.x, to.y - from.y, to.z - from.z);
    if (s.moved < LIGHT.allowed) return;
    s.moved = 0;
    for (const m of this.monsters) m.hear(to.x, to.z, 999);
    if (to.y > -4) s.dropUntil = now + LIGHT.dropTime * 1000;
    client.send(S2C.spotted, {});
  }
  private throwDown(s: Session, p: PlayerState) {
    const at = this.posOf(p);
    at.y = HALL.floorY;
    p.st = ST.ground;
    this.writePos(p, at);
    this.movedByServer(s, at);
    s.client.send(S2C.correct, [qPos(at.x), qPos(at.y), qPos(at.z)]);
  }
  // Neighbours in the team hang on one chain. It opens when somebody is caught or gone, and
  // closes again when they stand together.
  private stepChain() {
    const up = [...this.state.players].filter(([, p]) => !p.away && p.st !== ST.caught && p.st !== ST.dead);
    up.forEach(([, p], i) => {
      const next = up[i + 1];
      let link = "";
      if (next) {
        const d = Math.hypot(dPos(p.x) - dPos(next[1].x), dPos(p.z) - dPos(next[1].z));
        if (d < (p.link === next[0] ? CHAIN.breakAt : CHAIN.joinAt)) link = next[0];
      }
      if (p.link !== link) p.link = link;
    });
    for (const p of this.state.players.values()) if (p.link && !up.some(([, q]) => q === p)) p.link = "";
  }
  // Dangling is only possible below a chained teammate who holds on to a pipe.
  private mayDangle(sid: string, at: Vec): boolean {
    for (const [id, o] of this.state.players) {
      if (o.link !== sid && this.state.players.get(sid)?.link !== id) continue;
      if (o.st !== ST.hang && o.st !== ST.rescuer) continue;
      if (Math.hypot(dPos(o.x) - at.x, dPos(o.z) - at.z) < 3.5 && at.y < dPos(o.y) + 1 && at.y > dPos(o.y) - CHAIN.length - 1) return true;
    }
    return false;
  }

  // --- Helpers -----------------------------------------------------------------------------------
  private posOf(p: PlayerState): Vec {
    return { x: dPos(p.x), y: dPos(p.y), z: dPos(p.z) };
  }
  // `t` = the owner's clock; positions the server decides carry its own.
  private writePos(p: PlayerState, v: Vec, t = stamp(performance.now())) {
    p.t = ((t % 65536) + 65536) % 65536;
    p.x = qPos(v.x);
    p.y = qPos(v.y);
    p.z = qPos(v.z);
  }
  private writeMonster(m: Monster, s: MonsterState) {
    s.x = qPos(m.x);
    s.y = qPos(m.y);
    s.z = qPos(m.z);
    s.yaw = qYaw(m.yaw);
    s.st = m.shown;
    s.sp = qSpeed(m.speed);
    s.target = m.target;
  }
  private setLook(p: PlayerState, avatar: unknown) {
    if (typeof avatar === "string" && avatar.length <= AVATAR_MAX_LEN) p.avatar = avatar;
  }
  private movedByServer(s: Session, at: Vec) {
    s.guard.reset(at, Date.now());
    s.expect = { at: { ...at }, until: Date.now() + 2500 };
  }
  private endBreak(p: PlayerState, s: Session) {
    if (!s.breakAt) return;
    s.breakAt = null;
    p.away = false;
  }
  private busy(id: string) {
    for (const r of this.rescues.values()) if (r.h === id || r.t === id) return true;
    return false;
  }
  private badge(s: Session, key: string) {
    if (!s.badges || s.badges.has(key)) return;
    s.badges.add(key);
    void awardBadge(s.profile.id, key).then((ok) => { if (!ok) s.badges?.delete(key); });
  }
  private report(s: Session) {
    const d = s.profile.doc;
    if (!s.profile.id) return;
    reportStats(s.profile.id, { areas_cleared: d.areas ?? 0, rescues: d.rescues ?? 0, coins: d.coins ?? 0, ...(d.bestArea1 && { best_area1: Math.round(d.bestArea1 / 1000) }) });
  }
  private pay(s: Session, lines: { text: string; amount?: number }[]) {
    let sum = 0;
    for (const l of lines) sum += l.amount ?? 0;
    if (sum) s.profile.add("coins", sum);
    s.client.send(S2C.coins, { total: s.profile.coins, lines });
  }

  // --- Messages ------------------------------------------------------------------------------------
  messages = {
    [C2S.pose]: (client: Client, m: unknown) => this.onPose(client, m),

    [C2S.look]: (client: Client, m: { avatar?: unknown }) => {
      const p = this.state.players.get(client.sessionId);
      if (p) this.setLook(p, m?.avatar);
    },

    [C2S.emote]: (client: Client, m: { id?: unknown }) => {
      const p = this.state.players.get(client.sessionId);
      const id = m?.id;
      if (!p || typeof id !== "string" || (id && !EMOTE_ID.test(id))) return;
      p.emote = id;
      p.emoteN = (p.emoteN + 1) % 256;
    },

    // An ad covers the game. Out of reach only while standing still, and not again right after.
    [C2S.break]: (client: Client, m: { on?: unknown }) => {
      const p = this.state.players.get(client.sessionId);
      const s = this.sessions.get(client.sessionId);
      const now = Date.now();
      if (!p || !s) return;
      if (m?.on !== true) return this.endBreak(p, s);
      if (now < s.nextBreak || p.st === ST.caught || p.st === ST.dead) return;
      s.breakAt = this.posOf(p);
      s.breakUntil = now + AD_BREAK.max * 1000;
      s.nextBreak = now + AD_BREAK.cooldown * 1000;
      p.away = true;
    },

    // Signed in or out after joining (common on CrazyGames).
    [C2S.identify]: async (client: Client, m: { token?: unknown }) => {
      const s = this.sessions.get(client.sessionId);
      if (!s || s.adBusy) return;
      const who = await verifyToken(m?.token);
      if (who.id !== s.profile.id || !s.profile.loaded) await this.setIdentity(client, who);
    },

    [C2S.help]: (client: Client, m: { target?: unknown }) => {
      const h = client.sessionId;
      if (m?.target === "") return this.cancelRescuesOf(h, "stopped");
      const reason = this.startRescue(h, String(m?.target ?? ""));
      if (reason) client.send(S2C.used, { ability: "help", ok: false, reason });
    },

    [C2S.tool]: (client: Client, m: any) => this.useTool(client, m),
    [C2S.vote]: (client: Client, m: any) => this.vote(client, m?.go),
    [C2S.push]: (client: Client, m: { target?: unknown }) => this.useAbility(client, "push", String(m?.target ?? "")),
    [C2S.scare]: (client: Client, m: { target?: unknown }) => this.useAbility(client, "scare", String(m?.target ?? "")),

    // Dead: back to the start. Alive (portal menu "Reset character"): the same, whenever they like.
    [C2S.respawn]: (client: Client) => {
      const p = this.state.players.get(client.sessionId);
      if (this.state.floor) return; // nobody starts over in the tower
      if (p && p.st !== ST.caught) this.restart(client.sessionId);
    },

    [C2S.revive]: async (client: Client, m: { token?: unknown }) => {
      const p = this.state.players.get(client.sessionId);
      const s = this.sessions.get(client.sessionId);
      if (!p || !s || s.adBusy) return;
      s.adBusy = true;
      const r = await verifyReward(m?.token);
      s.adBusy = false;
      const good = r.valid && r.placement === "revive" && (!s.profile.id || !r.userId || r.userId === s.profile.id);
      if (!good) return client.send(S2C.revive, { ok: false, reason: "video" });
      // Watched, but the death is already over: keep it for the next one.
      if (p.st !== ST.dead) {
        s.bankedRevive = true;
        return client.send(S2C.revive, { ok: false, reason: "banked" });
      }
      if (this.state.floor || s.revives >= REVIVE.perRun) return client.send(S2C.revive, { ok: false, reason: "limit" });
      this.revive(client.sessionId);
    },

    [C2S.adReward]: async (client: Client, m: { token?: unknown }) => {
      const s = this.sessions.get(client.sessionId);
      if (!s || s.adBusy || Date.now() - s.lastAd < 30_000) return;
      s.adBusy = true;
      const r = await verifyReward(m?.token);
      s.adBusy = false;
      if (!r.valid || r.placement !== "coins") return client.send(S2C.notice, { text: "No video reward this time." });
      s.lastAd = Date.now();
      this.pay(s, [{ text: "Video reward", amount: reward(COINS.rewardedAd) }]);
    },
  };

  private onPose(client: Client, m: unknown) {
    const p = this.state.players.get(client.sessionId);
    const s = this.sessions.get(client.sessionId);
    if (!p || !s || !Array.isArray(m) || m.length < 6 || !m.every((v) => Number.isFinite(v))) return;
    const [x, y, z, yaw, st, sp, t = 0] = m as number[];
    if (p.st === ST.caught || p.st === ST.dead || p.st === ST.rescued) return;
    const at = { x: dPos(x), y: dPos(y), z: dPos(z) };
    const now = Date.now();
    if (s.expect) {
      const e = s.expect.at;
      if (Math.hypot(at.x - e.x, at.y - e.y, at.z - e.z) > 1.2 && now < s.expect.until) return;
      s.expect = null;
    }
    if (p.st === ST.rescuer) {
      // Letting go or moving off ends the rescue; otherwise the helper stays put.
      const r = this.rescues.get(client.sessionId);
      if (r && (st === ST.rescuer || (st === ST.hang && Math.hypot(at.x - r.hAt.x, at.z - r.hAt.z) < RESCUE.helperMove))) return;
      this.cancelRescuesOf(client.sessionId, "moved");
    }
    if (st === ST.dangle) {
      if (!this.mayDangle(client.sessionId, at)) return;
      const was = this.posOf(p);
      if (Math.hypot(at.x - was.x, at.y - was.y, at.z - was.z) > 4) return;
      s.guard.reset(at, now);
      this.writePos(p, at, t);
      p.yaw = ((yaw % 256) + 256) % 256;
      p.st = st;
      p.sp = 0;
      return;
    }
    if (st !== ST.ground && st !== ST.air && st !== ST.hang && st !== ST.ladder) return;
    if (st === ST.hang && s.dropUntil) return; // spotted: that grip is gone
    const from = this.posOf(p);
    if (s.breakAt && Math.hypot(at.x - s.breakAt.x, at.z - s.breakAt.z) > 1) this.endBreak(p, s);
    const verdict = s.guard.check(at, st, now);
    if (verdict !== "ok") {
      if (verdict === "correct") {
        const g = s.guard.pos;
        this.movedByServer(s, g);
        client.send(S2C.correct, [qPos(g.x), qPos(g.y), qPos(g.z)]);
      }
      return;
    }
    if (this.rules.light) this.movedOnRed(client, s, p, from, at, st);
    const wasAir = p.st === ST.air;
    this.writePos(p, at, t);
    p.yaw = ((yaw % 256) + 256) % 256;
    p.st = st;
    p.sp = Math.max(0, Math.min(255, sp));
    if (p.emote && dSpeed(p.sp) > 0.6) p.emote = "";

    if (at.y < -4 && st === ST.ground) {
      s.touchedFloor = true;
      s.dropUntil = 0;
      if (wasAir && this.place.layout.inPit(at.x, at.z) && now > s.bootsUntil) {
        // A landing: everyone hears it, the monsters come and look.
        for (const q of this.monsters) q.hear(at.x, at.z, MONSTER.hearLanding);
        this.broadcast(S2C.noise, [x, z]);
      }
    }
    if (st === ST.hang) this.badge(s, "welcome");
    this.checkClear(client, s, at);
  }

  // Crossing the line in the tunnel behind the hall clears the stage.
  private checkClear(client: Client, s: Session, at: Vec) {
    if (s.finished || this.moving || at.z > this.place.layout.finish.line) return;
    const now = Date.now();
    const n = this.place.n;
    const ms = now - s.runStart;
    const stars = starsFor(n, ms, s.touchedFloor);
    const p = this.state.players.get(client.sessionId)!;
    s.finished = p.done = true;
    if (this.state.floor) return this.clearFloor(client, s);
    const d = s.profile;
    d.add("areas", 1);
    d.add("runs", 1);
    reportScore(d.id, "areas_cleared", 1);
    const lines: { text: string; amount?: number }[] = [];
    if (!this.run) lines.push({ text: stageOf(n)!.title, amount: reward(COINS.stranger) });
    const daily = d.daily(now);
    if (daily) lines.push({ text: "Daily Reward", amount: reward(daily.amount) }, { text: `Tomorrow: ${daily.next} coins` });
    if (lines.length) this.pay(s, lines);
    if (n === 1) {
      d.record("bestArea1", ms);
      reportScore(d.id, "fastest_area1", ms);
      if (ms < 240_000) this.badge(s, "swift");
    }
    this.badge(s, "area1");
    if (n === 2) this.badge(s, "area2");
    if (!s.touchedFloor && n > 1) this.badge(s, "untouched");
    if (stageOf(n)!.finale) this.badge(s, `world${stageOf(n)!.world + 1}`);
    if (!this.run) client.send(S2C.clear, { stage: n, ms, stars, had: 0, gained: COINS.stranger, best: false, next: null });
    else void this.endAttempt(s, "escaped", ms, stars).then((out) => {
      if (this.place.n !== n) return;
      const next = n < LAST_STAGE ? n + 1 : 0;
      if (out && totalStars(out.save) >= LAST_STAGE * 3) this.badge(s, "allstars");
      if (out) reportScore(d.id, "hub_stage", highestCleared(out.save));
      s.nextOpen = !!next && !!out && stageUnlocked(out.save, next);
      client.send(S2C.clear, { stage: n, ms, stars, had: out?.had ?? 0, gained: out?.gained ?? 0, best: !!out?.best, next: next ? { n: next, ok: s.nextOpen, need: out ? Math.max(0, starsNeeded(next) - totalStars(out.save)) : 0 } : null });
      if (out?.gained) client.send(S2C.coins, { total: s.profile.coins, lines: [{ text: `Stage ${stageOf(n)!.code}`, amount: out.gained - out.trial }, ...(out.trial ? [{ text: "World challenge!", amount: out.trial }] : [])] });
    });
    this.report(s);
  }

  // --- Push and Scare ------------------------------------------------------------------------------
  private useAbility(client: Client, ability: "push" | "scare", target: string) {
    const spec: any = ABILITIES[ability];
    const me = this.state.players.get(client.sessionId);
    const s = this.sessions.get(client.sessionId);
    const you = this.state.players.get(target);
    const o = this.sessions.get(target);
    const now = Date.now();
    const no = (reason: string, wait = 0) => client.send(S2C.used, { ability, ok: false, reason, wait });
    if (!me || !s) return;
    if (this.run) return no("team"); // teams help each other
    const wait = (s.cooldown[ability] ?? 0) - now;
    if (wait > 0) return no("cooldown", wait);
    const a = this.posOf(me);
    if (me.st === ST.dead || me.st === ST.caught || this.busy(client.sessionId)) return no("busy");
    if (!this.place.layout.inPit(a.x, a.z)) return no("safe");
    if (!you || !o || target === client.sessionId || you.away) return no("nobody");
    const b = this.posOf(you);
    if (!this.place.layout.inPit(b.x, b.z) || you.shield) return no("safe");
    if (ability === "push" && you.fx & FX.hook) return no("hooked");
    if (ability === "push" ? you.st !== ST.hang : you.st === ST.dead || you.st === ST.caught) return no("nobody");
    if (this.busy(target)) return no("busy");
    if (Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z) > spec.range + 1.2) return no("far");
    if ((o.immune[ability] ?? 0) > now) return no("immune", o.immune[ability] - now);
    if (!s.profile.loaded || !s.profile.spend(spec.price)) return no("coins");
    s.cooldown[ability] = now + spec.cooldown * 1000;
    o.immune[ability] = now + spec.victimImmunity * 1000;
    client.send(S2C.used, { ability, ok: true, wait: spec.cooldown * 1000, name: you.name });
    client.send(S2C.coins, { total: s.profile.coins, lines: [] });
    o.client.send(ability === "push" ? S2C.pushed : S2C.scared, { by: me.name, t: ability === "push" ? HANG.slipTime : spec.time, from: [me.x, me.y, me.z] });
  }

  // --- Rescue ----------------------------------------------------------------------------------------
  // Returns why not, or "" when it started.
  startRescue(h: string, t: string, range = RESCUE.range, rope = false): string {
    const H = this.state.players.get(h);
    const T = this.state.players.get(t);
    if (!H || !T || h === t || T.away) return "nobody";
    if (this.busy(h) || this.busy(t)) return "busy";
    if (H.st !== ST.hang || T.st !== ST.ground) return "nobody";
    const a = this.posOf(H);
    const b = this.posOf(T);
    if (b.y > -4 || !this.place.layout.inPit(a.x, a.z) || !this.place.layout.inPit(b.x, b.z)) return "nobody";
    if (Math.hypot(a.x - b.x, a.z - b.z) > range + 0.8 || a.y + HANG.reach - b.y > RESCUE.maxDepth + 1) return "far";
    // The place next to the helper on the same pipe.
    const net = this.place.net;
    const at = net.nearest(a.x, a.y + HANG.reach, a.z, 1.4, 1.4, 1.4);
    if (!at) return "nobody";
    const room = (s: number) => Math.min(at.pipe.maxS, Math.max(at.pipe.minS, s));
    const ahead = room(at.s + 0.95);
    const behind = room(at.s - 0.95);
    const end = net.pointAt(at.pipe, Math.abs(ahead - at.s) >= Math.abs(behind - at.s) ? ahead : behind) as Vec;
    end.y -= HANG.reach;
    const r: Rescue = { h, t, time: 0, gripped: false, hAt: a, tAt: b, end, range, rope, total: 0 };
    // The Rescue Speed upgrade belongs to the hub's runs.
    const hs = this.sessions.get(h);
    r.total = (hs?.seat ? upgradeValue("rescue", this.level(hs, "rescue")) : RESCUE.time) / this.rules.pace;
    this.rescues.set(h, r);
    H.st = ST.rescuer;
    H.sp = 0;
    this.broadcast(S2C.rescue, { h, t, phase: "start", time: r.total });
    return "";
  }

  private stepRescues(dt: number) {
    for (const r of [...this.rescues.values()]) {
      const H = this.state.players.get(r.h);
      const T = this.state.players.get(r.t);
      if (!H || !T) {
        this.endRescue(r, "left");
        continue;
      }
      r.time += dt;
      const grip = r.total * RESCUE.gripPhase;
      if (!r.gripped) {
        const b = this.posOf(T);
        if (T.st !== ST.ground && T.st !== ST.air) this.endRescue(r, "moved");
        else if (Math.hypot(b.x - r.tAt.x, b.z - r.tAt.z) > RESCUE.targetMove || Math.hypot(b.x - r.hAt.x, b.z - r.hAt.z) > r.range + 1.5) this.endRescue(r, "moved");
        else if (r.time >= grip) {
          r.gripped = true;
          r.tAt = b;
          T.st = ST.rescued;
          T.sp = 0;
          this.broadcast(S2C.rescue, { h: r.h, t: r.t, phase: "grip", from: [T.x, T.y, T.z], to: [qPos(r.end.x), qPos(r.end.y), qPos(r.end.z)], time: r.total - grip });
        }
        continue;
      }
      const k = ease(Math.min(1, (r.time - grip) / (r.total - grip)));
      this.writePos(T, { x: r.tAt.x + (r.end.x - r.tAt.x) * k, y: r.tAt.y + (r.end.y - r.tAt.y) * k, z: r.tAt.z + (r.end.z - r.tAt.z) * k });
      if (r.time >= r.total) this.finishRescue(r, H, T);
    }
  }

  private finishRescue(r: Rescue, H: PlayerState, T: PlayerState) {
    this.rescues.delete(r.h);
    H.st = ST.hang;
    T.st = ST.hang;
    this.writePos(T, r.end);
    const hs = this.sessions.get(r.h)!;
    const ts = this.sessions.get(r.t)!;
    this.movedByServer(ts, r.end);
    this.movedByServer(hs, r.hAt);
    this.broadcast(S2C.rescue, { h: r.h, t: r.t, phase: "done", to: [T.x, T.y, T.z] });
    // Pay, within limits: a few per run, and the same pair only now and then.
    const pair = `${hs.profile.id || r.h}>${ts.profile.id || r.t}`;
    const now = Date.now();
    if (hs.paidRescues < COINS.rescuePaidPerRun && now - (this.pairs.get(pair) ?? -Infinity) > COINS.rescuePairCooldown * 1000) {
      hs.paidRescues++;
      this.pairs.set(pair, now);
      hs.profile.add("rescues", 1);
      reportScore(hs.profile.id, "rescues", 1);
      this.pay(hs, [{ text: "Rescue", amount: reward(COINS.rescue) }]);
    }
    this.badge(hs, "rescuer");
  }

  // Ends a rescue early. Everybody gets their control back where they are.
  private endRescue(r: Rescue, reason: string) {
    if (!this.rescues.delete(r.h)) return;
    if (r.rope && this.sessions.has(r.h)) this.sessions.get(r.h)!.ropeUsed = false; // it did not work: the rope is back
    const H = this.state.players.get(r.h);
    const T = this.state.players.get(r.t);
    if (H?.st === ST.rescuer) H.st = ST.hang;
    if (T?.st === ST.rescued) {
      T.st = ST.air;
      const s = this.sessions.get(r.t);
      if (s) this.movedByServer(s, this.posOf(T));
    }
    this.broadcast(S2C.rescue, { h: r.h, t: r.t, phase: "cancel", reason, ...(T && { to: [T.x, T.y, T.z] }) });
  }
  private cancelRescuesOf(id: string, reason: string) {
    for (const r of [...this.rescues.values()]) if (r.h === id || r.t === id) this.endRescue(r, reason);
  }

  // --- Death -------------------------------------------------------------------------------------------
  private onCaught(id: string, index: number) {
    const p = this.state.players.get(id);
    const s = this.sessions.get(id);
    if (!p || !s) return;
    this.cancelRescuesOf(id, "caught");
    p.st = ST.caught;
    p.sp = 0;
    s.caughtBy = index;
    s.attempt.caught = true;
    s.dropUntil = 0;
    s.deadAt = Date.now() + MONSTER.catchTime * 1000;
    s.profile.add("caught", 1);
    this.broadcast(S2C.caught, { id, m: index });
  }

  private restart(id: string) {
    const p = this.state.players.get(id);
    const s = this.sessions.get(id);
    if (!p || !s) return;
    this.cancelRescuesOf(id, "left");
    const now = Date.now();
    // Starting over after an escape is a new attempt; after a catch the same one goes on.
    if (s.attempt.done) this.startAttempt(s);
    s.runStart = now;
    s.finished = p.done = false;
    p.vote = 0;
    s.paidRescues = 0;
    s.revives = 0;
    s.touchedFloor = false;
    s.deadAt = 0;
    p.st = ST.ground;
    p.sp = 0;
    p.shield = false;
    p.yaw = 128;
    const at = this.freeSpot();
    this.writePos(p, at);
    this.movedByServer(s, at);
    s.client.send(S2C.spawned, { x: at.x, y: 0, z: at.z, revived: false, shield: 0 });
  }

  // Back where they were caught, untouchable for a few seconds.
  private revive(id: string) {
    const p = this.state.players.get(id)!;
    const s = this.sessions.get(id)!;
    s.revives++;
    s.bankedRevive = false;
    s.deadAt = 0;
    s.shieldUntil = Date.now() + REVIVE.shield * 1000;
    p.shield = true;
    const at = this.posOf(p);
    const net = this.place.net;
    const hold = at.y > -4 && this.place.layout.sectionAt(at.z).kind === "hall" ? net.nearest(at.x, at.y + HANG.reach, at.z, 2, 2, 2) : null;
    if (!hold) at.y = HALL.floorY;
    p.st = hold ? ST.hang : ST.ground;
    this.writePos(p, at);
    this.movedByServer(s, at);
    s.client.send(S2C.revive, { ok: true });
    s.client.send(S2C.spawned, { ...at, revived: true, hang: !!hold, shield: REVIVE.shield });
  }

  // --- The clock ------------------------------------------------------------------------------------------
  tick(dt: number) {
    const now = Date.now();
    const prey: Prey[] = [];
    let near = false; // somebody is in the hall or can see into it
    for (const [id, p] of this.state.players) {
      const s = this.sessions.get(id);
      if (!s) continue;
      if (p.shield && now > s.shieldUntil) p.shield = false;
      if (s.breakAt && now > s.breakUntil) this.endBreak(p, s);
      if (p.st === ST.caught && s.deadAt && now >= s.deadAt) {
        p.st = ST.dead;
        if (!this.state.floor && s.bankedRevive && s.revives < REVIVE.perRun) this.revive(id);
        else s.client.send(S2C.dead, { revive: !this.state.floor && s.revives < REVIVE.perRun, tower: !!this.state.floor });
      }
      const at = this.posOf(p);
      if (at.z < ROOM.depth / 2) near = true;
      if (this.place.layout.sectionAt(at.z).kind !== "hall") continue;
      prey.push({ id, ...at, st: p.st, speed: dSpeed(p.sp), quiet: now < s.bootsUntil, safe: p.shield || p.away || p.st === ST.caught || p.st === ST.dead });
    }
    this.state.t = stamp(performance.now());
    const boost = Number(knob("monsterSpeed")) || 1;
    if (near) Monster.separate(this.monsters, dt);
    if (near) this.monsters.forEach((m, i) => {
      const partnerUp = this.monsters.some((q) => q !== m && q.onPipe);
      const hit = m.step(dt * this.rules.pace * (m.onPipe ? 1 : boost), prey, !partnerUp);
      this.writeMonster(m, this.state.monsters[i]!);
      if (hit) {
        // Nobody can be caught twice in one tick.
        for (const p of prey) if (p.id === hit) p.safe = true;
        this.onCaught(hit, i);
      }
    });
    this.stepHazards(dt, now);
    this.stepRescues(dt);
    this.stepModes(now);
    if (this.state.floor) this.stepTower(now);
    else if (this.run) this.countVotes(now);
    void MS, dYaw, this.draining;
  }
}
