// The one place for every hub number: prices, tool and upgrade values, unlock rules, coin
// bonuses, timers. Shared by client and server (`npm run sync:hub` in the backend copies this
// folder; test/Hub.test.ts fails when the copies differ). The only import from outside
// this folder is the list of stages, which lies at the same place on both sides.
//
// Everything costs Coins earned by playing. Nothing here may ever be sold for Gems, Robux or
// real money (see CLAUDE.md).
import { STAGES, WORLDS, nextStage, stageCoins, stageOf, stageUnlocked, worldOf } from '../../shared/stages.js'
import { towerOpen } from '../../shared/tower.js'

export const HUB_ROOM = 'hub'
export const HUB_MAX_CLIENTS = 10 // players per hub room; one more opens another room

// --- What a run can be ---------------------------------------------------------------------
export const MAPS = WORLDS // a run's `map` is the world its stage belongs to
export const MODES = [
  { id: 'standard', name: 'STANDARD', label: 'Standard', needs: 0, about: '' },
  { id: 'chained', name: 'CHAINED', label: 'Chained', needs: 1, badge: 'NEW', about: 'Your team is chained together. Move as one!' },
  { id: 'redlight', name: 'RED LIGHT GREEN LIGHT', label: 'Red Light Green Light', needs: 1, about: 'Freeze on red. The monster sees every move.' },
  { id: 'hyper', name: 'HYPER', label: 'Hyper', needs: 1, about: 'Everything runs faster. You too.' },
] // `needs` = escapes (any difficulty) that unlock it
export const DIFFICULTIES = [
  { id: 'easy', name: 'EASY', color: '#5cd3ff', about: 'Closer pipes, easier grabs and slower monsters.', badge: 'RECOMMENDED', coins: 1, needs: null },
  { id: 'normal', name: 'NORMAL', color: '#ffd23f', about: 'Wider gaps, shorter grabs and faster monsters.', coins: 1.5, needs: null },
  { id: 'hard', name: 'HARD', color: '#ff5a4f', about: 'Long jumps, tiny margins and relentless monsters.', coins: 2.2, needs: { difficulty: 'normal', escapes: 2 } },
]
export const MONSTERS = { min: 1, max: 3, def: 1, coins: { 1: 1, 2: 1.35, 3: 1.75 } } // coins = reward multiplier
export const PARTY = {
  min: 1, max: 6, def: 4, // 1 = alone, but with a stage, mode and difficulty of your choice
  createSeconds: 25, // then the party is created with the settings chosen so far
  waitSeconds: 20, // waiting for others before the countdown
  joinExtend: 8, // somebody joining leaves at least this long
  startSeconds: 3,
  retrySeconds: 10, // after a failed start
  resetSeconds: 1.5, // the pad stays closed this long after a launch
}
export const SOLO = { seconds: 3, mode: 'standard', difficulty: 'easy', monsters: 1 }
export const DEFAULT_SETTINGS = { stage: 1, map: WORLDS[0].id, mode: 'standard', difficulty: 'easy', size: PARTY.def, monsters: MONSTERS.def, tower: false }

// What the gameplay really does today. A choice that is not listed here still launches (as a
// standard run) but is marked "not in the game yet", pays no bonus and sets no Best Time, so
// boards and coins stay honest. The gameplay side adds an id here once it applies it.
export const GAME_SUPPORT = {
  modes: ['standard', 'chained', 'redlight', 'hyper'],
  difficulties: ['easy', 'normal', 'hard'],
  monsters: [1, 2, 3],
}

// --- Money for a run ------------------------------------------------------------------------
export const REWARDS = {
  // for clearing a stage: shared/stages.js stageCoins
  cashBoost: 2, // the 2X CASH upgrade
}

