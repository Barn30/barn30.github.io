// Fetches every player in data/cs2-players.json from the Leetify Public API and saves
// a summary to data/cs2-stats.json, which cs2.html reads. Run by the "Update CS2 stats"
// GitHub Action every 30 minutes (Node 20+, no packages needed).
//
// The API key comes from the LEETIFY_API_KEY repository secret, so it never appears
// in the website. The file is only rewritten when someone's stats actually changed.

import { readFile, writeFile } from "node:fs/promises";
import { buildPlayer } from "./cs2-lib.mjs";

const API = "https://api-public.cs-prod.leetify.com";
const KEY = (process.env.LEETIFY_API_KEY || "").trim();
const PLAYERS_FILE = new URL("../data/cs2-players.json", import.meta.url);
const STATS_FILE = new URL("../data/cs2-stats.json", import.meta.url);

if (!KEY) {
  // not set up yet: succeed quietly so the scheduled run doesn't fail every 30 minutes
  console.log("LEETIFY_API_KEY secret is not set, so there's nothing to update yet.");
  process.exit(0);
}

const sleep = ms => new Promise(r => setTimeout(r, ms));

class NotFound extends Error {}

// GET a Leetify endpoint. Waits and retries when rate limited; a missing or private
// player becomes NotFound; a bad key stops the whole run.
async function get(path) {
  for (let attempt = 1; attempt <= 3; attempt++) {
    let res;
    try {
      res = await fetch(API + path, {
        headers: { Authorization: `Bearer ${KEY}`, Accept: "application/json" }
      });
    } catch (err) {
      if (attempt === 3) throw err;
      await sleep(2000 * attempt);
      continue;
    }
    if (res.status === 401) {
      console.error("Leetify rejected the API key (401). Check the LEETIFY_API_KEY secret.");
      process.exit(1);
    }
    if (res.status === 429) {
      const wait = Math.min(Number(res.headers.get("retry-after")) || 30, 90);
      console.log(`Rate limited, waiting ${wait}s`);
      await sleep(wait * 1000);
      continue;
    }
    if (res.status === 404 || res.status === 403) throw new NotFound(`HTTP ${res.status}`);
    if (!res.ok) {
      if (attempt === 3) throw new Error(`HTTP ${res.status}`);
      await sleep(2000 * attempt);
      continue;
    }
    return res.json();
  }
  throw new Error("Gave up after 3 attempts");
}

const players = JSON.parse(await readFile(PLAYERS_FILE, "utf8")).players || [];

let old = { updated_at: null, players: {} };
try {
  old = JSON.parse(await readFile(STATS_FILE, "utf8"));
  if (!old.players || typeof old.players !== "object") old.players = {};
} catch {
  // first run, or the file is missing: start fresh
}

const fresh = {};
for (const p of players) {
  const id = String(p.steamId || "").trim();
  if (!/^\d{17}$/.test(id)) {
    console.log(`Skipping ${p.name}: no valid SteamID64`);
    continue;
  }
  const previous = old.players[id] || null;
  try {
    const profile = await get(`/v3/profile?steam64_id=${id}`);
    await sleep(1100);
    const matches = await get(`/v3/profile/matches?steam64_id=${id}`);
    fresh[id] = buildPlayer(profile, matches, id, previous);
    console.log(`${p.name}: premier ${fresh[id].premier ?? "-"}, ${fresh[id].last.matches} matches summarised`);
  } catch (err) {
    if (err instanceof NotFound) {
      fresh[id] = { error: "not_found" };
      console.log(`${p.name}: not found on Leetify (${err.message})`);
    } else {
      // a temporary problem: keep what we had and note the error
      fresh[id] = { ...(previous || {}), error: "unavailable" };
      console.log(`${p.name}: ${err.message}`);
    }
  }
  await sleep(1100);
}

if (JSON.stringify(fresh) === JSON.stringify(old.players)) {
  console.log("No changes.");
} else {
  const out = { updated_at: new Date().toISOString(), players: fresh };
  await writeFile(STATS_FILE, JSON.stringify(out, null, 2) + "\n");
  console.log("Saved data/cs2-stats.json");
}
