import { boxity } from "../constants.js";

// Local development only: no Bloxity account is needed. A browser may name its own save ("dev:..."),
// and the `dev` message works. Never on in production or on Bloxity hosting.
export const DEV = process.env.NODE_ENV !== "production" && !boxity.gameId && !boxity.reportToken;
export const devId = (raw: unknown) => (DEV && typeof raw === "string" && /^[a-z0-9]{6,24}$/.test(raw) ? `dev:${raw}` : "");
