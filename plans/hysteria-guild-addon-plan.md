# Hysteria Guild addon: plan for review

From: the Hysteria officer building this ("we"). To: the owner of the `hysteria-tools` repo, the `hysteria-tools` Firebase project, the Discord bot ("hysteria-bot") and the roster sync tools.

Nothing here is built for production yet. The one thing we did test live is Raid-Helper event create/delete (section 6). This document says what we want to build, what it changes in your systems, and what we need you to check. You know your setup; we do not. Where we guess, we say so.

---

## 1. Summary

We want one in-game addon, "Hysteria Guild", that every raider installs from CurseForge. It does five things:

1. Shows the Raid-Helper events and sign-ups inside the game, by role, class and spec.
2. Shares each member's equipped gear (and enchants) with the guild, so a public "Armory" web page can show who is missing enchants.
3. Runs a loot council under master looter, per raid group, with voting by officers even when they are not in the raid. Award history goes to the Armory page.
4. Lets officers create and delete Raid-Helper events from a new "Events" web page. A helper program on one officer's PC does the Raid-Helper call.
5. Never posts in chat. It only sends invisible addon messages.

We add two static pages to your site, a few Firestore collections and the matching rules. We need no Cloud Functions, no service account and no change to your bot.

The three things we need from you are in section 10: (1) review of the Firestore rules in section 4c, (2) your answer on how rules get deployed, and (3) your help to reuse your character-to-Discord matching data instead of building our own.

---

## 2. Goals and non-goals

### First version

| Feature | Notes |
|---|---|
| Raid-Helper events and sign-ups in game | Read-only in game. Sign-ups stay in Discord. |
| Sign-up to character matching | Automatic by nickname; officers fix misses by hand. |
| Gear sharing | Each member reports their own gear. Addon users in a party also inspect members who lack the addon. |
| Armory web page | Public, view-only. Gear, enchant status, loot history, CSV export. Officers with a key also see extra detail. |
| Loot council | Master looter flow, response buttons, voting, history. Details in section 7. |
| Web events page | Officers create/delete Raid-Helper events through a request document and the helper. |
| Calendar mirror (in-game calendar) | Behind a switch, off by default, only if in-game tests pass. |

### Explicitly later (not in the first version)

Attendance. Officer notes and a ban list. Professions. Soft reserve and rolls. Trade helper for awarding items outside master loot. Warcraft Logs consumables tracker. A disenchant button. Auto-award rules. Editing the helper config from the website.

### Explicitly never

Chat posts of any kind. Real whispers. Chat channels. `/roll`. GDKP. Writing sign-ups back to Raid-Helper. Auto-kick or auto-invite. Automatic reloads. Members talking to Firestore directly.

---

## 3. Components and data flow

### 3.1 The pieces

| Piece | Who runs it | What it is |
|---|---|---|
| Addon "Hysteria Guild" | Every member | Lua addon for the game client. Public source, published on CurseForge. |
| Helper app | Officers only; one person (one PC) at first | A small Node.js program on a PC next to the game. Talks to Raid-Helper, Firestore and the game's files. Never published. |
| Raid-Helper | Already used in the guild Discord | Stays the tool for events and sign-ups. |
| Firestore + your website | You | Existing roster site, plus new Armory and Events pages. |
| Warcraft Logs | Later | Consumables and a second gear source. Not in the first version. |

Two terms used below:

- **Relay.** The addon of the officer whose PC runs the helper. It has the helper's data, and it forwards that data to other members' addons over invisible addon messages, and forwards their data back. It is the only reason members need no internet access beyond the game. If that officer is offline, members keep cached events and their unsent data waits in their own addon.
- **Data files.** The helper writes one data file into the game folder for the addon to read (helper to game). The addon's own saved data file, which the game writes to disk, is what the helper reads (game to helper).

### 3.2 Hard limits

- An addon has **no network access**. It can only talk to other game clients (addon messages) and read/write its own saved data.
- The game writes an addon's saved data to disk **only on reload or logout**.
- Reloading the UI needs a click by the player. An addon cannot do it on a timer.

So the game side syncs when the officer presses a "Sync" button in the addon (one click reloads the UI). Everything outside the game syncs on a 15-minute helper cycle. We cannot do 15 minutes inside the game, and we do not pretend to.

### 3.3 Diagram

```
 Web (GitHub Pages)                Firestore                      Helper (officer PC)
 Armory (public)      <-reads--    armory/, loot/                 <-- every 15 min -->  Raid-Helper
 Events (officers)    --request->  eventRequests/, events/        |                     (read events, create/delete)
                                   (helper writes via officer     |
                                    session; same flow as site)   |  writes one data file into the game folder
                                                                  |  reads the addon's saved data after a reload
                                                                  v
                                                    Relay addon (that officer's game)
                                                                  |  invisible addon messages
                                                                  v
                                       Member addons: events, loot council, gear self-report, inspect sharing

 Later: Warcraft Logs API -> helper -> Firestore -> Armory "Consumables" view
```

