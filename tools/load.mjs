// Load test: `npm run build && node tools/load.mjs [players] [seconds]`. Starts the built server,
// fills rooms with players that climb the real route, and reports bandwidth, CPU and memory.
import { spawn, execFileSync } from 'node:child_process'
import { Client } from '@colyseus/sdk'
import { placeOf, placeOk } from '../build/guard.js'
import { packPose } from '../build/shared/protocol.js'
import { HANG, POSE_HZ, ST } from '../build/shared/rules.js'

const players = Number(process.argv[2] ?? 10)
const seconds = Number(process.argv[3] ?? 30)
const port = 2599
const server = spawn(process.execPath, ['--max-old-space-size=400', 'build/index.js'], { env: { ...process.env, PORT: port, NODE_ENV: 'production', MONGODB_URI: '' }, stdio: ['ignore', 'ignore', 'inherit'] })
const usage = () => {
  // CPU seconds and memory of the server process.
  const out = process.platform === 'win32'
    ? execFileSync('powershell', ['-NoProfile', '-Command', `$p=Get-Process -Id ${server.pid}; "$($p.CPU) $($p.WorkingSet64)"`]).toString().trim().replace(',', '.').split(' ')
    : execFileSync('ps', ['-o', 'cputimes=,rss=', '-p', server.pid]).toString().trim().split(/\s+/)
  return { cpu: Number(out[0]), mb: Number(out[1]) / (process.platform === 'win32' ? 1048576 : 1024) }
}
for (let i = 0; ; i++) {
  try {
    if ((await fetch(`http://localhost:${port}/health`)).ok) break
  } catch {
    if (i > 60) throw new Error('server did not start')
  }
  await new Promise((r) => setTimeout(r, 250))
}
const place = await placeOf(1)
const { maze, hall } = place.layout
const pts = maze.route.map((n) => maze.nodes[n]).map(([x, z, y]) => ({ x, y: y - HANG.reach, z: z + hall.z0 }))
const bots = []
let down = 0
let up = 0
let patches = 0
let fixes = 0
for (let i = 0; i < players; i++) {
  const room = await new Client(`ws://localhost:${port}`).joinOrCreate('hall', { name: `Bot ${i}` })
  room.reconnection.enabled = false
  const bot = { room, x: 0, z: 14, phase: 'walk', seg: (i * 5) % 20, k: 0 }
  // Like a browser: start on the spot the server gave.
  room.onMessage('*', (t, m) => { if (t === 'fix') fixes++; if (t === 'run') { bot.x = m.at[0]; bot.z = m.at[1] } })
  const ws = room.connection.transport.ws
  ws.addEventListener('message', (e) => { down += e.data.byteLength ?? e.data.length ?? 0; patches++ })
  const send = ws.send.bind(ws)
  ws.send = (d) => { up += d.byteLength ?? d.length; send(d) }
  bots.push(bot)
}
const rooms = new Set(bots.map((b) => b.room.roomId)).size
// Walk in from the starting room, then climb along the route.
const dt = 1 / POSE_HZ
const step = (b) => {
  if (b.phase === 'walk') {
    b.z -= 5 * dt
    b.room.send('p', packPose({ x: (b.x -= Math.sign(b.x - ((b.seg % 5) - 2)) * Math.min(0.2, Math.abs(b.x - ((b.seg % 5) - 2)))), y: 0, z: b.z }, Math.PI, ST.ground, 5))
    if (b.z < hall.z0 - 7) (b.phase = 'side'), (b.at = { x: b.x, y: 0, z: b.z }), (b.seg = 0)
    return
  }
  if (b.phase === 'side' || b.phase === 'jump') {
    // Along the platform, then a jump to the first pipe.
    const to = b.phase === 'side' ? { x: pts[0].x, y: 0, z: b.at.z } : pts[0]
    const d = Math.hypot(to.x - b.at.x, to.y - b.at.y, to.z - b.at.z)
    const k = Math.min(1, (5 * dt) / (d || 1))
    for (const a of ['x', 'y', 'z']) b.at[a] += (to[a] - b.at[a]) * k
    b.room.send('p', packPose(b.at, 0, b.phase === 'side' ? ST.ground : ST.air, 5))
    if (d < 0.05) b.phase = b.phase === 'side' ? 'jump' : 'hang'
    return
  }
  const to = pts[b.seg]
  const d = Math.hypot(to.x - b.at.x, to.z - b.at.z)
  const m = Math.min(d, 2.9 * dt)
  if (d < 0.05) b.seg = b.seg + 1 < pts.length ? b.seg + 1 : b.seg
  else (b.at.x += ((to.x - b.at.x) / d) * m), (b.at.z += ((to.z - b.at.z) / d) * m)
  b.at.y = to.y
  b.room.send('p', packPose(b.at, 0, placeOk(b.at, ST.hang, place) ? ST.hang : ST.air, 2.9))
}
const timers = bots.map((b, i) => setTimeout(() => (b.timer = setInterval(() => step(b), dt * 1000)), i * 13))
await new Promise((r) => setTimeout(r, 16000))
down = up = patches = 0
const a = usage()
const t0 = Date.now()
await new Promise((r) => setTimeout(r, seconds * 1000))
const b = usage()
const s = (Date.now() - t0) / 1000
const alive = bots.filter((q) => q.room.connection.isOpen).length
console.log(JSON.stringify({
  players, rooms, seconds: +s.toFixed(1), stillConnected: alive, corrections: fixes,
  downKBperPlayer: +(down / 1024 / s / players).toFixed(2), upKBperPlayer: +(up / 1024 / s / players).toFixed(2), messagesPerPlayer: +(patches / s / players).toFixed(1),
  serverCpuPercentOfOneCore: +(((b.cpu - a.cpu) / s) * 100).toFixed(1), serverMB: +b.mb.toFixed(0),
}))
timers.forEach(clearTimeout)
bots.forEach((q) => { clearInterval(q.timer); void q.room.leave() })
setTimeout(() => { server.kill(); process.exit(alive === players ? 0 : 1) }, 500)
