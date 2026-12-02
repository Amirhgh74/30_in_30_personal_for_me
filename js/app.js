// UI, screens and routing. All of the logic about *what* to show lives in
// scheduler.js; this file only draws it and talks to the store.

import { CONFIG, configProblems } from "./config.js";
import { COPY, fillDays, formatShortDate, formatLongDate } from "./copy.js";
import {
  addDays,
  cryptoRandom,
  diffDays,
  getState,
  lastCompletedDate,
  gapDays,
  missedActivities,
  pickNext,
  todayLocal,
} from "./scheduler.js";
import * as store from "./store.js";
import { prepareImage, UnsupportedImageError } from "./photos.js";

/* ---------------------------------------------------------------- globals */

const el = {
  installGate: document.getElementById("install-gate"),
  installLine: document.getElementById("install-line"),
  installSteps: document.getElementById("install-steps"),
  installActions: document.getElementById("install-actions"),
  app: document.getElementById("app"),
  logoButton: document.getElementById("logo-button"),
  logo: document.querySelector(".logo"),
  tabNext: document.getElementById("tab-next"),
  tabHistory: document.getElementById("tab-history"),
  screen: document.getElementById("screen"),
  actionBar: document.getElementById("action-bar"),
  actionButton: document.getElementById("action-button"),
  overlay: document.getElementById("overlay"),
  fileInput: document.getElementById("file-input"),
};

const app = {
  activities: [],
  state: { ...store.EMPTY_STATE },
  tab: "next",
  objectUrls: [],
  problems: [],
  installPromptEvent: null,
};

const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
const DEBUG = CONFIG.DEBUG === true;
const DATE_OVERRIDE_KEY = "30in30.dateOverride";

/** Today as a local calendar date, or the debug override when one is set. */
function today() {
  if (DEBUG) {
    const override = sessionStorage.getItem(DATE_OVERRIDE_KEY);
    if (override && /^\d{4}-\d{2}-\d{2}$/.test(override)) return override;
  }
  return todayLocal();
}

/* -------------------------------------------------------------------- dom */

function h(tag, props = {}, children = []) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (value === null || value === undefined) continue;
    if (key === "class") node.className = value;
    else if (key === "text") node.textContent = value;
    else if (key === "html") node.innerHTML = value;
    else if (key.startsWith("on")) node.addEventListener(key.slice(2), value);
    else node.setAttribute(key, value);
  }
  for (const child of [].concat(children)) {
    if (child) node.append(child);
  }
  return node;
}

/** GIVER_NAME is a token in the JSON, replaced wherever text is displayed. */
function text(value) {
  return String(value ?? "").replaceAll("GIVER_NAME", CONFIG.GIVER_NAME);
}

function pickRandom(list) {
  return list[Math.floor(cryptoRandom() * list.length)];
}

function setScreen(children, { centered = false, flush = false } = {}) {
  el.screen.replaceChildren(...[].concat(children).filter(Boolean));
  el.screen.classList.toggle("is-centered", centered);
  el.screen.classList.toggle("is-flush", flush);
  el.screen.scrollTop = 0;
  window.scrollTo(0, 0);
}

function setAction(label, handler, { disabled = false } = {}) {
  if (!label) {
    el.actionBar.hidden = true;
    el.actionButton.onclick = null;
    return;
  }
  el.actionBar.hidden = false;
  el.actionButton.textContent = label;
  el.actionButton.disabled = disabled;
  el.actionButton.onclick = handler || null;
}

function frameCounter(n) {
  return h("p", { class: "frame-counter", text: COPY.frameCounter.replace("{n}", String(n)) });
}

function releaseObjectUrls() {
  for (const url of app.objectUrls) URL.revokeObjectURL(url);
  app.objectUrls = [];
}

function objectUrl(blob) {
  const url = URL.createObjectURL(blob);
  app.objectUrls.push(url);
  return url;
}

/* ------------------------------------------------------------- install gate

   Why the gate matters: on iOS, Safari can clear a site's IndexedDB after
   7 days without a visit, and a home-screen app has its own storage separate
   from Safari's tabs. With 10 days between activities, using 30 in 30 in a
   Safari tab would quietly lose her photos. It has to run from the icon.     */

function isStandalone() {
  return (
    window.matchMedia("(display-mode: standalone)").matches ||
    window.matchMedia("(display-mode: fullscreen)").matches ||
    window.navigator.standalone === true
  );
}

function platform() {
  const ua = navigator.userAgent;
  if (/Android/.test(ua)) return "android";
  // iPadOS reports itself as a Mac, hence the touch check — but only when the
  // user agent has not already said Android (as emulated browsers do).
  if (/iPad|iPhone|iPod/.test(ua)) return "ios";
  if (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1) return "ios";
  return "other";
}