### 3.4 Flows

| Flow | Direction | Trigger | How fresh |
|---|---|---|---|
| Raid-Helper events and sign-ups to helper | Raid-Helper to helper | 15-minute cycle | up to 15 min old |
| Helper to Firestore (events mirror, armory, loot) | helper to Firestore | same cycle; armory/events only when changed | up to 15 min after the helper has the data |
| Event requests from the Events page | web to Firestore to helper | helper checks every 2 min | about 2 min, then Raid-Helper posts in Discord |
| Helper to the officer's game | helper to data file | written each cycle; the game reads it only at load | at the officer's next reload (Sync button) |
| Officer's game to helper (gear, loot awards, name links) | saved data to helper | helper watches the saved file | at the officer's next reload or logout, then within about a minute |
| Relay to members, members to relay | addon messages | on login and every 30 min; gear when it changes | seconds, if both are online; queued during boss fights |
| Member gear and inspect results | member addon to relay | when gear changes, or when an inspect finishes | waits in the sender's addon until the relay is online |
| In-game changes to Raid-Helper | none | none | never (sign-up write path is unverified; we do not plan it) |

The addon shows a Sync button, and a reminder after a raid ends (out of combat, only if there is unsynced data).

---

## 4. What changes in your systems

### 4a. GitHub repo (`mkmarkov/hysteria-tools`)

| Change | Where |
|---|---|
| New top-level folder for the addon | `addon/HysteriaGuild/` |
| New top-level folder for the helper app | `helper/` (never published to CurseForge) |
| New page: Armory | `docs/armory.html`, `docs/armory.js` |
| New page: Events (officers) | `docs/events.html`, `docs/events.js` |
| One nav link on the roster page | `docs/index.html`: "Armory" link next to your existing links; "Events" link visible to unlocked officers only |
| Rules additions and the backups fix | `firestore.rules` |
| Deploy setup files | `firebase.json`, `.firebaserc` (if you do not have them) |
| Docs | a short deploy note in `README.md` |

Nothing else in `docs/` changes. `officer.js`, `ops.js`, `firebase-config.js`, `seed.json` and the roster logic are untouched. The new pages reuse `officer.js` as it is and load the same Firebase web SDK version as `index.html`. They use `textContent` only, never `innerHTML` with data.

CurseForge: the addon is packaged from `addon/HysteriaGuild/` only. The helper and the data folder never go into the package. No secrets, keys or account names go into the repo.

### 4b. Firestore: new collections

None of your existing collections change shape. All new ones are listed here.

| Collection / doc | Purpose | Fields | Writes | Reads |
|---|---|---|---|---|
| `armory/{Name-Realm}` | Current gear, one doc per character | `name, realm, class, level, group` (nullable), `items` (map of slots "1" to "19", each: `itemId, enchantId, suffixId, equipLoc, source` ("self" or "inspect"), `by, seenAt`), `checkedAt, uploadedAt, uploaderUid` | helper (officer session); officers may delete | public |
| `loot/{awardId}` | Loot award history. Create-only. | `kind` ("award" or "void"), `voids`, `itemId, itemName, itemString, quality, winner, winnerClass, group, instance, instanceId, difficulty, boss, encounterId, at, month, response, reason, votesFor, voters, councilSize, groupSize, ml, owner, replaced` (max 2 item strings), `uploadedAt, uploaderUid` | helper, create only | public |
| `lootPrivate/{awardId}` | Officer-only side of an award. Create-only. | `discordId` (nullable), `votes` (voter to candidate), `notes` (candidate to note), `uploadedAt, uploaderUid` | helper, create only, same commit as its `loot` doc | officers |
| `events/{raidHelperEventId}` | Mirror of upcoming Raid-Helper events, no Discord ids | `group, title, start, end, leader, signups` (list, max 80), `lastUpdated, createdViaWeb, uploadedAt, uploaderUid` | helper | officers |
| `eventRequests/{requestId}` | "Create or delete this event" requests from the Events page | `action` ("create" or "delete"), `group, title, description, start, durationMin, leaderName, rhEventId, status, createdAt, createdByUid`, plus `cancelledAt, claimAt, error, doneAt` | officers create and cancel; helper updates status | officers |
| `rosters/main/backups/{slot}` | existing, tightened (4c) | unchanged | roster page, stricter rule | public |

"Officer" means what your rules already mean: an auth session that holds a valid officer key (`isOfficer()`).

