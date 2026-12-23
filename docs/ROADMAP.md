# Roadmap

Ideas for the notes app, from a product review on 2026-12-21. The app is good at storing and finding notes. The gap is telling you what to revise today.

Status: `[ ]` not started, `[x]` done.

## Highest value

- [x] **1. A "Revise today" queue.** The app knows when each chapter was last reviewed but only shows a count and a one-month nudge. Show a short daily list of chapters that are due, resurfacing each one at growing intervals (spaced repetition). Turns the app from a library into a revision habit.
- [x] **2. Quiz across notes.** Every note has click-to-reveal recall questions and a quiz mode, but only inside that note. Add "Quiz me" on the home page: about 10 questions from chapters already reviewed, marked "got it" or "missed it". Missed questions put their chapter back in the revise queue.
- [x] **3. A second filter level.** A category with many notes (AI engineering has 11) gets heavy. Once a category is picked, show its sub-folders (agents, rag, evals, books) as a second row of filters. Include a way to see all books across categories.
- [x] **4. Home page layout for a growing library.** One long list needs a lot of scrolling on a phone. Offer a compact cover-grid view next to the list.

## Medium value

- [x] **5. Progress at a glance.** A small summary at the top: notes started, chapters reviewed this week, a streak. Gives motivation and makes neglected notes visible.
- [x] **6. States on the list.** Not started, in progress and finished look nearly the same. Add a filter or sort for "in progress" and a clear "finished" mark.
- [x] **7. Highlights as revision material.** Highlights are collected but passive. Show a "highlight of the day", or include them in the quiz.
- [x] **8. Cheat sheets in one place.** Each note has a cheat sheet section. Add a home-page shortcut straight to it, for a quick look before an interview.

## Smaller polish

- [x] **Several "Continue reading" items.** Show the last two or three notes, for reading several books in parallel.
- [x] **Search.** Recent searches, and a clearer empty state with suggested tags.
- [x] **Install banner.** It takes prime space on every visit until dismissed. Shrink it after the first view.
- [x] **Low-resolution covers.** Three covers (DDIA second edition, Data Engineering Design Patterns, A Philosophy of Software Design) are 128px wide and look soft inside the note. Replace them with `python tools/fetch_covers.py <note> --url <image link>`.
- [x] **Old links.** A moved note breaks old bookmarks. Leave a redirect page at the old address.
- [x] **Favicon.** The browser tab asks for `favicon.ico`, which does not exist.

## What was built for 1 to 4 (2026-12-21)

- **Revise today:** a chapter comes back 3 days after its first review, then 7, 16, 35 and 75 days after each later one. The list shows three at a time, most pressing first, and fills up with the next unread chapter of recently opened notes.
- **Quiz me:** ten questions from the notes the filters show, taken from reviewed chapters when there are enough. A missed question puts its chapter at the top of Revise today until the chapter is marked as reviewed again.
- **Second filter row:** the sub-folders of the chosen category. With "All" chosen it offers "Books" across categories.
- **Grid view:** a button next to the sort box switches between the list and a grid of covers. A search always shows the list.

Not done yet in these four: the quiz does not use highlights (item 7), and the intervals cannot be changed from the app.

## What was built for the rest (2026-12-21)

- **5. Progress at a glance:** a line under the title with notes in progress, notes finished, chapters reviewed in the last seven days, and days in a row with a review or a quiz answer.
- **6. States:** an "Any state / In progress / Not started / Finished" box next to the sort box, and a green "Finished" mark on finished notes.
- **7. Highlights:** one highlight a day is shown on the home page and opens the note at that highlight. Highlights are not part of the quiz.
- **8. Cheat sheets:** a "Cheat sheets" button on the Revise today card lists the notes that have one and opens each at that section.
- **Continue reading:** the two notes opened before the last one are listed under it as "Also open".
- **Search:** the last six searches that found something are offered again in the search box, and an empty result suggests the most used tags.
- **Install banner:** one small line after the first visit that showed it.
- **Covers:** the three soft covers were replaced with 300 pixel wide ones from Google Books, and `tools/fetch_covers.py` now asks for that size.
- **Old links:** every moved note leaves a page at its old address that sends the reader on.
- **Favicon:** notes now carry the site's icon, so the browser stops asking for `favicon.ico`.

On a phone the cards above the list take one line each: Revise today opens when its title is tapped, the highlight shows its first line, and "Also open" and the numbers scroll sideways.

Open after this: highlights in the quiz, and a setting for the revision intervals.

## Order

3 first (small, and the problem is already visible). Then 1 and 2 together, since they share the "what is due" logic. Then 4. Items 5 to 8 are worth doing only once the revision loop exists.
