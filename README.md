# nodo-data

Public data files for **nodo**, an app that gives public affairs professionals fast access to EU institutions: MEPs, the Commission, the Council and the Parliament calendar and plenary agendas.

Served by GitHub Pages at `https://gianmariasisti-afk.github.io/nodo-data/`. Open that address on a phone and use Share → Add to Home Screen (iPhone) or Install app (Android).

The app reads `v1/` from its own origin. Profile, favourites and file lists live in the browser. When `config.js` is filled in (see SETUP.md) people can sign in with Apple, Google, LinkedIn or an email link and their data follows them to every device.

## Layout

```
index.html            the nodo app (PWA)
config.js             Supabase URL and public key (empty = preview mode)
vendor/               supabase-js (bundled so the app works offline)
supabase/schema.sql   table, row-level security and account deletion
SETUP.md              how to switch on accounts and sync
manifest.webmanifest  install settings (name, icons, colours)
sw.js                 service worker: offline shell, fresh data when online, saved data when the connection is slow
icons/                app icons
v1/
  manifest.json   index of every file with size, checksum and generation time
  meps.json       Members of the European Parliament
  commission.json European Commission (College and cabinets)
  council.json    Council of the EU
  calendar.json   Parliament calendar
  agenda.json     Plenary agendas
  files.json      Legislative files with linked MEPs, Commissioners, cabinet members
  reports.json    Parliament reports and opinions with rapporteur and shadows (automatic pages)
  search-terms.json Hand-kept nicknames of files and topic words, for search
  auto-files.json Auto pages: every codecision file, ongoing or of this term, that nodo does not follow, read weekly from the Legislative Observatory
  minutes.json    Who spoke on the priority files in Parliament committee meetings, from the committees' minutes
  committee-steps.json Dated committee steps ahead on the priority files (votes, trilogue-deal votes, amendment deadlines), from the committees' draft agendas and draft reports
  offices.json    Each MEP's Brussels and Strasbourg office (building, room, telephone) and accredited assistants, names only, from the MEP pages
  press.json      Latest developments: dated items on the priority files with nodo's own takeaway
  sources.json    Source list: media by tier, institutions, analysis sources and excluded domains
```

## auto-files.json (auto pages)

