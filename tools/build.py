"""Build the notes site into _site/: a searchable index plus offline (PWA) support.

Layout it expects:
    <category>/<note>.html            single-file note
    <category>/<note>/index.html      note with its own assets (images, css, js)
    <category>/<note>.jpg             optional cover of that note (cover.jpg inside a note's
                                      own folder); also .png or .webp. See tools/fetch_covers.py

What it writes to _site/:
    index.html              searchable list of every note (from tools/pages/index.html)
    highlights.html         every highlight and comment, across notes (tools/pages/highlights.html)
    search.json             the text of every note, cut into sections, for the search
    quiz.json               the recall questions of every note, for "Quiz me" on the index
    <category>/...          a copy of each note, with a "back to Notes" link added, and its
                            cover (when it has one) shown next to its main heading
    manifest.webmanifest    makes the site installable as an app
    icons/                  generated app icons
    sw.js                   service worker that stores every file for offline reading
    sync.js                 optional sync of progress and highlights (see tools/sync.js), with
                            the list of moved notes from tools/moved.json filled in
    track.js                reading history and "resume where you stopped" (see tools/track.js)
    annotate.js             highlights and comments on notes (see tools/annotate.js)
    qr.js                   QR code of the sync setup link (see tools/qr.js)

The notes in the repo are never modified; only the copies in _site/ are.

Run from anywhere: python tools/build.py
No dependencies beyond the Python standard library.
"""

import hashlib
import html
import json
import os
import re
import shutil
import struct
import subprocess
import sys
import zlib
from datetime import datetime, timezone
from html.parser import HTMLParser
from pathlib import Path
from urllib.parse import quote

import check_notes

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "_site"
PAGES = ROOT / "tools" / "pages"
SKIP_DIRS = {"tools", "docs", "node_modules"}
SCRIPTS = ("sync.js", "track.js", "annotate.js", "qr.js")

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


def first_sentence(text):
    match = re.match(r"(.+?[.!?])(\s|$)", text, re.S)
    return " ".join((match.group(1) if match else text[:200]).split())


def warn(message, path=None):
    """Report something worth fixing without failing the build (shown as an annotation on GitHub)."""
    if os.environ.get("GITHUB_ACTIONS"):
        print(f"::warning{' file=' + path if path else ''}::{message}")
    else:
        print(f"warning: {path + ': ' if path else ''}{message}", file=sys.stderr)


