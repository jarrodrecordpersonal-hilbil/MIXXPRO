# January 2027 field MVP — six-ticket PR plan

**Target:** January 15, 2027 prove-out; January 12 code freeze. Eight screens:
three venue TVs (Golf Simulator Bar, Cigar Bar, Neighborhood Bar) and five SWAY
retail aisle TVs. This is the scope baseline, not a deployment-readiness claim.

## Locked architecture and boundaries

| Responsibility | One authoritative implementation |
| --- | --- |
| Field persistence, identity, games, reveal, scans and operations | MIXXPRO with PostgreSQL |
| All eight TV screens | The existing MIXXWAVE player under `apps/player/public` |
| Phone entry and game UI | BourbonGames Sites v125, with a scoped HTTPS adapter to MIXXPRO |
| Result integrity | Pinned Prediction Room v2 `dist/whiskeyveritas.mjs` verifier, imported into MIXXPRO; a compatible server receipt-generation adapter |
| RatePour | Canonical tag resolution, scan event, then the public live bottle card |

Excluded changes: MixxOps, MixxNetwork API, Bourbon Blend, The Tank, BarrelPicking,
Bourbon Dream, Hotline, older Clerk bourbongames, Shared SQLite pilot and Arcade.
No inventory/POS/CSV movement imports and no tag-printing administration suite.
No native app store project is added by this mobile-web prove-out.

## Verified starting points

- MIXXPRO main: `57fba506de2d209afa2c15ea4e1ed40b696983de`.
- Rolling blind-game source: `feature/blending-games-rolling-pilot`,
  `f5ccb82c6d3a57e9a6a58e920462ba6be7e24f91`.
- Sites v125: `8bc15c036a52fa2b515391f2fbb6b0e4fcd6cf84`.
- Prediction Room v2: `8813a2708fab54b984d7dd512e4936119e4833ae`.
- Command Center: `52d3e502fa5ba1d1bbac991001d321d9769e19a9`.

**Three implementation corrections:** MIXXPRO main currently runs SQLite;
v125 currently has no `/play` route; the v2 receipt module exports `verify`, not a
receipt generator. None of these is counted as already complete. The Postgres
cutover stays inside the six tickets: foundation in #1, identity in #2, game
transactions in #3, player persistence/contracts in #5, routing/operations in #6.
The existing SQLite runtime is left untouched; no dual writes or field fallback
to it are introduced. The field deployment must start the explicit Postgres
entrypoint only once the dependent routes are ready.

## PR order and dependencies

| Ticket | Delivery unit | Dependencies |
| --- | --- | --- |
| 1 | MIXXPRO Postgres foundation PR | First |
| 2 | MIXXPRO guest-session PR plus coordinated Sites v125 source change | #1 |
| 3 | MIXXPRO field-game engine PR | #1 and #2 identity contract |
| 4 | MIXXPRO receipts/live card PR plus coordinated Sites Goggles change | #1 and #3 |
| 5 | MIXXPRO field-player adapter and MIXXWAVE hardening PR | #1; game projection from #3 |
| 6 | MIXXPRO RatePour/ops PR, Sites routing change, small Command Center handoff | #1–#5 |

Start #5 after #1 while #2/#3 proceed. Integrate #4 after the reveal contract is
stable. Sites changes are source commits/saved versions coordinated with their
MIXXPRO PR; this plan does not invent a GitHub PR mechanism for managed Sites.
Substeps below are parts of these tickets, not additional product tickets.

## 1. [MIXXPRO Schema]

**Current change:** isolated `packages/field-db` package, explicit migration
runner, canonical SQL and tests. Existing SQLite migration/runtime files are
unchanged. The package adds no startup/deploy hook.

### Steps

1. Add canonical `mixx_field.locations`, `bottles`, `ratepour_tags` and
   `scan_events`. Use UUID identity, constrained location types, a canonical
   unique SKU, exact USD MSRP and a real boolean for third-party classification.
2. Add the minimal `screens` relation needed for the nullable tag screen FK.
   Preserve existing MIXXWAVE UUIDs where explicitly mapped. Enforce
   `(screen_id, location_id)` together so a tag cannot target another location.
3. Protect location-owned records with forced RLS. Stamp scan attribution and
   time in Postgres; keep scans append-only and preserve historical references.
4. Make migration application transactional, serialized and checksum-checked.
   Repeated application is a no-op. Keep migration and HTTP runtime roles separate.
5. Apply the candidate in the selected staging Postgres environment, establish
   least-privilege roles and backups, and map the eight actual screen records.
   Provision bottle/tag facts explicitly; do not invent live device IDs or import
   store inventory.