Size and write volume (our estimates; we have not re-checked current free-tier numbers):

| Item | Estimate |
|---|---|
| Armory | about 2.5 KB per character; 300 characters is about 0.75 MB. Written only when a character's gear changed, or at most once per day as a refresh. |
| Loot | about 0.6 KB public + 1 KB private per award; roughly 21,000 awards a year would be about 35 MB. Realistically far fewer. |
| Events | about 4 KB each, under 100 docs. Written only when an event changed. |
| Event request polling | one query every 2 min, about 720 reads a day. |
| Website views | Armory loads one group (about 30 reads) or one group-month of loot (about 50 to 200 reads) per view. No live listeners. |
| Per-day totals | well under the Spark limits of 50k reads and 20k writes a day, assuming those limits are still current. This adds to whatever the bot already uses. |
| Roster edit (after the backups fix) | about 8 document reads per edit instead of fewer. Limit per transaction is 20. |

All queries use equality filters only, so no composite indexes are needed.

### 4c. Firestore rules

**What stays as it is:** the `isOfficer()` function, `officerKeys`, `officerSessions`, `rosters/main` (read, create, update, delete rules), `botconfig/*`, `matching/{key}` and the catch-all deny at the end. We insert new blocks above the final catch-all and replace only the `backups` block.

**Important about deploys:** `firebase deploy --only firestore:rules` replaces the whole live ruleset. So before the first deploy we copy the live rules from the console and compare them with the `firestore.rules` in the repo. If they differ in any way, we stop and ask you. After each deploy we check: unlock the roster page and edit a note and revert it, open the bot settings page, run the helper once. If anything fails, the previous file is redeployed at once.

#### Block 1: Armory and loot (first deploy)

Insert above the final `match /{document=**}` block. It defines four small helper functions (`hgStr`, `hgOptStr`, `hgOptInt`, `hgStamp`) that block 3 also uses, so they must stay.

```
    // ---------------- Hysteria Guild: Armory + loot history ----------------
    // Written only by an officer session (the Hysteria Helper signs in with an officer key, exactly like officer.js).
    function hgStr(v, lo, hi) { return v is string && v.size() >= lo && v.size() <= hi; }
    function hgOptStr(d, f, hi) { return !(f in d) || d[f] == null || hgStr(d[f], 0, hi); }
    function hgOptInt(d, f, lo, hi) { return !(f in d) || d[f] == null || (d[f] is int && d[f] >= lo && d[f] <= hi); }
    function hgStamp(d) { return d.uploadedAt == request.time && d.uploaderUid == request.auth.uid; }

    // Current gear, one document per character. Public, view-only. Officers may delete (characters who left).
    match /armory/{charKey} {
      allow read: if true;
      allow create, update: if isOfficer()
        && charKey.size() >= 3 && charKey.size() <= 64
        && request.resource.data.keys().hasOnly(['name', 'realm', 'class', 'level', 'group', 'items',
             'checkedAt', 'uploadedAt', 'uploaderUid'])
        && hgStr(request.resource.data.name, 2, 24)
        && hgStr(request.resource.data.realm, 1, 40)
        && hgOptStr(request.resource.data, 'class', 16)
        && hgOptInt(request.resource.data, 'level', 1, 100)
        && hgOptStr(request.resource.data, 'group', 32)
        && request.resource.data.items is map && request.resource.data.items.size() <= 19
        && (!('checkedAt' in request.resource.data) || request.resource.data.checkedAt is timestamp)
        && hgStamp(request.resource.data);
      allow delete: if isOfficer();
    }

    // Loot history: public, create-only, so no key can edit or erase it. Mistakes are fixed with a new "void" entry.
    match /loot/{awardId} {
      allow read: if true;
      allow create: if isOfficer()
        && awardId.matches('^[A-Za-z0-9_-]{8,80}$')
        && request.resource.data.keys().hasOnly(['kind', 'voids', 'itemId', 'itemName', 'itemString', 'quality',
             'winner', 'winnerClass', 'group', 'instance', 'instanceId', 'difficulty', 'boss', 'encounterId', 'at', 'month',
             'response', 'reason', 'votesFor', 'voters', 'councilSize', 'groupSize', 'ml', 'owner', 'replaced',
             'uploadedAt', 'uploaderUid'])
        && request.resource.data.kind in ['award', 'void']
        && (request.resource.data.kind == 'award' || hgStr(request.resource.data.voids, 8, 80))
        && request.resource.data.itemId is int && request.resource.data.itemId > 0 && request.resource.data.itemId < 10000000
        && hgStr(request.resource.data.winner, 3, 64)
        && request.resource.data.at is timestamp
        && hgStr(request.resource.data.month, 7, 7)
        && hgOptStr(request.resource.data, 'voids', 80)
        && hgOptStr(request.resource.data, 'itemName', 100)
        && hgOptStr(request.resource.data, 'itemString', 160)
        && hgOptStr(request.resource.data, 'winnerClass', 16)
        && hgOptStr(request.resource.data, 'group', 32)
        && hgOptStr(request.resource.data, 'instance', 80)
        && hgOptStr(request.resource.data, 'difficulty', 40)
        && hgOptStr(request.resource.data, 'boss', 80)
        && hgOptStr(request.resource.data, 'response', 24)
        && hgOptStr(request.resource.data, 'reason', 80)
        && hgOptStr(request.resource.data, 'ml', 64)
        && hgOptStr(request.resource.data, 'owner', 64)
        && hgOptInt(request.resource.data, 'quality', 0, 8)
        && hgOptInt(request.resource.data, 'instanceId', 0, 100000000)
        && hgOptInt(request.resource.data, 'encounterId', 0, 100000000)
        && hgOptInt(request.resource.data, 'votesFor', 0, 100)
        && hgOptInt(request.resource.data, 'voters', 0, 100)
        && hgOptInt(request.resource.data, 'councilSize', 0, 100)
        && hgOptInt(request.resource.data, 'groupSize', 0, 80)
        && (!('replaced' in request.resource.data)
            || (request.resource.data.replaced is list && request.resource.data.replaced.size() <= 2))
        && hgStamp(request.resource.data);
      allow update, delete: if false;
    }

    // Officer-only side of an award: Discord id, who voted for whom, candidates' notes. Create-only, written with its loot doc.
    match /lootPrivate/{awardId} {
      allow read: if isOfficer();
      allow create: if isOfficer()
        && awardId.matches('^[A-Za-z0-9_-]{8,80}$')
        && existsAfter(/databases/$(database)/documents/loot/$(awardId))
        && request.resource.data.keys().hasOnly(['discordId', 'votes', 'notes', 'uploadedAt', 'uploaderUid'])
        && (!('discordId' in request.resource.data) || request.resource.data.discordId == null
            || (request.resource.data.discordId is string && request.resource.data.discordId.matches('^[0-9]{15,22}$')))
        && (!('votes' in request.resource.data) || (request.resource.data.votes is map && request.resource.data.votes.size() <= 60))
        && (!('notes' in request.resource.data) || (request.resource.data.notes is map && request.resource.data.notes.size() <= 60))
        && hgStamp(request.resource.data);
      allow update, delete: if false;
    }
```

