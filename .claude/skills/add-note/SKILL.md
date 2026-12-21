---
name: add-note
description: Check and fix the metadata and structure of a new HTML note so it works fully in this notes site (index card, tags, search inside the note, continue reading, progress bar, phone and offline reading). Use when adding, importing or filing a new note, or when asked to check or fix a note's formatting. It does not restyle the note.
---

# Add a note

A note is one self-contained HTML file. The site (see `README.md`, `tools/build.py`) reads a few things from it. This skill makes sure they are there. Arguments: the path of the new HTML file, and optionally a category.

## Hard limits

- **Do not restyle or rewrite the note.** Leave its design, layout, wording, fonts and scripts as they are. Only add what is missing from the list below, with the smallest edit that does it.
- **Do not rename or move a note that is already committed** (`git ls-files -- <path>` prints it) unless the user asks for it. Highlights and reading history are stored under the note's path, so a rename detaches them. Report a bad name on such a note and leave it. When the user does ask: use `git mv`, move the cover image with it, and add `"old/path.html": "new/path.html"` to `tools/moved.json`, which is how the site carries the stored data over. If the note moves a second time, point its earlier entries at the newest path too. A new, uncommitted file can be named freely.
- Do not commit or push unless asked.

## Steps

1. **Place and name it** (new files only). Path is `<category>/<name>.html`, or `<category>/<topic>/<name>.html` when it is about one technology (the topic folder becomes a search tag). Categories are listed in `README.md`; use an existing one when it fits, `inbox/` when unsure. A note on one book goes in the `books/` folder of the category the book is about (`data-engineering/books/`, `programming/books/`), not in a category of its own. Folder and file names are lowercase words joined by hyphens. A note with its own images or scripts is a folder with an `index.html`. If the user did not name a category, pick the best fit and say which.

2. **Run the checker** and read every line:

   ```
   python tools/check_notes.py --new "<path>"
   ```

   Use `--new` only for an uncommitted file. `error` lines must be fixed. `warning` lines need a decision (step 4).

3. **Fix the errors.** What each needs:

   | Missing | Add |
   | --- | --- |
   | title | `<title>` with the note's real title, under 70 characters, no site name |
   | description | `<meta name="description" content="...">`: one sentence, under 200 characters, saying what the note covers and for whom. Write it from the note's content |
   | viewport | `<meta name="viewport" content="width=device-width, initial-scale=1">` |
   | charset | `<meta charset="utf-8">` as the first thing in `<head>` |
   | sections without an id | an `id` on that heading (or on the `<section>` around it): a short lowercase-hyphen slug of the heading, unique in the file |
   | duplicate id | rename the later one, and update anything that points at it (`href="#..."`, `getElementById`, `querySelector`, CSS `#...`, `for=`, `aria-*`) |
   | notes:progress wrong | see below |

   Ids matter because a search result, "continue reading" and a jump to a highlight all open the note at an id. `tools/build.py` (class `Sections`) starts a search section at every `<h1>`/`<h2>`, at an `<h3>`/`<h4>` with an id, and at a `<section>`, `<article>` or `<details>` with an id.

   If the note builds its content with a script, the ids come from that script: add them in the code or data that creates the headings, not in the static HTML.

4. **Go through the warnings.**

   - **keywords**: add `<meta name="keywords" content="a, b, c">`, 4 to 8 lowercase terms someone would search for that are not already in the folder names.
   - **doctype / lang**: add `<!DOCTYPE html>` as the first line and `lang` on `<html>`.
   - **localStorage but no notes:progress**: read what the note saves. If it is progress (chapters reviewed, checkboxes done), add the tag below. If it is something else (theme, open panels), leave it.
   - **no dark mode**: report it. Adding one changes the design, which is out of scope; do it only if the user asks.
   - **loads files from another site**: report it, since that part is missing offline. Google Fonts are fine and are not flagged.
   - **long title or description**: shorten the tag's text, not the note.

5. **Progress tag**, for a note that tracks progress:

   ```html
   <meta name="notes:progress" content="fode-reviewed; .rev[data-ch]; reviewed">
   ```

   When the note's chapters each have a "mark reviewed" control, prefer a selector of the form `.rev[data-ch]` (optional tag and class, then one attribute whose value is the `id` of the chapter's element). The index then also lists the note's chapters under "Revise today", and "Quiz me" uses its `<details class="q">` recall questions. After the build, check `_site/quiz.json` has questions for the note if it has such questions.

   Three parts, separated by semicolons: the `localStorage` key the note writes (a list of ids, or an object of id to value); a CSS selector matching exactly one element per item in the finished page (it gives the total); the word shown after the numbers ("7 of 12 reviewed"). Find the key and the item elements in the note's own script. Check the selector's count against the real number of items.

6. **Cover**, for a note about a book (anything filed in a `books/` folder, or a note elsewhere that summarises one book). The index shows it beside the note and the site adds it at the top of the note; the note itself is not edited.

   ```
   python tools/fetch_covers.py "<path>" <isbn>
   ```

   Take the ISBN-13 of the edition the note says it covers (the note usually names author, publisher and edition; search the web if you do not know the ISBN). The script tries Open Library, then Google Books, and saves `<name>.jpg` next to the note (`cover.jpg` inside a note's own folder). Then **open the saved image and look at it**: it must be the right book and edition, not a "no image" placeholder. If it is wrong or nothing was found, try the ISBN of another printing of the same edition, or pass a direct image link with `--url <link>` in place of the ISBN. If no cover can be found, say so in the report and carry on; a note without a cover works as before. `python tools/fetch_covers.py` with no arguments lists book notes that have none.

   The cover is named after the note, so place and name the note (step 1) before fetching it.

7. **Verify.** Run the checker again until no errors are left, then build:

   ```
   python tools/build.py
   ```

   It must print no warning for this note. A "same title" warning means another note has that title: make this one distinguishable.

8. **Report**: where the file went, what was added (quote the title, description and keywords so the user can correct them), the cover (which book and edition it shows and where it came from, or that none was found), and every warning left open with the reason.
