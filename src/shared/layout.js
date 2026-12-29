// World layout shared by the client (meshes, colliders) and the server (validation,
// monsters). Metres; +X right, +Y up, the run goes toward -Z. y = 0 is the walking
// level (room, tunnels, platforms); the monster floor lies HALL.floorY below it.
//
// One stage = starting room, short tunnel, one hall, sealed tunnel with the finish line. Halls
// differ in depth (`rows` of pipes), so everything that depends on it hangs on a Layout object:
// the server has one per room, the browser one at a time (setLayout; the plain functions use it).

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
  rows: 18, // of the first two halls; a stage says how many it has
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
}
HALL.halfX = ((HALL.cols - 1) * HALL.pitch) / 2 + HALL.sideMargin

export const ENTRY_TUNNEL = 6 // room -> hall
export const END_TUNNEL = 16 // hall -> sealed arch, with the finish line in it

export const pitLengthOf = (rows) => HALL.entryGap + (rows - 1) * HALL.pitch + HALL.exitGap
export const gridX = (i) => (i - (HALL.cols - 1) / 2) * HALL.pitch
export const gridZ = (j) => -(HALL.platform + HALL.entryGap + j * HALL.pitch) // hall-local
// The opening between a tunnel and a hall. The first one is wide, so the hall shows from the room.
export const openingOf = (tunnelIndex) => (tunnelIndex === 0 ? TUNNEL.entry : { half: TUNNEL.archWidth / 2, spring: TUNNEL.spring, rise: TUNNEL.archWidth / 2 })
// Hall-local helpers: local z 0 = entrance wall, going negative.
export const pitStart = (hall) => hall.z0 - HALL.platform
export const pitEnd = (hall) => hall.z1 + HALL.platform
// Ladders of a hall: { x, z (face of the platform wall), out: +1/-1 (direction the climber stands, along z) }
export function laddersOf(hall) {
  return [
    ...HALL.ladderX.map((x) => ({ x, z: pitStart(hall), out: -1, far: false })),
    ...HALL.farLadderX.map((x) => ({ x, z: pitEnd(hall), out: 1, far: true })),
  ]
}
export const pillarsOf = (hall) => hall.pillars

export class Layout {
  // `maze`: a stage's data (stages/NN.js): { rows, pillars, title, tip }.
  constructor(maze) {
    const rows = maze?.rows ?? HALL.rows
    const pit = pitLengthOf(rows)
    const z0 = -ENTRY_TUNNEL
    const z1 = z0 - HALL.platform * 2 - pit
    this.maze = maze
    this.hall = { id: 'hall', kind: 'hall', index: 0, z0, z1, rows, pit, length: z0 - z1, title: maze?.title ?? '', tip: maze?.tip ?? '', pillars: (maze?.pillars ?? []).map(([i, j]) => ({ x: gridX(i), z: z0 + gridZ(j) })) }
    this.finish = { id: 'tunnel1', kind: 'tunnel', index: 1, sealed: true, z0: z1, z1: z1 - END_TUNNEL, line: z1 - 6 }
    // Sections along the run: { id, kind, z0 (start), z1 (end, smaller), ... }
    this.sections = [
      { id: 'room', kind: 'room', z0: ROOM.depth, z1: 0 },
      { id: 'tunnel0', kind: 'tunnel', index: 0, z0: 0, z1: z0, line: null },
      this.hall,
      this.finish,
    ]
    this.endZ = this.finish.z1
  }
  sectionAt(z) {
    for (const s of this.sections) if (z <= s.z0 && z > s.z1) return s
    return z > 0 ? this.sections[0] : this.finish
  }
  // Over the monster pit (the only place monsters and Push/Scare exist)?
  inPit(x, z) {
    return z < pitStart(this.hall) && z > pitEnd(this.hall) && Math.abs(x) < HALL.halfX
  }
  // Half width of the walkable space at a z (for clamping reported positions).
  halfWidthAt(z) {
    const s = this.sectionAt(z)
    return s.kind === 'room' ? ROOM.halfX : s.kind === 'tunnel' ? TUNNEL.halfX : HALL.halfX
  }
}

// --- The stage this browser is in ---------------------------------------------------------------
export let layout = new Layout(null)
export const setLayout = (maze) => (layout = new Layout(maze))
export const sectionAt = (z) => layout.sectionAt(z)
export const inPit = (x, z) => layout.inPit(x, z)
export const isSafe = (x, z) => !layout.inPit(x, z)
export const hallOf = () => layout.hall