Built by `python3 tools/files/auto_pages.py` in the weekly cloud refresh (the Observatory refuses GitHub runners). It reads the Observatory's XML exports of ongoing COD procedures and of every COD procedure of the 10th term, drops the procedures of `files.json`, and reads each procedure file. Each entry has the shape of a `files.json` entry plus `auto: true`, `stageLabel` (Deal agreed, In trilogue, Committee voted, Positions forming, Adopted), `area` (from the Observatory's subject codes), `events` (the last eight key events) and `next` (the Observatory's forecasts still ahead, all indicative). People are MEP ids with basis `ep-procedure-file`; the Commissioner is matched to `commission.json` by name, the DG to its code. No cabinet staff, Council working party, committee speakers or press: those make a full page. If fewer than half the pages parse, nothing is written; a page that fails keeps last week's entry.

## search-terms.json (nicknames and topics)

Kept by hand. `nicknames`: the names Brussels uses for files ("pharma package", "CSRD", "Omnibus VIII"), each with `aka` (the spellings people type) and `procedures` (Observatory references, each a priority file or an auto page, checked against its official title before it goes in). `topics`: a word people search alone ("plastics", "migration") with `match` (what they type), `words` (the words official titles use for it) and an optional `area` (priority files in that policy area count too). The validator refuses a nickname that points at an unknown procedure or a spelling used by two nicknames. Add names from the searches that found nothing in the Monday recap.

## sources.json (source list)

The one list of outlets and institutions nodo may use. `scripts/sources.mjs` resolves a URL to its entry (a domain matches its subdomains; the longest match wins) and `scripts/validate-data.mjs` refuses anything not on it.

- `media`: tier 1 EU specialist press, tier 2 wires and national press with Brussels desks, tier 3 sector trade press. Tier 3 entries carry a `files` list and appear only on those files, in press and in citations. A press item's `source` must equal the entry's `name`.
- `institutions`: EU institutions and bodies, plus national sources. Institutional press items must match the entry's `inst`.
- `analysis`: law firms, legal publishers, consultancies, think tanks, NGOs, industry bodies, academic blogs. Allowed as `files.json` citations, never as press items.
- `excluded`: domains refused on purpose, with the reason.

To add an outlet, add it here first; the press feeds in `tools/press/config.json` must also be on the list.

`v1` is the schema version. Fields can be added inside v1. A rename or removal creates `v2` and `v1` stays online for installed apps.

## How the app moves between screens

Profiles stack: a person opened from a file sits on top of the file, and Back returns to the file. Every screen change is one browser-history entry, so the phone's back gesture steps back inside nodo. Inside an embedded frame (the Claude artifact) the browser history is left alone and Back walks the same trail in memory. The code is the "navigation" block in `index.html`.

The service worker keeps two caches: `nodo-v<n>` for the app shell and `nodo-data-v1` for `v1/`. Bump `VERSION` in `sw.js` with every change to the shell; the data cache survives app updates, so phones do not download the directory again. Data requests wait 3 seconds for the network and then answer from the saved copy.

The artifact page is this `index.html` without its first line, without `config.js` (so it runs in preview mode) and with `avatars.js` inlined.

## files.json

Nineteen priority legislative files (the list grows by hand; the app counts them).

Editorial rules, enforced by `scripts/validate-data.mjs` since 25 Nov 2026 (content audit): `lede` is the line readers see first, so whoever checks a file's status rewrites or confirms the lede the same day and sets `ledeChecked` equal to `checked`; an MEP may appear only once per role, committee and part; lede, status, caveats and next steps carry no working notes ("could not be read", "from the cloud", "is inferred", "source list", raw "(Agence Europe: …)" brackets); an indicative plenary date cannot sit before the committee vote it depends on. `tools/files/oeil_diff.py` skips the Observatory's "Former committee" tables, which list the previous term's rapporteurs. `procedure` is the main EP procedure; `procedures` lists related ones (the MFF interim report is 2025/0571R(APP)) and each of `parts` can carry its own `procedure`; the update stream follows all of them. `proposal` keeps the Commission reference. Each file lists `meps` (id, role, committee, `basis`), `commission` (lead and associated commissioner slugs), `cabinet` (keys from `commission.json` with a reason), Council configurations, `caveats` and `sources`. `basis` is `ep-open-data` (verified from `activity/` feeds) or `press` (named in reporting, to verify in the EP procedure file). MEP ids match `meps.json`.

## press.json (Latest developments)

Dated items on nodo's files, each with nodo's own one- or two-sentence takeaway and a link to the source. Shown in the app since 31 Oct 2026.

```json
{ "generated": "…", "windowDays": 30, "maxPerFile": 3,
  "files": { "industrial-accelerator-act": [
    { "id": "3f2c…", "date": "2026-10-15", "source": "Agence Europe", "inst": "press", "kind": "press",
      "text": "More than 5,000 amendments were tabled…", "url": "https://…", "people": ["ep:97399"],
      "stage": false, "paywall": true, "added": "2026-10-28" } ] } }
```

- `inst`: `ep`, `council`, `commission`, `advisory` or `press`. `kind`: `institutional`, `press` or `analysis`.
- `text` is 40–240 characters, nodo's own words: no quotation marks, no exclamation marks. `people` are MEP keys from `meps.json`.
- `stage` marks an item that changes a file's stage (the only kind meant to trigger a push, once nodo sends any).
- Items older than `keepDays` (90) are dropped on the next merge; the app shows the last `windowDays` (30).
- `press-merge.mjs` puts every `url` and `confirm` in canonical form before it checks them or computes the id (`canonicalUrl`): MLex links with a section path (`/mlex/<section>/articles/<n>`, which the site answers with an error) become `/mlex/articles/<n>`.
- `text` states facts in the tense the source uses on its publication date: a meeting a page announces stays announced, so the second look can still find the fact on the page.

How it is kept up to date:

1. Every morning the Action "Collect press candidates" (`.github/workflows/press.yml`, `scripts/press-feeds.mjs`) reads the feeds in `tools/press/config.json` and keeps the entries that name a priority file in `data-cache/press/candidates.json`; `data-cache/press/feeds.json` says which feeds answered. A feed that fails is logged, not fatal. Since 10 Nov 2026 every priority file is scanned (`"files": "all"` in the config; before that, five pilot files).
2. On Mondays and Thursdays the cloud scheduled task "nodo press scan" reads the candidates, runs each file's search pack (`node scripts/press-feeds.mjs --packs`: short name, aliases, procedure numbers, Council documents, rapporteurs and shadows) through web search, applies the inclusion test (an item gets in only if it moves the file: a new position, a date, a person, a compromise or a fight) and writes the takeaways.
3. `node scripts/press-merge.mjs --split items.json auto.json review.json --log` checks every item and sorts them by the autonomy policy (`classifyPress` in `scripts/autonomy.mjs`):
   - **Published at once:** items an EU institution published on its own pages (Parliament, Council, Commission, EESC, Committee of the Regions) that do not change the file's stage. The task merges them into `press.json` on main (`node scripts/press-merge.mjs auto.json`) through the validator; each one is appended to `data-cache/autonomy-log.json` and listed under `autonomy` in `status.json` for 7 days.
   - **Published after a double check (since 12 Nov 2026):** press reporting, every item that changes a stage, and items from a generic europa.eu page or a national source. An item passes when it names a second listed source on another site stating the same fact (`confirm`), or when a run on a later day opens its page again and submits it again. Until then it waits in `data-cache/press/pending.json`, which the app never reads. Every run on a later day settles each waiting item: submitted again (it publishes), named in `--failed <id,...>` when its second look fails (dropped at once and logged as `dropped` in `data-cache/autonomy-log.json`), or neither, which counts as a missed look (`missed` in pending.json, e.g. the page did not answer). Two missed looks, or 14 days (`pendingDays`), drop it too. `--pending` prints each waiting item with its `id`; `--drop-pending <id> [why]` takes one out by hand. (Before 27 Nov 2026 a failed second look was only an omission, so failed items sat in pending.json for the full 14 days.) Nothing waits for a merge and the branch `review/press` is no longer used. More than 12 items ready in one run means none is published and the task reports a failure. Take an item down with `node scripts/press-merge.mjs --remove <id>`.
4. `scripts/validate-data.mjs` checks the file again on every push. To take an item down: `node scripts/press-merge.mjs --remove <id>`.
5. Facts that contradict `files.json` are listed in the issue as data checks; they never edit `files.json` (the reference refresh does, and the Observatory wins over the press).

## agenda.json

Sessions are keyed by their first sitting day (`YYYY-MM-DD`).

```json
{
  "checked": "2026-10-03",
  "source": "https://www.europarl.europa.eu/plenary/en/agendas.html",
  "sessions": {
    "2026-10-05": {
      "stage": "final-draft",
      "updated": "2026-10-02",
      "days": {
        "2026-10-05": [
          { "time": "17:45–18:45", "type": "debate", "title": "…", "sub": "…",
            "rapporteur": "Estelle Ceulemans", "rapporteurs": ["256880"], "committee": "EMPL" }
        ]
      }
    }
  }
}
```

- `stage`: `none`, `draft`, `final-draft`, `agenda` or `updated`
- `type`: `debate`, `votes`, `statement` or `other`
- `rapporteurs`: MEP ids that match `id` in `meps.json`; the app turns them into profile links

## meps.json updates

The Action "Update MEP directory" (`.github/workflows/meps.yml`, `scripts/build-meps.mjs`) runs on weekdays. It reads `/meps/show-current` and each MEP's record from the EP Open Data Portal and compares them with `meps.json`.

- Committee and delegation seats and roles, national party, email, homepage and names go straight to main.
- An MEP arriving or leaving, a change of political group, a member losing every committee seat at once, or more than 150 changed records in one run (a reshuffle) wait for review on the rolling branch `review/meps`, with one open issue labelled `meps`. Merging the branch accepts them; the branch and issue are rebuilt on every run and closed when nothing waits.
- Two-run rule (10 Dec 2026): an arrival, departure, group change or loss of every committee seat goes live without review when an earlier day's run already saw the same change. `data-cache/meps-pending.json` keeps the day each change was first seen. Mass changes, and more than 10 changes confirmed in one run, still wait for review. The review branch also opens a pull request, which the GitHub app can merge.
- Photos, `hi` and socials of existing MEPs are never touched. A new MEP arrives without a photo, because the EP photo server blocks GitHub runners; a session with a browser adds it.
- `NOT_IN_API` in the script keeps records the API does not list by decision (Antoni Comín i Oliveres).
- `data-cache/meps-report.json` records each check. Tests: `node --test tests/meps/meps.test.mjs`.

## council.json updates

The Council website (www.consilium.europa.eu) sits behind a Cloudflare bot check that answers 403 to GitHub runners and to cloud sessions (tested 19 Oct 2026 with the domain allowed), so `council.json` has no Action and no cloud task. data.consilium.europa.eu (the document register) is reachable from the cloud; participant lists, the meeting calendar and Coreper dates are not. The weekly reference refresh reads the preparatory bodies' notices of meeting (CM documents, with subject, date and provisional agenda) from the register with `tools/council/cm_notices.py --today <date> --out FILE`: it starts a little below the highest CM number cited in `files.json`, reads upward until 60 numbers in a row have no public notice, and keeps meetings of the next 21 days, with hints of which priority files each agenda names (`files`) or whose working party it is (`workingPartyOf`). A working-party date goes into a file's `next` only when the agenda names the file. A scheduled Claude task on Gianmaria's Mac refreshes it on Mondays and Thursdays at 07:30 Brussels time (the Thursday run catches a Monday the Mac was asleep), through the Claude desktop app's built-in browser. It needs the Mac awake with the app open; the weekday check flags Council data older than 9 days.

The task's auto mode refuses to run code fetched from the web, so the browser part is a short snippet that travels inside the task's prompt (`tools/browser/council.js`). They load no code and only fetch pages; all parsing runs in the repository's Python. After editing a snippet, print the new prompt with `python3 tools/browser/routine-prompt.py` and update the task.

1. `tools/browser/council.js`, in a tab on consilium.europa.eu, reads the meeting calendar (from the first of the month to the end of the year, at least 6 months ahead), the Coreper I and II dates (next 9 months) and, for every formal Council meeting of the last 60 days that `data-cache/council-raw.json` does not hold yet, the official list of participants (PDF, passed as base64).
2. The device bridge cuts tool answers above about 260,000 characters and a participant list is about 230,000 characters in base64, so the collection comes in slices of 180,000 characters: `await window.__nodoNext()` answers one slice at a time, padded so the agent harness saves it to a file.
3. `tools/council/from_browser.py SLICES... --out FILE` joins the slices, checks the SHA-256 of the whole collection, reads the PDFs with pdfplumber and builds the collection. PDF text arrives in pieces ("M" + "r David VLAJČIĆ", "CYPRU S"); letters closer than 1.5pt join into one word and country headers are recognised with or without spaces. A header sharing a line with a name ("KLEIWEG DE ZWAAN AUSTRIA *") is split.
4. `tools/council/pull.py --body FILE` checks the collection (shape, dates, known countries, consilium meeting pages only), merges it into `data-cache/council-raw.json` (a readable list replaces an unreadable one; lists older than 400 days go, except the newest of each configuration) and rebuilds `v1/council.json` and its manifest entry with `tools/build-council.py`. It refuses a result that loses ambassadors, deputies or a configuration's representatives, or has fewer than 5 meetings or Coreper dates. `data-cache/council-applied.json` records the collection applied.
5. The task commits those four files to main. A run with nothing new changes nothing.
6. `tools/council/permreps-extra.json` holds ambassadors and deputies the lists do not name, from official sources (Permanent Representations' websites, Council documents), with the URL as third field. A newer participant list replaces them.

Tests: `python3 -m unittest discover -s tests/council -p 'test_*.py'` (two real participant lists are fixtures).

## MEP lists of the priority files

`v1/files.json` lists rapporteurs, shadows and rapporteurs for opinion with a `basis`: `ep-procedure-file` (the Parliament's Legislative Observatory procedure file, each name linked to the MEP id), `ep-open-data` (committee documents in the Parliament's open data) or `press`. The app marks the first two Verified. Shadows of a joint committee carry the joint label (`ITRE-LIBE`) because the Observatory lists them together. Entries of a package carry `part` (the part's id), shown next to the committee.

The Observatory blocks GitHub runners but answers cloud sessions. The Weekly nodo reference refresh runs `tools/files/oeil_diff.py` (a Python port of `tools/browser/oeil.js`, kept for runs from the Mac): it compares every priority file with a procedure against the procedure file and lists new, gone or moved names. The task then applies them with `tools/files/apply_mep_diff.py` (new names with basis `ep-procedure-file`, names that left removed, committee moves updated; MEPs not yet in meps.json skipped; more than 25 differences refused) and pushes through the validator and `scripts/refresh-guard.mjs --scope meps`.

## activity/ (MEP feed)

`v1/activity/<EP id>.json` holds one feed per MEP: plenary speeches, written questions (with addressee and answer status) and committee roles (rapporteur, shadow). `v1/activity/q/<question id>.json` holds the question and answer text, which the app loads when a card is opened. `v1/activity/index.json` lists the files and is also summarised in `manifest.json`.

The GitHub Action "Update MEP activity" (`.github/workflows/activity.yml`) runs `scripts/build-activity.mjs` twice a day (03:30 and 15:30 UTC) and commits the result, together with the cache in `data-cache/`. Details are fetched newest first and capped per run (`max_details`, 8000 by default), so the first backfill takes a few days. The job owns `data-cache/questions.json` (question metadata), `data-cache/qtext/` (the text extracted from each question's PDFs, one file per question, written once so the twice-daily commits stay small), `docs.json`, `pdf-diag.json` and `pdf-probe.json` and commits only those: the other jobs write to `data-cache/` while it runs. For a faster backfill start the workflow by hand with `max_details` set to 20000. To test, start it by hand with `only` set to a few MEP ids, for example `257041,256810`. If a stage fails, the previous items of that stage stay in place and the Action opens an issue labelled `structural`.

After the activity files are put back, the same job runs `scripts/build-reports.mjs`, which writes `v1/reports.json`: every report and opinion found in the feeds, with its rapporteur and shadows. The app uses it for automatic pages (a file with no curated page still shows who works on it) and for search. Nothing extra is fetched.

Source: European Parliament Open Data Portal (API v2), CC BY 4.0.

## Plenary agenda automation

The GitHub Action "Update plenary agenda" (`.github/workflows/agenda.yml`, `scripts/build-agenda.mjs`) runs on weekdays at 05:17, 09:17, 13:17 and 17:17 UTC.

1. For each plenary session starting within 21 days, Strasbourg and the Brussels mini-sessions, it reads `/meetings/MTG-PL-<day>/foreseen-activities` from the EP Open Data API for every sitting day. The EP website sits behind a bot check that blocks GitHub runners, the API does not.
2. Time slots, titles, procedure and document references, committees and rapporteurs come from the API. Rapporteurs carry their MEP id in the source, so they link to `meps.json` without name matching.
3. `agenda.json` is rewritten only when the content changed. If one sitting day of a session cannot be read, that session keeps its published entry, so a failure never shortens a live agenda. `stage` is `draft` when first seen more than 4 days before the session, `final-draft` within 4 days, `agenda` on the first sitting day and `updated` after later changes.
4. A new session or a stage change goes into `data-cache/agenda-notify.json`: `latest` holds what this run found, `log` the last 60 days. The Action opens one issue labelled `agenda` for `latest` and closes the older open "Agenda found" issues, so one current announcement stays open. The weekday check reports it.
5. Rapporteur ids missing from `meps.json` go to `data-cache/agenda-unmatched.json`, a `review/agenda-<date>` branch and an issue.
6. If the API fails, the run fails and opens an issue labelled `structural`. `scripts/probe-api.mjs` (workflow input `probe_paths`) fetches any API path for diagnosis.

## Autonomy: what goes live without review

Changes are sorted into three tiers. The policy lives in `scripts/autonomy.mjs`; its tests in `tests/commission/autonomy.test.mjs`.

- **Tier 1, applied automatically.** Commission cabinet changes when a run finds at most 5 of them and none touches a Head of Cabinet, Deputy Head of Cabinet (including acting) or Director of Coordination. Additions, removals and role changes all qualify. Each application is appended to `data-cache/autonomy-log.json` and listed under `autonomy` in `status.json` for 7 days. Phone, responsibility and contact updates were already automatic.
- **Tier 1 for Latest developments (since 10 Nov 2026).** Items from an EU institution's own page that do not change a file's stage are published by the press scan without review, logged the same way. See "press.json".
- **Tier 2, applied after a double check (since 12 Nov 2026).** Senior cabinet roles and every people change in the President's cabinet. The first run that reads the change records it in `pending` of `data-cache/commission-report.json` and applies nothing; a run on a later day that reads the same change applies it and logs it. No branch and no issue while a change waits for its second reading.
- **Tier 3, waits for a merge.** Commissioners joining or leaving the College, and any batch over the limit. The rule is all-or-nothing per run: one change that waits holds the whole batch; a Tier 3 change puts the proposal on `review/commission`, and the issue says why.
- **Failure issues close themselves.** The Commission, MEP directory, file stream and agenda workflows close their own "build needs attention" issue on the next successful run.

The gate is `scripts/validate-data.mjs`. It checks counts, required fields, role classes, duplicate keys, ISO dates, https sources, and that every MEP id, cabinet key and commissioner slug in `files.json` resolves. With `--base <ref>` it also refuses a sudden drop in MEPs or cabinet members. The Commission and MEP workflows run it before every push and push nothing if it fails. `validate.yml` runs it on every pull request and every change to `v1/` on main, and opens an issue if main fails.

## Health status (status.json)

The Action "Publish health status" (`.github/workflows/status.yml`) writes `status.json` to the `status` branch after every data workflow finishes (and on weekdays at 06:20 UTC from pg_cron as a backstop). It holds the latest run of each workflow, open issues, review branches, file counts, the build date of every data file (`freshness`), the dates still ahead for each priority file (`files`) and manifest entries that no longer match their file (`manifestProblems`, from `scripts/status-data.mjs`). The weekday Claude check reads it from `https://raw.githubusercontent.com/gianmariasisti-afk/nodo-data/status/status.json`.

Supabase keeps a copy in `public.data_status` (one row; see `supabase/schema.sql`): the pg_cron job `data-status` runs `public.refresh_data_status()` four times an hour, and the function fetches `status.json` from the `status` branch itself. The maintenance dashboard reads its Data health from that table, so it is at most about 15 minutes behind the last status run. Only the database can call the function.

GitHub started scheduled runs on this repo 6–12 hours late and skipped some (observed October and November 2026). Since 27 Nov 2026 the workflows have no `schedule:` trigger: Supabase pg_cron starts them on time (see "Workflow start times"). Times in this README are UTC start times.

The daily "Update file stream" run also recomputes the `files` entry of `v1/manifest.json` from `v1/files.json`, which is edited by hand, and removes anything in the files map that is not an entry.

## Sources and reuse

Data comes from the European Parliament, European Commission and Council of the EU public websites and open data portals. Check each institution's reuse terms before reusing the data. Everything in this repository is public.

## updates/ (file update stream)

`v1/updates/updates.json` is the latest feed for the priority files (last 90 days plus upcoming Council dates). `timelines.json` holds the full history per file for the file detail screen. `push-queue.json` lists today's push candidates; the sender applies per-user follows, toggles, caps and quiet hours. Events come from the EP Open Data procedure endpoint (`/api/v2/procedures/<year>-<number>`) for every procedure a file follows (committee referral, draft report, amendments, opinions, committee and plenary votes, trilogues, signature, publication), the `next` dates in `files.json` and stage changes. A procedure added to a file later seeds its history without push candidates. State lives in `data-cache/updates/state.json`.

The Action "Update file stream" (`.github/workflows/updates.yml`) runs `scripts/build-updates.mjs` daily at 06:41 UTC and commits the result. The first run per file seeds history without push candidates. If a procedure cannot be fetched the previous events stay, the Action exits non-zero and opens an issue labelled `structural`. Tests: `node --test tests/updates/updates.test.mjs`. To run it by hand: `node scripts/build-updates.mjs --files v1/files.json --out v1/updates --state data-cache/updates --manifest v1/manifest.json`.

Commission and cabinet changes that need a decision follow the same pattern as the MEP directory: one rolling branch `review/commission` and one open issue, rebuilt on every run.

## Push notifications (iPhone app, since 16 Nov 2026)

Design: canvas "nodo Notifications". Three tiers, about files people follow only:

- **File moves**, right away (weekdays 08:00–19:00 Brussels): a stage change or a milestone that moves the file (report adopted in committee, plenary vote, trilogue agreement endorsed, signature, Official Journal).
- **Weekday roundup**, 08:30: everything else new on followed files (people, steps, Latest developments).
- **Monday week ahead**, 08:30: the next 7 days on followed files; it takes Monday's roundup slot.

At most one a day per person; an update is never sent twice; muted files, switched-off tiers and people hidden on a list are skipped. The rules are in `supabase/functions/push-send/plan.js` (tests: `tests/push/plan.test.mjs`).

- **App**: `NodoPushPlugin` in `app/ios/App/App/SceneDelegate.swift` (permission, Apple token, taps), `AppDelegate.swift` forwards the token, `App.entitlements` has `aps-environment`. `app/native/native.js` exposes `nodoNative.push`. In `index.html`, the "Push notifications" block asks at the first follow (nodo's sheet, then iOS), replaces You › Notifications when push is open, registers the phone with `register_push_device`, and lands a tap on Today. The web app is unchanged.
- **Server**: `supabase/push.sql` (also at the end of `schema.sql`): `push_devices`, `push_seen` (when each update was first seen, so "new" means new to nodo, whatever the institution's date), `push_log`, `push_settings` (kill switch, audience, cron secret). The `push-send` Edge Function reads `v1/updates/updates.json`, `v1/files.json` and `v1/press.json` from Pages and sends through Apple (APNs). pg_cron job `nodo-push` calls it at :30 every weekday hour from 06:30 to 17:30 UTC.
- **Audience**: `push_settings.audience = 'admins'` until it is opened with `update public.push_settings set audience = 'all' where id = 1`. `enabled = false` stops every send.
- **Secrets** (Supabase › Edge Functions): `APNS_KEY_ID`, `APNS_PRIVATE_KEY` (the .p8 text), `APNS_TEAM_ID` (or the existing `APPLE_TEAM_ID`).
- **Test**: a signed-in admin can POST `{ "test": true }` to the function to receive "nodo test" on their own phones, or `{}` for a dry run of today's plan.

## Workflow start times (Supabase pg_cron, since 24 Nov 2026)

GitHub's `schedule:` trigger starts runs 7 to 12 hours late. `supabase/dispatch.sql` (migration `workflow_dispatch_schedule`) adds eight pg_cron jobs, `gh-activity` to `gh-updates`, that call GitHub's workflow_dispatch API at the same UTC times as the workflows' `schedule:` lines. They read a fine-grained token (nodo-data only, Actions read and write) from Supabase Vault under the name `github_dispatch_token`; until it is stored, every job does nothing. The dispatched runs were checked from 25 to 27 Nov 2026 (every job fired on the minute, GitHub answered 204, every run succeeded), and on 27 Nov 2026 the `schedule:` lines came out of the eight workflows, so each runs once per slot. pg_cron is now the only scheduler: if the token expires or Supabase is paused, the data stops updating until it is renewed. Check: `select j.jobname, d.status, d.start_time from cron.job_run_details d join cron.job j using (jobid) where j.jobname like 'gh-%' order by d.start_time desc limit 20;`

## Country pages: monument photos and flag band

Each country page shows a national monument photo cut into five columns, a band in the flag's colours, and the monument's name in the top bar. Photos live in `monuments/` (from Unsplash, 900 px wide, photographer credited on the page). Name, place, year, crop and flag layout per country are in `MONUMENTS` and `FLAGS` in `index.html`. Years appear only where a source gives one completion or opening date.

Flag colour sources:
- Specified by the country (law, decree, standard or government guide): AT (Ministry of Defence regulation 2018), DE (federal corporate design 1999), DK (DS 359:2005), EE (Parliament and Government Office), ES (Royal Decree 441/1981, sRGB conversion), FI (Government Decision 827/1993, sRGB approximation), FR (government colour table), HU (MSZ 1361:2009), IE (Department of the Taoiseach), IT (Gazzetta Ufficiale 174/2006 Pantone, hex from FOTW), LT (flag law Pantone, suggested hex), LV (2018 amendment, Pantone 201 C), MT (Graphical Specifications 2008), NL (NEN 1958), PL (Coat of Arms Act 1980, sRGB conversion), RO (Law 75/1994 as revised 2023), SE (NCS), SI (Official Gazette table).
- Official Pantone, hex from Wikipedia or FOTW: BE (Belgian protocol guide), BG (textile Pantone), CY (2006 Pantone), HR (Parliament site), LU (Grand-Ducal Regulation 1993).
- No official shade: CZ (Wikipedia via FOTW), EL (2010 Ministry of Culture emblem guide), PT (Presidency recommendation via Wikipedia; sphere yellow approximated), SK (Album des Pavillons 2023).
- Simplified on purpose: Nordic crosses and Greece's canton keep their layout; coats of arms (HR, PT, SI, SK) and Cyprus's map and branches become small marks.

## Next steps link to their sources

Every dated step under a file's "What happens next" names the source that gives its date (`src` in `v1/files.json`, an id from the file's `sources`). The app shows the step as a link to that page. `scripts/validate-data.mjs` fails a dated step without a source.

### Scheduled checks

Data with a feed is refreshed by GitHub Actions (above). Everything editorial or behind a site that blocks GitHub is checked by scheduled Claude tasks. Each one pushes only through `scripts/validate-data.mjs` and, where it edits data by hand, `scripts/refresh-guard.mjs`.

| Task | When | Covers |
|---|---|---|
| nodo Council and minutes refresh (Mon and Thu) | Mon and Thu 07:30, on Gianmaria's Mac (built-in browser); to move to every weekday, which only Gianmaria can set in the app | council.json meetings, Coreper, participant lists; minutes.json; committee-steps.json; offices.json on Mondays (the Council's and the Parliament's bot checks block the cloud). A run with nothing new changes no data |
| nodo reference refresh (weekdays) | Weekdays 10:37, cloud (after the press scan) | Tuesday, Wednesday and Friday, catch-up run: MEP lists, then only files with a past step or listed by `scripts/freshness.mjs`; the gates also repair the manifest. Monday, full run: files.json status and next steps (scope `files`); MEP lists against the Observatory (scope `meps`); auto pages; Parliament calendar (`calendar`); Presidency handover (`presidency`); hand-added permanent representatives (`permreps`). Thursday, short run: MEP lists, then status and next steps only for files in trilogue, in the Council negotiating box or with a step in the next 14 days |
| nodo press scan (weekdays) | Weekdays 09:47, cloud | Latest developments for every priority file on Mondays, moving and stale files on other weekdays: institutional items go live at once, press items and stage changes after a double check |
| nodo weekly requests and backend | Mon 08:52, cloud | file requests and empty searches from Supabase events; Supabase security and performance advisors, auth and API errors; one email |
| Weekday nodo data check | Mon–Fri 09:47, cloud | reads status.json: workflows, freshness, files `checkedDays`, `reference` (calendar age, Presidency handover, perm reps, task heartbeats, unchecked cabinets, Latest developments coverage), open issues |

**Task heartbeats.** GitHub workflows show in `status.json` through the Actions API; scheduled Claude tasks did not, so a task that stopped was only noticed through old data. Each task that pushes now ends with `node scripts/task-heartbeat.mjs <task> <ok|failed> "<note>"` and commits `data-cache/tasks/<task>.json`, also when the run changed nothing. `status.json` lists them under `reference.tasks` with `ageDays` and `late` (older than the task's longest scheduled gap plus a day; `null` until the first heartbeat). `reference.commission.unchecked` names College members whose team page the last Commission run could not read, and `reference.press` gives the files with a recent item and the newest item's age. The Mac task's prompt carries the heartbeat from its next regeneration (`tools/browser/routine-prompt.py`); until then its `late` stays `null` and the weekday check goes by data age.

- `checked` (per file) is the day status and next steps were last confirmed against sources. The file screen shows it as "Status checked". The validator refuses a `checked` date in the future and any `next` date earlier than `checked`.
- `scripts/refresh-guard.mjs --scope <list> [--sync-manifest]` refuses any change outside the named scopes: `files` (per file status, stage, next, sources, caveats, checked, council.note; top-level asOf and generated), `meps` (the meps lists), `calendar` (v1/calendar.json), `presidency` (presidency.current and presidency.next in council.json), `permreps` (tools/council/permreps-extra.json). `--sync-manifest` updates bytes and sha256 of changed v1 files. Adding or removing a priority file, or changing commissioners, cabinet, DGs or working parties, always stops the push.
- Presidency: the app shows motto, priorities and links from whichever of `presidency.current` or `presidency.next` matches the Presidency in office by date, and nothing when neither does. The reference task adds `next` once the incoming Presidency publishes its programme, and from the handover moves it to `current`.
- `tools/council/permreps-extra.json` holds ambassadors and deputies not named in Council participant lists, as [name, date checked, https source]. The reference task rechecks each entry against its source once a month and updates the date. The Council refresh merges the file into council.json.
- `calendar.json` carries `checked`, set by the reference task after comparing plenary sessions and the published calendar with the Parliament's official calendar pages.
- The Commission updater reads the President's cabinet from `/about/organisation/president_en` (the other members sit under `college-commissioners/<slug>`); its people changes apply after a second reading on a later day. Until 10 Nov 2026 it looked under the commissioners' path, found no team link and skipped the President silently; a member without a team link now counts as a failure and shows in `status.json`.

## Search, automatic pages and your files

- Search forgives typos: a name or a word close to one in the data is matched, with a "Showing results for" line.
- A search with no curated file offers "Request a full page", logged as a `request` usage event.
- Automatic pages: each report or opinion in `v1/reports.json` opens a page with its rapporteur, shadows, other committees on the same file and the PDF. Report and opinion cards in an MEP's activity open it.
- A curated file shows the date its data was checked, its sources and its Legislative Observatory link under the title.
- The Files view starts with Your files and what moved in the last 7 days. "Which files do you track?" is asked once after sign-in. Your week shows what the Monday email will hold.
- The Monday email and alert switches are saved on the profile as `notify`. Nothing is sent yet.

## committee-steps.json

Built by the weekday refresh on the Mac (task "nodo Council and minutes refresh", step 12), for the same bot-check reason as the minutes.

1. `tools/browser/committees.js` runs in a www.europarl.europa.eu tab. For every committee named in `files.json` it reads `/committees/en/<code>/documents/latest-documents` (about 80 recent documents), then each draft agenda (OJ) for a meeting from today on, joint-committee agendas (CJxx) included, and each draft report (PR) or draft opinion (PA) whose amendment deadline is still ahead. Only text leaves the tab.
2. `tools/committees/pull.py` splits each agenda into its numbered items, takes the date and time from the section line above the item, keeps the items carrying a procedure number nodo follows (a file's, a related one or a part's), and turns each bullet into a step: `deal-vote`, `mandate-vote`, `vote`, `opinion-vote`, `amendments`, `consideration`, `debate`, `deadline` (a deadline takes its own date and time). One agenda item gives one step per file. A draft report adds its amendment deadline when no agenda gave it. Steps from documents not read in this run stay while still ahead; past steps drop out.
3. The app adds the steps to each file's own `next` steps (Today, Calendar, file page, brief). An undated "vote" step of the same part and committee gives way to the dated one. Tests: `python3 -m pytest tests/committees`.

## offices.json

Built on Mondays by the same Mac refresh (step 13). `tools/browser/offices.js` reads every current MEP's assistants page (`/meps/en/<id>/x/assistants`), which carries both contact cards and the assistants by category; `tools/offices/pull.py` keeps the Brussels and Strasbourg office (building, room, telephone in +32 form) and the accredited assistants: `team` (the MEP's own) and `pool` (shared with other MEPs, "grouping"). Local assistants, service providers, paying agents and trainees are left out. The Parliament publishes assistants' names only; nodo stores no emails or roles. A run with fewer than 600 MEPs or more than 60 errors is refused.

## minutes.json

Built by the Mon and Thu refresh on the Mac (task "nodo Council refresh (Mon and Thu)", step 7 onwards), because the Parliament's minutes pages sit behind a bot check that GitHub and cloud sessions cannot pass.

1. `tools/browser/minutes.js` runs in a www.europarl.europa.eu tab. It lists the minutes (PV) on the `/committees/en/<code>/meetings/minutes` page of every committee named in `files.json` (lead and opinion committees, joint committees come with them), keeps those from the last 75 days that `data-cache/minutes-raw.json` does not hold yet (25 per run at most), and reads each PDF as text with pdf.js. pdf.js 4.4.168 is kept in `vendor/pdfjs/` and imported from nodo's own site; the app does not load it. Only text leaves the tab: some minutes carry scanned annexes of 15 MB.
2. `tools/minutes/from_browser.py` joins the slices (same protocol and checks as the Council refresh) and parses each set of minutes: committees, date, who presided, agenda items with procedure numbers, stage lines and speakers (with the tag the minutes give them, e.g. "(DG GROW)"), and the Commission officials in the attendance list.
3. `tools/minutes/pull.py` merges them into `data-cache/minutes-raw.json` (kept 400 days) and rebuilds `v1/minutes.json` and its manifest entry. An agenda item belongs to a file when it carries one of the file's procedure numbers (main, related or a part's) or names the file in its title. Speakers are matched to `meps.json` by name; whoever presided that meeting is left out; Commission officials are recognised by their tag or the attendance list. Names that match no MEP are listed in `data-cache/minutes-report.json`.

```json
{
  "through": "2026-10-15", "minutes": 61,
  "files": {
    "industrial-accelerator-act": {
      "meetings": [{ "pv": "CJ80-PV-2026-09-28-1", "date": "2026-09-28", "code": "CJ80", "item": 3, "title": "…", "stage": ["Consideration of draft report"], "spoke": 24 }],
      "speakers": [{ "id": "256843", "n": 2, "dates": ["2026-09-02", "2026-09-28"], "pvs": ["…"] }],
      "officials": [{ "name": "Joan Canton", "dg": "GROW", "spoke": ["2026-09-28"], "present": ["2026-09-02"] }]
    }
  }
}
```

`speakers` holds everyone who spoke, roles included: the app compares them with the file's own lists and shows only the MEPs with no role. Minutes name who spoke, not what they said, and come out a few weeks after each meeting. `scripts/validate-data.mjs` checks that every speaker is in `meps.json` and every file id exists.

## Since the control check of 1 January 2027

- **Presidency handover.** `scripts/presidency-sync.mjs` runs in the daily file stream and sets `council.presidency` on every file and `presidency.current` in `council.json` from the rotation. Prepare the next profile under `presidency.next` before the handover.
- **Council dates from the document register.** `tools/council/register.py` reads the Presidency's note "Draft agendas for Council meetings" on data.consilium.europa.eu (documents named in `tools/council/register.json`) and fills the meetings the website calendar lacks. www.consilium.europa.eu shows a human check that automated browsers do not pass. Agendas go to `data-cache/council-agendas.json`. `council.json` keeps `fetched` for the participant lists and `calendarChecked` for the dates.
- **Crossed titles.** `uncross()` in `tools/build-council.py` swaps the titles of two people of one delegation when a participant list gives each the other's usual post.
- **Closed source.** `scripts/source-open.mjs` runs before every build that reads Parliament's open data portal. A portal that announces a closure ends the build green without new data and is recorded in `data-cache/source-status.json` (`sources` in `status.json`); a portal that is down with no notice fails the build within a minute and a half.
- **Latest developments.** An institution's own page publishes at once, also when it changes a stage. A page that could not be opened no longer counts against a waiting item; it waits ten days.
- **Dates against the Observatory.** `tools/files/oeil_diff.py` also prints `dateIssues`: plenary dates and amendment deadlines that moved, deadlines nodo lacks, recent trilogues the status does not mention. Differences settled by hand are in `tools/files/oeil-known.json`.

## Backup outside Supabase (1 January 2027)

Every night at 02:17 UTC `backup.take()` copies what users made inside the Supabase project (`supabase/backup.sql`). At 02:37, and again at 05:37 if that failed, `backup.offsite()` encrypts the same night with a public key and sends it to the Worker `nodo-backup` on Gianmaria's Cloudflare account, which keeps 14 nights in the D1 database `nodo-backups` (EU jurisdiction) (`supabase/offsite-backup.sql`, `tools/backup/worker.js`). Old copies go only when a new one arrives, so the last ones stay if Supabase is lost. The Worker accepts new copies and nothing else.

Only the private key opens a copy: `~/nodo-keys/nodo-backup-private.asc` on Gianmaria's Mac, with a second copy in his password manager. It is never in this repository.

Open a copy, on the Mac:

    cd ~/Developer/nodo-backup
    npx wrangler login
    npx wrangler d1 execute nodo-backups --remote --json --command "select body from copies order by id desc limit 1" > copy.json
    node -e 'const r=JSON.parse(require("fs").readFileSync("copy.json"));require("fs").writeFileSync("copy.asc",r[0].results[0].body)'
    node restore.mjs copy.asc                    # counts only
    node restore.mjs copy.asc --out ~/nodo-restore   # one JSON file per table; delete the folder afterwards

To rebuild the project: new Supabase project, run `migrations.json` in order, recreate the accounts with the same ids and emails from `auth.users.json`, then insert the other tables. People sign in again with the same email, Google or Apple account. Passwords are not in the backup: those accounts use the sign-in link. Vault secrets, Edge Function secrets and sign-in provider settings are entered again by hand. Tested on 1 January 2027: the copy opened and every count matched; a full rebuild has not been rehearsed.