// --- Tools ----------------------------------------------------------------------------------
// price: coins to unlock. refill: [count, coins] offers. uses: free uses on unlock.
export const TOOLS = [
  { id: 'pebbles', name: 'PEBBLES', price: 0, uses: 0, refill: [[1, 5], [5, 25]], text: 'Throw one onto the metal floor. The clang lures the monster away.' },
  { id: 'bottles', name: 'BOTTLES', price: 150, uses: 3, refill: [[1, 12], [5, 55]], text: 'Shatters on the metal floor. Louder than a pebble: it keeps the monster there longer.' },
  { id: 'toy', name: 'WIND-UP TOY', price: 300, uses: 3, refill: [[1, 20], [5, 90]], text: 'Toss it down. It waddles across the floor, rattling the whole time.' },
  { id: 'horn', name: 'AIR HORN', price: 450, uses: 3, refill: [[1, 30], [5, 135]], text: "One blast stuns the monster below you for 5s. It can't be stunned again for 8s." },
  { id: 'boots', name: 'SILENT BOOTS', price: 900, uses: 3, refill: [[1, 35], [5, 160]], text: 'For {boots}s your steps and landings on the metal floor are muffled. A chase already on keeps going.' },
  { id: 'rope', name: 'RESCUE ROPE', price: 250, endless: true, perRoom: 1, text: 'Pull a fallen teammate back up to your pipe from further away. Once per room.' },
  { id: 'hook', name: 'SAFETY HOOK', price: 600, uses: 3, refill: [[1, 30], [5, 135]], text: 'Clips you to the pipe for {hook}s. Nothing can make you fall while it holds.' },
]
export const TOOL_VALUES = { hornStun: 5, hornImmunity: 8, pebbleLure: 1, bottleLure: 1.8 }
export const LOADOUT = { open: 3, max: 4, slotPrice: 1200 }
export const MAX_USES = 9999

// --- Upgrades: values[0] is without the upgrade, then levels 1 to 3 --------------------------
export const UPGRADE_PRICES = [150, 400, 900]
const pct = (v) => (v ? `+${v}%` : 'NORMAL')
const sec = (v) => `${v}S`
const studs = (v) => `${v} STUDS`
export const UPGRADES = [
  { id: 'range', name: 'THROWING RANGE', text: 'Pebbles and bottles fly further.', values: [0, 10, 20, 30], show: pct },
  { id: 'bounces', name: 'PEBBLE BOUNCES', text: 'More loud bounces per pebble.', values: [1, 2, 3, 4], show: (v) => `${v} BOUNCE${v > 1 ? 'S' : ''}` },
  { id: 'battery', name: 'TOY BATTERY', text: 'The wind-up toy runs longer.', values: [6, 7, 8, 9], show: sec, tool: 'toy' },
  { id: 'radius', name: 'HORN RADIUS', text: 'The air horn stuns from further away.', values: [10, 11, 12, 13], show: studs, tool: 'horn' },
  { id: 'reach', name: 'ROPE REACH', text: 'Throw the rescue rope further.', values: [12, 14, 16, 18], show: studs, tool: 'rope' },
  { id: 'rescue', name: 'RESCUE SPEED', text: 'Pull teammates up faster.', values: [3, 2.8, 2.6, 2.4], show: (v) => `${v.toFixed(1)}S` },
  { id: 'silent', name: 'SILENT DURATION', text: 'Silent Boots stay quiet longer.', values: [3, 4, 5, 6], show: sec, tool: 'boots' },
  { id: 'hold', name: 'HOOK DURATION', text: 'The safety hook holds longer.', values: [4, 5, 6, 7], show: sec, tool: 'hook' },
]

// --- Shop: one-off boosts and bundles ---------------------------------------------------------
export const SHOP = [
  { id: 'cash2', name: '2X CASH', price: 2500, once: true, text: 'Every escape pays double. Yours forever.' },
  { id: 'slot4', name: 'LOADOUT SLOT 4', price: LOADOUT.slotPrice, once: true, text: 'Take a fourth tool into every run.' },
  { id: 'sack', name: 'PEBBLE SACK', price: 110, give: { pebbles: 25 }, text: '25 pebbles for the price of 22.' },
  { id: 'crate', name: 'SUPPLY CRATE', price: 260, crate: 3, text: '+3 uses for every tool you have unlocked.' },
]

