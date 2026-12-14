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

## One-time setup

In the GitHub repo: Settings > Pages > Source: **GitHub Actions**.
