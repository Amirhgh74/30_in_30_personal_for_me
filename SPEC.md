# 30 in 30 — Build Spec

A phone web app that gives my wife one shared activity at a time throughout her 30th year (her 30th birthday → her 31st birthday). Each activity is revealed at random, completed only by uploading a photo, and collected in a photo-only History grid.

This spec is for Claude Code. Build exactly what is described here. Where something is not specified, choose the simplest option that keeps the app reliable on a phone and say what you chose.

---

## 1. Hard constraints

- **Hosting:** static files on GitHub Pages, served from a project sub-path (`https://<user>.github.io/<repo>/`). I handle the repo and deploys.
- **No backend, no accounts, no network calls at runtime** apart from loading the app's own files. Every link in an activity is just an `<a>` that opens outside the app.
- **No build step.** Plain HTML, CSS and vanilla JavaScript (ES modules). No framework, no bundler, no npm runtime dependencies. All paths relative (`./js/app.js`, never `/js/app.js`). Add an empty `.nojekyll` file.
- **All data stays on her phone:** IndexedDB for state and photos. Nothing is uploaded anywhere.
- **Installed as a home-screen app (PWA).** This is required, not optional. See §8.
- **Phone first:** designed for a 360–430 px wide portrait screen. Must still look fine on a desktop browser (centered column, max 480 px).
- **English only.**

## 2. Files I am handing over

| File | What it is |
| --- | --- |
| `data/activities.json` | The 30 activities with all display content and date windows. Source of truth: the app reads it at runtime, nothing is hard-coded. |
| `assets/icon.svg` | App icon / logo mark (rounded square). |
| `assets/icon-square.svg` | Same, full-bleed square (for Apple touch icon). |
| `assets/icon-maskable.svg` | Same with safe-zone padding (Android maskable). |
| `assets/logo-wordmark.svg`, `assets/logo-wordmark-dark.svg` | Horizontal logo for light and dark backgrounds. |
| `assets/icon-192.png`, `icon-512.png`, `icon-maskable-512.png`, `apple-touch-icon.png` (180), `favicon-32.png` | Pre-rendered icons. |

## 3. File structure to build

```
index.html
manifest.webmanifest
sw.js
.nojekyll
css/app.css
js/config.js        all tunable values (§10)
js/copy.js          all user-facing text (§6)
js/scheduler.js     PURE functions only: picking and unlocking (§7). No DOM, no storage.
js/store.js         IndexedDB wrapper (§9)
js/photos.js        image resize/compress (§9)
js/app.js           UI, screens, routing
data/activities.json
assets/...
fonts/...           self-hosted woff2 (§4)
vendor/jszip.min.js admin backup export only (§5.9)
tests/scheduler.test.mjs   run with `node --test` (§11)
```

## 4. Design

### Colours

| Token | Light | Dark | Use |
| --- | --- | --- | --- |
| `--primary` | `#00CEC8` | `#00CEC8` | Main buttons, active tab, logo, progress highlights |
| `--primary-ink` | `#007A77` | `#33DCD7` | Text links and small text in the primary hue (`#00CEC8` is too light for text on light backgrounds) |
| `--accent` | `#FF6B57` | `#FF7D6B` | Rare highlights only: the lens dot in the logo, the "Special" chip, the celebration moment, confetti |
| `--ink` | `#0E2A33` | `#EAF6F6` | Body text; text on `--primary` buttons |
| `--bg` | `#FBF7F2` | `#0B1F26` | Page background |
| `--surface` | `#FFFFFF` | `#12303A` | Cards |
| `--muted` | `#5B6E73` | `#9DB4B8` | Secondary text |
| `--line` | `#E6E1DA` | `#24434D` | Dividers, empty grid |

- Button text on `--primary` is always `--ink` (contrast ≈ 7.6:1). **Never white text on `--primary` or `--accent`** (both fail contrast).
- Follow `prefers-color-scheme` for dark mode. Set `<meta name="theme-color">` for both schemes.

### Type

- Display: **Fraunces** (soft serif, weights 600–700): the reveal phrase, activity titles, frame counter.
- Body/UI: **DM Sans** (400, 500, 700).
- Self-host both as woff2 in `/fonts` (OFL licence; get them from Google Fonts or `@fontsource`). No Google Fonts link at runtime, so the app works offline.
- Sizes: reveal phrase 32–36 px, activity title 28–30 px, section labels 13 px uppercase tracking 0.06em, body 16–17 px, line-height 1.5.

### Shape and motion

