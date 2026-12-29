// The stages: worlds, stars, unlocks and Coins. Used by the runs and by the hub, on both sides.
// The halls themselves are in stages/NN.js, one file each, loaded when they are played.
import INFO from './stages/index.js'

export const PER_WORLD = 6 // five stages and a finale
export const WORLDS = [
  { id: 'pillars', name: 'PILLAR HALLS', title: 'Pillar Halls', about: 'Learn to hang, climb and jump.', badge: ['Pillar Climber', '🧗'] },
]
export const STAGES = INFO.map((q, i) => {
  const world = Math.floor(i / PER_WORLD)
  const step = (i % PER_WORLD) + 1
  return { ...q, n: i + 1, world, step, code: `${world + 1}-${step}`, finale: step === PER_WORLD, par: Math.ceil((q.expert * 1.65) / 5) * 5 }
})
export const LAST_STAGE = STAGES.length
export const stageOf = (n) => STAGES[n - 1] ?? null
export const worldOf = (n) => WORLDS[stageOf(n)?.world ?? 0] ?? WORLDS[0]

const loadedStages = new Map()
// The hall of a stage. Kept: it is plain data and the server plays the same ones again and again.
export function loadStage(n) {
  const id = stageOf(n) ? n : 1
  if (!loadedStages.has(id)) {
    const p = import(`./stages/${String(id).padStart(2, '0')}.js`).then((m) => m.default)
    loadedStages.set(id, p)
    p.catch(() => loadedStages.delete(id)) // a lost connection: try again next time
  }
  return loadedStages.get(id)
}

// --- Stars: three per stage, kept in the save as bits (hub save `stages`: { "1": { s, b, n } }) ------
export const STAR = { clear: 1, fast: 2, clean: 4 }
export const STAR_TEXT = { 1: 'Clear it', 2: 'Beat the time', 4: 'Never touch the floor' }
export const countStars = (bits = 0) => (bits & 1) + ((bits >> 1) & 1) + ((bits >> 2) & 1)
export const starsFor = (n, ms, touchedFloor) => STAR.clear | (ms > 0 && ms <= (stageOf(n)?.par ?? 0) * 1000 ? STAR.fast : 0) | (touchedFloor ? 0 : STAR.clean)
export const totalStars = (save) => Object.values(save?.stages ?? {}).reduce((k, q) => k + countStars(q.s), 0)
export const cleared = (save, n) => !!((save?.stages?.[n]?.s ?? 0) & STAR.clear)
export const highestCleared = (save) => Object.keys(save?.stages ?? {}).reduce((k, n) => (cleared(save, n) ? Math.max(k, Number(n)) : k), 0)

// --- Unlocks: one after the other; a finale also needs stars -------------------------------------------
export const starsNeeded = (n) => (stageOf(n)?.finale ? (stageOf(n).world + 1) * 9 - 1 : 0)
export const stageUnlocked = (save, n) => {
  if (!stageOf(n)) return false
  return n === 1 || cleared(save, n) || (cleared(save, n - 1) && totalStars(save) >= starsNeeded(n))
}
// What "Continue" plays: the first stage not cleared yet, or the last one open.
export function nextStage(save) {
  for (const { n } of STAGES) if (!cleared(save, n)) return stageUnlocked(save, n) ? n : Math.max(1, n - 1)
  return LAST_STAGE
}

// --- Coins ------------------------------------------------------------------------------------------------
export const STAGE_COINS = { base: 60, step: 8, again: 0.4, star: 15 } // `again` = share for a stage already cleared
export const stageCoins = (n, first) => Math.round((STAGE_COINS.base + STAGE_COINS.step * (n - 1)) * (first ? 1 : STAGE_COINS.again))
