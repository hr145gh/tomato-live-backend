import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { Pool } from 'pg';
import { config } from '../src/config.js';

const migrationsDirectory = new URL('../migrations/', import.meta.url);
const pool = new Pool({ connectionString: config.DATABASE_URL, max: 1 });

async function migrate(): Promise<void> {
  const files = (await readdir(migrationsDirectory))
    .filter((file) => /^\d+_.*\.sql$/.test(file))
    .sort();

  try {
    await pool.query(`CREATE TABLE IF NOT EXISTS schema_migrations (
      filename text PRIMARY KEY,
      applied_at timestamptz NOT NULL DEFAULT now()
    )`);

    for (const filename of files) {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const existing = await client.query(
          'SELECT 1 FROM schema_migrations WHERE filename = $1',
          [filename],
        );
        if (existing.rowCount) {
          await client.query('COMMIT');
          continue;
        }
        const sql = await readFile(join(migrationsDirectory.pathname, filename), 'utf8');
        await client.query(sql);
        await client.query('INSERT INTO schema_migrations (filename) VALUES ($1)', [filename]);
        await client.query('COMMIT');
        console.log(`Applied ${filename}`);
      } catch (error) {
        await client.query('ROLLBACK');
        throw error;
      } finally {
        client.release();
      }
    }
  } finally {
    await pool.end();
  }
}

await migrate();
