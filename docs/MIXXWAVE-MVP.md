# MIXXWAVE MVP inside MIXX

## Product job

MIXXWAVE is the venue screen and live-event surface in MIXX. Its first useful loop is:

1. Play approved content on a connected venue screen.
2. Invite guests into an exact MIXX Map venue/challenge or the current live event.
3. Review the device's playback record and download evidence for the separately authorized MIXX Trade program.

The pilot starts with one venue, one screen and two guest phones. Add screens after this loop is repeatable. A real TV and phone-camera scan remain field acceptance; automated browser playback does not substitute for those observations.

## Where each property belongs

| Property | Role in this MVP |
| --- | --- |
| MIXX Trade | Program, retailer participation, budget and provisional evidence review. The playback handoff is a downloaded file with an optional operator-entered program reference. |
| MIXXWAVE | Venue playback, an approved guest invitation, live-event presentation and device activity. |
| MIXX Map | The exact public venue or challenge opened by the published QR. Joining, progress and participation remain in Map. |
| SWAY | The separate retail-screen property; it is not another MIXXWAVE setup step. |
| RatePour / MIXX Games | Consumer tasting, learning and game experiences. This release does not merge those accounts with MIXXWAVE's local live-event guests. |
| MIXX PASS | Planned shared identity/progress. Existing logins and guest sessions retain their boundaries. |
| MIXX Truth | Separate verification/evidence work. A playback export does not establish an independent audit. |
| MIXX Ads | Planned general-business buying workflow. This MVP does not add self-service advertising billing. |

## Daily operator flow

### Play

Open `https://mixxwave.com/player/` on the TV browser or HDMI-connected player. In the dashboard, choose **Screens → Add screen**, enter the displayed code and name the screen. Choose that screen, choose a channel with available videos, and press **Play**.

Commands target the selected screen. A channel change must be acknowledged before a subsequent Play command is sent. The page distinguishes a received command from the device's report that video is playing. Offline screens remain visibly offline. A browser may require a local tap to enable playback or sound.

### Invite

Open **Guest experience** from the selected-screen panel or Settings. Add the exact approved public MIXX Map venue or challenge URL, a headline and a short message. Review the publishing window and actual TV group. Blank group means every TV in the venue, not only the currently selected screen.

Save the draft, inspect the destination and preview, then publish. The published snapshot remains active until explicitly replaced, withdrawn or expired. A saved draft does not change a live QR. The application recognizes the Map route shape; the operator must check that the destination is the intended experience and that its venue is participating.

Map invitations use the existing short `/b/` redirect, which preserves the full Map fragment. On ordinary landscape video, an active Map invitation appears as a compact QR card while the film keeps its full frame. Portrait programming retains the side/bottom billboard layout. Ordinary non-Map billboards remain portrait-only.

Only one guest QR takes priority:

1. An active live event presents its event join QR.
2. A published Map experience presents its discovery QR during eligible normal programming.
3. The existing commerce QR appears when no higher-priority invitation is shown.

Clean Screen, QR-off, promotion preferences, group targeting, expiry and offline leases still apply. Sponsor/venue-creative interruptions keep their existing presentation rules. Discovery redirects do not create commerce scans, purchases or reward records.

Use **Live events** for the existing shared local event flow. Public Map routes and live-event guest sessions remain separate experiences; opening either link does not establish a shared account.

### Record

Choose **Screen activity** beside the selected screen. The link carries the venue and screen so an administrator lands on that selected venue rather than the whole network. The reporting server still checks access.

Select the time window and download the MIXX Trade evidence file. The export preserves the report's fixed snapshot and all pages within its documented limit. It includes actual device playback rows, native campaign references and sample/demo indicators. An optional Trade reference is operator-supplied metadata; it does not rewrite historical campaign attribution or create a cross-product database relationship.

Use the file in the matching Trade program's authorized evidence review. The existing CSV download remains explicitly limited to its displayed page.

| Record | Meaning |
| --- | --- |
| Reported playback seconds and outcome | What the player reported about media progress, with recorded timestamps and source. |
| Published Map invitation | Configured presentation and destination; no independent proof of a physical display or human viewing. |
| Map QR opens | Not collected by this discovery redirect. |
| Map visits, challenge completion or redemption | Not integrated into this playback export. |
| Commerce activity | Existing separate records; not inferred from Map discovery or exported as playback evidence. |
| Trade reference | Manual association for review, not verified campaign attribution or automatic delivery credit. |

## Keep outside this MVP

Shared consumer account migration, PASS wallet/payment features, passive arrival detection, Square/depletion feeds, automatic Trade-to-screen scheduling, automated cross-property attribution, production Ads billing and new hosting/database architecture are separate releases. The current Node/SQLite venue service and existing publication/reporting records are sufficient for the first loop.

## Source decisions

This scope follows the owner's December 20, 2026 instruction to make MIXXWAVE work inside the developing ecosystem with the smallest useful MVP. It aligns with the current `MIXX_72_Hour_Execution_Brief_2026-12-19.md`, `MIXX_Revenue_and_Launch_Plan.pdf`, `MIXX_Campaigns_Product_Brief_2026-12-18.md`, and `MIXXWAVE_Arrival_POS_Integration_Plan_2026-12-18.md`. The 72-hour brief explicitly permits manual references while preserving the distinction between a handoff and an automated integration.