function showInstallGate() {
  const copy = COPY.install;
  el.installLine.textContent = copy.line;

  const kind = platform();
  const [title, steps] =
    kind === "ios"
      ? [copy.iosTitle, copy.iosSteps]
      : kind === "android"
        ? [copy.androidTitle, copy.androidSteps]
        : [copy.otherTitle, copy.otherSteps];

  el.installSteps.replaceChildren(
    h("h2", { text: title }),
    h("ol", {}, steps.map((step) => h("li", { text: step }))),
  );

  if (kind === "android") {
    const button = h("button", {
      class: "button-primary",
      type: "button",
      text: copy.installButton,
      onclick: async () => {
        if (!app.installPromptEvent) return;
        app.installPromptEvent.prompt();
        app.installPromptEvent = null;
        button.disabled = true;
      },
    });
    // Chrome only lets us call prompt() from its own event, so the button
    // appears once that arrives; until then the ⋮ menu instructions stand.
    button.hidden = !app.installPromptEvent;
    el.installActions.replaceChildren(button, h("p", { class: "install-hint", text: copy.androidFallback }));
    window.addEventListener("beforeinstallprompt", (event) => {
      event.preventDefault();
      app.installPromptEvent = event;
      button.hidden = false;
    });
  }

  el.installGate.hidden = false;
  el.app.hidden = true;
}

/* ------------------------------------------------------------------- boot */

async function boot() {
  app.problems = configProblems();
  if (app.problems.length) {
    console.error("[30 in 30] Configuration problem:\n" + app.problems.join("\n"));
  }

  registerServiceWorker();
  useDarkLogo();

  if (!isStandalone() && !DEBUG) {
    showInstallGate();
    return;
  }

  el.installGate.hidden = true;
  el.app.hidden = false;

  // Ask the browser to keep her photos. Silent either way.
  try {
    await navigator.storage?.persist?.();
  } catch {
    /* not supported, nothing to do */
  }

  try {
    const response = await fetch("./data/activities.json", { cache: "no-cache" });
    app.activities = (await response.json()).activities;
    app.state = await store.loadState();
  } catch (error) {
    console.error(error);
    setScreen([h("p", { class: "state-note", text: COPY.errors.loadFailed })], { centered: true });
    setAction(null);
    return;
  }

  el.tabNext.onclick = () => switchTab("next");
  el.tabHistory.onclick = () => switchTab("history");
  wireAdminTrigger();

  document.addEventListener("visibilitychange", () => {
    // A fresh phrase and a fresh date every time she comes back.
    if (!document.hidden && el.overlay.hidden) render();
  });

  render();
}

function registerServiceWorker() {
  if (!("serviceWorker" in navigator)) return;
  // Relative path so it also works from a GitHub Pages sub-path.
  navigator.serviceWorker.register("./sw.js").catch((error) => console.warn("SW:", error));
}

function useDarkLogo() {
  const dark = window.matchMedia("(prefers-color-scheme: dark)");
  const apply = () => {
    const src = dark.matches ? "./assets/logo-wordmark-dark.svg" : "./assets/logo-wordmark.svg";
    if (el.logo) el.logo.src = src;
    const installLogo = document.querySelector(".install-logo");
    if (installLogo) installLogo.src = src;
  };
  apply();
  dark.addEventListener("change", apply);
}

/* ------------------------------------------------------------------ router */

function switchTab(tab) {
  if (app.tab === tab) return;
  app.tab = tab;
  el.tabNext.classList.toggle("is-active", tab === "next");
  el.tabHistory.classList.toggle("is-active", tab === "history");
  el.tabNext.setAttribute("aria-selected", String(tab === "next"));
  el.tabHistory.setAttribute("aria-selected", String(tab === "history"));
  render();
}

function render() {
  releaseObjectUrls();
  if (app.tab === "history") renderHistory();
  else renderNext();
}

/* --------------------------------------------------------------- next tab */

function renderNext() {
  const now = today();
  const status = getState(now, app.activities, app.state, CONFIG);

  switch (status.state) {
    case "A":
      return renderReady(status);
    case "B":
      return renderPlan(status.activityId, status.frame, { animate: false });
    case "C":
      return renderLocked(status);
    case "D":
      return renderWaiting(status);
    case "E":
      return renderFinale();
  }
}

/** State A — a phrase, the frame number, and "Show me". */
function renderReady(status) {
  const phrase = nextPhrase();
  setScreen(
    [
      h("div", { class: "animate-rise" }, [
        h("h1", { class: "phrase", text: phrase }),
        frameCounter(status.frame),
      ]),
    ],
    { centered: true },
  );
  setAction(COPY.showMe, revealNow);
}

/** Never the same phrase twice in a row. */
function nextPhrase() {
  const phrases = COPY.revealPhrases;
  let index = Math.floor(cryptoRandom() * phrases.length);
  if (phrases.length > 1 && index === app.state.lastPhraseIndex) {
    index = (index + 1 + Math.floor(cryptoRandom() * (phrases.length - 1))) % phrases.length;
  }
  app.state = { ...app.state, lastPhraseIndex: index };
  // Not worth blocking the render on; a lost write only risks one repeat.
  store.saveState(app.state).catch((error) => console.warn(error));
  return phrases[index];
}

/**
 * The reveal is final: the pick is written to storage BEFORE it is shown, so
 * reloading or closing the app brings back the same plan, never a new one.
 */
