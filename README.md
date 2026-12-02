# 30 in 30

A phone web app that gives one shared activity at a time through her 30th year.
Built to `SPEC.md`: static files, no backend, no build step, no runtime network
calls. Everything she does stays on her phone in IndexedDB.

## Before handing it over

1. Fill in `js/config.js`:
   - `START_DATE` — her 30th birthday (`YYYY-MM-DD`)
   - `END_DATE` — her 31st birthday
   - `ADMIN_PIN` — change it from `0000`
   Until the dates are filled in, the app shouts in the console and shows the
   problem at the top of the admin panel.
2. Push to GitHub and enable Pages for the repo (root of the branch). The
   `.nojekyll` file is already there, so Pages serves every file as-is.
3. Open `https://<user>.github.io/<repo>/` on her phone and add it to the home
   screen. The app refuses to run in a browser tab on purpose — see below.
4. Test one reveal with `DEBUG: false`, then admin → **Reset everything** so she
   starts fresh.

## Test environment

```bash
node tools/dev-server.mjs
```

Open `http://localhost:8730/`. The server also prints a LAN address
(`http://192.168.x.x:8730/`) that your phone can open on the same Wi-Fi.

It serves the repo as-is and rewrites `js/config.js` **in memory only** — the
file on disk keeps her real dates, `DEBUG: false` and the real gap, so what you
push stays production-ready. The test build gives you:

| | Test build | On disk / GitHub Pages |
| --- | --- | --- |
| `DEBUG` | on — no install gate, admin gets a date override and "Reveal now" | off |
| `START_DATE` | today | 2026-12-07 |
| Gap between frames | **0 days** — a new plan unlocks the moment you save a photo | 10 days |

Flags:

| Flag | What it does |
| --- | --- |
| `--gap=10` | put the real ten-day gap back (any number works) |
| `--start=2027-06-01` | pretend the year started on another date |
| `--end=2027-12-07` | set the end date explicitly |
| `--all-seasons` | open every activity's window, and the trip and finale gates, so all 30 are reachable today |
| `--prod` | serve the files untouched, install gate and all |
| `9000` | a different port |

`node tools/dev-server.mjs --all-seasons` plus the zero gap lets you walk all
thirty frames to the finale in one sitting; without it the seasonal windows
apply, so in December only the winter and anytime activities come up and you
move through the year with the date override.

### Walking through a year in a few minutes

With the default test build (year already started, no gap):

1. **Show me** → frame 1 is the Christmas market. Reload the page: the same
   plan comes back, which is the point of saving the pick before showing it.
2. **Upload picture** → pick any image → **Save this frame** → the celebration.
   **Done** drops you straight on the next reveal phrase, no waiting.
3. Repeat. In December you will cycle through the winter and anytime
   activities; use admin → date override to jump to, say, `2027-01-20` for the
   trip (Quebec City for Carnaval) or `2027-07-01` for the summer ones.
4. On any plan, try **Not right now** (pick "In a week") and **Something else
   instead** (type anything) — the first sends the activity to sleep and lets
   you reveal another, the second replaces the frame with your own plan.
5. **History** fills left to right as you go; tap a tile for the viewer.
6. Admin → **Export backup** → download the zip, then **Reset everything**,
   then **Import backup** to check the restore. Admin also lists what has been
   postponed and what has been swapped.

To see the whole year end to end, including the finale screen:

```bash
node tools/dev-server.mjs --all-seasons
```

Thirty reveal-and-save rounds in a row end on "Back to the Christmas market",
then the finale and **See all 30**.

Admin is seven taps on the header logo within three seconds, then the PIN. The
date override lives in sessionStorage, so closing the tab clears it.

### What still needs a real phone

Service workers need `https://` or `localhost`, so offline mode and the
home-screen install cannot be tested over the LAN address. Test those on the
deployed GitHub Pages URL.

## Tests

```bash
node --test tests/scheduler.test.mjs
```

