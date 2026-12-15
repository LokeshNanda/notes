"""Check that notes have what the site needs from them: metadata for the index, ids for
the search and "continue reading", and the basics for reading on a phone and offline.

    python tools/check_notes.py                    every note
    python tools/check_notes.py path/to/note.html  only these
    python tools/check_notes.py --new path ...     also check the folder and file names

Two levels are reported. An "error" makes the note work worse in the app (tools/build.py
prints these too, as warnings on the GitHub Action run). A "warning" is worth a look and
may be fine. Exits with 1 when any error was found.

Nothing is changed: this only reads. The checks look at the HTML as written, so for a
note that builds its content with a script, the ones about ids see less than the browser.
"""

import re
import sys
from pathlib import Path

NAME_RE = re.compile(r"^[a-z0-9]+(-[a-z0-9]+)*$")
ID_RE = re.compile(r"""\sid\s*=\s*(?:"([^"]*)"|'([^']*)')""", re.I)
NOT_MARKUP_RE = re.compile(r"<!--.*?-->|<(script|style|template)\b.*?</\1\s*>", re.I | re.S)
REMOTE_RE = re.compile(
    r"""<(script|img|link)\b[^>]*?\s(?:src|href)\s*=\s*["']https?://([^/"']+)[^>]*>""", re.I | re.S)
# The service worker keeps these, so they do work offline (see FONT_HOSTS in tools/build.py).
OFFLINE_HOSTS = {"fonts.googleapis.com", "fonts.gstatic.com"}


def check(text, meta, title, sections, name_parts=None):
    """Return [(level, message)] for one note.

    meta, title and sections are what tools/build.py already read from the note.
    name_parts, given for a new note, is its path as folder names plus the note's own
    name without ".html"; the names are then checked too. They are left alone for a
    note that is already published, because highlights and progress are stored under
    the note's path and a rename would detach them.
    """
    found = []
    error = lambda message: found.append(("error", message))
    warning = lambda message: found.append(("warning", message))
    head = text[:3000].lower()
    markup = NOT_MARKUP_RE.sub(" ", text)

    if not title:
        error("no <title>, so the index falls back to the file name")
    elif len(title) > 70:
        warning(f"the title is {len(title)} characters long; it wraps on the index")
    description = meta.get("description", "")
    if not description and not meta.get("claude:search"):
        error('no <meta name="description">, so the index shows only its title')
    elif len(description) > 220:
        warning(f"the description is {len(description)} characters long; the index cuts it at three lines")
    if not meta.get("keywords"):
        warning('no <meta name="keywords">, so it has no tags to search by beyond its folder names')
    if "viewport" not in meta:
        error('no <meta name="viewport" content="width=device-width, initial-scale=1">, so it is tiny on a phone')
    if "<meta charset" not in head and "charset=" not in head:
        error('no <meta charset="utf-8"> near the top, so some characters can show up wrong')
    if not head.lstrip("﻿ \r\n\t").startswith("<!doctype html"):
        warning("does not start with <!DOCTYPE html>")
    if not re.search(r"<html\b[^>]*\slang\s*=", head):
        warning('no lang on <html> (for example <html lang="en">)')
    if "color-scheme" not in text:
        warning("no dark mode (no prefers-color-scheme or color-scheme in its styles)")

    # Ids: a search result, "continue reading" and a highlight's section all open the note at an id.
    seen, twice = set(), []
    for a, b in ID_RE.findall(markup):
        ident = a or b
        if ident in seen and ident not in twice:
            twice.append(ident)
        seen.add(ident)
    if twice:
        error("the same id is used more than once: " + ", ".join(twice[:8]) + (" ..." if len(twice) > 8 else ""))
    loose = [s["h"] or "(no heading)" for s in sections[1:] if not s["a"]]
    if not sections:
        warning("no text found in the HTML as written; the search cannot look inside this note")
    elif loose:
        error(f"{len(loose)} of {len(sections)} sections have no id, so a search result there opens the note "
              "at the top. Give the heading or its <section> an id: " + "; ".join(loose[:5])
              + (" ..." if len(loose) > 5 else ""))

    # Progress on the index.
    progress = meta.get("notes:progress")
    if progress is not None:
        parts = [p.strip() for p in progress.split(";")]
        if len(parts) != 3 or not all(parts):
            error('notes:progress must be "storage key; CSS selector of the items; word", '
                  'for example "fode-reviewed; .rev[data-ch]; reviewed"')
        elif not re.search(r"""['"`]""" + re.escape(parts[0]) + r"""['"`]""", text):
            error(f'notes:progress names the storage key "{parts[0]}", which the note never uses')
    elif "localStorage" in text:
        warning("saves to localStorage but has no notes:progress tag; add one if what it saves is progress")

    remote = sorted({host.lower() for _, host in REMOTE_RE.findall(text)} - OFFLINE_HOSTS)
    if remote:
        warning("loads files from " + ", ".join(remote) + "; those parts will be missing offline")

    for part in name_parts or []:
        if not NAME_RE.match(part):
            error(f'"{part}" should be lowercase words joined by hyphens, like "{suggest(part)}"')
    return found


def suggest(name):
    return re.sub(r"[^a-z0-9]+", "-", name.lower()).strip("-") or "note"


def main(argv):
    sys.path.insert(0, str(Path(__file__).resolve().parent))
    import build

    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    new = "--new" in argv
    asked = [Path(a).resolve() for a in argv if not a.startswith("--")]
    known = {path: is_bundle for _, path, is_bundle in build.note_files()}
    paths = asked or sorted(known)
    errors = 0
    for path in paths:
        try:
            rel = path.relative_to(build.ROOT)
        except ValueError:
            rel = path
        if not path.is_file():
            print(f"{rel}: error: no such file")
            errors += 1
            continue
        found = []
        if path not in known:
            found.append(("error", "not where the build looks for notes. A note goes in a category folder: "
                                   "<category>/<name>.html, <category>/<topic>/<name>.html, or "
                                   "<category>/<name>/index.html when it has its own images or scripts"))
        is_bundle = known.get(path, path.name.lower() == "index.html")
        text = path.read_text(encoding="utf-8", errors="replace")
        match = build.TITLE_RE.search(text)
        title = " ".join(build.html.unescape(match.group(1)).split()) if match else ""
        parts = None
        if new and path in known:
            parts = list(rel.parent.parts) + ([] if is_bundle else [path.stem])
        found += check(text, build.meta_tags(text), title, build.sections_of(text), parts)
        for level, message in found:
            print(f"{rel.as_posix() if isinstance(rel, Path) else rel}: {level}: {message}")
        errors += sum(level == "error" for level, _ in found)
        if not found:
            print(f"{rel.as_posix()}: ok")
    return 1 if errors else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
