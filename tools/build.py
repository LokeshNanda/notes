"""Build the notes site into _site/: a searchable index plus offline (PWA) support.

Layout it expects:
    <category>/<note>.html            single-file note
    <category>/<note>/index.html      note with its own assets (images, css, js)

What it writes to _site/:
    index.html              searchable list of every note
    <category>/...          a copy of each note, with a "back to Notes" link added
    manifest.webmanifest    makes the site installable as an app
    icons/                  generated app icons
    sw.js                   service worker that stores every file for offline reading
    sync.js                 optional sync of progress and highlights (see tools/sync.js)
    annotate.js             highlights and comments on notes (see tools/annotate.js)

The notes in the repo are never modified; only the copies in _site/ are.

Run from anywhere: python tools/build.py
No dependencies beyond the Python standard library.
"""

import hashlib
import html
import json
import re
import shutil
import struct
import subprocess
import zlib
from datetime import datetime, timezone
from pathlib import Path
from urllib.parse import quote

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "_site"
SKIP_DIRS = {"tools", "node_modules"}

TITLE_RE = re.compile(r"<title[^>]*>(.*?)</title>", re.I | re.S)
META_RE = re.compile(r"<meta\s+[^>]*>", re.I | re.S)
ATTR_RE = re.compile(r"([\w:-]+)\s*=\s*(\"[^\"]*\"|'[^']*')")


def meta_tags(text):
    """Return {name: content} for every <meta name=... content=...> tag."""
    found = {}
    for tag in META_RE.findall(text):
        attrs = {k.lower(): v[1:-1] for k, v in ATTR_RE.findall(tag)}
        if "name" in attrs and "content" in attrs:
            found[attrs["name"].lower()] = html.unescape(attrs["content"]).strip()
    return found


def humanize(slug):
    return re.sub(r"[-_]+", " ", slug).strip().capitalize()


def added_date(path):
    """Date the file was first committed, falling back to its modified time."""
    try:
        out = subprocess.run(
            ["git", "log", "--diff-filter=A", "--follow", "--format=%aI", "--", str(path)],
            cwd=ROOT, capture_output=True, text=True, check=True,
        ).stdout.split()
        if out:
            return out[-1][:10]
    except (OSError, subprocess.CalledProcessError):
        pass
    return datetime.fromtimestamp(path.stat().st_mtime, timezone.utc).strftime("%Y-%m-%d")


def category_dirs():
    return [p for p in sorted(ROOT.iterdir()) if p.is_dir()
            and not p.name.startswith((".", "_")) and p.name not in SKIP_DIRS]


def collect():
    notes = []
    for category_dir in category_dirs():
        for path in sorted(category_dir.rglob("*.html")):
            rel = path.relative_to(ROOT)
            is_bundle = path.name.lower() == "index.html"
            # Inside a bundle folder, only its index.html counts as the note.
            if any((parent / "index.html").exists() for parent in path.parents
                   if parent != path.parent and category_dir in parent.parents):
                continue
            if not is_bundle and (path.parent / "index.html").exists() and path.parent != category_dir:
                continue
            text = path.read_text(encoding="utf-8", errors="replace")
            meta = meta_tags(text)
            match = TITLE_RE.search(text)
            title = html.unescape(match.group(1)).strip() if match else ""
            slug = path.parent.name if is_bundle else path.stem
            # Sub-folders (e.g. data-engineering/kafka) become tags automatically.
            folders = list((rel.parent.parent if is_bundle else rel.parent).parts[1:])
            notes.append({
                "title": " ".join(title.split()) or humanize(slug),
                "description": meta.get("description", ""),
                "tags": list(dict.fromkeys(folders + [
                    t.strip().lower() for t in meta.get("keywords", "").split(",") if t.strip()])),
                "category": category_dir.name,
                "url": rel.parent.as_posix() + "/" if is_bundle else rel.as_posix(),
                "date": added_date(path),
            })
    notes.sort(key=lambda n: (n["date"], n["title"]), reverse=True)
    return notes


