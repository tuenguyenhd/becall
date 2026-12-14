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
  text_muted_until INTEGER,
  show_level INTEGER NOT NULL DEFAULT 1,           -- show level and Seeker badge to opponents
  created_at INTEGER NOT NULL,
  punch_fighter TEXT,                               -- avatar: a CoinGecko meme coin mascot
  headline TEXT, badges TEXT,                       -- player card: item ids (card.ts)
  exp_spent INTEGER NOT NULL DEFAULT 0,             -- EXP spent on card items; boards still read exp
  show_coins INTEGER NOT NULL DEFAULT 0,            -- show my top 3 coins (symbols only) to players I meet
  open_text_at INTEGER, open_text_sig TEXT, open_text_tx TEXT -- signed once: text with everyone I connect with; devnet memo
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
  opponent_call_id TEXT, opponent_is_bot INTEGER NOT NULL DEFAULT 0, bot_side TEXT,
  p1 REAL, result TEXT,
  exp_delta INTEGER, crowd_share REAL, settled_at INTEGER,
  start_slot INTEGER                                 -- v2 gap rule: p0 is the snapshot at this slot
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
-- Connections, quick chat and text chat with consent (17.8, 17.14)
CREATE TABLE IF NOT EXISTS connections (
  id TEXT PRIMARY KEY,
  wallet_a TEXT NOT NULL, wallet_b TEXT NOT NULL,   -- a is the lower address
  a_requested_at INTEGER, b_requested_at INTEGER,
  status TEXT NOT NULL,                             -- pending, connected, ended, blocked
  text_a_at INTEGER, text_b_at INTEGER,             -- text consent; text works only when both are set
  text_a_sig TEXT, text_b_sig TEXT,                 -- wallet-signed consent (base64 ed25519), see text-consent.ts
  text_tx TEXT,                                     -- devnet memo fingerprinting both signatures
  text_closed_a INTEGER NOT NULL DEFAULT 0, text_closed_b INTEGER NOT NULL DEFAULT 0, -- text turned off here: that side's open-text consent no longer applies until it signs again
  a_connect_sig TEXT, b_connect_sig TEXT, connect_tx TEXT, -- wallet-signed connect consent and its devnet memo
  created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
  UNIQUE (wallet_a, wallet_b)
);
CREATE TABLE IF NOT EXISTS messages (
  id TEXT PRIMARY KEY, connection_id TEXT NOT NULL, sender TEXT NOT NULL,
  kind TEXT NOT NULL,                               -- preset, text
  body TEXT NOT NULL, created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS messages_conn ON messages (connection_id, created_at);
CREATE INDEX IF NOT EXISTS messages_sender ON messages (sender, created_at);
CREATE TABLE IF NOT EXISTS message_reports (
  id TEXT PRIMARY KEY, message_id TEXT NOT NULL, reporter TEXT NOT NULL, sender TEXT NOT NULL,
  reason TEXT NOT NULL, created_at INTEGER NOT NULL, UNIQUE (message_id, reporter)
);
CREATE TABLE IF NOT EXISTS conversation_seen (connection_id TEXT NOT NULL, wallet TEXT NOT NULL, seen_at INTEGER NOT NULL, cleared_at INTEGER, PRIMARY KEY (connection_id, wallet));
CREATE TABLE IF NOT EXISTS blocks (blocker TEXT NOT NULL, blocked TEXT NOT NULL, created_at INTEGER NOT NULL, PRIMARY KEY (blocker, blocked));
CREATE TABLE IF NOT EXISTS user_settings (
  wallet TEXT PRIMARY KEY, who_can_text TEXT NOT NULL DEFAULT 'connections',
  who_can_connect TEXT NOT NULL DEFAULT 'matched', rules_agreed_at INTEGER
);
CREATE TABLE IF NOT EXISTS duel_invites (
  id TEXT PRIMARY KEY, from_wallet TEXT NOT NULL, to_wallet TEXT NOT NULL, token_pref TEXT NOT NULL,
  status TEXT NOT NULL, created_at INTEGER NOT NULL,  -- pending, accepted, declined, expired, cancelled
  kind TEXT NOT NULL DEFAULT 'duel'                   -- duel (price) or punch (mini-game)
);
CREATE TABLE IF NOT EXISTS punch_matches (
  id TEXT PRIMARY KEY, wallet_a TEXT NOT NULL, wallet_b TEXT NOT NULL, seed INTEGER NOT NULL,
  start_at INTEGER NOT NULL,                          -- ms: the bell
  landed_a INTEGER NOT NULL DEFAULT 0, blocked_a INTEGER NOT NULL DEFAULT 0, taken_a INTEGER NOT NULL DEFAULT 0, final_a INTEGER NOT NULL DEFAULT 0,
  landed_b INTEGER NOT NULL DEFAULT 0, blocked_b INTEGER NOT NULL DEFAULT 0, taken_b INTEGER NOT NULL DEFAULT 0, final_b INTEGER NOT NULL DEFAULT 0,
  winner TEXT, created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS punch_a ON punch_matches (wallet_a, created_at);
CREATE INDEX IF NOT EXISTS punch_b ON punch_matches (wallet_b, created_at);

-- ---------- v2: price oracle (plan v2 B1) ----------
CREATE TABLE IF NOT EXISTS price_snapshots (
  slot INTEGER NOT NULL,          -- unix seconds, multiple of 15
  address TEXT NOT NULL,
  price REAL,                     -- null if the fetch failed for this asset
  fetched_at INTEGER NOT NULL,
  valid INTEGER NOT NULL,         -- 1 = usable for fills and settlement
  PRIMARY KEY (slot, address)
);
CREATE INDEX IF NOT EXISTS price_snapshots_addr ON price_snapshots (address, slot);
-- Assets the oracle prices: the pool each one is read from.
CREATE TABLE IF NOT EXISTS oracle_assets (
  address TEXT PRIMARY KEY, pool TEXT NOT NULL, symbol TEXT NOT NULL, image TEXT,
  liquidity REAL, low_cap INTEGER NOT NULL DEFAULT 0, updated_at INTEGER NOT NULL
);
-- What must be priced every slot, and until when.
CREATE TABLE IF NOT EXISTS oracle_watch (address TEXT PRIMARY KEY, until INTEGER NOT NULL);

-- ---------- v2: Trading Duel (B3) ----------
CREATE TABLE IF NOT EXISTS trade_queue (
  wallet TEXT PRIMARY KEY, coin TEXT NOT NULL, verified INTEGER NOT NULL DEFAULT 0,
  verified_only INTEGER NOT NULL DEFAULT 0, status TEXT NOT NULL, created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS trade_duels (
  id TEXT PRIMARY KEY,
  wallet_a TEXT NOT NULL, wallet_b TEXT,
  opponent_kind TEXT NOT NULL,                     -- player, ai, bot
  ai_style TEXT, ai_fell_back INTEGER NOT NULL DEFAULT 0, ai_fails INTEGER NOT NULL DEFAULT 0,
  length_s INTEGER NOT NULL,
  assets TEXT NOT NULL,                            -- JSON [{address, symbol, pool, image, lowCap}]
  t0 INTEGER NOT NULL, t_end INTEGER NOT NULL,
  status TEXT NOT NULL,                            -- ready, live, settled, void
  value_a REAL, value_b REAL, roi_a REAL, roi_b REAL, realized_a REAL, realized_b REAL,
  finals TEXT, winner TEXT, exp_a INTEGER, exp_b INTEGER,
  arranged INTEGER NOT NULL DEFAULT 0,             -- friend challenge or rematch
  log_hash TEXT, tx_signature TEXT,
  rematch_a INTEGER, rematch_b INTEGER, rematch_id TEXT,
  bot_last_at INTEGER, ai_last_at INTEGER,
  created_at INTEGER NOT NULL, settled_at INTEGER
);
CREATE INDEX IF NOT EXISTS trade_duels_a ON trade_duels (wallet_a, created_at);
CREATE INDEX IF NOT EXISTS trade_duels_b ON trade_duels (wallet_b, created_at);
CREATE INDEX IF NOT EXISTS trade_duels_status ON trade_duels (status);
CREATE TABLE IF NOT EXISTS trade_orders (
  id TEXT PRIMARY KEY, duel_id TEXT NOT NULL,
  actor TEXT NOT NULL,                             -- wallet, or 'ai' / 'bot'
  side TEXT NOT NULL, address TEXT NOT NULL,
  usd_amount REAL, quantity REAL,
  submitted_at INTEGER NOT NULL, target_slot INTEGER NOT NULL,
  fill_slot INTEGER, fill_price REAL, filled_qty REAL, filled_usd REAL, fee REAL,
  status TEXT NOT NULL, reject_reason TEXT, reason_code TEXT
);
CREATE INDEX IF NOT EXISTS trade_orders_duel ON trade_orders (duel_id, actor);
CREATE INDEX IF NOT EXISTS trade_orders_pending ON trade_orders (status, target_slot);
CREATE TABLE IF NOT EXISTS trade_ai_decisions (
  duel_id TEXT NOT NULL, at INTEGER NOT NULL,
  action TEXT, asset TEXT, fraction REAL, reason TEXT,
  status TEXT NOT NULL                             -- ok, timeout, invalid, fallback
);
CREATE TABLE IF NOT EXISTS ai_usage (day TEXT PRIMARY KEY, calls INTEGER NOT NULL);

-- ---------- v2: Prediction Challenge (B5) ----------
CREATE TABLE IF NOT EXISTS prediction_rounds (
  id TEXT PRIMARY KEY,              -- <challenge>:<t_start>
  challenge TEXT NOT NULL,          -- quick, daily
  address TEXT NOT NULL, symbol TEXT NOT NULL, image TEXT,
  t_start INTEGER NOT NULL, length_s INTEGER NOT NULL,
  p0 REAL, p0_slot INTEGER, p1 REAL, p1_slot INTEGER,
  status TEXT NOT NULL,             -- open, live, settled, void
  outcome TEXT, tx_signature TEXT, settled_at INTEGER
);
CREATE INDEX IF NOT EXISTS prediction_rounds_status ON prediction_rounds (status, t_start);
CREATE TABLE IF NOT EXISTS prediction_entries (
  round_id TEXT NOT NULL, wallet TEXT NOT NULL,
  pick TEXT NOT NULL, confidence INTEGER,
  submitted_at INTEGER NOT NULL,
  memo TEXT, memo_signature TEXT, committed INTEGER NOT NULL DEFAULT 1,
  result TEXT, points INTEGER, exp INTEGER,
  PRIMARY KEY (round_id, wallet)
);
CREATE INDEX IF NOT EXISTS prediction_entries_wallet ON prediction_entries (wallet, submitted_at);

-- ---------- Party games (games.ts) ----------
CREATE TABLE IF NOT EXISTS game_sets (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL,                              -- ticker, higher, chart, rug
  questions TEXT NOT NULL,                         -- JSON with answers; never sent whole
  created_by TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS game_plays (
  id TEXT PRIMARY KEY,
  set_id TEXT NOT NULL,
  wallet TEXT NOT NULL,
  mode TEXT NOT NULL,                              -- solo, reply (a friend's challenge)
  step INTEGER NOT NULL DEFAULT 0,
  issued_at INTEGER,                               -- ms, when the current question was sent
  score INTEGER NOT NULL DEFAULT 0,
  correct INTEGER NOT NULL DEFAULT 0,
  answers TEXT NOT NULL DEFAULT '[]',
  status TEXT NOT NULL,                            -- playing, done
  exp INTEGER,
  challenge_to TEXT, challenged_at INTEGER,        -- sent on to a connection after the round
  reply_to TEXT,                                   -- the challenge this play answers
  created_at INTEGER NOT NULL,
  finished_at INTEGER
);
CREATE INDEX IF NOT EXISTS game_plays_wallet ON game_plays (wallet, finished_at);
CREATE INDEX IF NOT EXISTS game_plays_to ON game_plays (challenge_to, challenged_at);
CREATE INDEX IF NOT EXISTS game_plays_reply ON game_plays (reply_to);

-- Shake to meet (meet.ts) and player cards (card.ts)
CREATE TABLE IF NOT EXISTS shake_queue (wallet TEXT PRIMARY KEY, joined_at INTEGER NOT NULL, seen_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS shake_matches (
  id TEXT PRIMARY KEY, wallet_a TEXT NOT NULL, wallet_b TEXT NOT NULL, created_at INTEGER NOT NULL,
  a_signed_at INTEGER, a_sig TEXT, b_signed_at INTEGER, b_sig TEXT,
  status TEXT NOT NULL,                             -- open, connected, skipped
  skipped_by TEXT, connection_id TEXT, tx TEXT, ended_at INTEGER
);
CREATE INDEX IF NOT EXISTS shake_matches_a ON shake_matches (wallet_a, created_at);
CREATE INDEX IF NOT EXISTS shake_matches_b ON shake_matches (wallet_b, created_at);
CREATE TABLE IF NOT EXISTS profile_items (wallet TEXT NOT NULL, item TEXT NOT NULL, cost INTEGER NOT NULL, bought_at INTEGER NOT NULL, PRIMARY KEY (wallet, item));
