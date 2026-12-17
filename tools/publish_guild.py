"""Publish the guild's characters to Firestore guild/roster, for the roster site's Players list.

Run it after each guild sync (in game `/hys export`, `/reload`, then the Hysteria addon's tools/align.py and
tools/publish_matching.py). It reads the addon's two exports:
  data/guild_roster.json   every character: name, class, level, rank, notes
  data/matching.json       character -> Discord name (only "matched" and "identified" count, as in the bot)

The document is public (anyone with the roster link can read it), so it holds only:
  n name, c class, l level, r rank, m main (Alt-rank characters only), d Discord display name (if matched),
  k 1 when the link is firm (matching status "matched" or "identified" AND confidence "high"; medium-confidence
  matches get d but not k; officer links and overrides come through as high).
Never the notes themselves, Discord IDs, match reasons or who exported.

An Alt-rank character's main is read from its officer note: the note names the main character, either in full
("Alt of Vex Malice", "Vex Malice") or by first name if that is unambiguous ("Vex alt").
If the officer note names none, the public note is read the same way (only the resulting name is published).
Without a usable note, a confirmed alt (k) takes as its main the one non-Alt character with a confirmed link to the
same Discord name; none or several means no main.

Needs firebase-admin and a Firebase service-account file (the hysteria-bot project has both):
    D:\\Work\\hysteria-bot\\.venv\\Scripts\\python tools/publish_guild.py --env-file D:\\Work\\hysteria-bot\\.env
    ... --dry-run [--out guild.json]     check (and save a local copy) without writing
The credentials come from --sa, or FIREBASE_CREDENTIALS in the environment or in --env-file.
"""
import argparse
import json
import os
import re
import sys
import time
import unicodedata

ADDON = r"D:\Games\World of Warcraft\_forever_\Interface\AddOns\Hysteria"
MATCHED = ("matched", "identified")
CLASSES = {"WARRIOR", "WARLOCK", "MAGE", "PRIEST", "DRUID", "SHAMAN", "PALADIN", "ROGUE", "HUNTER"}
MAX_BYTES = 900_000  # Firestore's document limit is 1 MiB
# words in an officer note that never name the main
STOP = {"alt", "alts", "of", "na", "main", "mains", "the", "on", "for", "char", "is", "my", "alter", "alterego",
        "ot", "twink", "and", "or", "healer", "heal", "tank", "dps", "holy", "shadow", "prot", "resto", "feral",
        "warrior", "warlock", "mage", "priest", "druid", "shaman", "paladin", "rogue", "hunter", "hunt", "pala", "lock"}


def fold(s):
    s = unicodedata.normalize("NFKD", str(s or "")).casefold()
    return "".join(ch for ch in s if not unicodedata.combining(ch)).strip()


def words(s):
    return re.findall(r"[^\W\d_]+", fold(s))


def credentials_path(args):
    if args.sa:
        return args.sa
    if os.environ.get("FIREBASE_CREDENTIALS"):
        return os.environ["FIREBASE_CREDENTIALS"]
    if args.env_file:
        with open(args.env_file, encoding="utf-8") as f:
            for line in f:
                m = re.match(r"\s*FIREBASE_CREDENTIALS\s*=\s*(.*?)\s*$", line)
                if m:
                    value = m.group(1).strip().strip('"').strip("'")
                    if value and not os.path.isabs(value):
                        value = os.path.join(os.path.dirname(os.path.abspath(args.env_file)), value)
                    return value
    return None


def firestore_client(args):
    path = credentials_path(args)
    if not path:
        sys.exit("No service-account file: pass --sa, or --env-file with FIREBASE_CREDENTIALS")
    import firebase_admin
    from firebase_admin import credentials, firestore
    firebase_admin.initialize_app(credentials.Certificate(path))
    return firestore.client()


def resolve_main(note, me, by_full, by_first, rank_of):
    """The character an officer note names, or None. A full name wins; else a first name that only one
    character has (characters that are not alts themselves first)."""
    w = words(note)
    for i in range(len(w) - 1):
        hit = by_full.get(w[i] + " " + w[i + 1])
        if hit and hit != me:
            return hit
    for x in w:
        if x in STOP or len(x) < 3:
            continue
        hits = [n for n in by_first.get(x, []) if n != me]
        mains = [n for n in hits if rank_of[n] != "Alt"]
        pick = mains or hits
        if len(pick) == 1:
            return pick[0]
    return None


def build(addon):
    """The guild/roster document (without publishedAt) and a report for the console."""
    with open(os.path.join(addon, "data", "guild_roster.json"), encoding="utf-8") as f:
        roster = json.load(f)
    try:
        with open(os.path.join(addon, "data", "matching.json"), encoding="utf-8") as f:
            matching = json.load(f)
    except FileNotFoundError:
        matching = {"chars": []}
    return build_doc(roster, matching)


