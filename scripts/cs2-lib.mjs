// Turns Leetify Public API responses into the small summary that cs2.html shows.
// Used by scripts/update-cs2-stats.mjs (run by a GitHub Action); has no Node-only
// code, so it can also be tested in a browser.

export const MATCH_LIMIT = 30;   // the averages (K/D, ADR, ...) cover this many recent matches
export const RECENT_SHOWN = 10;  // matches listed on the page

const num = v => (typeof v === "number" && Number.isFinite(v)) ? v : null;
const round = (v, d = 2) => v == null ? null : Math.round(v * 10 ** d) / 10 ** d;
const div = (a, b) => (a == null || !b) ? null : a / b;

// One match from /v3/profile/matches, seen from this player's side.
function matchRow(m, steamId) {
  const me = (Array.isArray(m.stats) ? m.stats : []).find(s => String(s.steam64_id) === String(steamId));
  if (!me) return null;

  // the player's own rounds won/lost is the score from their side
  let us = num(me.rounds_won), them = num(me.rounds_lost);
  if (us == null || them == null) {
    const ts = Array.isArray(m.team_scores) ? m.team_scores : [];
    const mine = ts.find(t => t.team_number === me.initial_team_number);
    const other = ts.find(t => t !== mine);
    us = mine ? num(mine.score) : null;
    them = other ? num(other.score) : null;
  }
  const result = us == null || them == null ? null : us > them ? "W" : us < them ? "L" : "T";

  const kills = num(me.total_kills), deaths = num(me.total_deaths);
  const rounds = num(me.rounds_count) ?? (us != null && them != null ? us + them : null);
  const damage = num(me.total_damage);
  const hs = num(me.total_hs_kills);
  return {
    finished_at: typeof m.finished_at === "string" ? m.finished_at : null,
    map: typeof m.map_name === "string" ? m.map_name : "",
    source: typeof m.data_source === "string" ? m.data_source : "",
    result, us, them,
    kills, deaths, assists: num(me.total_assists),
    damage, rounds, hs,
    mvps: num(me.mvps),
    k3: num(me.multi3k), k4: num(me.multi4k), k5: num(me.multi5k),
    rating: num(me.leetify_rating)
  };
}

// Totals and averages over the most recent matches, plus the last few listed.
export function summarizeMatches(matches, steamId) {
  const rows = (Array.isArray(matches) ? matches : [])
    .map(m => matchRow(m, steamId))
    .filter(Boolean)
    .sort((a, b) => (Date.parse(b.finished_at) || 0) - (Date.parse(a.finished_at) || 0))
    .slice(0, MATCH_LIMIT);

  const t = { kills: 0, deaths: 0, assists: 0, damage: 0, rounds: 0, dmgRounds: 0, hs: 0, hsKills: 0,
    mvps: 0, k3: 0, k4: 0, k5: 0, wins: 0, losses: 0, ties: 0, ratingSum: 0, ratingCount: 0 };
  for (const r of rows) {
    t.kills += r.kills ?? 0;
    t.deaths += r.deaths ?? 0;
    t.assists += r.assists ?? 0;
    // ADR only counts matches that have both damage and rounds
    if (r.damage != null && r.rounds) { t.damage += r.damage; t.dmgRounds += r.rounds; }
    t.rounds += r.rounds ?? 0;
    if (r.hs != null && r.kills != null) { t.hs += r.hs; t.hsKills += r.kills; }
    t.mvps += r.mvps ?? 0;
    t.k3 += r.k3 ?? 0; t.k4 += r.k4 ?? 0; t.k5 += r.k5 ?? 0;
    if (r.result === "W") t.wins++; else if (r.result === "L") t.losses++; else if (r.result === "T") t.ties++;
    if (r.rating != null) { t.ratingSum += r.rating; t.ratingCount++; }
  }
  const decided = t.wins + t.losses + t.ties;

  return {
    summary: {
      matches: rows.length,
      wins: t.wins, losses: t.losses, ties: t.ties,
      kills: t.kills, deaths: t.deaths, assists: t.assists,
      kd: rows.length ? round(t.deaths ? t.kills / t.deaths : t.kills, 2) : null,
      adr: round(div(t.damage, t.dmgRounds), 1),
      hs_pct: round(div(t.hs * 100, t.hsKills), 1),
      kpr: round(div(t.kills, t.rounds), 2),
      win_pct: round(div(t.wins * 100, decided), 1),
      rating: round(div(t.ratingSum, t.ratingCount), 4),
      mvps: t.mvps, k3: t.k3, k4: t.k4, k5: t.k5
    },
    recent: rows.slice(0, RECENT_SHOWN).map(r => ({
      finished_at: r.finished_at, map: r.map, source: r.source,
      result: r.result, us: r.us, them: r.them,
      kills: r.kills, deaths: r.deaths, assists: r.assists,
      adr: round(div(r.damage, r.rounds), 1),
      hs_pct: round(div(r.hs != null ? r.hs * 100 : null, r.kills), 1),
      rating: round(r.rating, 4)
    }))
  };
}

const pick = (obj, keys) => {
  const out = {};
  for (const k of keys) out[k] = round(num(obj && obj[k]), 4);
  return out;
};

const RATING_KEYS = ["aim", "positioning", "utility", "clutch", "opening", "ct_leetify", "t_leetify"];
const STAT_KEYS = [
  "reaction_time_ms", "preaim", "accuracy_head", "accuracy_enemy_spotted", "spray_accuracy",
  "counter_strafing_good_shots_ratio", "ct_opening_duel_success_percentage",
  "t_opening_duel_success_percentage", "trade_kills_success_percentage",
  "traded_deaths_success_percentage", "trade_kill_opportunities_per_round",
  "flashbang_hit_foe_per_flashbang", "flashbang_hit_foe_avg_duration",
  "flashbang_hit_friend_per_flashbang", "he_foes_damage_avg", "he_friends_damage_avg",
  "utility_on_death_avg"
];

// The saved entry for one player. `previous` is their entry from the last run, used to
// remember the Premier rating before the latest change (for the up/down arrow).
export function buildPlayer(profile, matches, steamId, previous) {
  const p = profile || {};
  const ranks = p.ranks || {};
  const premierRaw = num(ranks.premier);
  const premier = premierRaw && premierRaw > 0 ? premierRaw : null;

  let premier_previous = previous && previous.premier_previous != null ? previous.premier_previous : null;
  const lastPremier = previous && previous.premier != null ? previous.premier : null;
  if (premier != null && lastPremier != null && premier !== lastPremier) premier_previous = lastPremier;

  const { summary, recent } = summarizeMatches(matches, steamId);
  return {
    error: null,
    name: typeof p.name === "string" ? p.name : null,
    privacy: typeof p.privacy_mode === "string" ? p.privacy_mode : null,
    premier,
    premier_previous,
    leetify: round(num(ranks.leetify), 2),
    faceit: num(ranks.faceit),
    faceit_elo: num(ranks.faceit_elo),
    wingman: num(ranks.wingman),
    total_matches: num(p.total_matches),
    winrate: round(num(p.winrate), 4),
    rating: pick(p.rating, RATING_KEYS),
    stats: pick(p.stats, STAT_KEYS),
    last: summary,
    recent
  };
}
