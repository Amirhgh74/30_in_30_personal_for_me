// Run with:  node --test tests/
//
// scheduler.js imports nothing from the DOM, so Node can test it directly.

import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

import {
  addDays,
  diffDays,
  getState,
  inSeason,
  isAnytime,
  daysLeft,
  earliestAvailability,
  isAvailable,
  missedActivities,
  pickNext,
  remainingActivities,
} from "../js/scheduler.js";
import { CONFIG } from "../js/config.js";

const here = dirname(fileURLToPath(import.meta.url));
const ACTIVITIES = JSON.parse(
  readFileSync(join(here, "..", "data", "activities.json"), "utf8"),
).activities;

// The spec fixes the test year so results are comparable run to run.
const config = { ...CONFIG, START_DATE: "2026-12-05", END_DATE: "2027-12-05", DEBUG: false };

const FIRST = ACTIVITIES.find((a) => a.pinned === "first");
const TRIP = ACTIVITIES.find((a) => a.pinned === "trip");
const LAST = ACTIVITIES.find((a) => a.pinned === "last");
const byId = (id) => ACTIVITIES.find((a) => a.id === id);

/** Deterministic rng (mulberry32) so simulations are reproducible. */
function seeded(seed) {
  let s = seed >>> 0;
  return function rng() {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Builds a state object from a compact list of [id, revealedAt, completedAt]. */
const st = (...rows) => ({
  entries: rows.map(([id, revealedAt, completedAt = null]) => ({ id, revealedAt, completedAt })),
  lastPhraseIndex: -1,
});

/* ------------------------------------------------------------ date math --- */

test("date helpers compare calendar dates, not timestamps", () => {
  assert.equal(diffDays("2026-12-05", "2026-12-15"), 10);
  assert.equal(diffDays("2026-12-15", "2026-12-05"), -10);
  assert.equal(addDays("2026-12-28", 10), "2027-01-07");
  // Across a DST change (Mar 8, 2027 in Montréal) a day is still a day.
  assert.equal(diffDays("2027-03-06", "2027-03-10"), 4);
  assert.equal(addDays("2027-03-06", 4), "2027-03-10");
  assert.equal(addDays("2027-02-27", 2), "2027-03-01");
});

/* -------------------------------------------------------------- getState --- */

test("D before the start date", () => {
  const r = getState("2026-12-01", ACTIVITIES, st(), config);
  assert.equal(r.state, "D");
  assert.equal(r.date, config.START_DATE);
  assert.equal(r.beforeStart, true);
});

test("A with no entries, and frame 1 is always the first market", () => {
  const r = getState("2026-12-05", ACTIVITIES, st(), config);
  assert.equal(r.state, "A");
  assert.equal(r.frame, 1);
  assert.equal(pickNext("2026-12-05", ACTIVITIES, st(), config, seeded(1)), FIRST.id);
});

test("B while a plan is open, whatever the date", () => {
  const state = st([FIRST.id, "2026-12-05", null]);
  for (const day of ["2026-12-05", "2026-12-20", "2027-06-01"]) {
    const r = getState(day, ACTIVITIES, state, config);
    assert.equal(r.state, "B");
    assert.equal(r.activityId, FIRST.id);
    assert.equal(r.frame, 1);
  }
});

test("C inside the gap, with the days left and the unlock date", () => {
  const state = st([FIRST.id, "2026-12-05", "2026-12-06"]);
  const r = getState("2026-12-10", ACTIVITIES, state, config);
  assert.equal(r.state, "C");
  assert.equal(r.date, "2026-12-16"); // 2026-12-06 + MIN_GAP_DAYS
  assert.equal(r.daysLeft, 6);
  assert.equal(r.frame, 2);
});

test("A once the gap is over", () => {
  const state = st([FIRST.id, "2026-12-05", "2026-12-06"]);
  assert.equal(getState("2026-12-16", ACTIVITIES, state, config).state, "A");
});

test("E when all 30 are completed", () => {
  const state = st(...ACTIVITIES.map((a, i) => [a.id, "2027-01-01", `2027-01-0${(i % 9) + 1}`]));
  const r = getState("2027-12-06", ACTIVITIES, state, config);
  assert.equal(r.state, "E");
  assert.equal(r.frame, 30);
});

test("D when the gap is over but nothing is in season", () => {
  // Only two deep-winter activities left, in mid-summer.
  const kept = new Set([3, 8, LAST.id]); // skating, Montréal en Lumière, finale
  const state = st(
    ...ACTIVITIES.filter((a) => !kept.has(a.id)).map((a) => [a.id, "2027-01-01", "2027-01-01"]),
  );
  const r = getState("2027-07-01", ACTIVITIES, state, config);
  assert.equal(r.state, "D");
  assert.ok(r.date > "2027-07-01", "D points at a future window start");
});

/* ------------------------------------------------------------- overrides --- */

test("trip override reveals the trip inside its window, ignoring the gap", () => {
  // A photo saved yesterday would normally lock the app for 10 days.
  const state = st([FIRST.id, "2026-12-05", "2027-01-19"]);
  const r = getState("2027-01-20", ACTIVITIES, state, config);
  assert.equal(r.state, "A");
  assert.equal(pickNext("2027-01-20", ACTIVITIES, state, config, seeded(7)), TRIP.id);
});

test("the trip is not forced before TRIP_REVEAL_FROM or after TRIP_LAST_REVEAL", () => {
  const state = st([FIRST.id, "2026-12-05", "2026-12-20"]);
  assert.notEqual(pickNext("2027-01-02", ACTIVITIES, state, config, seeded(3)), TRIP.id);
  const later = st([FIRST.id, "2026-12-05", "2027-02-20"]);
  assert.notEqual(pickNext("2027-02-25", ACTIVITIES, later, config, seeded(3)), TRIP.id);
});

test("finale override: last activity only, held back until LAST_REVEAL_FROM", () => {
  const state = st(
    ...ACTIVITIES.filter((a) => a.id !== LAST.id).map((a) => [a.id, "2027-01-01", "2027-01-01"]),
  );
  const early = getState("2027-11-01", ACTIVITIES, state, config);
  assert.equal(early.state, "D");
  assert.equal(early.date, config.LAST_REVEAL_FROM);

  const open = getState("2027-11-20", ACTIVITIES, state, config);
  assert.equal(open.state, "A");
  assert.equal(open.frame, 30);
  assert.equal(pickNext("2027-11-20", ACTIVITIES, state, config, seeded(9)), LAST.id);
});

test("frame 30 is forced after END_DATE even with others remaining", () => {
  const state = st(
    ...ACTIVITIES.filter((a) => a.id !== LAST.id && a.id !== 5).map((a) => [
      a.id,
      "2027-01-01",
      "2027-01-01",
    ]),
  );
  const r = getState("2027-12-06", ACTIVITIES, state, config);
  assert.equal(r.state, "A");
  assert.equal(pickNext("2027-12-06", ACTIVITIES, state, config, seeded(4)), LAST.id);
});

test("urgent override jumps the gap for a window about to close", () => {
  // Montréal en Lumière runs Feb 18–28 and nothing else is left but anytime ones.
  const keep = new Set([8, LAST.id, 2, 7]);
  const state = st(
    ...ACTIVITIES.filter((a) => !keep.has(a.id)).map((a) => [a.id, "2027-01-01", "2027-01-01"]),
    [2, "2027-02-18", "2027-02-20"],
  );
  // 3 days after the photo (CATCHUP_GAP_DAYS) the closing window wins.
  const r = getState("2027-02-23", ACTIVITIES, state, config);
  assert.equal(r.state, "A");
  // ...but not before CATCHUP_GAP_DAYS have passed.
  assert.equal(getState("2027-02-21", ACTIVITIES, state, config).state, "C");
});

/* ----------------------------------------------------------------- picks --- */

test("nothing is ever picked outside its window", () => {
  const rng = seeded(11);
  const state = st([FIRST.id, "2026-12-05", "2026-12-06"]);
  for (let i = 0; i < 400; i++) {
    const day = addDays("2026-12-16", i % 350);
    if (getState(day, ACTIVITIES, state, config).state !== "A") continue;
    const id = pickNext(day, ACTIVITIES, state, config, rng);
    const a = byId(id);
    if (a.pinned === "trip") continue; // revealed ahead of its window on purpose
    assert.ok(
      a.windows.some(([s, e]) => day >= s && day <= e),
      `${a.title} picked on ${day}, outside ${JSON.stringify(a.windows)}`,
    );
  }
});

test("MIN_LEAD_DAYS keeps a window that is about to shut out of the pool", () => {
  const skating = byId(3); // 2026-12-12 … 2027-03-08
  assert.equal(inSeason(skating, "2027-03-06", config), true); // 2 days left
  assert.equal(inSeason(skating, "2027-03-07", config), false); // 1 day left
  assert.equal(daysLeft(skating, "2027-03-07"), 1);
  assert.equal(inSeason(skating, "2027-03-09", config), false); // closed
});

test("no two specials back to back", () => {
  const special = ACTIVITIES.find((a) => a.category === "special" && !a.pinned);
  const state = st([FIRST.id, "2026-12-05", "2026-12-06"], [special.id, "2026-12-16", "2026-12-17"]);
  for (let seed = 0; seed < 200; seed++) {
    const id = pickNext("2026-12-27", ACTIVITIES, state, config, seeded(seed));
    assert.notEqual(byId(id).category, "special", `special followed a special (seed ${seed})`);
  }
});

test("anytime activities are recognised and weighted down", () => {
  assert.equal(isAnytime(byId(2), config), true); // movie night, whole year
  assert.equal(isAnytime(byId(3), config), false); // skating, winter only
  assert.equal(isAnytime(byId(4), config), false); // two windows
});

test("missedActivities lists only windows that closed unrevealed", () => {
  const state = st([FIRST.id, "2026-12-05", "2026-12-06"]);
  const missed = missedActivities("2027-03-10", ACTIVITIES, state).map((a) => a.id);
  assert.ok(missed.includes(3), "skating (ended 2027-03-08) should be missed");
  assert.ok(!missed.includes(9), "butterflies run to 2027-04-25");
  assert.ok(!missed.includes(FIRST.id), "already revealed");
});

/* --------------------------------------- "not now" and "something else" --- */

/** State with deferrals: st() plus a { id: date } map. */
const withDeferrals = (state, deferrals) => ({ ...state, deferrals });

test("a postponed activity is not picked before its date, and is after", () => {
  const skating = byId(3); // 2026-12-12 … 2027-03-08
  // The trip is already done, so its override cannot win every pick below.
  const asleep = withDeferrals(
    st([FIRST.id, "2026-12-05", "2026-12-06"], [TRIP.id, "2027-01-10", "2027-01-11"]),
    { 3: "2027-01-20" },
  );

  assert.equal(inSeason(skating, "2026-12-20", config), true);
  assert.equal(isAvailable(skating, asleep, "2026-12-20", config), false);
  assert.equal(isAvailable(skating, asleep, "2027-01-20", config), true);

  for (let seed = 0; seed < 150; seed++) {
    assert.notEqual(
      pickNext("2026-12-20", ACTIVITIES, asleep, config, seeded(seed)),
      3,
      `skating was picked while postponed (seed ${seed})`,
    );
  }
  // Once the date arrives it is back in the pool like anything else.
  const picks = new Set();
  for (let seed = 0; seed < 300; seed++) {
    picks.add(pickNext("2027-01-21", ACTIVITIES, asleep, config, seeded(seed)));
  }
  assert.ok(picks.has(3), "skating never came back after its postponement ended");
});

test("postponing the open plan clears it and does not move the frame number", () => {
  // Frame 2 was revealed and then postponed: the entry is gone, frame 2 is
  // still next, and the gap still runs from the last photo.
  const before = st([FIRST.id, "2026-12-05", "2026-12-06"], [3, "2026-12-16", null]);
  assert.equal(getState("2026-12-16", ACTIVITIES, before, config).state, "B");

  const after = withDeferrals(st([FIRST.id, "2026-12-05", "2026-12-06"]), { 3: "2027-01-20" });
  const state = getState("2026-12-16", ACTIVITIES, after, config);
  assert.equal(state.state, "A");
  assert.equal(state.frame, 2);
});

test("postponing the opening market moves frame 1 on to something else", () => {
  const asleep = withDeferrals(st(), { [FIRST.id]: "2027-01-05" });
  const status = getState("2026-12-10", ACTIVITIES, asleep, config);
  assert.equal(status.state, "A");
  assert.equal(status.frame, 1);
  for (let seed = 0; seed < 100; seed++) {
    const id = pickNext("2026-12-10", ACTIVITIES, asleep, config, seeded(seed));
    assert.notEqual(id, FIRST.id, `the postponed market was revealed anyway (seed ${seed})`);
    assert.ok(
      byId(id).windows.some(([s, e]) => "2026-12-10" >= s && "2026-12-10" <= e),
      "the replacement was out of season",
    );
  }
  // It is a normal candidate again once it wakes up.
  const picks = new Set();
  for (let seed = 0; seed < 300; seed++) {
    picks.add(pickNext("2027-01-05", ACTIVITIES, asleep, config, seeded(seed)));
  }
  assert.ok(picks.has(FIRST.id), "the market never came back");
});

test("postponing the trip holds the trip override back", () => {
  const asleep = withDeferrals(st([FIRST.id, "2026-12-05", "2027-01-19"]), { 6: "2027-02-10" });
  assert.notEqual(pickNext("2027-01-20", ACTIVITIES, asleep, config, seeded(7)), TRIP.id);
  // Still inside TRIP_LAST_REVEAL once it wakes up.
  assert.equal(pickNext("2027-02-10", ACTIVITIES, asleep, config, seeded(7)), TRIP.id);
});

test("D points at the postponement date when nothing else is awake", () => {
  const keep = new Set([3, LAST.id]);
  const state = withDeferrals(
    st(
      ...ACTIVITIES.filter((a) => !keep.has(a.id)).map((a) => [a.id, "2027-01-01", "2027-01-01"]),
    ),
    { 3: "2027-02-20" },
  );
  const result = getState("2027-01-20", ACTIVITIES, state, config);
  assert.equal(result.state, "D");
  assert.equal(result.date, "2027-02-20");
});

test("earliestAvailability respects both the window and the postponement", () => {
  const butterflies = byId(9); // 2027-02-20 … 2027-04-25
  const none = { entries: [] };
  assert.equal(earliestAvailability(butterflies, none, "2027-01-01", config), "2027-02-20");
  assert.equal(earliestAvailability(butterflies, none, "2027-03-01", config), "2027-03-01");
  assert.equal(
    earliestAvailability(butterflies, { entries: [], deferrals: { 9: "2027-03-10" } }, "2027-03-01", config),
    "2027-03-10",
  );
  // Postponed past the end of its last window: no date left.
  assert.equal(
    earliestAvailability(butterflies, { entries: [], deferrals: { 9: "2027-05-01" } }, "2027-03-01", config),
    null,
  );
});

test("a swapped frame keeps its slot and keeps the activity out of the pool", () => {
  const state = {
    entries: [
      { id: FIRST.id, revealedAt: "2026-12-05", completedAt: "2026-12-06" },
      { id: 3, revealedAt: "2026-12-16", completedAt: null, substitute: { title: "Ramen crawl" } },
    ],
    lastPhraseIndex: -1,
  };
  const open = getState("2026-12-16", ACTIVITIES, state, config);
  assert.equal(open.state, "B", "the swapped plan is still the open plan");
  assert.equal(open.activityId, 3);
  assert.equal(open.frame, 2);

  // Once its photo is in, skating never comes back.
  state.entries[1].completedAt = "2026-12-17";
  assert.ok(!remainingActivities(ACTIVITIES, state).some((a) => a.id === 3));
  for (let seed = 0; seed < 100; seed++) {
    assert.notEqual(pickNext("2026-12-27", ACTIVITIES, state, config, seeded(seed)), 3);
  }
});

/* ------------------------------------------------- full-year simulation --- */

/**
 * Plays a whole year day by day: reveal when the scheduler says A, then upload
 * the photo `0..maxDelay` days later. Returns the run's reveal log.
 */
function simulateYear(rng, maxDelay) {
  const state = { entries: [], lastPhraseIndex: -1 };
  const log = [];
  let pendingUpload = null; // { id, on }
  // Run past END_DATE so the forced finale and catch-ups still happen.
  const lastDay = addDays(config.END_DATE, 30);
  for (let day = config.START_DATE; day <= lastDay; day = addDays(day, 1)) {
    if (pendingUpload && day >= pendingUpload.on) {
      const entry = state.entries.find((e) => e.id === pendingUpload.id);
      entry.completedAt = day;
      pendingUpload = null;
    }
    const open = state.entries.filter((e) => !e.completedAt).length;
    assert.ok(open <= 1, `two open plans on ${day}`);
    if (open > 0) continue;

    const s = getState(day, ACTIVITIES, state, config);
    if (s.state !== "A") continue;

    const id = pickNext(day, ACTIVITIES, state, config, rng);
    const prevCompleted = state.entries.length
      ? state.entries.map((e) => e.completedAt).filter(Boolean).sort().pop()
      : null;
    // Were there any non-special alternatives at this moment? Rule 5 drops
    // specials only when that still leaves a candidate.
    const nonSpecialAlternatives = remainingActivities(ACTIVITIES, state).filter(
      (a) => !a.pinned && a.category !== "special" && inSeason(a, day, config),
    ).length;
    state.entries.push({ id, revealedAt: day, completedAt: null });
    log.push({ id, day, prevCompleted, frame: state.entries.length, nonSpecialAlternatives });
    pendingUpload = { id, on: addDays(day, Math.floor(rng() * (maxDelay + 1))) };
  }
  return { state, log };
}

function runPace(maxDelay, runs, seed0) {
  const missRate = new Map(ACTIVITIES.map((a) => [a.id, 0]));
  let framesTotal = 0;

  for (let r = 0; r < runs; r++) {
    const rng = seeded(seed0 + r);
    const { state, log } = simulateYear(rng, maxDelay);
    const completed = state.entries.filter((e) => e.completedAt);
    framesTotal += completed.length;

    // Frame 1 is the first market; the last frame is the second market.
    assert.equal(log[0].id, FIRST.id, `run ${r}: frame 1 was not the first market`);
    assert.equal(
      log[log.length - 1].id,
      LAST.id,
      `run ${r}: the final frame was not the second market`,
    );

    const tripEntry = log.find((l) => l.id === TRIP.id);
    if (tripEntry) {
      assert.ok(
        tripEntry.day >= config.TRIP_REVEAL_FROM && tripEntry.day <= config.TRIP_LAST_REVEAL,
        `run ${r}: trip revealed on ${tripEntry.day}`,
      );
    }

    for (const l of log) {
      const a = byId(l.id);
      // Every reveal is inside a window — except the trip, which is revealed
      // deliberately ahead of Carnaval so there is notice to book it.
      if (a.pinned === "trip") continue;
      assert.ok(
        a.windows.some(([s, e]) => l.day >= s && l.day <= e),
        `run ${r}: ${a.title} revealed on ${l.day} outside its window`,
      );

      // The gap is respected, except for the three documented overrides.
      if (!l.prevCompleted || a.pinned) continue;
      const waited = diffDays(l.prevCompleted, l.day);
      if (waited >= config.MIN_GAP_DAYS) continue;
      const urgentish = waited >= config.CATCHUP_GAP_DAYS;
      assert.ok(
        urgentish,
        `run ${r}: ${a.title} revealed only ${waited} days after a photo on ${l.day}`,
      );
    }

    // No two specials in a row. The pinned trip is the one exception: it has a
    // fixed 9-day window and must be revealed inside it, whatever came before.
    for (let i = 1; i < log.length; i++) {
      if (byId(log[i].id).pinned === "trip") continue;
      // ...and rule 5 itself allows a special to follow a special when nothing
      // else is in season.
      if (log[i].nonSpecialAlternatives === 0) continue;
      if (byId(log[i - 1].id).category === "special") {
        assert.notEqual(
          byId(log[i].id).category,
          "special",
          `run ${r}: two specials in a row at frame ${i + 1}`,
        );
      }
    }

    const seen = new Set(log.map((l) => l.id));
    for (const a of ACTIVITIES) if (!seen.has(a.id)) missRate.set(a.id, missRate.get(a.id) + 1);
  }

  return { avgFrames: framesTotal / runs, missRate };
}

function report(label, result, runs) {
  const misses = [...result.missRate.entries()]
    .filter(([, n]) => n > 0)
    .sort((a, b) => b[1] - a[1])
    .map(([id, n]) => `    ${byId(id).title}: ${((n / runs) * 100).toFixed(2)}%`);
  console.log(`\n  ${label}: average ${result.avgFrames.toFixed(2)} of 30 frames completed`);
  console.log(misses.length ? `  missed in some runs:\n${misses.join("\n")}` : "  no misses");
}

const RUNS = Number(process.env.SIM_RUNS || 2000);

test(`simulation — photo 0–2 days after the reveal (${RUNS} years)`, () => {
  const result = runPace(2, RUNS, 1000);
  report("0–2 day pace", result, RUNS);
  assert.ok(result.avgFrames > 29.5, `average only ${result.avgFrames}`);
});

test(`simulation — photo 0–5 days after the reveal (${RUNS} years)`, () => {
  const result = runPace(5, RUNS, 50000);
  report("0–5 day pace", result, RUNS);
  assert.ok(result.avgFrames > 29.5, `average only ${result.avgFrames}`);
  // The acceptance bar from §11: nothing missed in more than 2% of runs.
  for (const [id, n] of result.missRate) {
    const rate = n / RUNS;
    assert.ok(rate <= 0.02, `${byId(id).title} missed in ${(rate * 100).toFixed(2)}% of runs`);
  }
});

test(`simulation — photo 0–8 days after the reveal (${RUNS} years)`, () => {
  const result = runPace(8, RUNS, 90000);
  report("0–8 day pace", result, RUNS);
  assert.ok(result.avgFrames > 29, `average only ${result.avgFrames}`);
});
