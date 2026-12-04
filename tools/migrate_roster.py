"""One-time conversion of the roster (rosters/main) from the old spreadsheet player list to guild characters.

Every group member becomes the guild character it matches (same class, by full name, then first name, then
Discord name; when several fit, the only level-60 one). Members that match nothing, or more than one character,
stay in their group as an "old name" entry that officers link to a character on the site. Raid leaders,
specs, bench and schedules are kept. See docs/ops.js for the new format.

    python tools/migrate_roster.py --input backups/roster-....json          # dry run on a local backup
    D:\\Work\\hysteria-bot\\.venv\\Scripts\\python tools/migrate_roster.py --env-file D:\\Work\\hysteria-bot\\.env
                                                   # dry run on the live roster
    ... --write --expect-version N                 # convert the live roster (must still be version N)

A dry run prints the summary and writes the full list to backups/ (git-ignored). --write converts in one
transaction: version + 1, and the old state goes to rosters/main/backups like every other change.
"""
import argparse
import datetime
import json
import os
import pathlib
import sys

from publish_guild import ADDON, build, firestore_client, fold, words

ROOT = pathlib.Path(__file__).resolve().parent.parent
BACKUPS = 50
SCHEMA = 2


def find_char(name, cls, chars):
    """(character or None, how, candidates)"""
    f = fold(name)
    parts = [w for w in words(name) if len(w) >= 3]
    pool = [c for c in chars if cls in ("Unknown", c["c"])]
    steps = [
        ("full name", [c for c in pool if fold(c["n"]) == f]),
        ("first name", [c for c in pool if fold(c["n"]).split(" ")[0] in ([f] + parts)]),
        ("Discord name", [c for c in pool if c.get("d") and (f in words(c["d"]) or set(parts) & set(words(c["d"])))]),
    ]
    for how, hits in steps:
        if len(hits) == 1:
            return hits[0], how, hits
        if len(hits) > 1:
            top = [c for c in hits if c["l"] >= 60]
            if len(top) == 1:
                return top[0], how + ", the only level 60", hits
            return None, "several fit: " + ", ".join(c["n"] for c in hits), hits
    other = [c for c in chars if fold(c["n"]) == f or fold(c["n"]).split(" ")[0] == f]
    if other:
        return None, "only with another class: " + ", ".join(f'{c["n"]} ({c["c"]})' for c in other), []
    return None, "no guild character", []


def convert(old, chars):
    """(new state, report lines, counts)"""
    if "players" not in old:
        sys.exit("This roster is already in the new format.")
    players = {p["id"]: p for p in old["players"]}
    used, lines, counts = {}, [], {"linked": 0, "flagged": 0}
    st = {"nextId": old["nextId"], "groups": [], "specs": {}}
    for g in old["groups"]:
        ng = {k: v for k, v in g.items() if k not in ("slots", "leader")}
        ng["slots"], ng["leader"] = [], None
        lines.append(f"\n## {g['name']}")
        for s in g["slots"]:
            p = players.get(s["pid"])
            c = next((c for c in (p or {}).get("chars", []) if c["id"] == s["cid"]), None)
            if not p or not c:
                lines.append(f"  (dropped: slot {s['id']} points at no player)")
                continue
            hit, how, _ = find_char(p["name"], c["cls"], chars)
            if hit and hit["n"] in used:
                how = f"{hit['n']} is already in {used[hit['n']]}"
                hit = None
            ns = {"id": s["id"]}
            if hit:
                used[hit["n"]] = g["name"]
                cls = hit["c"]
                spec = s["spec"] if c["cls"] == cls else None
                ns.update(char=hit["n"], cls=cls, spec=spec or SPEC_DEFAULT[cls])
                st["specs"][hit["n"]] = ns["spec"]
                counts["linked"] += 1
                lines.append(f"  {p['name']:24} {c['cls']:8} -> {hit['n']} (level {hit['l']}, {hit['r']}; {how})")
            else:
                ns.update(old=p["name"], cls=c["cls"], spec=s["spec"])
                counts["flagged"] += 1
                lines.append(f"  {p['name']:24} {c['cls']:8} -> FLAGGED ({how})")
            if s.get("bench"):
                ns["bench"] = True
            ng["slots"].append(ns)
            if g.get("leader") and g["leader"] == s["pid"] and not ng["leader"]:
                ng["leader"] = ns.get("char") or ns["old"]
                lines[-1] += "  [raid leader]"
        st["groups"].append(ng)
    return st, lines, counts


