import { WORLDS } from "./shared/stages.js";
import { boxity, TOKEN_MAX_LEN } from "./constants.js";
import { BOARDS } from "./shared/rules.js";

// Every call from this server to Bloxity (docs.bloxity.io). Nothing here may throw into the
// game: without BLOXITY_REPORT_TOKEN / BLOXITY_GAME_ID (local play) the reports do nothing.

async function call(path: string, { method = "POST", token = "", body = undefined as unknown, timeout = 8000 } = {}): Promise<{ status: number; ok: boolean; data: any }> {
  const res = await fetch(`${boxity.apiUrl}${path}`, {
    method,
    headers: { ...(body !== undefined && { "Content-Type": "application/json" }), ...(token && { Authorization: `Bearer ${token}` }) },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(timeout),
  });
  return { status: res.status, ok: res.ok, data: await res.json().catch((): null => null) };
}

// --- Identity ------------------------------------------------------------------------------
export interface Identity {
  id: string; // Bloxity account id, "" = guest
  name: string;
  carriedFrom: string[];
}
const guest = (): Identity => ({ id: "", name: "", carriedFrom: [] });

// Who a token really belongs to. Anything Bloxity does not confirm is a guest.
export let verifyToken = async (token: unknown): Promise<Identity> => {
  if (typeof token !== "string" || !token || token.length > TOKEN_MAX_LEN) return guest();
  try {
    const { ok, data } = await call("/v1/auth/game-token/verify", { token, body: { gameSlug: boxity.slug }, timeout: 6000 });
    const id = data?.user?._id;
    if (!ok || data?.valid === false || typeof id !== "string" || !id) return guest();
    const u = data.user;
    return {
      id: id.slice(0, 64),
      name: String(u.displayName || u.username || "").slice(0, 32),
      carriedFrom: Array.isArray(data.carriedFrom) ? data.carriedFrom.filter((s: unknown) => typeof s === "string").slice(0, 5) : [],
    };
  } catch (err) {
    console.warn("[bloxity] token check failed", (err as Error).message);
    return guest();
  }
};

// A finished rewarded ad. A token counts once, for this game, within five minutes.
export let verifyReward = async (token: unknown): Promise<{ valid: boolean; placement: string; userId: string | null }> => {
  const no = { valid: false, placement: "", userId: null as string | null };
  if (typeof token !== "string" || !token || token.length > TOKEN_MAX_LEN) return no;
  try {
    const { data } = await call("/v1/ads/reward/verify", { body: { gameSlug: boxity.slug, rewardToken: token } });
    return data?.valid === true ? { valid: true, placement: String(data.placement ?? ""), userId: data.userId ?? null } : no;
  } catch {
    return no;
  }
};

export function __setBloxityForTest(fake: { verifyToken?: typeof verifyToken; verifyReward?: typeof verifyReward }) {
  if (fake.verifyToken) verifyToken = fake.verifyToken;
  if (fake.verifyReward) verifyReward = fake.verifyReward;
}

// --- Reports: stats, leaderboards, badges, events ----------------------------------------------
const live = () => !!(boxity.reportToken && boxity.gameId);
const account = (id: string) => `legion_${id}`;
const retry = (name: string, fn: () => Promise<boolean>) => {
  const go = async () => {
    try {
      if (await fn()) return;
    } catch (err) {
      console.warn(`[bloxity] ${name} failed`, (err as Error).message);
    }
    setTimeout(go, 30_000).unref();
  };
  void go();
};

const STATS = [
  { key: "areas_cleared", label: "Areas cleared", type: "number", sortOrder: 1 },
  { key: "rescues", label: "Rescues", type: "number", sortOrder: 2 },
  { key: "best_area1", label: "Fastest Pillar Hall", type: "seconds", sortOrder: 3 },
  { key: "coins", label: "Coins", type: "currency", sortOrder: 4 },
];
const statQueue = new Map<string, Record<string, number>>();
export function reportStats(id: string, values: Record<string, number>) {
  if (!live() || !id) return;
  const clean = Object.fromEntries(Object.entries(values).filter(([, v]) => Number.isFinite(v) && v >= 0 && v < 1e9));
  statQueue.set(account(id), { ...statQueue.get(account(id)), ...clean });
}