6. Complete the explicit field Postgres connection/entrypoint contract under
   this ticket, then wire #2/#3/#5 to it. A missing/unavailable database must fail
   closed. No field data may go to SQLite, Sites D1 or a memory demo adapter.

### Files

Implemented: `packages/field-db/migrations/001_canonical_field.sql`,
`migrate.mjs`, `location-transaction.mjs`, package/lock files, `test/*`, README;
`.github/workflows/field-postgres.yml`.
Remaining proposed field entrypoint: `apps/server/field-main.mjs` and
`apps/server/field/database.mjs`; these are new files, not edits to the pilot
database adapter.

### Acceptance / status

The current package passes 19 tests with native PostgreSQL 18.1 plus PGlite,
including true concurrent migrations, scan/tag locking, restricted-role RLS and
real pool reuse. All 220 existing repository tests and the syntax check pass.
CI additionally declares a
PostgreSQL 17 gate. These local checks do not prove staging integration or live
cutover. **Ticket #1 is started; the runtime/provisioning acceptance remains open.**

## 2. [Sites v125 Guest Entry]

### Steps

1. Add a small iPhone-first `/play` page and its dedicated assets. v125 has no
   existing `/play` page to unlock.
2. Dispatch `/play`, `/play/`, the required asset allowlist and a scoped
   `/api/field-play/*` family before `protectPreview`. Existing preview rules
   remain outside this field entry path. A page-only exception is insufficient.
3. Implement MIXXPRO-backed anonymous sessions: random opaque token, stored
   digest, expiry and revocation in Postgres. Sites acts as the same-origin HTTPS
   adapter. Set a host-only `Secure; HttpOnly; SameSite=Lax; Path=/` cookie; do not
   put the bearer token in JavaScript, QR links, localStorage or logs.
4. Authorize guest membership, bay and seat on the server. Require same-origin
   mutations/CSRF protection and bounded request limits. Reconnect uses the same
   durable identity after a server restart.
5. Exclude `demo_player`, `browser/demo-mode.mjs`, local preview DB helpers and
   memory-auth shortcuts from the field dependency graph. Adjust the build's
   automatic HTML script injection so `/play` does not silently create field
   identities/activity records in another database.
6. Keep optional Resend email claim after reveal. Playing, submitting and
   reconnecting never depend on email delivery. Sending email is not part of
   the current implementation turn.

### Files

Existing Sites: `server/worker.mjs`, `server/preview-access.mjs`,
`server/assets.mjs`, `scripts/build.mjs`, `tests/preview-access.test.mjs`.
Proposed: `public/play.html`, `public/play.mjs`, `server/field-play.mjs`.
MIXXPRO: a new guest-session migration and `apps/server/field/guest-sessions.mjs`.
Do not reuse `server/score-predictions.mjs` D1 session authority.

### Acceptance

Fresh iPhone Safari opens the complete page/assets/API without a password; a
reload, transient connection loss and MIXXPRO restart retain the same identity.
Forged/expired cookies, cross-origin writes and guessed location/session IDs are
rejected. Production requests cannot enter a demo auth path. Field guests can
finish without claiming an email address.

## 3. [MIXXPRO Game Engine]

### Steps

1. Port only the authorized core from rolling `apps/server/blending.mjs`,
   `routes/blending-core.mjs` and `013_blending_games.sql`. Do not merge the entire
   branch: its recipes/seasons/qualifications/media/rehearsal/preview additions
   exceed this MVP.
2. Persist field sessions, participants/seats, blind sample assignments, numeric
   scorecards, predictions and results in Postgres against canonical location,
   screen and bottle IDs. Reuse the crypto-random shuffle and 0–25 component
   scorecard rules; never reshuffle on reload.
3. Replace synchronous SQLite transaction assumptions with async transactions,
   unique constraints and row locks on the shared session/round. Join, final
   score lock, prediction close and reveal must serialize correctly.
4. Use one engine with three presets:
   - **Golf Sim Bay:** at most four tasting seats, atomically claimed; reconnect
     restores the same seat, samples and locked cards. Spectators do not consume
     tasting seats.
   - **Duel:** exactly two pours. Do not confuse pour count with participant count.
   - **NON ALC / Crowd Pick'Em:** one prediction-only route, the same official
     result and server deadline. Prediction votes never become blind evidence.
5. Publish only blind projections before reveal. Guard reveal by host/location
   authority, phase and required locked cards. The host cannot submit the winner
   or bypass scoring via a generic endpoint. Freeze the active panel before play;
   unresolved missing cards require an explicit cancellation/void rule.
