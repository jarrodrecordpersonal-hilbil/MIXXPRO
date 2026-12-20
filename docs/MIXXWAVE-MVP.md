# MIXXWAVE MVP inside MIXX

## Product job

MIXXWAVE is the venue screen and live-event surface in MIXX. Its first useful loop is:

1. Play approved content on a connected venue screen.
2. Invite guests into an exact MIXX Map venue/challenge or the current live event.
3. Review the device's playback record and download evidence for the separately authorized MIXX Trade program.

The pilot starts with one venue, one screen and two guest phones. Add screens after this loop is repeatable. A real TV and phone-camera scan remain field acceptance; automated browser playback does not substitute for those observations.

The owner’s **“50/50” shorthand recognizes two different crowds** across MIXXWAVE, SWAY and MIXX Map: **the three-tier trade** (brands/suppliers, distributors and retailers/venues) and **people out in the wild** (the public watching content, discovering places, playing and participating). The same properties serve both audiences. Public experiences should be useful on their own, including when a person arrives without an active Trade program. Build for the needs of each audience; a feature may serve either or both. This is not an exact numerical balance, feature quota, advertising schedule, budget allocation or revenue split.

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

Open **Guest experience** from the selected-screen panel or Settings. New invitations opened from a selected screen start with that screen as their target. Choose an explicit screen, TV group or whole-venue target and review its name before publishing. Existing publications retain their previous targets until explicitly changed and republished.

Add the exact approved public MIXX Map venue or challenge URL, a headline and a short message. Recognized UUID hex values are normalized without changing unrelated case-sensitive identifiers. Save the draft, open its destination, confirm that the published consumer experience is correct and usable, inspect the TV preview, then publish. Map publication requires the operator’s confirmation for the exact saved destination. This is a human check, not a remote catalogue certification. The published snapshot remains active until explicitly replaced, withdrawn or expired. Saving a draft does not change a live QR.

Map invitations use the existing short `/b/` redirect, which preserves the full Map fragment. On ordinary landscape video, an active Map invitation appears as a compact QR card while the film keeps its full frame. Portrait programming retains the side/bottom billboard layout. Ordinary non-Map billboards remain portrait-only.

Open **Guest phone preview** beneath the TV layout to switch between the content QR page, the optional post-game card and an ended Map link. These layouts use the current draft fields, including unsaved headline and message changes. The preview is read-only and does not publish, open a destination, join a game or record activity. Use **Open link to check** to inspect the real Map destination; the phone layout is not a catalogue or device certification.

Choose **Draft** or **Last published** inside the phone preview to compare the copy, screen/group target and schedule. The published preview reads the stored publication snapshot, so typing or saving a new draft does not alter it. Scheduled, ended and withdrawn publications are labeled distinctly; ended or withdrawn cards are historical layouts, not a claim that guests still receive them. An invitation with no publication has only the draft preview available. Both version and view controls stay local to the preview and leave the editing fields unchanged.

A recognized Map invitation link remains useful after its publication ends. An expired current `/b/` code, or a Map code retired by withdrawal or replacement, opens a simple **Keep exploring** page with the venue's saved name and **Browse MIXX Map**. This page contains no old invitation headline, message or exact destination, needs no JavaScript or sign-in, and opens general Map browsing in the same tab. Active invitations keep their direct redirects. Future scheduled invitations, unknown codes, never-published drafts and inactive non-Map links keep their unavailable response.

Retirement records contain only the old code, its venue and retirement time. They are saved in the publication/withdrawal transaction and remain separate from commerce QR records. Opening a retired link records no commerce scan, purchase, event participation or delivery credit. The additive database upgrade preserves current publications and accounts. Codes already erased by withdrawal or replacement before this upgrade cannot be reconstructed and remain unavailable.

Automatic invitation labels distinguish a venue to explore, a local challenge, a live event and product details. The operator’s headline supplies the specific reason to participate. QR images preserve the encoder’s four-module white border and use a larger responsive footprint. Physical viewing-distance legibility still needs the venue TV and two actual phone cameras; viewport checks do not establish scan distance or speed.

Only one guest QR takes priority:

1. An active live event presents its event join QR.
2. A published Map experience presents its discovery QR during eligible normal programming.
3. The existing commerce QR appears when no higher-priority invitation is shown.

Clean Screen, QR-off, promotion preferences, group targeting, expiry and offline leases still apply. Sponsor/venue-creative interruptions keep their existing presentation rules. Discovery redirects do not create commerce scans, purchases or reward records.

Use **Live events** for the existing shared local event flow. Public Map routes and live-event guest sessions remain separate experiences; opening either link does not establish a shared account.

### Keep exploring after an event

An event QR carries the public venue and screen context. During the guest’s waiting or results view, a **Keep exploring** invitation appears directly beneath a joined player’s score, before the longer result lists, and can link to the currently eligible published Map destination for that same screen. It disappears when the destination expires, is withdrawn, or is no longer eligible. Legacy event links without a screen context do not guess a destination from another room.

The continuation opens the exact public Map link. It does not transfer an event identity, automatically join a Map challenge, save a visit, or create a purchase record. Existing event picks, scores, guest sessions and optional account tools remain intact.

The phone card includes the invitation's published message as well as its headline. The complete message appears after the action so guests can open the destination immediately on compact phones. For joined guests viewing results, optional account controls follow the continuation and phone header spacing tightens so the score and next action stay together. Those controls return to their usual position when the continuation is no longer available. Draft edits do not change the public message; publishing a replacement does. Withdrawing or expiring the invitation removes its message together with the rest of the continuation.

