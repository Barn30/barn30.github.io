-- Tables for The Barn's Daily Games leaderboard (Cloudflare D1, which is SQLite).
-- Safe to run more than once: nothing is dropped or replaced.

-- One signed result per player, per game, per version, per day.
CREATE TABLE IF NOT EXISTS scores (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  day        TEXT    NOT NULL,   -- puzzle date, YYYY-MM-DD (Toronto time)
  game       TEXT    NOT NULL,   -- mystery, scoreline, statline, grid, fourlines, pixel, release, puck
  mode       TEXT    NOT NULL,   -- leafs, jays, gaming, nhl, mlb, games or all
  player     TEXT    NOT NULL,   -- random ID kept in the player's browser (never shown to anyone)
  initials   TEXT    NOT NULL,   -- three capital letters
  won        INTEGER NOT NULL,   -- 1 or 0
  score      INTEGER NOT NULL,   -- guesses / tries used, squares filled, mistakes, or Puck Path shots
  par        INTEGER,            -- Puck Path only: the round's par
  created_at INTEGER NOT NULL,   -- milliseconds since 1970
  iph        TEXT    NOT NULL,   -- scrambled network ID (changes daily; the IP address itself isn't kept)
  UNIQUE (day, game, mode, player)
);
CREATE INDEX IF NOT EXISTS scores_day    ON scores (day);
CREATE INDEX IF NOT EXISTS scores_player ON scores (player);
CREATE INDEX IF NOT EXISTS scores_game   ON scores (game, won);

-- Puck Path holes the server has replayed and confirmed, before the round is signed.
CREATE TABLE IF NOT EXISTS puck_holes (
  day        TEXT    NOT NULL,
  player     TEXT    NOT NULL,
  hole       INTEGER NOT NULL,   -- 1 to 9
  shots      INTEGER NOT NULL,
  par        INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (day, player, hole)
);

-- Request counts per network per day (limits spam). Old days are cleared out automatically.
CREATE TABLE IF NOT EXISTS rate (
  k   TEXT    PRIMARY KEY,
  day TEXT    NOT NULL,
  n   INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS rate_day ON rate (day);
