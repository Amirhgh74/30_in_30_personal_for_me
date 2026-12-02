// Picking and unlocking. PURE functions only: no DOM, no storage, no clock.
// "Today" is always passed in as a local calendar date string (YYYY-MM-DD),
// and every comparison is a date comparison, never a timestamp one.
// Node runs this file directly in tests/scheduler.test.mjs.

/* ---------------------------------------------------------------- dates --- */

/** Days between two YYYY-MM-DD dates (b - a). Negative when b is earlier. */
export function diffDays(a, b) {
  return Math.round((utc(b) - utc(a)) / 86400000);
}

/** Adds n days to a YYYY-MM-DD date and returns a YYYY-MM-DD date. */
export function addDays(date, n) {
  const t = new Date(utc(date) + n * 86400000);
  return toISODate(t.getUTCFullYear(), t.getUTCMonth() + 1, t.getUTCDate());
}

/** Today's local calendar date as YYYY-MM-DD. */
export function todayLocal(now = new Date()) {
  return toISODate(now.getFullYear(), now.getMonth() + 1, now.getDate());
}

export function isValidDate(s) {
  return typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s);
}

// Calendar dates are anchored at UTC noon purely for arithmetic, so DST never
// shifts a day boundary. Nothing here ever looks at a time of day.
function utc(date) {
  const [y, m, d] = String(date).split("-").map(Number);
  return Date.UTC(y, m - 1, d, 12);
}

