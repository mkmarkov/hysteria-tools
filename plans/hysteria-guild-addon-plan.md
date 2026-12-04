# Hysteria Guild addon: plan for review

From: the Hysteria officer building this ("we"). To: the owner of the `hysteria-tools` repo, the `hysteria-tools` Firebase project, the Discord bot ("hysteria-bot") and the roster sync tools.

Nothing here is built for production yet. This document says what we want to build, what it changes in your systems, and what we need you to check. You know your setup; we do not. Where we guess, we say so. This is a request for review only: we are not asking you to build or change anything.

This version is rebased on your two newest changes:

- the Raid schedule page (`docs/schedule.html`, the `requests` / `raidEvents` rules and the `setSchedule` op). It covers the same ground as the events page we had planned, so we dropped ours (section 4f);
- the Players list from the guild export (`guild/roster`, roster format version 2 with character names, and the `schema` check in the rules). It gives us characters, ranks and alt links, so we reuse it. The Discord user ids and the raid-group link we still need are described in section 4g.

Two things are new on our side since the last draft: members can **sign up from the game** and the sign-up reaches Raid-Helper (section 6a), and the loot council's default buttons are **Need (main spec), Off spec, Pass** (section 7).

---

## 1. Summary

This is a request for **review only**. We are not asking you to build or change anything, and nothing is required from your Discord bot. Our addon, "Hysteria Guild", is a **separate addon** from your "Hysteria" addon: the two run side by side, each with its own folder, saved data and addon-message prefix, and no shared globals. Yours keeps owning the guild export and the roster scan.

There is **one dependency**: read access to the linking data your tools already produce. Per guild character we need the character name, the Discord user id it belongs to, the main/alt relation and the raid group(s) the person is in (section 4g). We only read it and never write it. An officer-only place is fine, and we will not publish the ids. Without the Discord user id we cannot write a member's sign-up back to Raid-Helper, and without the group link we cannot scope events, councils and the Armory by group. A character with no link is shown as unlinked, and no sign-up is written for it.

We want one in-game addon, "Hysteria Guild", that every raider installs from CurseForge. It does five things:

1. Shows the Raid-Helper events and sign-ups inside the game, by role, class and spec, each tagged with its raid group from your roster. Members can also sign up, or change their status, from the game; the sign-up reaches Raid-Helper under their own Discord account after an officer's next sync (not instantly).
2. Shares each member's equipped gear (and enchants) with the guild, so a public "Armory" web page can show who is missing enchants.
3. Runs a loot council under master looter, per raid group, with voting by officers even when they are not in the raid. Award history goes to the Armory page.
4. Shows each group's next raid dates from your Raid schedule page inside the game. Events are still created on your page, by your bot. We build no events page. Our only Raid-Helper write is a member's own sign-up.
5. Never posts in chat. It only sends invisible addon messages.

We add one static page (Armory) to your site, three Firestore collections and the matching rules. We need no Cloud Functions, no service account, and no change to your bot or your addon.

What we ask of you is in section 10, and it is review only. The most important: (1) where our helper can read the linking data (section 4g), (2) whether our helper may hold a copy of the Raid-Helper server key that writes members' own sign-ups, and (3) review of the rules in section 4c and who publishes them.

---

## 2. Goals and non-goals

### First version

| Feature | Notes |
|---|---|
| Raid-Helper events and sign-ups in game | Shown in game, tagged with the raid group. |
| Sign up from the game | Sign up (and later change status or withdraw) in the game; written to Raid-Helper for the member's own Discord account after an officer's sync. Section 6a. |
| Sign-up to character matching | From your linking data (character to Discord user id, alts to mains, raid groups; section 4g). A nickname match is only a fallback for showing sign-ups; no sign-up is written without a linked Discord user id. Officers fix misses by hand. |
| Gear sharing | Each member reports their own gear. Addon users in a party also inspect members who lack the addon. |
| Armory web page | Public, view-only. Gear, enchant status, loot history, CSV export. Officers with a key also see extra detail. |
| Loot council | Master looter flow, response buttons, voting, history. Details in section 7. |
| Raid schedule in game | Read from your roster (`schedule` on each group) and your bot's `raidEvents` docs. Creating events stays on your page. |
| Calendar mirror (in-game calendar) | Behind a switch, off by default, only if in-game tests pass. |

### Explicitly later (not in the first version)

Attendance. Officer notes and a ban list. Professions. Soft reserve and rolls. Trade helper for awarding items outside master loot. Warcraft Logs consumables tracker. A disenchant button. Auto-award rules. Editing the helper config from the website.

### Explicitly never

Chat posts of any kind. Real whispers. Chat channels. `/roll`. GDKP. Signing up anyone but yourself from the game. Auto-kick or auto-invite. Automatic reloads. Members talking to Firestore directly.

---

## 3. Components and data flow

### 3.1 The pieces

