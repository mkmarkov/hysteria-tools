// Officer edit mode, shared by the roster (index.html) and the bot settings page (bot.html).
//
// Each officer has a personal key (tools/officer_keys.py). The keys exist only as Firestore document ids
// in officerKeys/{key}, which no browser can read. To unlock, a browser signs in anonymously (no account,
// no password) and writes officerSessions/{its uid} = {key}; the Firestore rules accept that only if the
// key exists, and from then on accept this browser's edits for as long as the key exists. Firebase keeps
// the anonymous sign-in in the browser's storage, so an officer enters the key once per browser.
import { getAuth, onAuthStateChanged, signInAnonymously, signOut } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import { doc, getDoc, setDoc, deleteDoc, serverTimestamp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";

export function officerAccess(app, db) {
  const auth = getAuth(app);
  const sessionRef = u => doc(db, "officerSessions", u.uid);
  // the rules let a browser read its own session only while its key is still valid
  const check = async u => {
    if (!u) return false;
    try { return (await getDoc(sessionRef(u))).exists(); } catch (e) { return false; }
  };
  return {
    // the signed-in browser's id (requests the bot runs are tagged with it), or null
    uid() { return auth.currentUser ? auth.currentUser.uid : null; },
    // cb(true|false) now and whenever the sign-in changes
    watch(cb) { onAuthStateChanged(auth, async u => cb(await check(u))); },
    // throws {code:"wrong-key"} for an unknown key, {code:"not-set-up"} if Anonymous sign-in is off
    async unlock(key) {
      key = String(key || "").trim();
      if (key.length < 20) throw Object.assign(new Error("Wrong officer key"), {code: "wrong-key"});
      let u = auth.currentUser;
      if (!u) {
        try { u = (await signInAnonymously(auth)).user; }
        catch (e) { throw Object.assign(new Error("Officer unlock isn't set up yet"), {code: "not-set-up", cause: e}); }
      }
      try { await setDoc(sessionRef(u), {key, at: serverTimestamp()}); }
      catch (e) {
        if (e.code === "permission-denied") throw Object.assign(new Error("Wrong officer key"), {code: "wrong-key"});
        throw e;
      }
    },
    async lock() {
      const u = auth.currentUser;
      if (!u) return;
      try { await deleteDoc(sessionRef(u)); } catch (e) { /* signing out is enough */ }
      await signOut(auth);
    },
  };
}
