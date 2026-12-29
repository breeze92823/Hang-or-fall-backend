import cors from "cors";
import { WebSocketTransport, defineRoom, defineServer, monitor } from "colyseus";

import { MAX_PAYLOAD_BYTES } from "./constants.js";
import { HubRoom } from "./hub/HubRoom.js";
import { HUB_ROOM } from "./hub/shared/config.js";
import { HallRoom } from "./rooms/HallRoom.js";
import { ROOM_NAME } from "./shared/rules.js";

const server = defineServer({
  transport: new WebSocketTransport({ maxPayload: MAX_PAYLOAD_BYTES, pingInterval: 5000, pingMaxRetries: 3 }),
  rooms: { [ROOM_NAME]: defineRoom(HallRoom), [HUB_ROOM]: defineRoom(HubRoom) },
  express: (app) => {
    // Bloxity's readiness and liveness probe: always fast.
    app.get("/health", (_req, res) => {
      res.sendStatus(200);
    });
    app.use(cors({ origin: process.env.CLIENT_ORIGIN || "*" }));
    if (process.env.NODE_ENV !== "production") app.use("/monitor", monitor());
  },
});

export default server;
