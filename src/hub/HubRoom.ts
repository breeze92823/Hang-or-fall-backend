import { randomUUID } from "node:crypto";
import { Room, type Client, CloseCode } from "colyseus";

import { AVATAR_MAX_LEN, EMOTE_ID, NAME_MAX } from "../constants.js";
import { reward, verifyReward, verifyToken, type Identity } from "../bloxity.js";
import { utcDay } from "../profile.js";
import { stageOf, worldOf } from "../shared/stages.js";
import { dPos, dSpeed, qPos, stamp } from "../shared/protocol.js";
import { BOARD_REFRESH, HUB_MAX_CLIENTS, HUB_RECONNECT_SECONDS, VIDEO_COINS, WALK, blankSave } from "./shared/config.js";
import { SPAWN, inside, padAt } from "./shared/layout.js";
import { H2S, S2H } from "./shared/protocol.js";
import { DEV, devId } from "./env.js";
import { buy, setLoadout, wear } from "./economy.js";
import { Pads } from "./pads.js";
import { reportPlayer } from "./report.js";
import { endStubRun, openRun, type RunConfig } from "./runs.js";
import { HubPad, HubPlayer, HubState } from "./state.js";
import { addTime, boards, times, claim, load, markSeen, update, type HubDoc, type Save } from "./store.js";

interface Session {
  client: Client;
  id: string; // save id
  signedIn: boolean;
  doc: (HubDoc & { hub: Save }) | null; // null until loaded
  since: number; // play time counted up to here
  budget: number; // metres the player may still have moved
  at: number;
  busy: boolean; // one purchase at a time
  adBusy: boolean;
  lastAd: number;
}
const cleanName = (raw: unknown) => (typeof raw === "string" ? raw.replace(/[\u0000-\u001f<>]/g, "").trim().slice(0, NAME_MAX) : "");

export class HubRoom extends Room<{ state: HubState }> {
  state = new HubState();
  maxClients = HUB_MAX_CLIENTS;
  maxMessagesPerSecond = 45;
  patchRate = 1000 / 12;
  sessions = new Map<string, Session>();
  pads = new Pads(this.state, {
    save: (id): Save => this.sessions.get(id)?.doc?.hub ?? (blankSave() as Save),
    openCreate: (id, left) => this.tell(id, S2H.create, { left }),
    closeCreate: (id, reason) => this.tell(id, S2H.cancelled, { reason }),
    notice: (id, text, tone = "info") => this.tell(id, S2H.notice, { text, tone }),
    launch: (i, pad) => this.launch(i, pad),
  });

  private tell(id: string, type: string, data: unknown) {
    this.sessions.get(id)?.client.send(type, data);
  }

  // --- Room life ------------------------------------------------------------------------------
  onCreate() {
    this.clock.setInterval(() => this.pads.tick(Date.now()), 100);
    this.clock.setInterval(() => { void this.sendBoards(); }, BOARD_REFRESH * 1000);
    this.clock.setInterval(() => {
      for (const s of this.sessions.values()) void this.countTime(s, 60_000);
    }, 10_000);
  }
  onBeforeShutdown() {
    void this.lock();
    this.broadcast(S2H.notice, { text: "The server is updating. Moving you over...", tone: "info" });
    this.clock.setTimeout(() => { void this.disconnect(CloseCode.SERVER_SHUTDOWN); }, 2500);
  }

