// Roster rules: every change is an "op" applied to the whole roster state inside a Firestore
// transaction, so simultaneous editors never overwrite each other.
//
// Roster format (schema 2). The characters come from the guild export (Firestore guild/roster, published by
// tools/publish_guild.py); the roster stores only who is in which group:
//   state = {nextId, groups:[group], specs:{charName: spec}}
//   group = {id, name, size, leader, slots:[slot], schedule?}     leader = the name of one of its members, or null
//   slot  = {id, char, cls, spec, bench?}   a guild character (cls is kept on the slot, so groups show without the export)
//         | {id, old,  cls, spec, bench?}   a name from the old player list that isn't linked to a guild character yet
// specs remembers the last spec each character was given, so re-adding someone keeps their spec.
// Pages and tools write the document as {version, schema: SCHEMA, state, updatedAt}; the Firestore rules refuse any
// other schema, so a page still running older code can't write over this format.

export const SCHEMA = 2;

export const CLASSES = {
  Warrior: ["Protection", "Arms", "Fury"],
  Warlock: ["Affliction", "Destruction", "Demonology"],
  Mage: ["Arcane", "Fire", "Frost"],
  Priest: ["Shadow", "Holy", "Discipline"],
  Druid: ["Feral (Tank)", "Feral (DPS)", "Balance", "Restoration"],
  Shaman: ["Elemental", "Enhancement", "Restoration"],
  Paladin: ["Protection", "Retribution", "Holy"],
  Rogue: ["Combat", "Assassination", "Subtlety"],
  Hunter: ["Marksmanship", "Beast Mastery", "Survival"],
  Unknown: ["Unknown"], // "?": only for old-list entries whose class was never known
};
// spec a character gets when added for the first time (officers change it with the spec icon)
export const DEFAULT_SPEC = {
  Warrior: "Fury", Warlock: "Destruction", Mage: "Frost", Priest: "Holy", Druid: "Restoration",
  Shaman: "Restoration", Paladin: "Holy", Rogue: "Combat", Hunter: "Marksmanship", Unknown: "Unknown",
};

export class OpError extends Error {}

const has = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
export const slotName = s => s.char || s.old || "";

function findGroup(st, gid) {
  const g = st.groups.find(g => g.id === gid);
  if (!g) throw new OpError("Group not found");
  return g;
}
function findSlot(st, sid) {
  for (const g of st.groups) for (const s of g.slots) if (s.id === sid) return [g, s];
  throw new OpError("That member is no longer in the group");
}
function newId(st, prefix) {
  st.nextId += 1;
  return prefix + st.nextId;
}
function cleanName(name) {
  name = String(name ?? "").trim();
  if (!name || name.length > 40) throw new OpError("Name must be 1-40 characters");
  return name;
}
function cleanClass(cls) {
  if (!has(CLASSES, cls)) throw new OpError(`Unknown class '${cls}'`);
  return cls;
}
const specFor = (st, name, cls, want) =>
  CLASSES[cls].includes(want) ? want
    : CLASSES[cls].includes((st.specs || {})[name]) ? st.specs[name]
    : DEFAULT_SPEC[cls];
function remember(st, s) {
  if (!s.char) return;
  st.specs = st.specs || {};
  st.specs[s.char] = s.spec;
}

// a guild character can be in one group at a time
function assertFree(st, char, except) {
  for (const g of st.groups) for (const s of g.slots)
    if (s !== except && s.char === char) throw new OpError(`${char} is already in ${g.name}`);
}
// Group size limits only the active raid; the bench/rotation list (slot.bench) is unlimited
const activeCount = g => g.slots.filter(s => !s.bench).length;
function assertRoom(g) {
  if (activeCount(g) >= g.size) throw new OpError(`${g.name} is full (${g.size})`);
}
function setBenchFlag(s, bench) {
  if (bench) s.bench = true; else delete s.bench;
}
// the leader is a member's name: drop it when that member leaves the group
function fixLeader(g) {
  if (g.leader && !g.slots.some(s => slotName(s) === g.leader)) g.leader = null;
}