PAGE = """<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Notes</title>
<meta name="theme-color" content="#fafaf8" media="(prefers-color-scheme: light)">
<meta name="theme-color" content="#161615" media="(prefers-color-scheme: dark)">
<link rel="manifest" href="manifest.webmanifest">
<link rel="icon" href="icons/icon-192.png">
<link rel="apple-touch-icon" href="icons/apple-touch-icon.png">
<meta name="mobile-web-app-capable" content="yes">
<meta name="apple-mobile-web-app-title" content="Notes">
<script src="sync.js"></script>
<style>
  :root { color-scheme: light dark; --bg:#fafaf8; --fg:#1c1c1a; --muted:#6b6b66; --line:#e4e4de; --card:#fff; --accent:#2f5d50; }
  @media (prefers-color-scheme: dark) {
    :root { --bg:#161615; --fg:#ecece8; --muted:#9a9a93; --line:#2c2c29; --card:#1e1e1c; --accent:#8fc7b3; }
  }
  * { box-sizing: border-box; }
  body { margin:0; background:var(--bg); color:var(--fg); font:16px/1.5 system-ui, -apple-system, "Segoe UI", sans-serif; }
  main { max-width: 760px; margin: 0 auto; padding: 48px 20px 80px; }
  h1 { font-size: 28px; margin: 0 0 4px; }
  .top { display:flex; align-items:center; justify-content:space-between; gap:12px; margin:0 0 24px; }
  .count { color: var(--muted); margin: 0; font-size: 14px; }
  input { width:100%; padding:12px 14px; font:inherit; color:inherit; background:var(--card); border:1px solid var(--line); border-radius:10px; }
  input:focus-visible, button:focus-visible, a:focus-visible { outline:2px solid var(--accent); outline-offset:2px; }
  .chips { display:flex; flex-wrap:wrap; gap:8px; margin:14px 0 28px; }
  button { font:inherit; font-size:14px; padding:5px 12px; border-radius:999px; border:1px solid var(--line); background:transparent; color:var(--muted); cursor:pointer; }
  button[aria-pressed="true"] { background:var(--accent); border-color:var(--accent); color:var(--bg); }
  ul { list-style:none; margin:0; padding:0; }
  li { border-top:1px solid var(--line); }
  li a { display:block; padding:14px 2px; color:inherit; text-decoration:none; }
  li a:hover .t { color: var(--accent); }
  .t { font-weight:600; }
  .d { color:var(--muted); font-size:14px; margin-top:2px; }
  .m { color:var(--muted); font-size:13px; margin-top:4px; }
  .empty { color:var(--muted); padding:24px 0; }
  .install { display:flex; flex-wrap:wrap; align-items:center; justify-content:space-between; gap:10px 16px; margin:0 0 20px; padding:12px 14px; background:var(--card); border:1px solid var(--line); border-radius:10px; font-size:15px; }
  .install[hidden] { display:none; }
  .install-actions { display:flex; gap:8px; }
  #install-go, #sync-save { background:var(--accent); border-color:var(--accent); color:var(--bg); font-weight:600; }
  dialog { width:min(460px, calc(100vw - 32px)); padding:22px; background:var(--card); color:var(--fg); border:1px solid var(--line); border-radius:14px; }
  dialog::backdrop { background:rgba(0,0,0,.45); }
  dialog h2 { font-size:19px; margin:0 0 8px; }
  dialog p { margin:0 0 14px; }
  dialog label { display:block; font-size:14px; font-weight:600; margin:0 0 6px; }
  dialog input { margin:0 0 14px; background:var(--bg); }
  #sync-status { min-height:21px; }
  .row { display:flex; flex-wrap:wrap; gap:8px; }
</style>
</head>
<body>
<main>
  <h1>Notes</h1>
  <div class="top">
    <p class="count" id="count"></p>
    <button id="sync-open" type="button" hidden>Sync: off</button>
  </div>
  <div class="install" id="install" hidden>
    <span id="install-text">Install Notes as an app to read offline.</span>
    <span class="install-actions">
      <button id="install-go" type="button">Install</button>
      <button id="install-no" type="button">Not now</button>
    </span>
  </div>
  <input id="q" type="search" placeholder="Search titles, descriptions, tags" aria-label="Search notes" autofocus>
  <div class="chips" id="chips"></div>
  <ul id="list"></ul>
</main>
<dialog id="sync" aria-labelledby="sync-title">
  <h2 id="sync-title">Sync across devices</h2>
  <p class="d">Optional. The progress you mark inside a note, and your highlights and comments, are kept in this browser only. To share them between your devices, set up the small Cloudflare Worker described in the README of this site's repository, then enter its address and token here, once on each device.</p>
  <form id="sync-form">
    <label for="sync-url">Worker address</label>
    <input id="sync-url" type="url" placeholder="https://notes-sync.example.com" required autocomplete="off" spellcheck="false">
    <label for="sync-token">Sync token</label>
    <input id="sync-token" type="password" required autocomplete="off">
    <p class="d" id="sync-status" role="status"></p>
    <div class="row">
      <button id="sync-save" type="submit">Save and sync</button>
      <button id="sync-link" type="button" hidden>Copy setup link</button>
      <button id="sync-off" type="button" hidden>Turn off</button>
      <button id="sync-close" type="button">Close</button>
    </div>
  </form>
</dialog>
<script>
const NOTES = __NOTES__;
const q = document.getElementById("q"), list = document.getElementById("list"),
      chips = document.getElementById("chips"), count = document.getElementById("count");
let active = "all";
const cats = ["all", ...new Set(NOTES.map(n => n.category))].sort((a, b) => a === "all" ? -1 : b === "all" ? 1 : a.localeCompare(b));

function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text) e.textContent = text;
  return e;
}

// How many highlights each note has on this device (annotate.js keeps them, one key per note).
const highlights = {};
function countHighlights() {
  NOTES.forEach(n => {
    try { highlights[n.url] = Object.keys(JSON.parse(localStorage.getItem("notes-hl:" + n.url)) || {}).length; }
    catch (e) { highlights[n.url] = 0; }
  });
}
countHighlights();

function render() {
  const terms = q.value.toLowerCase().split(/\\s+/).filter(Boolean);
  const shown = NOTES.filter(n => {
    if (active !== "all" && n.category !== active) return false;
    const hay = [n.title, n.description, n.category, ...n.tags].join(" ").toLowerCase();
    return terms.every(t => hay.includes(t));
  });
  list.replaceChildren(...shown.map(n => {
    const li = el("li"), a = el("a");
    a.href = n.url;
    a.append(el("div", "t", n.title));
    if (n.description) a.append(el("div", "d", n.description));
    const marks = highlights[n.url];
    a.append(el("div", "m", [n.category, n.date, ...n.tags.map(t => "#" + t),
      ...(marks ? [marks + (marks === 1 ? " highlight" : " highlights")] : [])].join(" \\u00b7 ")));
    li.append(a);
    return li;
  }));
  if (!shown.length) list.append(el("li", "empty", NOTES.length ? "Nothing matches." : "No notes yet. Add an HTML file to a category folder and push."));
  count.textContent = shown.length + " of " + NOTES.length + " notes";
}

cats.forEach(c => {
  const b = el("button", "", c);
  b.setAttribute("aria-pressed", c === active);
  b.onclick = () => {
    active = c;
    [...chips.children].forEach(x => x.setAttribute("aria-pressed", x.textContent === c));
    render();
  };
  chips.append(b);
});
q.addEventListener("input", render);
render();

// Install box: shown only in a browser tab, never inside the installed app.
const box = document.getElementById("install"), go = document.getElementById("install-go");
const installed = matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;
let dismissed = false, installPrompt = null;
try { dismissed = localStorage.getItem("install-dismissed") === "1"; } catch (e) {}
if (!installed && !dismissed) {
  // Chrome, Edge and Android fire this when the site can be installed.
  addEventListener("beforeinstallprompt", e => { e.preventDefault(); installPrompt = e; go.hidden = false; box.hidden = false; });
  // iPhone and iPad have no install prompt, so show the manual steps instead.
  const ios = /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  if (ios) {
    document.getElementById("install-text").textContent = "To install Notes: tap Share, then Add to Home Screen.";
    go.hidden = true;
    box.hidden = false;
  }
}
go.onclick = async () => {
  if (!installPrompt) return;
  installPrompt.prompt();
  await installPrompt.userChoice;
  installPrompt = null;
  box.hidden = true;
};
document.getElementById("install-no").onclick = () => {
  box.hidden = true;
  try { localStorage.setItem("install-dismissed", "1"); } catch (e) {}
};
addEventListener("appinstalled", () => { box.hidden = true; });

// Sync panel. The syncing itself is in sync.js, which every note loads too.
const sync = window.NotesSync;
if (sync) {
  const $ = id => document.getElementById(id);
  const openBtn = $("sync-open"), dlg = $("sync"), url = $("sync-url"), token = $("sync-token"), state = $("sync-status");
  const ago = at => {
    const min = Math.round((Date.now() - at) / 60000);
    return min < 1 ? "just now" : min < 60 ? min + " min ago" : min < 1440 ? Math.round(min / 60) + " h ago" : "on " + new Date(at).toLocaleDateString();
  };
  const paint = () => {
    const c = sync.config(), s = sync.status();
    openBtn.textContent = !c ? "Sync: off" : s && !s.ok ? "Sync: problem" : "Sync: on";
    $("sync-link").hidden = $("sync-off").hidden = !c;
    state.textContent = !c ? "" : !s ? "Not synced yet." : s.ok ? "Synced " + ago(s.at) + "." : s.error;
  };
  const connect = async (u, t) => {
    state.textContent = "Syncing...";
    const s = await sync.connect(u, t);
    paint();
    if (s && !s.ok) state.textContent = s.error;
  };
  openBtn.hidden = false;
  openBtn.onclick = () => {
    const c = sync.config();
    url.value = c ? c.url : "";
    token.value = c ? c.token : "";
    paint();
    dlg.showModal();
  };
  $("sync-form").onsubmit = e => { e.preventDefault(); connect(url.value.trim(), token.value.trim()); };
  $("sync-off").onclick = () => { sync.disconnect(); paint(); state.textContent = "Sync is off. Your progress and highlights stay on this device."; };
  $("sync-link").onclick = async () => {
    try {
      await navigator.clipboard.writeText(sync.link());
      state.textContent = "Setup link copied. Open it on your other device. It contains the token, so share it like a password.";
    } catch (e) {
      state.textContent = "Could not copy. Enter the address and token on the other device instead.";
    }
  };
  $("sync-close").onclick = () => dlg.close();
  addEventListener("notes-sync", paint);
  paint();
  // Highlights that arrive from another device update the counts in the list.
  NOTES.forEach(n => sync.watch("notes-hl:" + n.url, () => { countHighlights(); render(); }));

  // Opened from a setup link (index.html#sync=...): ask, then connect this device.
  const setup = location.hash.match(/^#sync=(.+)$/);
  if (setup) {
    history.replaceState(null, "", location.pathname + location.search);
    try {
      const [u, t] = JSON.parse(decodeURIComponent(setup[1]));
      if (confirm("Turn on sync for this device, using " + new URL(u).host + "?")) connect(u, t);
    } catch (e) {}
  }
}

if ("serviceWorker" in navigator) {
  // When a newer version of the site takes over, reload once to show it.
  const hadWorker = !!navigator.serviceWorker.controller;
  navigator.serviceWorker.addEventListener("controllerchange", () => { if (hadWorker) location.reload(); });
  navigator.serviceWorker.register("sw.js");
}
</script>
</body>
</html>
"""


