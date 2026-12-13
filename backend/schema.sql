CREATE TABLE IF NOT EXISTS users (
  wallet TEXT PRIMARY KEY,
  handle TEXT,
  verified_seeker INTEGER NOT NULL DEFAULT 0,
  sgt_mint TEXT UNIQUE,
  skr_holder INTEGER NOT NULL DEFAULT 0,
  exp INTEGER NOT NULL DEFAULT 0,
  streak INTEGER NOT NULL DEFAULT 0,
  win_streak INTEGER NOT NULL DEFAULT 0,
  last_call_day TEXT,
  warmup_done INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS siws_nonces (
  nonce TEXT PRIMARY KEY, payload TEXT NOT NULL,
  expires_at INTEGER NOT NULL, used INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS prompts (
  id TEXT PRIMARY KEY,
  token_address TEXT NOT NULL, symbol TEXT NOT NULL, name TEXT,
  pool_address TEXT, image_url TEXT,
  push_at INTEGER NOT NULL, created_at INTEGER NOT NULL,
  -- Big move prompts: kind 'move', 1-hour horizon, open for 30 minutes
  kind TEXT NOT NULL DEFAULT 'daily', horizon TEXT, opens_at INTEGER, closes_at INTEGER,
  move_pct REAL, move_window TEXT
);
CREATE TABLE IF NOT EXISTS calls (
  id TEXT PRIMARY KEY,
  wallet TEXT NOT NULL, prompt_id TEXT NOT NULL,
  horizon TEXT NOT NULL,
  side TEXT NOT NULL, confidence INTEGER NOT NULL,
  p0 REAL NOT NULL, called_at INTEGER NOT NULL, settle_at INTEGER NOT NULL,
  on_time INTEGER NOT NULL DEFAULT 0,
  memo TEXT NOT NULL, tx_signature TEXT, msg_signature TEXT,
  memo_verified INTEGER NOT NULL DEFAULT 0,
  committed INTEGER NOT NULL DEFAULT 0,
  opponent_call_id TEXT, opponent_is_bot INTEGER NOT NULL DEFAULT 0,
  p1 REAL, result TEXT,
  exp_delta INTEGER, crowd_share REAL, settled_at INTEGER
);
CREATE INDEX IF NOT EXISTS calls_due ON calls (settled_at, settle_at);
CREATE INDEX IF NOT EXISTS calls_match ON calls (prompt_id, horizon, side, opponent_call_id);
CREATE TABLE IF NOT EXISTS warmups (
  id TEXT PRIMARY KEY, symbol TEXT NOT NULL, asked_at INTEGER NOT NULL,
  series_before TEXT NOT NULL,
  series_after TEXT NOT NULL,
  answer TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS faucet_log (wallet TEXT NOT NULL, day TEXT NOT NULL, PRIMARY KEY (wallet, day));
CREATE TABLE IF NOT EXISTS cache (key TEXT PRIMARY KEY, value TEXT NOT NULL, expires_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS cron_log (name TEXT PRIMARY KEY, ran_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS warmup_answers (
  wallet TEXT NOT NULL, warmup_id TEXT NOT NULL, side TEXT NOT NULL,
  correct INTEGER NOT NULL, answered_at INTEGER NOT NULL,
  PRIMARY KEY (wallet, warmup_id)
);
-- Quick Duel (17.12)
CREATE TABLE IF NOT EXISTS duel_queue (
  wallet TEXT PRIMARY KEY, ready_at INTEGER NOT NULL,
  status TEXT NOT NULL,              -- waiting, matched, left
  duel_id TEXT, token_pref TEXT NOT NULL DEFAULT 'any'
);
CREATE TABLE IF NOT EXISTS live_duels (
  id TEXT PRIMARY KEY,
  wallet_a TEXT NOT NULL, wallet_b TEXT,           -- b is NULL for a Gecko Bot duel
  token_address TEXT NOT NULL, symbol TEXT NOT NULL, image_url TEXT,
  pick_deadline INTEGER NOT NULL,
  side_a TEXT, conf_a INTEGER, side_b TEXT, conf_b INTEGER,
  p0 REAL, started_at INTEGER, settle_at INTEGER, p1 REAL,
  winner TEXT,                                      -- a, b, draw, void
  exp_a INTEGER, exp_b INTEGER,
  tx_signature TEXT, created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS live_duels_a ON live_duels (wallet_a, created_at);
CREATE INDEX IF NOT EXISTS live_duels_b ON live_duels (wallet_b, created_at);
-- Ask Gecko (17.16)
CREATE TABLE IF NOT EXISTS gecko_usage (
  wallet TEXT NOT NULL, day TEXT NOT NULL,
  questions INTEGER NOT NULL DEFAULT 0,
  input_tokens INTEGER NOT NULL DEFAULT 0, output_tokens INTEGER NOT NULL DEFAULT 0,
  busy_until INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (wallet, day)
);
CREATE TABLE IF NOT EXISTS gecko_turns (wallet TEXT NOT NULL, at INTEGER NOT NULL, question TEXT NOT NULL, answer TEXT NOT NULL, cards TEXT);
CREATE INDEX IF NOT EXISTS gecko_turns_w ON gecko_turns (wallet, at);
CREATE TABLE IF NOT EXISTS gecko_log (wallet TEXT NOT NULL, at INTEGER NOT NULL, tool TEXT NOT NULL, input TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS gecko_ip (ip TEXT NOT NULL, hour INTEGER NOT NULL, n INTEGER NOT NULL, PRIMARY KEY (ip, hour));
