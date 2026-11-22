import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import * as schema from "./schema";

const connectionString = process.env.DATABASE_URL;

// Singleton pool for Next.js hot reload safety
const globalForDb = globalThis as unknown as {
  pool: Pool | undefined;
};

export const pool =
  globalForDb.pool ??
  new Pool({
    connectionString:
      connectionString || "postgresql://postgres:postgres@localhost:5432/statdeck",
    max: 3,
    idleTimeoutMillis: 30000,
    connectionTimeoutMillis: 5000,
  });

// Cache pool in production as well as development to prevent serverless connection exhaustion
globalForDb.pool = pool;

export const db = drizzle(pool, { schema });