- Radius: 20 px cards, 999 px buttons and chips. 16 px side gutter. Comfortable vertical rhythm (8 px grid).
- Primary action buttons: full-width pill, 56 px tall, fixed to the bottom of the screen above the safe area (`env(safe-area-inset-bottom)`), with a soft fade of `--bg` behind so content scrolls under it.
- Motion: short and gentle (200–350 ms). The reveal gets one bigger moment (card flips or rises in, ~600 ms). Respect `prefers-reduced-motion`.

### Logo

- Header shows `logo-wordmark.svg` (or the dark version) at ~28 px tall, centered.
- The mark is a stroke-drawn "30" whose zero is a camera lens with a coral dot. Don't redraw it; use the provided SVGs.

## 5. Screens and flows

Two tabs, shown as a segmented control just under the header: **Next** and **History**. The bottom of the screen is reserved for the main action button, so tabs live at the top.

### 5.1 Install gate (first launch in a browser)

- If the app is **not** running standalone (`display-mode: standalone` media query false and `navigator.standalone` false), show only an install screen: logo, one line ("Add 30 in 30 to your home screen to start"), and step-by-step instructions:
  - **iPhone/iPad (Safari):** tap Share → Add to Home Screen → open it from the new icon.
  - **Android (Chrome):** use the `beforeinstallprompt` event to show an **Install** button; fall back to "menu ⋮ → Install app".
- Detect the platform and show only the relevant instructions.
- **Why this matters (keep this note as a code comment):** on iOS, Safari can wipe a site's IndexedDB after 7 days without a visit, and the home-screen app has separate storage from Safari tabs. With a 10-day gap between activities, using it in a Safari tab would lose her photos. It must be used from the home-screen icon.
- Bypass the gate only when `CONFIG.DEBUG` is true (or `?debug=1` with DEBUG true) for development.
- On first standalone launch, call `navigator.storage.persist()` silently.

### 5.2 Next tab: states

The Next tab shows exactly one of these states, decided by `scheduler.js` from the stored state and today's date:

| State | When | What she sees |
| --- | --- | --- |
| **A. Ready** | Nothing open, and the scheduler says a reveal is allowed | A random phrase from the 20 in §6.1, big, vertically centered. Under it, small and muted: "Frame N of 30". Bottom button: **Show me**. |
| **B. Open plan** | An activity was revealed and has no photo yet | The plan view (§5.3) directly. No phrase screen, no reroll. |
| **C. Locked** | Last photo saved, gap not over | A random locked message from §6.2 with the day count, plus "Frame N of 30". No button (or a disabled one). |
| **D. Waiting for season** | Gap over, but no activity is in season | §6.3 message with the date of the next window opening. No button. |
| **E. Finale** | Frame 30 saved | §6.5 message and a button **See all 30** that switches to History. |

- Pick a new random phrase every time state A is displayed (app open, tab switch, return from background). Never show the same phrase twice in a row (store the last index).
- **The reveal is final.** When she taps **Show me**, pick the activity, save it to storage immediately, then animate it in. Reloading or closing the app must show the same open plan, never a new pick.

### 5.3 Plan view

Scrollable card. Top to bottom, rendering only the sections the activity has (skip null/empty fields):

1. "Frame N of 30" (small, `--muted`) and a category chip: `just-us` → "Just us", `event` → "Out & about", `special` → "Special" (accent-coloured chip).
2. **Title** (display font).
3. **Intro** (one line, slightly larger body text).
4. **When**: `when`.
5. **Where**: `where.name`, `where.address`, and if `mapsQuery` is set a small button "Open in Maps" linking to `https://www.google.com/maps/search/?api=1&query=<encoded mapsQuery>`.
6. **Tickets & booking**: `tickets`.
7. **Cost**: `cost`.
8. **How to**: `howTo` as a numbered list.
9. **Bring**: `bring` as a short list.
10. **Tips**: `tips`.
11. **Frame idea**: `photoIdea`, styled as a highlighted note with a small camera icon.
12. **Links**: each `links[]` item as an outlined pill button, `target="_blank" rel="noopener"`.

- Replace the literal token `GIVER_NAME` in any text with `CONFIG.GIVER_NAME`.
- Never show the `verify` field. It is a note for me.
- Bottom fixed button: **Upload picture**.

### 5.4 Upload flow

