-- Lean AMM pool reserves of migrated tokens, sampled every 30 s by the cron (a row only when they change).
-- The chart continues past migration from these; individual AMM swaps are not indexed.
CREATE TABLE IF NOT EXISTS pool_snaps (
  mint   TEXT NOT NULL,
  t      INTEGER NOT NULL,   -- unix seconds
  sol    INTEGER NOT NULL,   -- SOL reserve, lamports
  tokens INTEGER NOT NULL,   -- token reserve, base units
  PRIMARY KEY (mint, t)
);
