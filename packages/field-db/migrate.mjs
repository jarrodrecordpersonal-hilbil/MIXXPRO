import {createHash} from 'node:crypto';
import {readFileSync, readdirSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
import {resolve} from 'node:path';
import pg from 'pg';

const migrationsDirectory = new URL('./migrations/', import.meta.url);

export function readMigrations(directory = migrationsDirectory) {
  return readdirSync(directory).filter(name => /^\d{3}_[a-z0-9_]+\.sql$/.test(name)).sort().map(name => {
    const sql = readFileSync(new URL(name, directory), 'utf8');
    return {name, sql, sha256: createHash('sha256').update(sql).digest('hex')};
  });
}

export async function migrate(client, migrations = readMigrations()) {
  const names = new Set();
  for (const migration of migrations) {
    if (names.has(migration.name)) throw new Error(`Duplicate migration: ${migration.name}`);
    if (createHash('sha256').update(migration.sql).digest('hex') !== migration.sha256) {
      throw new Error(`Invalid migration checksum: ${migration.name}`);
    }
    names.add(migration.name);
  }
  await client.query('BEGIN');
  try {
    // One transaction and lock for schema creation, checksums and all pending DDL.
    await client.query('SELECT pg_advisory_xact_lock(702601, 1)');
    await client.query('CREATE SCHEMA IF NOT EXISTS mixx_field');
    await client.query(`CREATE TABLE IF NOT EXISTS mixx_field.schema_migrations (
      name text PRIMARY KEY, sha256 text NOT NULL, applied_at timestamptz NOT NULL DEFAULT now()
    )`);
    const applied = (await client.query('SELECT name, sha256 FROM mixx_field.schema_migrations ORDER BY name')).rows;
    for (const row of applied) {
      const migration = migrations.find(item => item.name === row.name);
      if (!migration) throw new Error(`Database has an unknown migration: ${row.name}`);
      if (migration.sha256 !== row.sha256) throw new Error(`Applied migration was changed: ${row.name}`);
    }
    const appliedNames = new Set(applied.map(row => row.name));
    const completed = [];
    for (const migration of migrations) {
      if (appliedNames.has(migration.name)) continue;
      await client.query(migration.sql);
      await client.query('INSERT INTO mixx_field.schema_migrations(name, sha256) VALUES ($1, $2)', [migration.name, migration.sha256]);
      completed.push(migration.name);
    }
    await client.query('COMMIT');
    return completed;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  }
}

async function main() {
  const connectionString = process.env.MIXXPRO_DATABASE_URL;
  if (!connectionString || !/^postgres(ql)?:\/\//.test(connectionString)) {
    throw new Error('Set MIXXPRO_DATABASE_URL to the intended PostgreSQL database.');
  }
  const pool = new pg.Pool({connectionString, max: 1, connectionTimeoutMillis: 10000, application_name: 'mixxpro-field-migrations'});
  try {
    const client = await pool.connect();
    try {
      const completed = await migrate(client);
      console.log(completed.length ? `Applied: ${completed.join(', ')}` : 'Field schema is current.');
    } finally { client.release(); }
  } finally { await pool.end(); }
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  main().catch(error => {
    // Do not echo a driver error or connection URL that could contain credentials.
    console.error(`Field migration failed${error.code ? ` (${error.code})` : ''}. Inspect migration state before retrying.`);
    process.exitCode = 1;
  });
}
