import assert from "assert";

import { __setPlayersForTest } from "../src/db.js";
import { Profile } from "../src/profile.js";
import { COINS } from "../src/shared/rules.js";
import { fakePlayers } from "./fakePlayers.js";

const DAY = 86_400_000;

describe("profile", () => {
  afterEach(() => __setPlayersForTest(null));

  it("saves increments and lowest times only", async () => {
    const db = fakePlayers([{ _id: "a", coins: 100, bestArea1: 200_000 }]);
    __setPlayersForTest(db);
    const p = new Profile();
    await p.load("a", "Ann");
    p.add("coins", 30);
    assert.strictEqual(p.spend(25), true);
    assert.strictEqual(p.spend(9999), false);
    assert.strictEqual(p.record("bestArea1", 250_000), false);
    assert.strictEqual(p.record("bestArea1", 180_000), true);
    db.docs.get("a").coins += 7; // another server paid something meanwhile
    await p.flush();
    assert.strictEqual(db.docs.get("a").coins, 112);
    assert.strictEqual(db.docs.get("a").bestArea1, 180_000);
  });

  it("keeps unsaved changes when the database fails, then saves them", async () => {
    const db = fakePlayers([{ _id: "a", coins: 1 }]);
    __setPlayersForTest(db);
    const p = new Profile();
    await p.load("a", "Ann");
    p.add("coins", 5);
    db.fail = true;
    await p.flush();
    db.fail = false;
    await p.flush();
    assert.strictEqual(db.docs.get("a").coins, 6);
  });

  it("pays the daily reward once a day, rising with the streak, and starts over after a gap", async () => {
    const p = new Profile();
    await p.load("", "Guest");
    const t = 20_000 * DAY + 5000;
    assert.deepStrictEqual([p.daily(t)?.amount, p.daily(t + 1000)], [COINS.daily[0], null]);
    assert.strictEqual(p.daily(t + DAY)?.amount, COINS.daily[1]);
    assert.strictEqual(p.daily(t + 2 * DAY)?.amount, COINS.daily[2]);
    assert.strictEqual(p.daily(t + 4 * DAY)?.amount, COINS.daily[0]);
  });

  it("carries a guest save into a new account once, and never into an old one", async () => {
    const db = fakePlayers([{ _id: "guest1", coins: 80 }, { _id: "old", coins: 3 }]);
    __setPlayersForTest(db);
    const a = new Profile();
    await a.load("new", "New", ["guest1"]);
    assert.strictEqual(a.coins, 80);
    const b = new Profile();
    await b.load("other", "Other", ["guest1"]);
    assert.strictEqual(b.coins, 0);
    db.docs.set("guest2", { _id: "guest2", coins: 50 });
    const c = new Profile();
    await c.load("old", "Old", ["guest2"]);
    assert.strictEqual(c.coins, 3);
  });

  it("stores nothing for guests", async () => {
    const db = fakePlayers();
    __setPlayersForTest(db);
    const p = new Profile();
    await p.load("", "Guest");
    p.add("coins", 10);
    await p.flush();
    assert.strictEqual(db.docs.size, 0);
    assert.strictEqual(p.coins, 10);
  });
});
