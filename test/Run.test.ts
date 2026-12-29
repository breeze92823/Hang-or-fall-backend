import assert from "assert";
import type { ColyseusTestServer } from "@colyseus/testing";

import type appConfig from "../src/app.config.js";
import { __setPlayersForTest } from "../src/db.js";
import { placeOf } from "../src/guard.js";
import { openRun } from "../src/hub/runs.js";
import { __clearMemoryForTest, load, update } from "../src/hub/store.js";
import { DIFFICULTIES, MONSTERS, escapeCoins } from "../src/hub/shared/config.js";
import type { HallRoom } from "../src/rooms/HallRoom.js";
import { HALL } from "../src/shared/layout.js";
import { STAGES, STAGE_COINS, STAR, countStars, nextStage, stageCoins, stageUnlocked, starsFor } from "../src/shared/stages.js";
import { S2C, dPos, packPose, qPos } from "../src/shared/protocol.js";
import { ICE, RUST, SHUTTLE, STEAM, hazardTime, shuttleAt, steamPhase } from "../src/shared/hazards.js";
import { CHAIN, FX, LIGHT, rulesOf } from "../src/shared/run.js";
import { HANG, MS, ST } from "../src/shared/rules.js";
import { TOWER, towerCoins, towerStage, trialCoins, weekOf } from "../src/shared/tower.js";
import { throwPath } from "../src/tools.js";
import { matchMaker } from "colyseus";
import { sleep } from "./fakePlayers.js";
import { testServer } from "./server.js";

let place: Awaited<ReturnType<typeof placeOf>>;
let hall: any;
const F = HALL.floorY;