function toISODate(y, m, d) {
  return `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

/* ----------------------------------------------------------- activities --- */

const pinnedOf = (activities, kind) => activities.find((a) => a.pinned === kind);

/** The window of `a` that contains `today`, or null. */
export function windowContaining(a, today) {
  return a.windows.find(([start, end]) => today >= start && today <= end) || null;
}

/** Days until the end of the window containing today (0 = closes today). */
export function daysLeft(a, today) {
  const w = windowContaining(a, today);
  return w ? diffDays(today, w[1]) : -1;
}

/**
 * In season = today is inside one of the windows AND there are still at least
 * MIN_LEAD_DAYS days before that window ends.
 */
export function inSeason(a, today, config) {
  const w = windowContaining(a, today);
  return !!w && diffDays(today, w[1]) >= config.MIN_LEAD_DAYS;
}

/** True when a single window covers the whole year (an "anytime" activity). */
export function isAnytime(a, config) {
  return (
    a.windows.length === 1 &&
    a.windows[0][0] <= config.START_DATE &&
    a.windows[0][1] >= config.END_DATE
  );
}

/* ---------------------------------------------------------------- state --- */

const byId = (activities, id) => activities.find((a) => a.id === id);

/** Activities with no entry yet. */
export function remainingActivities(activities, state) {
  const used = new Set((state.entries || []).map((e) => e.id));
  return activities.filter((a) => !used.has(a.id));
}

/**
 * "Not now" puts an activity to sleep until a date she chose. It stays in the
 * pool, it just cannot be picked before then.
 */
export function deferredUntil(activity, state) {
  const until = (state.deferrals || {})[activity.id] ?? (state.deferrals || {})[String(activity.id)];
  return isValidDate(until) ? until : null;
}

export function isAsleep(activity, state, today) {
  const until = deferredUntil(activity, state);
  return !!until && today < until;
}

/** Awake, in season, and with enough lead time left. */
export function isAvailable(activity, state, today, config) {
  return !isAsleep(activity, state, today) && inSeason(activity, today, config);
}

/**
 * The first date this activity could be revealed: inside a window, awake, and
 * with MIN_LEAD_DAYS to spare. Null when no window is left.
 */
export function earliestAvailability(activity, state, today, config) {
  const notBefore = [today, deferredUntil(activity, state)].filter(Boolean).sort().pop();
  for (const [start, end] of [...activity.windows].sort()) {
    const date = notBefore > start ? notBefore : start;
    if (diffDays(date, end) >= config.MIN_LEAD_DAYS) return date;
  }
  return null;
}

function completedEntries(state) {
  return (state.entries || []).filter((e) => e.completedAt);
}

/** completedAt of the latest completed entry, or null. */
export function lastCompletedDate(state) {
  const dates = completedEntries(state).map((e) => e.completedAt).sort();
  return dates.length ? dates[dates.length - 1] : null;
}

/**
 * If keeping the full 10-day gap would run out of year, the gap shrinks.
 */
export function isBehindPace(today, activities, state, config) {
  const remaining = remainingActivities(activities, state);
  if (remaining.length === 0) return false;
  return diffDays(today, config.END_DATE) / remaining.length < config.MIN_GAP_DAYS + 2;
}

export function gapDays(today, activities, state, config) {
  return isBehindPace(today, activities, state, config)
    ? config.CATCHUP_GAP_DAYS
    : config.MIN_GAP_DAYS;
}

function tripIsDue(today, activities, state, config) {
  const trip = pinnedOf(activities, "trip");
  if (!trip) return false;
  const stillRemaining = remainingActivities(activities, state).some((a) => a.id === trip.id);
  if (!stillRemaining || isAsleep(trip, state, today)) return false;
  return today >= config.TRIP_REVEAL_FROM && today <= config.TRIP_LAST_REVEAL;
}

/**
 * The finale is forced when nothing but the last activity is left, or when the
 * year is over and it has not been revealed yet.
 */
function finaleIsDue(today, activities, state, config) {
  const last = pinnedOf(activities, "last");
  if (!last) return false;
  const remaining = remainingActivities(activities, state);
  const lastRemains = remaining.some((a) => a.id === last.id);
  if (!lastRemains) return false;
  // "Not now" on the finale holds it back like anything else.
  if (isAsleep(last, state, today)) return false;
  return remaining.length === 1 || today >= config.END_DATE;
}

/** Non-pinned, remaining, in-season activities: the normal pool. */
/**
 * When the finale is the only thing left and she has put it off, this is the
 * day it comes back.
 */
function sleepingFinaleDate(today, activities, state, config) {
  const last = pinnedOf(activities, "last");
  const remaining = remainingActivities(activities, state);
  if (!last || !remaining.some((a) => a.id === last.id)) return null;
  if (remaining.length !== 1 && today < config.END_DATE) return null;
  if (!isAsleep(last, state, today)) return null;
  const until = deferredUntil(last, state);
  return until > config.LAST_REVEAL_FROM ? until : config.LAST_REVEAL_FROM;
}

function candidateActivities(today, activities, state, config) {
  return remainingActivities(activities, state).filter(
    (a) => !a.pinned && isAvailable(a, state, today, config),
  );
}

/**
 * Lets an activity jump the gap when its window would close before the gap
 * ends, as long as CATCHUP_GAP_DAYS have already passed.
 */
function urgentOverride(today, activities, state, config, gapEnd) {
  const lastCompleted = lastCompletedDate(state);
  if (!lastCompleted) return false;
  if (diffDays(lastCompleted, today) < config.CATCHUP_GAP_DAYS) return false;
  const untilGapEnd = diffDays(today, gapEnd);
  return candidateActivities(today, activities, state, config).some(
    (a) => daysLeft(a, today) - config.MIN_LEAD_DAYS < untilGapEnd,
  );
}

/**
 * getState(today) → one of A, B, C, D, E (§5.2 / §7).
 *
 * Returns { state, frame, activityId?, daysLeft?, date?, beforeStart? } where
 * `frame` is the 1-based frame number the screen should show and `date` is the
 * unlock date for C and D.
 */
export function getState(today, activities, state, config) {
  const entries = state.entries || [];
  const done = completedEntries(state).length;

  // 1. Everything completed.
  if (done >= activities.length) {
    return { state: "E", frame: activities.length };
  }

  // 2. An open plan beats everything else.
  const open = entries.find((e) => !e.completedAt);
  if (open) {
    return { state: "B", frame: entries.indexOf(open) + 1, activityId: open.id };
  }

  const nextFrame = Math.min(done + 1, activities.length);

  // 3. Not started yet.
  if (today < config.START_DATE) {
    return { state: "D", frame: nextFrame, date: config.START_DATE, beforeStart: true };
  }

  // 4. The very first reveal is always waiting — unless she has already put
  //    the opening market off, in which case the normal rules take over.
  const first = pinnedOf(activities, "first");
  if (entries.length === 0 && (!first || !isAsleep(first, state, today))) {
    return { state: "A", frame: 1 };
  }

  // 5. Trip override — ignores the gap so there is notice before Carnaval.
  if (tripIsDue(today, activities, state, config)) {
    return { state: "A", frame: nextFrame };
  }

  // 6. Finale — also ignores the gap.
  if (finaleIsDue(today, activities, state, config)) {
    if (today >= config.LAST_REVEAL_FROM) return { state: "A", frame: nextFrame };
    return { state: "D", frame: nextFrame, date: config.LAST_REVEAL_FROM };
  }

  // 6b. Only the finale is left but she put it off: wait for the later of the
  //     two dates.
  const sleepingFinale = sleepingFinaleDate(today, activities, state, config);
  if (sleepingFinale) {
    return { state: "D", frame: nextFrame, date: sleepingFinale };
  }

  // 7. The gap since the last photo.
  const lastCompleted = lastCompletedDate(state);
  const gap = gapDays(today, activities, state, config);
  const gapEnd = lastCompleted ? addDays(lastCompleted, gap) : null;
  if (gapEnd && today < gapEnd) {
    if (urgentOverride(today, activities, state, config, gapEnd)) {
      return { state: "A", frame: nextFrame };
    }
    return { state: "C", frame: nextFrame, daysLeft: diffDays(today, gapEnd), date: gapEnd };
  }

  // 8. Free to reveal, if anything is in season.
  if (candidateActivities(today, activities, state, config).length > 0) {
    return { state: "A", frame: nextFrame };
  }

  const upcoming = remainingActivities(activities, state)
    .filter((a) => !a.pinned)
    .map((a) => earliestAvailability(a, state, today, config))
    .filter((date) => date && date > today)
    .sort();
  return {
    state: "D",
    frame: nextFrame,
    date: upcoming[0] || pinnedOf(activities, "last")?.windows[0][0] || config.END_DATE,
  };
}

/* ----------------------------------------------------------------- pick --- */

/**
 * pickNext(today, rng) → activity id. Only ever called in state A.
 * `rng` returns a float in [0, 1): crypto-backed in the app, seeded in tests.
 */
export function pickNext(today, activities, state, config, rng) {
  const entries = state.entries || [];

  // 1. Frame 1 is the first Christmas market, unless she postponed it.
  const first = pinnedOf(activities, "first");
  if (entries.length === 0 && first && !isAsleep(first, state, today)) return first.id;

  // 2. The trip.
  if (tripIsDue(today, activities, state, config)) return pinnedOf(activities, "trip").id;

  // 3. The finale.
  if (finaleIsDue(today, activities, state, config)) return pinnedOf(activities, "last").id;

  // 4. In-season, non-pinned, not yet revealed.
  let candidates = candidateActivities(today, activities, state, config);
  if (candidates.length === 0) {
    // Nothing in season (the caller should not have been in state A). Fall back
    // to anything remaining and non-pinned so we never return nothing.
    candidates = remainingActivities(activities, state).filter(
      (a) => !a.pinned && !isAsleep(a, state, today),
    );
    if (candidates.length === 0) return pinnedOf(activities, "last").id;
  }

  // 5. Never two "special" activities back to back.
  const previous = entries.length ? byId(activities, entries[entries.length - 1].id) : null;
  if (previous && previous.category === "special") {
    const withoutSpecial = candidates.filter((a) => a.category !== "special");
    if (withoutSpecial.length > 0) candidates = withoutSpecial;
  }

  // 6. Windows closing soon take priority: among the activities whose window
  //    shuts within URGENT_DAYS, the ones closing soonest go first; the
  //    weighted draw below only breaks ties. A flat random draw across the
  //    whole urgent tier lets a window with 3 days left lose a coin toss to one
  //    with 11, and Montréal en Lumière (11 days, right after the trip) is then
  //    missed in ~12% of simulated years — far over the 2% §11 allows.
  const urgent = candidates.filter((a) => daysLeft(a, today) <= config.URGENT_DAYS);
  let pool = candidates;
  if (urgent.length > 0) {
    const soonest = Math.min(...urgent.map((a) => daysLeft(a, today)));
    pool = urgent.filter((a) => daysLeft(a, today) === soonest);
  }

  // 7. Weighted pick: anytime activities are held back a little so seasonal
  //    ones get used while they are in season.
  const weights = pool.map((a) => (isAnytime(a, config) ? config.ANYTIME_WEIGHT : 1));
  const total = weights.reduce((s, w) => s + w, 0);
  let roll = rng() * total;
  for (let i = 0; i < pool.length; i++) {
    roll -= weights[i];
    if (roll < 0) return pool[i].id;
  }
  return pool[pool.length - 1].id;
}

/* -------------------------------------------------------------- helpers --- */

/**
 * Activities whose last window ended before today without ever being revealed.
 * Skipped silently in her UI; listed in the admin panel so the JSON can be fixed.
 */
export function missedActivities(today, activities, state) {
  return remainingActivities(activities, state).filter((a) => {
    const lastEnd = a.windows.map(([, end]) => end).sort().pop();
    return lastEnd < today;
  });
}

/** Crypto-backed rng for the app. Returns a float in [0, 1). */
export function cryptoRandom() {
  const buf = new Uint32Array(1);
  crypto.getRandomValues(buf);
  return buf[0] / 4294967296;
}
