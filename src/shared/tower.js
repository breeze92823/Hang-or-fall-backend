// The Endless Tower: floor after floor, the same for everybody for a week. Nobody starts over: who
// is caught waits, and is back on the next floor if a teammate gets there. Both sides use this.
import { mulberry32 } from './rules.js'
import { LAST_STAGE, cleared } from './stages.js'

export const TOWER = { needs: 12, coins: 20, step: 6, max: 140, rest: 5, hurry: 75, xp: 40 } // `needs`: stage that opens it; s, s
export const towerOpen = (save) => cleared(save, TOWER.needs)
export const weekOf = (ms) => Math.floor((Math.floor(ms / 86_400_000) + 3) / 7) // starts on Monday, UTC
// Deeper halls the higher you get, never the same one twice in a row.
export function towerStage(week, floor) {
  let last = 0
  for (let f = 1; f <= floor; f++) {
    const hi = Math.min(LAST_STAGE, 7 + f * 4)
    const lo = Math.min(Math.max(3, hi - 11), LAST_STAGE)
    let n = lo + Math.floor(mulberry32(week * 977 + f * 31)() * (hi - lo + 1))
    if (n === last) n = n === hi ? lo : n + 1
    last = n
  }
  return last
}
export const towerCoins = (floor) => Math.min(TOWER.max, TOWER.coins + TOWER.step * floor)

// --- World challenges: a finale once more, in another mode. Paid once each ------------------------------
export const TRIAL_MODES = ['hyper', 'redlight', 'chained']
export const trialCoins = (world) => 120 + 40 * world
export const trialId = (world, mode) => `${world + 1}:${mode}`