const scoreQueue: { board: string; userId: string; score: number }[] = [];
export function reportScore(id: string, board: string, score: number) {
  if (live() && id && Number.isFinite(score)) scoreQueue.push({ board, userId: account(id), score });
}

export const BADGES = [
  { key: "welcome", name: "First Grip", description: "Catch your first pipe.", icon: "🤚", rarity: "common" },
  { key: "area1", name: "Above the Floor", description: "Clear Pillar Hall.", icon: "🏛️", rarity: "uncommon" },
  { key: "rescuer", name: "Helping Hand", description: "Rescue another player.", icon: "🤝", rarity: "uncommon" },
  { key: "area2", name: "Deep Breath", description: "Clear the Deep Hall.", icon: "🕳️", rarity: "rare" },
  { key: "swift", name: "Monkey Business", description: "Clear Pillar Hall in under 4 minutes.", icon: "⚡", rarity: "epic" },
  { key: "untouched", name: "Never Fell", description: "Clear a stage from 1-2 on without touching the floor.", icon: "👑", rarity: "legendary" },
  { key: "tower10", name: "Head for Heights", description: "Clear floor 10 of the Endless Tower.", icon: "🗼", rarity: "epic" },
  { key: "allstars", name: "Every Last Star", description: "Collect all stars of all stages.", icon: "🌟", rarity: "legendary" },
  ...WORLDS.map((w, i) => ({ key: `world${i + 1}`, name: w.badge[0], description: `Clear the finale of ${w.title}.`, icon: w.badge[1], rarity: i < 2 ? "rare" : i < 5 ? "epic" : "legendary" })),
];
const badgePath = (what: string) => `/v1/game-badges/hosted/${boxity.gameId}/${what}`;
export async function ownedBadges(id: string): Promise<string[] | null> {
  if (!live() || !id) return null;
  try {
    const { ok, data } = await call(badgePath("owned"), { token: boxity.reportToken, body: { gameSlug: boxity.slug, userIds: [account(id)] } });
    return ok ? (data?.owned?.[id] ?? data?.owned?.[account(id)] ?? []) : null;
  } catch {
    return null;
  }
}
export async function awardBadge(id: string, key: string): Promise<boolean> {
  if (!live() || !id) return false;
  try {
    return (await call(badgePath("award"), { token: boxity.reportToken, body: { gameSlug: boxity.slug, awards: [{ userId: account(id), key }] } })).ok;
  } catch {
    return false;
  }
}

// Knobs Bloxity events may turn while the game runs.
const KNOBS = [
  { key: "coinsMultiplier", type: "multiplier", group: "reward", role: "coins", min: 1, max: 3, step: 0.5, default: 1, visible: true, label: "Coins", describe: "Multiplies every Coin earned from area clears, rescues and the daily reward.", tags: ["generous", "any", "weekend"] },
  { key: "fogColor", type: "color", group: "look", role: "fogColor", default: "#7d5f2a", label: "Fog colour", describe: "Colour of the fog in the halls.", tags: ["spooky", "festive", "halloween", "winter"] },
  { key: "fogDensity", type: "number", group: "look", role: "fogDensity", min: 0, max: 1, step: 0.1, default: 0, label: "Extra fog", describe: "Makes the fog in the halls thicker.", tags: ["harder", "spooky", "halloween"] },
  { key: "monsterSpeed", type: "number", group: "rules", min: 0.8, max: 1.2, step: 0.1, default: 1, visible: true, label: "Monster speed", describe: "How fast the monsters run.", tags: ["harder", "easier", "chaotic", "halloween"] },
] as const;
const defaults = Object.fromEntries(KNOBS.map((k) => [k.key, k.default])) as Record<string, number | string>;
let knobs: Record<string, number | string> = { ...defaults };
let knobVersion: unknown = null;
const knobListeners = new Set<() => void>();
export const knob = (key: string) => knobs[key] ?? defaults[key];
export const knobValues = () => ({ ...knobs });
export const onKnobs = (fn: () => void) => {
  knobListeners.add(fn);
  return () => knobListeners.delete(fn);
};
export function __setKnobsForTest(values: Record<string, number | string>) {
  knobs = { ...defaults, ...values };
  for (const fn of knobListeners) fn();
}
// Every Coin earned in play goes through here.
export const reward = (base: number) => Math.max(base, Math.round(base * Number(knob("coinsMultiplier"))));

