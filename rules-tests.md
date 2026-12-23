# Rules tests (helper uploads)

`rules-test/run.js` runs every case below against the local Firestore emulator (817 cases, all passing at the time of
writing). It uses only the demo project `demo-hysteria` and made-up keys and names; it never touches the live project.

```
firebase emulators:exec --config firebase.emulator.json --only firestore --project demo-hysteria "node rules-test/run.js"
```
Run from the repo root. Needs Java 21 on PATH. Add a word as an argument to run only the cases whose name contains it.

Callers: **officer** (own session, valid key), **officer 2** (a second officer, other key), **revoked** (session whose key
document was deleted), **other** (signed in, no session), **anon** (not signed in). `refused` = the REST API itself says
400 or 409 before the rules run.

## Answers found by running the emulator

- Functions do **not** need to be declared before use (a function declared after the `match` that calls it compiled and
  worked). The helper block still sits above its first use, for readability.
- `matches()` is a full match: `'-|[A-Za-z]{1,5}'` refused `-x`, `abc-` and `x-`. Alternations are not loosely anchored; the
  groups `(...|...)` in the rules are harmless and kept to make the intent clear.
- `\\p{C}` (and `\\p{Zl}`, `\\p{Zp}`) in a `matches()` pattern are accepted (RE2 Unicode classes). `\\x00` style escapes were
  not needed. `lower()` and `replace()` exist on strings (`'Mary Ann'.lower().replace(' ', '_')` is `mary_ann`).
- A second create of an existing id through the REST API (`POST ...?documentId=`, or `PATCH` with
  `currentDocument.exists=false`) gives **HTTP 409 ALREADY_EXISTS**, decided before the rules run. A plain `PATCH`
  (upsert) over an existing sign-up reaches the rules and gets **403 PERMISSION_DENIED** (no update allowed). So the
  helper must treat 409 as "already sent, fine" and 403 as an error.
- The old `create` rule on `requests` reports an evaluation error (no `gid`) for a sign-up document. That is harmless: the
  new `create` rule next to it is OR-ed and decides.

## requests: sign-up

Valid sign-up: id `signup_<eventId>_aldor_<clickedAt>`, type `signup`, eventId 18 digits, character `Aldor`, class `PRIEST`,
spec `Holy`, action `signup`, clickedAt a minute ago, status `new`, createdAt a number, uid = own uid.

| Who | Operation | Document | Expected |
|---|---|---|---|
| officer, officer 2 | create | the valid sign-up | allow |
| officer 2 | create | same id again (REST documentId, or exists=false) | refused (409) |
| officer 2 | upsert | same id again, plain PATCH | deny |
| officer | create | the largest sign-up: 20-digit event id, 48-character name, 20-character spec; a 48-character accented name (long hex id) | allow |
| officer | create | action `tentative`, `absence` | allow |
| officer | create | action `absent`, `maybe`, `Signup` | deny |
| officer | create | character `Élodie Marie`, id `signup_<event>_c389lodie_marie_<time>` | allow |
| officer | create | name with `/`, `-`, `|`, leading, trailing or double space, newline, U+202E, U+0085, U+200B, 1 or 49 characters | deny |
| officer | create | spec `-`, `Holy`, `Fire Mage` | allow |
| officer | create | spec `-x`, `Holy-`, 21 characters, empty, `Ho/ly` | deny |
| officer | create | id with `/` | refused (400) |
| officer | create | id with upper case, accent, 150-character name, not a sign-up id, other event id, other clickedAt | deny |
| officer | create | eventId 14 digits, 21 digits, letters, a number | deny |
| officer | create | clickedAt a double, a string, 1000, 2 days ahead, 4 days old | deny |
| officer | create | status `done`, uid of another user, class `DEATHKNIGHT`, createdAt a string | deny |
| officer | create | extra key `gid` or `by`; any one required key missing (10 cases) | deny |
| other, revoked, anon | create | a valid sign-up | deny |
| officer 2 | create | valid sign-up carrying officer 1's uid | deny |
| officer | get | any request | allow |
| other, anon, revoked | get | any request | deny |
| officer, other, anon | list | requests | deny |
| officer | update, delete | any request | deny |

