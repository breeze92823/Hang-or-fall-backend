import { DEFAULT_SETTINGS, PARTY, SOLO, cleanSettings } from "./shared/config.js";
import { nextStage } from "../shared/stages.js";
import { PADS } from "./shared/layout.js";
import { PAD } from "./shared/protocol.js";
import type { HubPad, HubState } from "./state.js";
import type { Save } from "./store.js";

export interface PadHooks {
  save(id: string): Save;
  openCreate(id: string, left: number): void;
  closeCreate(id: string, reason: string): void;
  notice(id: string, text: string, tone?: string): void;
  launch(index: number, pad: HubPad): Promise<void>; // rejects when the run could not start
  created?(index: number): void;
}

// The six doorways. Everything about parties is decided here, on the server's clock:
// empty -> creating (the window is open) -> waiting -> starting -> closed (launching) -> empty.
export class Pads {
  private ends = PADS.map(() => 0);
  private draft: unknown[] = PADS.map((): unknown => null);
  private inside = new Map<string, number>(); // which zone everybody stands in
  private blocked = new Set<string>(); // left or cancelled: step out of the zone first

  constructor(private state: HubState, private hooks: PadHooks) {}

  private pad = (i: number) => this.state.pads[i]!;
  private join(id: string, i: number) {
    this.pad(i).members.push(id);
    this.state.players.get(id)!.pad = i;
  }
  private clock(i: number, seconds: number, now: number) {
    this.ends[i] = now + seconds * 1000;
    this.pad(i).left = Math.ceil(seconds);
  }
  private reset(i: number) {
    const p = this.pad(i);
    for (const id of p.members) {
      const q = this.state.players.get(id);
      if (q) q.pad = -1;
    }
    p.members.clear();
    p.host = "";
    p.left = 0;
    this.draft[i] = null;
    Object.assign(p, { st: PAD.empty, tower: false, stage: DEFAULT_SETTINGS.stage, mode: DEFAULT_SETTINGS.mode, difficulty: DEFAULT_SETTINGS.difficulty, monsters: DEFAULT_SETTINGS.monsters, size: PADS[i].kind === "solo" ? 1 : PARTY.max });
  }

  // The player's position changed zones (-1 = none).
  move(id: string, to: number, now: number) {
    const from = this.inside.get(id) ?? -1;
    if (from === to) return;
    if (to < 0) this.inside.delete(id);
    else this.inside.set(id, to);
    this.blocked.delete(id);
    if (from >= 0) this.remove(id, "walked");
    if (to >= 0) this.enter(id, to, now);
  }

  private enter(id: string, i: number, now: number) {
    const p = this.pad(i);
    if (this.blocked.has(id) || this.state.players.get(id)?.away) return;
    if (PADS[i].kind === "solo") {
      if (p.st !== PAD.empty) return this.hooks.notice(id, "Somebody is about to start here. One moment!");
      Object.assign(p, { host: id, stage: nextStage(this.hooks.save(id)), mode: SOLO.mode, difficulty: SOLO.difficulty, monsters: SOLO.monsters, size: 1, st: PAD.starting });
      this.join(id, i);
      return this.clock(i, SOLO.seconds, now);
    }
    if (p.st === PAD.empty) {
      // Messages are handled one after the other: of two players stepping in together the first gets it.
      p.st = PAD.creating;
      p.host = id;
      this.join(id, i);
      this.clock(i, PARTY.createSeconds, now);
      return this.hooks.openCreate(id, PARTY.createSeconds);
    }
    if (p.st === PAD.creating) return this.hooks.notice(id, "This party is being created. Stay here to join!");
    if (p.st === PAD.closed) return;
    if (p.members.length >= p.size) return this.hooks.notice(id, "This party is full.", "bad");
    this.join(id, i);
    this.afterJoin(i, now);
  }
  private afterJoin(i: number, now: number) {
    const p = this.pad(i);
    if (p.st !== PAD.waiting) return;
    if (p.members.length >= p.size) return this.starting(i, now);
    if (this.ends[i] - now < PARTY.joinExtend * 1000) this.clock(i, PARTY.joinExtend, now);
  }
  private starting(i: number, now: number) {
    this.pad(i).st = PAD.starting;
    this.clock(i, PARTY.startSeconds, now);
  }