Unit tests for every `getState` rule and the three overrides, plus 2,000
simulated years at each of the three completion paces (photo 0–2, 0–5 and 0–8
days after the reveal). Set `SIM_RUNS=200` for a quick run.

Current results: 30.00 / 29.98 / 29.95 frames completed on average, and no
activity is missed in more than 1.1% of runs at the 0–5 day pace.

## Admin

Tap the header logo seven times within three seconds, then enter `ADMIN_PIN`.
Status, missed windows, zip backup export/import, undo last photo, and reset.

## Why the install gate

On iOS, Safari can clear a site's IndexedDB after seven days without a visit,
and a home-screen app has storage separate from Safari's tabs. With ten days
between activities, using this in a tab would quietly lose her photos.

## Beyond the spec: her two ways out of a plan

Every open plan has two options under it, as well as **Upload picture**:

- **Not right now** → "When could we do this?" with *In a week / In two weeks /
  In a month*, or a month picker, or a day picker. Roughly is fine. The plan
  closes, the activity goes to sleep until that date, and a new one can be
  revealed straight away. The frame number does not move and the ten-day gap
  still runs from the last photo she actually took, so postponing costs her
  nothing. Once the date passes, the activity is an ordinary candidate again —
  it still has to be in season, so a postponement that outlives the last window
  simply drops it (and the admin panel lists it as missed).
- **Something else instead** → she writes their own plan (a title, and
  optionally a line to remember). It takes over that frame, marked with an
  "Our own" chip, and she finishes it with a photo like any other. The activity
  it replaced never comes back. **Change the plan** re-opens the form.

This applies to the pinned frames too, including the opening market: postpone
frame 1 and the app simply reveals something else, then brings the market back
when the date arrives.

Both are stored in `state` (`deferrals: { [activityId]: date }` and
`entries[].substitute`), so they travel in the backup zip, and admin shows a
**Postponed** and a **Swapped for their own** list.

The plan view no longer shows **How to** or **Frame idea** — both were too much
on a phone. The fields are still in `activities.json`, just not rendered, so
putting either back is a few lines in `renderPlan`.

## Decisions the spec left open

- **Fonts**: Fraunces and DM Sans as variable woff2 from `@fontsource`
  (OFL), self-hosted in `fonts/`, ~37 KB each, latin subset.
- **Locked copy** carries a `{days}` token as well as `{n}` so the singular
  reads "1 more day" rather than "1 more days".
- **Frame number in states A, C and D** is the *next* frame (completed + 1);
  in the plan and on the celebration screen it is that frame's own number.
- **Urgent picks (§7 step 6)**: among the activities whose window shuts within
  `URGENT_DAYS`, the one closing soonest is taken first, and the weighted draw
  only breaks ties. A flat random draw across the whole urgent tier (the
  literal reading) lets a window with 3 days left lose a coin toss to one with
  11, and Montréal en Lumière was then missed in ~12% of simulated years —
  far above the 2% §11 accepts. With the tie-break it is ~0–1%.
- **The trip is the one activity revealed outside its own window**, from
  `TRIP_REVEAL_FROM`, which is what gives notice to book it. It is also the one
  case where a "special" can follow a "special": its window is nine days long
  and cannot be moved.
- **Photo viewer** swipes using CSS horizontal scroll-snap (native momentum, no
  gesture code); a tap closes it, a swipe does not.
- **Backup zip** holds `state.json` plus `01-<slug>.jpg …`. `state.json` also
  carries a `photoMeta` map (filename, width, height, savedAt per activity) so
  an import restores exactly, whatever the photo order.
- **Service worker** does not call `skipWaiting()`: a new version takes over at
  the next launch, so a running session never has its files replaced mid-use.
- **Sort order in History** is by `completedAt`, ties broken by reveal order.

## Not tested here

The service worker and the install flow need a real phone (or a desktop Chrome
tab) — the preview pane this was built in does not register service workers.
Everything in §11's manual list other than offline mode and the install itself
was exercised: reveal, persistence across reload, upload, celebration, history
order, the viewer, dark mode, admin export/import.
