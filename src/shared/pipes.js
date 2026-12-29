// The pipe network of one hall as a graph: built from the plain data in stages/NN.js,
// used by the player's hanging controller, the pipe meshes, the server's movement
// checks, the monsters' pipe trips and the maze checker.
import { HALL } from './layout.js'
import { shuttleAt } from './hazards.js'
import { HANG } from './rules.js'

const BEND = 0.5 // metres of pipe a height change takes (two elbows and a riser)

export class PipeNet {
  // `z0` places the hall-local data in the world.
  // `rule` = { gapExtra, gapMax }: harder runs have wider jump gaps (run.js).
  constructor(maze, z0 = 0, rule = null) {
    this.maze = maze
    this.nodes = maze.nodes.map(([x, z, y, type], id) => ({ id, x, y, z: z + z0, type, pipes: [] }))
    if (rule?.gapExtra) for (const [a, b] of maze.jumps) {
      const A = this.nodes[a]
      const B = this.nodes[b]
      const w = Math.hypot(B.x - A.x, B.z - A.z)
      const k = Math.max(0, Math.min(rule.gapMax, w + rule.gapExtra) - w) / 2 / w
      const dx = (B.x - A.x) * k
      const dz = (B.z - A.z) * k
      A.x -= dx
      A.z -= dz
      B.x += dx
      B.z += dz
    }
    this.pipes = maze.pipes.map(([a, b], id) => {
      const A = this.nodes[a]
      const B = this.nodes[b]
      const len = Math.hypot(B.x - A.x, B.z - A.z)
      const p = { id, a, b, A, B, len, dx: (B.x - A.x) / len, dz: (B.z - A.z) / len, bend: Math.abs(A.y - B.y) > 0.01 }
      // Hands stop short of an open end, and further from a pillar so the body stays out of it.
      const stop = (n) => (n.type === 'p' ? 0.55 : n.type === 'j' ? 0 : 0.2)
      p.minS = stop(A)
      p.maxS = len - stop(B)
      A.pipes.push(p)
      B.pipes.push(p)
      return p
    })
    // What is special about a pipe (hazards.js).
    for (const id of maze.rust ?? []) this.pipes[id].rust = true
    for (const id of maze.ice ?? []) this.pipes[id].ice = true
    for (const q of maze.steam ?? []) this.pipes[q[0]].steam = q
    this.movers = (maze.movers ?? []).map((spec) => { const p = this.pipes[spec[0]]; p.mover = spec; return { spec, pipe: p, ends: [p.A, p.B].map((n) => [n, n.x, n.z]) } })
  }

  // Puts the moving pipes where they are at time `t` (hazards.js hazardTime).
  move(t) {
    for (const m of this.movers) {
      const d = shuttleAt(m.spec, t)
      for (const [n, x, z] of m.ends) {
        n.x = x + m.spec[1] * d
        n.z = z + m.spec[2] * d
      }
    }
  }

  isEnd(n) {
    return n.type !== 'j'
  }

  heightAt(p, s) {
    if (!p.bend) return p.A.y
    const t = (s - p.len / 2) / BEND + 0.5
    const k = t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t)
    return p.A.y + (p.B.y - p.A.y) * k
  }

  pointAt(p, s, out = {}) {
    out.x = p.A.x + p.dx * s
    out.y = this.heightAt(p, s)
    out.z = p.A.z + p.dz * s
    return out
  }

  // The pipe nearest to a point (hands), or null. `r` horizontal, `up`/`down` vertical
  // reach. `skip` is a pipe id to ignore, `skipNode` ignores every pipe at that node.
  nearest(x, y, z, r = HANG.grabRadius, up = HANG.grabUp, down = HANG.grabDown, skip = -1) {
    let best = null
    let bestD = Infinity
    for (const p of this.pipes) {
      if (p.id === skip || p.off) continue // off: a rusty pipe that broke (browser only)
      const s = Math.min(p.maxS, Math.max(p.minS, (x - p.A.x) * p.dx + (z - p.A.z) * p.dz))
      const px = p.A.x + p.dx * s
      const pz = p.A.z + p.dz * s
      const h = Math.hypot(x - px, z - pz)
      if (h > r) continue
      const dy = this.heightAt(p, s) - y
      if (dy > up || dy < -down) continue
      const d = h + Math.abs(dy) * 0.6
      if (d < bestD) {
        bestD = d
        best = { pipe: p, s, dist: h, dy }
      }
    }
    return best
  }

  other(p, node) {
    return p.A === node ? p.B : p.A
  }
}

// How far a jump from a hang can carry the hands (horizontal metres) while they are
// still inside the grab window of a pipe `dy` higher (+) or lower (-).
export function hangJumpReach(dy, gravity, share = 1) {
  const { jumpUp: v, jumpForward: f, grabUp, grabDown, grabRadius } = HANG
  // Latest time the hands are at a height where the pipe is within reach: y(t) >= dy - grabUp.
  const need = dy - grabUp
  const disc = v * v - 2 * gravity * need
  if (disc < 0) return 0
  const t = (v + Math.sqrt(disc)) / gravity
  // ... and not still far above it on the way down (grabDown) -- never binding for these numbers.
  void grabDown
  return f * share * t + grabRadius
}

export const pillarHit = (pillars, ax, az, bx, bz, r = HALL.pillarRadius + 0.3) => {
  const dx = bx - ax
  const dz = bz - az
  const l2 = dx * dx + dz * dz || 1e-6
  for (const p of pillars) {
    const t = Math.min(1, Math.max(0, ((p.x - ax) * dx + (p.z - az) * dz) / l2))
    if (Math.hypot(ax + dx * t - p.x, az + dz * t - p.z) < r) return p
  }
  return null
}
