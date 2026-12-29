import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Collection } from "mongodb";

import { getPlayers, getTimes } from "../db.js";
import { TOWER, TRIAL_MODES, trialCoins, trialId, weekOf } from "../shared/tower.js";
import { STAGE_COINS, cleared, countStars, highestCleared, stageOf, totalStars } from "../shared/stages.js";
import { Profile } from "../profile.js";
import { BOARD_REFRESH, BOARD_ROWS, DIFFICULTIES, blankSave, byId, escapeCoins, applied, SEASON } from "./shared/config.js";
import { DEV } from "./env.js";

// The hub's part of a player's save lives in the same document as the run progress (db.ts), so
// Coins are one number everywhere. Every change is one conditional database update: it only
// lands when nobody changed the save meanwhile and the Coins are really there, so two servers,
// two tabs or a double click can never spend twice.
export type Save = ReturnType<typeof blankSave> & { tools: Record<string, number>; upgrades: Record<string, number>; escapes: Record<string, number>; stages: Record<string, StageSave>; styles: string[]; trials: string[] };
export interface StageSave { s: number; b?: number; n: number } // stars (bits), best time in a standard run (ms), clears
export interface HubDoc {
  _id: string;
  username?: string;
  coins?: number;
  hub?: Save;
  hubRev?: number;
  hubEscapes?: number; // board fields
  hubSecs?: number;
  hubStage?: number; // highest stage cleared
  hubStars?: number;
  hubTower?: number; // highest floor in week hubTowerWeek
  hubTowerWeek?: number;
  hubBest?: Record<string, number>; // stage 1, by difficulty and mode
  hubLast?: RunResult | null; // shown when the player is back in the hub
  runs?: number;
  rescues?: number;
  areas?: number;
  caught?: number;
}
export interface RunResult {
  result: "escaped" | "caught" | "left" | "tower";
  floor?: number; // tower
  trial?: number; // coins of a world challenge won in this run
  map: string;
  stage: number;
  stars: number; // bits earned in this run
  had: number; // bits before it
  mode: string;
  difficulty: string;
  monsters: number;
  coins: number; // everything earned in the run
  ms: number; // escape time, 0 = did not escape
  best: boolean;
}

// --- Saves in memory: guests, and local development without a database ---------------------------
const memory = new Map<string, HubDoc>();
const DEV_FILE = join(tmpdir(), "hang-or-fall-hub-dev.json");
if (DEV && existsSync(DEV_FILE) && !process.env.HUB_NO_DEV_FILE) {
  try {
    for (const d of JSON.parse(readFileSync(DEV_FILE, "utf8"))) memory.set(d._id, d);
  } catch {
    // A broken file: start empty.
  }
}
let devTimer: ReturnType<typeof setTimeout> | null = null;
function keepDevFile() {
  if (!DEV || devTimer || process.env.HUB_NO_DEV_FILE) return;
  devTimer = setTimeout(() => {
    devTimer = null;
    writeFileSync(DEV_FILE, JSON.stringify([...memory.values()].filter((d) => d._id.startsWith("dev:"))));
  }, 300);
  devTimer.unref();
}
export const __clearMemoryForTest = () => memory.clear();

const db = (id: string) => (id.startsWith("dev:") || id.startsWith("guest:") ? null : (getPlayers() as unknown as Collection<HubDoc> | null));
const memDoc = (id: string) => memory.get(id) ?? memory.set(id, { _id: id }).get(id)!;

// Fills in whatever an older save does not have yet.
function complete(raw?: Partial<Save>): Save {
  const s = { ...blankSave(), ...structuredClone(raw ?? {}) } as Save;
  s.stages = { ...s.stages };
  s.trials = [...(s.trials ?? [])];
  s.tower = { ...blankSave().tower, ...s.tower };
  s.styles = [...(s.styles ?? [])];
  s.wear = { ...blankSave().wear, ...s.wear };
  s.escapes = { ...blankSave().escapes, ...s.escapes };
  if (s.season !== SEASON.id) Object.assign(s, { season: SEASON.id, xp: 0, tier: 0 });
  return s;
}
const view = (doc: HubDoc | null, id: string): HubDoc & { hub: Save } => ({ ...(doc ?? { _id: id }), _id: id, coins: doc?.coins ?? 0, hub: complete(doc?.hub) });

export async function load(id: string) {
  const c = db(id);
  return view(c ? await c.findOne({ _id: id }) : memDoc(id), id);
}

// First visit of a verified account: moves a guest's progress over (same rules as in the runs).
export async function claim(id: string, name: string, carriedFrom: string[]) {
  const c = db(id);
  if (c) await new Profile().load(id, name, carriedFrom);
  if (c) await c.updateOne({ _id: id }, { $set: { username: name }, $setOnInsert: { createdAt: new Date() } as any }, { upsert: true });
  else memDoc(id).username = name;
}

