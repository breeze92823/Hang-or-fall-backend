// What a run started from the hub changes: difficulty, mode, number of monsters, tools.
// Used by both sides. The hub's own numbers (prices, upgrade levels) are in src/hub/shared.
import { MONSTER } from './rules.js'

export const STUD = 0.36 // m; a player is 5 studs tall, as in the reference images

// Easy is the game as it was tuned (tools/check-maze.mjs). The others widen the jump gaps, make
// the hands less forgiving and the monsters faster.
export const DIFFICULTY = {
  easy: { gapExtra: 0, gapMax: 9, grab: 1, aimDot: 0.86, monster: { speed: 1, sight: 1, hear: 1 } },
  normal: { gapExtra: 0.3, gapMax: 3.2, grab: 0.86, aimDot: 0.91, monster: { speed: 1.12, sight: 1.15, hear: 1.15 } },
  hard: { gapExtra: 0.6, gapMax: 3.35, grab: 0.72, aimDot: 0.95, monster: { speed: 1.25, sight: 1.35, hear: 1.35 } },
}
export const MODE = {
  standard: { pace: 1 },
  hyper: { pace: 1.3 }, // time itself runs faster for players and monsters, so every jump keeps its shape
  redlight: { pace: 1, light: true },
  chained: { pace: 1, chain: true },
}
export const DEFAULT_RUN = { mode: 'standard', difficulty: 'easy', monsters: MONSTER.perArea }

export function rulesOf(run) {
  const mode = MODE[run?.mode] ? run.mode : 'standard'
  const difficulty = DIFFICULTY[run?.difficulty] ? run.difficulty : 'easy'
  const monsters = Math.max(1, Math.min(3, Math.round(Number(run?.monsters) || DEFAULT_RUN.monsters)))
  return { mode, difficulty, monsters, ...DIFFICULTY[difficulty], ...MODE[mode] }
}

// Red Light Green Light. Seconds; moving on red (after `grace`) costs you your grip.
export const LIGHT = { off: 0, green: 1, yellow: 2, red: 3, greenTime: [7, 12], yellowTime: 1.3, redTime: [3, 4.5], grace: 0.45, allowed: 0.22, dropTime: 1.6 }

// Chained: neighbours in the team are tied together.
export const CHAIN = { length: 7, dangle: 4.7, climb: 1.5, breakAt: 12, joinAt: 5, drag: 0.55 }

// Tools. Distances in metres, times in seconds. `quiet` between two uses of the same tool.
export const TOOL = {
  pebbles: { speed: 10.5, range: 24, lure: 1, quiet: 0.6 },
  bottles: { speed: 9.5, range: 36, lure: 1.8, quiet: 0.8 },
  toy: { speed: 6, range: 20, walk: 1.1, rattle: 0.8, quiet: 1.5 },
  horn: { quiet: 1.2 },
  boots: { quiet: 1 },
  rope: { quiet: 1 },
  hook: { quiet: 1 },
}
// After a clear: once half of the team wants to go on, the others have this long to finish.
export const VOTE_SECONDS = 60
export const VOTE = { next: 1, again: 2 }
// Bits of PlayerState.fx
export const FX = { boots: 1, hook: 2 }
