"""Manage the officer keys that unlock editing on the roster site.

Each officer gets their own key. A key is stored as the id of a document in Firestore officerKeys/{key}
(never readable from the website); the Firestore rules let a browser become an editor only by presenting
an existing key. Revoking a key (deleting its document) locks out every browser that used it.

Needs a Firebase service-account JSON (Firebase console → Project settings → Service accounts):
    python tools/officer_keys.py --sa <service-account.json> list
    python tools/officer_keys.py --sa <service-account.json> add "Name" ["Name 2" ...]
    python tools/officer_keys.py --sa <service-account.json> revoke "Name"
New keys are appended to officer-keys.txt next to this repo (git-ignored) so you can hand them out.
Requires: pip install firebase-admin
"""
import argparse
import pathlib
import secrets
import sys
from datetime import datetime

import firebase_admin
from firebase_admin import credentials, firestore

ROOT = pathlib.Path(__file__).resolve().parent.parent
KEYFILE = ROOT / "officer-keys.txt"


def new_key():
    # 144 random bits, URL-safe (valid as a Firestore document id), easy to copy
    return "HYS-" + secrets.token_urlsafe(18)


def main():
    sys.stdout.reconfigure(encoding="utf-8")
    ap = argparse.ArgumentParser()
    ap.add_argument("--sa", required=True, help="Firebase service-account JSON")
    ap.add_argument("cmd", choices=["list", "add", "revoke"])
    ap.add_argument("names", nargs="*")
    a = ap.parse_args()
    firebase_admin.initialize_app(credentials.Certificate(a.sa))
    col = firestore.client().collection("officerKeys")
    docs = {d.id: d.to_dict() for d in col.stream()}

    if a.cmd == "list":
        for k, d in sorted(docs.items(), key=lambda kv: kv[1].get("label", "")):
            print(f"{d.get('label', '?'):30} created {d.get('createdAt', '?')}  …{k[-4:]}")
        print(f"{len(docs)} key(s)")
    elif a.cmd == "add":
        if not a.names:
            sys.exit("Give at least one name")
        lines = []
        for name in a.names:
            k = new_key()
            col.document(k).set({"label": name, "createdAt": datetime.now().isoformat(timespec="seconds")})
            lines.append(f"{name}\t{k}")
        with KEYFILE.open("a", encoding="utf-8") as f:
            f.write("".join(l + "\n" for l in lines))
        print(f"Added {len(lines)} key(s); saved to {KEYFILE.name} (not printed here)")
    elif a.cmd == "revoke":
        hit = [k for k, d in docs.items() if d.get("label") in a.names]
        for k in hit:
            col.document(k).delete()
        print(f"Revoked {len(hit)} key(s) for: {', '.join(a.names)}")


if __name__ == "__main__":
    main()
