import { PGlite } from '@electric-sql/pglite';
import type { PgDatabase, PgQueryResultHKT } from 'drizzle-orm/pg-core';
import { drizzle as drizzlePg } from 'drizzle-orm/node-postgres';
import { migrate as migratePg } from 'drizzle-orm/node-postgres/migrator';
import { drizzle as drizzlePglite } from 'drizzle-orm/pglite';
import { migrate as migratePglite } from 'drizzle-orm/pglite/migrator';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import * as schema from './schema';

export * from './schema';
export { schema };

/** One type for both drivers so services never know which one they run on. */
export type Db = PgDatabase<PgQueryResultHKT, typeof schema>;

export interface DbHandle {
  db: Db;
  /** Applies pending migrations from `packages/db/drizzle`. */
  migrate: () => Promise<void>;
  close: () => Promise<void>;
}

const migrationsFolder = fileURLToPath(new URL('../drizzle', import.meta.url));

/** Postgres over node-postgres: production and local development. */
export function createPgDb(connectionString: string): DbHandle {
  const pool = new pg.Pool({ connectionString, max: 10 });
  const db = drizzlePg({ client: pool, schema });
  return {
    db,
    migrate: () => migratePg(db, { migrationsFolder }),
    close: () => pool.end(),
  };
}

/** In-process Postgres (PGlite): tests and a zero-install trial. `dataDir` omitted = in memory. */
export function createPgliteDb(dataDir?: string): DbHandle {
  const client = dataDir ? new PGlite(dataDir) : new PGlite();
  const db = drizzlePglite({ client, schema });
  return {
    db,
    migrate: () => migratePglite(db, { migrationsFolder }),
    close: () => client.close(),
  };
}

/** Connects once and leaves again; throws what Postgres or the network said. PGlite has no server to reach. */
export async function tryConnection(url: string): Promise<void> {
  if (url.startsWith('pglite:')) return;
  const client = new pg.Client({ connectionString: url, connectionTimeoutMillis: 5000 });
  client.on('error', () => undefined);
  try {
    await client.connect();
    await client.query('select 1');
  } finally {
    await client.end().catch(() => undefined);
  }
}

/** `postgres://…` → node-postgres; `pglite:` or `pglite:<dir>` → PGlite. */
export function createDb(url: string): DbHandle {
  if (url.startsWith('pglite:')) {
    const dir = url.slice('pglite:'.length);
    return createPgliteDb(dir || undefined);
  }
  return createPgDb(url);
}