export interface Change {
  coins?: number; // + earned, - spent
  set?: Partial<HubDoc>;
}
// `fn` gets a copy of the save, changes it and says what it costs, or returns a reason not to.
export async function update(id: string, fn: (save: Save, doc: HubDoc) => Change | string): Promise<{ ok: boolean; reason: string; doc: HubDoc & { hub: Save } }> {
  const c = db(id);
  for (let attempt = 0; attempt < 5; attempt++) {
    const doc = await load(id);
    const save = structuredClone(doc.hub);
    const change = fn(save, doc);
    if (typeof change === "string") return { ok: false, reason: change, doc };
    const coins = change.coins ?? 0;
    if (doc.coins! + coins < 0) return { ok: false, reason: "coins", doc };
    const rev = doc.hubRev ?? 0;
    if (!c) {
      const m = memDoc(id);
      if ((m.hubRev ?? 0) !== rev || (m.coins ?? 0) + coins < 0) continue;
      Object.assign(m, change.set, { hub: save, hubRev: rev + 1, coins: (m.coins ?? 0) + coins });
      keepDevFile();
      return { ok: true, reason: "", doc: view(structuredClone(m), id) };
    }
    const filter: any = { _id: id, hubRev: rev ? rev : { $in: [null, 0] } };
    if (coins < 0) filter.coins = { $gte: -coins };
    const done = await c.findOneAndUpdate(filter, { $set: { ...change.set, hub: save, updatedAt: new Date() } as any, $inc: { hubRev: 1, coins } }, { returnDocument: "after" });
    if (done) return { ok: true, reason: "", doc: view(done as HubDoc, id) };
    if (!doc.hub || !(await c.countDocuments({ _id: id }, { limit: 1 }))) await c.updateOne({ _id: id }, { $setOnInsert: { coins: 0 } }, { upsert: true });
  }
  return { ok: false, reason: "busy", doc: await load(id) };
}

const secondsXp = (secs: number) => (secs / 60) * SEASON.xp.minute;
export const addTime = (id: string, secs: number) =>
  update(id, (save, doc) => {
    if (Date.now() < SEASON.ends) save.xp = Math.round((save.xp + secondsXp(secs)) * 10) / 10;
    return { set: { hubSecs: (doc.hubSecs ?? 0) + Math.round(secs) } };
  });

// A run is over: progress, unlocks, coins and best times. Called by the run bridge only, never
// from a client message. `paid` = coins the game already gave on the way.
export async function finishRun(id: string, run: { map: string; stage: number; mode: string; difficulty: string; monsters: number }, r: { size?: number; stars: number; escaped: boolean; result: RunResult["result"]; ms: number; paid: number; secs: number }, multiply = (n: number) => n) {
  let gained = 0;
  let best = false;
  let had = 0;
  let trial = 0;
  const out = await update(id, (save, doc) => {
    const ok = applied(run);
    const set: Partial<HubDoc> = { hubSecs: (doc.hubSecs ?? 0) + Math.round(r.secs) };
    gained = 0;
    best = false;
    save.runs++;
    if (Date.now() < SEASON.ends) save.xp = Math.round((save.xp + secondsXp(r.secs)) * 10) / 10;
    const old = save.stages[run.stage];
    had = old?.s ?? 0;
    if (r.escaped) {
      const first = !cleared(save, run.stage);
      const d = byId(DIFFICULTIES, run.difficulty);
      save.escapes[run.difficulty] = (save.escapes[run.difficulty] ?? 0) + 1;
      set.hubEscapes = (doc.hubEscapes ?? 0) + 1;
      const now = had | r.stars;
      gained = multiply(escapeCoins(run, save, first) + STAGE_COINS.star * (countStars(now) - countStars(had)));
      // A finale in another mode: that world's challenge, once. Chained counts from two players on.
      const q = stageOf(run.stage)!;
      trial = 0;
      if (q.finale && TRIAL_MODES.includes(run.mode) && (run.mode !== "chained" || (r.size ?? 1) > 1) && !save.trials.includes(trialId(q.world, run.mode))) {
        save.trials.push(trialId(q.world, run.mode));
        trial = multiply(trialCoins(q.world));
        gained += trial;
      }
      const std = run.mode === "standard" && r.ms > 0;
      if (std && !((old?.b ?? Infinity) <= r.ms)) best = true;
      save.stages[run.stage] = { s: now, n: (old?.n ?? 0) + 1, ...((best || old?.b) && { b: best ? Math.round(r.ms) : old!.b }) };
      set.hubStage = highestCleared(save);
      set.hubStars = totalStars(save);
      if (Date.now() < SEASON.ends) save.xp += Math.round(SEASON.xp.escape * (ok.difficulty ? d.coins : 1));
      const key = `${run.difficulty}_${run.mode}`;
      if (run.stage === 1 && r.ms > 0 && !((doc.hubBest?.[key] ?? Infinity) <= r.ms)) {
        set.hubBest = { ...doc.hubBest, [key]: Math.round(r.ms) };
      }
    }
    set.hubLast = { result: r.result, map: run.map, stage: run.stage, stars: r.stars, had, mode: run.mode, difficulty: run.difficulty, monsters: run.monsters, coins: r.paid + gained, ...(trial && { trial }), ms: r.escaped ? Math.round(r.ms) : 0, best };
    return { coins: gained, set };
  });
  if (out.ok && best) await saveTime(id, run.stage, r.ms, out.doc.username ?? "Player").catch((e) => console.warn("[hub] time not saved", e));
  return { ...out, gained, best, had, trial };
}
// The tower: each floor is written at once, so nothing is lost when somebody's phone dies.
export async function towerFloor(id: string, floor: number, now = Date.now()) {
  let isBest = false;
  const out = await update(id, (save) => {
    const week = weekOf(now);
    if (save.tower.week !== week) save.tower = { ...save.tower, week, best: 0 };
    isBest = floor > save.tower.best;
    save.tower.best = Math.max(save.tower.best, floor);
    save.tower.all = Math.max(save.tower.all, floor);
    if (Date.now() < SEASON.ends) save.xp += TOWER.xp;
    return { set: { hubTower: save.tower.best, hubTowerWeek: week } };
  });
  return { ...out, isBest };
}
export const towerOver = (id: string, floor: number, coins: number, secs: number, run: { difficulty: string; monsters: number }) =>
  update(id, (save, doc) => {
    save.runs++;
    return { set: { hubSecs: (doc.hubSecs ?? 0) + Math.round(secs), hubLast: { result: "tower", floor, map: "", stage: 1, stars: 0, had: 0, mode: "standard", difficulty: run.difficulty, monsters: run.monsters, coins, ms: 0, best: floor > 0 && floor >= save.tower.best } } };
  });