async function flushReports() {
  if (statQueue.size) {
    const players = [...statQueue].slice(0, 200).map(([userId, values]) => ({ userId, values }));
    for (const p of players) statQueue.delete(p.userId);
    try {
      const { status, data } = await call(`/v1/games/${boxity.gameId}/stats`, { token: boxity.reportToken, body: { definitions: STATS, players } });
      console.log("[bloxity] stats", status, JSON.stringify(data?.dropped ?? data));
    } catch (err) {
      console.warn("[bloxity] stats failed", (err as Error).message);
    }
  }
  if (scoreQueue.length) {
    const scores = scoreQueue.splice(0, 200);
    try {
      const { ok, status, data } = await call(`/v1/leaderboards/hosted/${boxity.gameId}/report`, { token: boxity.reportToken, body: { boards: BOARDS, scores } });
      console.log("[bloxity] scores", status, JSON.stringify(data?.dropped ?? data));
      if (!ok && status >= 500) scoreQueue.unshift(...scores);
    } catch {
      if (scoreQueue.length < 1000) scoreQueue.unshift(...scores);
    }
  }
}

export function startReporting() {
  if (!live()) {
    console.log("[bloxity] no report token: stats, boards, badges and events are off (local play)");
    return;
  }
  const token = boxity.reportToken;
  setInterval(() => void flushReports(), 20_000).unref();
  retry("badge list", async () => {
    const { ok, status, data } = await call(badgePath("declare"), { token, body: { gameSlug: boxity.slug, badges: BADGES } });
    if (!ok) console.warn("[bloxity] badges", status, JSON.stringify(data));
    return ok || status === 401 || status === 403;
  });
  retry("video rewards", async () => {
    const { ok, status } = await call(`/v1/video-rewards/hosted/${boxity.gameId}/declare`, { token, body: { gameSlug: boxity.slug, revive: true, items: [] } });
    return ok || status === 401 || status === 403;
  });
  retry("event knobs", async () => {
    const { ok, status, data } = await call(`/v1/game-events/hosted/${boxity.gameId}/declare`, { token, body: { gameSlug: boxity.slug, knobs: KNOBS } });
    console.log("[bloxity] knobs", status, JSON.stringify(data?.rejected ?? data));
    if (ok) void pollKnobs();
    return ok || status === 401 || status === 403;
  });
}

async function pollKnobs() {
  let wait = 60;
  try {
    const { ok, data } = await call(`/v1/game-events/hosted/${boxity.gameId}/active?gameSlug=${encodeURIComponent(boxity.slug)}`, { method: "GET", token: boxity.reportToken });
    if (ok && data) {
      wait = Math.max(15, Number(data.pollSeconds) || 60);
      if (data.version !== knobVersion) {
        knobVersion = data.version;
        knobs = { ...defaults, ...(data.knobs ?? {}) };
        for (const fn of knobListeners) fn();
      }
    }
  } catch {
    // Keep the last values.
  }
  setTimeout(() => void pollKnobs(), wait * 1000).unref();
}

export const stopReporting = () => (live() ? flushReports() : Promise.resolve());
