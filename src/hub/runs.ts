import { matchMaker } from "colyseus";

import { reward } from "../bloxity.js";
import { MAZES } from "../shared/mazes.js";
import { ROOM_NAME } from "../shared/rules.js";
import { DIFFICULTIES, byId } from "./shared/config.js";
import { DEV } from "./env.js";
import { reportRun } from "./report.js";
import { finishRun, type RunResult } from "./store.js";

// THE HUB <-> GAME INTERFACE, SERVER SIDE. (Client side: Hang-or-fall/src/hub/interface.js.)
//
// Hub to game: openRun() creates one private `hall` room per party. The settings are the room's
// create options: `onCreate(options)` gets { run: RunConfig }; they are also `room.metadata.run`.
// Every member joins that room by id, so a party is always in one session.
//
// Game to hub: HallRoom calls endRun(runId, player, report) for every escape and every departure.
// watch() below did that from outside before; it only runs with GAME_REPORTS_RUNS = false.
export const GAME_REPORTS_RUNS = true;

export interface RunPlayer {
  seat?: string; // secret the hub gave this player's browser: proves who sits here (also for guests)
  id: string; // save id, verified by the server ("guest:..." and "dev:..." outside accounts)
  name: string;
  loadout: string[]; // tool ids, in slot order
  uses: Record<string, number>; // how many of each are left
  upgrades: Record<string, number>; // upgrade id -> level 0..3 (values: shared/config.js upgradeValue)
}
export interface RunConfig {
  runId: string;
  kind: "solo" | "party";
  map: string;
  mode: string;
  difficulty: string;
  monsters: number;
  partyId: string;
  partySize: number;
  host: string; // name
  players: RunPlayer[];
}
export interface RunReport {
  result: RunResult["result"];
  ms: number; // escape time, 0 when not escaped
  coins: number; // what the game already paid during the run
  seconds: number; // time spent in it
}

const runs = new Map<string, RunConfig>();

// The run a room was opened for. A browser can put anything into its join options, so only the id
// counts and the rest comes from here.
export const knownRun = (raw: any): RunConfig | null => (typeof raw?.runId === "string" ? runs.get(raw.runId) : null) ?? null;

// Its room is gone. Results still being written have a moment to finish.
export function closeRun(runId: string) {
  setTimeout(() => runs.delete(runId), 30_000).unref();
}

export async function openRun(run: RunConfig): Promise<string> {
  // Known before the room exists: HallRoom only accepts runs it finds here (knownRun).
  runs.set(run.runId, run);
  const listing = await matchMaker.createRoom(ROOM_NAME, { run }).catch((err) => {
    runs.delete(run.runId);
    throw err;
  });
  const room: any = matchMaker.getLocalRoomById(listing.roomId);
  if (!room) throw new Error("the run opened on another process");
  // Strangers cannot be matched into it and are refused without a seat (HallRoom.onAuth). The room
  // waits for its team by itself; twice the size leaves room for connections not yet known to be dead.
  room.maxClients = run.partySize * 2;
  await room.setPrivate(true);
  await room.setMetadata({ run: { runId: run.runId, map: run.map, mode: run.mode, difficulty: run.difficulty, monsters: run.monsters } });
  if (!GAME_REPORTS_RUNS) watch(room, run);
  return listing.roomId;
}

export async function endRun(runId: string, playerId: string, r: RunReport) {
  const run = runs.get(runId);
  const player = run?.players.find((p) => p.id === playerId);
  if (!run || !player) return null;
  const seconds = Math.max(0, Math.min(6 * 3600, Number(r.seconds) || 0));
  const out = await finishRun(playerId, run, { escaped: r.result === "escaped", result: r.result, ms: Number(r.ms) || 0, paid: Math.max(0, Math.round(Number(r.coins) || 0)), secs: seconds }, reward);
  if (out.ok) reportRun(playerId, out.doc, run, out.best ? r.ms : 0);
  else console.warn("[hub] run result not saved", playerId, out.reason);
  return out;
}

// STUB until the gameplay reports runs itself.
function watch(room: any, run: RunConfig) {
  interface Seen { player: RunPlayer | null; coins: number; start: number; done: boolean; last: number; caught: number; lastCaught: number }
  const seen = new Map<string, Seen>();
  const close = (s: Seen, result: RunResult["result"]) => {
    if (!s.player) return;
    void endRun(run.runId, s.player.id, { result, ms: 0, coins: s.last - s.coins, seconds: (Date.now() - s.start) / 1000 }).catch((e) => console.warn("[hub] endRun", e));
  };
  const timer = setInterval(() => {
    const sessions: Map<string, any> = room.sessions ?? new Map();
    for (const [sid, q] of sessions) {
      if (!q.profile?.loaded) continue;
      let s = seen.get(sid);
      if (!s) {
        // Accounts by verified id. Guests of the development server only have their name.
        const id = q.profile.id;
        const taken = new Set([...seen.values()].map((v) => v.player));
        const player = run.players.find((p) => p.id === id) ?? (DEV && !id ? run.players.find((p) => !taken.has(p) && p.name === room.state.players.get(sid)?.name) : null) ?? null;
        seen.set(sid, (s = { player, coins: q.profile.coins, start: Date.now(), done: false, last: q.profile.coins, caught: q.profile.doc?.caught ?? 0, lastCaught: q.profile.doc?.caught ?? 0 }));
      }
      s.last = q.profile.coins;
      s.lastCaught = q.profile.doc?.caught ?? 0;
      const out = (q.cleared?.size ?? 0) >= MAZES.length;
      if (out && !s.done) {
        s.done = true;
        const ms = Date.now() - q.runStart;
        if (s.player) void endRun(run.runId, s.player.id, { result: "escaped", ms, coins: s.last - s.coins, seconds: (Date.now() - s.start) / 1000 }).catch((e) => console.warn("[hub] endRun", e));
        s.coins = s.last;
        s.start = Date.now();
      } else if (!out && s.done) s.done = false; // started again in the same hall
    }
    for (const [sid, s] of seen) if (!sessions.has(sid)) {
      seen.delete(sid);
      if (!s.done) close(s, s.lastCaught > s.caught ? "caught" : "left");
    }
    if (matchMaker.getLocalRoomById(room.roomId) !== room && !sessions.size) {
      clearInterval(timer);
      runs.delete(run.runId);
    }
  }, 100);
  timer.unref();
}

// Development only: lets the stub run in the browser finish (interface.js, ?game=stub).
export async function endStubRun(id: string, raw: any) {
  if (!DEV || !byId(DIFFICULTIES, raw?.difficulty)) return null;
  const run: RunConfig = { runId: `stub:${id}:${Date.now()}`, kind: "solo", map: String(raw.map), mode: String(raw.mode), difficulty: String(raw.difficulty), monsters: Number(raw.monsters) || 1, partyId: "", partySize: 1, host: "", players: [{ id, name: "", loadout: [], uses: {}, upgrades: {} }] };
  runs.set(run.runId, run);
  const out = await endRun(run.runId, id, { result: raw.result === "escaped" ? "escaped" : "caught", ms: Number(raw.ms) || 0, coins: 0, seconds: 30 });
  runs.delete(run.runId);
  return out;
}
