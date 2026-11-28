import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import * as schema from "./schema";

const url = process.env.DATABASE_URL;
if (!url) {
  throw new Error("DATABASE_URL is not set. Copy .env.example to .env.local.");
}

// Reuse one connection pool across hot reloads in development.
const globalForDb = globalThis as unknown as {
  pgClient?: ReturnType<typeof postgres>;
};

// Every timestamp column is "without time zone" and the app writes UTC Dates, so
// the database's own now() defaults must be UTC too. Without this, a server in
// another zone (ours is Europe/Istanbul) stores local time for defaults and UTC
// for everything else, and updated_at can end up earlier than created_at.
const client =
  globalForDb.pgClient ??
  postgres(url, { max: 10, connection: { TimeZone: "UTC" } });
if (process.env.NODE_ENV !== "production") globalForDb.pgClient = client;

export const db = drizzle(client, { schema });
