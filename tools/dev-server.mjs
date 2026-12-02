// Local test server. Not part of the app and never deployed.
//
//   node tools/dev-server.mjs                  → test build on http://localhost:8730
//   node tools/dev-server.mjs --prod           → exactly what GitHub Pages will serve
//   node tools/dev-server.mjs --gap=10         → keep the real ten-day gap
//   node tools/dev-server.mjs --start=2027-06-01
//   node tools/dev-server.mjs --all-seasons    → every activity reachable today
//   node tools/dev-server.mjs 9000             → another port
//
// It serves the repo as-is and rewrites two files IN MEMORY ONLY, so nothing on
// disk changes and what you push stays production-ready:
//
//   js/config.js         DEBUG: true, START_DATE: today, no gap between frames
//   data/activities.json only with --all-seasons (every window opened up)
//
// The test defaults exist so you can actually integration-test: the app runs in
// a normal browser tab, the year has already started, and a new plan unlocks
// the moment you save a photo instead of ten days later.

import { createServer } from "node:http";
import { readFile, stat } from "node:fs/promises";
import { networkInterfaces } from "node:os";
import { extname, join, normalize, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(fileURLToPath(new URL("..", import.meta.url)));
const CONFIG_FILE = join(ROOT, "js", "config.js");
const ACTIVITIES_FILE = join(ROOT, "data", "activities.json");

/* ----------------------------------------------------------------- flags */

const args = process.argv.slice(2);
const flag = (name) => args.find((a) => a.startsWith(`--${name}=`))?.split("=").slice(1).join("=");
const has = (name) => args.includes(`--${name}`);

const PROD = has("prod") || has("no-debug");
const PORT = Number(args.find((a) => /^\d+$/.test(a)) || 8730);
const ALL_SEASONS = has("all-seasons");

const now = new Date();
const TODAY = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(
  now.getDate(),
).padStart(2, "0")}`;

const START = flag("start") || TODAY;
const GAP = flag("gap") === undefined ? 0 : Number(flag("gap"));
const END = flag("end") || plusYear(START);

function plusYear(date) {
  const [y, m, d] = date.split("-").map(Number);
  return `${y + 1}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

/* --------------------------------------------------------------- patches */

function patchConfig(source) {
  let out = String(source)
    .replace(/DEBUG:\s*false/, "DEBUG: true")
    .replace(/START_DATE:\s*"[^"]*"/, `START_DATE: "${START}"`)
    .replace(/END_DATE:\s*"[^"]*"/, `END_DATE:   "${END}"`)
    .replace(/MIN_GAP_DAYS:\s*\d+/, `MIN_GAP_DAYS: ${GAP}`)
    .replace(/CATCHUP_GAP_DAYS:\s*\d+/, `CATCHUP_GAP_DAYS: ${Math.min(GAP, 3)}`);

  if (ALL_SEASONS) {
    // Open the two date gates as well, so the trip and the finale can be
    // reached today instead of in January and November.
    out = out
      .replace(/TRIP_REVEAL_FROM:\s*"[^"]*"/, `TRIP_REVEAL_FROM: "${START}"`)
      .replace(/TRIP_LAST_REVEAL:\s*"[^"]*"/, `TRIP_LAST_REVEAL: "${END}"`)
      .replace(/LAST_REVEAL_FROM:\s*"[^"]*"/, `LAST_REVEAL_FROM: "${START}"`);
  }
  return `${out}\n// Values above were rewritten in memory by tools/dev-server.mjs.\n`;
}

function patchActivities(source) {
  const data = JSON.parse(String(source));
  for (const activity of data.activities) activity.windows = [[START, END]];
  return JSON.stringify(data);
}

/* ---------------------------------------------------------------- server */

const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".webmanifest": "application/manifest+json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".woff2": "font/woff2",
  ".md": "text/plain; charset=utf-8",
};

const server = createServer(async (request, response) => {
  try {
    const url = new URL(request.url, "http://localhost");
    let pathname = decodeURIComponent(url.pathname);
    if (pathname.endsWith("/")) pathname += "index.html";

    // Keep every request inside the project folder.
    const filePath = join(ROOT, normalize(pathname).replace(/^(\.\.[/\\])+/, ""));
    if (!filePath.startsWith(ROOT)) {
      response.writeHead(403).end("Forbidden");
      return;
    }

    const info = await stat(filePath).catch(() => null);
    if (!info?.isFile()) {
      response.writeHead(404, { "content-type": "text/plain" }).end("Not found");
      return;
    }

    let body = await readFile(filePath);
    if (!PROD && filePath === CONFIG_FILE) body = Buffer.from(patchConfig(body));
    if (!PROD && ALL_SEASONS && filePath === ACTIVITIES_FILE) body = Buffer.from(patchActivities(body));

    response.writeHead(200, {
      "content-type": TYPES[extname(filePath)] || "application/octet-stream",
      // Always fresh, so an edit shows up on reload.
      "cache-control": "no-store",
      "service-worker-allowed": "/",
    });
    response.end(body);
  } catch (error) {
    response.writeHead(500, { "content-type": "text/plain" }).end(String(error));
  }
});

server.listen(PORT, "0.0.0.0", () => {
  const lan = Object.values(networkInterfaces())
    .flat()
    .filter((net) => net && net.family === "IPv4" && !net.internal)
    .map((net) => net.address);

  if (PROD) {
    console.log("\n  30 in 30 — production build, files served untouched");
  } else {
    console.log("\n  30 in 30 — test build (nothing on disk is changed)");
    console.log("    DEBUG         on   — no install gate, admin has date override + reveal now");
    console.log(`    START_DATE    ${START}`);
    console.log(`    END_DATE      ${END}`);
    console.log(`    gap           ${GAP === 0 ? "0 days — the next plan unlocks as soon as you save a photo" : `${GAP} days`}`);
    console.log(`    windows       ${ALL_SEASONS ? "all opened: every activity is reachable today" : "real seasons from activities.json"}`);
  }
  console.log(`\n  http://localhost:${PORT}/`);
  for (const address of lan) console.log(`  http://${address}:${PORT}/   (same Wi-Fi, e.g. your phone)`);
  console.log("\n  Ctrl-C to stop.\n");
});
