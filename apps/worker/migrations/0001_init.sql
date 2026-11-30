-- Sorryless index (D1). Amounts: lamports / token base units as INTEGER; prices in SOL per whole token as REAL.
CREATE TABLE IF NOT EXISTS tokens (
  mint          TEXT PRIMARY KEY,
  curve         TEXT NOT NULL,
  creator       TEXT NOT NULL,
  name          TEXT NOT NULL DEFAULT '',
  symbol        TEXT NOT NULL DEFAULT '',
  uri           TEXT NOT NULL DEFAULT '',
  image         TEXT,
  description   TEXT,
  created_at    INTEGER NOT NULL,              -- unix seconds
  status        TEXT NOT NULL DEFAULT 'trading', -- trading | complete | migrated
  real_sol      INTEGER NOT NULL DEFAULT 0,
  sold          INTEGER NOT NULL DEFAULT 0,
  pool          TEXT,
  last_trade_at INTEGER,
  last_price    REAL,
  updated_slot  INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS tokens_created ON tokens (created_at DESC);
CREATE INDEX IF NOT EXISTS tokens_price ON tokens (last_price DESC);
CREATE INDEX IF NOT EXISTS tokens_progress ON tokens (real_sol DESC);
CREATE INDEX IF NOT EXISTS tokens_status ON tokens (status, created_at DESC);
CREATE INDEX IF NOT EXISTS tokens_last_trade ON tokens (last_trade_at DESC);

CREATE TABLE IF NOT EXISTS trades (
  sig            TEXT NOT NULL,
  ix_index       INTEGER NOT NULL,
  mint           TEXT NOT NULL,
  side           TEXT NOT NULL,                -- buy | sell
  trader         TEXT NOT NULL,
  sol            INTEGER NOT NULL,             -- lamports
  tokens         INTEGER NOT NULL,             -- base units
  real_sol_after INTEGER NOT NULL,
  sold_after     INTEGER NOT NULL,
  slot           INTEGER NOT NULL,
  ts             INTEGER NOT NULL,             -- unix seconds
  PRIMARY KEY (sig, ix_index)
);
CREATE INDEX IF NOT EXISTS trades_mint_ts ON trades (mint, ts DESC, slot DESC);
CREATE INDEX IF NOT EXISTS trades_trader ON trades (trader, ts DESC);

CREATE TABLE IF NOT EXISTS candles (
  mint TEXT NOT NULL,
  tf   TEXT NOT NULL,                          -- 1m | 5m | 1h
  t    INTEGER NOT NULL,                       -- bucket start, unix seconds
  o REAL NOT NULL, h REAL NOT NULL, l REAL NOT NULL, c REAL NOT NULL,
  v REAL NOT NULL DEFAULT 0,                   -- SOL volume
  PRIMARY KEY (mint, tf, t)
);

CREATE TABLE IF NOT EXISTS kv (
  k TEXT PRIMARY KEY,
  v TEXT
);
