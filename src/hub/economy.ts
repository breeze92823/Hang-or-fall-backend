import { GIFTS, LOADOUT, MAX_USES, SEASON, SHOP, STYLES, STYLE_KINDS, TOOLS, UPGRADES, byId, upgradePrice } from "./shared/config.js";
import { utcDay } from "../profile.js";
import type { Change, Save } from "./store.js";

// Every purchase and claim, decided here from the shared config. Works on a copy of the save and
// returns the price, or the reason it is not possible.
const own = (save: Save, id: string) => id in save.tools;
function give(save: Save, items: Record<string, number>) {
  for (const [id, n] of Object.entries(items)) save.tools[id] = Math.min(MAX_USES, (save.tools[id] ?? 0) + n);
}

export function buy(save: Save, kind: unknown, id: unknown, i: unknown, now = Date.now()): Change | string {
  if (kind === "tool") {
    const t: any = byId(TOOLS, id);
    if (!t) return "unknown";
    if (own(save, t.id)) return "owned";
    save.tools[t.id] = t.uses ?? 0;
    if (save.loadout.length < save.slots) save.loadout.push(t.id);
    return { coins: -t.price };
  }
  if (kind === "refill") {
    const t: any = byId(TOOLS, id);
    const offer = Number.isInteger(i) ? t?.refill?.[i as number] : null;
    if (!offer) return "unknown";
    if (!own(save, t.id)) return "locked";
    if (save.tools[t.id] + offer[0] > MAX_USES) return "full";
    save.tools[t.id] += offer[0];
    return { coins: -offer[1] };
  }
  if (kind === "upgrade") {
    const u: any = byId(UPGRADES, id);
    if (!u) return "unknown";
    if (u.tool && !own(save, u.tool)) return "locked";
    const level = save.upgrades[u.id] ?? 0;
    const price = upgradePrice(level);
    if (price === null) return "max";
    // The level the player saw: a second click on an old button must not buy the next one.
    if (i !== level) return "stale";
    save.upgrades[u.id] = level + 1;
    return { coins: -price };
  }
  if (kind === "shop") {
    const s: any = byId(SHOP, id);
    if (!s) return "unknown";
    if (s.id === "cash2") {
      if (save.cash2) return "owned";
      save.cash2 = true;
    } else if (s.id === "slot4") {
      if (save.slots >= LOADOUT.max) return "owned";
      save.slots = LOADOUT.max;
    } else if (s.crate) {
      for (const t of TOOLS as any[]) if (own(save, t.id) && !t.endless) give(save, { [t.id]: s.crate });
    } else give(save, s.give);
    return { coins: -s.price };
  }
  if (kind === "style") {
    const s: any = byId(STYLES, id);
    if (!s) return "unknown";
    if (save.styles.includes(s.id)) return "owned";
    save.styles.push(s.id);
    (save.wear as any)[s.kind] = s.id; // bought to be worn
    return { coins: -s.price };
  }
  if (kind === "gift") {
    const day = utcDay(now);
    if (save.giftDay >= day) return "claimed";
    save.giftStreak = save.giftDay === day - 1 ? save.giftStreak + 1 : 1;
    save.giftDay = day;
    return { coins: GIFTS[Math.min(save.giftStreak, GIFTS.length) - 1] };
  }
  if (kind === "season") {
    const t: any = SEASON.tiers[save.tier];
    if (!t || i !== save.tier) return "claimed";
    if (save.xp < t.xp) return "locked";
    save.tier++;
    if (t.give) give(save, t.give);
    return { coins: t.coins ?? 0 };
  }
  return "unknown";
}

export function wear(save: Save, kind: unknown, id: unknown): Change | string {
  if (typeof kind !== "string" || !Object.hasOwn(STYLE_KINDS, kind)) return "unknown";
  if (id !== "" && (!save.styles.includes(id as string) || (byId(STYLES, id) as any)?.kind !== kind)) return "locked";
  (save.wear as any)[kind] = id;
  return {};
}

export function setLoadout(save: Save, tools: unknown): Change | string {
  if (!Array.isArray(tools) || tools.length > save.slots) return "full";
  if (new Set(tools).size !== tools.length || !tools.every((t) => typeof t === "string" && byId(TOOLS, t) && own(save, t))) return "locked";
  save.loadout = tools as string[];
  return {};
}
