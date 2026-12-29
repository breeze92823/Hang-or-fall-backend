import assert from "assert";
import { readFileSync, readdirSync } from "node:fs";
import type { ColyseusTestServer } from "@colyseus/testing";

import type appConfig from "../src/app.config.js";
import { __setBloxityForTest } from "../src/bloxity.js";
import { __setPlayersForTest } from "../src/db.js";
import { buy, wear, setLoadout } from "../src/hub/economy.js";
import type { HubRoom } from "../src/hub/HubRoom.js";
import { endRun, openRun } from "../src/hub/runs.js";
import { STYLES, STYLE_KINDS, HUB_ROOM, PARTY, blankSave, cleanSettings, difficultyUnlocked, escapeCoins, modeUnlocked } from "../src/hub/shared/config.js";
import { PADS } from "../src/hub/shared/layout.js";
import { H2S, PAD, S2H } from "../src/hub/shared/protocol.js";
import { addTime, boards, finishRun, load, update } from "../src/hub/store.js";
import { packPose } from "../src/shared/protocol.js";
import { matchMaker } from "colyseus";
import { sleep } from "./fakePlayers.js";
import { testServer } from "./server.js";

// The Mongo calls the hub store makes, in memory, with Mongo's matching rules.
function fakeDb() {
  const docs = new Map<string, any>();
  const get = (d: any, k: string) => k.split(".").reduce((o, x) => o?.[x], d);
  const ok = (d: any, f: any) => Object.entries(f).every(([k, v]: any) => {
    const x = get(d, k);
    if (v && typeof v === "object") return ("$in" in v ? v.$in.some((q: any) => (q === null ? x == null : q === x)) : true) && ("$gte" in v ? x >= v.$gte : true) && ("$gt" in v ? x > v.$gt : true) && ("$exists" in v ? (x !== undefined) === v.$exists : true);
    return x === v;
  });
  const apply = (d: any, u: any) => {
    Object.assign(d, structuredClone(u.$set ?? {}));
    for (const [k, v] of Object.entries(u.$inc ?? {})) d[k] = (d[k] ?? 0) + (v as number);
  };
  const c = {
    docs,
    findOne: async (f: any) => { await sleep(1); const d = docs.get(f._id); return d ? structuredClone(d) : null; },
    findOneAndUpdate: async (f: any, u: any, o: any = {}) => { const d = docs.get(f._id); if (!d || !ok(d, f)) return null; const b = structuredClone(d); apply(d, u); return o.returnDocument === "after" ? structuredClone(d) : b; },
    updateOne: async (f: any, u: any, o: any = {}) => { let d = docs.get(f._id); if (!d) { if (!o.upsert) return; d = { _id: f._id, ...u.$setOnInsert }; docs.set(f._id, d); } apply(d, u); },
    countDocuments: async (f: any) => [...docs.values()].filter((d) => ok(d, f)).length,
    createIndex: async () => "",
    find: (f: any) => { let l = [...docs.values()].filter((d) => ok(d, f)); const q: any = { sort: (s: any) => { const [k, dir]: any = Object.entries(s)[0]; l.sort((a, b) => (get(a, k) - get(b, k)) * dir); return q; }, limit: (n: number) => { l = l.slice(0, n); return q; }, toArray: async () => structuredClone(l) }; return q; },
  };
  return c as any;
}

