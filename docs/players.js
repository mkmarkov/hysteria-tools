// The player list (Firestore guild/roster): officers update it from the guild addon's /hys json, and ask the bot to
// sync its Discord names. Used by the group dashboard (group.html) and the matching page (matching.html).
//
// Update: builds guild/roster the way tools/publish_guild.py does (n c l r, m for Alt-rank characters), in the browser,
// so the officer notes never leave it. Discord names (d) and firm links (k) are kept from the current list for
// characters still in the guild. An Alt's main: its officer note, then its public note, then the one non-Alt
// character with the same firm Discord link, else the main it already had.
// Sync: a guild_sync request; the bot (hysteria-bot guildsync.py) matches the list to the Discord server with the
// addon's tools/align.py and writes d / k and the matching page's document.
import { doc, collection, writeBatch, onSnapshot } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";
import { auditEntry, auditRef } from "./audit.js";

const fold = s => String(s || "").normalize("NFKD").replace(/[̀-ͯ]/g, "").toLowerCase();
const nkey = n => fold(n).trim();
const words = s => fold(s).match(/\p{L}+/gu) || [];
export const fmtDay = ms => new Date(ms).toLocaleString(undefined, {day: "numeric", month: "short", hour: "2-digit", minute: "2-digit"});

const MAIN_STOP = new Set(("alt alts of na main mains the on for char is my alter alterego ot twink and or healer heal tank dps holy " +
  "shadow prot resto feral warrior warlock mage priest druid shaman paladin rogue hunter hunt pala lock").split(" "));
const GUILD_CLASSES = new Set(["WARRIOR", "WARLOCK", "MAGE", "PRIEST", "DRUID", "SHAMAN", "PALADIN", "ROGUE", "HUNTER"]);

function resolveMain(note, me, byFull, byFirst, rankOf) {
  const w = words(note);
  for (let i = 0; i < w.length - 1; i++) { const hit = byFull.get(w[i] + " " + w[i + 1]); if (hit && hit !== me) return hit; }
  for (const x of w) {
    if (MAIN_STOP.has(x) || x.length < 3) continue;
    const hits = (byFirst.get(x) || []).filter(n => n !== me), mains = hits.filter(n => rankOf.get(n) !== "Alt");
    const pick = mains.length ? mains : hits;
    if (pick.length === 1) return pick[0];
  }
  return null;
}

export function parseExport(text) {
  let j;
  try { j = JSON.parse(String(text).trim()); } catch (e) { throw new Error("That isn't the /hys json text (" + e.message + ")."); }
  if (!j || j.source !== "wow-guild" || !Array.isArray(j.members)) throw new Error("That isn't the /hys json text: it has no guild members.");
  const members = j.members.filter(m => m && typeof m.name === "string" && m.name.trim()).map(m => ({...m, name: m.name.trim()}));
  if (!members.length) throw new Error("The export has no members.");
  if (!(Number(j.exported_at) > 0)) throw new Error("The export has no time: run /hys export again.");
  return {...j, members};
}

