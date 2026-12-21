"""Download a book's cover and save it next to its note, where the build finds it.

    python tools/fetch_covers.py programming/books/some-book.html 9780321125217
    python tools/fetch_covers.py programming/books/some-book.html --url https://example.com/cover.jpg
    python tools/fetch_covers.py                       list the notes in a books/ folder with no cover

The cover of <folder>/<name>.html is <folder>/<name>.jpg (or .png, .webp); for a note
that is a folder with an index.html, it is cover.jpg in that folder. tools/build.py shows
it on the index and at the top of the note, and it is stored for offline reading like
every other file. A note is never changed by this.

Given an ISBN, the cover is looked for at Open Library first, then at Google Books (whose
image is smaller, about 300 pixels wide). Look at the saved image afterwards: a wrong edition or a "no image"
placeholder cannot be told apart here. Run it again with another ISBN or --url to replace it.

No dependencies beyond the Python standard library.
"""

import re
import ssl
import sys
import urllib.error
import urllib.request
from pathlib import Path

import build

SOURCES = (
    ("Open Library", "https://covers.openlibrary.org/b/isbn/{isbn}-L.jpg?default=false"),
    ("Google Books", "https://books.google.com/books/content?vid=ISBN{isbn}&printsec=frontcover&img=1&zoom=1&fife=w600-h900"),
)
KINDS = {b"\xff\xd8\xff": ".jpg", b"\x89PNG": ".png", b"RIFF": ".webp"}
MAX_BYTES = 600_000


def download(url):
    # Certificates are still checked. Only the strict mode is off, which rejects the
    # certificate authorities that some office networks put in front of every site.
    context = ssl.create_default_context()
    context.verify_flags &= ~ssl.VERIFY_X509_STRICT
    request = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0 (notes cover fetch)"})
    with urllib.request.urlopen(request, timeout=30, context=context) as response:
        return response.read(MAX_BYTES + 1)


def kind_of(data):
    return next((ext for magic, ext in KINDS.items() if data.startswith(magic)), None)


def fetch(note, isbn=None, url=None):
    """Save the cover for one note. Returns the path written, or None."""
    tries = [("the URL", url)] if url else [(name, pattern.format(isbn=isbn)) for name, pattern in SOURCES]
    for name, address in tries:
        try:
            data = download(address)
        except (urllib.error.URLError, OSError) as err:
            print(f"  {name}: {err}")
            continue
        ext = kind_of(data)
        if not ext or len(data) < 1500:
            print(f"  {name}: no usable image")
            continue
        if len(data) > MAX_BYTES:
            print(f"  {name}: image is over {MAX_BYTES // 1000} KB, skipped")
            continue
        old = build.cover_of(note)
        if old:
            old.unlink()
        dest = build.cover_base(note).with_suffix(ext)
        dest.write_bytes(data)
        print(f"  {name}: saved {dest.relative_to(build.ROOT).as_posix()} ({len(data) // 1000} KB)")
        return dest
    return None


def main(argv):
    if not argv:
        missing = [path for category, path, _ in build.note_files()
                   if "books" in path.relative_to(build.ROOT).parts and not build.cover_of(path)]
        for path in missing:
            print(path.relative_to(build.ROOT).as_posix())
        print(f"{len(missing)} book notes without a cover" if missing else "every book note has a cover")
        return 0
    note = Path(argv[0]).resolve()
    if not note.is_file() or note.suffix.lower() != ".html":
        print(f"{argv[0]}: not an HTML note")
        return 1
    url = argv[2] if len(argv) == 3 and argv[1] == "--url" else None
    isbn = re.sub(r"[^0-9Xx]", "", argv[1]) if len(argv) == 2 else None
    if not url and (not isbn or len(isbn) not in (10, 13)):
        print(__doc__)
        return 1
    print(note.name)
    return 0 if fetch(note, isbn, url) else 1


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
