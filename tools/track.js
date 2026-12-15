// Reading history: what the index needs to show progress, "continue reading" and
// "last reviewed", and what a note needs to reopen where you stopped. tools/build.py
// copies this file into the site and loads it at the end of every note.
//
// Everything is kept in localStorage under one key, "notes-lib", as an object of
// note path -> entry. sync.js mirrors that shape note by note, so history travels
// between devices with nothing extra to deploy. One entry:
//
//   o  when the note was last opened
//   d  items done, n  items in total (chapters reviewed, modules ticked, ...)
//   r  when that progress last changed (0 when not known)
//   a  id of the element at the top of the screen, f  how far it was scrolled past,
//   h  the heading there, for the "Continue" row on the index
//
// Progress is counted from what the note itself saves. A note says where with
//   <meta name="notes:progress" content="storage key; CSS selector of the items; word">
// Without that tag, a note that keeps a single list or object in localStorage still
// gets a count of items done, just no total.
//
// A link to "note.html?at=some-id" opens the note at that element, also when it sits
// in a collapsed or hidden section. The search on the index uses this.
(function () {
  "use strict";
  if (window.NotesTrack || !document.body) return;

  var ls;
  try { ls = window.localStorage; ls.length; } catch (e) { return; }
  window.NotesTrack = true;

  var LIB = "notes-lib";
  var TOP = 100;          // an element counts as "at the top" when it starts above this line
  var SAVE_EVERY = 15000; // the reading position is written at most this often while reading

  // The note's path below the site root, the same string the index uses as its link.
  var NOTE = (function () {
    var path = location.pathname, home = "/";
    try {
      home = decodeURIComponent(new URL(".", (document.currentScript && document.currentScript.src) || location.href).pathname);
      path = decodeURIComponent(path);
    } catch (e) {}
    if (path.indexOf(home) === 0) path = path.slice(home.length);
    return path.replace(/(^|\/)index\.html$/i, "$1");
  })();

  function readLib() {
    var v;
    try { v = JSON.parse(ls.getItem(LIB)); } catch (e) {}
    return v && typeof v === "object" && !Array.isArray(v) ? v : {};
  }
  function entry() {
    var e = readLib()[NOTE];
    return e && typeof e === "object" ? e : {};
  }
  // Every change starts from what is stored now, so other notes' entries are never undone.
  function update(fn) {
    var lib = readLib(), e = lib[NOTE] && typeof lib[NOTE] === "object" ? lib[NOTE] : {}, before = JSON.stringify(e);
    fn(e);
    if (JSON.stringify(e) === before) return;
    lib[NOTE] = e;
    try { ls.setItem(LIB, JSON.stringify(lib)); } catch (err) {}
  }
  // History arriving from another device needs no redraw here, and must not reload the note.
  if (window.NotesSync && window.NotesSync.watch) window.NotesSync.watch(LIB, function () {});

  // ---------- progress ----------

  var hint = (function () {
    var m = document.querySelector('meta[name="notes:progress"]'), parts;
    if (!m) return null;
    parts = String(m.getAttribute("content") || "").split(";").map(function (s) { return s.trim(); });
    return parts[0] ? { key: parts[0], items: parts[1] || "" } : null;
  })();

  function progressKey() {
    if (hint) return hint.key;
    // No tag: use the one key this note has read, if there is exactly one.
    var seen = window.NotesSync && window.NotesSync.seen ? window.NotesSync.seen() : [];
    seen = seen.filter(function (k) { return k.indexOf("notes-") !== 0 && k !== "install-dismissed"; });
    return seen.length === 1 ? seen[0] : null;
  }

  function measure() {
    var key = progressKey(), v, done = 0, total = 0, latest = 0;
    if (!key) return null;
    try { v = JSON.parse(ls.getItem(key)); } catch (e) {}
    if (Array.isArray(v)) done = v.length;
    else if (v && typeof v === "object") {
      Object.keys(v).forEach(function (k) {
        if (!v[k]) return;
        done++;
        // Notes that store the day a chapter was reviewed tell us when progress last moved.
        var t = typeof v[k] === "string" && /^\d{4}-\d\d-\d\d/.test(v[k]) ? Date.parse(v[k]) : 0;
        if (t > latest) latest = t;
      });
    } else if (!hint) return null;
    if (hint && hint.items) { try { total = document.querySelectorAll(hint.items).length; } catch (e) {} }
    if (total && done > total) done = total;
    return { d: done, n: total, r: latest };
  }

  function saveProgress() {
    var p = measure();
    if (!p) return;
    update(function (e) {
      var moved = e.d !== undefined && e.d !== p.d;
      e.r = p.r || (moved ? Date.now() : e.r || 0);
      e.d = p.d;
      e.n = p.n;
    });
  }

  // ---------- reading position ----------

  var touched = false;    // the reader has scrolled, so a late automatic scroll would be rude
  var dirty = false, saveTimer = 0, scrollTimer = 0, depth = 0;

  function ours(el) { return el.id === "notes-home" || el.id === "notes-annotate" || el.id === "notes-track"; }
  function big(el) { return el.clientHeight > window.innerHeight * 0.6 && el.clientWidth > window.innerWidth * 0.5; }

  // The last element with an id that starts above the top line: where the reader is.
  function anchor() {
    var els = document.body.querySelectorAll("[id]"), best = null, bestTop = -Infinity, i, el, r;
    for (i = 0; i < els.length; i++) {
      el = els[i];
      if (ours(el) || /^(INPUT|BUTTON|SELECT|TEXTAREA|LABEL|OPTION)$/.test(el.tagName) || el.namespaceURI !== "http://www.w3.org/1999/xhtml") continue;
      r = el.getBoundingClientRect();
      if ((!r.width && !r.height) || r.top > TOP || r.top < bestTop) continue;
      best = el; bestTop = r.top;
    }
    return best;
  }

  function heading(el) {
    var h = /^H[1-6]$/.test(el.tagName) ? el : el.querySelector("h1,h2,h3,h4,summary");
    // Joined piece by piece: a heading built from several spans has no spaces between them.
    var text = h ? [].map.call(h.childNodes, function (n) { return n.textContent; }).join(" ").replace(/\s+/g, " ").trim() : "";
    return text.length > 70 ? text.slice(0, 70).trim() + "..." : text;
  }

  function savePosition() {
    clearTimeout(saveTimer); saveTimer = 0;
    if (!dirty) return;
    dirty = false;
    var el = depth > 200 ? anchor() : null;
    update(function (e) {
      if (el) { e.a = el.id; e.f = Math.round(-el.getBoundingClientRect().top / 10) * 10; e.h = heading(el); }
      else { delete e.a; delete e.f; delete e.h; }
    });
  }

  window.addEventListener("scroll", function (ev) {
    var sc = ev.target === document || ev.target === window ? document.scrollingElement : ev.target;
    if (!sc || sc.nodeType !== 1 || !big(sc)) return;   // not the sidebar, not a code block
    depth = sc.scrollTop;
    clearTimeout(scrollTimer);
    scrollTimer = setTimeout(function () {
      dirty = true;
      if (!saveTimer) saveTimer = setTimeout(savePosition, SAVE_EVERY);
    }, 400);
  }, true);
  ["wheel", "touchmove", "keydown", "pointerdown"].forEach(function (type) {
    window.addEventListener(type, function () { touched = true; }, { capture: true, passive: true });
  });
  // Runs before sync.js hears the same event, so the position leaves with that sync.
  document.addEventListener("visibilitychange", function () { if (document.visibilityState === "hidden") savePosition(); }, true);
  window.addEventListener("pagehide", savePosition, true);

  // ---------- going to a place in the note ----------

  // Open the collapsed sections around an element, and for a note that shows one
  // section at a time, ask it for that section the way its own links do.
  function reveal(el) {
    var a, shut = null, name;
    for (a = el; a && a !== document.body; a = a.parentElement) {
      if (a.tagName === "DETAILS") a.open = true;
      if (a.hidden) shut = a;
    }
    name = shut && (shut.id || shut.getAttribute("data-slug"));
    if (name && location.hash !== "#" + name) { try { location.hash = "#" + name; } catch (e) {} }
  }

  function scroller(el) {
    for (var a = el.parentElement; a && a !== document.body && a !== document.documentElement; a = a.parentElement) {
      if (/(auto|scroll)/.test(getComputedStyle(a).overflowY) && a.scrollHeight > a.clientHeight + 1) return a;
    }
    return document.scrollingElement || document.documentElement;
  }

  // Many notes scroll smoothly. Our own corrections must land at once, or they pile up.
  function nudge(sc, by) { try { sc.scrollBy({ top: by, behavior: "instant" }); } catch (e) { sc.scrollTop += by; } }

  // Put the element `past` pixels above the top of the screen. Returns false if it is not in the note.
  function goTo(id, past, then) {
    var el = document.getElementById(id);
    if (!el || ours(el)) return false;
    reveal(el);
    setTimeout(function () {
      el.scrollIntoView({ block: "start", behavior: "instant" });
      if (past) nudge(scroller(el), el.getBoundingClientRect().top + past);
      if (then) then(el);
    }, 80);
    return true;
  }

  // ---------- "picked up where you left off" ----------

  function toast(text, action, fn) {
    var host = document.createElement("div"), root, timer;
    host.id = "notes-track";
    host.style.cssText = "all:initial;position:fixed;top:0;left:0;width:0;height:0;z-index:2147483002";
    if (!host.attachShadow) return;
    root = host.attachShadow({ mode: "open" });
    root.innerHTML =
      "<style>" +
      ".t{position:fixed;left:50%;transform:translateX(-50%);top:max(12px,env(safe-area-inset-top));display:flex;align-items:center;gap:10px;max-width:calc(100vw - 24px);padding:7px 8px 7px 14px;border-radius:999px;border:1px solid rgba(255,255,255,.25);background:rgba(28,28,26,.92);color:#fff;font:500 13px/1.3 system-ui,-apple-system,'Segoe UI',sans-serif;-webkit-backdrop-filter:blur(8px);backdrop-filter:blur(8px);box-shadow:0 2px 10px rgba(0,0,0,.25);animation:drop .3s cubic-bezier(.2,.8,.2,1)}" +
      "@keyframes drop{from{opacity:0;translate:0 -10px}}" +
      "@media (prefers-reduced-motion:reduce){.t{animation:none}}" +
      "span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}" +
      "button{flex:none;font:inherit;color:#14201c;background:#8fc7b3;border:0;border-radius:999px;min-height:30px;padding:5px 12px;cursor:pointer}" +
      "button:focus-visible{outline:2px solid #fff;outline-offset:2px}" +
      "@media print{.t{display:none}}" +
      '</style><div class="t" role="status"><span></span><button type="button"></button></div>';
    root.querySelector("span").textContent = text;
    root.querySelector("button").textContent = action;
    function close() { clearTimeout(timer); if (host.parentNode) host.parentNode.removeChild(host); }
    root.querySelector("button").addEventListener("click", function () { close(); fn(); });
    document.body.appendChild(host);
    timer = setTimeout(close, 7000);
  }

  function resume() {
    var params, at, e;
    try { params = new URLSearchParams(location.search); } catch (err) { return; }
    at = params.get("at");
    if (at) {
      // A link from the index search. Drop the parameter, so a reload does not jump again.
      params.delete("at");
      try { history.replaceState(null, "", location.pathname + (params.toString() ? "?" + params : "") + location.hash); } catch (err) {}
      goTo(at, 0);
      return;
    }
    // A link to a section or to a highlight says where to go; do not override it.
    if (location.hash.length > 1 || params.has("hl")) return;
    e = entry();
    if (!e.a) return;
    var placed = goTo(e.a, +e.f || 0, function (el) {
      var sc = scroller(el);
      toast(e.h ? "Back at: " + e.h : "Back where you left off", "Start from top", function () {
        nudge(sc, -sc.scrollTop);
        try { window.scrollTo({ top: 0, behavior: "instant" }); } catch (err) { window.scrollTo(0, 0); }
      });
      // Fonts and images that arrive later move things; settle once more unless the reader has moved on.
      window.addEventListener("load", function () {
        if (!touched) nudge(sc, el.getBoundingClientRect().top + (+e.f || 0));
      });
    });
    if (!placed) update(function (x) { delete x.a; delete x.f; delete x.h; });
  }

  // ---------- start ----------

  resume();
  update(function (e) { e.o = Date.now(); });
  saveProgress();
  // Progress changes when the reader presses something. Look again shortly after any press.
  var pressTimer = 0;
  function pressed() { clearTimeout(pressTimer); pressTimer = setTimeout(saveProgress, 400); }
  document.addEventListener("click", pressed, true);
  document.addEventListener("change", pressed, true);
  window.addEventListener("load", saveProgress);
})();
