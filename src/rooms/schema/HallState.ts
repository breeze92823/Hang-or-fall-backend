import { schema, t, type SchemaType } from "@colyseus/schema";

// Everything every client sees. Positions are 2 cm integers, yaw one byte (shared/protocol.js).
export const PlayerState = schema(
  {
    name: t.string().default("Player"),
    uid: t.string().default(""), // Bloxity account id ("" = guest), to match chat bubbles
    avatar: t.string().default(""), // Bloxity look JSON, "" = default
    x: t.int16().default(0),
    y: t.int16().default(0),
    z: t.int16().default(0),
    yaw: t.uint8().default(128),
    st: t.uint8().default(0), // ST in shared/rules.js
    sp: t.uint8().default(0), // speed
    t: t.uint16().default(0), // the sender's clock for this position, ms modulo 65536
    away: t.boolean().default(false), // connection lost, may come back
    shield: t.boolean().default(false), // just revived: monsters ignore them
    link: t.string().default(""), // chained runs: the next teammate on the chain
    fx: t.uint8().default(0), // FX bits in shared/run.js: silent boots, safety hook
    emote: t.string().default(""), // Bloxity emote id, "" = none
    style: t.string().default(""), // what they wear from the hub (looks only)
    done: t.boolean().default(false), // has cleared the stage
    vote: t.uint8().default(0), // VOTE in shared/run.js: where to from here
    emoteN: t.uint8().default(0), // counts up so the same emote can be sent twice
  },
  "PlayerState",
);
export type PlayerState = SchemaType<typeof PlayerState>;

export const MonsterState = schema(
  {
    area: t.uint8().default(0),
    x: t.int16().default(0),
    y: t.int16().default(0),
    z: t.int16().default(0),
    yaw: t.uint8().default(0),
    st: t.uint8().default(0), // MS in shared/rules.js
    sp: t.uint8().default(0),
    target: t.string().default(""), // sessionId being chased or caught
  },
  "MonsterState",
);
export type MonsterState = SchemaType<typeof MonsterState>;

export const HallState = schema(
  {
    players: t.map(PlayerState), // by sessionId
    monsters: t.array(MonsterState),
    stage: t.uint8().default(1),
    floor: t.uint16().default(0), // Endless Tower, 0 = a normal run
    go: t.uint8().default(0), // s until the team moves on, 0 = not decided
    light: t.uint8().default(0), // LIGHT in shared/run.js, 0 = no lights in this run
    t: t.uint16().default(0), // the server's clock for the monsters' positions
  },
  "HallState",
);
export type HallState = SchemaType<typeof HallState>;
