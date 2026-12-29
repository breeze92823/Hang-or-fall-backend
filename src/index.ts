import { listen } from "@colyseus/tools";

import app from "./app.config.js";
import { startReporting, stopReporting } from "./bloxity.js";
import { connectDb } from "./db.js";
import { installRoomReporter } from "./roomReporter.js";

// Never throws: without a database the game runs and simply does not save.
await connectDb();
// Listens on PORT (or 2567) and drains on SIGTERM (HallRoom.onBeforeShutdown).
await listen(app);
startReporting();
installRoomReporter();
process.on("SIGTERM", () => void stopReporting());