  // Who somebody is comes from Bloxity's answer about the token, never from the browser.
  async onAuth(_c: Client, options: { token?: unknown }): Promise<Identity> {
    return verifyToken(options?.token);
  }
  onJoin(client: Client, options: any = {}, auth?: Identity) {
    const p = new HubPlayer();
    p.name = auth?.name || cleanName(options.name) || `Guest ${client.sessionId.slice(0, 3)}`;
    if (typeof options.avatar === "string" && options.avatar.length <= AVATAR_MAX_LEN) p.avatar = options.avatar;
    const a = Math.random() * Math.PI * 2;
    p.x = qPos(SPAWN.x + Math.cos(a) * 1.8);
    p.z = qPos(SPAWN.z + Math.sin(a) * 1.8);
    p.t = stamp(performance.now());
    this.state.players.set(client.sessionId, p);
    this.sessions.set(client.sessionId, { client, id: "", signedIn: false, doc: null, since: Date.now(), budget: 6, at: Date.now(), busy: false, adBusy: false, lastAd: 0 });
    void this.identify(client.sessionId, auth ?? { id: "", name: "", carriedFrom: [] }, options.dev);
    void boards().then((b) => client.send(S2H.boards, b)).catch((): void => client.send(S2H.boards, null));
  }
  onDrop(client: Client) {
    const p = this.state.players.get(client.sessionId);
    if (!p) return;
    p.away = true;
    this.pads.forget(client.sessionId);
    this.allowReconnection(client, HUB_RECONNECT_SECONDS).catch(() => {});
  }
  onReconnect(client: Client) {
    const p = this.state.players.get(client.sessionId);
    const s = this.sessions.get(client.sessionId);
    if (!p || !s) return;
    p.away = false;
    s.client = client;
    this.sendProfile(s);
    void boards().then((b) => client.send(S2H.boards, b)).catch(() => {});
  }
  async onLeave(client: Client) {
    const s = this.sessions.get(client.sessionId);
    this.pads.forget(client.sessionId);
    this.sessions.delete(client.sessionId);
    this.state.players.delete(client.sessionId);
    if (s) await this.countTime(s, 5000);
  }

  private async identify(sid: string, who: Identity, dev?: unknown) {
    const s = this.sessions.get(sid);
    const p = this.state.players.get(sid);
    if (!s || !p) return;
    const id = who.id || devId(dev) || `guest:${this.roomId}:${sid}`;
    if (who.name) p.name = who.name;
    // One account, one place in the room.
    for (const [other, o] of this.sessions) if (other !== sid && o.id === id) {
      o.client.send(S2H.notice, { text: "You joined from somewhere else.", tone: "bad" });
      this.sessions.delete(other);
      this.pads.forget(other);
      this.state.players.delete(other);
      o.client.leave(CloseCode.CONSENTED);
    }
    s.id = id;
    try {
      await claim(id, p.name, who.carriedFrom);
      const doc = await load(id);
      if (this.sessions.get(sid) !== s) return;
      s.doc = doc;
      s.signedIn = !!who.id;
      p.uid = who.id;
    } catch (err) {
      // The save cannot be read: play as a guest so it is never overwritten.
      console.warn("[hub] save could not be read", err);
      s.id = `guest:${this.roomId}:${sid}`;
      s.doc = await load(s.id);
      s.client.send(S2H.notice, { text: "Your save could not be loaded. Progress is paused.", tone: "bad" });
    }
    this.sendProfile(s);
    // The run they come from may still be writing its last coins.
    if (who.id) this.clock.setTimeout(() => { void this.refresh(sid); }, 3500);
  }
  private async refresh(sid: string) {
    const s = this.sessions.get(sid);
    if (!s || s.busy) return;
    const doc = await load(s.id).catch((): null => null);
    if (!doc || this.sessions.get(sid) !== s || s.busy) return;
    const news = doc.coins !== s.doc?.coins || !!doc.hubLast !== !!s.doc?.hubLast;
    s.doc = doc;
    if (news) this.sendProfile(s);
  }
  private sendProfile(s: Session) {
    const d = s.doc;
    if (!d) return;
    s.client.send(S2H.profile, {
      coins: d.coins, save: d.hub, signedIn: s.signedIn, kept: !s.id.startsWith("guest:"), day: utcDay(), last: d.hubLast ?? null,
      stats: { escapes: d.hubEscapes ?? 0, seconds: d.hubSecs ?? 0, best: d.hubBest ?? {}, rescues: d.rescues ?? 0, areas: d.areas ?? 0, caught: d.caught ?? 0 },
    });
    reportPlayer(s.id, d);
  }
  private async countTime(s: Session, atLeast: number) {
    const ms = Date.now() - s.since;
    if (ms < atLeast || !s.doc) return;
    s.since = Date.now();
    const out = await addTime(s.id, ms / 1000).catch((): null => null);
    if (out?.ok && this.sessions.get(s.client.sessionId) === s && !s.busy) {
      s.doc = out.doc;
      this.sendProfile(s);
    }
  }
  private async sendBoards() {
    if (!this.clients.length) return;
    this.broadcast(S2H.boards, await boards().catch((): null => null));
  }