What each block does:

- **Helper functions.** Small length/type checks so a bad client cannot write giant or wrongly typed values. `hgStamp` forces `uploadedAt` to be the server time and `uploaderUid` to be the writer's own uid, so every write is attributable to a session.
- **`armory`.** Anyone can read. Only an officer session can write, with a fixed field list and size limits. Officers can delete (for characters who left).
- **`loot`.** Anyone can read. Create-only: no update, no delete, for any key. A mistake is fixed by adding a new "void" entry that points at the old award. Because deletes are blocked, GDPR erasure would go through the Firebase console (you).
- **`lootPrivate`.** Officers only, read and create. It can be created only in the same commit as its `loot` doc (`existsAfter`). It holds the Discord id, who voted for whom, and council notes. None of that is on the public doc.

#### Block 2: backups fix (first deploy)

The weakness today: any officer key can write any content into any of the 50 roster backup slots, because the backup rule only checks field names and a slot number. One leaked or misused key could replace every backup with junk and then damage the roster.

The fix: a backup slot may only receive the exact roster version that is being replaced, in the same transaction. Replace your current `backups` block with:

```
      // rolling backups of the previous 50 versions. A backup can only hold the roster version being replaced right now,
      // written in the same transaction that replaces it, so nobody can put made-up content into a backup slot.
      match /backups/{slot} {
        allow read: if true;
        allow create, update: if isOfficer() && slot.matches('^[0-9]{1,2}$')
          && request.resource.data.keys().hasOnly(['version', 'state', 'savedAt'])
          && slot == string(request.resource.data.version % 50)
          && request.resource.data.version == get(/databases/$(database)/documents/rosters/main).data.version
          && request.resource.data.state == get(/databases/$(database)/documents/rosters/main).data.state
          && getAfter(/databases/$(database)/documents/rosters/main).data.version == request.resource.data.version + 1;
        allow delete: if false;
      }
```

We read your `index.html` and believe `op()` and `importState()` already write `backups/{version % 50} = {version, state, savedAt}` in the same transaction that sets `rosters/main` to `version + 1`. If so, no page change is needed. Please check that this matches reality (question 6). Two caveats: the deep comparison of `state` has not been tested against a real roster edit, and 50 junk edits could still rotate real states out. As a second safety net the helper keeps an hourly local copy of the roster (read-only). We considered create-only backups per version; they need a page change, grow storage about 33 KB per edit, and need an admin prune, so we did not pick them.

