// Optional sync of reading progress, highlights and comments between devices.
// tools/build.py copies this file into the site and loads it on the index and at the
// top of every note.
//
// Notes keep their progress in localStorage, each under its own key, and annotate.js
// keeps each note's highlights the same way. This script
// watches those reads and writes, and (only once a Worker address and token have
// been entered on the index page) mirrors them to a Cloudflare Worker backed by D1.
// See tools/sync-worker/ and the README.
//
// A stored value is split into fields (one per chapter or checkbox), each with the
// time it last changed. Devices merge field by field and the newest change wins, so
// marking chapter 3 on a phone never undoes chapter 5 marked on a laptop.
(function () {
  "use strict";
  if (window.NotesSync) return;

  var ls;
  try { ls = window.localStorage; ls.getItem("notes-sync:config"); } catch (e) { return; }

  var PREFIX = "notes-sync:", CONFIG = PREFIX + "config", META = PREFIX + "meta", STATUS = PREFIX + "status";
  var LOCAL_ONLY = { "install-dismissed": 1, "install-seen": 1, "notes-theme": 1, "notes-view": 1, "notes-searches": 1, "notes-revise-open": 1 };   // per-device choices that should not travel

  // The theme picked on the index page: "light" or "dark" under "notes-theme"; nothing
  // stored means follow the device. It is set here, before the page draws, as data-theme
  // on <html>, which the index, the highlights page and the notes' own styles all read.
  var theme = ls.getItem("notes-theme");
  if (theme === "light" || theme === "dark") {
    document.documentElement.setAttribute("data-theme", theme);
    document.addEventListener("DOMContentLoaded", function () {
      [].forEach.call(document.querySelectorAll('meta[name="theme-color"]'), function (m) {
        m.content = theme === "dark" ? "#161615" : "#fafaf8";
      });
    });
  }
  var HOME = new URL(".", (document.currentScript && document.currentScript.src) || location.href).href;

  var proto = Object.getPrototypeOf(ls);
  var rawGet = proto.getItem, rawSet = proto.setItem, rawRemove = proto.removeItem;
  var own = Object.prototype.hasOwnProperty;

  function read(key, fallback) {
    try { var v = JSON.parse(rawGet.call(ls, key)); return v == null ? fallback : v; } catch (e) { return fallback; }
  }
  function write(key, value) { try { rawSet.call(ls, key, JSON.stringify(value)); } catch (e) {} }
  function tracked(key) { return key.indexOf(PREFIX) !== 0 && !own.call(LOCAL_ONLY, key) && key !== "__proto__"; }
  function same(a, b) { return JSON.stringify(a) === JSON.stringify(b); }

  // "a": a list of ids, "o": an object of id -> value, "r": anything else, kept whole.
  function fieldsOf(text) {
    var v, kind = "r", fields = {};
    if (text == null) return { kind: null, fields: fields };
    try { v = JSON.parse(text); } catch (e) {}
    if (Array.isArray(v) && v.every(function (x) { return typeof x === "string"; })) {
      kind = "a";
      v.forEach(function (x) { if (x !== "__proto__") fields[x] = true; });
    } else if (v && typeof v === "object" && !Array.isArray(v)) {
      kind = "o";
      Object.keys(v).forEach(function (k) { if (k !== "__proto__") fields[k] = v[k]; });
    } else {
      fields[""] = String(text);
    }
    return { kind: kind, fields: fields };
  }

  // The reverse: the localStorage text for a store, or null when nothing is left in it.
  function textOf(store) {
    var newest = null, live = {}, f, e;
    for (f in store) { e = store[f]; if (!e.x && (!newest || e.t > newest.t)) newest = e; }
    if (!newest) return null;
    if (newest.k === "r") return String(newest.v);
    for (f in store) { e = store[f]; if (!e.x && e.k === newest.k) live[f] = e.v; }
    return JSON.stringify(newest.k === "a" ? Object.keys(live) : live);
  }

  // meta = { storageKey: { field: { t: changed at, k: kind, v: value, x: deleted, d: not yet sent } } }
  // Brings meta[key] in line with `text`. Values that were already on this device
  // before sync existed are adopted with t = 1, so anything newer elsewhere wins.
  function recordInto(meta, key, text, adopting) {
    var store = own.call(meta, key) ? meta[key] : {}, next = fieldsOf(text), now = Date.now(), changed = false;
    Object.keys(next.fields).forEach(function (f) {
      var e = store[f], v = next.fields[f];
      if (e && !e.x && e.k === next.kind && same(e.v, v)) return;
      store[f] = { t: adopting ? 1 : Math.max(now, e ? e.t + 1 : 0), k: next.kind, v: v, d: 1 };
      changed = true;
    });
    Object.keys(store).forEach(function (f) {
      var e = store[f];
      if (e.x || own.call(next.fields, f)) return;
      store[f] = { t: Math.max(now, e.t + 1), k: e.k, x: 1, d: 1 };
      changed = true;
    });
    if (changed) meta[key] = store;
    return changed;
  }

  function record(key, text) {
    try {
      var meta = read(META, {}), known = own.call(meta, key);
      if (!known && text == null) return;
      if (recordInto(meta, key, text, !known)) { write(META, meta); schedule(); }
    } catch (e) {}
  }

  // Watch what the notes do with localStorage. The real call always happens first.
  var seen = {};       // keys this page has read: if sync changes one, the page is redrawn
  var watchers = {};   // keys whose reader redraws by itself (see watch), so no reload is needed
  proto.getItem = function (key) {
    var value = rawGet.apply(this, arguments);
    if (this === ls && tracked(String(key))) { seen[String(key)] = 1; record(String(key), value); }
    return value;
  };
  proto.setItem = function (key, value) {
    rawSet.apply(this, arguments);
    if (this === ls && tracked(String(key))) record(String(key), String(value));
  };
  proto.removeItem = function (key) {
    rawRemove.apply(this, arguments);
    if (this === ls && tracked(String(key))) record(String(key), null);
  };

  function config() {
    var c = read(CONFIG, null);
    return c && typeof c.url === "string" && typeof c.token === "string" && c.url && c.token ? c : null;
  }
  function status() { return read(STATUS, null); }
  function setStatus(s) {
    write(STATUS, s);
    try { window.dispatchEvent(new Event("notes-sync")); } catch (e) {}
  }

  function pending(meta) {
    var out = [];
    Object.keys(meta).forEach(function (s) {
      Object.keys(meta[s]).forEach(function (f) {
        var e = meta[s][f];
        if (e.d) out.push({ s: s, f: f, k: e.k, v: e.x ? null : JSON.stringify(e.v), t: e.t });
      });
    });
    return out;
  }

  // Fold the server's rows into this device. Returns the storage keys whose value changed.
  function merge(rows, sent) {
    var meta = read(META, {}), touched = {};
    // What was sent has arrived, unless it was changed again while the request was out.
    sent.forEach(function (r) {
      var e = own.call(meta, r.s) && meta[r.s][r.f];
      if (e && e.t === r.t) delete e.d;
    });
    rows.forEach(function (r) {
      if (!r || typeof r.s !== "string" || typeof r.f !== "string" || typeof r.t !== "number") return;
      if (!tracked(r.s) || r.f === "__proto__" || !/^[aor]$/.test(r.k)) return;
      // First sight of this note on this device: keep what is already here, then merge.
      if (!own.call(meta, r.s)) { meta[r.s] = {}; recordInto(meta, r.s, rawGet.call(ls, r.s), true); }
      var store = meta[r.s], e = own.call(store, r.f) ? store[r.f] : null, gone = r.v == null, v;
      if (e && e.t > r.t) return;   // this device has the newer change
      if (!gone) { try { v = JSON.parse(r.v); } catch (err) { return; } }
      if (!e || !!e.x !== gone || e.k !== r.k || !same(e.v, v)) touched[r.s] = 1;
      store[r.f] = gone ? { t: r.t, k: r.k, x: 1 } : { t: r.t, k: r.k, v: v };
    });
    write(META, meta);
    Object.keys(touched).forEach(function (key) {
      var text = textOf(meta[key]);
      try { if (text == null) rawRemove.call(ls, key); else rawSet.call(ls, key, text); } catch (e) {}
    });
    return Object.keys(touched);
  }

  var running = null, again = false, timer = 0, lastTry = 0;

  function sync(leaving) {
    var c = config();
    if (!c) return Promise.resolve(null);
    if (running) { again = true; return running; }
    lastTry = Date.now();
    var sent = pending(read(META, {}));
    running = fetch(c.url, {
      method: "POST",
      headers: { "Content-Type": "application/json", "Authorization": "Bearer " + c.token },
      body: JSON.stringify({ entries: sent }),
      keepalive: leaving === true
    }).then(function (res) {
      if (res.status === 401) throw new Error("The sync token was not accepted.");
      if (!res.ok) throw new Error("The sync server answered with an error (" + res.status + ").");
      return res.json();
    }, function () {
      throw new Error(navigator.onLine === false ? "Offline. Changes will sync when you are back online." : "Could not reach the sync server.");
    }).then(function (data) {
      if (!data || !Array.isArray(data.entries)) throw new Error("That address did not answer like a notes sync Worker.");
      var changed = merge(data.entries, sent);
      setStatus({ ok: 1, at: Date.now() });
      // A note draws its progress once, when it loads. If that progress just changed, load it again.
      if (changed.some(function (key) { return own.call(seen, key) && !own.call(watchers, key); })) { location.reload(); return; }
      changed.forEach(function (key) { if (own.call(watchers, key)) { try { watchers[key](key); } catch (e) {} } });
    }).catch(function (err) {
      setStatus({ ok: 0, at: Date.now(), error: String(err && err.message || err) });
    }).then(function () {
      running = null;
      if (again || pending(read(META, {})).length && status() && status().ok) { again = false; schedule(); }
      return status();
    });
    return running;
  }

  function schedule() {
    if (!config()) return;
    clearTimeout(timer);
    timer = setTimeout(function () { timer = 0; sync(); }, 1500);
  }

  function connect(url, token) {
    var parsed;
    try { parsed = new URL(url); } catch (e) {}
    var local = parsed && /^(localhost|127\.0\.0\.1)$/.test(parsed.hostname);
    if (!parsed || !(parsed.protocol === "https:" || (parsed.protocol === "http:" && local))) {
      return Promise.resolve({ ok: 0, at: Date.now(), error: "The Worker address must start with https://" });
    }
    if (!token) return Promise.resolve({ ok: 0, at: Date.now(), error: "Enter the sync token." });
    write(CONFIG, { url: parsed.href, token: token });
    // A different server may hold nothing yet, so offer it everything this device knows.
    var meta = read(META, {});
    Object.keys(meta).forEach(function (s) { Object.keys(meta[s]).forEach(function (f) { meta[s][f].d = 1; }); });
    write(META, meta);
    return running ? running.then(function () { return sync(); }) : sync();
  }

  function disconnect() {
    clearTimeout(timer);
    try { rawRemove.call(ls, CONFIG); rawRemove.call(ls, STATUS); } catch (e) {}
    try { window.dispatchEvent(new Event("notes-sync")); } catch (e) {}
  }

  // A link that sets up another device. It carries the token, after the #, which browsers never send to a server.
  function link() {
    var c = config();
    return c ? HOME + "#sync=" + encodeURIComponent(JSON.stringify([c.url, c.token])) : "";
  }

  // For a script that can redraw what it keeps under `key`: when sync changes that key,
  // fn is called and the page is not reloaded.
  function watch(key, fn) { watchers[String(key)] = fn; }

  // The storage keys this page has read (track.js finds a note's progress with it), and
  // every key any page of the site has used (the backup on the index exports those).
  function seenKeys() { return Object.keys(seen); }
  function allKeys() { return Object.keys(read(META, {})).filter(tracked); }
  // Read a value without marking it as something this page draws (so no reload when it changes).
  function peek(key) { try { return rawGet.call(ls, String(key)); } catch (e) { return null; } }

  // Notes that were moved or renamed (tools/moved.json, filled in here by tools/build.py:
  // old path -> new path). Reading history and highlights are kept under a note's path,
  // so what this device holds under an old path is carried over to the new one, once.
  // It goes through the storage calls above, so the move reaches the other devices too.
  var MOVED = /*MOVED*/{}/*END*/;
  (function () {
    var olds = Object.keys(MOVED);
    if (!olds.length) return;
    try {
      var lib = read("notes-lib", null), changed = false;
      olds.forEach(function (old) {
        var to = MOVED[old], marks = read("notes-hl:" + old, null);
        if (marks && typeof marks === "object") {
          var there = read("notes-hl:" + to, {});
          Object.keys(there).forEach(function (id) { marks[id] = there[id]; });
          ls.setItem("notes-hl:" + to, JSON.stringify(marks));
        }
        if (rawGet.call(ls, "notes-hl:" + old) !== null) ls.removeItem("notes-hl:" + old);
        if (lib && typeof lib === "object" && own.call(lib, old)) {
          var was = lib[old], now = lib[to];
          if (!now || typeof now !== "object" || (was && (was.o || 0) > (now.o || 0))) lib[to] = was;
          delete lib[old];
          changed = true;
        }
      });
      if (changed) ls.setItem("notes-lib", JSON.stringify(lib));
    } catch (e) {}
  })();

  window.NotesSync = { config: config, status: status, sync: sync, connect: connect, disconnect: disconnect, link: link, watch: watch, seen: seenKeys, keys: allKeys, peek: peek };

  document.addEventListener("visibilitychange", function () {
    if (!config()) return;
    if (document.visibilityState === "hidden") {
      if (timer) { clearTimeout(timer); timer = 0; sync(true); }   // do not lose a change made just before leaving
    } else if (Date.now() - lastTry > 5000) {
      sync();
    }
  });
  window.addEventListener("online", function () { sync(); });
  if (config()) sync();
})();
