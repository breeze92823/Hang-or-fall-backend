import { HALL } from "./shared/layout.js";
import { qPos } from "./shared/protocol.js";
import { MS } from "./shared/rules.js";
import type { HallRoom } from "./rooms/HallRoom.js";

// Lets the browser tests set up a scene. Only with HOF_TEST=1 and never in production.
export const testHooksOn = process.env.HOF_TEST === "1" && process.env.NODE_ENV !== "production";

export function installTestHooks(room: HallRoom) {
  room.onMessage("test", (client, m: any) => {
    const p = room.state.players.get(client.sessionId);
    const s = room.sessions.get(client.sessionId);
    if (!p || !s) return;
    if (m.place) {
      const [x, y, z] = m.place;
      p.x = qPos(x);
      p.y = qPos(y);
      p.z = qPos(z);
      if (m.st !== undefined) p.st = m.st;
      s.guard.reset({ x, y, z }, Date.now());
      s.expect = { at: { x, y, z }, until: Date.now() + 1500 };
    }
    if (m.stage) void (room as any).moveOn(m.stage);
    if (m.coins) {
      s.profile.add("coins", m.coins);
      client.send("coins", { total: s.profile.coins, lines: [] });
    }
    if (m.monster !== undefined) {
      const q = room.monsters[m.monster] as any;
      if (m.at) Object.assign(q, { x: m.at[0], z: m.at[1], y: HALL.floorY, state: m.state ?? MS.patrol, timer: 0, pipe: null, target: "", tripIn: 1e9, yaw: m.yaw ?? q.yaw, vx: 0, vz: 0 });
      if (m.goal) q.goal = { x: m.goal[0], y: HALL.floorY, z: m.goal[1] };
      if (m.trip) q.__tripNow();
    }
    if (m.light) Object.assign(room as any, { lightSince: Date.now(), lightUntil: Date.now() + (m.for ?? 4000) }), (room.state.light = m.light);
    if (m.park) for (const q of room.monsters as any[]) Object.assign(q, { x: -HALL.halfX + 2, z: (q.hall.z1) + HALL.platform + 2, y: HALL.floorY, state: MS.rest, timer: -1e9, target: "" });
  });
}
