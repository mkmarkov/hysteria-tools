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

## Files
- `docs/index.html` – the app (UI)
- `docs/schedule.html` – per-group raid days, event picture and Discord channel
- `docs/ops.js` – roster rules (assign, move, leaders, specs…); every change runs in a Firestore transaction
- `docs/firebase-config.js` – Firebase web config (public by design)
- `docs/seed.json` – starting roster, used only if the Firestore document doesn't exist yet
- `firestore.rules` – security rules (paste into Firebase console → Firestore → Rules → Publish)

## Data & backups
- Roster: Firestore document `rosters/main` (`version`, `state`).
- The previous 50 versions: `rosters/main/backups/0..49` (slot = version % 50).
  To restore one, open the page, press F12 and run in the console:
  `rosterAdmin.importState(<state object from the backup>)`
- Local copy: `python tools/backup_roster.py` saves the live roster to `backups/roster-<date>-<time>-v<version>.json`
  (read-only, git-ignored). Restore the same way, using the file's `state`.

## Local testing
```
python -m http.server 8790 --directory docs
```
Open http://localhost:8790 (uses the same live Firestore data).
