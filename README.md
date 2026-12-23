# MIXXWAVE · MIXXTANK for venues

**Choose your MIXX → choose your TVs → play.**

MIXXWAVE is the venue-facing product. **MIXDATA** is its screen-analytics surface. The public repository name remains `MIXXPRO` for continuity with the existing deployment and history.

A runnable, database-backed pilot, not a static dashboard. It uses a dependency-free Node.js service, a browser venue app and an HTML5 TV player. It has passed automated and native-browser tests; it is **not a certified smart-TV app**.

## Run it

Use Node.js **22.16 or newer**. There is no dependency installation step.

```sh
cp .env.example .env
npm start
# Open http://localhost:3000
# Open http://localhost:3000/player/ in a second browser or HDMI-connected device.
```

Open `/player/` on the TV or its HDMI-connected browser. Scan its QR code with a phone and sign in as a venue owner or manager. For manual entry, open **Screens** and enter the six digits on the TV. Choose **Add screen** if another TV is already paired.

Check the venue, screen name and starting channel on that page. Tap **Connect & play**. The new TV starts with that channel or the saved venue mix, subject to active schedules. Other screens keep their settings. If no videos are ready, **Connect screen** pairs the TV so you can choose content later. Keep the player open and use **Enable playback** if the TV prompts you. **Playing** appears only after the player confirms playback.

The QR opens `/#pair=NNNNNN` on the configured app origin. It fills the code and still requires confirmation. Codes expire after ten minutes. For separate devices, configure the shared HTTPS hostname in `APP_ORIGIN`. A localhost link only works on the machine running the server.

The operator interface uses **Screens**, **Content**, and **Live events** as its primary navigation. Schedules, screen management, venue offers, reports, and network administration remain under **Settings**. Playback commands target one selected screen by default. A received command and actual playback are displayed separately; only a connected screen reporting playback is shown as Playing. Content availability respects publication, readiness, rights, plan, and topic restrictions. Scheduled or assigned programs remain explicit overrides. Remove saved setup returns only the selected screen to manual channel choice; saved definitions and schedules stay in place. Empty channels are collapsed, and the primary Play action stays visible on phone screens.

The [ecosystem MVP](docs/MIXXWAVE-MVP.md) adds **Guest experience** and **Screen activity** beside the selected screen. Publish an exact MIXX Map venue/challenge invitation through the existing draft/publish controls; eligible landscape playback now supports its compact discovery QR. Live-event QR presentation retains priority. Download the selected playback window for a manual MIXX Trade evidence review; shared identity, POS and automatic campaign attribution remain separate work.

For the explicitly labelled six-second sample film, set `DEMO_MODE=true` locally, create an admin with `npm run admin -- --email you@example.test --role admin`, sign in, and choose **Settings → Network admin → Load test videos**. This mode is rejected in production. Demo metadata and video are samples, not real MIXXTANK programming.

## Implemented

- Real signup/login, hashed passwords, revocable sessions, CSRF and venue/brand/admin authorization.
- Multiple venues; single-world MIXX and weighted My Mix; subcategories; saved visual themes; shuffle.
- Pairing codes, per-device credentials, TV groups, selected/all-TV commands and acknowledgement.
- Recurring schedules with venue timezones and overnight support.
- HTML5 video, bounded media-Blob downloads, IndexedDB player state/event queues, shell service worker and expiring offline leases.
- Bunny Stream catalog import, rights/clean-content approval, signed MP4 delivery and R2 private upload signing.
- Real QR images, consented attribution, signed order hooks, integer-money commission/refund ledger and payout recording.
- Free/ad-free/premium entitlements, configurable per-TV Stripe checkout and billing portal adapters.
- Venue events, barrel-pick/exclusive-label promotion hooks, venue referral attribution.
- MIXDATA screen history plus scoped brand reports and admin operations. No invented revenue, online TVs, cached hours or audience dwell.
- Five- or ten-year installation request/approval workflow. No subsidy without a qualifying signed, approved, active agreement.
- A secret-safe launch checker and retained CI logs/source archives.

## What is not complete or live

- Full live provider/merchant acceptance across every integration.
- Physical-TV qualification, native Samsung/LG/Apple/Android apps, casting, kiosk watchdogs and cross-device offline certification.
- Email verification/self-service recovery, MFA and a production security/load audit. Use invite-only onboarding until reviewed.
- Automated bank transfers, tax/KYC handling, legally executed agreements, insurance or installation fulfillment. Payout records do **not** move money.
- A full fulfillment/label-design platform: barrel picks and exclusives currently enter as managed promotion hooks.
- Human dwell/viewer measurement; a playback report does not prove a person watched a display.
- Multi-node storage: the pilot uses SQLite WAL on one persistent host. PostgreSQL/multi-node scaling remains separate engineering.

## Quality checks

```sh
npm run check
npm test
npm run doctor
```

GitHub Actions additionally runs native-browser acceptance, including player pairing, cached/offline playback, MIXDATA reporting, Bunny setup diagnostics and the music-funding setup flow.

## Operations

```sh
npm run admin -- --email owner@example.test --name Owner --role admin
npm run admin -- --email brand@example.test --role brand --brand brand-identifier
npm run backup
```

Keep generated admin passwords private. Set `MIXX_ADMIN_PASSWORD` through your secret manager to choose a password; do not put it in public shell scripts or GitHub.

- [MIXXWAVE launch runbook](docs/MIXXWAVE-LAUNCH.md)
- [Deployment and launch checklist](docs/DEPLOYMENT.md)
- [Bunny Stream and R2 setup](docs/MEDIA_SETUP.md)
- [MIXDATA](docs/MIXDATA.md)
- [Architecture and security boundaries](docs/ARCHITECTURE.md)
- [Merchant and billing hooks](docs/INTEGRATIONS.md)
- [Product rules](docs/PRODUCT.md)

This repository being public does **not** make your media, database, passwords or provider keys public. Those stay outside Git.
