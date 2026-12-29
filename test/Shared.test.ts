import assert from "assert";
import { existsSync, readFileSync, readdirSync } from "fs";

import { ROOM_MAX_CLIENTS } from "../src/constants.js";
import { ROOM_MAX_CLIENTS as SHARED_MAX } from "../src/shared/rules.js";

describe("shared rules", () => {
  it("are the same files as the client's", function () {
    const theirs = new URL("../../Hang-or-fall/src/shared/", import.meta.url);
    if (!existsSync(theirs)) return this.skip(); // the CI checkout has only this repo
    const ours = new URL("../src/shared/", import.meta.url);
    const files = (d: URL) => (readdirSync(d, { recursive: true }) as string[]).filter((f) => f.endsWith(".js")).map((f) => f.replace(/\\/g, "/")).sort();
    assert.deepStrictEqual(files(ours), files(theirs));
    const text = (dir: URL, f: string) => readFileSync(new URL(f, dir), "utf8").replace(/\r\n/g, "\n");
    for (const f of files(ours)) assert.strictEqual(text(ours, f), text(theirs, f), `${f} differs: run npm run sync:shared`);
  });
  it("agree on the room size the deploy workflow reads", () => assert.strictEqual(ROOM_MAX_CLIENTS, SHARED_MAX));
});
