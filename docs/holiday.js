// Winter Veil touches in the header. nav.js loads this in season only.
(function () {
  const header = document.querySelector("header"), menu = document.getElementById("pgmenu");
  if (!header) return;
  const KEY = "hyFestive", root = document.documentElement;
  let off = false;
  try { off = localStorage.getItem(KEY) === "off"; } catch (e) {}

  const build = () => {
    const div = (cls, n) => {
      const d = document.createElement("div");
      d.className = "hy-deco " + cls; d.setAttribute("aria-hidden", "true");
      for (let i = 0; i < n; i++) d.append(document.createElement("i"));
      return d;
    };

    // Santa hat, drawn in the logo's own 200x200 coordinates
    const svg = (tag, attrs) => {
      const n = document.createElementNS("http://www.w3.org/2000/svg", tag);
      for (const k in attrs) n.setAttribute(k, attrs[k]);
      return n;
    };
    const hat = svg("svg", {class: "hy-deco hy-hat", viewBox: "0 0 200 200", "aria-hidden": "true", focusable: "false"});
    const cone = "M70 38C72 16 90-2 112 0C132 2 146 14 153 34L144 36C138 25 130 21 120 25Z";
    const brim = "M69 41Q89 23 118 25";
    [["path", {d: cone, fill: "#97262b", stroke: "#140d0c", "stroke-width": 5, "stroke-linejoin": "round"}],
     ["path", {d: "M98 22C108 8 128 8 146 34C136 22 126 18 118 23Z", fill: "#66171d"}],
     ["path", {d: "M80 27C84 14 96 6 108 5", fill: "none", stroke: "#bd4a46", "stroke-width": 4, "stroke-linecap": "round"}],
     ["path", {d: brim, fill: "none", stroke: "#140d0c", "stroke-width": 19, "stroke-linecap": "round"}],
     ["path", {d: brim, fill: "none", stroke: "#d8d0c0", "stroke-width": 13, "stroke-linecap": "round"}],
     ["path", {d: "M72 45Q91 29 116 30", fill: "none", stroke: "#a89f90", "stroke-width": 3, "stroke-linecap": "round"}],
     ["circle", {cx: 150, cy: 38, r: 10, fill: "#d8d0c0", stroke: "#140d0c", "stroke-width": 4}],
     ["path", {d: "M144 42Q151 47 157 40", fill: "none", stroke: "#a89f90", "stroke-width": 3, "stroke-linecap": "round"}]
    ].forEach(([t, a]) => hat.append(svg(t, a)));

    header.append(div("hy-snow", 12), div("hy-lights", 4), hat);

    // sit on the logo without touching it; follows wrapping and breakpoints
    const place = () => {
      const logo = header.querySelector(".logo");
      if (!logo) return;
      Object.assign(hat.style, {left: logo.offsetLeft + "px", top: logo.offsetTop + "px", width: logo.offsetWidth + "px", height: logo.offsetHeight + "px"});
    };
    if (window.ResizeObserver) {
      const ro = new ResizeObserver(place);
      ro.observe(header);
      const logo = header.querySelector(".logo");
      if (logo) ro.observe(logo);
    } else addEventListener("resize", place);
    place();

    if (!menu) return;
    const btn = document.createElement("button");
    btn.type = "button"; btn.className = "hy-fest";
    btn.title = "Holiday decorations in the header (saved in this browser)";
    const show = () => {
      root.toggleAttribute("data-festive-off", off);
      btn.textContent = "❄ Festive look: " + (off ? "off" : "on");
      if (!off) place();
    };
    btn.addEventListener("click", () => {
      off = !off;
      try { off ? localStorage.setItem(KEY, "off") : localStorage.removeItem(KEY); } catch (e) {}
      show();
    });
    menu.append(btn);
    show();
  };

  // styles first, so nothing unstyled ever takes up room
  const css = document.createElement("link");
  css.rel = "stylesheet"; css.href = "holiday.css?v=1"; css.onload = build;
  document.head.append(css);
})();