1. **Upload picture** opens `<input type="file" accept="image/*">`. **Do not** set `capture`, so the phone offers both "Take photo" and "Photo library".
2. Show a full-screen preview of the chosen image with two buttons: **Save this frame** (primary) and **Choose another** (text button).
3. On save: resize/compress (§9), store the photo blob, mark the activity complete with today's date, and record a `completedAt`.
4. Show the **celebration** screen: the photo in a white polaroid-style frame, "Frame N of 30" in the display font, a §6.4 line, and a small confetti burst in `--primary` and `--accent` (skip with reduced motion). Button: **Done**, which returns to the Next tab (now state C, or E after frame 30).
5. If saving fails (storage full, etc.), show a plain error, keep the plan open, and let her retry. Never mark complete without a stored photo.

Completion is only possible through this flow. There is no "mark done" button anywhere in her UI.

### 5.5 History tab

- A grid of the saved photos only: **3 columns**, square tiles, `object-fit: cover`, 4 px gaps, edge to edge.
- **Order: first frame top-left, then left-to-right, top-to-bottom, most recent last.** Sort by `completedAt`, ties by reveal order.
- **No text** on or around the grid: no titles, dates, numbers or captions.
- Never show the open plan or anything about future activities here.
- Tap a tile → full-screen photo viewer, black background, swipe left/right between photos, tap or close button to exit. No text in the viewer either.
- Empty state (no photos yet): one muted line from §6.6, centered.
- Use object URLs for thumbnails and revoke them when leaving the tab.

### 5.6 Header

Wordmark logo centered. Nothing else. (It is also the hidden admin trigger, §5.9.)

### 5.7 Before the start date / after the end

- Before `CONFIG.START_DATE`: show state D's layout with "Starts on <date>". (Lets me install it on her phone ahead of time.)
- There is no hard stop at `END_DATE`. Frame 30 gets forced on/after it (§7), and after frame 30 the app stays in state E forever, with History still browsable.

### 5.8 Offline

The whole app must work with no connection after first load (service worker, §8). Links in activities need a connection, which is fine.

### 5.9 Hidden admin panel (for me, not her)

- Open it by tapping the header logo 7 times within 3 seconds, then entering `CONFIG.ADMIN_PIN`.
- It contains:
  - Read-only status: today's date, frames done, open plan, gap end date, and the **list of activities whose window has passed unrevealed** (missed).
  - **Export backup**: a `.zip` with `state.json` and all photos named `01-<slug>.jpg` … in order, using `vendor/jszip.min.js` and a download link. This is my insurance against a lost phone. Not visible to her.
  - **Import backup**: restores state and photos from that zip, after confirmation.
  - **Undo last photo**: removes the most recent photo and reopens that plan.
  - **Reset everything**: requires typing `RESET`.
  - When `CONFIG.DEBUG` is true only: a date override field (stored in sessionStorage) and a "reveal now ignoring the gap" button, for testing.

## 6. Copy

Keep every user-facing string in `js/copy.js`.

### 6.1 Reveal phrases (state A, one at random each time)

1. Ready to see what's next?
2. Something new is waiting. Want to look?
3. Your next little adventure is here.
4. One more memory, coming right up.
5. Curious? Go on.
6. The next frame is ready when you are.
7. Shall we find out what we're doing?
8. A new plan just unlocked.
9. Guess what we're doing next.
10. Ready for the next one?
11. Another chapter of your 30th, ready to open.
12. Peek at what's coming?
13. Your next photo is waiting to happen.
14. Let's see what the year has for us.
15. Time for something new together.
16. Ready? This one's a good one.
17. Open it. You know you want to.
18. Next up: something just for us.
19. What will this frame be?
20. The next plan is wrapped and waiting.

### 6.2 Locked messages (state C; `{n}` = days left; "1 day" singular)

1. The next one unlocks in {n} days.
2. Something's coming in {n} days.
3. Patience. {n} more days.
4. Your next frame is {n} days away.
5. Good things take {n} more days.
6. Back in {n} days with something new.

Under it, small and muted: the date, e.g. "Unlocks Fri, Jan 15".

### 6.3 Waiting for season (state D)

"The next plan unlocks on {date}." (The date is when the soonest unrevealed window opens.)

### 6.4 Celebration lines (one at random)

1. Saved. That's a keeper.
2. Another one for the wall.
3. Look at you two.
4. Frame saved. Well done.
5. That one's going in the book.

### 6.5 Finale (state E)

Title: "30 in 30."
Line: "Thirty frames, one year. Happy birthday."

### 6.6 History empty state

"Your first frame will live here."

### 6.7 Install gate

Title: "30 in 30". Line: "Add it to your home screen to start." Platform steps as in §5.1.

## 7. Scheduling rules (`js/scheduler.js`)

All dates are **local calendar dates** (`YYYY-MM-DD`) in the phone's time zone. Compare dates, never timestamps. "Today" comes from the device clock, or from the debug override.