#### Block 3: events (second deploy, with the Events page)

Needs block 1's helper functions. Only officers can create events (every group leader is an Officer and already has a personal key). "Own group only" is a UI pre-selection, not enforced, because officer keys carry no group.

```
    // ---------------- Hysteria Guild: events (web) ----------------
    // Upcoming Raid-Helper events, mirrored by the helper (no Discord ids). Officers only.
    match /events/{rhId} {
      allow read: if isOfficer();
      allow create, update: if isOfficer()
        && rhId.matches('^[0-9]{6,24}$')
        && request.resource.data.keys().hasOnly(['group', 'title', 'start', 'end', 'leader', 'signups', 'lastUpdated',
             'createdViaWeb', 'uploadedAt', 'uploaderUid'])
        && hgStr(request.resource.data.group, 1, 32)
        && hgStr(request.resource.data.title, 0, 100)
        && request.resource.data.start is int && request.resource.data.end is int
        && hgOptStr(request.resource.data, 'leader', 64)
        && request.resource.data.signups is list && request.resource.data.signups.size() <= 80
        && hgStamp(request.resource.data);
      allow delete: if isOfficer();
    }

    // "Please create / delete this event" requests from the web page. The helper (officer session) talks to Raid-Helper.
    match /eventRequests/{reqId} {
      allow read: if isOfficer();
      allow create: if isOfficer()
        && reqId.matches('^[A-Za-z0-9_-]{12,40}$')
        && request.resource.data.keys().hasOnly(['action', 'group', 'title', 'description', 'start', 'durationMin',
             'leaderName', 'rhEventId', 'status', 'createdAt', 'createdByUid'])
        && request.resource.data.action in ['create', 'delete']
        && hgStr(request.resource.data.group, 1, 32)
        && request.resource.data.status == 'new'
        && request.resource.data.createdAt == request.time
        && request.resource.data.createdByUid == request.auth.uid
        && (
          (request.resource.data.action == 'create'
            && hgStr(request.resource.data.title, 3, 80)
            && hgOptStr(request.resource.data, 'description', 1000)
            && hgStr(request.resource.data.leaderName, 1, 40)
            && request.resource.data.start is int
            && request.resource.data.start > request.time.toMillis() / 1000
            && request.resource.data.start < request.time.toMillis() / 1000 + 90 * 86400
            && request.resource.data.durationMin is int
            && request.resource.data.durationMin >= 30 && request.resource.data.durationMin <= 600
            && !('rhEventId' in request.resource.data))
          || (request.resource.data.action == 'delete'
            && request.resource.data.rhEventId is string && request.resource.data.rhEventId.matches('^[0-9]{6,24}$'))
        );
      allow update: if isOfficer() && (
          // cancel a request the helper hasn't picked up yet
          (resource.data.status == 'new'
            && request.resource.data.diff(resource.data).affectedKeys().hasOnly(['status', 'cancelledAt'])
            && request.resource.data.status == 'cancelled'
            && request.resource.data.cancelledAt == request.time)
          // the helper records progress
          || (request.resource.data.diff(resource.data).affectedKeys().hasOnly(['status', 'claimAt', 'rhEventId', 'error', 'doneAt'])
            && request.resource.data.status in ['creating', 'deleting', 'done', 'error']
            && hgOptStr(request.resource.data, 'rhEventId', 24)
            && hgOptStr(request.resource.data, 'error', 200))
        );
      allow delete: if false;
    }
```

- **`events`.** Mirror of upcoming Raid-Helper events, readable and writable by officers only. It holds no Discord ids.
- **`eventRequests`, create.** An officer can file a "create" request (title, time between now and 90 days ahead, duration 30 to 600 min, leader name) or a "delete" request (a Raid-Helper event id). Status must start as `new`, with a server timestamp and the requester's own uid.
- **`eventRequests`, update.** Two cases only. The requester cancels a request that is still `new`. Or the helper moves it through `creating`, `deleting`, `done`, `error`, touching only the progress fields. Nobody can edit the request content after creation. No deletes.

### 4d. Auth

The helper signs in exactly like your website does (`docs/officer.js`):

1. Anonymous sign-in (Identity Toolkit REST), which gives a uid and a refresh token.
2. It writes `officerSessions/{uid}` with a personal officer key. Your existing rules check that the key exists in `officerKeys`.
3. From then on it is an officer for as long as that key exists. Revoking the key locks it out, as with browsers today.

