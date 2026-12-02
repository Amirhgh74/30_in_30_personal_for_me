// Every user-facing string in the app. English only.

export const COPY = {
  appName: "30 in 30",

  // §6.1 Reveal phrases — state A, one at random each time the state is shown.
  revealPhrases: [
    "Ready to see what's next?",
    "Something new is waiting. Want to look?",
    "Your next little adventure is here.",
    "One more memory, coming right up.",
    "Curious? Go on.",
    "The next frame is ready when you are.",
    "Shall we find out what we're doing?",
    "A new plan just unlocked.",
    "Guess what we're doing next.",
    "Ready for the next one?",
    "Another chapter of your 30th, ready to open.",
    "Peek at what's coming?",
    "Your next photo is waiting to happen.",
    "Let's see what the year has for us.",
    "Time for something new together.",
    "Ready? This one's a good one.",
    "Open it. You know you want to.",
    "Next up: something just for us.",
    "What will this frame be?",
    "The next plan is wrapped and waiting.",
  ],

  // §6.2 Locked messages. {n} = days left, {days} = "days" or "day" so the
  // singular reads properly ("1 more day", not "1 more days").
  lockedMessages: [
    "The next one unlocks in {n} {days}.",
    "Something's coming in {n} {days}.",
    "Patience. {n} more {days}.",
    "Your next frame is {n} {days} away.",
    "Good things take {n} more {days}.",
    "Back in {n} {days} with something new.",
  ],
  lockedDate: "Unlocks {date}",

  // §6.3 Waiting for a season to open.
  waiting: "The next plan unlocks on {date}.",
  beforeStart: "Starts on {date}.",

  // §6.4 Celebration lines — one at random.
  celebrationLines: [
    "Saved. That's a keeper.",
    "Another one for the wall.",
    "Look at you two.",
    "Frame saved. Well done.",
    "That one's going in the book.",
  ],

  // §6.5 Finale
  finaleTitle: "30 in 30.",
  finaleLine: "Thirty frames, one year. Happy birthday.",
  finaleButton: "See all 30",

  // §6.6 History empty state
  historyEmpty: "Your first frame will live here.",

  // §6.7 Install gate
  install: {
    title: "30 in 30",
    line: "Add it to your home screen to start.",
    iosTitle: "On iPhone or iPad (Safari)",
    iosSteps: [
      "Tap the Share button at the bottom of Safari.",
      "Scroll down and tap “Add to Home Screen”.",
      "Tap “Add”, then open 30 in 30 from the new icon.",
    ],
    androidTitle: "On Android (Chrome)",
    androidSteps: [
      "Tap Install below, or open the ⋮ menu.",
      "Choose “Install app” (or “Add to Home screen”).",
      "Open 30 in 30 from the new icon.",
    ],
    androidFallback: "If nothing happens, open the ⋮ menu → Install app.",
    installButton: "Install",
    otherTitle: "On this device",
    otherSteps: [
      "Open your browser menu.",
      "Choose “Install app” or “Add to Home screen”.",
      "Open 30 in 30 from the new icon.",
    ],
  },

  // Tabs and buttons
  tabNext: "Next",
  tabHistory: "History",
  showMe: "Show me",
  uploadPicture: "Upload picture",
  saveFrame: "Save this frame",
  chooseAnother: "Choose another",
  done: "Done",
  openInMaps: "Open in Maps",
  close: "Close",

  // The two ways out of a plan
  notNow: "Not right now",
  swapIt: "Something else instead",

  defer: {
    title: "When could we do this?",
    hint: "Roughly is fine. It comes back around then.",
    week: "In a week",
    twoWeeks: "In two weeks",
    month: "In a month",
    pickMonth: "Or pick a month",
    pickDate: "Or pick a day",
    save: "Save it for later",
    saved: "Saved for later.",
    back: "Back to the plan",
  },

  swap: {
    title: "What do you want to do instead?",
    titleLabel: "The plan",
    titlePlaceholder: "Dinner at the place we keep talking about",
    noteLabel: "Anything to remember (optional)",
    notePlaceholder: "Book the table, go early",
    save: "That's the plan",
    change: "Change the plan",
    back: "Keep the original",
    needTitle: "Give it a name first.",
    chip: "Our own",
  },

  // Plan section labels
  sections: {
    when: "When",
    where: "Where",
    tickets: "Tickets & booking",
    cost: "Cost",

    bring: "Bring",
    tips: "Tips",
    links: "Links",
  },

  categories: {
    "just-us": "Just us",
    event: "Out & about",
    special: "Special",
  },

  frameCounter: "Frame {n} of 30",
  saving: "Saving…",

  errors: {
    saveFailed: "That didn't save. Your phone may be out of space. Try again.",
    decodeFailed: "This photo format isn't supported, try another.",
    loadFailed: "Something went wrong loading the app. Close it and open it again.",
  },

  // Admin (not hers)
  admin: {
    title: "Admin",
    pinPrompt: "PIN",
    unlock: "Unlock",
    wrongPin: "Wrong PIN.",
    status: "Status",
    today: "Today",
    framesDone: "Frames done",
    openPlan: "Open plan",
    gapEnds: "Gap ends",
    missed: "Missed windows",
    none: "None",
    exportBackup: "Export backup",
    importBackup: "Import backup",
    undoLast: "Undo last photo",
    resetAll: "Reset everything",
    resetConfirm: 'Type RESET to erase every photo and start over.',
    resetWord: "RESET",
    importConfirm: "Replace everything on this phone with the backup?",
    undoConfirm: "Remove the most recent photo and reopen that plan?",
    dateOverride: "Date override (debug)",
    dateOverrideApply: "Apply",
    dateOverrideClear: "Clear",
    revealNow: "Reveal now, ignoring the gap (debug)",
    close: "Close",
  },
};

/** Fills a locked message: {n} → the number, {days} → "day" or "days". */
export function fillDays(template, n) {
  return template.replaceAll("{n}", String(n)).replaceAll("{days}", n === 1 ? "day" : "days");
}

// An unfilled placeholder date (2026-12-XX) is shown as it is, rather than as
// "Invalid Date", so the problem is obvious before the app is handed over.
const isRealDate = (value) => /^\d{4}-\d{2}-\d{2}$/.test(value || "");

/** Pretty local date for display, e.g. "Fri, Jan 15". */
export function formatShortDate(isoDate) {
  if (!isRealDate(isoDate)) return String(isoDate);
  const [y, m, d] = isoDate.split("-").map(Number);
  return new Date(y, m - 1, d).toLocaleDateString("en-CA", {
    weekday: "short",
    month: "short",
    day: "numeric",
  });
}

/** Longer local date, e.g. "Friday, January 15, 2027". */
export function formatLongDate(isoDate) {
  if (!isRealDate(isoDate)) return String(isoDate);
  const [y, m, d] = isoDate.split("-").map(Number);
  return new Date(y, m - 1, d).toLocaleDateString("en-CA", {
    weekday: "long",
    month: "long",
    day: "numeric",
    year: "numeric",
  });
}