### Inputs

- `activities` (from JSON). Each has `windows: [[startDate, endDate], ...]` (inclusive) and `pinned: "first" | "trip" | "last" | null`.
- `state.entries`: ordered list of `{ id, revealedAt, completedAt | null }`.
- `CONFIG` (§10).

### Definitions

- `remaining` = activities with no entry.
- `inSeason(a, today)` = today falls in one of `a.windows` **and** at least `MIN_LEAD_DAYS` (2) days are left before that window ends.
- `daysLeft(a, today)` = days until the end of the window containing today.
- `lastCompleted` = `completedAt` of the latest completed entry.
- `behindPace` = `(daysUntil(END_DATE) / remaining.length) < MIN_GAP_DAYS + 2`. In plain words: if keeping the 10-day gap would run out of year, the gap shrinks.
- `gap` = `behindPace ? CATCHUP_GAP_DAYS : MIN_GAP_DAYS`.

### `getState(today)` → A / B / C / D / E

1. All 30 completed → **E**.
2. An entry has `completedAt == null` → **B** (open plan).
3. Before `START_DATE` → **D** ("Starts on …").
4. No entries yet → **A** (the first reveal is always the `first` activity).
5. **Trip override:** the `trip` activity is remaining and `TRIP_REVEAL_FROM ≤ today ≤ TRIP_LAST_REVEAL` → **A**. This ignores the gap.
6. **Final:** if only the `last` activity remains, or `today ≥ END_DATE` and `last` remains, then: if `today ≥ LAST_REVEAL_FROM` → **A**, else **D** with `LAST_REVEAL_FROM`. This ignores the gap.
7. **Gap:** if `today < lastCompleted + gap`:
   - **Urgent override:** if `today ≥ lastCompleted + CATCHUP_GAP_DAYS` and some remaining non-pinned activity is in season and its window would close before the gap ends (`daysLeft - MIN_LEAD_DAYS < daysUntil(gapEnd)`), → **A**.
   - Otherwise → **C**, with days left until `lastCompleted + gap`.
8. If there is at least one candidate (below) → **A**. Otherwise → **D** with the earliest window start among remaining non-pinned activities that is after today.

### `pickNext(today, rng)` → activity id (only called in state A)

1. No entries → the `first` activity.
2. Trip override condition (rule 5 above) true → the `trip` activity.
3. Final condition (rule 6) true → the `last` activity.
4. `candidates` = remaining activities, excluding `first`, `trip` and `last`, that are `inSeason` today.
5. If the previous revealed activity was `special`, drop `special` candidates (unless that leaves none).
6. `urgent` = candidates with `daysLeft ≤ URGENT_DAYS`. Pool = `urgent` if not empty, else `candidates`.
7. Weighted random pick from the pool: weight `ANYTIME_WEIGHT` (0.6) for activities whose single window spans the whole year, `1.0` for everything else. This uses up seasonal activities while they're in season.
8. `rng` is injected (use `crypto.getRandomValues` in the app, a seeded generator in tests).

### Guarantees

- Frame 1 is always the first Christmas market. Frame 30 is always the second Christmas market.
- The trip is revealed between `TRIP_REVEAL_FROM` and `TRIP_LAST_REVEAL`, giving notice before Carnaval (Feb 5–14).
- Nothing is ever revealed outside its window (no kayak in January).
- No two `special` activities back to back.
- Only one open plan at a time. The next one only unlocks after a photo plus the gap.

### Missed windows

If an activity's last window ends before it is revealed, it is skipped silently. She never sees it. It shows in the admin "missed" list so I can widen its window in the JSON.

### Reference simulation (already run while writing this spec)

2,000 simulated years at each pace, with her uploading the photo 0–2, 0–5 and 0–8 days after each reveal. Runs averaged 29.9–30 of 30 frames. Most activities were missed in under 1% of runs. The worst case was Montréal en Lumière (Feb 18–28, right after the trip), missed in about 1% of runs at the 0–5 day pace and about 7% at 0–8 days. Your test (§11) must reproduce numbers in this range.

## 8. PWA