Existing request types, unchanged:

| Who | Operation | Document | Expected |
|---|---|---|---|
| officer | create | `create_event`, `delete_event`, `signup_status`, `send_reminder`, `upload_image` | allow |
| revoked | create | `create_event` | deny |
| officer | create | `create_event` with sign-up keys mixed in | deny |

## armory

Valid: id `aldor`, name `Aldor`, class `PRIEST`, level 60, race `Human`, ilvl 55, items `{1: item:..., 5: item:...}`, one
profession `{id, rank, max}`, times in range, source `self`, addonVersion `1.2.3`, uploaderUid = own uid.

| Who | Operation | Document | Expected |
|---|---|---|---|
| anon | get, list | any | allow |
| officer | create | the valid document | allow |
| officer 2 | update | an existing document | allow |
| officer | update | existing document, reportedAt equal or newer | allow |
| officer | update, upsert | existing document, reportedAt older | deny |
| officer | create | class empty; name `Mary Ann` with id `mary_ann`; name `Élodie Marie` with id `c389lodie_marie` | allow |
| officer | create | name `Aldor` with id `bori`; name `Mary Ann` with id `maryann` | deny |
| officer | create | id `Aldor`, `a`, `aldor-x`, 73 characters | deny |
| officer | create | id with `/` | refused (400) |
| officer | create | items slot `4` or `19`; item not `item:...`, a number, 201 characters; items a string or a list | deny |
| officer | create | profs 7 entries; an entry that is a string, has an extra key or a missing key, a string, null, bool or double value (also two doubles adding up to an int); profs a map | deny |
| officer | create | the largest document: 17 slots with the longest item, 6 professions, every text at its limit; also as an update; 17 short slots with 6 professions; empty items and profs | allow |
| officer | create | 18 slots (a slot `4` next to the 17); one item with a `\|` in it, a number or an empty string among 17 good ones | deny |
| officer | create | level 101, -1, a double; ilvl 1001; race 21 characters; class `DEATHKNIGHT` | deny |
| officer | create | source `other`; uploaderUid of another user; time 5; addonVersion 13 characters; name with U+202E; extra key | deny |
| officer | create | any one required key missing (14 cases) | deny |
| other, revoked, anon | create | a valid document | deny |
| officer | delete | existing document | allow |
| other, revoked, anon | delete | existing document | deny |

## loot

Valid: id `loot_aldor_1790000000_1`, recordId `Aldor-1790000000-1`, rev 1, winner `Aldor`, owner `Bori`, response `Need`,
replaced one item, uploaderUid = own uid.

| Who | Operation | Document | Expected |
|---|---|---|---|
| anon | get, list | any | allow |
| officer | create | the valid record; or only the required fields | allow |
| officer 2 | update | rev 2 over stored rev 1 | allow |
| officer | update | rev 12 over 1; 16 over 15; 900 over 16; 1000 over 995 | allow |
| officer | update | rev 1001 over 995; 16 over 16 | deny |
| officer | update | same rev with changed content; lower rev | deny |
| officer | update | rev 2 with a different recordId | deny |
| officer | update | same owner, higher rev | allow |
| officer | update | a changed owner, higher rev | deny |
| officer | create | same id again (REST documentId, or exists=false) | refused (409) |
| officer | upsert | same id with rev 2 | allow |
| officer | create | rev 15, 1000 | allow |
| officer | create | rev 1001, 0, a double | deny |
| officer | create | every field at its limit (200-character id, 120-character recordId, 100-character name, two 199-character replaced items); also as an update | allow |
| officer | create | with `name` and `q`; without them; a 100-character name and q 0; q 7; a name with accents | allow |
| officer | create | name of 101 characters, with a control character, a newline, U+0085 or `\|`; q 8, -1, `"3"`, a double; name a number or a list | deny |
| officer | create | id `Loot_x`, `other_x`, `loot-x` | deny |
| officer | create | id `loot_a/b` | refused (400) |
| officer | create | winner with `/`, owner with U+0085, boss 61 characters, response 17, method `auto`, rcode 6 | deny |
| officer | create | replaced with 3 entries, a 5000-character element, a number element, or a string; void a string; itemID a double | deny |
| officer | create | item not an item; uploaderUid of another user; extra key `votes` or `notes`; t = 5; recordId 121 characters | deny |
| officer | delete | existing record | deny |
| other, revoked, anon | create | a valid record | deny |
| other | update | existing record, rev 2 | deny |

