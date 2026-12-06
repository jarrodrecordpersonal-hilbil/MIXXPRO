import assert from 'node:assert/strict';
import {createHash, randomUUID} from 'node:crypto';
import {migrate, readMigrations} from '../migrate.mjs';
import {withLocation} from '../location-transaction.mjs';

const migration = (name, sql) => ({name, sql, sha256: createHash('sha256').update(sql).digest('hex')});
const row = async (db, sql, values) => (await db.query(sql, values)).rows[0];
const rejectsCode = (fn, code) => assert.rejects(fn, error => [code].flat().includes(error.code));

/** Each caller supplies an isolated, disposable PostgreSQL-compatible database. */
export async function fieldContracts(t, db, runtimeRole) {
  const locationA = randomUUID(), locationB = randomUUID();
  const screenA = randomUUID(), screenB = randomUUID();
  const bottleA = randomUUID(), bottleB = randomUUID();
  const pool = {connect: async () => ({query: (...args) => db.query(...args), release() {}})};
  const scope = (id, fn) => withLocation(pool, id, fn);

  await t.test('migration is atomic, repeatable and detects applied-file drift', async () => {
    const migrations = readMigrations();
    const broken = migration('002_test_failure.sql', 'CREATE TABLE mixx_field.should_rollback(id integer); SELECT missing_column FROM mixx_field.should_rollback;');
    await assert.rejects(() => migrate(db, [...migrations, broken]));
    assert.equal((await row(db, "SELECT to_regnamespace('mixx_field') AS value")).value, null);
    assert.deepEqual(await migrate(db), ['001_canonical_field.sql']);
    assert.deepEqual(await migrate(db), []);
    assert.equal((await row(db, 'SELECT count(*)::integer AS n FROM mixx_field.schema_migrations')).n, 1);
    const changed = migration(migrations[0].name, `${migrations[0].sql}\n-- changed`);
    await assert.rejects(() => migrate(db, [changed]), /Applied migration was changed/);
    await assert.rejects(() => migrate(db, []), /unknown migration/);
    assert.deepEqual(await migrate(db), []);
  });

  // Synthetic fixtures only; no identities for actual field devices are seeded.
  await db.query('INSERT INTO mixx_field.locations(id, location_type, name) VALUES ($1, $2, $3), ($4, $5, $6)',
    [locationA, 'venue', 'Test golf bay', locationB, 'retail_store', 'Test retail store']);
  await db.query('INSERT INTO mixx_field.screens(id, location_id, name) VALUES ($1, $2, $3), ($4, $5, $6)',
    [screenA, locationA, 'Test bar TV', screenB, locationB, 'Test aisle TV']);
  await db.query('INSERT INTO mixx_field.bottles(id, sku, name, msrp, is_third_party) VALUES ($1, $2, $3, $4, $5), ($6, $7, $8, $9, $10)',
    [bottleA, 'TEST-A', 'Test bottle A', '89.99', false, bottleB, 'TEST-B', 'Test bottle B', '125.00', true]);

  await t.test('canonical records enforce types, normalized identifiers and finite prices', async () => {
    await rejectsCode(() => db.query("INSERT INTO mixx_field.locations(location_type, name) VALUES ('warehouse', 'Bad type')"), '23514');
    await rejectsCode(() => db.query("INSERT INTO mixx_field.locations(location_type, name) VALUES ('venue', '   ')"), '23514');
    for (const price of ['-1', 'NaN', 'Infinity', '-Infinity']) {
      await assert.rejects(() => db.query('INSERT INTO mixx_field.bottles(sku, name, msrp, is_third_party) VALUES ($1, $2, $3, true)', ['BAD-PRICE', 'Bad price', price]));
    }
    await rejectsCode(() => db.query("INSERT INTO mixx_field.bottles(sku, name, msrp, is_third_party) VALUES ('test-a', 'Lowercase SKU', 10, true)"), '23514');
    await rejectsCode(() => db.query("INSERT INTO mixx_field.bottles(sku, name, msrp, is_third_party) VALUES ('TEST-A', 'Duplicate SKU', 10, true)"), '23505');
    await rejectsCode(() => db.query("INSERT INTO mixx_field.bottles(sku, name, msrp) VALUES ('MISSING-FLAG', 'Missing flag', 10)"), '23502');
    const bottle = await row(db, 'SELECT msrp::text AS msrp, is_third_party FROM mixx_field.bottles WHERE id=$1', [bottleA]);
    assert.deepEqual(bottle, {msrp: '89.99', is_third_party: false});
  });

  await t.test('tags allow no screen but reject dangling or cross-location relationships', async () => {
    await db.query('INSERT INTO mixx_field.ratepour_tags(tag_slug, location_id, bottle_id, screen_id) VALUES ($1, $2, $3, $4)', ['golf-a', locationA, bottleA, screenA]);
    await db.query('INSERT INTO mixx_field.ratepour_tags(tag_slug, location_id, bottle_id) VALUES ($1, $2, $3)', ['retail-a', locationB, bottleB]);
    await rejectsCode(() => db.query('INSERT INTO mixx_field.ratepour_tags(tag_slug, location_id, bottle_id, screen_id) VALUES ($1, $2, $3, $4)', ['wrong-screen', locationA, bottleA, screenB]), '23503');
    await rejectsCode(() => db.query('INSERT INTO mixx_field.ratepour_tags(tag_slug, location_id, bottle_id) VALUES ($1, $2, $3)', ['bad-bottle', locationA, randomUUID()]), '23503');
    await rejectsCode(() => db.query('INSERT INTO mixx_field.ratepour_tags(tag_slug, location_id, bottle_id) VALUES ($1, $2, $3)', ['Bad/Slug', locationA, bottleA]), '23514');
    await rejectsCode(() => db.query('INSERT INTO mixx_field.ratepour_tags(tag_slug, location_id, bottle_id) VALUES ($1, $2, $3)', ['golf-a', locationB, bottleB]), '23505');
    assert.equal((await row(db, "SELECT screen_id FROM mixx_field.ratepour_tags WHERE tag_slug='retail-a'")).screen_id, null);
  });

  await t.test('scan attribution and timestamp are server-owned, append-only and preserved after tag edits', async () => {
    const id = randomUUID();
    const before = Date.now();
    const scan = await scope(locationA, client => row(client, `INSERT INTO mixx_field.scan_events
      (id, tag_slug, location_id, bottle_id, screen_id, scanned_at)
      VALUES ($1, 'golf-a', $2, $3, $4, '2000-01-01') RETURNING *`, [id, locationB, bottleB, screenB]));
    assert.equal(scan.location_id, locationA);
    assert.equal(scan.bottle_id, bottleA);
    assert.equal(scan.screen_id, screenA);
    assert.ok(new Date(scan.scanned_at).getTime() >= before - 1000);
    await rejectsCode(() => scope(locationA, client => client.query("INSERT INTO mixx_field.scan_events(id, tag_slug) VALUES ($1, 'golf-a')", [id])), '23505');
    await rejectsCode(() => db.query('UPDATE mixx_field.scan_events SET bottle_id=$1 WHERE id=$2', [bottleB, id]), '55000');
    await rejectsCode(() => db.query('DELETE FROM mixx_field.scan_events WHERE id=$1', [id]), '55000');
    await db.query("UPDATE mixx_field.ratepour_tags SET bottle_id=$1, screen_id=NULL WHERE tag_slug='golf-a'", [bottleB]);
    const historic = await row(db, 'SELECT bottle_id, screen_id FROM mixx_field.scan_events WHERE id=$1', [id]);
    assert.deepEqual(historic, {bottle_id: bottleA, screen_id: screenA});
    await db.query("UPDATE mixx_field.ratepour_tags SET is_active=false WHERE tag_slug='golf-a'");
    await rejectsCode(() => scope(locationA, client => client.query("INSERT INTO mixx_field.scan_events(tag_slug) VALUES ('golf-a')")), '23503');
    await rejectsCode(() => scope(locationA, client => client.query("INSERT INTO mixx_field.scan_events(tag_slug) VALUES ('unknown-tag')")), '23503');
    await rejectsCode(() => db.query('DELETE FROM mixx_field.bottles WHERE id=$1', [bottleA]), ['23503', '23001']);
    await rejectsCode(() => db.query('DELETE FROM mixx_field.screens WHERE id=$1', [screenA]), ['23503', '23001']);
  });

  // The fixture creator is a superuser; assertions below use a true restricted
  // role. RLS tests run against runtime privileges rather than owner bypass.
  await db.query(`CREATE ROLE ${runtimeRole} NOLOGIN NOSUPERUSER NOBYPASSRLS`);
  await db.query(`GRANT USAGE ON SCHEMA mixx_field TO ${runtimeRole}`);
  await db.query(`GRANT SELECT ON mixx_field.locations, mixx_field.screens, mixx_field.bottles, mixx_field.ratepour_tags, mixx_field.scan_events TO ${runtimeRole}`);
  await db.query(`GRANT INSERT ON mixx_field.scan_events TO ${runtimeRole}`);
  await db.query(`SET ROLE ${runtimeRole}`);
  try {
    await t.test('RLS denies unscoped and other-location reads; read-only tags suffice to record a scan', async () => {
      assert.equal((await row(db, 'SELECT count(*)::integer AS n FROM mixx_field.locations')).n, 0);
      assert.equal((await row(db, 'SELECT count(*)::integer AS n FROM mixx_field.screens')).n, 0);
      await rejectsCode(() => db.query("INSERT INTO mixx_field.scan_events(tag_slug) VALUES ('retail-a')"), '23503');
      await scope(locationB, async client => {
        assert.deepEqual((await client.query('SELECT id FROM mixx_field.locations')).rows, [{id: locationB}]);
        assert.deepEqual((await client.query('SELECT id FROM mixx_field.screens')).rows, [{id: screenB}]);
        assert.equal((await row(client, "SELECT count(*)::integer AS n FROM mixx_field.ratepour_tags WHERE tag_slug='golf-a'")).n, 0);
        assert.equal((await row(client, 'SELECT count(*)::integer AS n FROM mixx_field.scan_events')).n, 0);
        const scan = await row(client, "INSERT INTO mixx_field.scan_events(tag_slug) VALUES ('retail-a') RETURNING location_id, screen_id");
        assert.deepEqual(scan, {location_id: locationB, screen_id: null});
      });
      assert.equal((await row(db, 'SELECT count(*)::integer AS n FROM mixx_field.scan_events')).n, 0);
      await rejectsCode(() => scope(locationA, client => client.query("INSERT INTO mixx_field.scan_events(tag_slug) VALUES ('retail-a')")), '23503');
      assert.equal((await row(db, 'SELECT count(*)::integer AS n FROM mixx_field.locations')).n, 0);
    });

    await t.test('location transaction rolls back data and does not leak scope into the next pooled request', async () => {
      await assert.rejects(() => scope(locationB, async client => {
        await client.query("INSERT INTO mixx_field.scan_events(tag_slug) VALUES ('retail-a')");
        throw new Error('simulated downstream failure');
      }), /simulated downstream failure/);
      const count = await scope(locationB, client => row(client, 'SELECT count(*)::integer AS n FROM mixx_field.scan_events'));
      assert.equal(count.n, 1);
      assert.equal((await row(db, 'SELECT count(*)::integer AS n FROM mixx_field.scan_events')).n, 0);
      await assert.rejects(() => scope('not-a-uuid', () => {}), /canonical location UUID/);
    });
  } finally {
    await db.query('RESET ROLE');
  }
}