| Piece | Who runs it | What it is |
|---|---|---|
| Addon "Hysteria Guild" | Every member | Lua addon for the game client. Public source, published on CurseForge. |
| Helper app | Officers only; one person (one PC) at first | A small Node.js program on a PC next to the game. Talks to Raid-Helper, Firestore and the game's files. Never published. |
| Raid-Helper | Already used in the guild Discord | Stays the tool for events and sign-ups. |
| Your Hysteria addon and guild export | You | Exports the guild roster; your tools publish `guild/roster` and the matching data. A separate addon from ours, running side by side. We read the public part and the linking data. Section 4g. |
| Firestore + your website | You | Existing roster, Raid schedule and bot pages, plus a new Armory page. |
| Your Discord bot | You | Creates Raid-Helper events from your schedule page. We only read what it records. |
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
 Your pages                        Firestore                          Helper (officer PC)
 Roster, Raid schedule  --edit-->  rosters/main (groups, schedule) --public read every 15 min-->  |
 Your guild export ---------------> guild/roster (characters)    --public read hourly---------->  |
 "Create event" -> requests/ -> your bot -> Raid-Helper                                             |  Raid-Helper: read events;
                                   raidEvents/ (your bot)  --------public read every 15 min-->  |  write members' own sign-ups
 Armory (new, public) <-reads--    armory/, loot/, lootPrivate/  <--writes (officer session)--   |
                                                                                                    |  writes one data file into the game folder
                                                                                                    |  reads the addon's saved data after a reload
                                                                                                    v
                                                                      Relay addon (that officer's game)
                                                                                                    |  invisible addon messages
                                                                                                    v
                                                Member addons: events, sign-ups, schedule, loot council, gear, inspect sharing

 Later: Warcraft Logs API -> helper -> Firestore -> Armory "Consumables" view
```

### 3.4 Flows

| Flow | Direction | Trigger | How fresh |
|---|---|---|---|
| Raid-Helper events and sign-ups to helper | Raid-Helper to helper | 15-minute cycle | up to 15 min old |
| Your roster, schedules and posted events to helper | Firestore to helper (public reads, no sign-in) | 15-minute cycle | up to 15 min old |
| Helper to Firestore (armory, loot) | helper to Firestore | same cycle; armory only when changed | up to 15 min after the helper has the data |
| Creating an event | your schedule page to your bot to Raid-Helper | an officer's click | yours; we are not involved |
| Helper to the officer's game | helper to data file | written each cycle; the game reads it only at load | at the officer's next reload (Sync button) |
| Officer's game to helper (gear, loot awards, name links) | saved data to helper | helper watches the saved file | at the officer's next reload or logout, then within about a minute |
| Relay to members, members to relay | addon messages | on login and every 30 min; gear when it changes | seconds, if both are online; queued during boss fights |
| Member gear and inspect results | member addon to relay | when gear changes, or when an inspect finishes | waits in the sender's addon until the relay is online |
| Your guild export to helper | Firestore to helper (public read) | hourly | as fresh as your last export |
| A member's sign-up from the game to Raid-Helper | member addon to relay to helper to Raid-Helper | the member's click | seconds to the relay; **lands in Discord after the officer's next sync** (then within about a minute) |

The addon shows a Sync button, and a reminder after a raid ends (out of combat, only if there is unsynced data).

---

## 4. What changes in your systems

### 4a. GitHub repo (`hysteria-tools`)

| Change | Where |
|---|---|
| New top-level folder for the addon | `addon/HysteriaGuild/` |
| New top-level folder for the helper app | `helper/` (never published to CurseForge) |
| New page: Armory | `docs/armory.html`, `docs/armory.js` |
| One nav link on the roster page | `docs/index.html`: an "Armory" link right after your "Raid schedule" link, and `#armoryLink` added after `#scheduleLink` in the mobile menu list. Two small edits. |
| Rules additions and the backups fix | `firestore.rules` |
| Deploy setup files | `firebase.json`, `.firebaserc`, only if you want command-line deploys (question 3). Not needed if you keep publishing from the console. |
| Docs | a short paragraph in `README.md` on the new collections |

Nothing else in `docs/` changes. `schedule.html`, `bot.html`, `matching.html`, `officer.js`, `ops.js`, `firebase-config.js`, `seed.json` and the roster logic are untouched. The Armory page reuses `officer.js` as it is, loads the same Firebase web SDK version as your pages, links back to the roster and the Raid schedule, and reads `rosters/main` once for the group names. It uses `textContent` only, never `innerHTML` with data.

CurseForge: the addon is packaged from `addon/HysteriaGuild/` only. The helper and the data folder never go into the package. No secrets, keys or account names go into the repo.

### 4b. Firestore: new collections

None of your existing collections change shape. All new ones are listed here.

| Collection / doc | Purpose | Fields | Writes | Reads |
|---|---|---|---|---|
| `armory/{Name-Realm}` | Current gear, one doc per character | `name, realm, class, level, group` (nullable), `items` (map of slots "1" to "19", each: `itemId, enchantId, suffixId, equipLoc, source` ("self" or "inspect"), `by, seenAt`), `checkedAt, uploadedAt, uploaderUid` | helper (officer session); officers may delete | public |
| `loot/{awardId}` | Loot award history. Create-only. | `kind` ("award" or "void"), `voids`, `itemId, itemName, itemString, quality, winner, winnerClass, group, instance, instanceId, difficulty, boss, encounterId, at, month, response, reason, votesFor, voters, councilSize, groupSize, ml, owner, replaced` (max 2 item strings), `uploadedAt, uploaderUid` | helper, create only | public |
| `lootPrivate/{awardId}` | Officer-only side of an award. Create-only. | `discordId` (nullable), `votes` (voter to candidate), `notes` (candidate to note), `uploadedAt, uploaderUid` | helper, create only, same commit as its `loot` doc | officers |
| `rosters/main/backups/{slot}` | existing, tightened (4c) | unchanged | roster and schedule pages, stricter rule | public |

`group` on `armory` and `loot` is your group id (`g1`, `g2`, ...), not a name, so renaming a group on your roster needs nothing from us. A group you delete shows as "Former group" in old history. An armory character's group comes first from your roster (groups now list characters by name).

Character names in your guild export all have two words with a space. Our name checks allow that; the armory rule below allows names up to 40 characters for that reason. We will confirm in game how the game itself writes these names.

We only **read** your `rosters/main`, `raidEvents` and `guild/roster` (all already public). We never write `guild`, `matching`, `requests`, `raidEvents`, `botconfig` or the roster itself.

"Officer" means what your rules already mean: an auth session that holds a valid officer key (`isOfficer()`).

Size and write volume (our estimates; we have not re-checked current free-tier numbers):

| Item | Estimate |
|---|---|
| Armory | about 2.5 KB per character; 300 characters is about 0.75 MB. Written only when a character's gear changed, or at most once per day as a refresh. |
| Loot | about 0.6 KB public + 1 KB private per award; roughly 21,000 awards a year would be about 35 MB. Realistically far fewer. |
| Reading your data | `rosters/main` once per 15-minute cycle (about 100 reads a day), `guild/roster` once an hour (24 reads a day), plus the `raidEvents` docs. `raidEvents` grows every week; once we know it has a date field we read only recent ones (optional question O1), otherwise we read it hourly. |
| Website views | Armory loads one group (about 30 reads) or one group-month of loot (about 50 to 200 reads), plus one read of `rosters/main` for the group names. No live listeners. |
| Per-day totals | well under the Spark limits of 50k reads and 20k writes a day, assuming those limits are still current. This adds to whatever the bot already uses. |
| Roster edit (after the backups fix) | about 8 document reads per edit instead of fewer. Limit per transaction is 20. |

All queries filter on a single field, so no composite indexes are needed.

### 4c. Firestore rules

We wrote these two changes against your current `firestore.rules` (the version with the `guild`, `requests` and `raidEvents` blocks and the `schema` checks).

**What stays as it is:** the `isOfficer()` and `botInt()` functions, `officerKeys`, `officerSessions`, `rosters/main` (read, create, update, delete rules, including your `schema == 2` check), `guild/{doc}`, `botconfig/*`, `requests/{id}`, `raidEvents/{id}`, `matching/{key}` and the catch-all deny at the end. We insert one new block and replace only the `backups` block. No name clashes: our functions start with `hg`, and our collections (`armory`, `loot`, `lootPrivate`) are new.

**Important about publishing:** publishing replaces the whole live ruleset, so a stale copy would wipe your newest blocks (or ours). We suggest one path only: you merge the pull request and publish master's `firestore.rules` from the console, as your file header says you do now. Before that, we compare the live rules in the console with master's file; if they differ, we stop and ask you. After publishing, we check: unlock the roster page and edit a note and revert it, change a group's event description on the schedule page and revert it (both use the backups rule), open the bot settings page and confirm the schedule page still shows the bot online, run the helper once. If anything fails, you re-paste the previous file at once.

There is now only one rules change. The second deploy for an events page is gone, because your schedule page covers it.

#### Block 1: Armory and loot

Insert it after the closing `}` of the `match /matching/{key}` block and before the `// everything else is closed` comment. It defines four small helper functions (`hgStr`, `hgOptStr`, `hgOptInt`, `hgStamp`).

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
        && hgStr(request.resource.data.name, 2, 40)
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

#### Block 2: backups fix

The weakness today: any officer key can write any content into any of the 50 roster backup slots, because the backup rule only checks field names and a slot number. One leaked or misused key could replace every backup with junk and then damage the roster.

The fix: a backup slot may only receive the exact roster version that is being replaced, in the same transaction. Replace your current `backups` block (the `// rolling backups of the previous 50 versions` comment and the `match /backups/{slot}` block inside `rosters/main`) with the block below. It keeps your `schema` field and `schema == 2` check exactly and adds the new checks:

```
      // rolling backups of the previous 50 versions. A backup can only hold the roster version being replaced right now,
      // written in the same transaction that replaces it, so nobody can put made-up content into a backup slot.
      match /backups/{slot} {
        allow read: if true;
        allow create, update: if isOfficer() && slot.matches('^[0-9]{1,2}$')
          && request.resource.data.keys().hasOnly(['version', 'schema', 'state', 'savedAt'])
          && request.resource.data.schema == 2
          && slot == string(request.resource.data.version % 50)
          && request.resource.data.version == get(/databases/$(database)/documents/rosters/main).data.version
          && request.resource.data.state == get(/databases/$(database)/documents/rosters/main).data.state
          && getAfter(/databases/$(database)/documents/rosters/main).data.version == request.resource.data.version + 1;
        allow delete: if false;
      }
```

We read your pages and believe all three roster writers already do this: `op()` and `importState()` in `index.html`, and the new `op()` in `schedule.html`. Each writes `backups/{version % 50} = {version, schema: 2, state, savedAt}` in the same transaction that sets `rosters/main` to `version + 1`. If so, no page change is needed. Please check that this matches reality (question 7). Your bot writes with a service account, which skips the rules, so the fix cannot block it. Two caveats: the deep comparison of `state` (which now holds the `schedule` maps) has not been tested against a real edit, and 50 junk edits could still rotate real states out. As a second safety net the helper keeps a local copy of each roster version it reads. We considered create-only backups per version; they need a page change, grow storage about 33 KB per edit, and need an admin prune, so we did not pick them.

#### What we dropped

The `events` and `eventRequests` collections and their rules block from the earlier draft are gone. Your `requests` and `raidEvents` rules already cover event creation, and limit it to officers.

### 4d. Auth

The helper signs in exactly like your website does (`docs/officer.js`):

1. Anonymous sign-in (Identity Toolkit REST), which gives a uid and a refresh token.
2. It writes `officerSessions/{uid}` with a personal officer key. Your existing rules check that the key exists in `officerKeys`.
3. From then on it is an officer for as long as that key exists. Revoking the key locks it out, as with browsers today.

No service account. No new secrets in the repo. No Cloud Functions. The officer key and the refresh token live in a local config folder on the helper PC, outside the repo and git-ignored. The helper identifies as an officer like any other; it does not get a special role. It needs its own personal officer key from you (or from whoever manages keys with `tools/officer_keys.py`).

### 4e. Your Discord bot

**Nothing is required from the bot.** We need no change to it, and we do not read its code, its Firestore config or its Discord token. We read only what it publishes for everyone: the `raidEvents` docs.

Possible later, not requested now:

- A few more fields on each `raidEvents` doc (section 4f).
- A read-only snapshot of guild members and their Discord roles, so the helper could map roles to raid groups without our own reader (section 6). This only matters if the linking data in section 4g does not already carry the raid groups.

We would not ask the bot to post loot, events or anything else.

### 4f. Your Raid schedule page and our plan

**What we reuse (read only):**

| From your system | What we use it for |
|---|---|
| Group list in `rosters/main` (id, name) | The one list of raid groups. Our data is keyed by your group id, so renames on your roster flow through. We keep no second group list. |
| Group leader (`leader`, a character name since your guild-export change) | Default loot council member per group. No extra linking step any more. |
| `schedule.channelId` per group | The main way to tell which group a Raid-Helper event belongs to (the event's channel). |
| `schedule.days` and `schedule.time` | "Next raids" per group inside the game, with the same Wednesday-reset weeks as your page. |
| `raidEvents/{gid}_{date}` | Marks a raid date as posted, and (if it holds the Raid-Helper event id) links that event to its group exactly. |
| Group membership (characters by name, with class, spec, bench) | A character's group on the Armory. Later: attendance. |

**What we will not build, because your page already does it:**

- Our own events web page, its request collection and its rules.
- Event creation or deletion through Raid-Helper by our helper. Our helper only reads Raid-Helper.
- A per-group "which channel do events go to" setting. Yours is the one place.
- A separate group list or group names in our config.

**Possible later, not requested now (optional, small):**

It would help us if each `raidEvents` doc also stored `eventId` (the Raid-Helper event id), `gid`, `date`, `channelId` and `startTime` (unix seconds, as Raid-Helper returns it). With the event id we could tie each Raid-Helper event to its group without guessing from channels. With `startTime` both your page and our addon could show the exact time. With `date` as a field, readers could ask for recent events only instead of the whole growing collection. If the id is already the last number in `url`, tell us and we will read it from there. Without these fields we still work, by schedule channel.

**What we noticed in passing** (offered as help, not as requests):

- Time zone. Your page says start times are Raid-Helper time (Bulgaria). In our one create test through the Raid-Helper API, a time of "04:00" came back as 04:00 UTC. That may mean the API reads times as UTC, not as the server's zone. If so, events posted from the schedule page would start 2 to 3 hours off. Once your bot posts an event, we will compare its stored start time with the schedule (read only) and tell you what we find (question 4).
- The schedule page listens to the whole `raidEvents` collection. It grows every week, so each page view reads more over time. A date filter (or a limit to recent dates) would keep it small.

### 4g. Working with your addon and guild export

Your newest change shows that you already run your own in-game addon ("Hysteria", with a `/hys export` command) and tools that turn its export into the public `guild/roster` doc and the private matching data. Our addon is a **separate addon** that runs side by side with yours. Here is what we read in the code, what we need from your linking data, and where we only assume.

**What the code shows.** After `/hys export` and a reload, your tools read the export (every member: name, class, level, rank, notes) and the matching file (character to Discord name), and `publish_guild.py` writes `guild/roster` with the service account: for each character its name, class, level, rank, its main (for Alt-rank characters, read from the officer note) and the matched Discord display name. It refuses to publish anything that looks like a Discord id, and never publishes notes. Your rules make `guild/{doc}` public to read and closed to client writes. The roster's groups now hold characters by name, and the roster format carries `schema: 2`.

**What the code does not tell us (we assume, and ask in section 10):** where your private matching data lives and in what format; whether it holds Discord user ids; how often the export runs; whether members run your addon or only officers; its addon-message prefix, saved-data name and slash commands; whether the whole guild is on one realm.

**(a) Two separate addons, side by side.** Ours is not a merge with yours and does not replace it.

| | Yours ("Hysteria") | Ours ("Hysteria Guild") |
|---|---|---|
| Folder | your own | `HysteriaGuild` and `HysteriaGuild_Inbox` |
| Saved data | your own | `HysteriaGuildDB` |
| Addon-message prefix | your own (must differ from ours; please tell us yours) | `HYSG` and `HYSGB` |
| Global | your own | only `HysteriaGuild` |
| Slash command | `/hys` | `/hg` |

Nothing is shared: no code, no saved data, no prefix, no global. Your addon keeps owning the guild export and the roster scan. Ours does no export of its own and does not read your addon's files; we read only what your tools publish. Nothing changes in your addon.

**(b) One source of truth per kind of data.**

| Data | Source of truth | The other side |
|---|---|---|
| Guild roster: characters, class, level, rank, alt to main | your export (`guild/roster`) | we read it. Our addon only reads guild ranks live in game, to check who sent an addon message. |
| Character to Discord user to raid group link | your linking data | we read it, we never write it (see c) |
| Raid groups, leaders, schedules, creating events | your roster, schedule page and bot | we read them |
| Events and sign-ups in game, sign-ups from the game to Raid-Helper, gear and enchants, loot council and loot history | ours (`armory`, `loot`, `lootPrivate`, and Raid-Helper sign-up writes) | you can read the public parts |

**(c) The linking data we need (the one dependency).** This is required input, not a nice-to-have. Per guild character we need:

| Field | Why we need it |
|---|---|
| Character name | The key. It ties sign-ups, gear and loot to a character. |
| Discord user id (not only the display name) | Raid-Helper takes a sign-up for a Discord user id. Without it we cannot write a member's sign-up from the game. A display name can change or be shared, so it is not enough. |
| Main/alt relation (an alt's main) | An alt signs up under the same person's Discord account as its main. |
| Raid group(s) the person is in | Scopes events, councils and the Armory by group. If the link ties each character to a person, the groups can come from your `rosters/main` (it lists characters by name). |

How we handle it:

- **Read only.** We never write the linking data, and we never write `guild`, `matching`, `rosters/main`, `requests`, `raidEvents` or `botconfig`.
- **An officer-only place is fine.** For example a doc that only `isOfficer()` can read, or a file you share with officers. Any format you already have works; please tell us which. We will not publish the Discord user ids: not on the Armory, not in the repo, and not to ordinary members in the game. They stay on the helper PC and, for loot awards, in officer-only docs.
- **No link, no write.** A character with no link is shown as unlinked, and no sign-up is written for it. The same holds if one Discord user is linked to two different people.
- **Until we have it,** we can only learn ids from people who already signed up in Discord, which is partial.

The realm per character matters only if the guild is on more than one realm.

**(d) Our collected data, and no double writes.** We keep our collected data (gear, loot) in our own collections, keyed by your character names and group ids, with one writer per doc. Your pages can read them (they are public) if you want gear or loot on the roster. The other way, adding fields to your docs, would put two writers on one doc, and your publish step replaces the whole `guild/roster` doc each time. If you prefer that anyway, tell us.

Each Firestore doc has exactly one writer. Your tools: `guild/roster`, `matching`, `raidEvents`, the status of `requests`, `botconfig`. Officers' pages: `rosters/main` and its backups. Our helper: `armory`, `loot` and `lootPrivate` only. If we ever share a doc, we agree on its single writer first.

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
| Sign someone else up from the game | The relay accepts a sign-up only for the character that sent it (the sender name is set by the game server; an in-game test confirms this first). The helper writes only for the Discord account linked to that character or to its main in your linking data. No link, or one Discord account linked to two different people: nothing is written. |
| Odd values in your roster, `guild/roster` or `raidEvents` docs | The helper checks types and sizes of everything it reads from your docs, strips control characters, and skips what does not fit. Nothing from your docs is ever run as code in the game. |

### 5.4 Officer-only data

Discord ids, how each officer voted, and council notes are officer-only. They exist in two places: the helper PC, and Firestore `lootPrivate` (officer-read). They never travel to ordinary members in the game. Raid-Helper's Discord ids (and any you share with us) stay on the helper PC; only character names go into the data file the game reads. The Armory shows them only to unlocked officers.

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
| Raid-Helper API (v4) | With the server key: read events and sign-ups, and **add a sign-up for a given Discord user** (tested on a test event: it returns the full event, and Raid-Helper fills in the nickname, role, status and position itself). Changing and removing a sign-up through the API are **not tested yet**. Event create and delete also worked in one earlier test, but we **no longer plan to use them**; your bot creates events. Reading one event's sign-ups needs no key. | server API key (we believe it is the same key your bot uses) | the officer running the helper | local config folder on the helper PC, outside the repo, git-ignored | the key can create and delete events and write sign-ups; our helper reads, and writes only members' own sign-ups | **not reset by us without you**, because a reset would also break your bot. Without the key the helper can only read events your bot posted, and members can't sign up from the game (question 2). |
| Warcraft Logs API v2 | Client credentials work (we can get a token). Which site hosts this game flavour's reports is **still to be confirmed**; guild says it is supported. | OAuth client credentials | same officer | same | read public reports; private guild logs would need a different flow | reset before release; not used in the first version |
| Read-only Discord reader | A read-only reader we used during setup to map Discord roles to raid groups. GET requests only. | a bot token | same officer | same | read members, roles and channels | token reset before release; the reader goes away after setup unless you provide a snapshot (4e) |

Raid-Helper details worth knowing: in our one create test the time looked like it was read as UTC (see 4f, time zone). For display we only use the start time Raid-Helper itself returns, so our side does not depend on that rule. The list endpoint returns a large response (about 380 KB); we are checking whether it supports time filters and meanwhile we poll sparingly. Back-off on 429 and 5xx errors, and we will ask about rate limits.

Keys used during setup, such as the Discord reader token, will be reset before release. The Raid-Helper server key is the exception: we will not reset it without you. The only secrets the helper needs at runtime are a personal officer key and the Raid-Helper key (the key is needed for sign-ups from the game).

### 6a. Sign-ups from the game to Raid-Helper

The game and Discord should agree in both directions. Discord to game already works through the helper's reads. Game to Discord works like this:

1. In the addon's Events tab a member clicks **Sign up** (with the spec of the character they are on). **Tentative, Late, Bench, Absence** and **Withdraw** come once changing and removing a sign-up through the API are tested.
2. The addon sends an invisible addon message to the relay. If the relay is offline, the request waits in the member's addon.
3. The relay checks that the request is for the sender's own character, keeps the newest request per character and event, and confirms.
4. At the officer's next sync, the helper finds the Discord user id linked to that character (or to its main), checks for a newer change made in Discord, maps class and spec to Raid-Helper's names for the event's template, and adds the sign-up through the Raid-Helper API with the server key.
5. The result goes back to the member's addon: "In Discord" or "Not sent" with the reason.

Rules we follow:

- **Only your own sign-up.** The helper writes only for the Discord account linked to the character that sent the request, or to its main in your linking data.
- **No link, no write.** A member whose character has no known Discord user id sees "Not linked to Discord yet". This is why the linking data in section 4g is required.
- **Conflicts.** If the same person also changed the sign-up in Discord, the newer change wins, and Discord wins a tie. The member is told when Discord was kept.
- **Honest delay.** It is not instant: the sign-up lands in Discord after the officer's next sync, then within about a minute. The button tooltip says so, and the officer gets a sync reminder when sign-ups are waiting.
- **Pacing.** One Raid-Helper write at a time, at least 2 seconds apart, at most 30 per sync, with back-off on errors. Each request is written at most once.
- **Nothing in chat**, and nobody can sign up someone else from the game.

---

## 7. Loot council design (one page)

**Flow, first version (master looter loot method):**

1. The raid uses master loot. After a boss, the master looter (or a raid leader or officer) clicks "Start loot council" in the addon's loot window. It cannot start during a boss fight.
2. The addon lists the epic items from the open loot window; items can also be added from bags.
3. Raiders get a small window per item: their equipped item, response buttons (default **Need** (main spec), **Off spec** and **Pass**; configurable up to 10), an optional note and a timeout (default 60 s). They send one reply.
4. The council sees a voting frame per item: class, name, guild rank, role, response, item level, difference versus equipped, equipped items, votes, note. Each council member votes.
5. The master looter right-clicks to Award, Award for a reason (for example Off-spec), change a response, reannounce, remove a candidate, or add rolls (drawn by the master looter's addon, invisible, no `/roll`).
6. On Award, the item is given directly to the winner from the corpse (master-loot function), from the master looter's click. Results show in the addon's own frames, not in chat.
7. The award is recorded and goes to the Armory via the relay and helper.

**Council:** the master looter always; by default the group's leader (from your roster) and all officers (per raid group). Editable before a session starts. Options: self vote, multi vote, anonymous, hide votes, observe.

**Out-of-raid voters:** council members who are not in the raid receive the session over guild addon messages and vote back to the master looter by addon-message whisper. Boss-fight lockdown applies: messages queue until it ends.

**What is recorded:** item, winner and class, response (an off-spec win is shown and stored as "Off spec" in the voting frame, the history and the Armory), reason, group, instance and difficulty, boss, votes for the winner and number of voters, council size, group size, master looter, original owner, up to two replaced items. Officers additionally get who voted for whom and notes (in `lootPrivate`). Anonymous sessions record no voter names.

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
| 3 | Firestore rules: backups fix, armory, loot, lootPrivate | S | **yes: one rules change, you publish** |
| 4 | Helper core: config, logging, dry-run, 15-minute scheduler, Raid-Helper reader, reader for your roster and `raidEvents`, event-to-group mapping | M | reads only |
| 5 | Helper data file writer and the small data-only addon folder | S | no |
| 6 | Addon: reads the data file, Events tab, Sync button and reminder | M | no |
| 7 | Addon: sign-up to character matching (from your linking data), officer tab | S | reads only |
| 8 | Addon: own gear to saved data | S | no |
| 9 | Helper: saved-data parser, validation, group config merge | M | no |
| 10 | Helper: Firestore sign-in, uploads, local history, roster backup copy | M | **yes: writes to new collections** |
| 11 | Website Armory page and nav link | M | **yes: new page, one link in `index.html`** |
| 12 | Addon comms: message format, validation, rate limits, queue, relay discovery | M | no |
| 13 | Relay sync to members, member gear sending, inspect sharing | M | no |
| 14 | Sign-ups from the game to Raid-Helper (section 6a) | M | **writes members' own sign-ups to Raid-Helper with the server key** |
| 15 | Loot council: session, items, responses | M | no |
| 16 | Loot council: voting frame, options, history popup | L | no |
| 17 | Loot council: award, record, forward | S to M | no |
| 18 | Raid schedule in game: next raid dates per group and a "posted" mark, from your schedule data | S | reads only |
| 19 | Calendar mirror (switch, off) | S to M | no |
| Later | Warcraft Logs consumables, trade helper, loot council extras | M to L each | Firestore, Armory page |

Steps 3, 10 and 11 are the ones that change your repo or Firebase. Step 14 writes to Raid-Helper (members' own sign-ups only). Steps 4, 7 and 18 only read your public docs. The rest is local or in the addon folder. The earlier draft's web events step (a new page, a second rules change, Raid-Helper writes) is gone.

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
| An event is tied to the wrong raid group | Exact match through `raidEvents` when it holds the event id; otherwise the group's schedule channel; the group is fixed when first seen, so a later move to an archive channel does not change it. Officers can assign unknown channels in the addon. |
| Which time zone "Raid-Helper time" really is | Events show Raid-Helper's own start time, so they are right either way. The in-game "next raids" list shows the schedule time as text, labelled, until we have checked one real posted event. |
| A Raid-Helper key reset breaks your bot or our helper | We never reset it without you; the helper can run without a key. |
| A rules publish from an old copy wipes newer blocks | One publish path, always master's file; compare with the live rules first. |
| Warcraft Logs host for this game flavour | No consumables tracker until resolved. |
| Changing or removing a sign-up through the Raid-Helper API (untested) | Until tested, the game offers only Sign up; changes and withdrawals stay in Discord. |
| Which time Raid-Helper keeps for a sign-up change made in Discord (needed for the conflict rule) | If it keeps none, the helper uses the time it first saw the change. |
| How the game writes two-word character names | Our name checks follow what the game returns; tested first. |
| A sign-up written for the wrong Discord account | Only for the account linked to the sender's own character or its main; ambiguous links write nothing. |
| Members expect sign-ups to be instant | The button and the card say it lands after the officer's sync; a sync reminder fires when sign-ups wait. |

---

## 10. Questions for you

This is a review. Questions 1 to 13 are either about checking the plan or about telling us where to read something. The optional questions at the end ask for nothing to be built; they are possible later additions only.

Answered by your code, so dropped: which channel each group's events go to (your `schedule.channelId`), how officers create events (your schedule page), and what the "sync tools" are (your Hysteria addon's export and the publish tools).

**The one dependency:**

1. **Linking data.** Where can our helper read, per guild character, the character name, the Discord user id it belongs to, the main or alt relation, and the raid group(s) the person is in, and in what format? An officer-only place is fine (for example a doc that only `isOfficer()` can read, or a file shared with officers). We only read it, and we will not publish the ids. If your bot already maps characters to Discord users (for example for the event leader), pointing us at that is enough. How often is it refreshed? (Section 4g.)

**Review questions, most important first:**

2. **Raid-Helper key, plainly.** Is the key in your bot's settings the same server key we tested with (one key per Discord server)? **May our helper hold a copy of it that writes sign-ups for members (only each member's own sign-up, only on their click)?** If not, members can't sign up from the game and our helper stays read-only. Either way we will never reset the key without you.
3. **Rules publishing.** We suggest you merge the pull request and publish master's `firestore.rules` from the console, as you do now, so there is only one publish path. Is that fine, or would you rather we publish from the command line after your review?
4. **Time zone.** Have you checked a posted event's start time in Discord against the schedule? Does the bot send a time zone to Raid-Helper, or only the date and "HH:MM"? (Our one test hinted that the API reads times as UTC.)
5. **Plan and quota.** Is the Firebase project on Spark (free) or Blaze (paid)? How close is it to quota today? Your bot reads its config about every 15 s, and the schedule page listens to the whole `raidEvents` collection.
6. **Your Hysteria addon.** Do members run it, or only officers? What are its addon-message prefix, saved-data name and slash commands, so ours (a separate addon, side by side) never clashes (section 4g)?
7. **Backups fix.** Do all three roster writers (`op()` and `importState()` in `index.html`, `op()` in `schedule.html`) write the backup with `schema: 2` in the same transaction as the roster update, as we read it? Does anything else write `rosters/main` from a browser? Do you want the fix applied now, separately from the rest?
8. **Sign-ups from other tools.** Does your bot, or anything else, add or change Raid-Helper sign-ups? If so, our conflict rule (newest wins, Discord wins ties) should know about it.
9. **Unknown writers.** Besides `botconfig`, `requests`, `raidEvents`, `guild` and `matching`, does any tool of yours write to collections we do not know about, or depend on the catch-all deny rule in a way our added block could affect?
10. **REST quirks.** Is there anything in your setup (API key restrictions, App Check, enabled auth providers) that the helper's REST calls to Firestore and anonymous sign-in would trip over?
11. **Repo layout.** Is a new top-level `addon/HysteriaGuild/` folder (and `helper/`) in this repo fine, with CurseForge publishing from it? What branch and pull request workflow do you want?
12. **Groups.** Do you ever delete and recreate groups (for example each season), or only rename them? We key history by your group ids.
13. **Our data in your docs or ours.** Is it fine that our gear and loot stay in our own collections (we propose that; one writer per doc)? Would you like gear or loot shown on the roster page?

**Optional, possible later (nothing is requested now):**

- O1. **`raidEvents` fields.** What does your bot store on each `raidEvents` doc besides `url`? Someday, would you add `eventId` (the Raid-Helper id), `gid`, `date`, `channelId` and `startTime` (section 4f)? If the event id is the last number of `url`, a yes is enough.
- O2. **Bot access.** Would you give read access to the bot repo (the event part is enough), or keep it separate? It would only save us guessing about the event data.
- O3. **GUID.** Does your export know each character's GUID? Publishing it would let renamed characters keep their history. Not needed now.

If you only have time for a few: 1 (linking data), 2 (key) and 3 (rules publishing) matter most to us.

---

## 11. How to review

This is a review request. Nothing needs to be built or changed on your side. The files below are what our later change would touch; they are listed so you can judge its size.

### Which files carry which change

| Change | Files |
|---|---|
| Rules (block 1 and the backups fix) | `firestore.rules`, `README.md` (short note); `firebase.json` and `.firebaserc` only if you choose command-line deploys |
| Armory page | `docs/armory.html`, `docs/armory.js`, one link line and one mobile-menu entry in `docs/index.html` |
| Addon | everything under `addon/HysteriaGuild/` (Lua, TOC, media). Not linked to your site. |
| Helper | everything under `helper/` (Node.js, no npm dependencies) |

### Checklist

- [ ] Linking data: tell us where, and in what format, we can read character, Discord user id, main/alt and raid group(s), officer-only (question 1, section 4g). This is the only thing we need from you beyond the review.
- [ ] Two separate addons side by side (section 4g): the addon-message prefix, saved-data name and slash commands of yours (question 6).
- [ ] Rules text in 4c read against your live rules; who publishes them (question 3). Before anything is published, the live rules in the console and master's `firestore.rules` must be identical.
- [ ] Existing blocks unchanged: `isOfficer()`, `botInt()`, `officerKeys`, `officerSessions`, `rosters/main` (with its `schema == 2` check), `guild/{doc}`, `botconfig/*`, `requests/{id}`, `raidEvents/{id}`, `matching/{key}`, catch-all deny.
- [ ] Block 1: public reads on `armory` and `loot` are what you want; `loot` and `lootPrivate` are create-only; `lootPrivate` is officer-only.
- [ ] Backups rule: keeps your `schema` check and matches how your roster and schedule pages write backups in the roster transaction (question 7).
- [ ] Sign-ups from the game: your view on our helper holding the server key to write members' own Raid-Helper sign-ups (question 2).
- [ ] No secrets, keys, tokens, account names or personal data in this plan or in any later change.
- [ ] The Armory page uses `textContent` only and touches nothing in the roster or schedule logic.
- [ ] Quota impact acceptable given your current usage (question 5).
- [ ] After a later publish: roster unlock and edit works, a schedule save works, the bot settings page works, the schedule page still shows the bot, a browser with no key can read `armory` and `loot` but cannot write, and cannot read `lootPrivate`.
- [ ] Your answers to section 10 (the optional ones need no answer now).