// Two slots exchange who is in them (character or old name, class, spec); each slot keeps its place and bench flag.
// keepLeader: the first slot's leadership stays with that slot (a link: it is the same raider, relinked).
const IDENTITY = ["char", "old", "cls", "spec"];
function swapMembers(ga, a, gb, b, keepLeader) {
  const wasLeader = ga.leader && ga.leader === slotName(a);
  for (const k of IDENTITY) {
    const t = a[k];
    if (b[k] === undefined) delete a[k]; else a[k] = b[k];
    if (t === undefined) delete b[k]; else b[k] = t;
  }
  if (ga === gb) return;
  if (keepLeader && wasLeader) ga.leader = slotName(a);
  fixLeader(ga); fixLeader(gb);
}

// Raid schedule of a group. days: weekdays as JS numbers (0 = Sunday … 6 = Saturday); time: "HH:MM"
// server time; images: 5 slots of https links (or ""), image: index of the one used for events;
// channelId: the Discord channel the events / calendar go to.
export const IMAGE_SLOTS = 5;
export const MAX_RAID_DAYS = 3;
function cleanSchedule(s) {
  s = s || {};
  const days = [...new Set((s.days || []).map(Number))].filter(d => Number.isInteger(d) && d >= 0 && d <= 6).sort();
  if (days.length > MAX_RAID_DAYS) throw new OpError(`At most ${MAX_RAID_DAYS} raid days a week`);
  const time = String(s.time || "").trim();
  if (time && !/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) throw new OpError("Time must look like 20:00");
  const images = [];
  for (let i = 0; i < IMAGE_SLOTS; i++) {
    const u = String((s.images || [])[i] || "").trim();
    if (u && (!/^https:\/\/\S+$/.test(u) || u.length > 600)) throw new OpError(`Picture ${i + 1} must be an https:// link`);
    images.push(u);
  }
  let image = s.image == null ? null : Number(s.image);
  if (image != null && !(Number.isInteger(image) && image >= 0 && image < IMAGE_SLOTS && images[image])) image = null;
  if (image == null) { const first = images.findIndex(Boolean); image = first < 0 ? null : first; }
  const channelId = String(s.channelId || "").trim();
  if (channelId && !/^\d{17,20}$/.test(channelId)) throw new OpError("Channel must be a Discord channel ID (17–20 digits)");
  return {
    days, time, images, image, channelId,
    title: String(s.title || "").trim().slice(0, 80),
    description: String(s.description || "").trim().slice(0, 1000),
  };
}

// Is this a roster in the current format? (used before importing a backup)
export function isCurrentState(st) {
  return !!st && typeof st === "object" && !has(st, "players") && Array.isArray(st.groups)
    && st.groups.every(g => Array.isArray(g.slots) && g.slots.every(s => (s.char || s.old) && has(CLASSES, s.cls)));
}

