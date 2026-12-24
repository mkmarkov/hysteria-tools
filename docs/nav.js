// Shared top navigation: logo, "Pages" menu. Officer items are hidden for viewers (cosmetic: pages guard themselves).
(function () {
  const PAGES = [
    ["./", "Raid roster", "Hysteria raid roster"],
    ["schedule.html", "Raid schedule", "Each group's raid days, next raid dates, event pictures and channel"],
    ["group.html", "Group dashboard", "One raid group on one page: roster, schedule, events, loot"],
    ["loot.html", "Loot history", "Who got which item, raid by raid"],
    ["raids.html", "Raid history", "Each raid night: attendance, bosses, loot, consumables"],
    ["armory.html", "Armory", "What each guild character wears: gear, enchants, professions"],
    ["help.html", "Officer guide", "How every page works, for officers"],
    null,
    ["bot.html", "Bot settings", "Discord bot chat settings (officers)", "pg-off"],
    ["audit.html", "Audit log", "Every change made on the site: who, when, what (officers)", "pg-off"],
    ["lootlog.html", "Loot log", "Raw loot council log by raid group (officers)", "pg-off"],
    ["matching.html", "Discord matching", "Discord name matching (private link)", "pg-key"],
  ];
  const here = (location.pathname.split("/").pop() || "index").replace(/\.html$/, "");
  const file = p => p === "./" ? "index" : p.replace(/\.html$/, "");
  const store = (k, v) => { try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, v); } catch (e) {} };
  const read = k => { try { return localStorage.getItem(k); } catch (e) { return null; } };

  if (!document.querySelector('link[rel~="icon"]')) {
    const ic = document.createElement("link");
    ic.rel = "icon"; ic.type = "image/png"; ic.href = "hysteria-logo.png";
    document.head.append(ic);
  }

  const header = document.querySelector("header"), h1 = header && header.querySelector("h1");
  if (!header || !h1) return;
  if (!header.querySelector(".logo")) {
    const img = document.createElement("img");
    img.className = "logo"; img.src = "hysteria-logo.png"; img.alt = "Hysteria";
    header.prepend(img);
  }

  const nav = document.createElement("div");
  nav.className = "pgnav";
  const btn = document.createElement("button");
  btn.type = "button"; btn.className = "pgbtn"; btn.textContent = "Pages";
  btn.setAttribute("aria-expanded", "false"); btn.setAttribute("aria-controls", "pgmenu");
  const menu = document.createElement("div");
  menu.className = "pgmenu"; menu.id = "pgmenu";
  PAGES.forEach(p => {
    if (!p) { const hr = document.createElement("hr"); menu.append(hr); return; }
    const a = document.createElement("a");
    a.textContent = p[1]; a.title = p[2];
    if (p[3]) a.className = p[3];
    if (file(p[0]) === here) { a.setAttribute("aria-current", "page"); a.tabIndex = 0; } else a.href = p[0];
    menu.append(a);
  });
  nav.append(btn, menu);
  h1.after(nav);

  const setOpen = on => {
    if (nav.classList.contains("inpanel")) return;
    if (on) document.documentElement.style.setProperty("--pgtop", btn.getBoundingClientRect().bottom + 6 + "px");
    nav.classList.toggle("open", on);
    btn.setAttribute("aria-expanded", on);
  };
  btn.addEventListener("click", () => setOpen(!nav.classList.contains("open")));
  menu.addEventListener("click", e => { if (e.target.closest("a")) setOpen(false); });
  document.addEventListener("click", e => { if (!nav.contains(e.target)) setOpen(false); });
  document.addEventListener("keydown", e => {
    if (e.key === "Escape" && nav.classList.contains("open")) { setOpen(false); btn.focus(); }
  });

  // officer state: pages with body.ro (roster, schedule, group) toggle it; the others use the last value seen there
  const setOff = on => nav.toggleAttribute("data-off", on);
  if (document.body.classList.contains("ro")) {
    const sync = () => { const on = !document.body.classList.contains("ro"); setOff(on); store("hyOfficer", on ? "1" : null); };
    sync();
    new MutationObserver(sync).observe(document.body, {attributes: true, attributeFilter: ["class"]});
  } else {
    setOff(here === "bot" || here === "audit" || here === "lootlog" || read("hyOfficer") === "1");
  }
  nav.toggleAttribute("data-key", here === "matching" || !!read("matchingKey"));
  // Winter Veil (16 Dec to 6 Jan, or ?festive=1): remove this line to drop the decorations
  { const d = new Date(), md = (d.getMonth() + 1) * 100 + d.getDate(); if (md >= 1216 || md <= 106 || /[?&]festive=1(&|$)/.test(location.search)) document.head.append(Object.assign(document.createElement("script"), {src: "holiday.js?v=1"})); }
})();