async function revealNow({ ignoreGap = false } = {}) {
  const now = today();
  setAction(COPY.showMe, null, { disabled: true });
  try {
    const stateForPick = ignoreGap ? forcedRevealState() : app.state;
    const id = pickNext(now, app.activities, stateForPick, CONFIG, cryptoRandom);
    app.state = await store.addReveal(app.state, id, now);
    const frame = app.state.entries.length;
    renderPlan(id, frame, { animate: true });
  } catch (error) {
    console.error(error);
    setAction(COPY.showMe, revealNow);
    el.screen.append(h("p", { class: "error", text: COPY.errors.saveFailed }));
  }
}

/** Debug only: pretend the last photo was long ago so the gap is out of the way. */
function forcedRevealState() {
  return {
    ...app.state,
    entries: app.state.entries.map((e) =>
      e.completedAt ? { ...e, completedAt: "2000-01-01" } : e,
    ),
  };
}

/** State C — locked until the gap is over. */
function renderLocked(status) {
  const message = fillDays(pickRandom(COPY.lockedMessages), status.daysLeft);
  setScreen(
    [
      h("div", { class: "animate-rise" }, [
        h("h1", { class: "phrase", text: message }),
        h("p", {
          class: "locked-date",
          text: COPY.lockedDate.replace("{date}", formatShortDate(status.date)),
        }),
        frameCounter(status.frame),
      ]),
    ],
    { centered: true },
  );
  setAction(null);
}

/** State D — nothing is in season yet (or the year has not started). */
function renderWaiting(status) {
  const line = status.beforeStart
    ? COPY.beforeStart.replace("{date}", formatLongDate(status.date))
    : COPY.waiting.replace("{date}", formatLongDate(status.date));
  setScreen(
    [
      h("div", { class: "animate-rise" }, [
        h("h1", { class: "phrase", text: line }),
        frameCounter(status.frame),
      ]),
    ],
    { centered: true },
  );
  setAction(null);
}

/** State E — all thirty frames are in. */
function renderFinale() {
  setScreen(
    [
      h("div", { class: "animate-rise" }, [
        h("h1", { class: "finale-title", text: COPY.finaleTitle }),
        h("p", { class: "finale-line", text: COPY.finaleLine }),
      ]),
    ],
    { centered: true },
  );
  setAction(COPY.finaleButton, () => switchTab("history"));
}

/* -------------------------------------------------------------- plan view */

function activityById(id) {
  return app.activities.find((a) => a.id === id);
}

function renderPlan(activityId, frame, { animate }) {
  const activity = activityById(activityId);
  if (!activity) {
    setScreen([h("p", { class: "state-note", text: COPY.errors.loadFailed })], { centered: true });
    return;
  }

  // She swapped this frame for a plan of their own.
  const entry = app.state.entries.find((e) => e.id === activityId && !e.completedAt);
  if (entry?.substitute) return renderSubstitutePlan(activity, entry.substitute, frame, { animate });

  const sections = [];
  const chipClass = activity.category === "special" ? "chip is-special" : "chip";

  sections.push(
    h("div", { class: "plan-head" }, [
      h("span", { class: "label", text: COPY.frameCounter.replace("{n}", String(frame)) }),
      h("span", { class: chipClass, text: COPY.categories[activity.category] || "" }),
    ]),
    h("h1", { class: "plan-title", text: text(activity.title) }),
  );

  if (activity.intro) sections.push(h("p", { class: "plan-intro", text: text(activity.intro) }));

  if (activity.when) {
    sections.push(
      h("section", { class: "card" }, [
        h("span", { class: "label", text: COPY.sections.when }),
        h("p", { text: text(activity.when) }),
      ]),
    );
  }

  const where = activity.where || {};
  if (where.name || where.address || where.mapsQuery) {
    const children = [h("span", { class: "label", text: COPY.sections.where })];
    if (where.name) children.push(h("p", { class: "where-name", text: text(where.name) }));
    if (where.address) children.push(h("p", { class: "where-address", text: text(where.address) }));
    if (where.mapsQuery) {
      children.push(
        h("div", { class: "maps-link" }, [
          h("a", {
            class: "button-outline",
            href: `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(where.mapsQuery)}`,
            target: "_blank",
            rel: "noopener",
            text: COPY.openInMaps,
          }),
        ]),
      );
    }
    sections.push(h("section", { class: "card" }, children));
  }

  if (activity.tickets) {
    sections.push(
      h("section", { class: "card" }, [
        h("span", { class: "label", text: COPY.sections.tickets }),
        h("p", { text: text(activity.tickets) }),
      ]),
    );
  }

  if (activity.cost) {
    sections.push(
      h("section", { class: "card" }, [
        h("span", { class: "label", text: COPY.sections.cost }),
        h("p", { text: text(activity.cost) }),
      ]),
    );
  }

  if (activity.bring?.length) {
    sections.push(
      h("section", { class: "card" }, [
        h("span", { class: "label", text: COPY.sections.bring }),
        h("ul", {}, activity.bring.map((item) => h("li", { text: text(item) }))),
      ]),
    );
  }

  if (activity.tips?.length) {
    sections.push(
      h("section", { class: "card" }, [
        h("span", { class: "label", text: COPY.sections.tips }),
        h("ul", {}, activity.tips.map((tip) => h("li", { text: text(tip) }))),
      ]),
    );
  }

  if (activity.links?.length) {
    sections.push(
      h("section", { class: "card" }, [
        h("span", { class: "label", text: COPY.sections.links }),
        h(
          "div",
          { class: "links" },
          activity.links.map((link) =>
            h("a", {
              class: "button-outline",
              href: link.url,
              target: "_blank",
              rel: "noopener",
              text: text(link.label),
            }),
          ),
        ),
      ]),
    );
  }

  // `verify` is a note for me and is never rendered.

  sections.push(planOptions(activity, frame));

  const plan = h("article", { class: animate ? "plan" : "" }, sections);
  setScreen([plan]);
  setAction(COPY.uploadPicture, () => startUpload(activity, frame));
}