- `manifest.webmanifest`: `name` "30 in 30", `short_name` "30 in 30", `start_url` "./", `scope` "./", `display` "standalone", `orientation` "portrait", `background_color` "#FBF7F2", `theme_color` "#00CEC8", icons: 192, 512, maskable 512 (`purpose: "maskable"`).
- `index.html`: `<link rel="apple-touch-icon" href="assets/apple-touch-icon.png">`, `<meta name="apple-mobile-web-app-capable" content="yes">`, `<meta name="apple-mobile-web-app-title" content="30 in 30">`, status bar style `default`, viewport with `viewport-fit=cover`, favicon.
- `sw.js`: precache every app file (HTML, CSS, JS, JSON, fonts, icons, vendor) with a versioned cache name (`30in30-v1`). Cache-first for app files, and delete old caches on activate. When I push an update and bump the version, the new worker installs and takes over on the next launch. Never cache photos (they live in IndexedDB).
- Register the worker with a relative path (`./sw.js`) so it works under the repo sub-path.

## 9. Storage and photos

- IndexedDB database `30in30`, version 1:
  - store `state`, a single record `{ version: 1, entries: [...], lastPhraseIndex }`.
  - store `photos`, key = activity id, value = `{ blob, width, height, savedAt }`.
- Write photo and state in **one transaction** so a frame is never marked complete without its photo.
- **Resize before saving:** decode with `createImageBitmap(file, { imageOrientation: "from-image" })` (respect EXIF rotation; fall back to an `<img>` if unsupported). Scale so the longest side is at most **2000 px**, draw to a canvas, export JPEG at quality **0.85**. Typical result: 300–700 KB. 30 photos ≈ 20 MB, well within quota.
- iPhone HEIC files usually arrive as JPEG from the file picker. If decoding fails, show "This photo format isn't supported, try another" and keep the plan open.
- Show a small spinner during save. It can take a second on older phones.

## 10. Config (`js/config.js`)

```js
export const CONFIG = {
  GIVER_NAME: "Amir",
  START_DATE: "2026-12-XX",       // her 30th birthday — FILL IN
  END_DATE:   "2027-12-XX",       // her 31st birthday — FILL IN

  MIN_GAP_DAYS: 10,               // days after a photo before the next reveal
  CATCHUP_GAP_DAYS: 3,            // gap used when behind pace / urgent override
  URGENT_DAYS: 14,                // windows closing within this many days get priority
  MIN_LEAD_DAYS: 2,               // don't reveal something with <2 days left in its window
  ANYTIME_WEIGHT: 0.6,

  TRIP_REVEAL_FROM: "2027-01-15", // trip shows up from here...
  TRIP_LAST_REVEAL: "2027-02-12", // ...until here
  LAST_REVEAL_FROM: "2027-11-15", // frame 30 can't appear before this (market open)

  ADMIN_PIN: "0000",              // change before giving it to her
  DEBUG: false,
};
```

Fail loudly in the console (and in admin status) if `START_DATE` or `END_DATE` still contains `XX`.

## 11. Testing and acceptance

### Automated (`node --test tests/`)

`scheduler.js` must import nothing from the DOM so Node can test it directly. Write:

1. **Unit tests:** each `getState` rule; the trip override; the final override; the urgent override; no two `special` in a row; nothing revealed outside its window; `MIN_LEAD_DAYS`.
2. **Full-year simulation:** with a seeded RNG, simulate 2,000 years for each completion pace (photo uploaded 0–2, 0–5, 0–8 days after reveal), checking reveals daily from `START_DATE`. Use `START_DATE = 2026-12-05` and `END_DATE = 2027-12-05` for the test. Assert on every run:
   - frame 1 is the first market, the last frame is the second market;
   - the trip is revealed within `[TRIP_REVEAL_FROM, TRIP_LAST_REVEAL]`;
   - every reveal date is inside that activity's window;
   - the gap rule is respected (except the trip, last and urgent overrides);
   - at most one open plan at any time.
   Print the average frames completed and the miss rate per activity. Fail if any activity is missed in more than 2% of runs at the 0–5 day pace.

### Manual, on real phones (iPhone Safari and Android Chrome)

- Install gate shows in the browser; the app works after adding it to the home screen.
- Reveal → close the app → reopen: same plan.
- Upload by camera and from the library; a portrait photo stays upright.
- History order is correct after 3+ frames; no text visible; the photo viewer swipes.
- Airplane mode: the app opens and all screens work.
- Dark mode looks right.
- Admin export → reset → import restores everything.

## 12. Out of scope

Accounts, sync, sharing, notifications, editing activities in the app, multiple users, languages other than English, analytics.

## 13. Before handing to her (checklist for me)

- Fill in `START_DATE`, `END_DATE` and `ADMIN_PIN` in `config.js`.
- Re-check the `verify` notes in `activities.json` as 2027 dates are announced, and update windows or text, then push. Content updates reach her phone through the service worker version bump.
- Install it on her phone from the home-screen icon and test one reveal with DEBUG off. Then use admin → Reset so she starts fresh.
