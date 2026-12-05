# Rules test cases (helper uploads)

Not run yet: the Firestore emulator needs Java, which is not installed here. Run these in the emulator
(`firebase emulators:start --only firestore`, Rules Playground in the console, or @firebase/rules-unit-testing).

Who: **officer** = signed in with an officer session (a valid `officerKeys` entry), **other** = signed in without one,
**anon** = not signed in. `ok` = a normal valid document for that collection.

## requests (sign-up)

Valid sign-up: id `signup_123456789012345678_aldor_1790000000`, fields type `signup`, eventId `123456789012345678`,
character `Aldor`, class `PRIEST`, spec `Holy`, action `signup`, clickedAt 1790000000, status `new`, createdAt a number,
uid = own uid.

| Who | Operation | Document | Expected |
|---|---|---|---|
| officer | create | the valid sign-up | allow |
| officer | create | same id again (duplicate) | deny (PERMISSION_DENIED) |
| officer | create | action `tentative`, `absence`, `absent` | allow |
| officer | create | action `maybe` | deny |
| officer | create | character `Élodie Marie` (accent, inner space), id `signup_<event>_c3a96c6f..._<time>` | allow |
| officer | create | character `Bad/Name`, `Bad-Name`, `Bad|Name`, ` Lead`, `Trail `, `Two  Spaces`, name with a newline | deny |
| officer | create | spec `-` | allow |
| officer | create | spec of 21 characters | deny |
| officer | create | id with a `/` or upper case or accent in it | deny |
| officer | create | id longer than 160 | deny |
| officer | create | eventId in the document differs from the one in the id | deny |
| officer | create | clickedAt in the document differs from the one in the id | deny |
| officer | create | eventId `12345` (too short) or with letters | deny |
| officer | create | clickedAt 1790000000.5, a string, 1000, or a day+ in the future | deny |
| officer | create | status `done` | deny |
| officer | create | uid of another user | deny |
| officer | create | extra key (`gid`, `by`), or a missing key | deny |
| officer | create | class `DEATHKNIGHT` | deny |
| officer | create | existing type `create_event` document | allow (old rule unchanged) |
| other, anon | create | the valid sign-up | deny |
| officer | get | any request | allow |
| officer | list, update, delete | any request | deny |

## armory

Valid: id `aldor`, name `Aldor`, class `PRIEST`, level 60, race `Human`, ilvl 55, items `{ "1": "item:1234:0" }`,
profs `[ {id, rank, max} ]`, reportedAt / confirmedAt / storedAt / uploadedAt in range, source `self`, addonVersion `1.2.3`,
uploaderUid = own uid.

| Who | Operation | Document | Expected |
|---|---|---|---|
| anon | get, list | any | allow |
| officer | create, update | the valid document | allow |
| officer | create | class `` (empty) | allow |
| officer | create | id with upper case, `/` or length 1 | deny |
| officer | create | items with slot `4` or `19` (not an equipment slot) | deny |
| officer | create | items with 18 entries, or a value that is not `item:...` | deny |
| officer | create | items as a list or string | deny |
| officer | create | level 101, ilvl 1001, profs with 7 entries | deny |
| officer | create | source `other`, uploaderUid of another user | deny |
| officer | create | extra key (`notes`), or a missing key | deny |
| officer | delete | existing document | allow |
| other, anon | create, update, delete | any | deny |

## loot

Valid: id `loot_aldor_1790000000_1`, recordId `Aldor-1790000000-1`, rev 1, t, winner `Aldor`, owner `Bori`,
uploadedAt, uploaderUid = own uid, optional fields within their caps.

| Who | Operation | Document | Expected |
|---|---|---|---|
| anon | get, list | any | allow |
| officer | create | the valid record | allow |
| officer | update | same id with rev 2 (stored rev 1) | allow |
| officer | update | same id with rev 1 (equal) or lower | deny |
| officer | update | rev 2 but a different recordId | deny |
| officer | create | rev 0, 1001, or a string | deny |
| officer | create | winner `Bad/Name`, boss of 61 characters, response of 17 | deny |
| officer | create | method `auto`, rcode 6, replaced with 3 entries | deny |
| officer | create | extra key `votes` or `notes` | deny |
| officer | create | id `Loot_X` or `other_x` | deny |
| officer | delete | any | deny |
| other, anon | create, update | any | deny |

## attendance

Valid: id `att_1790000000_1`, at, kind `boss`, members list of 40 names or fewer, uploadedAt, uploaderUid = own uid.

| Who | Operation | Document | Expected |
|---|---|---|---|
| officer | create | the valid snapshot | allow |
| officer | create | members with 41 entries | deny |
| officer | create | kind `manual` | deny |
| officer | create | id with a `/` | deny |
| officer | get, list | any | allow |
| other, anon | get, list, create | any | deny |
| officer | update, delete | any | deny |

## Everything else

| Who | Operation | Document | Expected |
|---|---|---|---|
| officer, anon | read, write | `somethingelse/x` | deny |