## lootLog

Valid: id `ll_` + 32 lower-case hex characters, t a bit ago, sid `session-1`, k `award`, by `Aldor`, optional to, via,
i, item, a, b, n, group, uploaderUid = own uid, uploadedAt now. A second create of the same id answers **409** before the
rules run (REST documentId); a plain upsert over it reaches the rules and gets 403.

| Who | Operation | Document | Expected |
|---|---|---|---|
| officer, officer 2 | create | the valid entry; or only t, sid, k, by, uploaderUid, uploadedAt | allow |
| officer | create | every field at its limit (80-character sid, 24-character k, three 48-character names, 60-character a and b) | allow |
| officer 2 | create | same id again | refused (409) |
| officer | upsert, update, delete | existing entry | deny |
| officer | get, list | entries | allow |
| other, revoked, anon | get, list, create | entries | deny |
| officer | create | id too short, upper case, 33 hex, wrong prefix, not an id | deny |
| officer | create | t 1699999999, 5 days ahead, a double, a string | deny |
| officer | create | sid empty, 81 characters, a number | deny |
| officer | create | k empty, upper case, 25 characters, with a digit | deny |
| officer | create | by or to or via with `/`, `-`, U+202E, U+0085, one character | deny |
| officer | create | i 0, 101, a double; item 0, 10000000, a string; n 1000001 | deny |
| officer | create | a or b of 61 characters, with `|`, newline, U+200B, or a number | deny |
| officer | create | group of 25 characters or with `|` | deny |
| officer | create | k autoaward, histvoid (with or without b), rules (sid -) with valid fields | allow |
| officer | create | those kinds with an unknown extra field; k Autoaward; rules with b of 61 characters | deny |
| officer | create | uploaderUid of another user; uploadedAt 25 hours old, 61 minutes ahead, or a string | deny |
| officer | create | unknown extra field; any one required field missing (6 cases) | deny |
| officer | create | bounds: a 60 characters, a with `/` and `-`, a empty, t 1700000000, t a day ahead, i 100, item 9999999, n 0, n 1000000, uploadedAt 23 hours old, uploadedAt 59 minutes ahead, group 24, sid 80, k 24, accented name with a space | allow |

The rules have no kind list: k is any 1 to 24 of a-z and _, so a new kind needs no rules change.

## consumes

Valid: id `<armory id>_<YYYYMMDD>` (the character's Armory id, then the night's date, which must equal `date`), fields name,
date (YYYY-MM-DD), zone (0 to 40 characters), pulls (int 0 to 10000), buffs, weapon, used (maps of at most 40 labels of 1 to
40 characters, counts int 1 to 300), firstAt, lastAt (lastAt not before firstAt), uploadedAt (within a day back or an hour
ahead), uploaderUid = own uid, rev (int 1 to 1000000). A plain-ASCII name must give exactly the id; an accented name has a
hex id that cannot be checked (as in the Armory). Reading is public. An update needs a higher rev than the stored one; there is no delete.

The 1000-expression budget decides the shape: no check per entry. The labels of a map are joined and matched once (and
split on `|` must give as many parts as there are labels, so no label holds a `|`). The counts of the three maps are
concatenated and checked once with `hasOnly` against a list of the numbers 1 to 300; each number in that list costs one
expression, so the cap on a count is 300 (not 10000): the largest document needs about 900 expressions; a list of 500 still
fits, 600 does not. `hasOnly` is type-exact: a double 2.0, a string, a bool, null or a map is refused. `sum()`, `min()` and
`max()` do not exist on lists here, and an unrolled check of 40 entries per map was over the budget.