// A one-line, human summary of an op for the audit log, worked out from the roster BEFORE the op is applied
// (names, not ids, so it still reads right after the members or groups are gone). {action, text, gid?}
const DAY = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
export function describeOp(st, op) {
  const grp = gid => st.groups.find(g => g.id === gid);
  const gname = gid => (grp(gid) || {name: "?"}).name;
  const at = sid => { for (const g of st.groups) for (const s of g.slots) if (s.id === sid) return [g, s]; return [null, null]; };
  const who = s => s ? `${slotName(s)} (${s.cls === "Unknown" ? "?" : s.cls})` : "?";
  const place = (g, s) => `${g ? g.name : "?"}${s && s.bench ? " bench" : ""}`;
  const r = (text, gid) => ({action: op.op, text, ...(gid ? {gid} : {})});
  switch (op.op) {
    case "assign":
      return r(`Added ${op.char} (${op.cls}) to ${gname(op.gid)}${op.bench ? " bench" : ""}`, op.gid);
    case "link": {
      const [g, s] = at(op.sid);
      let other = null;
      for (const gg of st.groups) for (const x of gg.slots) if (x !== s && x.char === op.char) other = [gg, x];
      if (other) return r(`Swapped ${who(s)} in ${place(g, s)} with ${who(other[1])} in ${place(...other)}`, g && g.id);
      return r(s && s.old ? `Linked old name "${s.old}" to ${op.char} (${op.cls}) in ${place(g, s)}`
                          : `Changed ${who(s)} to ${op.char} (${op.cls}) in ${place(g, s)}`, g && g.id);
    }
    case "swap": {
      const [ga, a] = at(op.sid), [gb, b] = at(op.sid2);
      return r(`Swapped ${who(a)} in ${place(ga, a)} with ${who(b)} in ${place(gb, b)}`, ga && ga.id);
    }
    case "move": {
      const [g, s] = at(op.sid);
      const dst = gname(op.gid);
      if (g && g.id === op.gid) return r(`Moved ${who(s)} ${op.bench ? "to the bench" : "into the raid"} in ${dst}`, op.gid);
      return r(`Moved ${who(s)} from ${place(g, s)} to ${dst}${op.bench ? " bench" : ""}`, op.gid);
    }
    case "unassign": {
      const [g, s] = at(op.sid);
      return r(`Removed ${who(s)} from ${place(g, s)}`, g && g.id);
    }
    case "setSpec": {
      const [g, s] = at(op.sid);
      const cls = op.cls && s && op.cls !== s.cls ? ` ${op.cls}` : "";
      return r(`${s ? slotName(s) : "?"} in ${g ? g.name : "?"}: spec ${s ? s.spec : "?"} → ${op.spec}${cls}`, g && g.id);
    }
    case "setLeader": {
      const g = grp(op.gid);
      return r(op.name ? `Raid leader of ${gname(op.gid)}: ${op.name}${g && g.leader ? ` (was ${g.leader})` : ""}`
                       : `Unset the raid leader of ${gname(op.gid)}${g && g.leader ? ` (was ${g.leader})` : ""}`, op.gid);
    }
    case "updateGroup": {
      const g = grp(op.gid) || {};
      const parts = [];
      if (has(op, "name") && op.name !== g.name) parts.push(`renamed to ${op.name}`);
      if (has(op, "size") && Number(op.size) !== g.size) parts.push(`size ${g.size} → ${op.size}`);
      return r(`${g.name || "?"}: ${parts.join(", ") || "no change"}`, op.gid);
    }
    case "addGroup": return r(`Added group ${op.name}`);
    case "deleteGroup": {
      const g = grp(op.gid);
      return r(`Deleted group ${gname(op.gid)}${g && g.slots.length ? ` (${g.slots.length} members went back to the list)` : ""}`);
    }
    case "clearGroup": {
      const g = grp(op.gid);
      return r(`Cleared ${gname(op.gid)} (${g ? g.slots.length : 0} members)`, op.gid);
    }
    case "setSchedule": {
      const old = (grp(op.gid) || {}).schedule || {}, s = op.schedule || {};
      const same = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
      const parts = [];
      const days = [...new Set((s.days || []).map(Number))].sort((a, b) => a - b);
      if (!same([...(old.days || [])].sort((a, b) => a - b), days)) parts.push(`days ${days.map(d => DAY[d]).join(", ") || "none"}`);
      if ((old.time || "") !== (s.time || "")) parts.push(`time ${s.time || "none"}`);
      if ((old.channelId || "") !== (s.channelId || "")) parts.push("channel");
      if ((old.title || "") !== (s.title || "")) parts.push("title");
      if ((old.description || "") !== (s.description || "")) parts.push("description");
      if (!same(old.images || [], s.images || []) || (old.image ?? null) !== (s.image ?? null)) parts.push("pictures");
      return r(`Schedule of ${gname(op.gid)}: ${parts.join(", ") || "saved, no change"}`, op.gid);
    }
    default: return r(op.op);
  }
}

