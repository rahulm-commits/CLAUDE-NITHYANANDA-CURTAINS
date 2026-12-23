import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import * as schema from './schema.ts';
import { createMockDb } from './mock-db.ts';

declare global {
  var _postgresPool: Pool | undefined;
  var _mockDrizzleDb: ReturnType<typeof drizzle<typeof schema>> | undefined;
}

export const isSqlConfigured = Boolean(
  process.env.SQL_HOST && process.env.SQL_USER && process.env.SQL_DB_NAME
);

export const createPool = () => {
  if (!isSqlConfigured) return null;
  if (!global._postgresPool) {
    global._postgresPool = new Pool({
      host: process.env.SQL_HOST,
      user: process.env.SQL_USER,
      password: process.env.SQL_PASSWORD,
      database: process.env.SQL_DB_NAME,
      max: 10,
      connectionTimeoutMillis: 15000,
    });

    global._postgresPool.on('error', (err) => {
      console.error('Unexpected error on idle SQL pool client:', err);
    });
  }
  return global._postgresPool;
};

const pool = createPool();

let db: ReturnType<typeof drizzle<typeof schema>>;
if (pool) {
  db = drizzle(pool, { schema });
} else {
  if (!global._mockDrizzleDb) {
    console.warn('[AI Studio] SQL_HOST not configured — using in-memory database mock');
    global._mockDrizzleDb = createMockDb();
  }
  db = global._mockDrizzleDb;
}

export { db };