6. Publish one official result and revision for phone and TV. Put receipt
   persistence from #4 in the same reveal transaction. Exact ties display a draw
   for this MVP; do not silently inherit a tie-break that conflicts with WV v2.
   A numeric score total is displayed separately from an A/B blind-ballot winner.

### Files

New Postgres game migration and proposed `apps/server/field/games.mjs`,
`game-presets.mjs`, `game-projections.mjs`. Extend the Sites #2 entry module and
MIXXWAVE's game payload contract, preserving one mobile UI and one TV runtime.

### Acceptance

Concurrent final-seat claims never yield a fifth taster. Reconnect keeps the
original seat and assignments. Bottle identity/MSRP and other private ballots
are absent before reveal. Out-of-range, fractional, stale-revision and locked
score edits fail. Late/duplicate predictions cannot affect results. Two reveal
requests produce one result; an injected failure rolls back result and receipt.
No guest or host can access another location's session.

## 4. [WhiskeyVeritas + Goggles]

### Steps

1. Import the exact v2 `dist/whiskeyveritas.mjs` into MIXXPRO with source commit
   provenance. It exports `verify(record, anchors)` and demonstration anchors;
   it does not export a generator. Do not use the demo anchors for field results.
2. Add a server generation adapter using compatible canonical serialization and
   SHA-256. Pin rules/sides/panel before scoring; freeze scorecards and events at
   reveal. Create per-session setup/final hashes and verify before publishing.
3. Resolve the rule contract before opening a session: v2 supports A/B ballots.
   For pairwise blind play, map each eligible judge's unequal numeric totals to
   an A/B preference; record equal totals as abstentions without inventing a
   winner. Hash the full numeric snapshot as receipt data. If a preset later
   contains more than two samples, compose explicit pairwise receipts within
   the session rather than pretending the v2 verifier supports an N-way tally.
4. Make reveal/receipt creation atomic and idempotent. Reject repeated,
   unqualified, affiliated or pre-exposed votes according to the pinned rules.
   Hashes prove record integrity relative to the saved anchors, not physical
   pour accuracy or a person's identity.
5. Publish a shared live bottle-card contract with bottle ID/SKU/name/MSRP,
   accepted ballot count, wins/losses/ties, defined blind win rate, evidence
   status, method/cohort version, receipt references and `as_of` time.
6. Require at least **10 accepted distinct blind ballots for the bottle** from
   closed verified sessions before publishing comparative metrics. Deduplicate
   retries per participant/round; do not count each score component/pour as an
   extra ballot. Crowd predictions and demo results contribute zero. A four-seat
   bay can reveal while its bottles still show “building evidence.”
7. Display blind performance with MSRP. Do not subtract dollars from percentages
   or reuse the old perception formula. Any derived price delta needs a fixed,
   comparable cohort and explicit formula; the MVP can show the two measures
   side by side. Unknown/zero price yields no price-derived comparison.
8. Replace the production demo data chain, including all its consumers and
   misleading labels. An outage shows unavailable/stale data, never a seeded
   fallback. Make the public bottle card, assets and read API accessible to the
   RatePour guest path.

### Files

MIXXPRO proposed: `apps/server/field/whiskeyveritas.mjs` adapter, a pinned vendor
module, receipt migration, and `bottle-cards.mjs`.
Sites existing: `server/reputation-demo.mjs`, `server/legacy-board.mjs`,
`server/worker.mjs`, `public/whiskey-goggles.mjs`, `whiskey-goggles.html`,
`goggles-format.mjs`, `browser/league-ticker.mjs`, `public/stats-predictions.mjs`
and affected tests. Their old perception/quality-rank formula is not live blind
performance and cannot be relabeled without replacement.

### Acceptance

The imported verifier reproduces every published result; mutation invalidates
the hash. Retry reveal returns the same receipt. Nine accepted ballots suppress
comparison metrics; ten enables the defined metric. NON ALC never increases
that count. Ties/quorum failures remain explicit. Goggles, ticker and RatePour
agree on bottle, counts, price and receipt references.

## 5. [MIXXWAVE Hardening]

### Steps

1. Serve the existing `/player/` runtime for bars and retail. Normalize `/player`
   to `/player/`, setup links, manifest start URL and service-worker scope. Resolve
   location/type from the paired device's server record, never a query-string
   authority claim. No second SWAY player.