// --- Style: only looks, never an advantage. Coins like everything else -------------------------
// `grip`: what flies when a hand takes hold; `rope`: the colour of the rescue rope; `finish`:
// what happens over your head when you clear a stage. The whole team sees them.
export const STYLES = [
  { id: 'grip-sparks', kind: 'grip', name: 'SPARKS', price: 600, colors: ['#ffdf8a', '#ff9a3c'], text: 'Sparks at every grip.' },
  { id: 'grip-frost', kind: 'grip', name: 'FROST', price: 900, colors: ['#e8f8ff', '#8fd3ff'], text: 'A puff of ice crystals.' },
  { id: 'grip-embers', kind: 'grip', name: 'EMBERS', price: 1200, colors: ['#ff5a2a', '#ffb02e'], text: 'Glowing embers fall from your hands.' },
  { id: 'grip-gold', kind: 'grip', name: 'GOLD DUST', price: 2200, colors: ['#ffd62e', '#fff3b0'], text: 'Leave gold on every pipe.' },
  { id: 'grip-star', kind: 'grip', name: 'STARDUST', price: 3500, colors: ['#c79bff', '#7ff6f2', '#ffffff'], text: 'A trail out of this world.' },
  { id: 'rope-red', kind: 'rope', name: 'RED ROPE', price: 300, colors: ['#d8392b'], text: 'A bright red rescue rope.' },
  { id: 'rope-neon', kind: 'rope', name: 'NEON ROPE', price: 800, colors: ['#3dfff0'], text: 'Nobody misses this one in the dark.' },
  { id: 'rope-steel', kind: 'rope', name: 'STEEL CABLE', price: 1200, colors: ['#aab4bc'], text: 'For heavy friends.' },
  { id: 'rope-gold', kind: 'rope', name: 'GOLDEN ROPE', price: 2500, colors: ['#ffcf3a'], text: 'Rescue in style.' },
  { id: 'finish-confetti', kind: 'finish', name: 'CONFETTI', price: 500, colors: ['#ff5a4f', '#ffd23f', '#5cd3ff', '#48d66a'], text: 'Confetti when you clear a stage.' },
  { id: 'finish-fireworks', kind: 'finish', name: 'FIREWORKS', price: 1500, colors: ['#ff8a3c', '#ffe08a', '#ff5ad0'], text: 'A small firework under the ceiling.' },
  { id: 'finish-coins', kind: 'finish', name: 'COIN RAIN', price: 2400, colors: ['#ffd62e'], text: 'It rains gold. Only for show!' },
]
export const STYLE_KINDS = { grip: 'GRIP EFFECT', rope: 'RESCUE ROPE', finish: 'FINISH EFFECT' }

// --- Free coins -------------------------------------------------------------------------------
export const GIFTS = [25, 35, 45, 60, 75, 90, 150] // by day of the streak; the last one repeats
export const VIDEO_COINS = 40 // a rewarded video, only inside Bloxity

// --- Season -------------------------------------------------------------------------------------
export const SEASON = {
  id: 1, name: 'SEASON 1', ends: Date.UTC(2027, 3, 1),
  xp: { escape: 100, minute: 4 }, // times the difficulty's coin factor / per minute online
  tiers: [ // free for everyone, claimed in order of XP
    { xp: 60, coins: 40 }, { xp: 150, give: { pebbles: 10 } }, { xp: 300, coins: 80 }, { xp: 500, give: { pebbles: 20 } }, { xp: 750, coins: 150 },
    { xp: 1050, give: { pebbles: 30 } }, { xp: 1400, coins: 250 }, { xp: 1800, coins: 300 }, { xp: 2300, give: { pebbles: 60 } }, { xp: 3000, coins: 600 },
  ],
}

// --- Boards in the hall (real saves from the database) -------------------------------------------
export const BOARD_ROWS = 7
export const BOARD_REFRESH = 30 // s
// The same results on Bloxity's own boards. Ids are permanent there; at most 10 per game,
// 4 of them already belong to the runs (shared/rules.js BOARDS).
export const HUB_BOARDS = [
  { id: 'hub_escapes', label: 'Most escapes', order: 'desc', mode: 'latest', format: 'number', reset: 'none' },
  { id: 'hub_minutes', label: 'Most minutes played', order: 'desc', mode: 'latest', format: 'number', reset: 'none' },
  // One stage only, so the times can be compared. Times of every stage: the board in the hall.
  { id: 'tower_floor', label: 'Endless Tower: highest floor', order: 'desc', mode: 'best', format: 'number', reset: 'weekly' },
  { id: 'hub_best_easy', label: 'Stage 1-1: Easy', order: 'asc', mode: 'best', format: 'time', reset: 'none' },
  { id: 'hub_best_normal', label: 'Stage 1-1: Normal', order: 'asc', mode: 'best', format: 'time', reset: 'none' },
  { id: 'hub_best_hard', label: 'Stage 1-1: Hard', order: 'asc', mode: 'best', format: 'time', reset: 'none' },
]