/** "Not right now" and "Something else instead", under every plan. */
function planOptions(activity, frame, { swapped = false } = {}) {
  return h("div", { class: "plan-options" }, [
    h("button", {
      class: "button-outline",
      type: "button",
      text: COPY.notNow,
      onclick: () => showDefer(activity, frame),
    }),
    h("button", {
      class: "button-outline",
      type: "button",
      text: swapped ? COPY.swap.change : COPY.swapIt,
      onclick: () => showSwap(activity, frame),
    }),
  ]);
}

/** The plan she wrote herself, in place of the activity it replaced. */
function renderSubstitutePlan(activity, substitute, frame, { animate }) {
  const sections = [
    h("div", { class: "plan-head" }, [
      h("span", { class: "label", text: COPY.frameCounter.replace("{n}", String(frame)) }),
      h("span", { class: "chip", text: COPY.swap.chip }),
    ]),
    h("h1", { class: "plan-title", text: substitute.title }),
  ];
  if (substitute.note) sections.push(h("p", { class: "plan-intro", text: substitute.note }));
  sections.push(planOptions(activity, frame, { swapped: true }));

  setScreen([h("article", { class: animate ? "plan" : "" }, sections)]);
  setAction(COPY.uploadPicture, () => startUpload(activity, frame));
}

/* ------------------------------------------------------- not right now --- */

/**
 * Puts the plan to sleep until roughly when they could do it. A week or a
 * month is enough: the scheduler only needs a date it may not be picked before.
 */
function showDefer(activity, frame) {
  const now = today();
  let chosen = addDays(now, 7);

  const monthInput = h("input", { type: "month", "aria-label": COPY.defer.pickMonth });
  const dateInput = h("input", { type: "date", min: now, "aria-label": COPY.defer.pickDate });

  const quick = [
    [COPY.defer.week, addDays(now, 7)],
    [COPY.defer.twoWeeks, addDays(now, 14)],
    [COPY.defer.month, addDays(now, 30)],
  ];

  const chips = quick.map(([label, date]) =>
    h("button", {
      class: "choice",
      type: "button",
      text: label,
      "data-date": date,
      onclick: (event) => select(event.currentTarget, date),
    }),
  );

  function select(node, date) {
    chosen = date;
    for (const chip of chips) chip.classList.toggle("is-chosen", chip === node);
    if (node !== monthInput) monthInput.value = "";
    if (node !== dateInput) dateInput.value = "";
  }
  select(chips[0], chosen);

  // A month means the first of that month; anything earlier than today is
  // pointless, so it is clamped.
  monthInput.addEventListener("change", () => {
    if (!monthInput.value) return;
    const first = `${monthInput.value}-01`;
    chosen = first > now ? first : now;
    for (const chip of chips) chip.classList.remove("is-chosen");
    dateInput.value = "";
  });
  dateInput.addEventListener("change", () => {
    if (!dateInput.value) return;
    chosen = dateInput.value > now ? dateInput.value : now;
    for (const chip of chips) chip.classList.remove("is-chosen");
    monthInput.value = "";
  });

  const error = h("p", { class: "error", hidden: "hidden" });
  const save = h("button", {
    class: "button-primary",
    type: "button",
    text: COPY.defer.save,
    onclick: async () => {
      save.disabled = true;
      try {
        app.state = await store.deferActivity(app.state, activity.id, chosen);
        closeOverlay();
        render();
      } catch (failure) {
        console.error(failure);
        error.textContent = COPY.errors.saveFailed;
        error.hidden = false;
        save.disabled = false;
      }
    },
  });

  openOverlay([
    h("div", { class: "overlay-body is-top" }, [
      h("div", { class: "sheet" }, [
        h("h2", { class: "sheet-title", text: COPY.defer.title }),
        h("p", { class: "sheet-hint", text: COPY.defer.hint }),
        h("div", { class: "choices" }, chips),
        h("label", { class: "field" }, [
          h("span", { class: "label", text: COPY.defer.pickMonth }),
          monthInput,
        ]),
        h("label", { class: "field" }, [
          h("span", { class: "label", text: COPY.defer.pickDate }),
          dateInput,
        ]),
        error,
      ]),
    ]),
    h("div", { class: "overlay-actions" }, [
      save,
      h("button", {
        class: "button-text",
        type: "button",
        text: COPY.defer.back,
        onclick: closeOverlay,
      }),
    ]),
  ]);
}

/* ------------------------------------------------- something else instead --- */

