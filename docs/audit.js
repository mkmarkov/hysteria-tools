// Audit log: every change made on the site is recorded in Firestore audit/{id}, written in the same transaction
// or batch as the change itself, so a change and its entry are saved together or not at all. Shown on audit.html.
//
//   {at, who, uid, area, action, text, gid?, version?}
//   at      server time of the change               who   the officer's name (the label of their key)
//   area    roster | schedule | events | reminders | pictures | matching | bot | raids
//   action  short code (the op name, "create_event", …)   text  one-line summary with names, never Discord IDs or keys
//   version the roster version the change produced (roster entries; id "roster-v<version>")
// The Firestore rules make the log append-only and check who, uid and at, so an entry can't be forged or edited.
import { doc, collection, serverTimestamp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";

// "loot" is not an audit area: audit.html merges the loot council log (Firestore lootLog) in under that name
export const AREAS = ["roster", "schedule", "events", "reminders", "pictures", "matching", "bot", "raids", "loot"];

// the entry for a change; throws if the officer's name isn't known (then the change isn't saved either)
export function auditEntry(access, area, action, text, extra = {}) {
  const who = access && access.name();
  if (!who) throw new Error("Unlock editing with your officer key (or reload the page): the audit log needs your officer name");
  return {at: serverTimestamp(), who, uid: access.uid(), area, action: String(action).slice(0, 40),
    text: String(text).slice(0, 600), ...extra};
}
// where it goes: roster changes use "roster-v<new version>", everything else a new random id
export const auditRef = (db, id) => id ? doc(db, "audit", id) : doc(collection(db, "audit"));
