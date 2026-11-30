# Bourbon Games — shared-player pilot (November 30, 2026)

## Where it lives

- Pilot: https://bourbon-games-shared-pilot.onrender.com
- Private moderation page: https://bourbon-games-shared-pilot.onrender.com/admin
- Stable visual prototype: https://bourbon-games-ipad-demo.onrender.com/?v=15
- Development branch: `build/bourbon-games-shared-pilot`
- Code: `bourbon-games-live/{server.mjs,app.js,index.html,admin.js,admin.html,catalog.json,test.mjs}`

The visual prototype is deliberately **not** overwritten. The new pilot uses a standalone Node.js API, signed-in accounts, a shared catalog and server-enforced rules.

## Player flow

1. Adult self-declares age 21+, supplies invite code, email, handle, and 12+ character password. Passwords are scrypt-hashed; sessions use HTTP-only, SameSite=Lax cookies.
2. My Bar: search 99 seeded bottles, filter by brand/style, add or remove owned bottles. Submit a new custom bottle for administrator approval.
3. Blend: first entry is free. Submit a named recipe with two distinct approved bottles and a 5–95% ratio.
4. Judge: pass the three-question qualification (at least 2 correct), own both ingredients, confirm the recipe was prepared, then score nose, palate, finish, and overall. Self-scoring and duplicate scoring are rejected by the server. Two distinct peer judgments are required per subsequent blend submission.
5. N/A: free forecasting on moderator-published real matchups, locked before deadlines. One per player and matchup. Only verified results generate nonredeemable Market IQ; no wagers, purchases, cash, or prize conversions.
6. Academy: judge qualification is implemented. Further lessons are planned.
7. Community: actual player/blend/judgment counts; no fabricated winners or leaderboard.

## Moderation

The admin page accepts the `BG_ADMIN_KEY` **in memory only** and uses it for authenticated admin API requests. Admins can approve/reject custom bottles, resolve player reports, hide/reopen/close blends, publish free N/A matchups, and record evidence-backed results after a matchup closes. Admin actions are recorded in `admin_audit`.

Never commit invitation codes, admin keys, database passwords, or personal account credentials.

## API routes

Public:
- `GET /api/health`
- `GET /api/catalog`
- `GET /api/community`

Authenticated:
- `POST /api/auth/register`
- `POST /api/auth/login`
- `POST /api/auth/logout`
- `GET /api/me`
- `POST /api/bar`
- `POST /api/catalog/custom`
- `POST /api/blends`
- `GET /api/blends/queue`
- `POST /api/judge/qualify`
- `POST /api/blends/:id/judgments`
- `GET /api/forecasts`
- `POST /api/forecasts`
- `POST /api/report`

Admin-key protected:
- `GET /api/admin/queue`
- `POST /api/admin/catalog`
- `POST /api/admin/reports`
- `POST /api/admin/blends`
- `POST /api/admin/forecast`

## Environment

- `BG_INVITE_CODE`: secret, 12+ characters; invite-only pilot accounts.
- `BG_ADMIN_KEY`: secret, 24+ characters; administrator moderation.
- `BG_DB_PATH`: SQLite database path.
- `BG_STORAGE_MODE`: `ephemeral` until persistent storage is properly configured.
- `BG_ORIGIN`: optional exact HTTPS allowed origin.
- `NODE_ENV=production`.

Run locally from repository root with Node 22.16+:

```sh
BG_INVITE_CODE=local-only-invite-secret BG_ADMIN_KEY=local-only-administrator-secret BG_DB_PATH=/tmp/bg-local.sqlite NODE_ENV=development node --experimental-sqlite bourbon-games-live/server.mjs
```

Automated validation:

```sh
node --check bourbon-games-live/app.js
node --check bourbon-games-live/admin.js
node --check bourbon-games-live/server.mjs
node --experimental-sqlite --test bourbon-games-live/test.mjs
```

## Launch blockers

**The current Render pilot does not have durable storage.** The configured SQLite database path is under `/tmp`, which can be lost during restarts or new deployments. This is a functional pilot only: **do not accept real customers, official scores, real charitable prizes, or payments here.** A free Render Postgres resource was created separately, but is not connected to this application. It expires on December 30, 2026 unless upgraded. A proper SQL storage layer plus secure Postgres URL or an approved persistent disk is required, followed by data migration and real backup/restore testing.

Other required launch work:
- Verified adulthood and state eligibility, privacy terms, secure recovery and account deletion.
- Independent confirmation and audit of real sensory results, anti-collusion signals, disputes and player appeals.
- Source and approval workflow for official Whiskey Index calculations.
- Real multiplayer field test across independent devices, load/rate-limit/security test, error telemetry.
- Publisher, sponsor and affiliate contracts; disclosures and rights for media/creator assets.
- Optional separated checkout, fulfillment, and membership integration (not a prerequisite to play).
- Charity selection, transparent funding and distribution, event/venue and promotion rules reviewed by Missouri ATC or qualified counsel.
- Periodic backups, staged releases, disaster recovery and production monitoring.

## Architecture decision

**MIXX Group / Bourbon Games operates the games and media. Old Road / Barrel King remains a separate commercial alcohol seller.** Both can operate under Bourbon Legacy Group, but corporate separation does not automatically exempt an event or promotion from state alcohol law.

Preserve the free participation path and separate ledgers:
- Sensory reviews and blend results: peer opinions, not automatically official.
- N/A Market IQ: locked forecasting, no money or redeemable value.
- Academy XP: education only.
- Real charitable event donations: inactive until rules and verification approved.

## Rollout policy

Never treat an implementation as complete merely because a deployment is marked live. Ship from the isolated development branch after syntax, automated API tests, staged browser flows and explicit data durability checks. The existing production/static demonstration is the rollback reference.