  // --- Starting a run -----------------------------------------------------------------------------
  private async launch(index: number, pad: HubPad) {
    const members = [...pad.members].filter((id) => this.sessions.get(id)?.doc);
    if (!members.length) throw new Error("nobody left");
    // Fresh saves: the loadout and upgrades the run gets are what the database says.
    const players = await Promise.all(members.map(async (sid): Promise<any> => {
      const s = this.sessions.get(sid)!;
      const save = (await load(s.id)).hub;
      return { seat: randomUUID(), id: s.id, name: this.state.players.get(sid)?.name ?? "Player", loadout: save.loadout, uses: Object.fromEntries(save.loadout.map((t) => [t, save.tools[t] ?? 0])), upgrades: save.upgrades, style: Object.values(save.wear).filter(Boolean).join(" ") };
    }));
    const run: RunConfig = {
      runId: randomUUID(), kind: pad.size === 1 ? "solo" : "party", map: worldOf(pad.stage).id, stage: pad.stage, tower: pad.tower, mode: pad.mode, difficulty: pad.difficulty, monsters: pad.monsters,
      partyId: `${this.roomId}:${index}`, partySize: members.length, host: this.state.players.get(pad.host)?.name ?? players[0].name, players,
    };
    const roomId = await openRun(run);
    // Save ids stay on the server; the browser gets names and its own index.
    const open = { ...run, players: run.players.map(({ id, seat, ...rest }) => (void id, void seat, rest)) };
    members.forEach((sid, me) => this.tell(sid, S2H.launch, { roomId, run: { ...open, me, seat: run.players[me].seat } }));
  }

  // --- Messages ---------------------------------------------------------------------------------------
  messages = {
    [H2S.pose]: (client: Client, m: unknown) => this.onPose(client, m),
    [H2S.look]: (client: Client, m: any) => {
      const p = this.state.players.get(client.sessionId);
      if (p && typeof m?.avatar === "string" && m.avatar.length <= AVATAR_MAX_LEN) p.avatar = m.avatar;
    },
    [H2S.emote]: (client: Client, m: any) => {
      const p = this.state.players.get(client.sessionId);
      if (!p || typeof m?.id !== "string" || (m.id && !EMOTE_ID.test(m.id))) return;
      p.emote = m.id;
      p.emoteN = (p.emoteN + 1) % 256;
    },
    [H2S.identify]: async (client: Client, m: any) => {
      const s = this.sessions.get(client.sessionId);
      if (!s || s.busy) return;
      s.busy = true;
      const who = await verifyToken(m?.token);
      if (who.id !== (s.signedIn ? s.id : "")) await this.identify(client.sessionId, who, m?.dev);
      s.busy = false;
    },
    [H2S.draft]: (client: Client, m: unknown) => this.pads.setDraft(client.sessionId, m),
    [H2S.create]: (client: Client, m: unknown) => { this.pads.create(client.sessionId, m, Date.now()); },
    [H2S.cancel]: (client: Client) => this.pads.leave(client.sessionId, "cancelled"),
    [H2S.leave]: (client: Client) => this.pads.leave(client.sessionId, "left"),
    [H2S.start]: (client: Client) => this.pads.startNow(client.sessionId, Date.now()),

    [H2S.buy]: (client: Client, m: any) => this.change(client, m, (save) => buy(save, m?.kind, m?.id, m?.i)),
    [H2S.loadout]: (client: Client, m: any) => this.change(client, m, (save) => setLoadout(save, m?.tools)),
    [H2S.times]: async (client: Client, m: any) => {
      if (!stageOf(m?.stage)) return;
      client.send(S2H.times, { stage: m.stage, rows: await times(m.stage).catch((): null => null) });
    },
    [H2S.wear]: (client: Client, m: any) => this.change(client, m, (save) => wear(save, m?.kind, m?.id)),
    [H2S.seen]: async (client: Client) => {
      const s = this.sessions.get(client.sessionId);
      if (!s?.doc?.hubLast) return;
      s.doc.hubLast = null;
      await markSeen(s.id).catch(() => {});
    },
    // A finished rewarded video. Bloxity's answer about the token decides, not the browser.
    [H2S.video]: async (client: Client, m: any) => {
      const s = this.sessions.get(client.sessionId);
      if (!s?.doc || s.adBusy || Date.now() - s.lastAd < 30_000) return;
      s.adBusy = true;
      const r = await verifyReward(m?.token);
      s.adBusy = false;
      if (!r.valid || r.placement !== "coins" || (s.signedIn && r.userId && r.userId !== s.id)) return client.send(S2H.notice, { text: "No video reward this time.", tone: "bad" });
      s.lastAd = Date.now();
      const gained = reward(VIDEO_COINS);
      const out = await update(s.id, () => ({ coins: gained }));
      if (!out.ok) return;
      s.doc = out.doc;
      client.send(S2H.coins, { coins: out.doc.coins, gained });
    },
    ...(DEV && {
      [H2S.dev]: async (client: Client, m: any) => {
        const s = this.sessions.get(client.sessionId);
        if (!s?.doc) return;
        if (Number.isFinite(m?.coins)) await update(s.id, () => ({ coins: m.coins }));
        if (Number.isFinite(m?.xp)) await update(s.id, (save) => { save.xp += m.xp; return {}; });
        if (m?.result) await endStubRun(s.id, m.result);
        if (m?.failLaunch) this.launch = async () => { delete (this as any).launch; throw new Error("asked to fail"); };
        s.doc = await load(s.id);
        this.sendProfile(s);
        if (m?.boards) client.send(S2H.boards, await boards(true));
      },
    }),
  };