class Sections(HTMLParser):
    """Cut a note into sections of plain text for the search on the index.

    A section starts at a <section>, <article> or <details> that has an id, at any
    <h1> or <h2>, and at an <h3> or <h4> that has an id. Its anchor is that id, or the
    id of the nearest element around it, so a search result can open the note there.
    Its title is the first heading (or <summary>) inside it.
    """

    SKIP = {"script", "style", "noscript", "template", "svg", "nav", "aside", "button", "select", "textarea", "head"}
    VOID = {"area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "source", "track", "wbr"}
    INLINE = {"a", "b", "i", "em", "strong", "code", "u", "s", "sub", "sup", "small", "mark", "abbr", "kbd", "var", "q", "cite"}
    CONTAINERS = {"section", "article", "details"}
    HEADINGS = {"h1", "h2", "h3", "h4", "summary"}

    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.stack = []          # open elements: [tag, id, section to return to when it closes, skipped]
        self.sections = []
        self.current = self.begin("")
        self.skipping = 0
        self.titling = None      # the heading tag whose text is being read as the section title

    def begin(self, anchor):
        self.current = {"a": anchor, "h": [], "t": []}
        self.sections.append(self.current)
        return self.current

    def nearest_id(self):
        return next((entry[1] for entry in reversed(self.stack) if entry[1]), "")

    def handle_starttag(self, tag, attrs):
        if tag in self.VOID:
            self.handle_data(" ")
            return
        attrs = dict(attrs)
        ident = (attrs.get("id") or "").strip()
        skipped = tag in self.SKIP or "hidden" in attrs or attrs.get("aria-hidden") == "true"
        back = None
        if not self.skipping and not skipped:
            if tag in self.CONTAINERS and ident:
                back = self.current
                self.begin(ident)
                self.titling = None
            elif tag in self.HEADINGS and not self.titling:
                if not self.current["h"]:
                    self.titling = tag
                elif tag in ("h1", "h2") or (ident and tag != "summary"):
                    self.begin(ident or self.nearest_id())
                    self.titling = tag
            if tag not in self.INLINE:
                self.handle_data(" ")
        self.stack.append([tag, ident, back, skipped])
        self.skipping += skipped

    def handle_endtag(self, tag):
        if not any(entry[0] == tag for entry in self.stack):
            return
        while self.stack:
            name, _, back, skipped = self.stack.pop()
            self.skipping -= skipped
            if back is not None:
                self.current = back
                self.titling = None
            if name == tag:
                break
        if tag == self.titling:
            self.titling = None
        if tag not in self.INLINE:
            self.handle_data(" ")

    def handle_data(self, data):
        if not self.skipping:
            self.current["h" if self.titling else "t"].append(data)

    def result(self):
        out = []
        for section in self.sections:
            title, text = (" ".join("".join(section[k]).split()) for k in ("h", "t"))
            if title or text:
                out.append({"a": section["a"], "h": title, "t": text})
        return out


def sections_of(text):
    parser = Sections()
    try:
        parser.feed(text)
        parser.close()
    except Exception:  # a note the parser cannot read is still listed, just not searchable inside
        return []
    return parser.result()


ITEM_RE = re.compile(r"^([a-z][\w-]*)?((?:\.[\w-]+)*)\[([\w-]+)\]$", re.I)


class Study(HTMLParser):
    """Read what the index needs for "Revise today" and "Quiz me" from one note.

    items: the things the note tracks progress on (its chapters), as [id, title], in order.
    They are found with the selector in the note's notes:progress tag when it has the form
    tag.class[attribute] (tag and class optional), for example .rev[data-ch]: the value of
    that attribute is the id of the chapter's element. The title is the chapter's <summary>
    (its number and name, when those are marked with class "n" and "t") or first heading.

    questions: every <details class="q"> as {"c": id of the chapter around it, "q": the
    text of its <summary>, "a": the text of the rest}.
    """

    def __init__(self, selector):
        super().__init__(convert_charrefs=True)
        match = ITEM_RE.match(selector.strip())
        # (tag, classes, attribute) an item's element must have; None when the selector is another kind
        self.rule = match and ((match.group(1) or "").lower(),
                               set(filter(None, (match.group(2) or "").split("."))), match.group(3).lower())
        self.stack = []        # open elements: [tag, id, classes]
        self.ids = []          # item ids, in order
        self.titles = {}       # id -> {"n": [...], "t": [...], "all": [...]}, from the element's title
        self.questions = []
        self.question = None   # the question being read
        self.titling = None    # (id, tag) of the title element being read

    def handle_starttag(self, tag, attrs):
        attrs = dict(attrs)
        classes = set((attrs.get("class") or "").split())
        if self.rule:
            want_tag, want_classes, attribute = self.rule
            value = (attrs.get(attribute) or "").strip()
            if value and (not want_tag or tag == want_tag) and want_classes <= classes and value not in self.ids:
                self.ids.append(value)
        if tag in Sections.VOID:
            return
        parent = self.stack[-1] if self.stack else None
        if tag == "details" and "q" in classes and not self.question:
            self.question = {"ids": [e[1] for e in self.stack if e[1]], "q": [], "a": [], "depth": len(self.stack), "in": "a"}
        elif self.question and tag == "summary" and len(self.stack) == self.question["depth"] + 1:
            self.question["in"] = "q"
        elif not self.question and not self.titling and parent and parent[1] and parent[1] not in self.titles \
                and tag in ("summary", "h1", "h2", "h3", "h4"):
            self.titles[parent[1]] = {"n": [], "t": [], "all": []}
            self.titling = (parent[1], tag, len(self.stack))
        if self.question:
            self.question[self.question["in"]].append(" ")
        self.stack.append([tag, (attrs.get("id") or "").strip(), classes])

    def handle_endtag(self, tag):
        if not any(entry[0] == tag for entry in self.stack):
            return
        while self.stack:
            name = self.stack.pop()[0]
            depth = len(self.stack)
            if self.question:
                if depth == self.question["depth"]:
                    text = {k: " ".join("".join(self.question[k]).split()) for k in ("q", "a")}
                    if text["q"] and text["a"]:
                        self.questions.append({"ids": self.question["ids"], **text})
                    self.question = None
                elif depth == self.question["depth"] + 1 and name == "summary":
                    self.question["in"] = "a"
            if self.titling and depth == self.titling[2]:
                self.titling = None
            if name == tag:
                break

    def handle_data(self, data):
        if self.question:
            self.question[self.question["in"]].append(data)
        elif self.titling:
            title = self.titles[self.titling[0]]
            title["all"].append(data + " ")
            for part in ("n", "t"):
                if self.stack and part in self.stack[-1][2]:
                    title[part].append(data + " ")


def study_of(text, selector):
    """Return (items as [[id, title]], questions as [{"c", "q", "a"}]) for one note."""
    parser = Study(selector)
    try:
        parser.feed(text)
        parser.close()
    except Exception:
        return [], []
    clean = lambda parts: " ".join("".join(parts).split())
    items = []
    for ident in parser.ids:
        title = parser.titles.get(ident, {"n": [], "t": [], "all": []})
        items.append([ident, (clean(title["n"] + title["t"]) if title["t"] else clean(title["all"])) or ident])
    known = set(parser.ids)
    questions = [{"c": next((i for i in reversed(q["ids"]) if i in known), ""), "q": q["q"], "a": q["a"]}
                 for q in parser.questions]
    return items, questions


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


COVER_TYPES = (".jpg", ".jpeg", ".png", ".webp")


def cover_base(path):
    """Where a note's cover goes, without the extension: next to the note under the same
    name, or "cover" inside the folder of a note that is an index.html."""
    return path.parent / "cover" if path.name.lower() == "index.html" else path.with_suffix("")


def cover_of(path):
    """The cover image saved for a note, or None."""
    base = cover_base(path)
    return next((base.with_suffix(ext) for ext in COVER_TYPES if base.with_suffix(ext).is_file()), None)


def category_dirs():
    return [p for p in sorted(ROOT.iterdir()) if p.is_dir()
            and not p.name.startswith((".", "_")) and p.name not in SKIP_DIRS]


def note_files():
    """Yield (category folder, path, is it a bundle's index.html) for every note."""
    for category_dir in category_dirs():
        for path in sorted(category_dir.rglob("*.html")):
            is_bundle = path.name.lower() == "index.html"
            # Inside a bundle folder, only its index.html counts as the note.
            if any((parent / "index.html").exists() for parent in path.parents
                   if parent != path.parent and category_dir in parent.parents):
                continue
            if not is_bundle and (path.parent / "index.html").exists() and path.parent != category_dir:
                continue
            yield category_dir, path, is_bundle


def collect():
    """Return (notes for the index, sections for the search, questions for the quiz)."""
    notes = []
    for category_dir, path, is_bundle in note_files():
        rel = path.relative_to(ROOT)
        text = path.read_text(encoding="utf-8", errors="replace")
        meta = meta_tags(text)
        match = TITLE_RE.search(text)
        title = " ".join(html.unescape(match.group(1)).split()) if match else ""
        slug = path.parent.name if is_bundle else path.stem
        # Sub-folders (e.g. data-engineering/kafka) become tags automatically.
        folders = list((rel.parent.parent if is_bundle else rel.parent).parts[1:])
        # "notes:progress" is "storage key; selector of the items; word" (see tools/track.js).
        progress = [part.strip() for part in meta.get("notes:progress", "").split(";")]
        sections = sections_of(text)
        cover = cover_of(path)
        items, questions = study_of(text, progress[1] if len(progress) > 2 else "")
        # The section to open for a quick look: the first one headed "Cheat sheet" that has an id.
        cheat = next((s["a"] for s in sections if s["a"] and re.match(r"\s*cheat[\s-]*sheet", s["h"], re.I)), "")
        # What makes a note work worse in the app (tools/check_notes.py lists the smaller things too).
        for level, message in check_notes.check(text, meta, title, sections):
            if level == "error":
                warn(message, rel.as_posix())
        notes.append({
            "title": title or humanize(slug),
            "description": meta.get("description") or first_sentence(meta.get("claude:search", "")),
            "tags": list(dict.fromkeys(folders + [
                t.strip().lower() for t in meta.get("keywords", "").split(",") if t.strip()])),
            "category": category_dir.name,
            "url": rel.parent.as_posix() + "/" if is_bundle else rel.as_posix(),
            "date": added_date(path),
            "progress": progress[2] if len(progress) > 2 else "",
            # For "Revise today" and "Quiz me": the storage key the note keeps its progress
            # under, and its chapters as [id, title].
            "key": progress[0] if len(progress) > 2 else "",
            "items": items,
            "folder": folders[0] if folders else "",
            "cheat": cheat,
            "questions": questions,
            "cover": cover.relative_to(ROOT).as_posix() if cover else "",
            "sections": sections,
        })
    notes.sort(key=lambda n: (n["date"], n["title"]), reverse=True)
    titles = {}
    for note in notes:
        titles.setdefault(note["title"].lower(), []).append(note["url"])
    for same in titles.values():
        if len(same) > 1:
            warn("these notes have the same title and look identical on the index: " + ", ".join(same))
    sections = [{"n": i, **section} for i, note in enumerate(notes) for section in note.pop("sections")]
    questions = [{"n": i, **question} for i, note in enumerate(notes) for question in note.pop("questions")]
    return notes, sections, questions


# Added to the copy of every note in _site/. NOTE_HEAD goes first in <head>, so it
# runs before the note's own scripts read their saved progress. NOTE_EXTRA goes at
# the end: a link back to the index, highlights and comments, and the service worker
# registration (so a note opened directly also works offline later).
NOTE_HEAD = '<script src="__ROOT__sync.js"></script>'
HEAD_RE = re.compile(rb"<head(\s[^>]*)?>", re.I)
NOTE_ICON = '<link rel="icon" href="__ROOT__icons/icon-192.png">'
ICON_RE = re.compile(rb"""<link\b[^>]*\brel\s*=\s*["']?[^"'>]*\bicon\b""", re.I)

NOTE_EXTRA = """
<a id="notes-home" href="__ROOT__index.html" aria-label="Back to all notes">&larr; Notes</a>
<style>
#notes-home { position:fixed; right:max(14px, env(safe-area-inset-right)); bottom:max(14px, env(safe-area-inset-bottom)); z-index:2147483000; padding:10px 14px; border-radius:999px; border:1px solid rgba(255,255,255,.25); background:rgba(28,28,26,.86); -webkit-backdrop-filter:blur(8px); backdrop-filter:blur(8px); color:#fff; font:500 13px/1.2 system-ui, -apple-system, "Segoe UI", sans-serif; text-decoration:none; box-shadow:0 2px 10px rgba(0,0,0,.25); }
#notes-home:hover { background:#2f5d50; }
#notes-home { transition:transform .28s cubic-bezier(.2,.8,.2,1), opacity .2s, background-color .15s; }
#notes-home.away { transform:translateY(80px); opacity:0; pointer-events:none; }
@media (prefers-reduced-motion: reduce) { #notes-home { transition:none; } }
#notes-home:focus-visible { outline:2px solid #8fc7b3; outline-offset:2px; }
@media print { #notes-home { display:none; } }
</style>
<script src="__ROOT__track.js"></script>
<script src="__ROOT__annotate.js"></script>
<script>if ("serviceWorker" in navigator) navigator.serviceWorker.register("__ROOT__sw.js");</script>
"""

# Added before NOTE_EXTRA to the copy of a note that has a cover. The image is placed at
# the start of the block holding the note's first <h1>, so the text there wraps around it.
# A note with no <h1> shows no cover.
NOTE_COVER = """
<style>
#notes-cover { float:right; width:clamp(84px, 24%, 136px); height:auto; margin:4px 0 14px 22px; border-radius:4px; box-shadow:0 1px 2px rgba(0,0,0,.2), 0 8px 22px -10px rgba(0,0,0,.45); }
@media print { #notes-cover { box-shadow:none; } }
</style>
<script>
(function () {
  var h = document.querySelector("h1");
  if (!h || !h.parentNode || document.getElementById("notes-cover")) return;
  var img = new Image();
  img.id = "notes-cover"; img.alt = "Book cover"; img.decoding = "async";
  img.onerror = function () { img.remove(); };
  img.src = "__COVER__";
  h.parentNode.insertBefore(img, h.parentNode.firstChild);
})();
</script>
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


def inject(page, prefix, cover=""):
    """Insert NOTE_HEAD right after <head> and NOTE_EXTRA just before </body>.

    A page with no <head> gets both at the end; one with no </body> gets them appended.
    cover is the file name of the note's cover, which sits in the same folder.
    """
    head = NOTE_HEAD.replace("__ROOT__", prefix).encode("utf-8")
    if not ICON_RE.search(page):   # the site's icon for the browser tab, unless the note brings its own
        head += NOTE_ICON.replace("__ROOT__", prefix).encode("utf-8")
    extra = NOTE_EXTRA.replace("__ROOT__", prefix).encode("utf-8")
    if cover:
        extra = NOTE_COVER.replace("__COVER__", quote(cover)).encode("utf-8") + extra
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
                cover = cover_of(path)
                dest.write_bytes(inject(path.read_bytes(), "../" * (len(rel.parts) - 1), cover.name if cover else ""))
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


def write_sync(notes):
    """Write sync.js with tools/moved.json in it: {old path of a note: its path now}.

    Reading history and highlights are stored in the browser under a note's path, so a
    note that is moved or renamed is listed there and sync.js carries them over.
    """
    moved_file = ROOT / "tools" / "moved.json"
    moved = json.loads(moved_file.read_text(encoding="utf-8")) if moved_file.exists() else {}
    urls = {note["url"] for note in notes}
    for old, new in moved.items():
        if new not in urls:
            warn(f"tools/moved.json sends {old} to {new}, which is not a note")
        if old in urls:
            warn(f"tools/moved.json lists {old} as moved, but a note is still there")
    script = (ROOT / "tools" / "sync.js").read_text(encoding="utf-8")
    marker = "/*MOVED*/{}/*END*/"
    if marker not in script:
        warn("tools/sync.js has no /*MOVED*/{}/*END*/ marker, so moved notes lose their history")
    data = json.dumps(moved, ensure_ascii=False).replace("<", "\\u003c")
    (OUT / "sync.js").write_text(script.replace(marker, data), encoding="utf-8", newline="\n")


REDIRECT = """<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>This note has moved</title>
<link rel="canonical" href="__TO__">
<script>location.replace("__TO__" + location.search + location.hash);</script>
<meta http-equiv="refresh" content="0; url=__TO__">
</head>
<body><p>This note has moved. <a href="__TO__">Open it at its new address</a>.</p></body>
</html>
"""


def write_redirects(notes):
    """Leave a page at the old address of every moved note (tools/moved.json) that sends
    the reader on to the new one, so old links and bookmarks keep working."""
    moved_file = ROOT / "tools" / "moved.json"
    moved = json.loads(moved_file.read_text(encoding="utf-8")) if moved_file.exists() else {}
    urls = {note["url"] for note in notes}
    for old, new in moved.items():
        dest = OUT / (old + "index.html" if old.endswith("/") else old)
        if new not in urls or dest.exists() or not dest.resolve().is_relative_to(OUT.resolve()):
            continue
        depth = len(Path(old).parts) - (0 if old.endswith("/") else 1)
        dest.parent.mkdir(parents=True, exist_ok=True)
        dest.write_text(REDIRECT.replace("__TO__", html.escape("../" * depth + quote(new), quote=True)),
                        encoding="utf-8", newline="\n")


def main():
    notes, sections, questions = collect()
    if OUT.exists():
        shutil.rmtree(OUT)
    OUT.mkdir()
    copy_notes()
    data = json.dumps(notes, ensure_ascii=False, indent=1).replace("<", "\\u003c")
    for name in ("index.html", "highlights.html"):
        page = (PAGES / name).read_text(encoding="utf-8")
        (OUT / name).write_text(page.replace("__NOTES__", data), encoding="utf-8", newline="\n")
    (OUT / "search.json").write_text(
        json.dumps(sections, ensure_ascii=False, separators=(",", ":")), encoding="utf-8", newline="\n")
    (OUT / "quiz.json").write_text(
        json.dumps(questions, ensure_ascii=False, separators=(",", ":")), encoding="utf-8", newline="\n")
    (OUT / "manifest.webmanifest").write_text(json.dumps(MANIFEST, indent=1), encoding="utf-8", newline="\n")
    for name in SCRIPTS:
        shutil.copy2(ROOT / "tools" / name, OUT / name)
    write_sync(notes)
    write_redirects(notes)
    (OUT / "icons").mkdir()
    for name, size in (("icon-192.png", 192), ("icon-512.png", 512), ("apple-touch-icon.png", 180)):
        (OUT / "icons" / name).write_bytes(png(size))
    cached = write_service_worker()
    print(f"_site/ written: {len(notes)} notes, {cached} URLs stored for offline use")


if __name__ == "__main__":
    main()
