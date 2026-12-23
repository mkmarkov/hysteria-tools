# Hysteria Forever – Raid Roster

Live roster: **https://mkmarkov.github.io/hysteria-tools/**

A static page on GitHub Pages (`docs/`) that stores the roster in Firebase Firestore.
Anyone with the link can view. Officers unlock editing with the officer key (top of the page); the
browser remembers it until they press Lock. Changes appear on everyone's screen instantly.

## Officer keys
Each officer has a personal key. Keys exist only as document ids in Firestore `officerKeys/{key}`, which
the website can never read. Unlocking signs the browser in anonymously and presents the key
(`docs/officer.js`); `firestore.rules` then accepts that browser's edits for as long as the key exists.
Lock signs out only that browser; revoking a key locks out every browser that used it.

Manage keys with a Firebase service-account JSON (Project settings → Service accounts):
```
python tools/officer_keys.py --sa <service-account.json> list
python tools/officer_keys.py --sa <service-account.json> add "Name"
python tools/officer_keys.py --sa <service-account.json> revoke "Name"
```
New keys are appended to `officer-keys.txt` (git-ignored) for handing out.
Needs Firebase Authentication with the **Anonymous** sign-in provider enabled.

## Needs replacement
Officers can mark a group member as "needs replacement" (⚑ on the member, on the roster page and the group dashboard). Only
unlocked officers see the marks. The roster document and its backups are public, so a mark is **not** stored there: each one is its
own document, `replaceMarks/{character, lower case, encoded}` = `{char, gid, by, at}`, which the rules open to officers only
(`docs/replace.js`). Clearing deletes the document. Both are saved in one batch with an audit entry.
- A mark counts only in the group it was set in. If the member moves or leaves it's ignored, and shows again if they come back
  to that group (the hover text has its date).
- "Copy as text" never includes marks.
- Needs the `replaceMarks` rule in `firestore.rules`. Until it's published the button stays hidden and the pages work as before.

## Players: guild characters
The Players list is the guild's in-game characters from the latest guild sync, not a hand-kept list. Two views:
- **Guild characters** – every character by class, with its guild rank, and its level if it isn't 60.
- **Discord names** – each Discord member matched to a character, with all their characters. Alts are Alt-rank
  characters whose **officer note names the main** ("Alt of Vex Malice", or just "Vex Malice"); they join their
  main's Discord member. Characters not matched to a Discord name are only in Guild characters.

Groups store characters by name (`docs/ops.js` has the format). A group member that was on the old spreadsheet list but
matches no guild character is kept as an **old name** entry: officers link it with 🔗 (search by character or Discord
name) or by dropping a character on it. A character missing from a later guild export shows "not in guild".
Swapping: drop a character (from either Players view) onto a group member, or pick one in 🔗, and if it is already
drafted the two trade places; drag a member onto another member to swap them. A raid leader who leaves their group
stops leading it.

**After each guild sync** (in game `/hys export`, `/reload`, then the Hysteria addon's `tools/align.py` and
`tools/publish_matching.py`), publish the list:
```
D:\Work\hysteria-bot\.venv\Scripts\python tools/publish_guild.py --env-file D:\Work\hysteria-bot\.env
```
It writes Firestore `guild/roster` (public: name, class, level, rank, an alt's main and the matched Discord name; never
notes or Discord IDs) and lists the Alt-rank characters whose officer note names no main. `--dry-run` checks first.

