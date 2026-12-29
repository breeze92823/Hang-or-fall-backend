// What the later worlds do to you. The same rules on both sides: the browser shows them and lets
// go at once, the server makes sure of it (HallRoom.stepHazards). Everything that moves or blows
// follows one clock (hazardTime), so nothing about it has to be sent.
export const RUST = { hold: 2.7, back: 7, forget: 1.2 } // s until it breaks, until it is back, until it forgets a grip
export const STEAM = { period: 5.2, on: 1.7, warn: 0.7, reach: 0.75 } // s, s, s, m along the pipe
export const ICE = { hold: 2.2, slow: 0.6, decel: 2.2, accel: 5, faster: 1.14 } // s below `slow` m/s before the hands slip
export const FLOOD = { walk: 0.64, hear: 1.7 }
export const SHUTTLE = { stub: 0.9, half: 1.2, swing: 1.4, period: 8 }

// Seconds since a fixed moment on the server's clock, times the pace of the run. Wraps every
// day; every period is short, so nobody notices.
export const hazardTime = (ms, pace = 1) => ((ms % 86_400_000) / 1000) * pace

// 0 = quiet, 1 = about to blow, 2 = blowing
export function steamPhase([, , phase], t) {
  const k = (((t / STEAM.period + phase) % 1) + 1) % 1 * STEAM.period
  return k < STEAM.on ? 2 : k > STEAM.period - STEAM.warn ? 1 : 0
}
export const shuttleAt = ([, , , swing, period, phase], t) => Math.sin((t / period + phase) * Math.PI * 2) * swing
