import type { Collection } from "mongodb";

import type { PlayerDoc } from "../src/db.js";

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// Just what profile.ts calls on Mongo, in memory.
export function fakePlayers(seed: PlayerDoc[] = []) {
  const docs = new Map<string, any>(seed.map((d) => [d._id, { ...d }]));
  const matches = (d: any, f: any) => Object.entries(f).every(([k, v]: any) => (v && typeof v === "object" && "$exists" in v ? (d[k] !== undefined) === v.$exists : d[k] === v));
  const apply = (d: any, u: any) => {
    Object.assign(d, u.$set ?? {});
    for (const [k, v] of Object.entries(u.$inc ?? {})) d[k] = (d[k] ?? 0) + (v as number);
    for (const [k, v] of Object.entries(u.$min ?? {})) d[k] = d[k] === undefined ? v : Math.min(d[k], v as number);
  };
  const fake = {
    docs,
    fail: false,
    async findOne(f: any) {
      if (fake.fail) throw new Error("database down");
      const d = docs.get(f._id);
      return d ? { ...d } : null;
    },
    async findOneAndUpdate(f: any, u: any) {
      const d = docs.get(f._id);
      if (!d || !matches(d, f)) return null;
      const before = { ...d };
      apply(d, u);
      return before;
    },
    async updateOne(f: any, u: any, o: any = {}) {
      if (fake.fail) throw new Error("database down");
      let d = docs.get(f._id);
      if (!d) {
        if (!o.upsert) return;
        d = { _id: f._id, ...(u.$setOnInsert ?? {}) };
        docs.set(f._id, d);
      }
      apply(d, u);
    },
  };
  return fake as unknown as Collection<PlayerDoc> & { docs: Map<string, any>; fail: boolean };
}
