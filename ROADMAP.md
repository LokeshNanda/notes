# Roadmap

Ideas for the notes app, from a product review on 2026-12-21. The app is good at storing and finding notes. The gap is telling you what to revise today.

Status: `[ ]` not started, `[x]` done.

## Highest value

- [x] **1. A "Revise today" queue.** The app knows when each chapter was last reviewed but only shows a count and a one-month nudge. Show a short daily list of chapters that are due, resurfacing each one at growing intervals (spaced repetition). Turns the app from a library into a revision habit.
- [x] **2. Quiz across notes.** Every note has click-to-reveal recall questions and a quiz mode, but only inside that note. Add "Quiz me" on the home page: about 10 questions from chapters already reviewed, marked "got it" or "missed it". Missed questions put their chapter back in the revise queue.
- [x] **3. A second filter level.** A category with many notes (AI engineering has 11) gets heavy. Once a category is picked, show its sub-folders (agents, rag, evals, books) as a second row of filters. Include a way to see all books across categories.
- [x] **4. Home page layout for a growing library.** One long list needs a lot of scrolling on a phone. Offer a compact cover-grid view next to the list.

## Medium value

- [ ] **5. Progress at a glance.** A small summary at the top: notes started, chapters reviewed this week, a streak. Gives motivation and makes neglected notes visible.
- [ ] **6. States on the list.** Not started, in progress and finished look nearly the same. Add a filter or sort for "in progress" and a clear "finished" mark.
- [ ] **7. Highlights as revision material.** Highlights are collected but passive. Show a "highlight of the day", or include them in the quiz.
- [ ] **8. Cheat sheets in one place.** Each note has a cheat sheet section. Add a home-page shortcut straight to it, for a quick look before an interview.

## Smaller polish

- [ ] **Several "Continue reading" items.** Show the last two or three notes, for reading several books in parallel.
- [ ] **Search.** Recent searches, and a clearer empty state with suggested tags.
- [ ] **Install banner.** It takes prime space on every visit until dismissed. Shrink it after the first view.
- [ ] **Low-resolution covers.** Three covers (DDIA second edition, Data Engineering Design Patterns, A Philosophy of Software Design) are 128px wide and look soft inside the note. Replace them with `python tools/fetch_covers.py <note> --url <image link>`.
- [ ] **Old links.** A moved note breaks old bookmarks. Leave a redirect page at the old address.
- [ ] **Favicon.** The browser tab asks for `favicon.ico`, which does not exist.

## What was built for 1 to 4 (2026-12-21)

- **Revise today:** a chapter comes back 3 days after its first review, then 7, 16, 35 and 75 days after each later one. The list shows three at a time, most pressing first, and fills up with the next unread chapter of recently opened notes.
- **Quiz me:** ten questions from the notes the filters show, taken from reviewed chapters when there are enough. A missed question puts its chapter at the top of Revise today until the chapter is marked as reviewed again.
- **Second filter row:** the sub-folders of the chosen category. With "All" chosen it offers "Books" across categories.
- **Grid view:** a button next to the sort box switches between the list and a grid of covers. A search always shows the list.

Not done yet in these four: the quiz does not use highlights (item 7), and the intervals cannot be changed from the app.

## Order

3 first (small, and the problem is already visible). Then 1 and 2 together, since they share the "what is due" logic. Then 4. Items 5 to 8 are worth doing only once the revision loop exists.
