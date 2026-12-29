// Messages between the hub and its server. Positions use the same packing as the runs
// (src/shared/protocol.js packPose): [x, y, z, yaw, state, speed, stamp].
export const PAD = { empty: 0, creating: 1, waiting: 2, starting: 3, closed: 4 }

// Client -> server
export const H2S = {
  pose: 'p',
  look: 'look', // { avatar }
  identify: 'id', // { token } signed in or out after joining
  emote: 'emote', // { id }
  draft: 'draft', // settings so far, so a party that creates itself uses them
  create: 'create', // settings: create the party now
  cancel: 'cancel', // close the Create Party window
  leave: 'leave', // leave the party (Leave button)
  start: 'start', // host: Start Now
  buy: 'buy', // { n, kind: 'tool'|'refill'|'upgrade'|'shop'|'gift'|'season'|'style', id, i }
  loadout: 'loadout', // { n, tools: [ids] }
  wear: 'wear', // { n, kind, id } put a style on; id '' = none
  video: 'video', // { token } a finished rewarded video
  seen: 'seen', // the result of the last run has been shown
  times: 'times', // { stage } the best times of a stage, for the board
  dev: 'dev', // development server only: { coins } | { result }
}
// Server -> client
export const S2H = {
  profile: 'profile', // { coins, save, signedIn, stats, last, day }
  answer: 'answer', // { n, ok, reason, coins, save, gained } to buy / loadout
  create: 'create', // { left } you reserved a pad: open the window
  cancelled: 'cancelled', // { reason }
  boards: 'boards', // { played, escapes, best: { easy: { standard: [] } } }
  times: 'times', // { stage, rows }
  launch: 'launch', // { roomId, run } everybody in the party goes there
  failed: 'failed', // { text } the run could not start
  notice: 'notice', // { text, tone }
  fix: 'fix', // [x, y, z]
  coins: 'coins', // { coins, gained }
}
