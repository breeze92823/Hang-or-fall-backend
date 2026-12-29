// Bloxity's cross-server room directory (docs.bloxity.io, "Show live rooms"): tells the
// matchmaker about this server's rooms every 2 s, for "Open Rooms" and joining friends.
// Does nothing outside Bloxity hosting.
import { matchMaker } from "colyseus";

export function installRoomReporter(): void {
  const base = process.env.MATCHMAKER_REPORT_URL;
  const token = process.env.BLOXITY_REPORT_TOKEN;
  const gameId = process.env.BLOXITY_GAME_ID;
  const podName = process.env.POD_NAME || process.env.HOSTNAME || "";
  if (!base || !token || !gameId) return;
  const url = `${base.replace(/\/$/, "")}/${gameId}/rooms`;
  const tick = async (): Promise<void> => {
    try {
      const rooms = (await matchMaker.query({})).map((l) => ({
        colyseusRoomId: l.roomId,
        name: l.name || undefined,
        clients: l.clients ?? 0,
        maxClients: l.maxClients ?? 0,
        locked: !!l.locked,
        private: !!l.private,
        started: false,
        metadata: l.metadata || undefined,
      }));
      await fetch(url, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
        body: JSON.stringify({ podName, players: rooms.reduce((n, r) => n + r.clients, 0), rooms }),
        signal: AbortSignal.timeout(4000),
      });
    } catch {
      // Best effort: the directory tolerates gaps.
    }
  };
  setInterval(() => void tick(), 2000).unref();
  void tick();
}
