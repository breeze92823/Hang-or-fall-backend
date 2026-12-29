import assert from "assert";
import type { ColyseusTestServer } from "@colyseus/testing";

import type appConfig from "../src/app.config.js";
import { __setBloxityForTest } from "../src/bloxity.js";
import { __setPlayersForTest } from "../src/db.js";
import { nets } from "../src/guard.js";
import type { HallRoom } from "../src/rooms/HallRoom.js";
import { HALL, ROOM, SECTIONS, hallOf, pitEnd } from "../src/shared/layout.js";
import { S2C, dPos, packPose, qPos } from "../src/shared/protocol.js";
import { ABILITIES, COINS, HANG, MONSTER, MS, RESCUE, ROOM_NAME, ST } from "../src/shared/rules.js";
import { fakePlayers, sleep } from "./fakePlayers.js";
import { testServer } from "./server.js";

const hall: any = hallOf(0);
const F = HALL.floorY;

describe("hall room", () => {
  let colyseus: ColyseusTestServer<typeof appConfig>;
  let room: HallRoom;
  before(async () => (colyseus = await testServer()));
  beforeEach(async () => {
    await colyseus.cleanup();
    __setBloxityForTest({
      verifyToken: async (t) => (typeof t === "string" && t.startsWith("ok:") ? { id: t.slice(3), name: `N-${t.slice(3)}`, carriedFrom: [] } : { id: "", name: "", carriedFrom: [] }),
      verifyReward: async (t) => (typeof t === "string" && t.startsWith("ad:") ? { valid: true, placement: t.slice(3), userId: null } : { valid: false, placement: "", userId: null }),
    });
    room = (await colyseus.createRoom(ROOM_NAME, {})) as unknown as HallRoom;
    room.setSimulationInterval(); // the tests drive the clock
    // Out of the way unless a test wants them.
    for (const m of room.monsters) park(m);
  });
  afterEach(() => __setPlayersForTest(null));

  const park = (m: any) => Object.assign(m, { x: -HALL.halfX + 2, z: pitEnd(hallOf(m.area)) + 2, state: MS.rest, timer: -1e9, target: "" });
  const join = async (options: any = {}) => {
    const c: any = await colyseus.connectTo(room as any, options);
    c.log = [] as [string, any][];
    c.onMessage("*", (type: string, m: any) => c.log.push([type, m]));
    c.got = (type: string) => c.log.filter(([t]: any) => t === type).map(([, m]: any) => m);
    await sleep(30);
    return c;
  };
  const me = (c: any) => room.state.players.get(c.sessionId)!;
  // Puts a player somewhere the way the server itself does.
  const put = (c: any, at: { x: number; y: number; z: number }, st: number) => {
    const p = me(c);
    p.x = qPos(at.x);
    p.y = qPos(at.y);
    p.z = qPos(at.z);
    p.st = st;
    room.sessions.get(c.sessionId)!.guard.reset(at, Date.now());
    room.sessions.get(c.sessionId)!.expect = null;
  };
  const pose = async (c: any, at: { x: number; y: number; z: number }, st: number, speed = 0) => {
    c.send("p", packPose(at, 0, st, speed));
    await sleep(15);
  };
  const run = (s: number) => {
    for (let t = 0; t < s; t += 1 / 15) room.tick(1 / 15);
  };
  const pipe: any = nets[0].pipes.find((p: any) => p.len > 5 && !p.bend && p.A.z < hall.z0 - 50 && p.A.z > hall.z0 - 90)!;
  const onPipe = (s = pipe.len / 2) => {
    const p: any = nets[0].pointAt(pipe, s);
    return { x: p.x, y: p.y - HANG.reach, z: p.z };
  };
  const under = (dx = 0.5) => ({ x: onPipe().x + dx, y: F, z: onPipe().z });

  it("takes the account only from a verified token", async () => {
    const a = await join({ token: "forged", userId: "victim", name: "Eve <b>" });
    assert.strictEqual(me(a).uid, "");
    assert.strictEqual(me(a).name, "Eve b");
    const b = await join({ token: "ok:u1", userId: "victim" });
    assert.strictEqual(me(b).uid, "u1");
    assert.strictEqual(me(b).name, "N-u1");
  });

  it("lets one account play once at a time", async () => {
    const a = await join({ token: "ok:u1" });
    await join({ token: "ok:u1" });
    assert.strictEqual(room.state.players.has(a.sessionId), false);
    assert.strictEqual(room.state.players.size, 1);
  });

  it("believes possible movement and sends impossible movement back", async () => {
    const a = await join();
    await pose(a, { x: -1, y: 0, z: ROOM.spawn.z - 0.5 }, ST.ground, 5);
    assert.strictEqual(dPos(me(a).x), -1);
    for (let i = 0; i < 4; i++) await pose(a, { x: 0, y: 0, z: SECTIONS.at(-1)!.z0 - 8 }, ST.ground); // teleport to the end
    assert.ok(dPos(me(a).z) > 10, "still in the starting room");
    assert.ok(a.got(S2C.correct).length >= 1);
    assert.strictEqual(a.got(S2C.coins).length, 0, "no coins for it");
  });

  it("does not believe hanging on air, floating or standing over the pit", async () => {
    const a = await join();
    const bad = { x: onPipe().x + Math.abs(pipe.dz) * 2.7, y: onPipe().y, z: onPipe().z + Math.abs(pipe.dx) * 2.7 };
    put(a, bad, ST.air);
    await pose(a, bad, ST.hang);
    assert.notStrictEqual(me(a).st, ST.hang);
    await pose(a, { ...bad, y: 0 }, ST.ground);
    assert.notStrictEqual(me(a).st, ST.ground);
    put(a, onPipe(), ST.air);
    await pose(a, onPipe(), ST.hang);
    assert.strictEqual(me(a).st, ST.hang);
  });

  it("pays an area once per run, in order, with the daily reward on top", async () => {
    const db = fakePlayers();
    __setPlayersForTest(db);
    const a = await join({ token: "ok:u1" });
    const t1: any = SECTIONS.find((s: any) => s.id === "tunnel1");
    const t2: any = SECTIONS.find((s: any) => s.id === "tunnel2");
    put(a, { x: 0, y: 0, z: t2.line + 0.4 }, ST.ground);
    await pose(a, { x: 0, y: 0, z: t2.line - 0.4 }, ST.ground, 3);
    assert.strictEqual(a.got(S2C.clear).length, 0, "area 2 does not count before area 1");
    put(a, { x: 0, y: 0, z: t1.line + 0.4 }, ST.ground);
    for (const d of [-0.4, 0.4, -0.4]) await pose(a, { x: 0, y: 0, z: t1.line + d }, ST.ground, 3);
    assert.strictEqual(a.got(S2C.clear).length, 1);
    const s = room.sessions.get(a.sessionId)!;
    assert.strictEqual(s.profile.coins, COINS.areaClear[0] + COINS.daily[0]);
    await s.profile.flush();
    assert.strictEqual(db.docs.get("u1").coins, COINS.areaClear[0] + COINS.daily[0]);
    // A new run pays the area again, but not the daily reward.
    a.send("respawn", {});
    await sleep(30);
    put(a, { x: 0, y: 0, z: t1.line + 0.4 }, ST.ground);
    await pose(a, { x: 0, y: 0, z: t1.line - 0.4 }, ST.ground, 3);
    assert.strictEqual(s.profile.coins, COINS.areaClear[0] * 2 + COINS.daily[0]);
  });

  it("has no message that sets coins", async () => {
    const a = await join();
    for (const t of ["coins", "saveProgress", "profile", "clear"]) a.send(t, { coins: 1e9, total: 1e9 });
    await sleep(50);
    assert.strictEqual(room.sessions.get(a.sessionId)?.profile.coins ?? 0, 0);
  });

  // --- Monsters -----------------------------------------------------------------------------------
  it("a monster hears a landing, comes, catches; death restarts the run", async () => {
    const a = await join();
    const at = { x: 0, y: F, z: hall.z0 - 60 };
    put(a, { ...at, y: F + 0.4 }, ST.air);
    const m = room.monsters[0] as any;
    Object.assign(m, { x: 8, z: at.z - 14, yaw: Math.PI, state: MS.patrol, timer: 0, tripIn: 1e9, pipe: null });
    m.goal = { x: 8, y: F, z: at.z - 14 };
    await pose(a, at, ST.ground);
    assert.strictEqual(m.state, MS.investigate, "heard it");
    let caught = 0;
    for (let i = 0; i < 15 * 20 && !caught; i++) {
      room.tick(1 / 15);
      if (me(a).st === ST.caught) caught = i / 15;
    }
    assert.ok(caught > 1 && caught < 12, `caught after ${caught} s`);
    assert.strictEqual(m.state, MS.catch);
    // Reports from a caught player change nothing.
    await pose(a, { ...at, x: at.x + 1 }, ST.ground, 5);
    assert.strictEqual(me(a).st, ST.caught);
    await sleep(MONSTER.catchTime * 1000);
    room.tick(1 / 15);
    assert.strictEqual(me(a).st, ST.dead);
    await sleep(20);
    assert.strictEqual(a.got(S2C.dead).length, 1);
    a.send("respawn", {});
    await sleep(30);
    assert.strictEqual(me(a).st, ST.ground);
    assert.ok(dPos(me(a).z) > 0, "back in the starting room");
  });

  it("monsters outrun players but never leave the pit, and give up on safe ones", async () => {
    const a = await join();
    const m = room.monsters[0] as any;
    Object.assign(m, { x: 0, z: hall.z0 - 30, yaw: 0, state: MS.patrol, timer: 0, tripIn: 1e9, pipe: null });
    put(a, { x: 0, y: F, z: hall.z0 - 20 }, ST.ground);
    room.tick(1 / 15);
    assert.strictEqual(m.state, MS.chase);
    put(a, { x: 0, y: 0, z: hall.z0 - 5 }, ST.ground); // on the platform
    for (let i = 0; i < 15 * 60; i++) {
      room.tick(1 / 15);
      for (const q of room.monsters) assert.ok(Math.abs(q.x) < HALL.halfX && q.z < hallOf(q.area).z0 - HALL.platform && q.z > pitEnd(hallOf(q.area)), "inside the pit");
    }
    assert.notStrictEqual(m.state, MS.chase);
    assert.strictEqual(me(a).st, ST.ground);
  });

  it("a monster climbs a pillar, swings, catches by touch, and drops again", async () => {
    const a = await join();
    put(a, { x: 0, y: 0, z: hall.z0 - 5 }, ST.ground);
    const m = room.monsters[0] as any;
    Object.assign(m, { x: 0, z: hall.z0 - 60, state: MS.patrol, timer: 0 });
    m.__tripNow();
    const seen = new Set<number>();
    let hit = false;
    for (let i = 0; i < 15 * 60 && !(seen.has(MS.drop) && m.state === MS.patrol); i++) {
      room.tick(1 / 15);
      seen.add(m.state);
      if (m.state === MS.swing && m.timer > 3 && !hit) {
        // Someone hangs right in its way.
        put(a, { x: m.x, y: m.y - HANG.reach, z: m.z }, ST.hang);
        room.tick(1 / 15);
        hit = me(a).st === ST.caught;
        assert.ok(hit, "touching it on a pipe is being caught");
      }
    }
    for (const s of [MS.warn, MS.climb, MS.swing, MS.dropWarn, MS.drop]) assert.ok(seen.has(s), `state ${s}`);
    assert.strictEqual(m.y, F);
  });

  // --- Rescue --------------------------------------------------------------------------------------------
  const rescuePair = async () => {
    const h = await join();
    const t = await join();
    put(h, onPipe(), ST.hang);
    put(t, under(), ST.ground);
    h.send("help", { target: t.sessionId });
    await sleep(30);
    return [h, t];
  };

  it("rescues: both see it, the target ends on the pipe, the helper is paid with a limit", async () => {
    const [h, t] = await rescuePair();
    assert.strictEqual(me(h).st, ST.rescuer);
    run(RESCUE.time * RESCUE.gripPhase + 0.2);
    assert.strictEqual(me(t).st, ST.rescued);
    run(RESCUE.time);
    await sleep(30);
    assert.deepStrictEqual([me(h).st, me(t).st], [ST.hang, ST.hang]);
    assert.ok(nets[0].nearest(dPos(me(t).x), dPos(me(t).y) + HANG.reach, dPos(me(t).z), 0.3, 0.3, 0.3), "hangs on a pipe");
    for (const c of [h, t]) assert.deepStrictEqual(c.got(S2C.rescue).map((m: any) => m.phase), ["start", "grip", "done"]);
    assert.strictEqual(room.sessions.get(h.sessionId)!.profile.coins, COINS.rescue);
    // The same pair again right away: works, pays nothing.
    put(t, under(), ST.ground);
    h.send("help", { target: t.sessionId });
    await sleep(30);
    run(RESCUE.time + 0.3);
    assert.strictEqual(me(t).st, ST.hang);
    assert.strictEqual(room.sessions.get(h.sessionId)!.profile.coins, COINS.rescue);
  });

  const cancelled = (h: any, t: any, reason: string) => {
    assert.strictEqual(room.rescues.size, 0);
    const last = (h.log.length ? h : t).got(S2C.rescue).at(-1);
    assert.deepStrictEqual([last.phase, last.reason], ["cancel", reason]);
  };

  it("rescue stops when the target is caught", async () => {
    await join(); // keeps the room open between the two rounds
    for (const late of [false, true]) {
      const [h, t] = await rescuePair();
      if (late) run(RESCUE.time * RESCUE.gripPhase + 0.2);
      (room as any).onCaught(t.sessionId, 0);
      await sleep(20);
      cancelled(h, t, "caught");
      assert.deepStrictEqual([me(h).st, me(t).st], [ST.hang, ST.caught]);
      await h.leave();
      await t.leave();
      await sleep(30);
    }
  });

  it("rescue stops when the helper is caught, and a lifted target falls", async () => {
    const [h, t] = await rescuePair();
    run(RESCUE.time * 0.7);
    (room as any).onCaught(h.sessionId, 0);
    await sleep(20);
    cancelled(t, h, "caught");
    assert.deepStrictEqual([me(h).st, me(t).st], [ST.caught, ST.air]);
  });

  it("rescue stops when either moves away or leaves", async () => {
    let [h, t] = await rescuePair();
    await pose(t, { ...under(), x: under().x + RESCUE.targetMove + 0.4 }, ST.ground, 5);
    run(0.2);
    await sleep(20);
    cancelled(h, t, "moved");
    [h, t] = await rescuePair();
    await pose(h, onPipe(pipe.len / 2 + RESCUE.helperMove + 0.3), ST.hang, 3);
    await sleep(20);
    cancelled(t, h, "moved");
    assert.strictEqual(me(h).st, ST.hang);
    for (const who of [0, 1]) {
      const pair = await rescuePair();
      if (who) run(RESCUE.time * 0.6);
      await pair[who].leave();
      await sleep(40);
      cancelled(pair[1 - who], pair[1 - who], "left");
      assert.strictEqual(me(pair[1 - who]).st, who ? ST.hang : ST.ground);
    }
  });

  it("refuses rescues that make no sense", async () => {
    const h = await join();
    const t = await join();
    put(h, onPipe(), ST.hang);
    for (const [at, st] of [[under(RESCUE.range + 3), ST.ground], [{ x: 0, y: 0, z: hall.z0 - 5 }, ST.ground], [onPipe(1), ST.hang]] as const) {
      put(t, at, st);
      assert.ok(room.startRescue(h.sessionId, t.sessionId), "refused");
    }
    assert.ok(room.startRescue(h.sessionId, h.sessionId));
    assert.strictEqual(room.rescues.size, 0);
  });

  // --- Push and Scare --------------------------------------------------------------------------------------
  it("push and scare cost coins, need range, cool down and cannot be repeated on one player", async () => {
    const a = await join();
    const b = await join();
    const s = room.sessions.get(a.sessionId)!;
    const last = () => a.got(S2C.used).at(-1);
    const use = async (what: string) => (a.send(what, { target: b.sessionId }), await sleep(25), last());
    put(a, onPipe(1), ST.hang);
    put(b, onPipe(3), ST.hang);
    assert.strictEqual((await use("push")).reason, "coins");
    s.profile.add("coins", 200);
    assert.strictEqual((await use("push")).ok, true);
    assert.strictEqual(s.profile.coins, 200 - ABILITIES.push.price);
    assert.strictEqual(b.got(S2C.pushed).length, 1);
    assert.strictEqual((await use("push")).reason, "cooldown");
    s.cooldown = {};
    assert.strictEqual((await use("push")).reason, "immune");
    assert.strictEqual((await use("scare")).ok, true);
    s.cooldown = {};
    room.sessions.get(b.sessionId)!.immune = {};
    put(b, { x: 0, y: 0, z: hall.z0 - 5 }, ST.ground);
    assert.strictEqual((await use("scare")).reason, "safe");
    put(b, under(12), ST.ground);
    assert.strictEqual((await use("scare")).reason, "far");
    assert.strictEqual(s.profile.coins, 200 - ABILITIES.push.price - ABILITIES.scare.price);
  });

  // --- Revive, reconnect ----------------------------------------------------------------------------------------
  it("revives once per run, only for a verified video", async () => {
    const a = await join();
    const at = { x: 0, y: F, z: hall.z0 - 60 };
    put(a, at, ST.dead);
    a.send("revive", { token: "nope" });
    await sleep(30);
    assert.strictEqual(me(a).st, ST.dead);
    a.send("revive", { token: "ad:coins" });
    await sleep(30);
    assert.strictEqual(me(a).st, ST.dead, "a coin video is no revive");
    a.send("revive", { token: "ad:revive" });
    await sleep(30);
    assert.deepStrictEqual([me(a).st, me(a).shield], [ST.ground, true]);
    put(a, at, ST.dead);
    a.send("revive", { token: "ad:revive" });
    await sleep(30);
    assert.strictEqual(a.got(S2C.revive).at(-1).reason, "limit");
  });

  it("leaves a player alone during an ad, but not while they move and not again at once", async () => {
    const a = await join();
    const at = { x: 0, y: F, z: hall.z0 - 60 };
    put(a, at, ST.ground);
    a.send("break", { on: true });
    await sleep(25);
    Object.assign(room.monsters[0] as any, { x: 0.5, z: at.z, state: MS.patrol, timer: 0, tripIn: 1e9 });
    run(1);
    assert.strictEqual(me(a).st, ST.ground);
    await pose(a, { ...at, x: 1.4 }, ST.ground, 5);
    assert.strictEqual(me(a).away, false, "moving ends it");
    a.send("break", { on: true });
    await sleep(25);
    assert.strictEqual(me(a).away, false, "no second break right away");
  });

  it("keeps the place of a dropped player and nobody eats them meanwhile", async () => {
    const a = await join();
    put(a, { x: 0, y: F, z: hall.z0 - 60 }, ST.ground);
    const id = a.sessionId;
    a.reconnection.enabled = false;
    a.connection.close(4010);
    await sleep(60);
    assert.strictEqual(room.state.players.get(id)?.away, true);
    Object.assign(room.monsters[0] as any, { x: 0.5, z: hall.z0 - 60, state: MS.patrol, timer: 0, tripIn: 1e9 });
    run(1);
    assert.strictEqual(room.state.players.get(id)?.st, ST.ground);
  });
});
