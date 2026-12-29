// World layout shared by the client (meshes, colliders) and the server (validation,
// monsters). Metres; +X right, +Y up, the run goes toward -Z. y = 0 is the walking
// level (room, tunnels, platforms); the monster floor lies HALL.floorY below it.
import { MAZES } from './mazes.js'

export const ROOM = {
  halfX: 13,
  depth: 21, // z 0 (arch wall) .. 21 (lobby door wall)
  height: 6.4,
  wall: 1.2,
  arch: { width: 6, spring: 3, block: 1.0 }, // straight sides up to `spring`, then a half circle
  spawn: { x: 0, y: 0, z: 14.5 },
  door: { width: 5, height: 4 },
}

export const PADS = {
  // centre and half size of the floor squares
  view: { x: 5.9, z: 5.7, hx: 1.35, hz: 1.35 },
  shop: { x: 10.2, z: 4.4, hx: 1.7, hz: 0.95 },
  upgrades: { x: -8, z: 4.6, hx: 1.9, hz: 1.0 },
  equipment: { x: -8.6, z: 10, hx: 1.0, hz: 1.9 },
}

export const TUNNEL = { halfX: 4, height: 5.2, wall: 1.2, archWidth: 5.2, spring: 2.2, entry: { half: 3.4, spring: 1.7, rise: 3.1 } }

export const HALL = {
  pitch: 5.5,
  cols: 12,
  rows: 18,
  sideMargin: 4,
  platform: 10, // depth of both platforms
  entryGap: 3, // platform edge to the first pipe row
  exitGap: 6.6, // last pipe row to the far platform: too far to jump without the exit pipe
  height: 5, // ceiling above the walking level
  floorY: -6.6,
  pillarRadius: 2.1,
  ladderX: [-15.5, 18.5], // start platform ladder(s) x
  farLadderX: [12.5],
  ladderHalf: 0.45,
  halfX: 0, // set below
  pitLength: 0,
  length: 0,
}
HALL.halfX = ((HALL.cols - 1) * HALL.pitch) / 2 + HALL.sideMargin
HALL.pitLength = HALL.entryGap + (HALL.rows - 1) * HALL.pitch + HALL.exitGap
HALL.length = HALL.platform * 2 + HALL.pitLength

export const ENTRY_TUNNEL = 6 // room -> area 1
export const LINK_TUNNEL = 28 // area -> area
export const END_TUNNEL = 16 // area 2 -> sealed arch

// Sections along the run: { id, kind, z0 (start), z1 (end, smaller), ... }
export const SECTIONS = []
{
  let z = 0
  SECTIONS.push({ id: 'room', kind: 'room', z0: ROOM.depth, z1: 0 })
  MAZES.forEach((maze, i) => {
    const len = i === 0 ? ENTRY_TUNNEL : LINK_TUNNEL
    SECTIONS.push({ id: `tunnel${i}`, kind: 'tunnel', index: i, z0: z, z1: z - len, line: i === 0 ? null : z - 13 })
    z -= len
    SECTIONS.push({ id: `area${i + 1}`, kind: 'hall', index: i, z0: z, z1: z - HALL.length, title: maze.title, tip: maze.tip })
    z -= HALL.length
  })
  SECTIONS.push({ id: `tunnel${MAZES.length}`, kind: 'tunnel', index: MAZES.length, sealed: true, z0: z, z1: z - END_TUNNEL, line: z - 6 })
}
export const WORLD_END_Z = SECTIONS[SECTIONS.length - 1].z1

// The opening between a tunnel and a hall. The first one is wide, so the hall shows from the room.
export const openingOf = (tunnelIndex) => (tunnelIndex === 0 ? TUNNEL.entry : { half: TUNNEL.archWidth / 2, spring: TUNNEL.spring, rise: TUNNEL.archWidth / 2 })

export const hallOf = (index) => SECTIONS.find((s) => s.kind === 'hall' && s.index === index)
export function sectionAt(z) {
  for (const s of SECTIONS) if (z <= s.z0 && z > s.z1) return s
  return z > 0 ? SECTIONS[0] : SECTIONS[SECTIONS.length - 1]
}

// Hall-local helpers: local z 0 = entrance wall, going negative.
export const pitStart = (hall) => hall.z0 - HALL.platform
export const pitEnd = (hall) => hall.z1 + HALL.platform
export const gridX = (i) => (i - (HALL.cols - 1) / 2) * HALL.pitch
export const gridZ = (j) => -(HALL.platform + HALL.entryGap + j * HALL.pitch) // hall-local

// Over the monster pit (the only place monsters and Push/Scare exist)?
export function inPit(x, z) {
  const s = sectionAt(z)
  return s.kind === 'hall' && z < pitStart(s) && z > pitEnd(s) && Math.abs(x) < HALL.halfX
}
// Safe: everything except the pit itself.
export const isSafe = (x, z) => !inPit(x, z)

// Pillars of a hall in world coordinates.
export function pillarsOf(hall) {
  return MAZES[hall.index].pillars.map(([i, j]) => ({ x: gridX(i), z: hall.z0 + gridZ(j) }))
}

// Ladders of a hall: { x, z (face of the platform wall), out: +1/-1 (direction the climber stands, along z) }
export function laddersOf(hall) {
  return [
    ...HALL.ladderX.map((x) => ({ x, z: pitStart(hall), out: -1, far: false })),
    ...HALL.farLadderX.map((x) => ({ x, z: pitEnd(hall), out: 1, far: true })),
  ]
}

// Half width of the walkable space at a z (for clamping reported positions).
export function halfWidthAt(z) {
  const s = sectionAt(z)
  return s.kind === 'room' ? ROOM.halfX : s.kind === 'tunnel' ? TUNNEL.halfX : HALL.halfX
}