export const markSeen = (id: string) => update(id, () => ({ set: { hubLast: null } }));

// --- Boards: the real saves, read at most every half minute per server --------------------------------
export type Row = [name: string, value: number];
export interface Boards { played: Row[]; escapes: Row[]; stages: Row[]; stars: Row[]; tower: Row[] }
let cached: { at: number; data: Boards } | null = null;
let indexed = false;
async function top(field: string, dir: 1 | -1, only: Partial<HubDoc> = {}): Promise<Row[]> {
  const read = (d: HubDoc) => field.split(".").reduce<any>((o, k) => o?.[k], d) as number;
  const c = getPlayers() as unknown as Collection<HubDoc> | null;
  const list = c
    ? await c.find({ [field]: { $gt: 0 }, ...only, movedTo: { $exists: false } } as any, { projection: { username: 1, [field]: 1 } }).sort({ [field]: dir }).limit(BOARD_ROWS).toArray()
    : [...memory.values()].filter((d) => d._id.startsWith("dev:") && read(d) > 0 && Object.entries(only).every(([k, v]) => (d as any)[k] === v)).sort((a, b) => (read(a) - read(b)) * dir).slice(0, BOARD_ROWS);
  return list.map((d) => [d.username || "Player", read(d as HubDoc)]);
}
export async function boards(fresh = false): Promise<Boards> {
  if (!fresh && cached && Date.now() - cached.at < BOARD_REFRESH * 1000) return cached.data;
  const c = getPlayers();
  if (c && !indexed) {
    indexed = true;
    for (const f of ["hubSecs", "hubEscapes", "hubStage", "hubStars", "hubTower"]) void (c as any).createIndex({ [f]: 1 }, { sparse: true }).catch(() => {});
  }
  const [played, escapes, stages, stars] = await Promise.all(["hubSecs", "hubEscapes", "hubStage", "hubStars"].map((f) => top(f, -1)));
  const tower = await top("hubTower", -1, { hubTowerWeek: weekOf(Date.now()) });
  cached = { at: Date.now(), data: { played, escapes, stages, stars, tower } };
  return cached.data;
}

// --- Best times of one stage ----------------------------------------------------------------------------
async function saveTime(id: string, stage: number, ms: number, name: string) {
  if (!db(id)) return; // guests and development saves: read from memory below
  await getTimes()?.updateOne({ _id: `${stage}:${id}` }, { $min: { ms: Math.round(ms) }, $set: { stage, player: id, name } }, { upsert: true });
}
const timeCache = new Map<number, { at: number; rows: Row[] }>();
export async function times(stage: number, fresh = false): Promise<Row[]> {
  const old = timeCache.get(stage);
  if (!fresh && old && Date.now() - old.at < BOARD_REFRESH * 1000) return old.rows;
  const c = getTimes();
  const rows: Row[] = c
    ? (await c.find({ stage }).sort({ ms: 1 }).limit(BOARD_ROWS).toArray()).map((d): Row => [d.name || "Player", d.ms])
    : [...memory.values()].filter((d) => d._id.startsWith("dev:") && d.hub?.stages?.[stage]?.b).map((d): Row => [d.username || "Player", d.hub!.stages[stage].b!]).sort((a, b) => a[1] - b[1]).slice(0, BOARD_ROWS);
  timeCache.set(stage, { at: Date.now(), rows });
  return rows;
}
