// Game rules shared by the client and the server. This folder (src/shared) is the
// source of truth; the backend keeps a copy (`npm run sync:shared` there, and its
// tests fail when the copies differ). No imports from outside this folder.

export const GAME_SLUG = 'hang-or-fall' // the id registered on bloxity.io
export const GAME_TITLE = 'Hang or Fall'
export const ROOM_NAME = 'hall'
export const ROOM_MAX_CLIENTS = 10

// --- Movement (metres, seconds) ---------------------------------------------------
export const MOVE = {
  height: 1.8,
  radius: 0.38,
  gravity: 18,
  walkSpeed: 5.6,
  accel: 48,
  decel: 52,
  airAccel: 14,
  jumpSpeed: 6.6, // apex 1.21 m
  coyoteTime: 0.13,
  jumpBuffer: 0.16,
  maxFall: 26,
  hardLanding: 9, // m/s of downward speed that counts as a fall
  hardLandingStun: 0.35,
  climbSpeed: 3.4,
}

// Hanging from a pipe. Hands hold the pipe centre; the feet hang `reach` below it.
export const HANG = {
  reach: 2.05,
  speed: 2.75, // hand-over-hand speed
  rushSpeed: 3.25, // after `rushTime` of steady travel
  rushTime: 1.6,
  accel: 9,
  decel: 13,
  gripPitch: 0.62, // m between two hand grips
  grabRadius: 0.8, // horizontal auto-grab distance from the raised hands
  grabUp: 0.6, // the pipe may be this far above the hands ...
  grabDown: 0.75, // ... or this far below them
  grabTime: 0.13, // s to ease into the grip
  jumpUp: 5.0,
  jumpForward: 5.3,
  jumpRegrabDelay: 0.22, // s before the pipe you left can be caught again
  dropRegrabDelay: 0.7, // s without any auto-grab after dropping on purpose
  turnDot: 0.42, // how well the stick must match a side pipe to turn into it
  slipTime: 1.1, // s a pushed player hangs by one hand and cannot move
}

// --- Safety limits the server applies to reported movement ----------------------------
export const GUARD = {
  maxSpeed: 11, // m/s horizontal, averaged over `window`
  window: 1.0,
  slack: 3.0, // m allowed on top (latency bursts)
  maxRise: 7.5, // m/s upward
  hangTolerance: 1.1, // m between a hanging player's hands and the nearest pipe
  strikes: 3, // rejected reports before the server moves the player back
}

// --- Monsters ----------------------------------------------------------------------------
export const MONSTER = {
  perArea: 2,
  radius: 1.0, // room it keeps to pillars and walls
  apart: 3.2, // m two of them keep between each other on the floor ...
  apartSpeed: 1.6, // ... by stepping aside this fast (m/s)
  patrolSpeed: 2.6,
  investigateSpeed: 5.2,
  chaseSpeed: 7.4, // faster than a running player
  accel: 16,
  turnSpeed: 5.5,
  sightRange: 24,
  sightAngle: 1.25, // rad either side of the head
  feelRange: 6, // notices anyone this close, whatever the angle
  hearRun: 13,
  hearLanding: 34,
  loseTime: 3.5, // s without sight before giving up
  investigateTime: 5,
  catchRange: 1.55,
  catchTime: 1.7, // s the catch animation lasts before the player is dead
  restTime: 2.2, // s a monster stays with its catch
  farLadderBias: 0.62, // share of patrol points picked in the open space by the far ladder
  // One of the pair prowls where the players are, so there is something to see and to fear.
  stalkShare: 0.8, // share of its patrol points picked near a player
  stalkRange: [3, 12], // m from that player
  // Pipe trips: at random, one monster of the area at a time.
  climbEvery: [28, 60], // s between trips
  warnTime: 2.2, // s of growling and scratching at the pillar first
  climbTime: 2.4,
  swingSpeed: 2.05, // slower than a player's hand-over-hand
  swingTime: [14, 26],
  dropWarnTime: 1.0,
  dropTime: 1.0,
  pipeCatchRange: 1.35,
  pillarStop: 0.9, // m before a pillar where it turns round on a pipe (its knees need the room)
  length: 4.4, // hands to feet when hanging
}

// --- Rescue ---------------------------------------------------------------------------------
export const RESCUE = {
  range: 3.6, // horizontal distance between the hanging helper and the fallen player
  maxDepth: 9.5, // m the fallen player may be below the pipe (the whole pit)
  time: 2.8, // s from the reach to standing on the pipe
  helperMove: 1.2, // m the helper may shift before it cancels
  targetMove: 2.2, // m the fallen player may run before it cancels
  gripPhase: 0.3, // share of `time` spent reaching down before the hands meet
}

// --- Coins: every amount in the game ----------------------------------------------------------
export const COINS = {
  stranger: 20, // a stage cleared in a hall opened without the hub (runs from the hub: stages.js)
  rescue: 12,
  rescuePaidPerRun: 3, // paid rescues per run ...
  rescuePairCooldown: 300, // ... and s before the same pair pays again
  daily: [50, 75, 100, 125, 150, 175, 250], // by streak day, then stays at the last
  rewardedAd: 40,
  max: 1e9,
}

// Push and Scare: paid with Coins (never Gems/Robux).
export const ABILITIES = {
  push: { key: 'F', price: 25, cooldown: 12, range: 4.5, victimImmunity: 25 },
  scare: { key: 'G', price: 35, cooldown: 20, range: 9, victimImmunity: 40, time: 1.3 },
}

// Revive after a rewarded video.
export const REVIVE = { perRun: 1, shield: 4 }

// While an ad covers the game the player is out of reach, for a while and not all the time.
export const AD_BREAK = { max: 90, cooldown: 100 } // s

export const RECONNECT_SECONDS = 25
export const POSE_HZ = 12 // client -> server pose reports, also the server's patch rate

// Leaderboards (Bloxity boards and the saved doc fields behind them).
export const BOARDS = [
  { id: 'fastest_area1', label: 'Fastest Pillar Hall', order: 'asc', mode: 'best', format: 'time', reset: 'weekly' },
  { id: 'hub_stage', label: 'Highest stage', order: 'desc', mode: 'best', format: 'number', reset: 'none' },
  { id: 'areas_cleared', label: 'Stages cleared', order: 'desc', mode: 'sum', format: 'number', reset: 'weekly' },
  { id: 'rescues', label: 'Rescues', order: 'desc', mode: 'sum', format: 'number', reset: 'weekly' },
]

// Player movement states as sent over the network.
export const ST = { ground: 0, air: 1, hang: 2, ladder: 3, rescuer: 4, rescued: 5, caught: 6, dead: 7, dangle: 8 }
// Monster states.
export const MS = { patrol: 0, investigate: 1, chase: 2, catch: 3, warn: 4, climb: 5, swing: 6, dropWarn: 7, drop: 8, rest: 9, stun: 10 }

export const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v)
export function mulberry32(seed) {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}
export const dailyAmount = (day) => COINS.daily[Math.min(Math.max(1, day), COINS.daily.length) - 1]