function showSwap(activity, frame) {
  const entry = app.state.entries.find((e) => e.id === activity.id && !e.completedAt);
  const existing = entry?.substitute;

  const titleInput = h("input", {
    type: "text",
    value: existing?.title || "",
    placeholder: COPY.swap.titlePlaceholder,
    "aria-label": COPY.swap.titleLabel,
  });
  const noteInput = h("textarea", {
    rows: "3",
    placeholder: COPY.swap.notePlaceholder,
    "aria-label": COPY.swap.noteLabel,
  });
  noteInput.value = existing?.note || "";

  const error = h("p", { class: "error", hidden: "hidden" });
  const save = h("button", {
    class: "button-primary",
    type: "button",
    text: COPY.swap.save,
    onclick: async () => {
      const title = titleInput.value.trim();
      if (!title) {
        error.textContent = COPY.swap.needTitle;
        error.hidden = false;
        titleInput.focus();
        return;
      }
      save.disabled = true;
      try {
        app.state = await store.substituteActivity(app.state, activity.id, {
          title,
          note: noteInput.value.trim() || null,
        });
        closeOverlay();
        render();
      } catch (failure) {
        console.error(failure);
        error.textContent = COPY.errors.saveFailed;
        error.hidden = false;
        save.disabled = false;
      }
    },
  });

  openOverlay([
    h("div", { class: "overlay-body is-top" }, [
      h("div", { class: "sheet" }, [
        h("h2", { class: "sheet-title", text: COPY.swap.title }),
        h("label", { class: "field" }, [
          h("span", { class: "label", text: COPY.swap.titleLabel }),
          titleInput,
        ]),
        h("label", { class: "field" }, [
          h("span", { class: "label", text: COPY.swap.noteLabel }),
          noteInput,
        ]),
        error,
      ]),
    ]),
    h("div", { class: "overlay-actions" }, [
      save,
      h("button", {
        class: "button-text",
        type: "button",
        text: COPY.swap.back,
        onclick: closeOverlay,
      }),
    ]),
  ]);
}

/* ------------------------------------------------------------ upload flow */

function startUpload(activity, frame) {
  // No `capture` attribute on purpose: the phone then offers both the camera
  // and the photo library.
  el.fileInput.value = "";
  el.fileInput.onchange = () => {
    const file = el.fileInput.files?.[0];
    if (file) showPreview(file, activity, frame);
  };
  el.fileInput.click();
}

function showPreview(file, activity, frame) {
  const url = URL.createObjectURL(file);
  const image = h("img", { class: "preview-image", src: url, alt: "" });
  const error = h("p", { class: "error", hidden: "hidden" });

  const saveButton = h("button", {
    class: "button-primary",
    type: "button",
    text: COPY.saveFrame,
  });
  const anotherButton = h("button", {
    class: "button-text",
    type: "button",
    text: COPY.chooseAnother,
    onclick: () => {
      URL.revokeObjectURL(url);
      closeOverlay();
      startUpload(activity, frame);
    },
  });

  saveButton.onclick = async () => {
    saveButton.disabled = true;
    anotherButton.disabled = true;
    saveButton.replaceChildren(h("span", { class: "spinner" }));
    error.hidden = true;
    try {
      const photo = await prepareImage(file);
      app.state = await store.completeFrame(app.state, activity.id, photo, today());
      URL.revokeObjectURL(url);
      showCelebration(photo.blob, frame);
    } catch (failure) {
      console.error(failure);
      // Nothing is marked complete unless the photo actually landed.
      error.textContent =
        failure instanceof UnsupportedImageError
          ? COPY.errors.decodeFailed
          : COPY.errors.saveFailed;
      error.hidden = false;
      saveButton.textContent = COPY.saveFrame;
      saveButton.disabled = false;
      anotherButton.disabled = false;
    }
  };

  openOverlay([
    h("div", { class: "overlay-body" }, [image, error]),
    h("div", { class: "overlay-actions" }, [saveButton, anotherButton]),
  ]);
}

function showCelebration(blob, frame) {
  const url = URL.createObjectURL(blob);
  openOverlay([
    h("div", { class: "overlay-body" }, [
      h("div", { class: "polaroid" }, [h("img", { src: url, alt: "" })]),
      h("p", {
        class: "celebration-frame",
        text: COPY.frameCounter.replace("{n}", String(frame)),
      }),
      h("p", { class: "celebration-line", text: pickRandom(COPY.celebrationLines) }),
    ]),
    h("div", { class: "overlay-actions" }, [
      h("button", {
        class: "button-primary",
        type: "button",
        text: COPY.done,
        onclick: () => {
          URL.revokeObjectURL(url);
          closeOverlay();
          render();
        },
      }),
    ]),
  ]);
  confettiBurst();
}

