"""Save a local copy of the live roster (Firestore document rosters/main).

Usage:  python tools/backup_roster.py
Writes backups/roster-<date>-<time>-v<version>.json next to this repo's docs/ folder.
The file holds {"version", "updatedAt", "state"}. To restore, open the website, press F12
and run in the console:  rosterAdmin.importState(<the "state" object from the file>)
Uses only the public read access the website itself has; it never writes anything.
"""
import json
import pathlib
import re
import sys
import urllib.request
from datetime import datetime

ROOT = pathlib.Path(__file__).resolve().parent.parent
OUT = ROOT / "backups"


def read_config():
    # take projectId/apiKey from the website's own config so there is one source of truth
    text = (ROOT / "docs" / "firebase-config.js").read_text(encoding="utf-8")
    get = lambda k: re.search(k + r'\s*:\s*"([^"]+)"', text).group(1)
    return get("projectId"), get("apiKey")


def plain(v):
    """Firestore REST typed value -> plain JSON value."""
    if "mapValue" in v:
        return {k: plain(x) for k, x in v["mapValue"].get("fields", {}).items()}
    if "arrayValue" in v:
        return [plain(x) for x in v["arrayValue"].get("values", [])]
    if "integerValue" in v:
        return int(v["integerValue"])
    if "doubleValue" in v:
        return v["doubleValue"]
    if "nullValue" in v:
        return None
    for k in ("stringValue", "booleanValue", "timestampValue"):
        if k in v:
            return v[k]
    raise ValueError(f"Unexpected Firestore value: {v}")


def main():
    project, key = read_config()
    url = (f"https://firestore.googleapis.com/v1/projects/{project}"
           f"/databases/(default)/documents/rosters/main?key={key}")
    with urllib.request.urlopen(url, timeout=30) as r:
        doc = json.load(r)
    data = {k: plain(v) for k, v in doc["fields"].items()}
    state = data["state"]
    out = {"version": data["version"], "updatedAt": data.get("updatedAt"), "state": state}
    OUT.mkdir(exist_ok=True)
    name = f"roster-{datetime.now():%Y%m%d-%H%M%S}-v{data['version']}.json"
    (OUT / name).write_text(json.dumps(out, ensure_ascii=False, indent=1), encoding="utf-8")
    slots = sum(len(g["slots"]) for g in state["groups"])
    print(f"Saved backups/{name}: version {data['version']}, {len(state['players'])} players, "
          f"{len(state['groups'])} groups, {slots} group slots")


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")
    main()
