// Highlights and comments on notes. tools/build.py copies this file into the site
// and loads it at the end of every note.
//
// Select text in a note to highlight it. Tap a highlight to comment on it, recolour
// it or delete it. Everything for one note is kept in localStorage under one key,
// "notes-hl:<path of the note>", as an object of id -> highlight. That is the shape
// sync.js already mirrors field by field, so highlights travel between devices
// through the same Worker as reading progress, with nothing extra to deploy.
//
// A highlight never stores a position in the page structure. It stores the quoted
// text, a little of the text on either side, and roughly how far into the note it
// was, and is found again by searching the note's text. So it survives a note
// redrawing parts of itself, differences between devices, and small edits.
(function () {
  "use strict";
  if (window.NotesAnnotate || !document.body || !document.body.attachShadow) return;

  var ls;
  try { ls = window.localStorage; ls.length; } catch (e) { return; }
  window.NotesAnnotate = true;

  var MAX = 4000;       // longest quote and longest comment; keeps one highlight inside the Worker's size limit
  var CONTEXT = 32;     // characters remembered on each side of a quote
  var COLORS = { y: "Yellow", g: "Green", b: "Blue", p: "Pink" };
  var XHTML = "http://www.w3.org/1999/xhtml";
  // Text in these is not part of the note's readable text (or cannot hold a <mark>).
  var SKIP = { SCRIPT: 1, STYLE: 1, NOSCRIPT: 1, TEMPLATE: 1, BUTTON: 1, SELECT: 1, DATALIST: 1, TEXTAREA: 1, IFRAME: 1, OBJECT: 1, CANVAS: 1, VIDEO: 1, AUDIO: 1 };
  var own = Object.prototype.hasOwnProperty;

  // One key per note: its path below the site root, the same string the index uses as its link.
  var KEY = (function () {
    var path = location.pathname, home = "/";
    try {
      home = decodeURIComponent(new URL(".", (document.currentScript && document.currentScript.src) || location.href).pathname);
      path = decodeURIComponent(path);
    } catch (e) {}
    if (path.indexOf(home) === 0) path = path.slice(home.length);
    return "notes-hl:" + path.replace(/(^|\/)index\.html$/i, "$1");
  })();

  // ---------- storage ----------

  // { id: { s: rough offset, q: quote, p: text before, x: text after, c: colour, n: comment, t: created } }
  function load() {
    var out = {}, v;
    try { v = JSON.parse(ls.getItem(KEY)); } catch (e) {}
    if (v && typeof v === "object" && !Array.isArray(v)) {
      Object.keys(v).forEach(function (id) {
        var h = v[id];
        if (!/^[a-z0-9]+$/i.test(id) || !h || typeof h.q !== "string" || !h.q) return;
        out[id] = { s: +h.s || 0, q: h.q, p: String(h.p || ""), x: String(h.x || ""), c: own.call(COLORS, h.c) ? h.c : "y", n: String(h.n || ""), t: +h.t || 0 };
      });
    }
    return out;
  }
  function save() {
    try { if (Object.keys(data).length) ls.setItem(KEY, JSON.stringify(data)); else ls.removeItem(KEY); } catch (e) {}
  }
  // Every change starts from what is stored now, so two open tabs never undo each other.
  function change(fn) { data = load(); fn(data); save(); draw(); }

  var data = load();
  var where = {};     // id -> [start, end) in the note's text, for the highlights that were found
  var order = [];     // ids in reading order, the ones not found last
  var painted = 0;    // how many <mark> elements the last draw made

  // ---------- the note as one string of text ----------

  var host = document.createElement("div");

  function skipped(el) {
    return el === host || el.id === "notes-home" || el.namespaceURI !== XHTML || own.call(SKIP, el.tagName);
  }

  function model() {
    var nodes = [], starts = [], lens = [], parts = [], at = 0, n;
    var walker = document.createTreeWalker(document.body, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, {
      acceptNode: function (node) {
        if (node.nodeType === 3) return NodeFilter.FILTER_ACCEPT;
        return skipped(node) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_SKIP;
      }
    });
    while ((n = walker.nextNode())) {
      nodes.push(n); starts.push(at); lens.push(n.data.length); parts.push(n.data);
      at += n.data.length;
    }
    return { nodes: nodes, starts: starts, lens: lens, text: parts.join("") };
  }

  // Index of the text node holding the character at `pos`.
  function nodeAt(m, pos) {
    var lo = 0, hi = m.starts.length - 1, mid;
    while (lo < hi) { mid = (lo + hi + 1) >> 1; if (m.starts[mid] <= pos) lo = mid; else hi = mid - 1; }
    return lo;
  }

  // Where a selection boundary falls in the text.
  function offsetOf(m, container, offset) {
    var i = m.nodes.indexOf(container), probe, lo = 0, hi = m.nodes.length, mid;
    if (i >= 0) return m.starts[i] + Math.min(offset, m.lens[i]);
    try {
      probe = document.createRange();
      probe.setStart(container, offset);
      probe.collapse(true);
      while (lo < hi) { mid = (lo + hi) >> 1; if (probe.comparePoint(m.nodes[mid], 0) >= 0) hi = mid; else lo = mid + 1; }
    } catch (e) { return -1; }
    return lo < m.nodes.length ? m.starts[lo] : m.text.length;
  }

  // Where a highlight's quote is in the text now, or -1. When the quote appears more
  // than once, the place whose surroundings match best wins, then the nearest one.
  function locate(h, text) {
    var q = h.q, p = h.p, x = h.x, best = -1, bestFit = -1, i, f;
    function fit(i) {
      var n = 0, k;
      for (k = 1; k <= p.length && text.charAt(i - k) === p.charAt(p.length - k); k++) n++;
      for (k = 0; k < x.length && text.charAt(i + q.length + k) === x.charAt(k); k++) n++;
      return n;
    }
    if (text.substr(h.s, q.length) === q && fit(h.s) === p.length + x.length) return h.s;
    for (i = text.indexOf(q); i >= 0; i = text.indexOf(q, i + 1)) {
      f = fit(i);
      if (f > bestFit || (f === bestFit && Math.abs(i - h.s) < Math.abs(best - h.s))) { best = i; bestFit = f; }
    }
    return best;
  }

  // ---------- drawing the highlights into the note ----------

  var css = document.createElement("style");
  css.textContent =
    "mark.nhl{all:unset;background:var(--nhl);border-radius:2px;cursor:pointer;-webkit-box-decoration-break:clone;box-decoration-break:clone;-webkit-print-color-adjust:exact;print-color-adjust:exact}" +
    "mark.nhl-y{--nhl:rgba(255,214,10,.45)}mark.nhl-g{--nhl:rgba(72,199,116,.42)}mark.nhl-b{--nhl:rgba(84,160,255,.42)}mark.nhl-p{--nhl:rgba(255,105,180,.4)}" +
    "mark.nhl-c{box-shadow:inset 0 -2px 0 currentColor}" +   // underlined: has a comment
    "mark.nhl{transition:outline-color .4s}mark.nhl-flash{outline:2px solid #2f9e7f;outline-offset:2px}" +
    "@media print{#notes-annotate{display:none!important}}";
  (document.head || document.documentElement).appendChild(css);

  function clear() {
    var marks = document.querySelectorAll("mark.nhl"), parents = [], i, mark, parent;
    for (i = 0; i < marks.length; i++) {
      mark = marks[i]; parent = mark.parentNode;
      while (mark.firstChild) parent.insertBefore(mark.firstChild, mark);
      parent.removeChild(mark);
      if (parents[parents.length - 1] !== parent) parents.push(parent);
    }
    parents.forEach(function (p) { p.normalize(); });
  }

  // White space between blocks, table rows or flex items is layout, not text: wrapping it
  // would add a box. Only white space sitting between inline content is highlighted.
  function inline(node) {
    return !!node && (node.nodeType === 3 || (node.nodeType === 1 && /^inline/.test(getComputedStyle(node).display)));
  }

  function wrap(piece, ids) {
    if (!/\S/.test(piece.data) && !(inline(piece.previousSibling) && inline(piece.nextSibling))) return;
    var mark = document.createElement("mark");
    mark.className = "nhl nhl-" + data[ids[0]].c + (ids.some(function (id) { return data[id].n; }) ? " nhl-c" : "");
    mark.setAttribute("data-hl", ids.join(" "));
    piece.parentNode.insertBefore(mark, piece);
    mark.appendChild(piece);
    painted++;
  }

  // Wrap the text from a to b. Called from the end of the note backwards, so the
  // text nodes before `a` are still exactly as the model describes them.
  function paint(m, a, b, ids) {
    var first = nodeAt(m, a), i = nodeAt(m, b - 1), from, to, piece;
    for (; i >= first; i--) {
      from = Math.max(a - m.starts[i], 0);
      to = Math.min(b - m.starts[i], m.lens[i]);
      if (to <= from) continue;
      piece = from ? m.nodes[i].splitText(from) : m.nodes[i];
      if (to - from < piece.data.length) piece.splitText(to - from);
      wrap(piece, ids);
    }
  }

  function draw() {
    clear();
    painted = 0;
    var m = model(), ids = Object.keys(data), cuts = [], i;
    where = {};
    ids.forEach(function (id) {
      var s = locate(data[id], m.text);
      if (s < 0) return;
      where[id] = [s, s + data[id].q.length];
      cuts.push(s, s + data[id].q.length);
    });
    // Highlights may overlap. Cut the text at every start and end, and give each piece
    // the highlights covering it; the shortest one is on top (its colour, and it opens on a tap).
    cuts.sort(function (a, b) { return a - b; });
    function onTop(a, b) { return data[a].q.length - data[b].q.length || data[b].t - data[a].t; }
    function covering(a, b) {
      return ids.filter(function (id) { return where[id] && where[id][0] <= a && where[id][1] >= b; }).sort(onTop);
    }
    for (i = cuts.length - 2; i >= 0; i--) {
      if (cuts[i] === cuts[i + 1]) continue;
      var over = covering(cuts[i], cuts[i + 1]);
      if (over.length) paint(m, cuts[i], cuts[i + 1], over);
    }
    order = ids.sort(function (a, b) {
      var x = where[a], y = where[b];
      return x && y ? x[0] - y[0] || x[1] - y[1] : x ? -1 : y ? 1 : data[a].t - data[b].t;
    });
    refresh();
  }

  function marksOf(id) { return [].slice.call(document.querySelectorAll('mark.nhl[data-hl~="' + id + '"]')); }

  // ---------- interface (in a shadow root, so note styles and ours never mix) ----------

  function dots() {
    return Object.keys(COLORS).map(function (c) {
      return '<button type="button" class="dot ' + c + '" data-c="' + c + '" title="' + COLORS[c] + '" aria-label="' + COLORS[c] + ' highlight"></button>';
    }).join("");
  }

  host.id = "notes-annotate";
  host.style.cssText = "all:initial;position:fixed;top:0;left:0;width:0;height:0;z-index:2147483001";
  var root = host.attachShadow({ mode: "open" });
  root.innerHTML =
    "<style>" +
    "*{box-sizing:border-box}[hidden]{display:none!important}" +
    ".bar,.pill,.card,.panel{font:14px/1.4 system-ui,-apple-system,'Segoe UI',sans-serif;color:#ecece8}" +
    "button{font:inherit;color:inherit;cursor:pointer;transition:background-color .15s,border-color .15s,transform .12s,box-shadow .15s}button:active{transform:scale(.96)}" +
    "button:focus-visible,textarea:focus-visible{outline:2px solid #8fc7b3;outline-offset:2px}.card,.panel{outline:0}" +
    ".y{--c:#ffd60a}.g{--c:#48c774}.b{--c:#54a0ff}.p{--c:#ff69b4}" +
    ".dot{width:26px;height:26px;padding:0;border-radius:50%;border:2px solid #1e1e1c;background:var(--c)}" +
    ".dot:hover,.dot[aria-pressed=true]{box-shadow:0 0 0 2px #fff}.dot:hover{transform:scale(1.1)}" +
    ".text{min-height:30px;padding:5px 12px;border-radius:999px;border:1px solid #4a4a45;background:transparent}.text:hover{background:#2e2e2b}" +
    ".primary{background:#8fc7b3;border-color:#8fc7b3;color:#14201c;font-weight:600}.primary:hover{background:#a5d6c4}" +
    ".danger{color:#ff9b8f}" +
    ".bar{position:fixed;z-index:5;display:flex;align-items:center;gap:7px;padding:6px 9px;background:#1e1e1c;border:1px solid #3a3a36;border-radius:999px;box-shadow:0 4px 18px rgba(0,0,0,.35);white-space:nowrap;animation:pop .18s cubic-bezier(.2,.8,.2,1)}" +
    ".bar.low{left:50%;transform:translateX(-50%);bottom:calc(max(14px,env(safe-area-inset-bottom)) + 54px)}" +
    // Entrances use the separate translate and scale properties, which leave the transforms used for placing alone.
    "@keyframes pop{from{opacity:0;translate:0 6px;scale:.96}}@keyframes side{from{opacity:0;translate:28px 0}}@keyframes up{from{opacity:0;translate:0 28px}}" +
    ".pill{position:fixed;z-index:1;right:calc(max(14px,env(safe-area-inset-right)) + 88px);bottom:max(14px,env(safe-area-inset-bottom));padding:10px 14px;border-radius:999px;border:1px solid rgba(255,255,255,.25);background:rgba(28,28,26,.86);-webkit-backdrop-filter:blur(8px);backdrop-filter:blur(8px);color:#fff;font:500 13px/1.2 system-ui,-apple-system,'Segoe UI',sans-serif;box-shadow:0 2px 10px rgba(0,0,0,.25)}" +
    ".pill:hover,.pill[aria-expanded=true]{background:#2f5d50}" +
    ".pill{transition:transform .28s cubic-bezier(.2,.8,.2,1),opacity .2s,background-color .15s}.pill.away{transform:translateY(80px);opacity:0;pointer-events:none}" +
    ".pill.warn::after{content:'';display:inline-block;width:8px;height:8px;margin-left:7px;border-radius:50%;background:#ff9b8f}" +
    ".toast{animation:pop .22s cubic-bezier(.2,.8,.2,1);position:fixed;z-index:6;left:50%;transform:translateX(-50%);bottom:calc(max(14px,env(safe-area-inset-bottom)) + 54px);display:flex;align-items:center;gap:10px;padding:7px 8px 7px 14px;background:#1e1e1c;border:1px solid #3a3a36;border-radius:999px;box-shadow:0 4px 18px rgba(0,0,0,.35);white-space:nowrap;font:14px/1.4 system-ui,-apple-system,'Segoe UI',sans-serif;color:#ecece8}" +
    ".warnline{margin:0;padding:10px 14px;font-size:13px;color:#ff9b8f;border-bottom:1px solid #3a3a36}" +
    "@media (prefers-reduced-motion:reduce){*{transition:none!important;animation:none!important}}" +
    ".card{position:fixed;z-index:4;width:min(340px,calc(100vw - 16px));padding:12px;background:#1e1e1c;border:1px solid #3a3a36;border-radius:14px;box-shadow:0 8px 30px rgba(0,0,0,.4);animation:pop .2s cubic-bezier(.2,.8,.2,1)}" +
    ".card.sheet{left:8px;right:8px;bottom:8px;width:auto;max-width:440px;margin:0 auto}" +
    ".quote{margin:0 0 10px;padding-left:9px;border-left:3px solid var(--c);font-size:13px;color:#b9b9b2;max-height:5.6em;overflow:hidden}" +
    ".gone{margin:0 0 10px;font-size:13px;color:#ff9b8f}" +
    ".row{display:flex;align-items:center;gap:8px}.row .grow{flex:1}" +
    "textarea{display:block;width:100%;min-height:76px;margin:10px 0;padding:8px 10px;resize:vertical;font:16px/1.4 system-ui,-apple-system,'Segoe UI',sans-serif;color:inherit;background:#141413;border:1px solid #3a3a36;border-radius:8px}" +
    ".panel{position:fixed;z-index:2;top:0;right:0;bottom:0;width:min(380px,100vw);display:flex;flex-direction:column;background:#1e1e1c;border-left:1px solid #3a3a36;box-shadow:-8px 0 30px rgba(0,0,0,.3);animation:side .28s cubic-bezier(.2,.8,.2,1)}" +
    ".panel header{display:flex;align-items:center;gap:8px;padding:12px 14px;border-bottom:1px solid #3a3a36}" +
    "h2{flex:1;margin:0;font-size:16px}" +
    ".empty{margin:0;padding:16px 14px;color:#a3a39c}" +
    "ol{flex:1;list-style:none;margin:0;padding:0 0 60px;overflow:auto;overscroll-behavior:contain}" +
    ".item{display:block;width:100%;padding:12px 14px 12px 11px;text-align:left;background:transparent;border:0;border-radius:0;border-left:3px solid var(--c);border-bottom:1px solid #2c2c29}.item:hover{background:#282826}.item:active{transform:none}" +
    ".item span{display:block}.item .q{color:#b9b9b2}.item .n{margin-top:6px;white-space:pre-wrap;overflow-wrap:anywhere}.item .gone{margin:6px 0 0}" +
    "@media (max-width:640px){.panel{top:auto;left:0;width:auto;max-height:72vh;border-left:0;border-top:1px solid #3a3a36;border-radius:18px 18px 0 0;padding-bottom:env(safe-area-inset-bottom);animation-name:up}}" +
    "@media (pointer:coarse){.dot{width:36px;height:36px}.text{min-height:40px;padding:8px 15px}}" +
    "</style>" +
    '<div class="bar" id="bar" role="toolbar" aria-label="Highlight the selected text" hidden>' +
      '<span class="row" id="bar-tools">' + dots() + '<button type="button" class="text" id="bar-note">Comment</button></span>' +
      '<span id="bar-long" hidden>Too long to highlight. Select a shorter passage.</span>' +
    "</div>" +
    '<button type="button" class="pill" id="open" aria-expanded="false">Highlights</button>' +
    '<div class="card" id="card" role="dialog" aria-label="Highlight" tabindex="-1" hidden>' +
      '<p class="quote" id="quote"></p>' +
      '<p class="gone" id="gone" hidden>This text is no longer in the note.</p>' +
      '<div class="row" id="colors">' + dots() + "</div>" +
      '<textarea id="note" maxlength="' + MAX + '" placeholder="Add a comment" aria-label="Comment"></textarea>' +
      '<div class="row"><button type="button" class="text danger" id="del">Delete</button><span class="grow"></span><button type="button" class="text primary" id="done">Done</button></div>' +
    "</div>" +
    '<aside class="panel" id="panel" aria-label="Highlights and comments" tabindex="-1" hidden>' +
      '<header><h2>Highlights</h2><button type="button" class="text" id="copy">Copy all</button><button type="button" class="text" id="close">Close</button></header>' +
      '<p class="warnline" id="sync-warn" role="status" hidden></p>' +
      '<p class="empty" id="empty">Nothing highlighted yet. Select any text in this note to highlight it, then tap the highlight to add a comment. On a keyboard, H highlights the selection.</p>' +
      '<ol id="list"></ol>' +
    "</aside>" +
    '<div class="toast" id="toast" role="status" hidden><span>Highlight deleted</span><button type="button" class="text primary" id="undo">Undo</button></div>';
  document.body.appendChild(host);

  function $(id) { return root.getElementById(id); }
  var bar = $("bar"), pill = $("open"), card = $("card"), note = $("note"), panel = $("panel"), list = $("list");
  var coarse = window.matchMedia ? window.matchMedia("(pointer: coarse)") : { matches: false };
  var pending = null;   // the selection the toolbar is offering to highlight
  var editing = null;   // id of the highlight open in the card
  var selTimer = 0, noteTimer = 0, holdUntil = 0, mouseDown = false;

  function brief(text, max) {
    text = text.replace(/\s+/g, " ").trim();
    return max && text.length > max ? text.slice(0, max).trim() + "..." : text;
  }
  function clamp(v, lo, hi) { return Math.max(lo, Math.min(v, hi)); }
  function pageWidth() { return document.documentElement.clientWidth || window.innerWidth; }
  function narrow() { return window.innerWidth <= 640; }

  // ----- toolbar shown for a selection -----

  function selected() {
    var sel = window.getSelection(), range, m, s, e, text;
    if (!sel || !sel.rangeCount || sel.isCollapsed) return null;
    range = sel.getRangeAt(0);
    if (host.contains(range.commonAncestorContainer)) return null;
    m = model();
    s = offsetOf(m, range.startContainer, range.startOffset);
    e = offsetOf(m, range.endContainer, range.endOffset);
    if (s < 0 || e <= s) return null;
    text = m.text.slice(s, e);
    s += text.length - text.replace(/^\s+/, "").length;
    e -= text.length - text.replace(/\s+$/, "").length;
    if (e <= s) return null;
    return { s: s, q: m.text.slice(s, e), p: m.text.slice(Math.max(0, s - CONTEXT), s), x: m.text.slice(e, e + CONTEXT), range: range };
  }

  function hideBar() { bar.hidden = true; pending = null; }

  function placeBar() {
    if (bar.hidden || !pending) return;
    // On touch screens the system's own selection menu sits by the text, so ours stays at the bottom.
    if (coarse.matches) { bar.className = "bar low"; bar.style.left = bar.style.top = ""; return; }
    var rects = pending.range.getClientRects(), r = rects[0], last = rects[rects.length - 1];
    if (!r) { hideBar(); return; }
    var w = bar.offsetWidth, h = bar.offsetHeight, top = r.top - h - 8;
    if (top < 8) top = last.bottom + 8;
    bar.className = "bar";
    bar.style.top = clamp(top, 8, window.innerHeight - h - 8) + "px";
    bar.style.left = clamp(r.left + r.width / 2 - w / 2, 8, pageWidth() - w - 8) + "px";
  }

  function showBar() {
    var sel = selected();
    if (!sel) { if (Date.now() > holdUntil) hideBar(); return; }
    pending = sel;
    $("bar-tools").hidden = sel.q.length > MAX;
    $("bar-long").hidden = sel.q.length <= MAX;
    bar.hidden = false;
    placeBar();
  }

  // Pressing the toolbar must not clear the selection it is about to use.
  bar.addEventListener("pointerdown", function (e) { e.preventDefault(); holdUntil = Date.now() + 700; });
  bar.addEventListener("mousedown", function (e) { e.preventDefault(); });
  var lastColor = "y";   // the colour the H key and the Comment button use: the one picked last
  function create(color, comment) {
    var sel = pending, id;
    if (!sel || sel.q.length > MAX) return;
    id = Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
    hideBar();
    try { window.getSelection().removeAllRanges(); } catch (err) {}
    change(function (d) {
      d[id] = { s: sel.s, q: sel.q, p: sel.p, x: sel.x, c: color, n: "", t: Date.now() };
    });
    if (comment) openCard(id, true);
  }
  bar.addEventListener("click", function (e) {
    var button = e.target.closest("button"), color;
    if (!button) return;
    color = button.getAttribute("data-c");
    if (color) lastColor = color;
    create(lastColor, button.id === "bar-note");
  });

  document.addEventListener("selectionchange", function () {
    clearTimeout(selTimer);
    selTimer = setTimeout(function () { if (!mouseDown) showBar(); }, 250);
  });
  document.addEventListener("pointerdown", function (e) { if (e.target !== host) mouseDown = e.pointerType === "mouse"; }, true);
  function released() { mouseDown = false; clearTimeout(selTimer); selTimer = setTimeout(showBar, 30); }
  document.addEventListener("pointerup", released, true);
  document.addEventListener("pointercancel", released, true);

  // ----- card for one highlight: colour, comment, delete -----

  function placeCard() {
    if (card.hidden) return;
    var marks = marksOf(editing), last = marks.length && marks[marks.length - 1].getClientRects();
    var r = last && last[last.length - 1], first = marks.length && marks[0].getClientRects()[0];
    var sheet = narrow() || !r || !first;
    card.classList.toggle("sheet", sheet);
    if (sheet) {
      // Stay above the on-screen keyboard.
      var vv = window.visualViewport, gap = vv ? Math.max(0, window.innerHeight - vv.height - vv.offsetTop) : 0;
      card.style.top = card.style.left = "";
      card.style.bottom = gap + 8 + "px";
      return;
    }
    var w = card.offsetWidth, h = card.offsetHeight, top = r.bottom + 8;
    if (top + h > window.innerHeight - 8) top = first.top - h - 8;
    card.style.bottom = "";
    card.style.top = clamp(top, 8, Math.max(8, window.innerHeight - h - 8)) + "px";
    card.style.left = clamp(r.left, 8, Math.max(8, pageWidth() - w - 8)) + "px";
  }

  function paintCard() {
    var h = data[editing], buttons = $("colors").children, i;
    $("quote").className = "quote " + h.c;
    for (i = 0; i < buttons.length; i++) buttons[i].setAttribute("aria-pressed", buttons[i].getAttribute("data-c") === h.c);
  }

  function commit() {
    clearTimeout(noteTimer);
    var id = editing, text = note.value.trim().slice(0, MAX);
    if (id && data[id] && data[id].n !== text) change(function (d) { if (d[id]) d[id].n = text; });
  }

  function closeCard() {
    if (!editing) return;
    commit();
    editing = null;
    card.hidden = true;
  }

  function openCard(id, typing) {
    closeCard();
    if (!data[id]) return;
    editing = id;
    $("quote").textContent = brief(data[id].q, 220);
    $("gone").hidden = !!where[id];
    note.value = data[id].n;
    paintCard();
    card.hidden = false;
    placeCard();
    try { (typing ? note : card).focus({ preventScroll: true }); } catch (e) {}
  }

  note.addEventListener("input", function () { clearTimeout(noteTimer); noteTimer = setTimeout(commit, 600); });
  $("done").addEventListener("click", closeCard);
  $("colors").addEventListener("click", function (e) {
    var c = e.target.getAttribute("data-c"), id = editing;
    if (!c || !id) return;
    change(function (d) { if (d[id]) d[id].c = c; });
    if (data[id]) { paintCard(); placeCard(); }
  });
  // Deleting is immediate, and can be taken back for a few seconds.
  var toast = $("toast"), undone = null, toastTimer = 0;
  function hideToast() { clearTimeout(toastTimer); toast.hidden = true; undone = null; }
  $("del").addEventListener("click", function () {
    var id = editing, kept;
    if (!id) return;
    commit();   // so that Undo brings back the comment as it was just typed
    kept = data[id];
    editing = null;
    card.hidden = true;
    change(function (d) { delete d[id]; });
    if (!kept) return;
    undone = { id: id, h: kept };
    toast.firstChild.textContent = kept.n ? "Highlight and comment deleted" : "Highlight deleted";
    toast.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(hideToast, 7000);
  });
  $("undo").addEventListener("click", function () {
    var u = undone;
    hideToast();
    if (u) change(function (d) { d[u.id] = u.h; });
  });

  // A tap on a highlight opens it; a tap anywhere else in the note closes the card.
  // Highlights inside links and section headers are left to do what those do, and are
  // opened from the list instead.
  document.addEventListener("click", function (e) {
    var target = e.target, mark, sel;
    if (target === host || !target.closest) return;
    mark = target.closest("mark.nhl");
    sel = window.getSelection();
    if (mark && !mark.closest("a[href], summary, label") && !(sel && !sel.isCollapsed)) openCard(mark.getAttribute("data-hl").split(" ")[0]);
    else closeCard();
  });

  // ----- list of every highlight in this note -----

  function refresh() {
    var n = order.length;
    pill.textContent = !n ? "Highlights" : n === 1 ? "1 highlight" : n + " highlights";
    if (editing && !data[editing]) { editing = null; card.hidden = true; }   // deleted on another device
    if (panel.hidden) return;
    $("empty").hidden = !!n;
    $("copy").hidden = !n;
    list.textContent = "";
    order.forEach(function (id) {
      var h = data[id], li = document.createElement("li"), item = document.createElement("button");
      function line(cls, text) { var s = document.createElement("span"); s.className = cls; s.textContent = text; item.appendChild(s); }
      item.type = "button";
      item.className = "item " + h.c;
      line("q", brief(h.q, 260));
      if (h.n) line("n", h.n);
      if (!where[id]) line("gone", "This text is no longer in the note.");
      item.addEventListener("click", function () { go(id); });
      li.appendChild(item);
      list.appendChild(li);
    });
  }

  function closePanel() { panel.hidden = true; pill.setAttribute("aria-expanded", "false"); }
  pill.addEventListener("click", function () {
    if (!panel.hidden) { closePanel(); return; }
    closeCard();
    panel.hidden = false;
    pill.setAttribute("aria-expanded", "true");
    refresh();
    try { panel.focus({ preventScroll: true }); } catch (e) {}
  });
  $("close").addEventListener("click", closePanel);

  // Everything as Markdown, for pasting into other notes.
  $("copy").addEventListener("click", function () {
    var button = this, lines = ["# " + document.title, ""];
    order.forEach(function (id) {
      lines.push("> " + brief(data[id].q), "");
      if (data[id].n) lines.push(data[id].n, "");
    });
    function say(text) { button.textContent = text; setTimeout(function () { button.textContent = "Copy all"; }, 1600); }
    try { navigator.clipboard.writeText(lines.join("\n")).then(function () { say("Copied"); }, function () { say("Could not copy"); }); }
    catch (e) { say("Could not copy"); }
  });

  // Bring a highlight on screen: open the collapsed sections around it, and for a note
  // that shows one section at a time, ask it for that section the way its own links do.
  function reveal(el) {
    var a, shut = null, name;
    for (a = el.parentElement; a && a !== document.body; a = a.parentElement) {
      if (a.tagName === "DETAILS") a.open = true;
      if (a.hidden) shut = a;
    }
    name = shut && (shut.id || shut.getAttribute("data-slug"));
    if (name) { try { location.hash = "#" + name; } catch (e) {} }
  }

  function go(id) {
    var marks = marksOf(id);
    if (narrow()) closePanel();
    if (!marks.length) { openCard(id); return; }
    reveal(marks[0]);
    setTimeout(function () {
      var now = marksOf(id);
      if (!now.length) return;
      now[0].scrollIntoView({ block: "center", behavior: "instant" });
      now.forEach(function (m) { m.classList.add("nhl-flash"); });
      setTimeout(function () { now.forEach(function (m) { m.classList.remove("nhl-flash"); }); }, 1500);
      openCard(id);
    }, 80);
  }

  // ----- keys, layout, staying up to date -----

  function escape() {
    if (editing) closeCard(); else if (!panel.hidden) closePanel(); else hideBar();
  }
  // Keys typed in the comment box must not reach the note (some notes have shortcuts such as "/").
  ["keydown", "keyup", "keypress"].forEach(function (type) {
    root.addEventListener(type, function (e) {
      e.stopPropagation();
      if (type === "keydown" && e.key === "Escape") escape();
    });
  });
  document.addEventListener("keydown", function (e) { if (e.key === "Escape") escape(); });
  // H highlights the selected text in the colour used last. Caught first, so a note's own shortcuts do not also act on it.
  document.addEventListener("keydown", function (e) {
    var t = e.target;
    if ((e.key !== "h" && e.key !== "H") || e.ctrlKey || e.metaKey || e.altKey || bar.hidden || !pending) return;
    if (t && (/^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName) || t.isContentEditable)) return;
    e.preventDefault();
    e.stopPropagation();
    create(lastColor, false);
  }, true);

  function layout() {
    // Sit just left of the "Notes" link that build.py adds.
    var home = document.getElementById("notes-home"), r = home && home.getBoundingClientRect();
    if (r && r.width) pill.style.right = Math.max(8, pageWidth() - r.left + 8) + "px";
    placeBar();
    placeCard();
  }
  function follow() { placeBar(); placeCard(); }
  window.addEventListener("resize", layout);
  window.addEventListener("scroll", follow, true);
  if (window.visualViewport) {
    window.visualViewport.addEventListener("resize", placeCard);
    window.visualViewport.addEventListener("scroll", placeCard);
  }

  // The two buttons at the bottom right cover text, so they step aside while you read
  // down the note, and come back when you scroll up, reach the end, or tab to them.
  var lastY = 0, away = false, home = document.getElementById("notes-home");
  function setAway(v) {
    if (away === v) return;
    away = v;
    pill.classList.toggle("away", v);
    if (home) home.classList.toggle("away", v);
  }
  window.addEventListener("scroll", function (e) {
    var sc = e.target === document || e.target === window ? document.scrollingElement : e.target, y, moved;
    if (!sc || sc.nodeType !== 1 || sc.clientHeight < window.innerHeight * 0.6) return;   // not a sidebar or a code block
    y = sc.scrollTop; moved = y - lastY;
    if (Math.abs(moved) < 12) return;
    lastY = y;
    setAway(moved > 0 && y > 200 && y + sc.clientHeight < sc.scrollHeight - 60 && panel.hidden && card.hidden);
  }, true);
  pill.addEventListener("focus", function () { setAway(false); });
  if (home) home.addEventListener("focus", function () { setAway(false); });

  // Sync is set up but failing: say so here, since the index is the only other place that shows it.
  function syncState() {
    var s = window.NotesSync, st = s && s.config() && s.status();
    var bad = !!st && !st.ok && navigator.onLine !== false && !/^Offline/.test(st.error || "");
    pill.classList.toggle("warn", bad);
    pill.title = bad ? "Sync problem" : "";
    $("sync-warn").hidden = !bad;
    $("sync-warn").textContent = bad ? "Not syncing: " + st.error + " Your highlights are safe on this device. To fix it, open Notes and press Sync." : "";
  }
  window.addEventListener("notes-sync", syncState);
  window.addEventListener("online", syncState);
  window.addEventListener("offline", syncState);
  syncState();

  // Highlights changed somewhere else: another device (through sync.js) or another tab.
  function reload() { data = load(); draw(); placeCard(); }
  if (window.NotesSync && window.NotesSync.watch) window.NotesSync.watch(KEY, reload);
  window.addEventListener("storage", function (e) { if (e.key === KEY || e.key === null) reload(); });

  // A note may still rebuild parts of itself after this runs (code colouring, for
  // example), which drops the highlights inside those parts. Look again once it settles.
  function settle() {
    if (document.querySelectorAll("mark.nhl").length !== painted || order.some(function (id) { return !where[id]; })) draw();
  }
  document.addEventListener("DOMContentLoaded", settle);
  window.addEventListener("load", settle);

  layout();
  draw();

  // Opened from the highlights page (note.html?hl=<id>): go to that highlight. The
  // parameter is dropped from the address, so a reload does not jump again.
  (function () {
    var params, id;
    try { params = new URLSearchParams(location.search); id = params.get("hl"); } catch (e) { return; }
    if (!id) return;
    params.delete("hl");
    try { history.replaceState(null, "", location.pathname + (params.toString() ? "?" + params : "") + location.hash); } catch (e) {}
    if (data[id]) setTimeout(function () { go(id); }, 0);
  })();
})();