# Added to the copy of every note in _site/. NOTE_HEAD goes first in <head>, so it
# runs before the note's own scripts read their saved progress. NOTE_EXTRA goes at
# the end: a link back to the index, highlights and comments, and the service worker
# registration (so a note opened directly also works offline later).
NOTE_HEAD = '<script src="__ROOT__sync.js"></script>'
HEAD_RE = re.compile(rb"<head(\s[^>]*)?>", re.I)

NOTE_EXTRA = """
<a id="notes-home" href="__ROOT__index.html" aria-label="Back to all notes">&larr; Notes</a>
<style>
#notes-home { position:fixed; right:max(14px, env(safe-area-inset-right)); bottom:max(14px, env(safe-area-inset-bottom)); z-index:2147483000; padding:7px 13px; border-radius:999px; border:1px solid rgba(255,255,255,.25); background:rgba(28,28,26,.86); color:#fff; font:500 13px/1.2 system-ui, -apple-system, "Segoe UI", sans-serif; text-decoration:none; box-shadow:0 2px 10px rgba(0,0,0,.25); }
#notes-home:hover { background:#2f5d50; }
#notes-home:focus-visible { outline:2px solid #8fc7b3; outline-offset:2px; }
@media print { #notes-home { display:none; } }
</style>
<script src="__ROOT__annotate.js"></script>
<script>if ("serviceWorker" in navigator) navigator.serviceWorker.register("__ROOT__sw.js");</script>
"""

