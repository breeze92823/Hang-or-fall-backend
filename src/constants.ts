// Server-only settings. Game rules (coins, monsters, movement) live in src/shared, which is a
// copy of the client's folder of the same name: change them there, then `npm run sync:shared`.

// Players per room. The deploy workflow reads this line for Bloxity's matchmaker; it must equal
// ROOM_MAX_CLIENTS in src/shared/rules.js (test/Shared.test.ts checks).
export const ROOM_MAX_CLIENTS = 10;

export const NAME_MAX = 32;
export const AVATAR_MAX_LEN = 3000; // Bloxity look JSON, relayed for the others to draw
export const TOKEN_MAX_LEN = 4096;
export const EMOTE_ID = /^[A-Za-z0-9_-]{1,40}$/;
// Colyseus drops the whole connection for a message above this.
export const MAX_PAYLOAD_BYTES = 16 * 1024;
export const MAX_MESSAGES_PER_SECOND = 40;

export const SIM_HZ = 15; // monsters, rescues, timers
export const DRAIN_MS = 8 * 60 * 1000; // a deploy waits this long for running games

// Bloxity tells the server where it runs; prod is the fallback (docs.bloxity.io, Environments).
export const boxity = {
  apiUrl: process.env.BLOXITY_API_URL || "https://api.bloxity.io",
  matchmakerUrl: process.env.BLOXITY_MATCHMAKER_URL || "https://play.bloxity.io",
  gameId: process.env.BLOXITY_GAME_ID || "",
  reportToken: process.env.BLOXITY_REPORT_TOKEN || "",
  slug: process.env.BLOXITY_GAME_SLUG || "hang-or-fall",
};