export function applyOp(st, op) {
  switch (op.op) {
    case "assign": {
      // a guild character into a group's raid or bench. op: {gid, char, cls, spec?, bench?}
      const char = cleanName(op.char), cls = cleanClass(op.cls);
      if (cls === "Unknown") throw new OpError("Unknown class");
      const g = findGroup(st, op.gid);
      assertFree(st, char);
      if (!op.bench) assertRoom(g);
      const s = {id: newId(st, "s"), char, cls, spec: specFor(st, char, cls, op.spec)};
      setBenchFlag(s, op.bench);
      g.slots.push(s);
      remember(st, s);
      break;
    }
    case "link": {
      // point a member at a (different) guild character: resolves an old-list name, or fixes a wrong link.
      // Keeps the slot's group, bench and leader. If that character is already drafted elsewhere, the two swap:
      // it comes here, and this slot's member takes its place. op: {sid, char, cls}
      const [g, s] = findSlot(st, op.sid);
      const char = cleanName(op.char), cls = cleanClass(op.cls);
      if (cls === "Unknown") throw new OpError("Unknown class");
      const other = st.groups.flatMap(gg => gg.slots.map(x => [gg, x])).find(([, x]) => x !== s && x.char === char);
      if (other) { swapMembers(g, s, other[0], other[1], true); remember(st, s); remember(st, other[1]); break; }
      const wasLeader = g.leader && g.leader === slotName(s);
      const spec = cls === s.cls ? s.spec : null;
      delete s.old;
      s.char = char; s.cls = cls; s.spec = specFor(st, char, cls, spec);
      if (wasLeader) g.leader = char;
      remember(st, s);
      break;
    }
    case "swap": {
      // two drafted members trade places (group and raid/bench). A raid leader who leaves their group stops leading it.
      const [ga, a] = findSlot(st, op.sid), [gb, b] = findSlot(st, op.sid2);
      if (a !== b) swapMembers(ga, a, gb, b, false);
      break;
    }
    case "move": {
      // to another group and/or between that group's raid and bench (op.bench)
      const [src, s] = findSlot(st, op.sid);
      const dst = findGroup(st, op.gid);
      const bench = !!op.bench;
      if (src === dst && !!s.bench === bench) return;
      if (!bench) assertRoom(dst);
      src.slots.splice(src.slots.indexOf(s), 1);
      setBenchFlag(s, bench);
      dst.slots.push(s);
      fixLeader(src);
      break;
    }
    case "unassign": {
      const [g, s] = findSlot(st, op.sid);
      g.slots.splice(g.slots.indexOf(s), 1);
      fixLeader(g);
      break;
    }
    case "setSpec": {
      // the spec a member plays in this raid. A guild character's class is fixed; an old-list entry may also
      // change class (op.cls), since the old list could be wrong.
      const [, s] = findSlot(st, op.sid);
      const cls = s.old && op.cls ? cleanClass(op.cls) : s.cls;
      if (!CLASSES[cls].includes(op.spec)) throw new OpError("Unknown spec");
      s.cls = cls; s.spec = op.spec;
      remember(st, s);
      break;
    }
    case "setLeader": {
      const g = findGroup(st, op.gid);
      const name = op.name || null;
      if (name) {
        if (!g.slots.some(s => slotName(s) === name)) throw new OpError("The leader has to be in the group");
        for (const other of st.groups)
          if (other !== g && other.leader === name) throw new OpError(`Already leading ${other.name}`);
      }
      g.leader = name;
      break;
    }
    case "updateGroup": {
      const g = findGroup(st, op.gid);
      if (has(op, "name")) g.name = cleanName(op.name);
      if (has(op, "size")) {
        const size = Number(op.size);
        if (!Number.isInteger(size) || size < activeCount(g) || size < 1 || size > 40)
          throw new OpError(`Size must be between ${Math.max(1, activeCount(g))} and 40`);
        g.size = size;
      }
      break;
    }
    case "addGroup": {
      const name = cleanName(op.name);
      if (st.groups.length >= 12) throw new OpError("At most 12 groups");
      st.groups.push({id: newId(st, "g"), name, size: 40, leader: null, slots: []});
      break;
    }
    case "deleteGroup": {
      // its members simply go back to the Players list
      const g = findGroup(st, op.gid);
      st.groups.splice(st.groups.indexOf(g), 1);
      break;
    }
    case "setSchedule": {
      // a group's raid schedule (schedule.html): its raid days, time, event images and Discord channel
      const g = findGroup(st, op.gid);
      g.schedule = cleanSchedule(op.schedule);
      break;
    }
    case "clearGroup": {
      const g = findGroup(st, op.gid);
      g.slots = []; g.leader = null;
      break;
    }
    default:
      throw new OpError("Unknown operation");
  }
}