MANIFEST = {
    "name": "Notes",
    "short_name": "Notes",
    "description": "Reading material I generate while learning.",
    "start_url": "./",
    "scope": "./",
    "display": "standalone",
    "background_color": "#fafaf8",
    "theme_color": "#fafaf8",
    "icons": [
        {"src": "icons/icon-192.png", "sizes": "192x192", "type": "image/png", "purpose": "any"},
        {"src": "icons/icon-512.png", "sizes": "512x512", "type": "image/png", "purpose": "any"},
        {"src": "icons/icon-512.png", "sizes": "512x512", "type": "image/png", "purpose": "maskable"},
    ],
}

SERVICE_WORKER = """// Generated by tools/build.py. Do not edit.
const CACHE = "notes-__VERSION__";
const FONT_CACHE = "notes-fonts";
const FILES = __FILES__;
const FONT_HOSTS = ["fonts.googleapis.com", "fonts.gstatic.com"];

// Download every file up front, so all notes are readable offline straight away.
self.addEventListener("install", event => {
  event.waitUntil(
    caches.open(CACHE)
      .then(cache => cache.addAll(FILES.map(url => new Request(url, { cache: "reload" }))))
      .then(() => self.skipWaiting())
  );
});

// Drop the caches of older versions of this site (other sites on the same origin are left alone).
self.addEventListener("activate", event => {
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys
        .filter(key => key.startsWith("notes-") && key !== CACHE && key !== FONT_CACHE)
        .map(key => caches.delete(key))))
      .then(() => self.clients.claim())
  );
});

async function fromSite(request) {
  const cache = await caches.open(CACHE);
  const hit = await cache.match(request, { ignoreSearch: true });
  if (hit) return hit;
  try {
    return await fetch(request);
  } catch (err) {
    const home = request.mode === "navigate" && await cache.match("./");
    if (home) return home;
    throw err;
  }
}

async function fromFonts(request) {
  const cache = await caches.open(FONT_CACHE);
  const hit = await cache.match(request);
  if (hit) return hit;
  const response = await fetch(request);
  if (response.ok || response.type === "opaque") cache.put(request, response.clone());
  return response;
}

self.addEventListener("fetch", event => {
  const request = event.request;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin === self.location.origin) event.respondWith(fromSite(request));
  else if (FONT_HOSTS.includes(url.hostname)) event.respondWith(fromFonts(request));
});
"""


