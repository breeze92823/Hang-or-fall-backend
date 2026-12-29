import { ColyseusTestServer } from "@colyseus/testing";

import appConfig from "../src/app.config.js";

// One test server for every test file: booting appConfig twice in one mocha run breaks the second
// boot. Mocha's --exit tears it down at the end. TEST_PORT: tools/test-all.mjs runs files side by side.
const PORT = Number(process.env.TEST_PORT) || 2568;
let server: Promise<ColyseusTestServer<typeof appConfig>> | null = null;
export const testServer = () => (server ??= (async () => {
  await (appConfig as any).listen(PORT);
  return new ColyseusTestServer(appConfig as any) as any;
})());