function confettiBurst() {
  if (reducedMotion) return;
  const canvas = h("canvas", { id: "confetti" });
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  canvas.width = window.innerWidth * dpr;
  canvas.height = window.innerHeight * dpr;
  document.body.append(canvas);

  const ctx = canvas.getContext("2d");
  ctx.scale(dpr, dpr);
  const colours = [
    getComputedStyle(document.documentElement).getPropertyValue("--primary").trim() || "#00CEC8",
    getComputedStyle(document.documentElement).getPropertyValue("--accent").trim() || "#FF6B57",
  ];
  const originX = window.innerWidth / 2;
  const originY = window.innerHeight * 0.42;
  const pieces = Array.from({ length: 70 }, () => {
    const angle = Math.random() * Math.PI * 2;
    const speed = 2.5 + Math.random() * 5.5;
    return {
      x: originX,
      y: originY,
      vx: Math.cos(angle) * speed,
      vy: Math.sin(angle) * speed - 2,
      size: 5 + Math.random() * 5,
      spin: (Math.random() - 0.5) * 0.3,
      rotation: Math.random() * Math.PI,
      colour: colours[Math.floor(Math.random() * colours.length)],
    };
  });

  const start = performance.now();
  function frame(now) {
    const elapsed = now - start;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    for (const p of pieces) {
      p.x += p.vx;
      p.y += p.vy;
      p.vy += 0.16;
      p.vx *= 0.995;
      p.rotation += p.spin;
      ctx.save();
      ctx.globalAlpha = Math.max(0, 1 - elapsed / 1500);
      ctx.translate(p.x, p.y);
      ctx.rotate(p.rotation);
      ctx.fillStyle = p.colour;
      ctx.fillRect(-p.size / 2, -p.size / 2, p.size, p.size * 0.6);
      ctx.restore();
    }
    if (elapsed < 1500) requestAnimationFrame(frame);
    else canvas.remove();
  }
  requestAnimationFrame(frame);
}

/* ------------------------------------------------------------ history tab */

async function renderHistory() {
  setAction(null);
  setScreen([], { flush: true });

  const photos = await store.getAllPhotos();
  if (app.tab !== "history") return; // she switched away while we loaded

  const ordered = app.state.entries
    .map((entry, index) => ({ entry, index, photo: photos.get(entry.id) }))
    .filter((row) => row.entry.completedAt && row.photo)
    // First frame top-left; ties (same day) keep the reveal order.
    .sort((a, b) =>
      a.entry.completedAt === b.entry.completedAt
        ? a.index - b.index
        : a.entry.completedAt < b.entry.completedAt
          ? -1
          : 1,
    );

  if (ordered.length === 0) {
    setScreen([h("p", { class: "empty", text: COPY.historyEmpty })], { centered: true, flush: true });
    return;
  }

  // No text anywhere on this tab: photos only.
  const tiles = ordered.map((row, position) =>
    h(
      "button",
      {
        class: "grid-tile",
        type: "button",
        "aria-label": `Photo ${position + 1}`,
        onclick: () => openViewer(ordered, position),
      },
      [h("img", { src: objectUrl(row.photo.blob), alt: "", loading: "lazy", decoding: "async" })],
    ),
  );

  setScreen([h("div", { class: "grid" }, tiles)], { flush: true });
}

function openViewer(rows, startIndex) {
  const urls = [];
  const slides = rows.map((row) => {
    const url = URL.createObjectURL(row.photo.blob);
    urls.push(url);
    return h("div", { class: "viewer-slide" }, [h("img", { src: url, alt: "" })]);
  });

  const track = h("div", { class: "viewer-track" }, slides);
  const close = () => {
    for (const url of urls) URL.revokeObjectURL(url);
    closeOverlay();
  };

  // A tap anywhere closes; a swipe is a scroll and does not.
  track.addEventListener("click", close);

  openOverlay(
    [
      h("button", {
        class: "viewer-close",
        type: "button",
        "aria-label": COPY.close,
        text: "✕",
        onclick: close,
      }),
      track,
    ],
    { black: true },
  );

  // Horizontal scroll-snap gives native left/right swiping between photos.
  requestAnimationFrame(() => {
    track.scrollLeft = startIndex * track.clientWidth;
  });
}

/* --------------------------------------------------------------- overlays */

function openOverlay(children, { black = false } = {}) {
  el.overlay.className = black ? "overlay is-black" : "overlay";
  el.overlay.replaceChildren(...children);
  el.overlay.hidden = false;
  document.body.style.overflow = "hidden";
}

function closeOverlay() {
  el.overlay.hidden = true;
  el.overlay.replaceChildren();
  document.body.style.overflow = "";
}

/* ------------------------------------------------------------------ admin

   Hers is the app above. This is mine: seven taps on the logo inside three
   seconds, then the PIN.                                                    */

function wireAdminTrigger() {
  let taps = [];
  el.logoButton.addEventListener("click", () => {
    const now = Date.now();
    taps = taps.filter((t) => now - t < 3000);
    taps.push(now);
    if (taps.length >= 7) {
      taps = [];
      askAdminPin();
    }
  });
}

function askAdminPin() {
  const input = h("input", { type: "password", inputmode: "numeric", "aria-label": COPY.admin.pinPrompt });
  const error = h("p", { class: "error", hidden: "hidden", text: COPY.admin.wrongPin });
  const submit = () => {
    if (input.value === String(CONFIG.ADMIN_PIN)) renderAdmin();
    else error.hidden = false;
  };
  openOverlay([
    h("div", { class: "overlay-body" }, [
      h("div", { style: "width:100%" }, [
        h("span", { class: "label", text: COPY.admin.pinPrompt }),
        input,
        error,
      ]),
    ]),
    h("div", { class: "overlay-actions" }, [
      h("button", { class: "button-primary", type: "button", text: COPY.admin.unlock, onclick: submit }),
      h("button", { class: "button-text", type: "button", text: COPY.admin.close, onclick: closeOverlay }),
    ]),
  ]);
  input.addEventListener("keydown", (event) => {
    if (event.key === "Enter") submit();
  });
  input.focus();
}

