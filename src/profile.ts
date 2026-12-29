import { getPlayers, type PlayerDoc } from "./db.js";
import { COINS, dailyAmount } from "./shared/rules.js";

const DAY_MS = 86_400_000;
export const utcDay = (ms = Date.now()) => Math.floor(ms / DAY_MS);

type Counter = "coins" | "areas" | "rescues" | "runs" | "caught";

// One connected player's save, held in memory while they play. Counters are written as
// increments and records with $min, so two servers can never undo each other.
export class Profile {
  id = ""; // "" = guest: nothing is stored
  username = "Player";
  loaded = false;
  doc: PlayerDoc = { _id: "" };
  private delta: Partial<Record<Counter, number>> = {};
  private min: { bestArea1?: number; bestRun?: number } = {};
  private set: Partial<PlayerDoc> = {};
  private timer: ReturnType<typeof setTimeout> | null = null;
  private writing: Promise<void> = Promise.resolve();

  get coins() {
    return this.doc.coins ?? 0;
  }

  // Reads the save of a verified account. `carriedFrom`: guest ids this browser played as before
  // signing in; the first one with progress moves into a brand-new account, once.
  async load(id: string, username: string, carriedFrom: string[] = []): Promise<void> {
    const keep = this.id === "" && this.loaded ? this.doc : null; // coins earned as a guest this session
    this.id = id;
    this.username = username;
    this.loaded = false;
    const players = getPlayers();
    let doc: PlayerDoc | null = null;
    if (id && players) {
      doc = await players.findOne({ _id: id }); // throws: the caller keeps saving off
      if (!doc) {
        for (const guest of carriedFrom.slice(0, 5)) {
          const claimed = await players.findOneAndUpdate({ _id: guest, movedTo: { $exists: false } }, { $set: { movedTo: id } });
          if (!claimed) continue;
          const { _id, movedTo, ...rest } = claimed as PlayerDoc;
          void _id, movedTo;
          await players.updateOne({ _id: id }, { $setOnInsert: { ...rest, username, createdAt: new Date() } }, { upsert: true });
          doc = await players.findOne({ _id: id });
          break;
        }
      }
    }
    this.doc = doc ? { ...doc } : { _id: id };
    this.loaded = true;
    // A guest who signs in to a new account keeps what this session earned.
    if (keep && id && !doc) {
      for (const k of ["coins", "areas", "rescues", "runs"] as const) if (keep[k]) this.add(k, keep[k]!);
      if (keep.bestArea1) this.record("bestArea1", keep.bestArea1);
      if (keep.bestRun) this.record("bestRun", keep.bestRun);
      if (keep.dailyLast) this.put({ dailyDay: keep.dailyDay, dailyLast: keep.dailyLast });
    }
  }

  add(key: Counter, n: number) {
    const next = Math.max(0, Math.min(COINS.max, (this.doc[key] ?? 0) + n));
    const real = next - (this.doc[key] ?? 0);
    this.doc[key] = next;
    this.delta[key] = (this.delta[key] ?? 0) + real;
    this.queue();
  }

  // Spends coins if there are enough.
  spend(n: number): boolean {
    if (this.coins < n) return false;
    this.add("coins", -n);
    return true;
  }

  // Keeps the lowest time. Returns true for a new best.
  record(key: "bestArea1" | "bestRun", ms: number): boolean {
    if (this.doc[key] !== undefined && this.doc[key]! <= ms) return false;
    this.doc[key] = ms;
    this.min[key] = ms;
    this.queue();
    return true;
  }

  put(fields: Partial<PlayerDoc>) {
    Object.assign(this.doc, fields);
    Object.assign(this.set, fields);
    this.queue();
  }

  // The daily reward, paid with the first area clear of a UTC day (server clock). Playing on the
  // next day continues the streak, a missed day starts it again. Null when already paid today.
  daily(now = Date.now()): { amount: number; next: number; day: number } | null {
    const today = utcDay(now);
    if ((this.doc.dailyLast ?? -1) >= today) return null;
    const day = this.doc.dailyLast === today - 1 ? (this.doc.dailyDay ?? 0) + 1 : 1;
    this.put({ dailyDay: day, dailyLast: today });
    return { amount: dailyAmount(day), next: dailyAmount(day + 1), day };
  }

  view(now = Date.now()) {
    const today = utcDay(now);
    const paid = (this.doc.dailyLast ?? -1) >= today;
    const streak = paid || this.doc.dailyLast === today - 1 ? this.doc.dailyDay ?? 0 : 0;
    return {
      coins: this.coins,
      signedIn: !!this.id,
      stats: { areas: this.doc.areas ?? 0, rescues: this.doc.rescues ?? 0, runs: this.doc.runs ?? 0, bestArea1: this.doc.bestArea1 ?? 0, bestRun: this.doc.bestRun ?? 0 },
      daily: { paid, amount: dailyAmount(paid ? Math.max(1, streak) : streak + 1), next: dailyAmount(streak + (paid ? 1 : 2)) },
    };
  }

  private queue() {
    if (!this.id || this.timer) return;
    this.timer = setTimeout(() => void this.flush(), 1500);
  }

  // Writes everything pending. A failed write keeps it for the next try.
  flush(): Promise<void> {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    return (this.writing = this.writing.then(() => this.write()));
  }

  private async write(): Promise<void> {
    const players = getPlayers();
    const { delta, min, set } = this;
    const inc = Object.fromEntries(Object.entries(delta).filter(([, v]) => v));
    if (!this.id || !players || !this.loaded || !(Object.keys(inc).length + Object.keys(min).length + Object.keys(set).length)) return;
    this.delta = {};
    this.min = {};
    this.set = {};
    try {
      await players.updateOne(
        { _id: this.id },
        {
          $set: { ...set, username: this.username, updatedAt: new Date() },
          ...(Object.keys(inc).length && { $inc: inc }),
          ...(Object.keys(min).length && { $min: min }),
          $setOnInsert: { createdAt: new Date() },
        },
        { upsert: true },
      );
    } catch (err) {
      console.warn("[profile] save failed, will retry", err);
      for (const [k, v] of Object.entries(delta)) this.delta[k as Counter] = (this.delta[k as Counter] ?? 0) + (v as number);
      this.min = { ...min, ...this.min };
      this.set = { ...set, ...this.set };
      if (!this.timer) this.timer = setTimeout(() => void this.flush(), 5000);
    }
  }
}
