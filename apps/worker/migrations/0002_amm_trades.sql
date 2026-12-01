-- Lean AMM swaps after migration share the trades table. For venue 'amm', real_sol_after / sold_after
-- hold the pool reserves (lamports / token base units) after the swap, and the prices are explicit.
ALTER TABLE trades ADD COLUMN venue TEXT NOT NULL DEFAULT 'curve';
ALTER TABLE trades ADD COLUMN price_before REAL;
ALTER TABLE trades ADD COLUMN price_after REAL;