  // Out of the party: walked off, pressed Leave, disconnected.
  remove(id: string, reason: string) {
    const q = this.state.players.get(id);
    const i = q?.pad ?? this.state.pads.findIndex((p) => p.members.includes(id));
    if (i < 0) return;
    const p = this.pad(i);
    if (q) q.pad = -1;
    if (p.st === PAD.creating) {
      this.hooks.closeCreate(id, reason);
      this.reset(i);
      return;
    }
    const at = p.members.indexOf(id);
    if (at >= 0) p.members.splice(at, 1);
    if (p.st === PAD.closed) return;
    if (!p.members.length) return this.reset(i);
    if (p.host === id) {
      p.host = p.members[0]!;
      this.hooks.notice(p.host, "You are the host now.");
    }
  }
  // X, Esc or Leave: stays out until the player has left the zone.
  leave(id: string, reason: string) {
    this.blocked.add(id);
    this.remove(id, reason);
  }
  forget(id: string) {
    this.remove(id, "left");
    this.inside.delete(id);
    this.blocked.delete(id);
  }

  setDraft(id: string, settings: unknown) {
    const i = this.state.players.get(id)?.pad ?? -1;
    if (i >= 0 && this.pad(i).st === PAD.creating && this.pad(i).host === id) this.draft[i] = settings;
  }
  create(id: string, settings: unknown, now: number) {
    const i = this.state.players.get(id)?.pad ?? -1;
    if (i < 0 || this.pad(i).st !== PAD.creating || this.pad(i).host !== id) return false; // also a second press
    const p = this.pad(i);
    const { map, ...clean } = cleanSettings(settings, this.hooks.save(id));
    void map; // follows from the stage
    Object.assign(p, clean, { st: PAD.waiting });
    this.clock(i, PARTY.waitSeconds, now);
    this.hooks.closeCreate(id, "created");
    this.hooks.created?.(i);
    // Whoever already stands here joins.
    for (const [other, where] of this.inside) {
      if (where !== i || other === id || this.blocked.has(other) || this.state.players.get(other)?.away) continue;
      if (p.members.length >= p.size) this.hooks.notice(other, "This party is full.", "bad");
      else this.join(other, i);
    }
    this.afterJoin(i, now);
    return true;
  }
  startNow(id: string, now: number) {
    const i = this.state.players.get(id)?.pad ?? -1;
    if (i >= 0 && this.pad(i).st === PAD.waiting && this.pad(i).host === id) this.starting(i, now);
  }

  tick(now: number) {
    this.state.pads.forEach((p, i) => {
      if (p.st === PAD.empty) return;
      const left = Math.max(0, Math.ceil((this.ends[i] - now) / 1000));
      if (p.st !== PAD.closed && p.left !== left) p.left = left;
      if (now < this.ends[i]) return;
      if (p.st === PAD.creating) this.create(p.host, this.draft[i], now);
      else if (p.st === PAD.waiting) this.starting(i, now);
      else if (p.st === PAD.starting) void this.launch(i);
    });
  }
  private async launch(i: number) {
    const p = this.pad(i);
    p.st = PAD.closed;
    p.left = 0;
    this.ends[i] = Infinity;
    try {
      await this.hooks.launch(i, p);
      for (const id of p.members) this.blocked.add(id);
      setTimeout(() => this.reset(i), PARTY.resetSeconds * 1000);
    } catch (err) {
      console.warn("[hub] run could not start", err);
      if (!p.members.length) return this.reset(i);
      if (!p.members.includes(p.host)) p.host = p.members[0]!;
      for (const id of p.members) this.hooks.notice(id, "The run could not start. Trying again soon.", "bad");
      p.st = PAD.waiting;
      this.clock(i, PARTY.retrySeconds, Date.now());
      // Solo has no waiting state: count down again.
      if (PADS[i].kind === "solo") p.st = PAD.starting;
    }
  }
}
