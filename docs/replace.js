// "Needs replacement": officers mark a member of a raid group they want to replace (roster and group pages).
//
// Only unlocked officers may see a mark, so it is NOT part of the roster: rosters/main and its backups can be read by
// anyone. Each mark is its own document, replaceMarks/{character, lower case} = {char, gid, by, at}, which the Firestore
// rules open to officers only. Clearing a mark deletes the document. A mark counts only in the group it was set in, so it
// goes quiet when the member moves or leaves. Never put marks into anything meant for sharing (the "copy as text" buttons).
// Each change is saved in one batch with its audit entry, and apart from the roster's own transaction: if marks can't be
// saved (rules not published yet), roster edits still work.
import { doc, collection, onSnapshot, writeBatch, serverTimestamp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";
import { auditEntry, auditRef } from "./audit.js";

// old-list names can hold any character, a document id can't hold "/"
export const markKey = name => encodeURIComponent(String(name).trim().toLowerCase());

// onChange() runs whenever the marks (or whether they can be read) change
export function replaceMarks(onChange) {
  let marks = null, stop = null, local = false; // marks: null = not an officer, or not allowed to read them
  const saving = new Set();
  const close = () => { if (stop) stop(); stop = null; local = false; marks = null; };
  const get = (gid, name) => {
    const m = marks && marks.get(markKey(name));
    return m && m.gid === gid ? m : null;
  };
  return {
    // start reading for an unlocked officer; close() again when they lock
    open(db) {
      close();
      stop = onSnapshot(collection(db, "replaceMarks"), snap => {
        marks = new Map(snap.docs.map(d => [d.id, d.data({serverTimestamps: "estimate"})]));
        onChange();
      }, () => { marks = null; onChange(); }); // refused: the feature stays hidden
    },
    // local preview / local test: marks live on this page only
    openLocal() { close(); local = true; marks = new Map(); },
    close,
    // can marks be shown and changed right now?
    ready: () => marks !== null,
    get,
    count: (gid, names) => names.filter(n => get(gid, n)).length,
    // mark or clear a member. m = {name, cls, gid, group}. Returns the audit text, or null if nothing was done
    async set(db, access, m, on) {
      const key = markKey(m.name);
      if (!marks || saving.has(key) || !!get(m.gid, m.name) === on) return null;
      const who = `${m.name} (${m.cls === "Unknown" ? "?" : m.cls}) in ${m.group}`;
      const text = on ? `Marked ${who} as needs replacement` : `Cleared "needs replacement" of ${who}`;
      if (local) {
        if (on) marks.set(key, {char: m.name, gid: m.gid, at: {toDate: () => new Date()}}); else marks.delete(key);
        onChange();
        return text;
      }
      saving.add(key);
      try {
        const b = writeBatch(db), ref = doc(db, "replaceMarks", key);
        if (on) b.set(ref, {char: m.name, gid: m.gid, by: access.uid(), at: serverTimestamp()});
        else b.delete(ref);
        b.set(auditRef(db), auditEntry(access, "roster", on ? "mark_replace" : "clear_replace", text, {gid: m.gid}));
        await b.commit();
        return text;
      } finally { saving.delete(key); }
    },
  };
}

// the hover text of a mark
export function markTip(m) {
  const at = m.at && m.at.toDate ? m.at.toDate().toLocaleDateString("en-GB", {day: "numeric", month: "short"}) : "";
  return "Needs replacement" + (at ? `, marked ${at}` : "") + " (only officers see this)";
}
