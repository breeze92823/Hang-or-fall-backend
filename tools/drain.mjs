// A deploy in the middle of a run: `npm run build && node tools/drain.mjs`. The room must lock,
// let the player inside a hall go on, and close once they are out.
process.env.PORT = '2598'
const { listen } = await import('@colyseus/tools')
const { matchMaker } = await import('colyseus')
const { Client } = await import('@colyseus/sdk')
const app = (await import('../build/app.config.js')).default
await listen(app)
const room = await new Client('ws://localhost:2598').joinOrCreate('hall', {})
room.reconnection.enabled = false
let left = null
let notice = ''
room.onMessage('*', (t, m) => { if (t === 'notice') notice = m.text })
room.onLeave((code) => (left = code))
const local = matchMaker.getLocalRoomById(room.roomId)
const me = local.state.players.get(room.sessionId)
me.z = -30 * 50 // inside hall 1
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
void matchMaker.gracefullyShutdown().catch(() => {})
await sleep(5000)
const during = { left, notice, locked: local.locked }
let refused = false
try { await new Client('ws://localhost:2598').joinById(room.roomId, {}) } catch { refused = true }
me.z = 10 * 50 // back in the starting room
await sleep(4000)
const ok = during.left === null && !!during.notice && during.locked && refused && left !== null
console.log(ok ? 'ok   drains: warned, locked, finished the run, then closed' : 'FAIL', JSON.stringify({ during, refused, left }))
process.exit(ok ? 0 : 1)
