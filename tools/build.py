"""Generate index.html listing every HTML note in the repo.

Layout it expects:
    <category>/<note>.html            single-file note
    <category>/<note>/index.html      note with its own assets (images, css, js)

Run from anywhere: python tools/build.py
No dependencies beyond the Python standard library.
"""

import html
import json
import re
import subprocess
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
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


def collect():
    notes = []
    for category_dir in sorted(p for p in ROOT.iterdir() if p.is_dir()):
        if category_dir.name.startswith((".", "_")) or category_dir.name in SKIP_DIRS:
            continue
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
<style>
  :root { color-scheme: light dark; --bg:#fafaf8; --fg:#1c1c1a; --muted:#6b6b66; --line:#e4e4de; --card:#fff; --accent:#2f5d50; }
  @media (prefers-color-scheme: dark) {
    :root { --bg:#161615; --fg:#ecece8; --muted:#9a9a93; --line:#2c2c29; --card:#1e1e1c; --accent:#8fc7b3; }
  }
  * { box-sizing: border-box; }
  body { margin:0; background:var(--bg); color:var(--fg); font:16px/1.5 system-ui, -apple-system, "Segoe UI", sans-serif; }
  main { max-width: 760px; margin: 0 auto; padding: 48px 20px 80px; }
  h1 { font-size: 28px; margin: 0 0 4px; }
  .count { color: var(--muted); margin: 0 0 24px; font-size: 14px; }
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
</style>
</head>
<body>
<main>
  <h1>Notes</h1>
  <p class="count" id="count"></p>
  <input id="q" type="search" placeholder="Search titles, descriptions, tags" aria-label="Search notes" autofocus>
  <div class="chips" id="chips"></div>
  <ul id="list"></ul>
</main>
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
    a.append(el("div", "m", [n.category, n.date, ...n.tags.map(t => "#" + t)].join(" \\u00b7 ")));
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
</script>
</body>
</html>
"""


def main():
    notes = collect()
    data = json.dumps(notes, ensure_ascii=False, indent=1).replace("<", "\\u003c")
    (ROOT / "index.html").write_text(PAGE.replace("__NOTES__", data), encoding="utf-8")
    print(f"index.html written with {len(notes)} notes")


if __name__ == "__main__":
    main()
