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
- **Notes with assets** (images, separate CSS or JS) get their own folder with an `index.html`: `system-design/url-shortener/index.html`.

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
| `<meta name="description" content="...">` | One-line summary |
| `<meta name="keywords" content="a, b">` | Searchable tags |

The date shown is the date the file was first committed.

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

New notes show up the next time you open the app while online. Each published note gets a small "← Notes" link back to the index; the files in this repo are not modified.

## Highlights and comments

Every published note can be marked up. Nothing in the repo changes; `tools/annotate.js` is added to the published copy of each note.

- **Highlight:** select some text and pick a colour from the small toolbar that appears (next to the selection on a computer, at the bottom of the screen on a phone).
- **Comment:** press **Comment** in that toolbar, or tap an existing highlight. The same card changes the colour or deletes the highlight. Highlights that have a comment are underlined.
- **Review:** the **Highlights** button at the bottom right lists everything marked in the note, in reading order. Pick an entry to jump to it. **Copy all** puts the quotes and comments on the clipboard as Markdown.
- The index shows how many highlights each note has.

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

On the notes index page, press **Sync: off**, enter the Worker address and the token, and press **Save and sync**. For the next device, either type the same two values, or press **Copy setup link** and open that link there (it contains the token, so treat it like a password). On an iPhone or iPad, the home-screen app keeps its own storage, separate from Safari, so enter the values inside the app itself.

### What to expect

- Progress merges per chapter or checkbox, and highlights merge one by one. The most recent change wins, so two devices never wipe each other out. Changes made offline are sent the next time the device is online.
- A device syncs when a page opens, shortly after you change something, and when you come back to the tab. If another device changed the progress of the note you are looking at, the page reloads once to show it. Highlights and comments from another device appear without a reload.
- Progress and highlights that existed before sync was turned on are uploaded the first time each note is opened on that device.
- Only progress, highlights and comments are synced, never the notes themselves. The highlighted text is stored with each highlight, so anyone who has the token can read and change those, nothing else.
- **Turn off** disconnects a device and leaves its progress and highlights in place.
- Highlights use the Worker as it is. If you deployed it before highlights existed, there is nothing to redeploy.

New notes need nothing special: anything a note saves with `localStorage` is picked up automatically.

## One-time setup

In the GitHub repo: Settings > Pages > Source: **GitHub Actions**.
