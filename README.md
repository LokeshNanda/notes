# notes

Reading material I generate while learning. Any topic, one HTML file per note.

## Adding a note

1. Save the HTML into a category folder (create the folder if it is new):

   ```
   system-design/url-shortener.html
   data-engineering/kafka/consumer-groups.html
   finance/compound-interest.html
   ```

2. Commit and push:

   ```
   git add . && git commit -m "Add url-shortener" && git push
   ```

That is all. On push, a GitHub Action rebuilds the searchable index page and publishes the site with GitHub Pages.

## Conventions

- **Top-level folder = category.** Keep them broad. Use `inbox/` when you do not want to decide yet, and move the file later.
- **Sub-folder = specific technology or sub-topic.** Its name becomes a searchable tag automatically, so `data-engineering/kafka/consumer-groups.html` is found by searching "kafka".
- **File names:** lowercase, hyphenated, descriptive: `consumer-groups.html`.
- **Book notes** go by subject, in a `books/` sub-folder of the category the book is about: `data-engineering/books/fode-revision-notes.html`. The category filter then shows them with the other notes on that subject, and searching "books" lists every book.
- **Moving or renaming a note that is already published:** add a line to `tools/moved.json`, `"old/path.html": "new/path.html"`. Reading history and highlights are stored in the browser under the note's path, and this list is how they follow the note. The build also leaves a page at the old address that sends old links on to the new one. Move the note's cover image with it.
- **Notes with assets** (images, separate CSS or JS) get their own folder with an `index.html`: `system-design/url-shortener/index.html`.

## Checking a note

`python tools/check_notes.py` lists what each note is missing for the site to use it fully: title, description, viewport, ids on its sections (search results and "continue reading" open a note at an id), a well-formed progress tag. Pass file paths to check only those, and `--new` to check a new file's folder and file names too. It only reads; nothing is changed. The build prints the same errors as warnings on the GitHub Action run.

In Claude Code, `/add-note path/to/file.html` runs the check on a new note, files it in the right folder and fixes what is missing, without touching the note's design.

## Categories

| Folder | What goes in it |
| --- | --- |
| `system-design/` | Designing whole systems: case studies, trade-offs, interview-style designs |
| `distributed-systems/` | The theory underneath: consensus, replication, partitioning, consistency |
| `ai-engineering/` | `llms/`, `rag/`, `agents/`, plus evals, prompting, fine-tuning |
| `data-engineering/` | `kafka/`, `spark/`, `pipelines/`, plus orchestration, lakehouse formats |
| `databases/` | `hbase/`, `internals/` (storage engines, indexing), plus any other database |
| `cloud-devops/` | Cloud services, Kubernetes, Docker, CI/CD, observability |
| `programming/` | Languages, patterns, tooling |
| `cs-fundamentals/` | Algorithms, data structures, networking, operating systems |
| `finance/`, `science/`, `misc/` | Non-tech reading |
| `inbox/` | Unsorted |

Add a new folder whenever nothing fits. A new technology usually belongs as a sub-folder of an existing category (for example `databases/cassandra/`).

## What the index reads from each file

Nothing is required, but the index looks better when the HTML has these (ask the LLM to include them):

| In the HTML | Used for |
| --- | --- |
| `<title>` | Note title (falls back to the file name) |
| `<meta name="description" content="...">` | One-line summary. Without it, the first sentence of `<meta name="claude:search">` is used, if the note has one |
| `<meta name="keywords" content="a, b">` | Searchable tags |
| `<meta name="notes:progress" content="key; selector; word">` | Progress on the index (see below) |

### Covers

