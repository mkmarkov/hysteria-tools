// Shared item info for the guild pages: name, quality and icon from Wowhead's tooltip JSON
// (WoW Forever database, Classic as fallback), cached in localStorage. Text only, nothing is injected as HTML.
const ENV = {forever: 16, classic: 4}; // Wowhead dataEnv of each database
const TIP_URL = (id, db, ench) => `https://nether.wowhead.com/tooltip/item/${id}?dataEnv=${ENV[db]}&locale=0${ench ? "&ench=" + ench : ""}`;
const CACHE = "hysteriaArmory.v1.";
const PAR = 6; // most Wowhead lookups running at once

// Hover tooltips: Wowhead's own embed script (supports the Forever database). Opt-in per page: pages with
// officer sign-in never call this, so they run no third-party script.
let tipsOn = false;
export function enableTooltips() {
  if (tipsOn) return;
  tipsOn = true;
  window.whTooltips = {colorLinks: false, iconizeLinks: false, renameLinks: false};
  const s = document.createElement("script");
  s.src = "https://wow.zamimg.com/js/tooltips.js"; s.defer = true; s.async = true;
  document.head.appendChild(s);
}

export const QUALITY = ["#9d9d9d", "#ffffff", "#1eff00", "#0070dd", "#a335ee", "#ff8000", "#e6cc80", "#00ccff"];
export const iconUrl = icon => `https://wow.zamimg.com/images/wow/icons/medium/${icon}.jpg`;
export const itemUrl = (id, db) => `https://www.wowhead.com/${db === "classic" ? "classic" : "forever"}/item=${id}`;

export const cacheGet = k => { try { return JSON.parse(localStorage.getItem(CACHE + k)); } catch (e) { return null; } };
export const cacheSet = (k, v) => { try { localStorage.setItem(CACHE + k, JSON.stringify(v)); } catch (e) { /* storage full or blocked */ } };

// null = Wowhead does not know the id (404); any other failure throws so nothing gets cached
export async function getTip(id, db, ench) {
  const r = await fetch(TIP_URL(id, db, ench), typeof AbortSignal.timeout === "function" ? {signal: AbortSignal.timeout(8000)} : {});
  if (r.status === 404) return null;
  if (!r.ok) throw new Error("Wowhead " + r.status);
  return r.json();
}
const PENDING = new Map(); // in-flight lookups, shared so the same id is never requested twice at once
export const once = (key, fn) => {
  if (!PENDING.has(key)) PENDING.set(key, fn().finally(() => PENDING.delete(key)));
  return PENDING.get(key);
};

let running = 0;
const waiting = [];
const slot = () => running < PAR ? (running++, Promise.resolve()) : new Promise(res => waiting.push(res));
const release = () => { const next = waiting.shift(); if (next) next(); else running--; };

// only a plain name, a quality number and a safe icon file name are kept from Wowhead's answer
function cleanInfo(j, db) {
  if (!j || typeof j.name !== "string" || !j.name.trim()) return null;
  const quality = Number.isInteger(j.quality) && j.quality >= 0 && j.quality <= 7 ? j.quality : 1;
  const icon = typeof j.icon === "string" && j.icon.length <= 80 && /^[a-z0-9_\-]+$/i.test(j.icon) ? j.icon : "";
  return {name: j.name.trim().slice(0, 100), quality, icon, db};
}

const FAILED = new Set(); // ids whose lookup failed this visit: not asked again until a reload
let netFails = 0, DOWN = false; // after a few failures Wowhead counts as down for the page
const MEM = new Map(); // id -> info or null (Wowhead does not know it); failures are not kept, so they retry
export const peekItem = id => MEM.get(String(id));

// -> {name, quality, icon, db}, or null when unknown or Wowhead is unreachable
export function itemInfo(id) {
  id = String(id);
  if (!/^\d{1,12}$/.test(id)) return Promise.resolve(null);
  if (MEM.has(id)) return Promise.resolve(MEM.get(id));
  return once("i" + id, () => fetchItem(id));
}
async function fetchItem(id) {
  const hit = cacheGet("i" + id);
  const cached = hit && cleanInfo({name: hit.n, quality: hit.q, icon: hit.i}, hit.db === "classic" ? "classic" : "forever");
  if (cached) { MEM.set(id, cached); return cached; }
  if (DOWN || FAILED.has(id)) return null;
  await slot();
  try {
    for (const dbName of ["forever", "classic"]) {
      const info = cleanInfo(await getTip(id, dbName), dbName);
      if (info) { MEM.set(id, info); cacheSet("i" + id, {n: info.name, q: info.quality, i: info.icon, db: info.db}); return info; }
    }
    MEM.set(id, null);
    return null;
  } catch (e) { FAILED.add(id); if (++netFails >= 3) DOWN = true; return null; /* offline or blocked: retried next visit */ }
  finally { release(); }
}

// <a> with a 24px icon, the item name in quality colour and a Wowhead link. `known` = {n, q} from the loot award
// (shown at once); the icon, the right database link and a missing name fill in when Wowhead answers. bare = text only, no icon.
export function itemAnchor(id, known, bare) {
  const a = document.createElement("a");
  a.href = itemUrl(id, "classic"); a.target = "_blank"; a.rel = "noopener noreferrer";
  if (!bare) a.style.cssText = "display:inline-flex;align-items:center;gap:6px;max-width:100%;vertical-align:middle";
  const ico = document.createElement("span");
  const box = "width:24px;height:24px;border-radius:5px;flex:none;border:1px solid #000;box-shadow:0 0 0 1px #3a3f4b;background:#1b1f27";
  ico.style.cssText = box;
  const nm = document.createElement("span");
  nm.style.minWidth = "0";
  nm.textContent = known && known.n ? known.n : `Item ${id}`;
  const colour = q => { if (QUALITY[q]) nm.style.color = QUALITY[q]; };
  if (known) colour(known.q);
  if (bare) a.append(nm); else a.append(ico, nm);
  // touch: a tap on the icon only shows or hides Wowhead's tooltip; a tap on the name follows the link
  let shown = false;
  a.addEventListener("click", e => {
    if (!tipsOn || !matchMedia("(hover: none), (pointer: coarse)").matches || nm.contains(e.target)) return;
    e.preventDefault();
    if (shown) a.dispatchEvent(new MouseEvent("mouseout", {bubbles: true}));
    shown = !shown;
  });
  const fill = info => {
    if (!info) return;
    a.href = itemUrl(id, info.db);
    if (!known || !known.n) nm.textContent = info.name;
    if (!known || !QUALITY[known.q]) colour(info.quality);
    if (info.icon && !bare) {
      const img = document.createElement("img");
      img.alt = ""; img.src = iconUrl(info.icon); img.loading = "lazy"; img.width = 24; img.height = 24; img.referrerPolicy = "no-referrer";
      img.style.cssText = box;
      ico.replaceWith(img);
    }
  };
  const seen = peekItem(id);
  if (seen !== undefined) fill(seen); else itemInfo(id).then(fill);
  return a;
}
