import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash, randomUUID} from 'node:crypto';
import pg from 'pg';
import {fieldContracts} from './contracts.mjs';
import {migrate, readMigrations} from '../migrate.mjs';
import {withLocation} from '../location-transaction.mjs';

const testUrl = process.env.POSTGRES_TEST_URL;

test('field schema contracts and concurrent migration on a PostgreSQL server', {skip: !testUrl}, async t => {
  const suffix = randomUUID().replaceAll('-', '');
  const database = `mixx_field_test_${suffix}`;
  const runtimeRole = `mixx_field_test_role_${suffix}`;
  const admin = new pg.Client({connectionString: testUrl, connectionTimeoutMillis: 10000});
  const url = new URL(testUrl);
  url.pathname = `/${database}`;
  const client = new pg.Client({connectionString: url.href, connectionTimeoutMillis: 10000});
  const second = new pg.Client({connectionString: url.href, connectionTimeoutMillis: 10000});
  let created = false;
  await admin.connect();
  try {
    // Only this freshly generated disposable database is ever modified/dropped.
    await admin.query(`CREATE DATABASE ${database}`);
    created = true;
    await client.connect();
    await second.connect();
    await fieldContracts(t, client, runtimeRole);
    await t.test('two migration runners apply one pending migration exactly once', async () => {
      const sql = 'CREATE TABLE mixx_field.concurrency_probe(id integer PRIMARY KEY);';
      const pending = {name: '002_concurrency_probe.sql', sql, sha256: createHash('sha256').update(sql).digest('hex')};
      const migrations = [...readMigrations(), pending];
      const results = await Promise.all([migrate(client, migrations), migrate(second, migrations)]);
      assert.deepEqual(results.flat(), [pending.name]);
      assert.equal((await client.query('SELECT count(*)::integer AS n FROM mixx_field.schema_migrations')).rows[0].n, 2);
    });

    const location = randomUUID(), bottle = randomUUID();
    await client.query("INSERT INTO mixx_field.locations(id, location_type, name) VALUES ($1, 'venue', 'Lock test location')", [location]);
    await client.query("INSERT INTO mixx_field.bottles(id, sku, name, msrp, is_third_party) VALUES ($1, 'LOCK-TEST', 'Lock test bottle', 25, true)", [bottle]);
    await client.query("INSERT INTO mixx_field.ratepour_tags(tag_slug, location_id, bottle_id) VALUES ('lock-test', $1, $2)", [location, bottle]);
    await t.test('scan holds tag attribution stable against concurrent deactivation', async () => {
      await client.query('BEGIN');
      await second.query('BEGIN');
      try {
        await client.query("SELECT set_config('mixx.location_id', $1, true)", [location]);
        await client.query("INSERT INTO mixx_field.scan_events(tag_slug) VALUES ('lock-test')");
        await second.query("SET LOCAL lock_timeout = '150ms'");
        await assert.rejects(() => second.query("UPDATE mixx_field.ratepour_tags SET is_active=false WHERE tag_slug='lock-test'"), error => error.code === '55P03');
        await second.query('ROLLBACK');
        await client.query('COMMIT');
        await second.query("UPDATE mixx_field.ratepour_tags SET is_active=false WHERE tag_slug='lock-test'");
        const scans = (await client.query("SELECT location_id, bottle_id FROM mixx_field.scan_events WHERE tag_slug='lock-test'")).rows;
        assert.deepEqual(scans, [{location_id: location, bottle_id: bottle}]);
      } finally {
        await client.query('ROLLBACK');
        await second.query('ROLLBACK');
      }
    });

    await client.query(`ALTER ROLE ${runtimeRole} LOGIN PASSWORD 'field_test_only'`);
    const runtimeUrl = new URL(url);
    runtimeUrl.username = runtimeRole;
    runtimeUrl.password = 'field_test_only';
    const runtimePool = new pg.Pool({connectionString: runtimeUrl.href, max: 1, connectionTimeoutMillis: 10000});
    try {
      await t.test('real restricted pool reuses connections without leaking location context', async () => {
        assert.equal((await runtimePool.query('SELECT count(*)::integer AS n FROM mixx_field.locations')).rows[0].n, 0);
        const result = await withLocation(runtimePool, location, c => c.query('SELECT id FROM mixx_field.locations'));
        assert.deepEqual(result.rows, [{id: location}]);
        assert.equal((await runtimePool.query('SELECT count(*)::integer AS n FROM mixx_field.locations')).rows[0].n, 0);
        await assert.rejects(() => withLocation(runtimePool, location, async c => {
          try { await c.query('SELECT does_not_exist FROM mixx_field.locations'); } catch {}
          return 'false success';
        }), /did not commit/);
        assert.equal((await runtimePool.query('SELECT count(*)::integer AS n FROM mixx_field.locations')).rows[0].n, 0);
      });
    } finally { await runtimePool.end(); }
  } finally {
    await Promise.allSettled([client.end(), second.end()]);
    if (created) await admin.query(`DROP DATABASE ${database}`);
    await admin.query(`DROP ROLE IF EXISTS ${runtimeRole}`);
    await admin.end();
  }
});