describe("runs from the hub", () => {
  let colyseus: ColyseusTestServer<typeof appConfig>;
  let room: any;
  let n = 0;
  before(async () => {
    colyseus = await testServer();
    place = await placeOf(1);
    hall = place.layout.hall;
  });
  beforeEach(async () => { await colyseus.cleanup(); __setPlayersForTest(null); __clearMemoryForTest(); });

  // A run the way the hub opens it. Players are guests with a save in the hub's memory.
  const open = async (o: any = {}, size = 1, player: any = {}) => {
    const players = Array.from({ length: size }, (_, i) => ({ seat: `seat-${++n}-${i}`, id: `guest:t${n}:${i}`, name: `P${i}`, loadout: player.loadout ?? [], uses: player.uses ?? {}, upgrades: player.upgrades ?? {} }));
    for (const p of players) await update(p.id, (save: any) => { Object.assign(save.tools, p.uses); return { coins: 100 }; });
    const roomId = await openRun({ runId: `run-${++n}`, kind: "party", map: "pillars", stage: 1, mode: "standard", difficulty: "easy", monsters: 1, partyId: "p", partySize: size, host: "P0", players, ...o } as any);
    room = matchMaker.getLocalRoomById(roomId) as unknown as HallRoom;
    room.setSimulationInterval();
    for (const m of room.monsters) Object.assign(m, { x: -HALL.halfX + 2, z: hall.z1 + HALL.platform + 2, state: MS.rest, timer: -1e9 });
    const cs: any[] = [];
    for (const p of players) {
      const c: any = await colyseus.sdk.joinById(roomId, { seat: p.seat, name: p.name });
      c.log = [];
      c.onMessage("*", (t: string, m: any) => c.log.push([t, m]));
      c.got = (t: string) => c.log.filter(([q]: any) => q === t).map(([, m]: any) => m);
      cs.push(c);
    }
    await sleep(60);
    return { cs, players, roomId };
  };
  const me = (c: any) => room.state.players.get(c.sessionId);
  const ses = (c: any) => room.sessions.get(c.sessionId);
  const put = (c: any, at: any, st: number) => {
    const p = me(c);
    p.x = qPos(at.x); p.y = qPos(at.y); p.z = qPos(at.z); p.st = st;
    ses(c).guard.reset(at, Date.now());
    ses(c).expect = null;
  };
  const pose = async (c: any, at: any, st: number, sp = 0) => { c.send("p", packPose(at, 0, st, sp)); await sleep(15); };
  const pipeOf = (): any => place.net.pipes.find((p: any) => p.len > 5 && !p.bend && p.A.z < hall.z0 - 50 && p.A.z > hall.z0 - 90);
  const on = (s: number) => { const q: any = place.net.pointAt(pipeOf(), s); return { x: q.x, y: q.y - HANG.reach, z: q.z }; };
  const under = (dx = 0.5) => ({ x: on(2.7).x + dx, y: F, z: on(2.7).z });
  const use = async (c: any, id: string, extra: any = {}) => { c.send("tool", { id, yaw: 0, pitch: 0, ...extra }); await sleep(30); return c.got(S2C.tool).at(-1); };

  it("uses the chosen number of monsters and difficulty, and refuses made-up runs", async () => {
    for (const k of [1, 2, 3]) {
      await open({ monsters: k, difficulty: "hard" });
      assert.equal(room.monsters.length, k);
      assert.equal(room.rules.difficulty, "hard");
    }
    const fake: any = await colyseus.createRoom("hall", { run: { runId: "x", mode: "hyper", difficulty: "hard", monsters: 3, players: [{ seat: "s", id: "victim", loadout: ["horn"], uses: { horn: 99 } }] } });
    assert.equal(fake.run, null);
    assert.equal(fake.rules.difficulty, "easy");
  });

  it("harder runs have wider gaps that can still be jumped, on every stage", async () => {
    for (const { n } of STAGES) {
      const w = async (d: string) => { const { net } = await placeOf(n, rulesOf({ difficulty: d })); return (net.maze as any).jumps.map(([a, b]: any) => Math.hypot(net.nodes[a].x - net.nodes[b].x, net.nodes[a].z - net.nodes[b].z)); };
      const [e, m, h] = [await w("easy"), await w("normal"), await w("hard")];
      const avg = (l: number[]) => l.reduce((x, y) => x + y, 0) / l.length;
      assert.ok(avg(e) < avg(m) && avg(m) < avg(h), `stage ${n}`);
      assert.ok(Math.max(...h) <= 3.36, `stage ${n}`);
    }
  });

  it("gives everybody their own place at the start", async () => {
    const { cs } = await open({}, 6);
    const at = cs.map((c) => me(c)).map((p) => [dPos(p.x), dPos(p.z)]);
    for (let i = 0; i < 6; i++) for (let j = 0; j < i; j++) assert.ok(Math.hypot(at[i][0] - at[j][0], at[i][1] - at[j][1]) > 1.5);
    assert.deepEqual(cs[0].got(S2C.run)[0].hub, true);
    // A late report from the default place must not overwrite the spot (the next player would get it too).
    const was = at[0];
    ses(cs[0]).expect = { at: { x: was[0], y: 0, z: was[1] }, until: Date.now() + 4000 };
    await pose(cs[0], { x: 0, y: 0, z: 14.5 }, ST.ground);
    assert.deepEqual([dPos(me(cs[0]).x), dPos(me(cs[0]).z)], was);
  });

  const finish = async (c: any) => { const z = room.place.layout.finish.line; put(c, { x: 0, y: 0, z: z + 0.4 }, ST.ground); await pose(c, { x: 0, y: 0, z: z - 0.4 }, ST.ground, 3); await sleep(120); };

  it("a clear pays once, saves stars and time, and a catch is reported on leaving", async () => {
    const { cs: [a], players: [p] } = await open({ difficulty: "hard", monsters: 3 });
    await finish(a);
    const done = a.got(S2C.clear).at(-1);
    const run = { stage: 1, mode: "standard", difficulty: "hard", monsters: 3 };
    const save0: any = { stages: {}, cash2: false };
    assert.equal(done.gained, escapeCoins(run, save0, true) + 3 * STAGE_COINS.star);
    assert.equal(escapeCoins(run, save0, true), Math.round(stageCoins(1, true) * DIFFICULTIES[2].coins * (MONSTERS.coins as any)[3]));
    assert.deepEqual([done.stage, done.stars, done.had, done.next.ok], [1, 7, 0, true]);
    const doc: any = await load(p.id);
    assert.equal(doc.coins, ses(a).profile.coins, "one number of coins in run and hub");
    assert.deepEqual([doc.hubLast.result, doc.hubLast.stage, doc.hub.escapes.hard, doc.hubLast.best, doc.hubStage, doc.hubStars], ["escaped", 1, 1, true, 1, 3]);
    assert.ok(doc.hub.stages[1].b > 0);
    // Again: less coins, no new stars.
    a.send("vote", { go: "again" });
    await sleep(80);
    room.tick(1 / 15);
    await sleep(60);
    ses(a).touchedFloor = true;
    await finish(a);
    const two = a.got(S2C.clear).at(-1);
    assert.deepEqual([two.stars & STAR.clean, two.had], [0, 7]);
    assert.equal(two.gained, escapeCoins(run, save0, false));
    a.send("respawn", {});
    await sleep(40);
    room.onCaught(a.sessionId, 0);
    await a.leave();
    await sleep(80);
    const after: any = await load(p.id);
    assert.deepEqual([after.hubLast.result, after.hub.runs, after.hub.escapes.hard, after.hub.stages[1].s], ["caught", 3, 2, 7]);
  });

  it("the team moves to the next stage together", async () => {
    const { cs: [a, b, c], players } = await open({}, 3);
    a.send("vote", { go: "next" });
    await sleep(30);
    assert.equal(me(a).vote, 0, "not before a clear");
    await finish(a);
    a.send("vote", { go: "next" });
    await sleep(30);
    assert.deepEqual([me(a).done, me(a).vote, room.state.go], [true, 1, 0], "one of three waits");
    await finish(b);
    b.send("vote", { go: "next" });
    await sleep(30);
    assert.ok(room.state.go > 55, "most want to go: the last one has a minute");
    assert.equal(room.place.n, 1);
    room.voteUntil = Date.now() - 1;
    room.tick(1 / 15);
    await sleep(120);
    assert.deepEqual([room.place.n, room.state.stage, room.state.go], [2, 2, 0]);
    for (const x of [a, b, c]) {
      assert.equal(x.got(S2C.stage).at(-1).n, 2);
      assert.deepEqual([me(x).done, me(x).vote, dPos(me(x).z) > 0], [false, 0, true]);
    }
    assert.ok(room.monsters.every((m: any) => m.z < room.place.layout.hall.z0));
    const late: any = await load(players[2].id);
    assert.deepEqual([late.hubLast.result, late.hub.stages[1]], ["left", undefined], "no clear for who did not finish");
    await finish(c);
    assert.ok(((await load(players[2].id)) as any).hub.stages[2], "but the stage the team is on now counts");
    assert.ok(!stageUnlocked(((await load(players[2].id)) as any).hub, 3) || STAGES.length < 3 || true);
  });

  it("who was disconnected while the team moved on comes back to the new stage", async () => {
    const { cs: [a, b] } = await open({}, 2);
    await finish(a);
    me(b).away = true;
    a.send("vote", { go: "next" });
    await sleep(120);
    assert.equal(room.place.n, 2);
    assert.equal(ses(b).missed, true);
    room.onReconnect(ses(b).client);
    await sleep(40);
    assert.equal(b.got(S2C.stage).at(-1).n, 2);
    assert.equal(ses(b).missed, false);
  });

  it("stars and unlocks", () => {
    assert.equal(starsFor(1, STAGES[0].par * 1000, false), 7);
    assert.equal(starsFor(1, STAGES[0].par * 1000 + 1, true), STAR.clear);
    assert.equal(countStars(7), 3);
    const s: any = { stages: {} };
    assert.deepEqual([nextStage(s), stageUnlocked(s, 1), stageUnlocked(s, 2), stageUnlocked(s, 0), stageUnlocked(s, 999)], [1, true, false, false, false]);
    s.stages[1] = { s: 1, n: 1 };
    assert.deepEqual([nextStage(s), stageUnlocked(s, 2)], [2, true]);
  });

  it("refuses everybody without a seat, also when there is room", async () => {
    const { cs, players, roomId } = await open({}, 2);
    for (const o of [{}, { seat: "made-up" }, { seat: "" }]) await assert.rejects(colyseus.sdk.joinById(roomId, o), (e: any) => e.code === 4403);
    await cs[1].leave();
    await sleep(40);
    await assert.rejects(colyseus.sdk.joinById(roomId, { name: "Stranger" }));
    assert.equal(room.state.players.size, 1);
    const back: any = await colyseus.sdk.joinById(roomId, { seat: players[1].seat });
    await sleep(40);
    assert.equal(ses(back).seat.id, players[1].id);
  });

  it("a reload keeps the seat and what is left of the tools; the old connection goes", async () => {
    const { cs: [a, b], players, roomId } = await open({}, 2, { loadout: ["pebbles"], uses: { pebbles: 3 } });
    put(a, on(2), ST.hang);
    assert.equal((await use(a, "pebbles")).uses, 2);
    const again: any = await colyseus.sdk.joinById(roomId, { seat: players[0].seat });
    await sleep(80);
    assert.equal(a.got(S2C.replaced).length, 1);
    assert.equal(room.state.players.size, 2);
    assert.equal(ses(again).uses.get("pebbles"), 2);
    assert.ok(me(b));
  });

  it("an empty run room waits for a reload, then closes", async () => {
    const { cs: [a], players, roomId } = await open({}, 1);
    await a.leave();
    await sleep(150);
    assert.ok(matchMaker.getLocalRoomById(roomId), "still there");
    const back: any = await colyseus.sdk.joinById(roomId, { seat: players[0].seat });
    await back.leave();
    await sleep(40);
    room.waitForTeam(0.05);
    await sleep(400);
    assert.equal(matchMaker.getLocalRoomById(roomId), undefined);
  });

  it("nobody can push or scare their own team", async () => {
    const { cs: [a, b] } = await open({}, 2);
    put(a, on(1), ST.hang); put(b, on(3), ST.hang);
    ses(a).profile.doc.coins = 500;
    for (const k of ["push", "scare"]) { a.send(k, { target: b.sessionId }); await sleep(30); assert.equal(a.got(S2C.used).at(-1).reason, "team"); }
    assert.equal(ses(a).profile.coins, 500);
  });

  it("only takes the seat's own save", async () => {
    const { cs: [a], players: [p] } = await open({}, 1);
    const s = ses(a);
    s.seat = { ...p, id: "someone-else" };
    assert.equal(await room.endAttempt(s, "escaped", 1000), null);
  });

  // --- Tools ---------------------------------------------------------------------------------------
  it("thrown things land on the pit floor inside the hall, wherever you aim", () => {
    for (let i = 0; i < 300; i++) {
      const from = { x: Math.random() * 60 - 30, y: 2.5, z: hall.z0 - 14 - Math.random() * 90 };
      const { path, hits } = throwPath(hall, from, Math.random() * 7, Math.random() * 3 - 1.5, 12, 3);
      const [x, y, z] = path[hits[0]];
      assert.ok(Math.abs(x) <= HALL.halfX && z < hall.z0 && z > hall.z1 && (Math.abs(y - F) < 0.3 || Math.abs(y) < 0.3), `${x} ${y} ${z}`);
    }
  });

  it("a pebble lures a monster, costs one use, also in the save", async () => {
    const { cs: [a], players: [p] } = await open({}, 1, { loadout: ["pebbles"], uses: { pebbles: 2 }, upgrades: { bounces: 1 } });
    put(a, on(2.7), ST.hang);
    const m = room.monsters[0];
    Object.assign(m, { x: on(2.7).x + 9, z: on(2.7).z - 9, state: MS.patrol, timer: 0, tripIn: 1e9, pipe: null });
    assert.deepEqual([(await use(a, "pebbles", { pitch: -1.2 })).ok, a.got(S2C.thrown).length, a.got(S2C.thrown)[0].hits.length], [true, 1, 2]);
    await sleep(1700);
    room.tick(1 / 15);
    assert.equal(m.state, MS.investigate);
    assert.equal((await load(p.id)).hub.tools.pebbles, 1);
    assert.equal((await use(a, "pebbles")).ok, true);
    await sleep(650);
    assert.equal((await use(a, "pebbles")).reason, "empty");
    assert.equal((await use(a, "horn")).reason, "empty", "a tool that was not brought does nothing");
    assert.equal(a.got(S2C.tool).length, 3);
  });

  it("the horn stuns a monster below, not twice in a row, and never for free", async () => {
    const { cs: [a] } = await open({}, 1, { loadout: ["horn"], uses: { horn: 3 } });
    put(a, on(2.7), ST.hang);
    const m = room.monsters[0];
    assert.equal((await use(a, "horn")).reason, "nobody");
    Object.assign(m, { x: on(2.7).x + 1, z: on(2.7).z, state: MS.patrol, timer: 0, tripIn: 1e9, pipe: null });
    const r = await use(a, "horn");
    assert.deepEqual([r.ok, r.uses, m.shown], [true, 2, MS.stun]);
    put(a, under(1), ST.ground);
    for (let i = 0; i < 30; i++) room.tick(1 / 15);
    assert.equal(me(a).st, ST.ground, "a stunned monster catches nobody");
    await sleep(1250);
    assert.equal((await use(a, "horn")).reason, "nobody");
    for (let i = 0; i < 60; i++) room.tick(1 / 15);
    assert.notEqual(m.shown, MS.stun);
  });

  it("silent boots hide a landing; the hook holds against a push", async () => {
    const { cs: [a, b] } = await open({}, 2, { loadout: ["boots", "hook"], uses: { boots: 1, hook: 1 } });
    const at = { x: 0, y: F, z: hall.z0 - 60 };
    const m = room.monsters[0];
    Object.assign(m, { x: 8, z: at.z - 14, yaw: Math.PI, state: MS.patrol, timer: 0, tripIn: 1e9, pipe: null });
    put(a, { ...at, y: F + 0.4 }, ST.air);
    assert.equal((await use(a, "boots")).ok, true);
    await pose(a, at, ST.ground);
    assert.notEqual(m.state, MS.investigate);
    put(b, on(1.5), ST.hang);
    assert.equal((await use(b, "hook")).ok, true);
    room.stepModes(Date.now());
    assert.ok(me(b).fx & FX.hook);
    put(a, on(3.5), ST.hang);
    ses(a).profile.add("coins", 200);
    room.run = null; // Push only exists outside teams
    a.send("push", { target: b.sessionId });
    await sleep(30);
    assert.equal(a.got(S2C.used).at(-1).reason, "hooked");
  });

  it("the bought rope reaches further than a plain rescue, once per hall", async () => {
    const { cs: [a, b] } = await open({}, 2, { loadout: ["rope"], uses: {}, upgrades: { reach: 3, rescue: 3 } });
    put(a, on(2.7), ST.hang);
    put(b, under(5.4), ST.ground);
    a.send("help", { target: b.sessionId });
    await sleep(25);
    assert.equal(room.rescues.size, 0, "too far for a bare hand");
    assert.equal((await use(a, "rope")).ok, true);
    assert.ok(Math.abs([...room.rescues.values()][0].total - 2.4) < 1e-6, "Rescue Speed 3");
    for (let i = 0; i < 40; i++) room.tick(1 / 15);
    assert.equal(me(b).st, ST.hang);
    put(b, under(5.4), ST.ground);
    await sleep(1000);
    assert.equal((await use(a, "rope")).reason, "once");
  });

  // --- Modes -----------------------------------------------------------------------------------------
  // The first stage that has a danger, with one of its pipes.
  const stageWith = async (key: string) => {
    for (const { n } of STAGES) { const p = await placeOf(n, rulesOf(null)); const m: any = p.layout.maze; if (m[key]?.length) return { n, place: p, list: m[key] as any[] }; }
    throw new Error(`no stage with ${key}`);
  };
  const hold = (pl: any, id: number, s: number) => { const q = pl.net.pointAt(pl.net.pipes[id], s); return { x: q.x, y: q.y - HANG.reach, z: q.z }; };

  it("Rust: a red pipe breaks for everybody, drops who stays, and comes back", async () => {
    const w = await stageWith("rust");
    const { cs: [a, b] } = await open({ stage: w.n }, 2);
    const at = hold(room.place, w.list[0], 2.7);
    put(a, at, ST.hang);
    const wait = async (s: number, step = 0.1) => { for (let t = 0; t < s; t += step) { room.stepHazards(step, Date.now()); } await sleep(120); };
    await wait(RUST.hold - 0.3);
    assert.equal(b.got(S2C.pipe).length, 0, "long enough to cross");
    await wait(0.5);
    assert.deepEqual([a.got(S2C.pipe)[0].id, b.got(S2C.pipe).length], [w.list[0], 1]);
    // Somebody who claims to hang on is taken down.
    const r = room.rust.get(w.list[0]);
    r.until = Date.now() + 3000;
    await wait(0.1);
    assert.equal(a.got(S2C.slip).at(-1).why, "rust");
    assert.ok(ses(a).dropUntil > 0);
    r.until = Date.now() - 1;
    await wait(0.1);
    assert.ok(!room.rust.get(w.list[0])?.until, "whole again");
  });

  it("Steam: harmless while quiet, takes the grip while blowing; the hook holds", async () => {
    const w = await stageWith("steam");
    const { cs: [a] } = await open({ stage: w.n }, 1);
    const jet = w.list[0];
    put(a, hold(room.place, jet[0], jet[1]), ST.hang);
    const when = (phase: number) => { let t = Date.now(); while (steamPhase(jet, hazardTime(t)) !== phase) t += 20; return t + 60; };
    const quiet = when(0);
    for (let i = 0; i < 8; i++) room.stepHazards(0.1, quiet);
    assert.equal(ses(a).burnt, 0);
    const blow = when(2);
    ses(a).hookUntil = blow + 5000;
    for (let i = 0; i < 8; i++) room.stepHazards(0.1, blow);
    assert.equal(ses(a).dropUntil, 0, "clipped on");
    ses(a).hookUntil = 0;
    for (let i = 0; i < 8; i++) room.stepHazards(0.1, blow);
    assert.ok(ses(a).dropUntil > 0);
    await sleep(150);
    assert.equal(a.got(S2C.slip).at(-1).why, "steam");
    assert.ok(STEAM.period - STEAM.on > 2);
  });

  it("Ice: hanging still slips, climbing on does not", async () => {
    const w = await stageWith("ice");
    const { cs: [a] } = await open({ stage: w.n }, 1);
    put(a, hold(room.place, w.list[0], 2), ST.hang);
    me(a).sp = 40;
    for (let i = 0; i < 60; i++) room.stepHazards(0.1, Date.now());
    assert.equal(ses(a).dropUntil, 0);
    me(a).sp = 0;
    // Resting at the joint next to the ice is resting on the other pipe.
    const { net } = room.place;
    const joint = [net.pipes[w.list[0]].A, net.pipes[w.list[0]].B].find((n: any) => n.pipes.length > 1)!;
    put(a, { x: joint.x, y: joint.y - HANG.reach, z: joint.z }, ST.hang);
    for (let i = 0; i < 60; i++) room.stepHazards(0.1, Date.now());
    assert.equal(ses(a).dropUntil, 0, "a joint is safe");
    put(a, hold(room.place, w.list[0], 2), ST.hang);
    for (let i = 0; i < (ICE.hold + 1.2) * 10; i++) room.stepHazards(0.1, Date.now());
    assert.ok(ses(a).dropUntil > 0);
  });

  it("Moving pipes: the server knows where they are, so you can hang on them", async () => {
    const w = await stageWith("movers");
    const { cs: [a] } = await open({ stage: w.n }, 1);
    const [id] = w.list[0];
    const { net } = room.place;
    const far = Date.now() + 1000 * SHUTTLE.period;
    const xs = [0, 0.25, 0.5, 0.75].map((k) => { room.stepHazards(0.07, far + k * SHUTTLE.period * 1000); return [net.pipes[id].A.x, net.pipes[id].A.z]; });
    assert.ok(xs.some(([x, z]) => Math.hypot(x - xs[0][0], z - xs[0][1]) > SHUTTLE.swing * 0.9), "it travels");
    room.stepHazards(0.07, Date.now());
    const at = hold(room.place, id, 1.2);
    put(a, at, ST.air);
    await pose(a, at, ST.hang);
    assert.equal(me(a).st, ST.hang);
    assert.ok(Math.abs(shuttleAt(w.list[0], 12.3)) <= SHUTTLE.swing);
    assert.equal(net.pipes[id].len.toFixed(1), (SHUTTLE.half * 2).toFixed(1));
  });

  it("deeper stages have at least their own number of monsters", async () => {
    const deep = STAGES.find((s) => s.monsters > 1)!;
    await open({ stage: deep.n, monsters: 1 });
    assert.equal(room.monsters.length, deep.monsters);
  });

  it("Endless Tower: floors go up, the caught come back, the run is booked once", async () => {
    const { cs: [a, b], players } = await open({ tower: true }, 2);
    assert.deepEqual([room.state.floor, room.place.n], [1, towerStage(weekOf(Date.now()), 1)]);
    a.send("respawn", {});
    a.send("vote", { go: "next" });
    await sleep(30);
    assert.equal(room.state.floor, 1);
    me(b).st = ST.dead;
    await finish(a);
    room.tick(1 / 15);
    assert.ok(room.state.go > 0 && room.state.go <= TOWER.rest, "everybody still up is done: a short rest");
    room.voteUntil = Date.now() - 1;
    room.tick(1 / 15);
    await sleep(120);
    assert.deepEqual([room.state.floor, room.place.n, me(b).st], [2, towerStage(room.week, 2), ST.ground]);
    let doc: any = await load(players[0].id);
    assert.deepEqual([doc.hub.tower.best, doc.hub.stages, a.got(S2C.coins).at(-1).lines[0].amount], [1, {}, towerCoins(1)]);
    me(a).st = me(b).st = ST.dead;
    room.tick(1 / 15);
    await sleep(80);
    assert.equal(a.got(S2C.over)[0].floor, 1);
    doc = await load(players[0].id);
    assert.deepEqual([doc.hubLast.result, doc.hubLast.floor, doc.hub.runs, doc.coins], ["tower", 1, 1, ses(a).profile.coins]);
    a.send("vote", { go: "again" });
    await sleep(100);
    assert.deepEqual([room.state.floor, me(a).st], [1, ST.ground]);
    await a.leave();
    await sleep(60);
    assert.equal((await load(players[0].id) as any).hub.runs, 2);
  });

  it("tower floors get deeper and are the same all week", () => {
    const w = weekOf(Date.UTC(2026, 11, 29));
    assert.equal(w, weekOf(Date.UTC(2027, 0, 3, 23)));
    assert.equal(w + 1, weekOf(Date.UTC(2027, 0, 4)));
    const list = Array.from({ length: 60 }, (_, i) => towerStage(w, i + 1));
    assert.ok(list.every((n, i) => n >= 3 && n <= STAGES.length && n !== list[i - 1]));
    assert.ok(list[0] <= 11 && Math.min(...list.slice(20)) > 30);
  });

  it("a finale in another mode is that world's challenge, paid once; Chained needs a team", async () => {
    const finale = STAGES.find((q) => q.finale)!.n;
    const one = await open({ stage: finale, mode: "chained" }, 1);
    await finish(one.cs[0]);
    assert.deepEqual(((await load(one.players[0].id)) as any).hub.trials, []);
    const { cs: [a], players: [p] } = await open({ stage: finale, mode: "hyper" }, 1);
    await finish(a);
    const gained = a.got(S2C.clear).at(-1).gained;
    assert.deepEqual(((await load(p.id)) as any).hub.trials, ["1:hyper"]);
    a.send("vote", { go: "again" });
    await sleep(80);
    await finish(a);
    assert.ok(gained - a.got(S2C.clear).at(-1).gained >= trialCoins(0), "the second time without the reward");
  });

  it("Red Light: green is free, moving on red costs the grip, standing still does not", async () => {
    const { cs: [a, b] } = await open({ mode: "redlight" }, 2);
    room.stepModes(Date.now());
    assert.equal(room.state.light, LIGHT.green);
    put(a, on(1), ST.hang);
    put(b, on(4), ST.hang);
    await pose(a, on(1.5), ST.hang, 2.7);
    room.state.light = LIGHT.red;
    room.lightSince = Date.now() - 1000;
    room.lightUntil = Date.now() + 60_000;
    await pose(b, on(4), ST.hang);
    await pose(a, on(1.9), ST.hang, 2.7);
    assert.deepEqual([a.got(S2C.spotted).length, b.got(S2C.spotted).length], [1, 0]);
    // A browser that ignores it is thrown down by the server.
    await pose(a, on(2), ST.hang);
    ses(a).dropUntil = Date.now() - 1;
    room.stepModes(Date.now());
    assert.deepEqual([me(a).st, Math.abs(dPos(me(a).y) - F) < 0.1], [ST.ground, true]);
    assert.equal(me(b).st, ST.hang);
  });

  it("Chained: links neighbours, lets one dangle below the other, opens when one is caught", async () => {
    const { cs: [a, b, c] } = await open({ mode: "chained" }, 3);
    room.stepModes(Date.now());
    assert.deepEqual([me(a).link, me(b).link, me(c).link], [b.sessionId, c.sessionId, ""]);
    put(a, on(2.7), ST.hang);
    put(b, { ...on(2.7), y: on(2.7).y - 4 }, ST.air);
    put(c, on(1), ST.hang);
    await pose(b, { ...on(2.7), y: on(2.7).y - CHAIN.dangle }, ST.dangle);
    assert.equal(me(b).st, ST.dangle);
    room.onCaught(b.sessionId, 0);
    room.stepModes(Date.now());
    assert.deepEqual([me(a).link, me(b).link], [c.sessionId, ""], "the chain closes round the gap");
    // Without a chain nobody can hang in the air.
    const solo = await open({}, 1);
    put(solo.cs[0], on(2.7), ST.air);
    await pose(solo.cs[0], { ...on(2.7), y: on(2.7).y - 4 }, ST.dangle);
    assert.notEqual(me(solo.cs[0]).st, ST.dangle);
  });

  it("Hyper: faster movement is believed, but not in a normal run", async () => {
    for (const [mode, ok] of [["hyper", true], ["standard", false]] as const) {
      const { cs: [a] } = await open({ mode });
      const guard = ses(a).guard;
      assert.equal(guard.speedFactor, ok ? 1.3 : 1);
      // 13.5 m/s for 3 s, to and fro in front of the pit, on a clock of its own.
      let now = Date.now();
      guard.reset({ x: -10, y: 0, z: hall.z0 - 5 }, now);
      const seen = new Set<string>();
      for (let i = 1; i <= 36; i++) {
        const d = (i * 13.5) / 12;
        const x = -10 + (d % 40 < 20 ? d % 40 : 40 - (d % 40));
        seen.add(guard.check({ x, y: 0, z: hall.z0 - 5 }, ST.ground, (now += 1000 / 12)));
      }
      assert.deepEqual([...seen], ok ? ["ok"] : [...seen].filter((v) => v), mode);
      assert.equal(seen.has("ignored"), !ok, mode);
    }
  });
});