async function renderAdmin() {
  const now = today();
  const status = getState(now, app.activities, app.state, CONFIG);
  const done = app.state.entries.filter((e) => e.completedAt).length;
  const open = app.state.entries.find((e) => !e.completedAt);
  const lastDone = lastCompletedDate(app.state);
  const gapEnd = lastDone ? addDays(lastDone, gapDays(now, app.activities, app.state, CONFIG)) : null;
  const missed = missedActivities(now, app.activities, app.state);
  const usage = await store.estimateUsage();

  const postponed = Object.entries(app.state.deferrals || {})
    .filter(([, until]) => until)
    .sort((a, b) => (a[1] < b[1] ? -1 : 1))
    .map(([id, until]) => {
      const asleep = until > now ? `until ${until}` : `back since ${until}`;
      return `#${id} ${activityById(Number(id))?.title ?? ""} — ${asleep}`;
    });

  const swapped = app.state.entries
    .filter((e) => e.substitute)
    .map(
      (e) =>
        `#${e.id} ${activityById(e.id)?.title ?? ""} → "${e.substitute.title}"${e.completedAt ? "" : " (open)"}`,
    );

  const body = [];

  for (const problem of app.problems) {
    body.push(h("div", { class: "admin-problem", text: problem }));
  }

  body.push(
    h("h2", { text: COPY.admin.title }),
    h("h3", { text: COPY.admin.status }),
    h("dl", {}, [
      h("dt", { text: COPY.admin.today }),
      h("dd", { text: `${now} (state ${status.state})` }),
      h("dt", { text: COPY.admin.framesDone }),
      h("dd", { text: `${done} of ${app.activities.length}` }),
      h("dt", { text: COPY.admin.openPlan }),
      h("dd", { text: open ? `#${open.id} ${activityById(open.id)?.title ?? ""}` : COPY.admin.none }),
      h("dt", { text: COPY.admin.gapEnds }),
      h("dd", { text: gapEnd ? `${gapEnd} (gap ${gapDays(now, app.activities, app.state, CONFIG)}d)` : COPY.admin.none }),
      h("dt", { text: "Storage" }),
      h("dd", {
        text: usage?.usage ? `${(usage.usage / 1048576).toFixed(1)} MB used` : "unknown",
      }),
    ]),
    h("h3", { text: "Postponed" }),
    postponed.length
      ? h("ul", {}, postponed.map((row) => h("li", { text: row })))
      : h("p", { class: "admin-note", text: COPY.admin.none }),
    h("h3", { text: "Swapped for their own" }),
    swapped.length
      ? h("ul", {}, swapped.map((row) => h("li", { text: row })))
      : h("p", { class: "admin-note", text: COPY.admin.none }),
    h("h3", { text: COPY.admin.missed }),
    missed.length
      ? h("ul", {}, missed.map((a) => h("li", { text: `#${a.id} ${a.title} (to ${a.windows.at(-1)[1]})` })))
      : h("p", { class: "admin-note", text: COPY.admin.none }),
  );

  // Backup, restore, undo, reset.
  const message = h("p", { class: "admin-note" });

  const exportButton = h("button", {
    class: "button-outline",
    type: "button",
    text: COPY.admin.exportBackup,
    onclick: () => exportBackup(message),
  });

  const importInput = h("input", { type: "file", accept: ".zip,application/zip", class: "visually-hidden" });
  importInput.addEventListener("change", () => {
    const file = importInput.files?.[0];
    if (file && confirm(COPY.admin.importConfirm)) importBackup(file, message);
    importInput.value = "";
  });
  const importButton = h("button", {
    class: "button-outline",
    type: "button",
    text: COPY.admin.importBackup,
    onclick: () => importInput.click(),
  });

  const undoButton = h("button", {
    class: "button-outline",
    type: "button",
    text: COPY.admin.undoLast,
    onclick: async () => {
      if (!confirm(COPY.admin.undoConfirm)) return;
      app.state = await store.undoLastPhoto(app.state);
      message.textContent = "Last photo removed.";
      renderAdmin();
    },
  });

  const resetButton = h("button", {
    class: "button-outline",
    type: "button",
    text: COPY.admin.resetAll,
    onclick: async () => {
      const typed = prompt(COPY.admin.resetConfirm);
      if (typed !== COPY.admin.resetWord) return;
      app.state = await store.clearAll();
      message.textContent = "Everything erased.";
      renderAdmin();
    },
  });

  body.push(
    h("h3", { text: "Backup" }),
    h("div", { class: "admin-row" }, [exportButton, importButton, importInput]),
    h("h3", { text: "Danger" }),
    h("div", { class: "admin-row" }, [undoButton, resetButton]),
    message,
  );

  if (DEBUG) {
    const dateInput = h("input", {
      type: "date",
      value: sessionStorage.getItem(DATE_OVERRIDE_KEY) || now,
    });
    body.push(
      h("h3", { text: COPY.admin.dateOverride }),
      dateInput,
      h("div", { class: "admin-row" }, [
        h("button", {
          class: "button-outline",
          type: "button",
          text: COPY.admin.dateOverrideApply,
          onclick: () => {
            sessionStorage.setItem(DATE_OVERRIDE_KEY, dateInput.value);
            closeOverlay();
            render();
          },
        }),
        h("button", {
          class: "button-outline",
          type: "button",
          text: COPY.admin.dateOverrideClear,
          onclick: () => {
            sessionStorage.removeItem(DATE_OVERRIDE_KEY);
            closeOverlay();
            render();
          },
        }),
        h("button", {
          class: "button-outline",
          type: "button",
          text: COPY.admin.revealNow,
          onclick: async () => {
            closeOverlay();
            switchTab("next");
            await revealNow({ ignoreGap: true });
          },
        }),
      ]),
      h("p", { class: "admin-note", text: "Date override lives in sessionStorage (debug builds only)." }),
    );
  }

  openOverlay([
    h("div", { class: "admin" }, body),
    h("div", { class: "overlay-actions" }, [
      h("button", { class: "button-primary", type: "button", text: COPY.admin.close, onclick: () => { closeOverlay(); render(); } }),
    ]),
  ]);
}