// {doc: the new guild/roster, rep: what changes, errors (don't save), warnings}
export function buildPlayers(exp, prev) {
  prev = prev || {};
  const members = exp.members, prevChars = prev.chars || [];
  const prevBy = new Map(prevChars.map(c => [nkey(c.n), c]));
  const byFull = new Map(members.map(m => [nkey(m.name), m.name])), byFirst = new Map();
  const rankOf = new Map(members.map(m => [m.name, String(m.rank || "")]));
  for (const m of members) { const f = nkey(m.name).split(" ")[0]; byFirst.set(f, [...(byFirst.get(f) || []), m.name]); }
  const firm = n => { const p = prevBy.get(nkey(n)); return p && p.k && p.d ? p.d : null; };
  const mainsOf = new Map();
  for (const m of members) { const d = firm(m.name); if (d && m.rank !== "Alt") mainsOf.set(fold(d), [...(mainsOf.get(fold(d)) || []), m.name]); }
  const rep = {joined: [], left: [], levels: 0, ranks: 0, alts: 0, byNote: 0, byLink: 0, kept: 0, unresolved: [], discord: 0};
  const chars = [];
  for (const m of [...members].sort((a, b) => nkey(a.name) < nkey(b.name) ? -1 : nkey(a.name) > nkey(b.name) ? 1 : 0)) {
    const cls = String(m.class || "").toUpperCase(), p = prevBy.get(nkey(m.name));
    const c = {n: m.name, c: GUILD_CLASSES.has(cls) ? cls[0] + cls.slice(1).toLowerCase() : "Unknown", l: parseInt(m.level, 10) || 0, r: String(m.rank || "")};
    if (!p) rep.joined.push(m.name);
    else { if ((p.l || 0) !== c.l) rep.levels++; if ((p.r || "") !== c.r) rep.ranks++; }
    if (c.r === "Alt") {
      rep.alts++;
      let main = resolveMain(m.officer_note, m.name, byFull, byFirst, rankOf) || resolveMain(m.public_note, m.name, byFull, byFirst, rankOf);
      if (main) rep.byNote++;
      else {
        const d = firm(m.name), hits = d ? (mainsOf.get(fold(d)) || []).filter(n => n !== m.name) : [];
        if (hits.length === 1) { main = hits[0]; rep.byLink++; }
      }
      if (!main && p && p.m && byFull.has(nkey(p.m)) && byFull.get(nkey(p.m)) !== m.name) { main = byFull.get(nkey(p.m)); rep.kept++; }
      if (main) c.m = main; else rep.unresolved.push(m.name);
    }
    if (p && p.d) { c.d = p.d; rep.discord++; }
    if (p && p.k) c.k = 1;
    chars.push(c);
  }
  const now = new Set(members.map(m => nkey(m.name)));
  for (const c of prevChars) if (!now.has(nkey(c.n))) rep.left.push(c.n);
  const out = {guild: String(exp.guild || prev.guild || ""), exportedAt: Math.round(Number(exp.exported_at) * 1000),
    matchedAt: Number(prev.matchedAt) || 0, chars, publishedAt: Date.now()};
  const json = JSON.stringify(out), errors = [], warnings = [];
  if (/\b\d{17,20}\b/.test(json)) errors.push("Something in it looks like a Discord ID, so it isn't saved.");
  if (new TextEncoder().encode(json).length > 900000) errors.push("The list is too big for one Firestore document.");
  if (prev.guild && exp.guild && prev.guild !== exp.guild) errors.push(`The export is from "${exp.guild}", but the player list is "${prev.guild}".`);
  if (Number(exp.total) > members.length) warnings.push(`The export has ${members.length} of ${exp.total} members: in game, tick "Show offline members" and run /hys export again.`);
  if (prevChars.length && chars.length < 0.8 * prevChars.length) warnings.push(`${chars.length} characters, the list now has ${prevChars.length}: was the scan complete?`);
  if (prev.exportedAt && out.exportedAt <= prev.exportedAt) warnings.push(`This export isn't newer than the one the list was made from (${fmtDay(prev.exportedAt)}).`);
  if (rep.alts && !members.some(m => m.officer_note)) warnings.push("The export has no officer notes (they're only visible to some ranks), so alts' mains come from public notes, Discord links or the current list.");
  return {doc: out, rep, errors, warnings};
}

const denied = e => e && e.code === "permission-denied";
const why = e => denied(e) ? "not allowed (unlock as an officer; are the latest Firestore rules published?)" : (e && e.message) || String(e);

// the new list and its audit entry, saved together
export async function savePlayerList(db, access, data, text) {
  const b = writeBatch(db);
  b.set(doc(db, "guild", "roster"), data);
  b.set(auditRef(db), auditEntry(access, "roster", "players", text));
  await b.commit();
}

// a request to the bot (with its audit entry); resolves with the bot's result, rejects with its error
export async function askBot(db, access, fields, log) {
  const ref = doc(collection(db, "requests"));
  const b = writeBatch(db);
  b.set(ref, {...fields, status: "new", createdAt: Date.now() / 1000, uid: access.uid()});
  if (log) b.set(auditRef(db), auditEntry(access, log[0], fields.type, log[1], {gid: fields.gid}));
  await b.commit();
  return new Promise((resolve, reject) => {
    const stop = onSnapshot(ref, snap => {
      const r = snap.data(); if (!r) return;
      if (r.status === "error") { stop(); reject(new Error(r.error || "the bot reported an error")); }
      if (r.status === "done") { stop(); resolve(r.result || {}); }
    }, err => reject(err));
  });
}