| Who | Operation | Document | Expected |
|---|---|---|---|
| anon | get, list | an existing document | allow |
| officer, officer 2 | create | the valid document; empty maps with 0 pulls and an empty zone | allow |
| officer | upsert | a new id | allow |
| officer | create | same id again (REST documentId) | refused (409) |
| officer, officer 2 | update | stored rev 1, new rev 2 / 500; stored 999999, new 1000000 | allow |
| officer | update, upsert | same rev, or a lower rev | deny |
| officer | update | another name or another date than the stored one (id no longer fits) | deny |
| other, revoked, anon | create, update | valid documents | deny |
| officer, anon | delete | an existing document | deny |
| officer | create | name with a space (id `mary_ann_<night>`); accented name with its hex id | allow |
| officer | create | a space name with id `maryann_...`; name not matching the id; id with another night than `date` | deny |
| officer | create | ids with upper case, a short or long date part, no date, one character before the `_`, a `-`, a letter in the date, a 73-character name part | deny |
| officer | create | id with a slash | refused |
| officer | create | one required field missing (12 cases); an unknown extra field | deny |
| officer | create | date 2026-13-01, 2026-1-01, a number, with a time | deny |
| officer | create | zone of 41 characters, with `|`, with a newline, a number, null | deny |
| officer | create | pulls -1, 10001, a double, a string, null | deny |
| officer | create | firstAt after lastAt, 1000, lastAt a double or a string | deny |
| officer | create | uploadedAt 25 hours old, 61 minutes ahead, a string; uploaderUid of another user | deny |
| officer | create | rev 0, -1, 1000001, a double, a string; name with `/`, 1 or 49 characters | deny |
| officer | create | bounds: zone 40 characters or with a dash and quote, pulls 10000, uploadedAt 23 hours old or 59 minutes ahead, firstAt = lastAt, rev 1000000, night 2020-01-31 | allow |
| officer | create | in each map (buffs, weapon, used): not a map (list, string, null, number); 41 labels; a label of 41 characters; a label with `|` (alone, or among 39 good ones), a newline, U+200B, U+0085 | deny |
| officer | create | in each map: a count of 0, -1, 301, 10000, a string, a double (1.5 and 2.0), a bool, null, a map; one bad count first or last among 40 good ones | deny |
| officer | create | in each map: an empty label | refused (400) |
| officer | create | in each map: empty; one label; 40 labels of 10 characters; a label of 40 characters; a count of 300; labels with an apostrophe, a dot, brackets and accents | allow |
| officer | create, update | the maximal document: 48-character name and id, 40-character zone, pulls 10000, 40 labels of 40 characters with counts of 300 in each of the three maps, times at 4000000000, rev 1000000 | allow |
| officer | create | the maximal document with 41 labels in the last map; a label of 41 characters in the first map; one count of 301 in the last map | deny |

## raids

One document per raid group per raid night, id `<gid>_<YYYYMMDD>`. Public read (get and list). Officers create and update with
`uploaderUid` = their own uid; an update needs a higher `rev`; no delete. Container checks only (type and size): the entries of
`bosses` and the values of `attendees` are not checked per entry (the rules stop at 1000 expressions); the attendee names are
checked as one joined text.

