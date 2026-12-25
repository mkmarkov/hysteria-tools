// One date and time format for the pages: Bulgarian time, 24-hour clock, "Sun 27 Dec" (with the year only when it isn't this one).
const make = o => new Intl.DateTimeFormat("en-GB", o);
const DAY = {weekday: "short", day: "numeric", month: "short", year: "numeric"};
const IN_SOFIA = make({...DAY, timeZone: "Europe/Sofia"}), PLAIN = make({...DAY, timeZone: "UTC"});
const HM = make({hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone: "Europe/Sofia"});
const HMS = make({hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23", timeZone: "Europe/Sofia"});

const parts = (f, d) => Object.fromEntries(f.formatToParts(d).map(p => [p.type, p.value]));
const day = (f, d) => {
  const p = parts(f, d);
  return `${p.weekday} ${p.day} ${p.month}` + (p.year === parts(IN_SOFIA, new Date()).year ? "" : ` ${p.year}`);
};
const valid = v => { const d = new Date(v); return isNaN(d) ? null : d; };

// a moment (Date or milliseconds)
export const fmtDay = v => { const d = valid(v); return d ? day(IN_SOFIA, d) : ""; };
export const fmtTime = (v, seconds) => { const d = valid(v); return d ? (seconds ? HMS : HM).format(d) : ""; };
export const fmtDayTime = v => valid(v) ? `${fmtDay(v)}, ${fmtTime(v)}` : "";
// a calendar day "YYYY-MM-DD": the same day in every time zone
export const fmtDayStr = s => {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s || "");
  return m ? day(PLAIN, new Date(Date.UTC(+m[1], m[2] - 1, +m[3]))) : s;
};