**Officers can update the list without the scripts** (group dashboard → Roster → "⟳ Player list", or the same button
in the matching page's header once unlocked; the code is shared in `docs/players.js`): in game `/hys export`,
then `/hys json`, copy the text and paste it. The page builds the list the way `publish_guild.py` does (an Alt's main from
its officer note, then its public note, then a firm Discord link; else it keeps the main it had), shows what changes
(new, gone, levels, ranks, alts) and saves `guild/roster` with an audit entry. Notes never leave the browser. Discord
names (`d`, `k`) are kept for characters already on the list; new characters get theirs at the next Discord sync.
Needs the `guild` rule in `firestore.rules` (officers may write `guild/roster`).

**Discord names from the site** (same dialog, "⟳ Sync Discord names"): sends a `guild_sync` request to the bot, which
matches the list to the Discord server with the addon's own `tools/align.py` (checked matches, the nickname rule for new
characters, officers' links from the matching page), then writes the Discord names on `guild/roster` and the matching
page's document (hysteria-bot README → "Discord names on the player list"). The bot must be running on the PC with the
addon. In-game `MATCHED` officer notes still come from the local run above.

**Linking on the matching page** (`docs/matching.html`, opened with its secret link): an officer who unlocked on the
roster page links a character to a Discord name with 🔗, or clicks a name under "Discord, no character". "Not linked"
blocks automatic links; "Remove officer link" goes back to them. Each one is a Firestore `linkEdits/{character, lower
case}` document, officers only. The row shows it as pending until the next guild sync: the addon's `tools/pull_links.py`
pulls them before `align.py`, which applies them by Discord ID (see the addon README).

`tools/migrate_roster.py` did the one-time switch from the old player list (a dry run lists every member and what it
became; see its header). It also converts an old backup: `--input <backup file> --out converted.json`.

## Raid schedule
`docs/schedule.html` (linked from the roster header): one card per group with its raid days, start time
(as Raid-Helper reads it), event title/description, Discord channel ID and 5 picture links (one marked as the event
picture). Raid reset is Wednesday, so the page lists each group's raid dates for the current and next two
lockouts (Wed–Tue). Officers edit it after unlocking; it is saved on the group as `schedule` in the roster
document (op `setSchedule`), so it shares the roster's history and backups.

Each raid date (Day 1/2/3 of a lockout, at most 3 raid days) has a **Create event** button for officers. It writes a
`requests/{id}` document `{type: "create_event", gid, date}`; the Discord bot (hysteria-bot, `raidevents.py`) posts the
Raid-Helper event in the group's channel using the group's *saved* schedule, and records it in `raidEvents/{gid}_{date}`,
which the page shows as "✓ Posted" (one event per group and date). The bot needs `RAIDHELPER_API_KEY` in its `.env` and
must be running; requests made while it is offline wait for it.
Posted events have a **Delete** button (a `delete_event` request): the bot deletes the event in Raid-Helper and its
`raidEvents` record, so the date can be posted again (an event already deleted in Discord just loses its record).

Picture slots have an **Upload** button: the page shrinks the picture to a JPEG (at most 1280 px, about 640 KB) and sends it
in an `upload_image` request; the bot commits it to `docs/uploads/<group>-<hash>.jpg` in this repository (it needs a
`GITHUB_TOKEN` with Contents write on this repo) and the slot gets its permanent GitHub Pages link, live in about a
minute. Because the bot commits here, pull before pushing.

Posted events also have **Sign-ups**: the bot (`signup_status`) reads the event's sign-ups from Raid-Helper and matches
them to the group's characters through their Discord members (character links, the name matching, nicknames), and the
page lists who signed up, who is absent or tentative and who hasn't signed up. Officers pick members (not signed up is
pre-selected), edit the prepared reminder and send it (`send_reminder`) as a DM to each or as one message in the group's
channel that mentions them. The bot only messages members of that group; characters with no Discord match can't be
messaged (link them with `/officer link`).

## Audit log
`audit.html` (officers only; linked as "Audit log" in the headers) lists every change made on the site, newest first:
when, which officer, and a one-line summary with names, e.g. "Swapped A (Priest) in PRIME with B (Mage) in ILIQ".
It covers roster edits, schedules, event / reminder / picture requests to the bot, officer Discord links on the
matching page and bot settings. Filter by area or officer, search, and download what's shown as CSV.
- Each entry (`audit/{id}`, written by `docs/audit.js`) is saved in the same transaction or batch as the change, so
  there is no change without an entry. Roster entries are `audit/roster-v<version>` and carry the roster version, which
  matches the rolling backups.
- The rules make the log append-only (no edits or deletes) and check the officer name against the label of the
  officer's key (`tools/officer_keys.py`), the browser's sign-in and the server time, so entries can't be forged.
  A browser may read only the key document it unlocked with, to show and log that name.
- Not logged: changes made with the service account (bot, `publish_guild.py`, `migrate_roster.py`, the Firebase console).
## Rules for the helper app's uploads
- `requests/signup_...`: an officer's helper may create a sign-up request (created in game, read by the bot); the id stops duplicates.
- `armory/{character}` (public read) and `loot/{id}` (public read, a record only moves to a higher revision): officers write gear and loot awards.
- If an officer key leaks: revoke it (`tools/officer_keys.py revoke`), then an admin deletes or repairs the armory and loot documents whose `uploaderUid` is that browser's uid. A leaked key can push a record's `rev` up to 1000, so recovery is: revoke the key, then an admin deletes that key's documents by `uploaderUid`. Attendance has no rule yet, so it stays closed.
- `lootLog/{id}`: the loot council log, officers read and create only (no edits), written by the helper; shown on the audit page.
- Test the rules locally (needs Java 21 and the Firebase CLI; uses only the demo project, never the live one): from the repo root run
  `firebase emulators:exec --config firebase.emulator.json --only firestore --project demo-hysteria "node rules-test/run.js"`.
  Every case is listed in `rules-tests.md`; the run prints PASS or FAIL per case and exits non-zero on a failure.