A note can have a cover image, meant for book notes: an image next to the note with the same name (`programming/books/some-book.html` and `programming/books/some-book.jpg`; `cover.jpg` inside a note's own folder). The index shows it beside the note, and the site adds it at the top of the note next to its main heading. To download one by ISBN:

```
python tools/fetch_covers.py programming/books/some-book.html 9780321125217
```

It looks at Open Library, then Google Books. Pass `--url <image link>` in place of the ISBN to use another image, and run it with no arguments to list the book notes that have no cover. `/add-note` does this for a new book note.

A note with no image gets a drawn cover on the index: a pattern of circles over its title (without a "revision notes" ending). The pattern comes from the title, so each note has its own and keeps it, and notes in the same folder share a colour. Nothing needs to be added for it.

The date shown is the date the file was first committed. The build prints a warning (an annotation on the GitHub Action run) for a note with no description and for two notes with the same title, since those are hard to tell apart on the index.

### Progress on the index

A note that tracks progress ("mark reviewed", "done" checkboxes) saves it in `localStorage`. To show that on the index as "7 of 12 reviewed" with a bar, tell the site where to look:

```html
<meta name="notes:progress" content="fode-reviewed; .rev[data-ch]; reviewed">
```

Revise today and Quiz me read two more things from a note, and need nothing else:

- **Chapters.** The selector in the tag has the form `.rev[data-ch]` (an optional tag and class, then one attribute). The value of that attribute is the `id` of the chapter's element, and the note saves `{chapter id: date reviewed}` under the key. The chapter's name is its `<summary>` or first heading.
- **Questions.** Each recall question is a `<details class="q">` inside its chapter: the `<summary>` is the question and the rest is the answer.

The three parts are the `localStorage` key the note saves to (a list of ids, or an object of id to value), a CSS selector that matches one element per item (it gives the total), and the word to show after the numbers. Without the tag, a note that uses a single `localStorage` key still gets a count ("7 done"), just no total and no bar.

## The index

- **Search** looks inside the notes, not only at titles and tags. Matching sections are listed under each note, and a result opens the note at that section. Press `/` to jump to the search box, Escape to clear it.
- **Continue reading** shows the note you opened last, and where you were in it.
- **Revise today** lists the chapters that are due. A chapter marked as reviewed in a note comes back 3 days later, then 7, 16, 35 and 75 days after each further review. With little due, the next unread chapter of the notes you opened recently is listed too.
- **Quiz me** asks ten recall questions from the notes the filters show, from chapters you have reviewed when there are enough of them. Answer in your head, show the answer, and mark it "Got it" or "Missed it". A missed question puts its chapter at the top of Revise today until you mark that chapter as reviewed again.
- **The line under the title** counts notes in progress and finished, chapters reviewed in the last seven days, and days in a row on which you reviewed a chapter or answered a quiz question.
- **Also open** under Continue reading lists the two notes opened before that one.
- **Cheat sheets** (on the Revise today card) lists the notes that have a section headed "Cheat sheet" with an id, and opens each one there.
- **From your highlights** shows one of your highlights each day and opens the note at it.
- **State:** the box next to the sort box shows only notes that are in progress, not started or finished. A finished note is marked "Finished".
- **Search** offers your last few searches again, and suggests common tags when nothing matches.
- **Filters:** the first row is the category. A second row appears with the category's sub-folders (and with "Books" across all categories).
- **List or grid:** the button next to the sort box switches between the list and a grid of covers. The choice is kept on that device.
- The **sun or moon button** at the top switches between light and dark. The choice is kept on that device and also applies to the highlights page and to every note that supports `data-theme="light"` or `"dark"` on `<html>`. Switching back to what the device itself uses makes the site follow the device again.
- Each note shows its **progress**, its number of highlights, and a reminder when progress has not moved for a month.
- **Sort** by newest, recently opened, longest since progress, or title. The search, category and sort are kept while you visit a note and come back.

A note reopens where you stopped reading, with a "Start from top" button in case that is not what you wanted. A link to a section, a search result or a highlight always wins over the saved position.

## Previewing locally

```
python tools/build.py
python -m http.server -d _site
```

This writes the whole site to `_site/` (git-ignored, since CI regenerates it) and serves it at http://localhost:8000. Opening `_site/index.html` directly also works, but without the offline support.

## Reading offline (installing as an app)

The published site is a PWA. Open it once while online and every note is stored on the device; after that it works with no connection.

- **Android / desktop Chrome or Edge:** use "Install app" (or "Add to Home screen") from the browser menu.
- **iPhone / iPad:** in Safari, Share > Add to Home Screen.

The index says "saved for offline reading" once every note is stored, so you know before you lose the connection. New notes are downloaded the next time you open the app while online; the index then offers a **Refresh** button instead of reloading under you. Each published note gets a small "← Notes" link back to the index; the files in this repo are not modified. That link and the Highlights button step aside while you scroll down, and come back when you scroll up or reach the end.

## Highlights and comments

Every published note can be marked up. Nothing in the repo changes; `tools/annotate.js` is added to the published copy of each note.

- **Highlight:** select some text and pick a colour from the small toolbar that appears (next to the selection on a computer, at the bottom of the screen on a phone). On a keyboard, `H` highlights the selection in the colour you used last.
- **Comment:** press **Comment** in that toolbar, or tap an existing highlight. The same card changes the colour or deletes the highlight. Deleting can be undone for a few seconds. Highlights that have a comment are underlined.
- **Review one note:** the **Highlights** button at the bottom right lists everything marked in the note, in reading order. Pick an entry to jump to it. **Copy all** puts the quotes and comments on the clipboard as Markdown.
- **Review everything:** the **Highlights** link on the index opens one page with every highlight and comment from all notes. Search it, filter by colour or to commented ones, order it by note or newest first, copy what is shown as Markdown, and pick an entry to open its note at that passage.
- If sync is set up but failing, the Highlights button in a note shows a red dot, and its panel says what is wrong.

Highlights are saved in the browser, and they sync between devices once sync is set up (next section). A few things to know:

- A highlight is remembered by its text, not by its position, so it stays in place when a note is edited around it. If the highlighted sentence itself is rewritten, the highlight stays in the list, marked as no longer in the note, with its comment intact.
- Highlights are stored per note path. Renaming or moving a note file starts it with a clean slate.
- One highlight can cover up to 4,000 characters. Text on buttons and inside diagrams cannot be highlighted. A highlight inside a link or a collapsible heading is opened from the list, since tapping it there follows the link or toggles the section.

## Syncing progress and highlights across devices (optional)

Notes that track progress ("mark reviewed", "done" checkboxes) save it in the browser, and so do highlights and comments, so by default each device has its own. Sync is off until you set it up, and anyone using a copy of this site can point it at their own Cloudflare account. Everything fits in Cloudflare's free tier.

How it works: a small Cloudflare Worker (`tools/sync-worker/`) stores progress and highlights in a D1 database. The site talks to the Worker, not to D1 directly, because browsers cannot call the Cloudflare API and an account API token should never sit in a browser. On each device you enter two things: the Worker's address and a token you choose.

### 1. Deploy the Worker (once)

Pick a long random token first, for example with `openssl rand -hex 32` or a password manager.

**With the command line** (needs Node.js 22 or newer):

```
cd tools/sync-worker
npx wrangler login
npx wrangler d1 create notes-sync      # prints a database_id
```

Paste that `database_id` into `tools/sync-worker/wrangler.toml` (it is an identifier, not a secret), then:

```
npx wrangler deploy                    # prints the Worker address
npx wrangler secret put SYNC_TOKEN     # paste your token when asked
```

To use your own domain instead of `*.workers.dev`, uncomment the `routes` line in `wrangler.toml` before deploying.

**Or in the Cloudflare dashboard**, with nothing installed:

1. Storage & Databases > D1 > create a database named `notes-sync`.
2. Workers & Pages > create a Worker, and replace its code with the contents of `tools/sync-worker/worker.js`.
3. In the Worker's Settings > Bindings, add a D1 binding named `DB` pointing at that database.
4. In Settings > Variables and Secrets, add a secret named `SYNC_TOKEN` with your token.
5. Optionally add a custom domain under Settings > Domains & Routes.

Opening the Worker address in a browser should show "Notes sync is running." The database table is created automatically on first use.

### 2. Turn it on, on each device

On the notes index page, press **Sync: off**, enter the Worker address and the token, and press **Save and sync**. For the next device, type the same two values, or press **Show QR code** and scan it with that device's camera, or press **Copy setup link** and open that link there. The code and the link both contain the token, so treat them like a password. On an iPhone or iPad, the home-screen app keeps its own storage, separate from Safari, so enter the values inside the app itself.

### What to expect

- Progress merges per chapter or checkbox, and highlights merge one by one. The most recent change wins, so two devices never wipe each other out. Changes made offline are sent the next time the device is online.
- A device syncs when a page opens, shortly after you change something, and when you come back to the tab. If another device changed the progress of the note you are looking at, the page reloads once to show it. Highlights and comments from another device appear without a reload.
- Progress and highlights that existed before sync was turned on are uploaded the first time each note is opened on that device.
- Reading history syncs too: when each note was last opened, its progress count and where you stopped, so "Continue reading" on one device picks up from another.
- Only progress, reading history, highlights and comments are synced, never the notes themselves. The highlighted text is stored with each highlight, so anyone who has the token can read and change those, nothing else.
- **Turn off** disconnects a device and leaves its progress and highlights in place.
- Highlights use the Worker as it is. If you deployed it before highlights existed, there is nothing to redeploy.

New notes need nothing special: anything a note saves with `localStorage` is picked up automatically.

## Backup without sync

Everything above lives in the browser's storage, which a browser may clear (Safari does after about a week without a visit, unless the site is installed as an app). If you do not use sync, press **Sync: off** on the index and use **Download backup** now and then. **Restore from a file** adds whatever is missing on the device and never removes or overwrites what is there.

## One-time setup

In the GitHub repo: Settings > Pages > Source: **GitHub Actions**.
