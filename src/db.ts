import { MongoClient, type Collection } from "mongodb";

// Bloxity hosting injects MONGODB_URI (an isolated database per game and channel). Without it
// the game runs normally and progress lasts for the connection only.

// A player's save. Only the server writes it; the client never sends one.
export interface PlayerDoc {
  _id: string; // Bloxity account id, as verified by Bloxity (never a client's claim)
  username?: string;
  coins?: number;
  areas?: number; // areas cleared, all time
  rescues?: number;
  runs?: number; // full runs finished
  caught?: number;
  bestArea1?: number; // ms
  bestRun?: number; // ms
  dailyDay?: number; // streak day of the last daily reward (1 = first)
  dailyLast?: number; // UTC day index it was paid
  badges?: string[]; // badge keys already sent to Bloxity
  movedTo?: string; // a guest save that was carried into an account: never use it again
  createdAt?: Date;
  updatedAt?: Date;
}

let client: MongoClient | null = null;
let players: Collection<PlayerDoc> | null = null;

export async function connectDb(): Promise<void> {
  const uri = process.env.MONGODB_URI;
  if (!uri) {
    console.warn("[db] MONGODB_URI not set: progress will not be saved");
    return;
  }
  try {
    client = new MongoClient(uri, { serverSelectionTimeoutMS: 8000, maxPoolSize: 8 });
    await client.connect();
    players = client.db().collection<PlayerDoc>("players");
    console.log("[db] connected");
  } catch (err) {
    console.warn("[db] connect failed, progress will not be saved:", err);
    client = null;
    players = null;
  }
}

// Null whenever Mongo is unset or unreachable: every caller must treat that as "do not save".
export const getPlayers = (): Collection<PlayerDoc> | null => players;
export const closeDb = () => client?.close().catch(() => {});

// Test-only: use an in-memory fake.
export function __setPlayersForTest(fake: Collection<PlayerDoc> | null): void {
  players = fake;
}