### Record

Choose **Screen activity** beside the selected screen. The link carries the venue and screen so an administrator lands on that selected venue rather than the whole network. The reporting server still checks access.

Select the time window and download the MIXX Trade evidence file. The export preserves the report's fixed snapshot and all pages within its documented limit. It includes actual device playback rows, native campaign references and sample/demo indicators. An optional Trade reference is operator-supplied metadata; it does not rewrite historical campaign attribution or create a cross-product database relationship.

Use the file in the matching Trade program's authorized evidence review. The existing CSV download remains explicitly limited to its displayed page.

**Copy summary for MIXX Trade** prepares the same complete reporting snapshot and makes a plain-text summary available for manual evidence notes. It includes the selected venue/screen, UTC and explicitly named display-time-zone window, reported playback counts/seconds, demo and unknown flags, and the unverified operator reference. The existing JSON schema and native campaign IDs remain unchanged. Historical invitation presentation and offline-gap duration are not reconstructed from current configuration. A clipboard fallback leaves the complete summary visible for manual copying.

| Record | Meaning |
| --- | --- |
| Reported playback seconds and outcome | What the player reported about media progress, with recorded timestamps and source. |
| Published Map invitation | Configured presentation and destination; no independent proof of a physical display or human viewing. |
| Map QR opens | Not collected by this discovery redirect. |
| Map visits, challenge completion or redemption | Not integrated into this playback export. |
| Commerce activity | Existing separate records; not inferred from Map discovery or exported as playback evidence. |
| Trade reference | Manual association for review, not verified campaign attribution or automatic delivery credit. |

## First room acceptance

Grade commercial ease and consumer value separately with one real TV and two separate guest phones. Operator browser checks do not finish this field gate.

| Moment | Commercial observation | Consumer observation |
| --- | --- | --- |
| Connect and play | The selected TV connects; Play and remote controls produce the reported state. | Video and sound work on the physical display from a normal seat. |
| Publish an invitation | Only the explicitly chosen screen receives the reviewed, currently usable destination. | Both testers can explain the invitation before scanning; the QR opens its promised destination at the room’s actual viewing distance. |
| Join a live event | The event replaces the Map QR without competing invitations. | Two phones retain separate event participants and can complete a deliberate action. |
| Continue from results | The screen’s still-eligible Map publication supplies the continuation. | Each phone can open that exact Map card without rescanning the TV; no visit or challenge enrollment happens automatically. |
| Review delivery | The complete export and copied summary use the same reporting window and preserve sample flags. | Witnessed participation is written down separately from player reports; purchases remain outside this test. |

Use actual host-approved information or clearly labeled rehearsal content. Operator confirmation cannot turn a demonstration offer into a redeemable promise. QR distance, focus time, physical audio and real Map-side persistence must be observed and recorded during this test.

## Keep outside this MVP

Shared consumer account migration, PASS wallet/payment features, passive arrival detection, Square/depletion feeds, automatic Trade-to-screen scheduling, automated cross-property attribution, production Ads billing and new hosting/database architecture are separate releases. The current Node/SQLite venue service and existing publication/reporting records are sufficient for the first loop.

## Source decisions

This scope follows the owner's December 20, 2026 instruction to make MIXXWAVE work inside the developing ecosystem with the smallest useful MVP. It aligns with the current `MIXX_72_Hour_Execution_Brief_2026-12-19.md`, `MIXX_Revenue_and_Launch_Plan.pdf`, `MIXX_Campaigns_Product_Brief_2026-12-18.md`, and `MIXXWAVE_Arrival_POS_Integration_Plan_2026-12-18.md`. The 72-hour brief explicitly permits manual references while preserving the distinction between a handoff and an automated integration.

## Standard content QR: a useful public next step

The existing content QR at `/r/<code>` opens a public **Keep exploring** page. A valid QR offers **Browse MIXX Map** even before a venue connects a shop. The browse destination opens the public Map in the same tab; it does not require an operator sign-in, shopping consent, or a new ChatGPT browser panel. The saved venue name remains visible as context, including test venue names. Practice experiences retain their Map-side labels.

When a content QR identifies an eligible screen with a published Map invitation, the page offers that exact venue or challenge instead. It reuses the existing publication selection, screen settings and seat checks; a venue-only QR never guesses which screen's invitation to use. The client refreshes this public projection and falls back to general browsing when an exact destination lease expires. Missing or expired standard `/r/` QR codes keep their existing unavailable response; their separate commerce validity rules are unchanged.

Exact invitations display a **LOCAL CHALLENGE** or **EXPLORE THIS VENUE** label, the published headline, and the published message. The main button precedes the message so the action remains reachable on compact phones. Fallback clears the exact invitation's label and copy. A failed or timed-out lookup hides the unavailable destination and offers **Try again**, which reloads the public lookup without reloading the page; success moves keyboard focus to the Map button. Background refreshes never take focus. This changes neither private console authentication nor the separate shop consent flow.

Opening this page or following its Map link does not write a commerce scan, purchase, visit, challenge enrollment, or shared identity. A configured shop retains its separate age/attribution consent flow. This gives the current pilot QR a working consumer next step without publishing a new venue offer or changing the TV's programming.