def build_doc(roster, matching):
    """Pure part of build: (guild_roster dict, matching dict) -> (document, report)."""
    members = roster["members"]
    discord = {fold(c["char"]): c["discordName"] for c in matching.get("chars", [])
               if c.get("status") in MATCHED and c.get("discordName")}
    # a firm link (k): matched or identified, with high confidence
    confirmed = {fold(c["char"]): c["discordName"] for c in matching.get("chars", [])
                 if c.get("status") in MATCHED and c.get("confidence") == "high" and c.get("discordName")}
    by_full = {fold(m["name"]): m["name"] for m in members}
    by_first, rank_of = {}, {m["name"]: m["rank"] for m in members}
    for m in members:
        by_first.setdefault(fold(m["name"]).split(" ")[0], []).append(m["name"])
    # confirmed non-Alt characters per Discord name: the possible mains for an alt without a note
    mains_of = {}
    for m in members:
        d = confirmed.get(fold(m["name"]))
        if d and m.get("rank") != "Alt":
            mains_of.setdefault(fold(d), []).append(m["name"])

    chars, alts, unresolved, by_note, by_link = [], 0, [], 0, 0
    for m in sorted(members, key=lambda m: fold(m["name"])):
        cls = str(m.get("class") or "").upper()
        c = {"n": m["name"], "c": cls.capitalize() if cls in CLASSES else "Unknown",
             "l": int(m.get("level") or 0), "r": m.get("rank") or ""}
        k = confirmed.get(fold(m["name"]))
        if m.get("rank") == "Alt":
            alts += 1
            main = (resolve_main(m.get("officer_note") or "", m["name"], by_full, by_first, rank_of)
                    or resolve_main(m.get("public_note") or "", m["name"], by_full, by_first, rank_of))
            if main:
                by_note += 1
            elif k:
                hits = [n for n in mains_of.get(fold(k), []) if n != m["name"]]
                if len(hits) == 1:
                    main = hits[0]
                    by_link += 1
            if main:
                c["m"] = main
            else:
                unresolved.append(m["name"])
        d = discord.get(fold(m["name"]))
        if d:
            c["d"] = d
        if k:
            c["k"] = 1
        chars.append(c)

    doc = {"guild": roster.get("guild", ""), "exportedAt": int(roster["exported_at"]) * 1000,
           "matchedAt": int(matching.get("updatedAt") or 0), "chars": chars}
    stale = matching.get("rosterExportedAt") and int(matching["rosterExportedAt"]) != doc["exportedAt"]
    report = {"chars": len(chars), "with Discord name": sum(1 for c in chars if "d" in c),
              "confirmed links": sum(1 for c in chars if "k" in c),
              "level 60": sum(1 for c in chars if c["l"] >= 60), "alts": alts,
              "alts resolved by note": by_note, "alts resolved by Discord link": by_link,
              "alts unresolved": len(unresolved), "unresolved": unresolved,
              "matching is from an older export": bool(stale)}
    return doc, report


def check_public(doc):
    text = json.dumps(doc, ensure_ascii=False)
    if re.search(r"\b\d{17,20}\b", text):
        sys.exit("Refusing to publish: something in the document looks like a Discord ID.")
    size = len(text.encode("utf-8"))
    if size > MAX_BYTES:
        sys.exit("The document is too big for Firestore (%d bytes)." % size)
    return size


def main():
    sys.stdout.reconfigure(encoding="utf-8")
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--addon", default=ADDON, help="the Hysteria addon folder (has data/guild_roster.json)")
    ap.add_argument("--sa", help="Firebase service-account JSON")
    ap.add_argument("--env-file", help=".env file with FIREBASE_CREDENTIALS")
    ap.add_argument("--dry-run", action="store_true", help="check without writing to Firestore")
    ap.add_argument("--out", help="also save the document to this file")
    a = ap.parse_args()

    doc, report = build(a.addon)
    doc["publishedAt"] = int(time.time() * 1000)
    size = check_public(doc)
    unresolved = report.pop("unresolved")
    for k, v in report.items():
        print(f"{k:34} {v}")
    print(f"{'document size':34} {size // 1024} KB")
    if unresolved:
        print(f"Alt-rank characters with no main (no note, no unique Discord link) ({len(unresolved)}): " + ", ".join(unresolved))
    if report["matching is from an older export"]:
        print("Note: data/matching.json was made from an older /hys export; run tools/align.py first for fresh Discord names.")
    if a.out:
        with open(a.out, "w", encoding="utf-8") as f:
            json.dump(doc, f, ensure_ascii=False)
        print("Saved", a.out)
    if a.dry_run:
        print("Dry run: nothing written.")
        return
    firestore_client(a).document("guild/roster").set(doc)
    print("Published guild/roster.")


if __name__ == "__main__":
    main()