def inject(page, prefix):
    """Insert NOTE_HEAD right after <head> and NOTE_EXTRA just before </body>.

    A page with no <head> gets both at the end; one with no </body> gets them appended.
    """
    head = NOTE_HEAD.replace("__ROOT__", prefix).encode("utf-8")
    extra = NOTE_EXTRA.replace("__ROOT__", prefix).encode("utf-8")
    match = HEAD_RE.search(page)
    if match:
        page = page[:match.end()] + head + page[match.end():]
    else:
        extra = head + extra
    at = page.lower().rfind(b"</body")
    return page + extra if at < 0 else page[:at] + extra + page[at:]


def copy_notes():
    for category_dir in category_dirs():
        for path in sorted(category_dir.rglob("*")):
            rel = path.relative_to(ROOT)
            if not path.is_file() or any(part.startswith(".") or part == "__pycache__" for part in rel.parts):
                continue
            dest = OUT / rel
            dest.parent.mkdir(parents=True, exist_ok=True)
            if path.suffix.lower() == ".html":
                dest.write_bytes(inject(path.read_bytes(), "../" * (len(rel.parts) - 1)))
            else:
                shutil.copy2(path, dest)


def icon_pixel(x, y):
    """Colour at (x, y), both 0..1: a white page with three lines of text on green."""
    green, paper = (47, 93, 80), (250, 250, 248)
    if not (0.30 <= x < 0.70 and 0.24 <= y < 0.76):
        return green
    for top, right in ((0.35, 0.63), (0.46, 0.63), (0.57, 0.54)):
        if top <= y < top + 0.05 and 0.37 <= x < right:
            return green
    return paper


