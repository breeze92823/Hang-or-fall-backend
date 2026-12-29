// The hall, shared by the client (meshes, collisions) and the server (which pad is somebody on,
// may they be there). Metres, +Y up. The title wall is at -Z, the stalls are at +Z.
export const HALL = { hx: 9, hz: 21.5, h: 9.6 }
export const DOOR = { hw: 2.15, h: 4.7, depth: 3.4, zone: 3.3, frame: 0.62 } // half width, height, room depth, zone length
export const SPAWN = { x: 0, z: 2 }

const door = (side, z, kind) => ({ side, z, kind }) // side: -1 = left wall (x = -hx), 1 = right wall
export const PADS = [
  door(-1, -12, 'solo'), door(-1, 0, 'party'), door(-1, 12, 'party'),
  door(1, -12, 'party'), door(1, 0, 'party'), door(1, 12, 'party'),
].map((p, i) => ({
  ...p, index: i,
  // x range of the zone: from the back of the little room to the edge on the hall floor
  x0: p.side < 0 ? -HALL.hx - DOOR.depth : HALL.hx - DOOR.zone,
  x1: p.side < 0 ? -HALL.hx + DOOR.zone : HALL.hx + DOOR.depth,
  z0: p.z - DOOR.hw, z1: p.z + DOOR.hw,
}))
export function padAt(x, z, slack = 0) {
  for (const p of PADS) if (x > p.x0 - slack && x < p.x1 + slack && z > p.z0 - slack && z < p.z1 + slack) return p.index
  return -1
}

export const STALLS = [
  { id: 'upgrades', x: 4.35, z: 18.6, hw: 2.6, zone: { x0: 1.95, x1: 6.75, z0: 15.1, z1: 17.4 } },
  { id: 'equipment', x: -4.35, z: 18.6, hw: 2.6, zone: { x0: -6.75, x1: -1.95, z0: 15.1, z1: 17.4 } },
]
export const stallAt = (x, z) => STALLS.find((s) => x > s.zone.x0 && x < s.zone.x1 && z > s.zone.z0 && z < s.zone.z1)?.id ?? ''

// Round tiled columns between the doors, half sunk into the walls.
export const COLUMN_R = 1.25
export const COLUMNS = []
for (const side of [-1, 1]) for (const z of [-17.3, -7.95, 7.95, 17.3]) COLUMNS.push({ x: side * (HALL.hx + 0.2), z, r: COLUMN_R })
export const PLANTS = [
  { x: -7.95, z: -20.3 }, { x: 7.95, z: -20.3 }, { x: 7.75, z: 19.6 }, { x: -7.75, z: 19.6 },
]

// Solid things: boxes [x0, x1, z0, z1, height] and circles { x, z, r, h }.
export const BOXES = []
export const CIRCLES = [...COLUMNS.map((c) => ({ ...c, r: c.r + 0.14, h: 99 })), ...PLANTS.map((p) => ({ ...p, r: 0.52, h: 1.1 }))]
for (const side of [-1, 1]) {
  // The wall between the doors, and each room's own walls.
  const doors = PADS.filter((p) => p.side === side).sort((a, b) => a.z - b.z)
  const wall = (z0, z1) => BOXES.push(side < 0 ? [-HALL.hx - 8, -HALL.hx, z0, z1, 99] : [HALL.hx, HALL.hx + 8, z0, z1, 99])
  let z = -HALL.hz - 2
  for (const d of doors) {
    wall(z, d.z0)
    z = d.z1
    BOXES.push(side < 0 ? [-HALL.hx - DOOR.depth - 2, -HALL.hx - DOOR.depth, d.z0, d.z1, 99] : [HALL.hx + DOOR.depth, HALL.hx + DOOR.depth + 2, d.z0, d.z1, 99])
    // The bench at the back.
    const b0 = HALL.hx + DOOR.depth - 0.75
    BOXES.push(side < 0 ? [-b0 - 0.75, -b0, d.z - 1.35, d.z + 1.35, 0.62] : [b0, b0 + 0.75, d.z - 1.35, d.z + 1.35, 0.62])
  }
  wall(z, HALL.hz + 2)
}
BOXES.push([-HALL.hx - 2, HALL.hx + 2, -HALL.hz - 2, -HALL.hz + 0.55, 99], [-HALL.hx - 2, HALL.hx + 2, HALL.hz, HALL.hz + 2, 99])
for (const s of STALLS) {
  BOXES.push([s.x - s.hw, s.x + s.hw, s.z - 1.05, s.z - 0.1, 1.25]) // counter
  BOXES.push([s.x - s.hw, s.x + s.hw, s.z - 0.1, HALL.hz, 5]) // behind it
}

// Moves a round body out of everything solid. `y` = height of the feet. Returns the floor under it.
export function collide(p, r, y) {
  for (let pass = 0; pass < 2; pass++) {
    for (const [x0, x1, z0, z1, h] of BOXES) {
      if (y >= h - 0.05) continue
      const nx = Math.max(x0, Math.min(x1, p.x))
      const nz = Math.max(z0, Math.min(z1, p.z))
      const dx = p.x - nx
      const dz = p.z - nz
      const d2 = dx * dx + dz * dz
      if (d2 >= r * r) continue
      if (d2 > 1e-8) {
        const k = r / Math.sqrt(d2)
        p.x = nx + dx * k
        p.z = nz + dz * k
      } else {
        // The centre is inside: leave by the nearest side.
        const out = [p.x - x0, x1 - p.x, p.z - z0, z1 - p.z]
        const i = out.indexOf(Math.min(...out))
        if (i === 0) p.x = x0 - r
        else if (i === 1) p.x = x1 + r
        else if (i === 2) p.z = z0 - r
        else p.z = z1 + r
      }
    }
    for (const c of CIRCLES) {
      if (y >= c.h - 0.05) continue
      const dx = p.x - c.x
      const dz = p.z - c.z
      const d = Math.hypot(dx, dz)
      if (d >= r + c.r || d < 1e-6) continue
      p.x = c.x + (dx / d) * (r + c.r)
      p.z = c.z + (dz / d) * (r + c.r)
    }
  }
  return p
}
export function floorAt(x, z, y) {
  let f = 0
  for (const [x0, x1, z0, z1, h] of BOXES) if (h < 9 && y >= h - 0.3 && x > x0 - 0.2 && x < x1 + 0.2 && z > z0 - 0.2 && z < z1 + 0.2) f = Math.max(f, h)
  for (const c of CIRCLES) if (c.h < 9 && y >= c.h - 0.3 && Math.hypot(x - c.x, z - c.z) < c.r) f = Math.max(f, c.h)
  return f
}
export const inside = (x, z) => Math.abs(z) < HALL.hz + 0.5 && Math.abs(x) < HALL.hx + DOOR.depth + 0.5 && (Math.abs(x) < HALL.hx + 0.5 || padAt(x, z, 0.5) >= 0)