No service account. No new secrets in the repo. No Cloud Functions. The officer key and the refresh token live in a local config folder on the helper PC, outside the repo and git-ignored. The helper identifies as an officer like any other; it does not get a special role. It needs its own personal officer key from you (or from whoever manages keys with `tools/officer_keys.py`).

### 4e. Your Discord bot

Not required for the first version. We do not read your bot's code, its Firestore config or its Discord token.

Later, we might ask for one thing: a role-based read-only snapshot of guild members and their roles, so the helper can map Discord roles to raid groups without our own reader (section 6). If your bot already has a safe way to expose that, we would use it instead of keeping our own reader. We would not ask the bot to post loot, events or anything else.

---

## 5. Security model

### 5.1 What we trust, and why

| Thing | Why it is trusted |
|---|---|
| A sender's guild rank | Read from the game server's guild roster, which a player cannot edit. A message from someone whose rank is "Officer" or Guild Master (rank index 0) counts as an officer message. The list of officer ranks is a config value. |
| The sender name on an addon message | We assume the game server sets it, so it cannot be forged. **This is not yet tested**; it is the first in-game test (section 9). If it fails, we stop all member-to-member comms and redesign. |
| Firestore writes | Your rules plus officer keys. Only an officer session can write anything new. |

### 5.2 What is not a security boundary

The addon's own UI. Its code is public and runs on players' PCs, so anyone can edit it. Officer tabs, "own group only" filters and buttons are convenience, not protection. Everything that matters is checked either by the game server (rank), by the receiving addon (it validates every message), or by Firestore rules.

### 5.3 What a malicious member could do

| Attack | Limit |
|---|---|
| Send fake gear for another character | A self-report always beats an inspect report. A member can only send inspect data about someone else, and only once per target per 30 minutes. The Armory shows the source, so it is visible. Officers can delete an armory doc. |
| Flood messages | Receivers drop over 30 messages a minute, 300 an hour, per sender. Message size is checked before decoding. |
| Fake an officer message | Rank comes from the roster, not from the message. Non-officer relay announcements are ignored. |
| Vote in or start a loot session without standing | Votes are accepted only from the council list, awards only from the session's master looter. Session starts are checked against rank or raid role. |
| Poison data that reaches Firestore | Members never talk to Firestore. All uploads come from the helper, which validates every record (types, ranges, sizes) before upload, and the rules validate again. |

### 5.4 Officer-only data

Discord ids, how each officer voted, and council notes are officer-only. They exist in two places: the helper PC, and Firestore `lootPrivate` and `events` (officer-read). They never travel to ordinary members in the game. Raid-Helper's Discord ids stay on the helper PC; only character names go into the data file the game reads. The Armory shows them only to unlocked officers.

### 5.5 Append-only history

`loot` entries can be created but never changed or deleted by any key. A correction is a new "void" entry that hides the old one on the page. Armory docs are the only deletable collection, by officers.

### 5.6 The helper and the game

- The helper never touches the game process, memory or input. It only reads and writes files. This is the same pattern as the TradeSkillMaster desktop app.
- It never edits the addon's saved data. It writes only into its own separate addon folder (a small "data only" addon that the main addon depends on).
- That data file is two lines from a fixed template: version and time as integers, plus one base64 string of JSON. No remote text is ever pasted into it as Lua. The addon validates the length, decodes the base64 and parses the JSON in protected calls, and enforces size caps. All shown text has pipe characters doubled so it cannot inject UI colour codes.
- The helper reads the addon's saved data file with its own parser. It never runs Lua, never uses `eval`, and caps size and depth.

### 5.7 No chat output

The addon never calls the chat send functions, never joins chat channels, never sends real whispers, and never calls `/roll`. It uses only invisible addon messages (to guild, raid, party, or a named player as an addon-message whisper that players never see). Notifications appear in the addon's own frames. This also keeps us inside Blizzard's addon policy.

---

## 6. External services

| Service | What we verified | Key | Held by | Stored | What it can do | Rotation |
|---|---|---|---|---|---|---|
| Raid-Helper API (v4) | With the server key: read events and sign-ups; create an event; delete an event (create then delete, done in one test channel only). Sign-up write-back: **unverified**, not planned. Edit (PATCH): untested, not planned. | server API key | the officer running the helper | local config folder on the helper PC, outside the repo, git-ignored | read events, create events, delete events | reset the key before release |
| Warcraft Logs API v2 | Client credentials work (we can get a token). Which site hosts this game flavour's reports is **still to be confirmed**; guild says it is supported. | OAuth client credentials | same officer | same | read public reports; private guild logs would need a different flow | reset before release; not used in the first version |
| Read-only Discord reader | A read-only reader we used during setup to map Discord roles to raid groups. GET requests only. | a bot token | same officer | same | read members, roles and channels | token reset before release; the reader goes away after setup unless you provide a snapshot (4e) |