SPEC_DEFAULT = {"Warrior": "Fury", "Warlock": "Destruction", "Mage": "Frost", "Priest": "Holy", "Druid": "Restoration",
                "Shaman": "Restoration", "Paladin": "Holy", "Rogue": "Combat", "Hunter": "Marksmanship", "Unknown": "Unknown"}


def main():
    sys.stdout.reconfigure(encoding="utf-8")
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--addon", default=ADDON, help="the Hysteria addon folder (has data/guild_roster.json)")
    ap.add_argument("--input", help="convert this local backup file instead of the live roster (dry run only)")
    ap.add_argument("--sa", help="Firebase service-account JSON")
    ap.add_argument("--env-file", help=".env file with FIREBASE_CREDENTIALS")
    ap.add_argument("--write", action="store_true", help="convert the live roster")
    ap.add_argument("--expect-version", type=int, help="with --write: the version the dry run showed")
    ap.add_argument("--out", help="also save the converted state to this file")
    a = ap.parse_args()

    chars = build(a.addon)[0]["chars"]
    if a.input:
        if a.write:
            sys.exit("--write converts the live roster; leave out --input")
        cur = json.loads(pathlib.Path(a.input).read_text(encoding="utf-8"))
    else:
        db = firestore_client(a)
        cur = db.document("rosters/main").get().to_dict()
    state, lines, counts = convert(cur["state"], chars)

    stamp = datetime.datetime.now().strftime("%Y%m%d-%H%M%S")
    report = ROOT / "backups" / f"migration-v{cur['version']}-{stamp}.txt"
    report.parent.mkdir(exist_ok=True)
    report.write_text(f"Roster v{cur['version']}: {counts['linked']} linked, {counts['flagged']} flagged\n"
                      + "\n".join(lines) + "\n", encoding="utf-8")
    print(f"Roster v{cur['version']}: {counts['linked']} members linked to guild characters, "
          f"{counts['flagged']} flagged for linking on the site")
    print("Full list:", report)
    if a.out:
        pathlib.Path(a.out).write_text(json.dumps({"version": cur["version"] + 1, "schema": SCHEMA, "state": state},
                                                  ensure_ascii=False), encoding="utf-8")
        print("Saved", a.out)
    if not a.write:
        print("Dry run: nothing written. Convert with --write --expect-version", cur["version"])
        return
    if a.expect_version != cur["version"]:
        sys.exit(f"The roster is at version {cur['version']}, not {a.expect_version}: run the dry run again.")

    from firebase_admin import firestore
    ref = db.document("rosters/main")

    @firestore.transactional
    def run(tx):
        snap = ref.get(transaction=tx).to_dict()
        if snap["version"] != a.expect_version or "players" not in snap["state"]:
            sys.exit("The roster changed since the dry run: run it again.")
        new_state = convert(snap["state"], chars)[0]
        tx.set(ref, {"version": snap["version"] + 1, "schema": SCHEMA, "state": new_state,
                     "updatedAt": firestore.SERVER_TIMESTAMP})
        tx.set(db.document(f"rosters/main/backups/{snap['version'] % BACKUPS}"),
               {"version": snap["version"], "state": snap["state"], "savedAt": firestore.SERVER_TIMESTAMP})
        return snap["version"] + 1

    print("Converted: the roster is now version", run(db.transaction()))


if __name__ == "__main__":
    main()