// Bloxity draws its own Settings, Invite and friends buttons over the game and does not publish
// games that draw them too (docs, "Platform UI rules"). Inside Bloxity the hub hides its own.
export const HIDE_PLATFORM_DUPLICATES = true

// --- Movement ------------------------------------------------------------------------------------
export const WALK = { speed: 5.6, run: 8.2, accel: 42, gravity: 20, jump: 7.4, radius: 0.42 }
export const HUB_RECONNECT_SECONDS = 20

// --- Helpers used on both sides ---------------------------------------------------------------------
export { STAGES, stageOf }
export const byId = (list, id) => list.find((x) => x.id === id) ?? null
export const upgradeValue = (id, level = 0) => byId(UPGRADES, id).values[Math.max(0, Math.min(3, level | 0))]
export const upgradePrice = (level) => UPGRADE_PRICES[level] ?? null // price of the step after `level`
export const toolText = (tool, upgrades = {}) => tool.text.replace('{boots}', upgradeValue('silent', upgrades.silent)).replace('{hook}', upgradeValue('hold', upgrades.hold))

export const blankSave = () => ({ tools: { pebbles: 5 }, loadout: ['pebbles'], slots: LOADOUT.open, upgrades: {}, cash2: false, stages: {}, trials: [], tower: { week: 0, best: 0, all: 0 }, styles: [], wear: { grip: '', rope: '', finish: '' }, escapes: { easy: 0, normal: 0, hard: 0 }, runs: 0, giftDay: -1, giftStreak: 0, xp: 0, tier: 0, season: SEASON.id })
export const totalEscapes = (save) => Object.values(save.escapes).reduce((a, b) => a + b, 0)
export const modeUnlocked = (save, id) => { const m = byId(MODES, id); return !!m && totalEscapes(save) >= m.needs }
export const difficultyUnlocked = (save, id) => { const d = byId(DIFFICULTIES, id); return !!d && (!d.needs || (save.escapes[d.needs.difficulty] ?? 0) >= d.needs.escapes) }

// Checks party settings against limits and one player's unlocks. Anything not allowed falls back
// to the default, so a tampered client can never get more than the host has earned.
export function cleanSettings(raw, save) {
  const s = { ...DEFAULT_SETTINGS, stage: nextStage(save) }
  s.map = worldOf(s.stage).id
  if (!raw || typeof raw !== 'object') return s
  if (Number.isInteger(raw.stage) && stageUnlocked(save, raw.stage)) (s.stage = raw.stage), (s.map = worldOf(raw.stage).id)
  if (modeUnlocked(save, raw.mode)) s.mode = raw.mode
  if (difficultyUnlocked(save, raw.difficulty)) s.difficulty = raw.difficulty
  if (Number.isInteger(raw.size)) s.size = Math.max(PARTY.min, Math.min(PARTY.max, raw.size))
  if (Number.isInteger(raw.monsters)) s.monsters = Math.max(MONSTERS.min, Math.min(MONSTERS.max, raw.monsters))
  if (raw.tower === true && towerOpen(save)) Object.assign(s, { tower: true, mode: 'standard' })
  s.monsters = Math.max(s.monsters, stageOf(s.stage).monsters ?? 1)
  return s
}
export const applied = (run) => ({
  mode: GAME_SUPPORT.modes.includes(run.mode),
  difficulty: GAME_SUPPORT.difficulties.includes(run.difficulty),
  monsters: GAME_SUPPORT.monsters.includes(run.monsters),
})
// Coins for clearing a stage; `first` = never cleared before. Bonuses count only for what the game
// really applied.
export function escapeCoins(run, save, first = false) {
  const ok = applied(run)
  const base = stageCoins(run.stage ?? 1, first) * (ok.difficulty ? byId(DIFFICULTIES, run.difficulty).coins : 1) * (ok.monsters ? MONSTERS.coins[run.monsters] ?? 1 : 1)
  return Math.round(base * (save.cash2 ? REWARDS.cashBoost : 1))
}