## Loot history
`loot.html` (public, view only; linked as "Loot history" in the headers) lists the loot council awards recorded by the
guild addon, newest first and grouped by raid night: item, winner, their answer (the button they picked, e.g. Need or
Off spec, or an award label such as Free roll), boss and raid group. Filters: search, raid group, boss; click a winner to
see everything they got; CSV download. Disenchant and Bank awards are hidden unless "Disenchant / bank" is ticked, and
taken-back awards are never shown. An officer's Hysteria Helper uploads the awards to Firestore `loot/{id}` (the rules
come with the addon's pull request). Items link to Wowhead Classic and show their name in
its quality colour when the award carries `name` and `q` (requested from the addon; older awards show the item id). Local test without Firestore: `lootPreview({loot: [...], roster, guild})` in the browser console.

## Group dashboard
`group.html?g=<group id>` shows one raid group on one page (pick the group at the top; links under the header
jump to each section). On wide screens it is two columns that stack on their own: overview and roster on the left, loot
and schedule (and activity) on the right, so a short section leaves no gap:
- **Overview**: raid size, bench, tanks / healers / DPS, classes, raid leader, the next raids and their Discord events,
  buffs and debuffs covered or missing.
- **Roster**: members by role and bench; officers change spec, set the leader, move between raid and bench or to another
  group, remove; add guild characters (one already in another group is moved); rename, raid size, clear; copy as text.
- **Schedule**: raid days, start time, event title / channel / description, pictures; create or delete the Raid-Helper
  event per date and check sign-ups / send reminders (through the bot).
- **Loot**: the group's awards from the guild addon (view only) and items per player.
- **Activity** (officers): the group's entries in the audit log.

Officers unlock on the page itself. It saves exactly what the roster and schedule pages save (same roster
transaction, backup and audit entry; same bot requests; same "needs replacement" marks). Its roster, schedule
and loot code are copies of the code in `index.html`, `schedule.html` and `loot.html` (those pages link to it from
their header, "Group dashboard"); a later step can move the shared parts into one module. Local test without Firestore:
`groupPreview({roster, guild, events, loot, audit, officer: true, gid})` in the browser console (edits stay
on the page; nothing is sent to the bot).

Test mode when served locally (`localhost` / `127.0.0.1` only): Officer unlock with the key `local` lets you edit a copy
of the live data. Nothing is saved or sent to the bot; the Activity section lists your test edits; reload to start
over. On the live site that key is just a wrong key (it is checked against the page's address, and it never signs in).

## Files
- `docs/index.html` – the app (UI)
- `docs/schedule.html` – per-group raid days, event picture and Discord channel
- `docs/group.html` – the group dashboard (one raid group: overview, roster, schedule, loot, activity)
- `docs/loot.html` – the loot history page (awards uploaded from the guild addon)
- `docs/help.html` – the officer guide (every page's features, how-tos, what's new; "Officer guide" in the
  Pages menu, `docs/nav.js`). Update it with every feature change: its section, and a dated line under "What's new"
- `docs/audit.html`, `docs/audit.js` – the audit log page, and the entries every page writes with its changes
- `docs/ops.js` – roster rules (assign, move, leaders, specs…); every change runs in a Firestore transaction
- `docs/firebase-config.js` – Firebase web config (public by design)
- `tools/publish_guild.py` – publishes the guild's characters after a guild sync
- `firestore.rules` – security rules. Deploy them with `firebase deploy --only firestore` (or the Firebase plugin's
  deploy, target `firestore`; `firebase.json` and `.firebaserc` point it at this file and the `hysteria-tools`
  project), or paste them into Firebase console → Firestore → Rules → Publish

## Data & backups
- Roster: Firestore document `rosters/main` (`version`, `schema`, `state`). The rules accept only `schema` 2 (the
  guild-character format), so a page still running older code can't write.
- The previous 50 versions: `rosters/main/backups/0..49` (slot = version % 50).
  To restore one, open the page, press F12 and run in the console:
  `rosterAdmin.importState(<state object from the backup>)` (a backup from before the guild-character switch
  must be converted with `tools/migrate_roster.py --input` first)
- Local copy: `python tools/backup_roster.py` saves the live roster to `backups/roster-<date>-<time>-v<version>.json`
  (read-only, git-ignored). Restore the same way, using the file's `state`.

## Local testing
```
python -m http.server 8790 --directory docs
```
Open http://localhost:8790 (uses the same live Firestore data).