2. Implement the field player contracts against Postgres: pairing/device
   credential digest, selected media/manifest configuration, commands and
   acknowledgments, heartbeat/state and game projection. Port the existing
   bounded `POST /api/player/events` ingestion and accepted/rejected-ID response
   so the player's durable outbox drains online; preserve device scoping,
   idempotency and replay limits without adding analytics features. This is the real
   cutover work; changing the existing SQLite routes alone does not satisfy it.
3. Extend the manifest's maximum offline media lease from six hours to seven
   days while preserving earlier asset-rights/campaign cutoffs and bounded
   storage. The six-hour value currently lives in `apps/server/app.mjs`; the
   cache helper follows `expiresAt`. Port the contract into the field service.
4. Centralize effective audio: `operatorMuted || gameOverlayVisible`. Remote
   settings can change during play but cannot unmute background media under an
   active overlay. On exit apply the latest operator preference. Retain mute
   while a stale overlay is still visible during reconnect.
5. Issue game join QR URLs targeting Sites `/play`. Bump the player shell cache
   version and update six-hour explanatory text. Preserve honest missing-media,
   revoked-device and autoplay-blocked states.

### Files

Existing player: `apps/player/public/player.mjs`, `offline.mjs`, `sw.js`,
`manifest.webmanifest`, `index.html`. Existing behavior references:
`apps/server/routes/player.mjs`, `app.mjs`. New field adapter/manifest/device
modules and Postgres player migration provide the backend implementation.

### Acceptance

One real bar device and one real retail device run the identical build. Cached
eligible media plays past six hours and through restart up to its seven-day
lease; earlier rights cutoffs still win. Overlay/remote-audio combinations behave
correctly. Reconnect restores state and revocation applies on the next connection.
Seven-day media availability does not promise seven-day telemetry: the current
outbox is capped at 6,000 events. Do not invent offline playback/heartbeat counts.

## 6. [RatePour + Live Ops Page]

### Steps

1. Put `/r/:tag_slug` on the Sites public origin and forward resolution/logging
   to MIXXPRO. This avoids colliding with MIXXPRO's existing legacy `/r/:code`
   commerce flow. Scope the public page/asset/API exceptions narrowly.
2. Add a trusted active-tag resolver that returns only canonical routing context
   before a location-scoped transaction. The tag table's RLS cannot be bypassed
   with a visitor-supplied location. Use a narrow server capability/function;
   never use the migration/superuser role for public HTTP.
3. Log one server-stamped scan event and redirect to a fixed allowed live bottle
   card URL. Define internal retry identity and confirm a repeated ID belongs to
   the same tag. Invalid/inactive tags fail cleanly. A null screen stays null.
   Count scans as requests, not certified people, purchases or bottle depletion.
4. Add one protected MIXXPRO `/ops` endpoint/page. Query the explicitly registered
   eight screens, including never-connected screens, and show location/type,
   last heartbeat, state, active bay/session, occupied seats and scan counts.
   Join live Postgres facts; include `asOf` and a clear scan-count time window.
5. Poll every five seconds. Preserve the existing 45-second recent-heartbeat
   boundary for “online”; define older known devices as stale/offline and absent
   heartbeats as “never connected.” Refresh errors visibly stale the page.
   Device-reported playback is not proof that the physical TV is powered on.
6. Replace Command Center's hardcoded field status with a link/handoff to this
   protected live view. Do not create a second ops backend or rely on its
   client-only Clerk gate for fleet API authorization.

### Files

MIXXPRO proposed: `apps/server/field/ratepour.mjs`, `ops.mjs`, necessary narrow
resolver/ops SQL and `apps/web/field-ops/*`. Sites: scoped worker routing plus
live bottle navigation from #4. Command Center: small `index.html` status/handoff
change; existing `all live` and automatic green dots are not health telemetry.

### Acceptance and field release gate

Eight registered rows remain visible with all screens unplugged. Disconnecting
one screen changes status without creating a ninth device on reconnect. One bay
shows four seats and keeps the same count after phone reconnect. A valid tag
records correct attribution and reaches the correct card; retries do not inflate
counts. Invalid tags and unauthorized fleet requests fail. An API outage never
leaves a false “all live” display.

Before the January 12 freeze, run the integrated sequence on the release
candidate: provision → pair both screen types → passwordless phone entry → seat
reconnect → blind scoring/prediction lock → guarded reveal/receipt verification
→ ten-ballot card boundary → RatePour redirect/count → screen disconnect/recovery.
Record exact backend commit, Sites version, player build and Postgres migration
set, plus physical-device results. January 13–14 are for field rehearsal and
release-blocking fixes within these six tickets. Readiness requires passing the
integrated loop; source code and isolated tests alone are insufficient.
