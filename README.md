# Hysteria Forever – Raid Roster

Live roster: **https://mkmarkov.github.io/hysteria-tools/**

A static page on GitHub Pages (`docs/`) that stores the roster in Firebase Firestore.
Anyone with the link can view. Officers unlock editing with the officer key (top of the page); the
browser remembers it until they press Lock. Changes appear on everyone's screen instantly.

## Officer key
The officer key is the password of one Firebase Auth account, `officers@hysteria-tools.firebaseapp.com`
(Firebase console → Authentication → Users). `firestore.rules` accepts roster writes only from that
account's UID, so view-only is enforced by the database. Lock signs out only that browser. To change the
key, set a new password for that user in the console: every browser that unlocked with the old key is
signed out within about an hour. Disabling the user stops all editing.

## Files
- `docs/index.html` – the app (UI)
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