| Who | Operation | Document | Expected |
|---|---|---|---|
| anon | get, list | an existing night | allow |
| officer, officer 2 | create | a valid night (also `nogroup_<night>`, also by upsert) | allow |
| officer | create | the same id twice | refused (409) |
| officer, officer 2 | update, upsert | stored rev 1, new rev 2; stored 999999, new 1000000 | allow |
| officer | update, upsert | same rev, or a lower rev | deny |
| officer | update | another gid or another date than the stored one (id no longer fits) | deny |
| other, revoked, anon | create, update | valid documents | deny |
| officer, anon | delete | an existing document | deny |
| officer | create | uploaderUid of another user | deny |
| officer | create | ids with upper case, a `-`, a short or long date part, no date, no gid, a 41-character gid part; id of another group than `gid` or another night than `date` | deny |
| officer | create | id with a slash | refused |
| officer | create | one required field missing (12 cases); an unknown extra field | deny |
| officer | create | date 2026-13-01, 2026-1-01, a number, with a time, null | deny |
| officer | create | group or zone of 61 characters, with `|`, with a newline, a number, null; gid upper case, empty, a number | deny |
| officer | create | start a string, a double, 1000; end before start, a string, past 4000000000 | deny |
| officer | create | snapshots 0, 301, a double, a string; uploadedAt 25 hours old, 2 hours ahead, a string; rev 0, -1, 1000001, a double, a string | deny |
| officer | create | bosses a map, a string, null, a number, 21 entries | deny |
| officer | create | attendees empty, a list, a string, null, 81 names; a name of 1 or 49 characters, with `|`, `-`, `/`, a newline, U+200B; one bad name among 79 good ones | deny |
| officer | create | bosses empty, one, 20 with 60-character names; attendees one, accented with a space, 80, names of 48 or 2 characters | allow |
| officer | create | `wcl` on forever, www or classic `.warcraftlogs.com/reports/<8-32 letters or digits>` | allow |
| officer | create | `wcl` on another host or a look-alike host, http, a 7 or 33 character code, a path, query or fragment after the code, the user report list, empty, over 100 characters, a number, null, a list | deny |
| officer | create | uploadedAt 23 hours old; start = end at 4000000000; rev 1000000 with 300 snapshots | allow |
| officer | create, update | the maximal document: 40-character gid and id, 60-character group and zone, 20 bosses with 60-character names, 80 attendees with 48-character names, 300 snapshots, 73-character `wcl`, times at 4000000000, rev 1000000 | allow |
| officer | create | the maximal document with 81 attendees, 21 bosses, or one 49-character name | deny |

## replaceMarks ("needs replacement")

One document per marked character, id = the encoded name in lower case. Officers only, reading too. `batch` = one commit as the
page sends it, `at` set to the server time.

| Who | Operation | Document | Expected |
|---|---|---|---|
| officer | batch | a mark and its audit entry; clearing a mark (delete) and its audit entry | allow |
| officer 2 | batch | over an existing mark, another group | allow |
| officer | batch | an accented name with an encoded id; a 48-character name with a 400-character id | allow |
| officer | batch | a 401-character id | deny |
| other, revoked, anon | batch, get, list | set, clear, read, list | deny |
| officer 2 | get, list | an existing mark | allow |
| officer | upsert | `at` = the browser's time instead of the server's | deny |
| officer | batch | `by` = another officer's uid; an extra field | deny |
| officer | batch | `char` empty, 49 characters, a number, missing; `gid` empty, 21 characters, a number, missing | deny |

## botconfig/chat (bot settings)

Written as one whole document by `bot.html`. The rules check types and sizes; the bot checks the values.

| Who | Operation | Document | Expected |
|---|---|---|---|
| officer, officer 2 | create, update | every field; only `updatedAt`; `boss_notes` and `roles_auto` kept from a loaded document | allow |
| other, revoked, anon | create | every field | deny |
| officer | create | an unknown field | deny |
| officer | create | `log_channel_id` empty or 21 characters | allow |
| officer | create | `log_channel_id` of 22 characters, a number, null, a list | deny |
| officer | create | `consumables`, `consumable_casts`: empty, 80 names | allow |
| officer | create | `consumables`, `consumable_casts`: 81 names, a string, a map, null | deny |
| officer | create | `roles_auto` a string, null; `boss_notes` with 61 bosses, a list, a string | deny |
| officer | create | `boss_notes` with 60 bosses | allow |
| officer, anon | get | an existing document | allow, deny |
| officer | create | `botconfig/status` | deny |

## Closed

| Who | Operation | Document | Expected |
|---|---|---|---|
| officer | create, get | `attendance/...` (no rule for it yet) | deny |
| officer, anon | create, get | `somethingelse/x` | deny |