  private async change(client: Client, m: any, fn: (save: Save) => any) {
    const s = this.sessions.get(client.sessionId);
    const n = Number(m?.n) || 0;
    if (!s?.doc || s.busy) return client.send(S2H.answer, { n, ok: false, reason: "busy" });
    s.busy = true;
    try {
      let price = 0;
      const out = await update(s.id, (save) => {
        const c = fn(save);
        // Gifts and season coins are earned in play: event multipliers count.
        if (typeof c !== "string" && c.coins > 0) c.coins = reward(c.coins);
        if (typeof c !== "string") price = c.coins ?? 0;
        return c;
      });
      s.doc = out.doc;
      client.send(S2H.answer, { n, ok: out.ok, reason: out.reason, coins: out.doc.coins, save: out.doc.hub, gained: out.ok ? price : 0 });
    } catch (err) {
      console.warn("[hub] change failed", err);
      client.send(S2H.answer, { n, ok: false, reason: "error" });
    } finally {
      s.busy = false;
    }
  }

  private onPose(client: Client, m: unknown) {
    const p = this.state.players.get(client.sessionId);
    const s = this.sessions.get(client.sessionId);
    if (!p || !s || !Array.isArray(m) || m.length < 7 || !m.every((v) => Number.isFinite(v))) return;
    const [x, y, z, yaw, st, sp, t] = m as number[];
    const now = Date.now();
    const ax = dPos(x);
    const ay = dPos(y);
    const az = dPos(z);
    // Not faster than anybody can run, and only where there is floor.
    s.budget = Math.min(9, s.budget + ((now - s.at) / 1000) * WALK.run * 1.25);
    s.at = now;
    const moved = Math.hypot(ax - dPos(p.x), az - dPos(p.z));
    if (moved > s.budget || ay < -0.5 || ay > 4 || !inside(ax, az)) return client.send(S2H.fix, [p.x, p.y, p.z]);
    s.budget -= moved;
    p.x = x;
    p.y = y;
    p.z = z;
    p.yaw = ((yaw % 256) + 256) % 256;
    p.st = st === 1 ? 1 : 0;
    p.sp = Math.max(0, Math.min(255, sp));
    p.t = ((t % 65536) + 65536) % 65536;
    if (p.emote && dSpeed(p.sp) > 0.6) p.emote = "";
    // The zone counts a little larger while you are in it, so its edge never flickers.
    const here = padAt(ax, az);
    const stay = p.pad >= 0 && padAt(ax, az, 0.35) === p.pad;
    this.pads.move(client.sessionId, stay ? p.pad : here, now);
  }
}
