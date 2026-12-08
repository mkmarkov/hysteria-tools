# Rules tests (helper uploads)

`rules-test/run.js` runs every case below against the local Firestore emulator (312 cases, all passing at the time of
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

## Closed

| Who | Operation | Document | Expected |
|---|---|---|---|
| officer | create, get | `attendance/...` (no rule for it yet) | deny |
| officer, anon | create, get | `somethingelse/x` | deny |
