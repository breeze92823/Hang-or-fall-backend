// What travels between client and server. Positions are 2 cm integers, angles one byte.
export const POS = 50 // units per metre
export const qPos = (v) => Math.max(-32767, Math.min(32767, Math.round(v * POS)))
export const dPos = (q) => q / POS
const TAU = Math.PI * 2
export const qYaw = (a) => ((Math.round((a / TAU) * 256) % 256) + 256) % 256
export const dYaw = (q) => (q / 256) * TAU
export const qSpeed = (v) => Math.max(0, Math.min(255, Math.round(v * 16)))
export const dSpeed = (q) => q / 16

// Clock stamp: milliseconds, wrapping every 65.5 s.
export const stamp = (ms) => Math.floor(ms) % 65536
// A pose message: [x, y, z, yaw, state, speed, stamp]
export const packPose = (p, yaw, state, speed, ms = 0) => [qPos(p.x), qPos(p.y), qPos(p.z), qYaw(yaw), state, qSpeed(speed), stamp(ms)]

// Client -> server
export const C2S = {
  pose: 'p',
  look: 'look', // { avatar } Bloxity look (JSON string)
  identify: 'id', // { token } signed in or out after joining
  help: 'help', // { target } start a rescue
  push: 'push', // { target }
  scare: 'scare', // { target }
  respawn: 'respawn', // back to the starting room (after death, or from the portal menu)
  revive: 'revive', // { token } a finished revive video
  adReward: 'ad', // { token } a finished coin video
  emote: 'emote', // { id }
  tool: 'tool', // { id, yaw, pitch }
  break: 'break', // { on } an ad covers the game: monsters leave the player alone meanwhile
}
// Server -> client
export const S2C = {
  profile: 'profile', // { coins, stats, daily, signedIn } own save
  coins: 'coins', // { total, lines: [{ text, amount }] }
  correct: 'fix', // [x, y, z] move back: the reported position was not possible
  caught: 'caught', // { id, m } player `id` was caught by monster `m`
  dead: 'dead', // { revive } own death is over, show the death screen
  spawned: 'spawned', // { x, y, z, revived, shield } own position after a respawn or revive
  clear: 'clear', // { area, ms, first } own area clear
  rescue: 'rescue', // { h, t, phase: 'start'|'grip'|'done'|'cancel', from, to, time, reason }
  pushed: 'pushed', // { by, t } you lost your grip
  scared: 'scared', // { by } a scare at you
  used: 'used', // { ability, ok, reason, wait } answer to push / scare / help
  noise: 'noise', // [x, z] something loud on the floor
  revive: 'revive', // { ok, reason }
  notice: 'notice', // { text }
  replaced: 'replaced', // the same player came in again somewhere else: this connection is over
  knobs: 'knobs', // live event values
  run: 'run', // { mode, difficulty, monsters, hub, tools: [{ id, uses }], at: [x, z] } right after joining
  tool: 'tool', // { id, ok, uses, reason, time } answer to a used tool
  thrown: 'thrown', // { id, by, step, path: [[x, y, z], ...], hits: [index, ...], walk } a thrown thing
  horn: 'horn', // { x, y, z, r, by }
  spotted: 'spotted', // {} moved on red: you lose your grip
}
