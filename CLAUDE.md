# Hang or Fall: server

Colyseus + MongoDB (TypeScript, Node 22+). Client: `../Hang-or-fall`.

- `npm start` (watch, port 2567), `npm run build`, `npm test`, `npm run test:fast` (the same files side by side), `npm run test:load` (10 players; `node tools/load.mjs 50 30` for more), `npm run sync:shared`.
- **`src/shared/` is a copy** of the client's `src/shared`: change it there, then `npm run sync:shared`. `test/Shared.test.ts` fails when they differ.
- Must run within 1 vCPU / 512 MB. `ROOM_MAX_CLIENTS` in `src/constants.ts` is read by the deploy workflow as `roomSize`.

## Who decides what
Clients move themselves; the server checks speed, walls, floors and pipes (`guard.ts`) and sends impossible positions back (`fix`). Everything else is decided here: monsters (`monsters.ts`), catches, deaths, rescues, Push/Scare, area clears, Coins, the daily reward, saves. No client message can set a value.

- `rooms/HallRoom.ts`: the room `hall`, one stage at a time (`setStage`, `moveOn`). Teams vote where to go after a clear, or climb the Endless Tower. State: players and monsters (2 cm integers + the owner's clock `t`), 12 patches/s, 15 Hz simulation. Message names: `shared/protocol.js`.
- `guard.ts placeOf`: layout and pipe graph of a stage, shared by all rooms with the same stage, difficulty and pace. Never write to it from a room, except `net.move()` (same clock for all).
- `hub/store.ts`: stars, times, challenges and tower in the hub's part of the save; best times also in the collection `stage_times`.
- `profile.ts`: one player's save. Counters are written as `$inc`, records as `$min`. The daily reward is paid with the first area clear of a UTC day; a missed day restarts the streak.
- `db.ts`: without `MONGODB_URI` (or when it is down) the game runs and does not save. Guests are never saved.
- `bloxity.ts`: token check (the **only** source of an account id), rewarded-ad check, stats, leaderboards, badges, video rewards, event knobs. Reports do nothing without `BLOXITY_REPORT_TOKEN` and `BLOXITY_GAME_ID`. Every Coin earned in play goes through `reward()`.
- `roomReporter.ts`: Bloxity's room directory. `/health` must stay fast.
- Deploys: SIGTERM locks the rooms, warns the players and waits until nobody is inside a hall (at most 8 minutes).
- `testHooks.ts`: scene setup for the client's browser tests; only with `HOF_TEST=1` and never in production.