// ---------- the dialog ----------
const CSS = `
.pl-dlg{background:var(--panel,#171a21);color:var(--text,#e6e6e6);border:1px solid var(--line,#2b303b);border-radius:12px;padding:0;width:min(760px,96vw);max-height:92vh}
.pl-dlg::backdrop{background:#000a}
.pl-wrap{display:flex;flex-direction:column;max-height:92vh}
.pl-head,.pl-foot{padding:12px 16px;display:flex;gap:10px;align-items:center;flex-wrap:wrap}
.pl-head{border-bottom:1px solid var(--line,#2b303b)}.pl-foot{border-top:1px solid var(--line,#2b303b)}
.pl-body{padding:10px 16px;overflow:auto;display:flex;flex-direction:column;gap:10px}
.pl-body textarea{width:100%;min-height:110px;resize:vertical;font:12px Consolas,monospace;background:var(--panel2,#1e222b);color:inherit;border:1px solid var(--line,#2b303b);border-radius:6px;padding:6px 8px}
.pl-small{font-size:12px;color:var(--muted,#8b93a3)}
.pl-banner{border:1px solid #6b2f2f;background:#2a1616;color:#f1b1ae;border-radius:8px;padding:8px 10px;font-size:13px}
.pl-banner.warn{border-color:#6b5230;background:#2a2114;color:var(--warn,#ffb35c)}
.pl-ok{font-size:12px;color:var(--ok,#5fbf77)}
.pl-sp{flex:1}
.pl-sync{border-top:1px solid var(--line,#2b303b);padding-top:10px;display:flex;flex-direction:column;gap:4px}
.pl-list{margin:4px 0 0;padding-left:18px;line-height:1.6}`;
function el(tag, attrs = {}, ...kids) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === "class") n.className = v;
    else if (k === "style") n.style.cssText = v;
    else if (k.startsWith("on")) n.addEventListener(k.slice(2), v);
    else if (v !== false && v != null) n.setAttribute(k, v === true ? "" : v);
  }
  for (const c of kids.flat(Infinity)) if (c != null && c !== false) n.append(c.nodeType ? c : document.createTextNode(c));
  return n;
}
let syncState = null;      // the last sync of this page: null, {busy}, {result} or {error}

