// All tunable values live here. Nothing else in the app hard-codes a date,
// a gap or a PIN.

export const CONFIG = {
  GIVER_NAME: "Amir",
  START_DATE: "2026-12-07", // her 30th birthday
  END_DATE:   "2027-12-07", // her 31st birthday

  MIN_GAP_DAYS: 10, // days after a photo before the next reveal
  CATCHUP_GAP_DAYS: 3, // gap used when behind pace / urgent override
  URGENT_DAYS: 14, // windows closing within this many days get priority
  MIN_LEAD_DAYS: 2, // don't reveal something with <2 days left in its window
  ANYTIME_WEIGHT: 0.6,

  TRIP_REVEAL_FROM: "2027-01-15", // trip shows up from here...
  TRIP_LAST_REVEAL: "2027-02-12", // ...until here
  LAST_REVEAL_FROM: "2027-11-15", // frame 30 can't appear before this (market open)

  ADMIN_PIN: "1620", // hidden admin panel: seven taps on the logo, then this
  DEBUG: false,
};

/**
 * Returns a list of configuration problems (empty when all is well).
 * Called at boot: unfilled dates are shouted about in the console and shown
 * in the admin status panel.
 */
export function configProblems(config = CONFIG) {
  const problems = [];
  const isDate = (v) => /^\d{4}-\d{2}-\d{2}$/.test(v || "");
  for (const key of [
    "START_DATE",
    "END_DATE",
    "TRIP_REVEAL_FROM",
    "TRIP_LAST_REVEAL",
    "LAST_REVEAL_FROM",
  ]) {
    const value = config[key];
    if (typeof value === "string" && value.includes("X")) {
      problems.push(`${key} is still a placeholder ("${value}"). Fill it in in js/config.js.`);
    } else if (!isDate(value)) {
      problems.push(`${key} is not a YYYY-MM-DD date ("${value}").`);
    }
  }
  if (problems.length === 0 && config.END_DATE <= config.START_DATE) {
    problems.push("END_DATE must be after START_DATE.");
  }
  return problems;
}
