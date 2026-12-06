# MIXXPRO field database — Ticket #1

This package starts the canonical PostgreSQL backend for the field MVP. It is
isolated from the existing SQLite application. **It does not switch the running
server to Postgres, migrate live records, provision screens or deploy anything.**

The inspected MIXXPRO main commit is
`57fba506de2d209afa2c15ea4e1ed40b696983de`. Its `apps/server/db.mjs` uses
`node:sqlite`. The older Drizzle schema at `d66995f:packages/db/src/schema.ts`
was a design, not a working Postgres runtime. Treat the field cutover as remaining
work in the six-ticket plan; do not mark Ticket #1 field-ready from this package.

## Data contract

All tables below live in the `mixx_field` schema in the **same MIXXPRO Postgres
database**. This namespace is not another backend.

| Table | Contract |
| --- | --- |
| `locations` | UUID identity, required name, `location_type` is `venue` or `retail_store`. |
| `bottles` | UUID identity, globally unique uppercase SKU, name, exact USD `msrp NUMERIC(10,2)`, explicit `is_third_party BOOLEAN`. No inventory quantities or transactions. |
| `screens` | Minimal supporting registry: existing MIXXWAVE TV UUID where available, canonical location, name. Required for a real screen foreign key; no separate SWAY runtime. |
| `ratepour_tags` | Canonical lowercase hyphenated `tag_slug`, location, bottle, optional screen and active flag. A non-null screen must belong to the same location. |
| `scan_events` | UUID event/retry ID, tag and frozen location/bottle/screen attribution, database timestamp. Append-only. |

`schema_migrations` is migration bookkeeping, not a product entity. No fixture
locations, real device IDs, bottles or printed tags are inserted by migration.

MSRP is USD for this prove-out. Pass decimal strings to the driver; node-postgres
returns `NUMERIC` values as strings. A zero MSRP is allowed but means a derived
price ratio is unavailable. Reject negative, nonfinite and out-of-range prices.
The SKU identifies the exact compared release/size; establish those values during
manual field provisioning. This package does not create a SKU import/admin suite.

## Run checks

From the repository root:

```sh
npm ci --ignore-scripts --prefix packages/field-db
npm test --prefix packages/field-db
npm run check
```

The default package test executes PostgreSQL SQL in PGlite and tests pool-error
handling. The native-server test is explicitly skipped unless `POSTGRES_TEST_URL`
is set. It must be a disposable **test** PostgreSQL server whose test role can
create databases and roles. It creates and drops only a new random test database
and a new random role. It never uses `MIXXPRO_DATABASE_URL` for tests.

```sh
# Supply POSTGRES_TEST_URL through the test environment, without printing secrets.
npm run test:postgres --prefix packages/field-db
```

`.github/workflows/field-postgres.yml` runs the same contracts on PostgreSQL 17.
PGlite alone is not evidence of independent server-client concurrency or hosting.

## Apply to an explicitly selected PostgreSQL environment

Set `MIXXPRO_DATABASE_URL` through the environment/secret manager. This package has
no default database, SQLite fallback, automatic startup migration or deployment hook.

```sh
npm run migrate --prefix packages/field-db
```

The runner uses one transaction and a transaction-scoped advisory lock. It
checks applied SQL hashes before executing pending files. A repeated run is a
no-op; changed historical SQL and unknown applied versions fail. Add a new
numbered migration for future schema changes. If a connection is lost around
commit, inspect migration state before retrying; never infer that an uncertain
commit failed.

For the first staging run, use an isolated Postgres database. Validate the exact
candidate, re-run the migration, and establish backup/restore before live use.
Reverting application code leaves these additive tables intact. There is no
automatic destructive down migration; do not drop collected field records as
an application rollback.

## Runtime access boundary

Use separate migration-owner and application roles. The HTTP runtime must be a
non-owner, non-superuser, `NOBYPASSRLS` role. No role credentials or global grants
are created by this migration. Start with the privileges needed for the route:

```sql
-- Replace field_runtime with the already-provisioned application role.
GRANT USAGE ON SCHEMA mixx_field TO field_runtime;
GRANT SELECT ON mixx_field.locations, mixx_field.bottles, mixx_field.screens,
  mixx_field.ratepour_tags, mixx_field.scan_events TO field_runtime;
GRANT INSERT ON mixx_field.scan_events TO field_runtime;
```

Schema/catalog provisioning uses a separate authorized operator path. Do not give
public HTTP routes catalogue writes, schema ownership or `BYPASSRLS`.

After the server authorizes a guest, device or operator against durable membership,
call `withLocation(pool, authorizedLocationId, operation)`. It sets transaction-local
`mixx.location_id`, commits/rolls back and releases the connection. Missing location
context yields no location-owned rows. A failed rollback evicts the connection.
The context UUID is **not authentication**: accepting it from a browser header or
query without authorization would defeat isolation.

The shared bottle catalogue contains public bottle facts. Locations, screen
registry, tags and scan events have forced row-level security. The scan trigger
uses tightly scoped owner privileges only to lock/read an active tag; it also
checks the authorized location explicitly. The runtime does not need tag update
privileges to insert a scan.

## Scan semantics reserved for Ticket #6

Only insert the event ID and tag slug after trusted routing resolution. The
database replaces any caller-supplied attribution and time. It locks the tag while
resolving it, rejects inactive/unknown tags, and preserves historical attribution
if the tag is later edited. Reusing the same event UUID for an **internal retry**
cannot increment counts twice; the HTTP layer must verify that a retry matches
the same intended tag. A new physical navigation is a distinct event. The schema
does not claim to deduplicate people, bots or camera previews.

A public `/r/:tag_slug` request does not yet know its authorized location. Ticket
#6 must add a narrow trusted active-tag resolver returning only canonical routing
context, then use `withLocation`. Never solve this by accepting a visitor's chosen
location or using the migration role for HTTP requests. Route resolution,
redirects, anonymous sessions, receipts and ops APIs are not implemented here.

## Remaining work before closing Ticket #1

- Apply and validate in the selected staging Postgres environment.
- Provision least-privilege runtime/operations access and connection settings.
- Establish the explicit canonical mapping for three venues, five retail
  locations and eight real screen IDs; do not infer them from demo fixtures.
- Complete the field runtime connection contract, coordinated with Tickets #2,
  #3 and #5. The field paths must fail if Postgres is unavailable and must never
  fall back to SQLite, demo memory or a second field database.
- Integrate only the field-facing paths. Existing SQLite pilot code is outside
  the current change, as are commerce/import/admin-suite features.

See `docs/FIELD-MVP-PR-PLAN.md` for the six-ticket PR sequence and acceptance gates.