Raid-Helper details worth knowing: the time zone of the create call looks like UTC (a time of "04:00" came back as 04:00 UTC); we will confirm the exact rule before the Events page goes live, and the web page converts explicitly from Europe/Sofia. The list endpoint returns a large response (about 380 KB); we are checking whether it supports time filters and meanwhile we poll sparingly. Back-off on 429 and 5xx errors, and we will ask about rate limits.

All keys used during setup, including the Raid-Helper key and the Discord reader token, will be reset before release. The only secrets the helper needs at runtime are a Raid-Helper key and a personal officer key.

---

## 7. Loot council design (one page)

**Flow, first version (master looter loot method):**

1. The raid uses master loot. After a boss, the master looter (or a raid leader or officer) clicks "Start loot council" in the addon's loot window. It cannot start during a boss fight.
2. The addon lists the epic items from the open loot window; items can also be added from bags.
3. Raiders get a small window per item: their equipped item, response buttons (default **Need** and **Pass**; configurable), an optional note and a timeout (default 60 s). They send one reply.
4. The council sees a voting frame per item: class, name, guild rank, role, response, item level, difference versus equipped, equipped items, votes, note. Each council member votes.
5. The master looter right-clicks to Award, Award for a reason (for example Off-spec), change a response, reannounce, remove a candidate, or add rolls (drawn by the master looter's addon, invisible, no `/roll`).
6. On Award, the item is given directly to the winner from the corpse (master-loot function), from the master looter's click. Results show in the addon's own frames, not in chat.
7. The award is recorded and goes to the Armory via the relay and helper.

**Council:** the master looter always; by default the group's leaders and all officers (per raid group). Editable before a session starts. Options: self vote, multi vote, anonymous, hide votes, observe.

**Out-of-raid voters:** council members who are not in the raid receive the session over guild addon messages and vote back to the master looter by addon-message whisper. Boss-fight lockdown applies: messages queue until it ends.

**What is recorded:** item, winner and class, response, reason, group, instance and difficulty, boss, votes for the winner and number of voters, council size, group size, master looter, original owner, up to two replaced items. Officers additionally get who voted for whom and notes (in `lootPrivate`). Anonymous sessions record no voter names.

| | First version | Later |
|---|---|---|
| Start session, add items | yes | auto-start options |
| Response buttons | yes, configurable | per-slot sets |
| Voting frame and options | yes | |
| Out-of-raid council | yes | |
| History on the web, filters, CSV | yes | in-game history browser |
| Shift-click a candidate to see their loot history | yes | |
| Award | master loot, one click | trade window helper for items we hold |
| Request roll | no (posts to chat) | no |
| Disenchant button, auto-award rules | no | yes |
| Chat announcements | never | never |

We aim at RCLootCouncil's flow with ideas only, no copied code (it is LGPL v3).

---

## 8. Build order

Sizes: S = hours, M = about a day, L = several days of work.

| Step | What | Size | Touches your systems |
|---|---|---|---|
| 1 | Addon skeleton and an in-game test tab for the open API questions (section 9) | M | no |
| 2 | CurseForge project and package script | S | repo: addon folder |
| 3 | Firestore rules: backups fix, armory, loot, lootPrivate; CLI deploy setup | S | **yes: rules deploy** |
| 4 | Helper core: config, logging, dry-run, 15-minute scheduler, Raid-Helper reader | M | no |
| 5 | Helper data file writer and the small data-only addon folder | S | no |
| 6 | Addon: reads the data file, Events tab, Sync button and reminder | M | no |
| 7 | Addon: sign-up to character matching, officer tab | S | no |
| 8 | Addon: own gear to saved data | S | no |
| 9 | Helper: saved-data parser, validation, group config merge | M | no |
| 10 | Helper: Firestore sign-in, uploads, local history, roster backup copy | M | **yes: writes to new collections** |
| 11 | Website Armory page and nav link | M | **yes: new page, one link in `index.html`** |
| 12 | Addon comms: message format, validation, rate limits, queue, relay discovery | M | no |
| 13 | Relay sync to members, member gear sending, inspect sharing | M | no |
| 14 | Loot council: session, items, responses | M | no |
| 15 | Loot council: voting frame, options, history popup | L | no |
| 16 | Loot council: award, record, forward | S to M | no |
| 17 | Web events: events mirror, Events page, request handling, helper create/delete | M | **yes: second rules deploy, new page, link** |
| 18 | Calendar mirror (switch, off) | S to M | no |
| Later | Warcraft Logs consumables, trade helper, loot council extras | M to L each | Firestore, Armory page |

Steps 3, 10, 11 and 17 are the ones that touch your repo and Firebase. The rest is local or in the addon folder.

---

## 9. Open technical risks

Each item is an in-game or API test we have not run yet.

| Risk | What we do if it fails |
|---|---|
| Sender name on addon messages is not the server-set `Name-Realm` | Stop all member-to-member comms; ship only what the officer's own PC does; redesign trust. |
| In-game calendar: create an event and invite people from an addon, and the invite limit | Calendar mirror stays off; the Events tab remains the in-game view; officers create the calendar entry by hand from "copy details". |
| Master-loot award call from our click (set master looter, list candidates, give item) | Award becomes "record only plus reminder"; the master looter gives the item through Blizzard's own menu. |
| Inspect behaviour (throttle, enchant ids in item links, many inspects in a raid) | Slower pacing, or inspect only on demand, or only the helper's officer inspects. Self-reports still work. |
| Guild addon messages reach a council member in another zone or instance, and show nothing in chat | Council limited to people in the raid; relay traffic via guild messages only. |
| UI reload from our button click works, and a timer cannot do it | Button shows "type /reload" text in our own frame, last resort. |
| Raid-Helper time zone rule on create | Adjust the helper's formatting; a guard compares the returned start time and deletes a wrong event. Go-live for the Events page waits for this. |
| Raid-Helper changes or drops its v4 create | The helper logs the error on the request; officers create events in Raid-Helper by hand meanwhile. |
| Warcraft Logs host for this game flavour | No consumables tracker until resolved. |
| The Raid-Helper sign-up write endpoint, and event edit | We do not plan either. |

---

## 10. Questions for you

1. **Plan and quota.** Is the Firebase project on Spark (free) or Blaze (paid)? How close is it to quota today (your bot reads its config about every 15 s)?
2. **Rules delivery.** Do you want a pull request that you deploy yourself, or may we deploy from the CLI after you review the diff?
3. **Unknown writers.** Does your bot or any other tool of yours write to collections we do not know about, or depend on the catch-all deny rule in a way our added blocks could affect?
4. **Sync tools and matching.** What are the "sync tools" that write the `matching` document? How do they get the in-game roster? Can we reuse that character-to-Discord link, ideally with Discord user ids, instead of building our own?
5. **Repo layout.** Is a new top-level `addon/HysteriaGuild/` folder (and `helper/`) in this repo fine, with CurseForge publishing from it? What branch and PR workflow do you want for the addon and the new pages?
6. **Backups fix.** Do you want the backups fix applied now, separately from the rest? Does your page write backups in the same transaction as the roster update, as we believe from `index.html`?
7. **Bot access.** Would you give read access to the bot repo, or do you prefer to keep the bot fully separate?
8. **REST quirks.** Is there anything in your setup (API key restrictions, App Check, enabled auth providers) that the helper's REST calls to Firestore and anonymous sign-in would trip over?

If you only have time for a few: 2 (how rules get deployed), 3 (unknown writers) and 4 (matching data) block us most.

---

## 11. How to review

### Which files carry which change

| Change | Files in the pull request |
|---|---|
| Rules (block 1 and the backups fix, first deploy) | `firestore.rules`, `firebase.json`, `.firebaserc`, `README.md` (deploy note) |
| Rules (block 3, second deploy) | `firestore.rules` |
| Armory page | `docs/armory.html`, `docs/armory.js`, one added link line in `docs/index.html` |
| Events page | `docs/events.html`, `docs/events.js`, link lines in `docs/index.html` and `docs/armory.html` |
| Addon | everything under `addon/HysteriaGuild/` (Lua, TOC, media). Not linked to your site. |
| Helper | everything under `helper/` (Node.js, no npm dependencies) |

### Checklist

- [ ] Diff of the live rules from the console versus `firestore.rules` in the repo: identical before our first deploy.
- [ ] Existing blocks unchanged: `isOfficer()`, `officerKeys`, `officerSessions`, `rosters/main`, `botconfig/*`, `matching/{key}`, catch-all deny.
- [ ] Block 1: public reads on `armory` and `loot` are what you want; `loot` and `lootPrivate` are create-only; `lootPrivate` is officer-only.
- [ ] Backups rule: matches how your page writes backups in the roster transaction.
- [ ] Block 3: `events` and `eventRequests` are officer-only; request content cannot be edited after creation.
- [ ] No secrets, keys, tokens, account names or personal data in any file of the pull request.
- [ ] New pages use `textContent` only and touch nothing in the roster logic.
- [ ] Quota impact acceptable given your current usage (question 1).
- [ ] After the rules deploy: roster unlock and edit works, bot settings page works, a browser with no key can read `armory` and `loot` but cannot write, and cannot read `lootPrivate` or `events`.
- [ ] Your answers to section 10.
