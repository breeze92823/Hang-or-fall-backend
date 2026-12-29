import { boxity } from "../constants.js";
import { HUB_BOARDS, applied } from "./shared/config.js";
import type { HubDoc } from "./store.js";

// Hub results on Bloxity: stats on the player's profile and the hub's leaderboards
// (docs.bloxity.io: "Report your game's stats", "Leaderboards"). Without the token and game id
// that Bloxity hosting injects this does nothing.
const live = () => !!(boxity.reportToken && boxity.gameId);
const STATS = [
  { key: "escapes", label: "Escapes", type: "number", sortOrder: 5 },
  { key: "stars", label: "Stars", type: "number", sortOrder: 7 },
  { key: "upgrades", label: "Upgrades", type: "number", sortOrder: 6 },
];
const players = new Map<string, Record<string, number>>();
const scores = new Map<string, { board: string; userId: string; score: number }>();
const real = (id: string) => !!id && !id.includes(":"); // no guests, no development saves

export function reportPlayer(id: string, doc: HubDoc) {
  if (!live() || !real(id)) return;
  const userId = `legion_${id}`;
  players.set(userId, { escapes: doc.hubEscapes ?? 0, stars: doc.hubStars ?? 0, upgrades: Object.values(doc.hub?.upgrades ?? {}).reduce((a, b) => a + b, 0) });
  const minutes = Math.floor((doc.hubSecs ?? 0) / 60);
  if (minutes) scores.set(`m${userId}`, { board: "hub_minutes", userId, score: minutes });
}
export function reportRun(id: string, doc: HubDoc, run: { stage: number; mode: string; difficulty: string; monsters: number }, ms: number) {
  reportPlayer(id, doc);
  if (!live() || !real(id)) return;
  const userId = `legion_${id}`;
  if (doc.hubEscapes) scores.set(`e${userId}`, { board: "hub_escapes", userId, score: doc.hubEscapes });
  const ok = applied(run);
  if (ms > 0 && run.stage === 1 && run.mode === "standard" && ok.difficulty && ok.monsters) scores.set(`b${run.difficulty}${userId}`, { board: `hub_best_${run.difficulty}`, userId, score: Math.round(ms) });
}

async function post(path: string, body: unknown) {
  const res = await fetch(`${boxity.apiUrl}${path}`, { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${boxity.reportToken}` }, body: JSON.stringify(body), signal: AbortSignal.timeout(8000) });
  const data: any = await res.json().catch((): null => null);
  console.log(`[hub] ${path.split("/")[2]}`, res.status, JSON.stringify(data?.dropped ?? data));
  return res.status < 500;
}
async function flush() {
  const p = [...players].slice(0, 200);
  const s = [...scores].slice(0, 200);
  for (const [k] of p) players.delete(k);
  for (const [k] of s) scores.delete(k);
  try {
    if (p.length) await post(`/v1/games/${boxity.gameId}/stats`, { definitions: STATS, players: p.map(([userId, values]) => ({ userId, values })) });
    if (s.length && !(await post(`/v1/leaderboards/hosted/${boxity.gameId}/report`, { boards: HUB_BOARDS, scores: s.map(([, v]) => v) }))) throw new Error("scores refused");
  } catch (err) {
    console.warn("[hub] report failed", (err as Error).message);
    for (const [k, v] of s) if (!scores.has(k)) scores.set(k, v);
  }
}
if (live()) {
  setInterval(() => void flush(), 25_000).unref();
  process.on("SIGTERM", () => void flush());
}