describe("hub", () => {
  it("shares its config with the client", () => {
    const a = new URL("../src/hub/shared/", import.meta.url);
    const b = new URL("../../Hang-or-fall/src/hub/shared/", import.meta.url);
    let names: string[];
    try { names = readdirSync(b); } catch { return; } // the client is not checked out here (CI)
    for (const f of names) assert.equal(readFileSync(new URL(f, a), "utf8"), readFileSync(new URL(f, b), "utf8"), `${f}: run npm run sync:hub`);
  });

  describe("economy", () => {
    it("sells every tool, refill and upgrade by the rules", () => {
      const s: any = blankSave();
      assert.equal(buy(s, "upgrade", "battery", 0), "locked");
      assert.equal(buy(s, "refill", "toy", 0), "locked");
      assert.deepEqual(buy(s, "tool", "toy", 0), { coins: -300 });
      assert.equal(s.tools.toy, 3);
      assert.deepEqual(s.loadout, ["pebbles", "toy"]);
      assert.equal(buy(s, "tool", "toy", 0), "owned");
      assert.deepEqual(buy(s, "upgrade", "battery", 0), { coins: -150 });
      assert.equal(buy(s, "upgrade", "battery", 0), "stale", "a double click never buys two levels");
      assert.deepEqual(buy(s, "upgrade", "battery", 1), { coins: -400 });
      assert.deepEqual(buy(s, "upgrade", "battery", 2), { coins: -900 });
      assert.equal(buy(s, "upgrade", "battery", 3), "max");
      assert.deepEqual(buy(s, "refill", "pebbles", 1), { coins: -25 });
      assert.equal(s.tools.pebbles, 10);
      assert.equal(buy(s, "refill", "rope", 0), "unknown");
      assert.equal(buy(s, "tool", "__proto__", 0), "unknown");
      assert.deepEqual(buy(s, "shop", "slot4", 0), { coins: -1200 });
      assert.equal(buy(s, "shop", "slot4", 0), "owned");
    });
    it("checks the loadout", () => {
      const s: any = blankSave();
      assert.equal(setLoadout(s, ["horn"]), "locked");
      assert.equal(setLoadout(s, ["pebbles", "pebbles"]), "locked");
      s.tools = { pebbles: 1, bottles: 1, toy: 1, horn: 1 };
      assert.equal(setLoadout(s, ["pebbles", "bottles", "toy", "horn"]), "full");
      s.slots = 4;
      assert.deepEqual(setLoadout(s, ["pebbles", "bottles", "toy", "horn"]), {});
    });
    it("gives one gift a day and restarts a missed streak", () => {
      const s: any = blankSave();
      const D = 86_400_000;
      assert.deepEqual(buy(s, "gift", "", 0, 100 * D), { coins: 25 });
      assert.equal(buy(s, "gift", "", 0, 100 * D + 5), "claimed");
      assert.deepEqual(buy(s, "gift", "", 0, 101 * D), { coins: 35 });
      assert.deepEqual(buy(s, "gift", "", 0, 104 * D), { coins: 25 });
    });
    it("styles cost coins, only once, and only owned ones can be worn", () => {
      const s: any = blankSave();
      assert.equal(wear(s, "grip", "grip-gold"), "locked");
      assert.deepEqual(buy(s, "style", "grip-gold", 0), { coins: -2200 });
      assert.equal(s.wear.grip, "grip-gold");
      assert.equal(buy(s, "style", "grip-gold", 0), "owned");
      assert.equal(wear(s, "rope", "grip-gold"), "locked");
      assert.equal(wear(s, "toString", ""), "unknown");
      assert.deepEqual(wear(s, "grip", ""), {});
      assert.equal(s.wear.grip, "");
      assert.ok(STYLES.every((q: any) => q.price > 0 && q.kind in STYLE_KINDS));
    });
    it("cleans party settings and unlocks modes and Hard", () => {
      const s: any = blankSave();
      assert.deepEqual(cleanSettings({ map: "x", mode: "hyper", difficulty: "hard", size: 99, monsters: 0, stage: 77 }, s), { stage: 1, map: "pillars", mode: "standard", difficulty: "easy", size: 6, monsters: 1, tower: false });
      assert.equal(cleanSettings({ tower: true }, s).tower, false, "opens after stage 2-6");
      assert.equal(cleanSettings({ tower: true, mode: "hyper" }, { ...s, stages: { 12: { s: 1, n: 1 } } }).tower, true);
      assert.equal(cleanSettings({ stage: 2 }, s).stage, 1, "locked");
      s.stages[1] = { s: 1, n: 1 };
      assert.deepEqual([cleanSettings({ stage: 2 }, s).stage, cleanSettings({ stage: 1 }, s).stage, cleanSettings({}, s).stage], [2, 1, 2]);
      s.escapes.easy = 1;
      assert.ok(modeUnlocked(s, "hyper") && !difficultyUnlocked(s, "hard"));
      s.escapes.normal = 2;
      assert.ok(difficultyUnlocked(s, "hard"));
      assert.equal(cleanSettings({ difficulty: "hard", size: 2.5, monsters: 3 }, s).size, 4);
    });
    it("pays no bonus for what the game does not apply yet", () => {
      const s: any = blankSave();
      assert.equal(escapeCoins({ stage: 1, mode: "standard", difficulty: "nightmare", monsters: 9 }, s, true), 60);
      assert.equal(escapeCoins({ stage: 1, mode: "standard", difficulty: "easy", monsters: 3 }, s, true), 105);
      assert.equal(escapeCoins({ stage: 1, mode: "standard", difficulty: "easy", monsters: 1 }, s), 24, "a stage cleared before pays less");
      s.cash2 = true;
      assert.equal(escapeCoins({ stage: 1, mode: "standard", difficulty: "easy", monsters: 1 }, s, true), 120);
    });
  });

  describe("saves", () => {
    afterEach(() => __setPlayersForTest(null));
    it("never spends the same coins twice, even in parallel", async () => {
      const db = fakeDb();
      __setPlayersForTest(db);
      db.docs.set("a", { _id: "a", coins: 460 });
      const all = await Promise.all([0, 1, 2, 3].map(() => update("a", (s) => buy(s, "tool", "bottles", 0))));
      assert.equal(all.filter((r) => r.ok).length, 1);
      assert.equal(db.docs.get("a").coins, 310);
      assert.equal((await update("a", (s) => buy(s, "tool", "horn", 0))).reason, "coins");
      assert.equal((await load("a")).hub.tools.bottles, 3);
    });
    it("records escapes, best times and boards from real saves", async () => {
      const db = fakeDb();
      __setPlayersForTest(db);
      const run = (stage: number, o = {}) => ({ map: "pillars", stage, mode: "standard", difficulty: "easy", monsters: 1, ...o });
      const end = (ms: number, stars = 1) => ({ stars, escaped: true, result: "escaped" as const, ms, paid: 75, secs: 100 });
      for (const [id, ms] of [["a", 90000], ["b", 70000]] as const) {
        db.docs.set(id, { _id: id, username: id.toUpperCase(), coins: 0 });
        await finishRun(id, run(1), end(ms));
      }
      await finishRun("a", run(2, { mode: "hyper", difficulty: "hard", monsters: 3 }), end(1000, 5));
      const last = await finishRun("a", run(1), end(95000, 3));
      assert.deepEqual([last.best, last.had, last.gained], [false, 1, 24 + 15]);
      await addTime("b", 600);
      const b = await boards(true);
      assert.deepEqual(b.stages, [["A", 2], ["B", 1]]);
      assert.deepEqual(b.stars, [["A", 4], ["B", 1]]);
      assert.deepEqual(b.escapes[0], ["A", 3]);
      assert.deepEqual(b.played[0], ["B", 700]);
      const a = await load("a");
      assert.deepEqual(a.hub.stages, { 1: { s: 3, n: 2, b: 90000 }, 2: { s: 5, n: 1 } }, "best times come from standard runs");
      assert.equal(a.coins, 60 + 15 + 39 + escapeCoins({ stage: 2, mode: "hyper", difficulty: "hard", monsters: 3 }, blankSave() as any, true) + 30);
      assert.equal(a.hubLast?.coins, 75 + 39);
    });
  });

  describe("room", () => {
    let colyseus: ColyseusTestServer<typeof appConfig>;
    let room: HubRoom;
    let t = 0;
    before(async () => { process.env.HUB_NO_DEV_FILE = "1"; colyseus = await testServer(); });
    beforeEach(async () => {
      await colyseus.cleanup();
      __setBloxityForTest({ verifyToken: async (k) => (typeof k === "string" && k.startsWith("ok:") ? { id: k.slice(3), name: `N-${k.slice(3)}`, carriedFrom: [] } : { id: "", name: "", carriedFrom: [] }) });
      room = (await colyseus.createRoom(HUB_ROOM, {})) as unknown as HubRoom;
      room.clock.clear(); // the tests drive the clock
    });
    afterEach(() => __setPlayersForTest(null));
    const join = async (options: any = {}) => {
      const c: any = await colyseus.connectTo(room as any, options);
      c.log = [] as [string, any][];
      c.onMessage("*", (type: string, m: any) => c.log.push([type, m]));
      c.got = (type: string) => c.log.filter(([x]: any) => x === type).map(([, m]: any) => m);
      await sleep(40);
      return c;
    };
    const step = async (c: any, x: number, z: number) => {
      Object.assign(room.sessions.get(c.sessionId)!, { budget: 99 });
      const s = room.sessions.get(c.sessionId)!;
      s.at = Date.now() + 1e6; // keeps the big budget for this one step
      Object.defineProperty(s, "budget", { value: 99, writable: true });
      const p = room.state.players.get(c.sessionId)!;
      p.x = Math.round(x * 50);
      p.z = Math.round(z * 50);
      s.budget = 5;
      s.at = Date.now();
      c.send(H2S.pose, packPose({ x, y: 0, z } as any, 0, 0, 0, (t += 80)));
      await sleep(25);
    };
    const P = 4; // a party pad
    const on = (c: any, i = P) => step(c, PADS[i].x0 + 3, PADS[i].z);
    const off = (c: any) => step(c, 0, 0);
    const pad = (i = P) => room.state.pads[i]!;
    const later = (s: number) => room.pads.tick(Date.now() + s * 1000);

    it("reserves a pad for the first of two players and joins the second when it opens", async () => {
      const [a, b] = [await join({ name: "A" }), await join({ name: "B" })];
      await Promise.all([on(a), on(b)]);
      assert.equal(pad().st, PAD.creating);
      const [host, guest] = pad().host === a.sessionId ? [a, b] : [b, a];
      assert.equal(host.got(S2H.create).length, 1);
      assert.equal(guest.got(S2H.create).length, 0);
      guest.send(H2S.create, { size: 6 });
      await sleep(20);
      assert.equal(pad().st, PAD.creating, "only the owner can create");
      host.send(H2S.create, { size: 3, difficulty: "normal", mode: "hyper", monsters: 2 });
      host.send(H2S.create, { size: 6 });
      await sleep(30);
      assert.equal(pad().st, PAD.waiting);
      assert.deepEqual([pad().size, pad().difficulty, pad().mode, pad().monsters, pad().members.length], [3, "normal", "standard", 2, 2]);
      assert.equal(guest.got(S2H.create).length, 0);
    });
    it("frees the pad on cancel, walking off and disconnect, and needs a new step in", async () => {
      const a = await join();
      await on(a);
      a.send(H2S.cancel);
      await sleep(20);
      assert.equal(pad().st, PAD.empty);
      await on(a);
      assert.equal(pad().st, PAD.empty, "still standing there: stays closed");
      await off(a);
      await on(a);
      assert.equal(pad().st, PAD.creating);
      await off(a);
      assert.equal(pad().st, PAD.empty);
      await on(a);
      await a.leave();
      await sleep(30);
      assert.equal(pad().st, PAD.empty);
    });
    it("creates by itself with the last draft", async () => {
      const a = await join();
      await on(a);
      a.send(H2S.draft, { size: 5, difficulty: "normal", monsters: 3 });
      await sleep(20);
      later(PARTY.createSeconds + 0.1);
      assert.deepEqual([pad().st, pad().size, pad().difficulty, pad().monsters], [PAD.waiting, 5, "normal", 3]);
    });
    it("hands the party to the next player, refuses a full one, empties when all leave", async () => {
      const [a, b, c] = [await join(), await join(), await join()];
      await on(a);
      a.send(H2S.create, { size: 2 });
      await sleep(20);
      a.send(H2S.leave);
      await sleep(20);
      assert.equal(pad().st, PAD.empty);
      await off(a);
      await on(a);
      a.send(H2S.create, { size: 2 });
      await sleep(20);
      await on(b);
      assert.equal(pad().st, PAD.starting, "full: starts at once");
      await on(c);
      assert.equal(pad().members.length, 2);
      assert.ok(c.got(S2H.notice).some((n: any) => /full/.test(n.text)));
      await off(a);
      assert.equal(pad().host, b.sessionId);
      await off(c);
      await on(c);
      assert.equal(pad().members.length, 2, "joining during the countdown");
      await off(b);
      await off(c);
      assert.equal(pad().st, PAD.empty);
    });
    it("sends the whole party into one private hall with loadout and upgrades", async () => {
      const db = fakeDb();
      __setPlayersForTest(db);
      const s: any = blankSave();
      s.upgrades = { range: 2 };
      db.docs.set("u1", { _id: "u1", coins: 5, hub: s });
      const [a, b] = [await join({ token: "ok:u1" }), await join({ token: "ok:u2" })];
      await on(a);
      a.send(H2S.create, { size: 4, monsters: 2 });
      await sleep(20);
      await on(b);
      b.send(H2S.start);
      await sleep(20);
      assert.equal(pad().st, PAD.waiting, "only the host may start");
      a.send(H2S.start);
      await sleep(20);
      assert.equal(pad().st, PAD.starting);
      later(PARTY.startSeconds + 0.1);
      await sleep(80);
      const [x] = a.got(S2H.launch);
      const [y] = b.got(S2H.launch);
      assert.ok(x && y);
      assert.equal(x.roomId, y.roomId);
      assert.deepEqual([x.run.monsters, x.run.partySize, x.run.host, x.run.kind, x.run.me, y.run.me], [2, 2, "N-u1", "party", 0, 1]);
      assert.deepEqual(x.run.players[0].upgrades, { range: 2 });
      assert.ok(!JSON.stringify(x).includes('"u1"'), "no account ids in the browser");
      const hall: any = matchMaker.getLocalRoomById(x.roomId);
      assert.equal(hall.maxClients, 4, 'seats are the limit; the rest is for reconnecting');
      assert.equal((await matchMaker.query({ roomId: x.roomId }))[0].private, true);
      const g1 = await colyseus.sdk.joinById(x.roomId, { token: "ok:u1", seat: x.run.seat });
      const g2 = await colyseus.sdk.joinById(x.roomId, { token: "ok:u2", seat: y.run.seat });
      await assert.rejects(colyseus.sdk.joinById(x.roomId, {}));
      // The hall room reports an escape itself.
      await sleep(250);
      const h = hall.sessions.get(g1.sessionId);
      assert.ok(await hall.endAttempt(h, "escaped", 65_000));
      const doc = await load("u1");
      assert.equal(doc.hub.escapes.easy, 1);
      assert.equal(doc.hubLast?.result, "escaped");
      assert.ok(Math.abs(doc.hubLast!.ms - 65_000) < 400);
      await g2.leave();
      await sleep(250);
      assert.equal((await load("u2")).hubLast?.result, "left");
      await g1.leave();
    });
    it("solo counts down three seconds and stops when you step out", async () => {
      const a = await join();
      await on(a, 0);
      assert.deepEqual([pad(0).st, pad(0).left], [PAD.starting, 3]);
      await off(a);
      assert.equal(pad(0).st, PAD.empty);
      await on(a, 0);
      later(3.1);
      await sleep(60);
      assert.equal(a.got(S2H.launch)[0].run.kind, "solo");
    });
    it("keeps the party together when the run cannot open", async () => {
      const a = await join();
      await on(a);
      a.send(H2S.create, { size: 2 });
      await sleep(20);
      (room.pads as any).hooks.launch = async () => { throw new Error("test"); };
      a.send(H2S.start);
      await sleep(20);
      later(4);
      await sleep(20);
      assert.equal(pad().st, PAD.waiting);
      assert.equal(pad().members.length, 1);
      assert.ok(a.got(S2H.notice).some((n: any) => /could not start/.test(n.text)));
    });
    it("rejects impossible positions", async () => {
      const a = await join();
      const p = room.state.players.get(a.sessionId)!;
      const x0 = p.x;
      a.send(H2S.pose, packPose({ x: 8, y: 0, z: -18 } as any, 0, 0, 0, 5));
      a.send(H2S.pose, packPose({ x: 60, y: 0, z: 0 } as any, 0, 0, 0, 6));
      await sleep(30);
      assert.equal(p.x, x0);
      assert.equal(a.got(S2H.fix).length, 2);
    });
    it("puts the 11th player in another room", async () => {
      const all = [];
      for (let i = 0; i < 11; i++) all.push(await colyseus.sdk.joinOrCreate(HUB_ROOM, {}));
      const count = new Map<string, number>();
      for (const c of all) count.set(c.roomId, (count.get(c.roomId) ?? 0) + 1);
      assert.deepEqual([...count.values()].sort((x, y) => y - x), [10, 1]);
    });
    it("ignores results for unknown runs", async () => {
      assert.equal(await endRun("nope", "u1", { stage: 1, stars: 1, result: "escaped", ms: 1, coins: 0, seconds: 1 }), null);
      void openRun;
    });
  });
});