/* ------------------------------------------------------- backup / restore */

let jszipPromise = null;

/** JSZip is a plain UMD script, loaded on demand and cached by the worker. */
function loadJSZip() {
  if (window.JSZip) return Promise.resolve(window.JSZip);
  if (!jszipPromise) {
    jszipPromise = new Promise((resolve, reject) => {
      const script = document.createElement("script");
      script.src = "./vendor/jszip.min.js";
      script.onload = () => resolve(window.JSZip);
      script.onerror = () => reject(new Error("Could not load JSZip"));
      document.head.append(script);
    });
  }
  return jszipPromise;
}

function slugify(value) {
  return String(value)
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 48);
}

async function exportBackup(message) {
  message.textContent = "Building backup…";
  try {
    const JSZip = await loadJSZip();
    const zip = new JSZip();
    const photos = await store.getAllPhotos();

    // Photos in frame order: 01-<slug>.jpg, 02-…
    const photoMeta = {};
    let position = 0;
    for (const entry of app.state.entries) {
      const photo = photos.get(entry.id);
      if (!photo) continue;
      position += 1;
      const name = `${String(position).padStart(2, "0")}-${slugify(activityById(entry.id)?.title || entry.id)}.jpg`;
      zip.file(name, photo.blob);
      photoMeta[entry.id] = {
        file: name,
        width: photo.width,
        height: photo.height,
        savedAt: photo.savedAt,
      };
    }

    zip.file(
      "state.json",
      JSON.stringify({ ...app.state, exportedAt: new Date().toISOString(), photoMeta }, null, 2),
    );

    const blob = await zip.generateAsync({ type: "blob" });
    const url = URL.createObjectURL(blob);
    const link = h("a", {
      href: url,
      download: `30in30-backup-${today()}.zip`,
      class: "button-outline",
      text: "Download backup",
    });
    message.replaceChildren(link);
    link.addEventListener("click", () => setTimeout(() => URL.revokeObjectURL(url), 10000));
  } catch (error) {
    console.error(error);
    message.textContent = `Export failed: ${error.message}`;
  }
}

async function importBackup(file, message) {
  message.textContent = "Restoring…";
  try {
    const JSZip = await loadJSZip();
    const zip = await JSZip.loadAsync(file);
    const stateFile = zip.file("state.json");
    if (!stateFile) throw new Error("state.json missing from the zip");
    const imported = JSON.parse(await stateFile.async("string"));

    const photos = new Map();
    const meta = imported.photoMeta || {};
    for (const entry of imported.entries || []) {
      if (!entry.completedAt) continue;
      const info = meta[entry.id] || meta[String(entry.id)];
      const name = info?.file;
      const zipEntry = name ? zip.file(name) : null;
      if (!zipEntry) continue;
      const blob = await zipEntry.async("blob");
      photos.set(entry.id, {
        blob: new Blob([blob], { type: "image/jpeg" }),
        width: info.width ?? null,
        height: info.height ?? null,
        savedAt: info.savedAt ?? null,
      });
    }

    delete imported.photoMeta;
    delete imported.exportedAt;
    app.state = await store.replaceAll(imported, photos);
    message.textContent = `Restored ${photos.size} photos.`;
    renderAdmin();
  } catch (error) {
    console.error(error);
    message.textContent = `Import failed: ${error.message}`;
  }
}

/* ------------------------------------------------------------------- start */

boot().catch((error) => {
  console.error(error);
  setScreen([h("p", { class: "state-note", text: COPY.errors.loadFailed })], { centered: true });
});

// Small conveniences for debugging on a desktop browser.
if (DEBUG) {
  window.__30in30 = {
    app,
    CONFIG,
    render,
    getState,
    pickNext,
    diffDays,
    store,
    showPreview,
    renderPlan,
    renderHistory,
  };
}