def png(size):
    def chunk(kind, data):
        body = kind + data
        return struct.pack(">I", len(data)) + body + struct.pack(">I", zlib.crc32(body))

    rows = b"".join(
        b"\x00" + bytes(c for x in range(size) for c in icon_pixel((x + 0.5) / size, (y + 0.5) / size))
        for y in range(size))
    return (b"\x89PNG\r\n\x1a\n"
            + chunk(b"IHDR", struct.pack(">IIBBBBB", size, size, 8, 2, 0, 0, 0))
            + chunk(b"IDAT", zlib.compress(rows, 9))
            + chunk(b"IEND", b""))


def write_service_worker():
    """Write sw.js listing every file in _site/, versioned by a hash of their contents."""
    digest, urls = hashlib.sha256(), []
    for path in sorted(p for p in OUT.rglob("*") if p.is_file() and p.name != "sw.js"):
        rel = path.relative_to(OUT).as_posix()
        digest.update(rel.encode("utf-8") + b"\0" + path.read_bytes())
        urls.append(quote(rel))
        if path.name == "index.html":  # also reachable as its folder URL
            urls.append(quote(rel[:-len("index.html")]) or "./")
    (OUT / "sw.js").write_text(
        SERVICE_WORKER.replace("__VERSION__", digest.hexdigest()[:16])
                      .replace("__FILES__", json.dumps(urls, indent=1)),
        encoding="utf-8", newline="\n")
    return len(urls)


def main():
    notes = collect()
    if OUT.exists():
        shutil.rmtree(OUT)
    OUT.mkdir()
    copy_notes()
    data = json.dumps(notes, ensure_ascii=False, indent=1).replace("<", "\\u003c")
    (OUT / "index.html").write_text(PAGE.replace("__NOTES__", data), encoding="utf-8", newline="\n")
    (OUT / "manifest.webmanifest").write_text(json.dumps(MANIFEST, indent=1), encoding="utf-8", newline="\n")
    for name in ("sync.js", "annotate.js"):
        shutil.copy2(ROOT / "tools" / name, OUT / name)
    (OUT / "icons").mkdir()
    for name, size in (("icon-192.png", 192), ("icon-512.png", 512), ("apple-touch-icon.png", 180)):
        (OUT / "icons" / name).write_bytes(png(size))
    cached = write_service_worker()
    print(f"_site/ written: {len(notes)} notes, {cached} URLs stored for offline use")


if __name__ == "__main__":
    main()