// opts: guild() → the current guild/roster document; save(doc, auditText) → Promise of an optional toast text (throws if not saved);
// sync(fields, auditLog) → Promise of the bot's result; toast(msg, ok)
export function openPlayerList({guild, save, sync, toast}) {
  if (!document.getElementById("pl-css")) document.head.append(el("style", {id: "pl-css"}, CSS));
  let plan = null, timer = null;
  const text = el("textarea", {placeholder: "Paste the /hys json text here", spellcheck: "false"});
  const out = el("div"), syncBox = el("div", {class: "pl-sync"});
  const saveBtn = el("button", {class: "primary", disabled: true}, "Save player list");
  const dlg = el("dialog", {class: "pl-dlg"}, el("div", {class: "pl-wrap"},
    el("div", {class: "pl-head"}, el("b", {}, "Update the player list"), el("span", {class: "pl-sp"}),
      el("button", {onclick: () => dlg.close()}, "✕")),
    el("div", {class: "pl-body"},
      el("span", {class: "pl-small"}, "In game, with the guild addon: ", el("b", {}, "/hys export"), " and wait for \"saved … members\", then ",
        el("b", {}, "/hys json"), ". Click the text, press Ctrl+A, Ctrl+C, and paste it below. Only each character's name, class, level, " +
        "rank and an alt's main are saved (never the notes). Discord names stay as they are; new characters get theirs at the next Discord sync."),
      text, out, syncBox),
    el("div", {class: "pl-foot"}, el("span", {class: "pl-sp"}), el("button", {onclick: () => dlg.close()}, "Cancel"), saveBtn)));
  dlg.addEventListener("close", () => dlg.remove());

  function analyse() {
    plan = null; saveBtn.disabled = true;
    if (!text.value.trim()) { out.replaceChildren(); return; }
    let p;
    try { p = buildPlayers(parseExport(text.value), guild()); }
    catch (e) { out.replaceChildren(el("div", {class: "pl-banner"}, e.message)); return; }
    const r = p.rep, names = (list, n = 25) => list.slice(0, n).join(", ") + (list.length > n ? ` and ${list.length - n} more` : "");
    out.replaceChildren(el("div", {},
      p.errors.map(t => el("div", {class: "pl-banner"}, t)),
      p.warnings.map(t => el("div", {class: "pl-banner warn", style: "margin-top:6px"}, t)),
      el("ul", {class: "pl-small pl-list"},
        el("li", {}, el("b", {}, `${p.doc.chars.length} characters`), ` from the export of ${fmtDay(p.doc.exportedAt)}`,
          `: ${r.joined.length} new, ${r.left.length} no longer in the guild, ${r.levels} level and ${r.ranks} rank changes.`),
        r.joined.length ? el("li", {}, "New: " + names(r.joined)) : null,
        r.left.length ? el("li", {}, "Gone: " + names(r.left) + ". Anyone of them in a raid group stays there, just without guild details.") : null,
        el("li", {}, `${r.alts} alts: ${r.byNote} main from their notes, ${r.byLink} from their Discord link, ${r.kept} keep their current main, ${r.unresolved.length} without a main.`),
        el("li", {}, `${r.discord} characters keep their Discord name` + (r.joined.length ? "; new characters get theirs at the next Discord sync." : ".")))));
    if (!p.errors.length) { plan = p; saveBtn.disabled = false; }
  }
  text.addEventListener("input", () => { clearTimeout(timer); timer = setTimeout(analyse, 250); });

  saveBtn.addEventListener("click", async () => {
    if (!plan) return;
    // build again from the list as it is now, so Discord names a sync wrote while the dialog was open are kept
    let p;
    try { p = buildPlayers(parseExport(text.value), guild()); } catch (e) { toast(e.message); return; }
    if (p.errors.length) { analyse(); return; }
    const r = p.rep;
    saveBtn.disabled = true;
    try {
      const msg = await save(p.doc, `Updated the player list from the guild export: ${p.doc.chars.length} characters (${r.joined.length} new, ${r.left.length} gone)`);
      dlg.close(); toast(msg || "Player list updated", true);
    } catch (e) { toast("Not saved: " + why(e)); saveBtn.disabled = false; }
  });

  function drawSync() {
    if (!dlg.isConnected) return;
    const g = guild() || {}, named = (g.chars || []).filter(c => c.d).length, s = syncState || {}, r = s.result;
    syncBox.replaceChildren(...[
      el("div", {style: "display:flex;gap:8px;align-items:center"}, el("b", {}, "Discord names"), el("span", {class: "pl-sp"}),
        el("button", {disabled: !!s.busy, onclick: runSync}, s.busy ? "Syncing…" : "⟳ Sync Discord names")),
      el("div", {class: "pl-small"}, `${named} characters have a Discord name` + (g.matchedAt > 1e12 ? `, matched ${fmtDay(g.matchedAt)}` : "") +
        ". The bot matches the list to the Discord server: the checked matches, the (Charname) nickname rule for new characters," +
        " and officers' links from the matching page. Save a new player list first if you have one."),
      s.slow ? el("div", {class: "pl-small", style: "color:var(--warn,#ffb35c)"}, "Still waiting for the bot: it runs the sync once it's back online.") : null,
      r ? el("div", {class: "pl-ok"}, `Done: ${r.discordNames} with a Discord name (${r.firm} firm) · ${r.matched} matched, ${r.identified} identified,` +
        ` ${r.review} to review, ${r.unmatched} not linked` + (r.matchingPage ? " · matching page updated" : "")) : null,
      s.error ? el("div", {class: "pl-banner"}, "Sync failed: " + s.error) : null].filter(Boolean));
  }
  async function runSync() {
    if (syncState && syncState.busy) return;
    syncState = {busy: true}; drawSync();
    const slow = setTimeout(() => { if (syncState && syncState.busy) { syncState.slow = true; drawSync(); } }, 20000);
    try {
      const result = await sync({type: "guild_sync", gid: ""}, ["roster", "Asked the bot to sync the player list's Discord names"]);
      syncState = result.skipped ? {error: "another sync ran less than a minute ago; try again shortly"} : {result};
    } catch (e) { syncState = {error: why(e)}; }
    clearTimeout(slow);
    drawSync();
    if (syncState.result) toast("Discord names synced", true);
  }

  document.body.append(dlg);
  drawSync();
  dlg.showModal();
  text.focus();
}
