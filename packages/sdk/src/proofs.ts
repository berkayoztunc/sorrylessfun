/** The theorems proven about the program, with plain-language statements (from Sorryless/Math.lean docstrings). */
/** Theorems checked by Lean's kernel (every `#print axioms` in scripts/Axioms.lean). */
export const THEOREMS_PROVEN = 49;

export interface Theorem {
  name: string;
  file: string;
  statement: string;
  plain: string;
}

export const THEOREMS: Theorem[] = [
  {
    name: "cp_keeps_k",
    file: "Sorryless/Math.lean",
    statement: "(x + d) * (y - d * y / (x + d)) ≥ x * y",
    plain: "A constant-product trade never lowers the product of the reserves.",
  },
  {
    name: "buy_keeps_inv",
    file: "Sorryless/Math.lean",
    statement: "Inv r s → buyOut r s e < T0 - s → Inv (r + e) (s + buyOut r s e)",
    plain: "Every buy keeps the curve's invariant: the product of the virtual reserves never falls below where it started.",
  },
  {
    name: "sell_keeps_inv",
    file: "Sorryless/Math.lean",
    statement: "Inv r s → t ≤ s → Inv (r - sellOut r s t) (s - t)",
    plain: "Every sell keeps the curve's invariant too.",
  },
  {
    name: "sell_solvent",
    file: "Sorryless/Math.lean",
    statement: "Inv r s → t ≤ s → sellOut r s t ≤ r",
    plain: "Selling any tokens that were sold pays at most the curve's real SOL: the curve can always pay every seller, even if all of them sell.",
  },
  {
    name: "round_trip_no_profit",
    file: "Sorryless/Math.lean",
    statement: "sellOut (r + e) (s + buyOut r s e) (buyOut r s e) ≤ e",
    plain: "Buying and immediately selling back what was bought returns at most what was paid — rounding never favours the trader.",
  },
  {
    name: "buy_within_target",
    file: "Sorryless/Math.lean",
    statement: "r ≤ TARGET → r + buyEff r l ≤ TARGET",
    plain: "The curve's real SOL never exceeds the 85 SOL target; a buy only takes what fills it.",
  },
  {
    name: "buy_raises_price",
    file: "Sorryless/Math.lean",
    statement: "(V0 + r) * (T0 - s - buyOut r s e) ≤ (V0 + r + e) * (T0 - s)",
    plain: "After a buy the spot price is no lower.",
  },
  {
    name: "sell_lowers_price",
    file: "Sorryless/Math.lean",
    statement: "(V0 + r - sellOut r s t) * (T0 - s) ≤ (V0 + r) * (T0 - s + t)",
    plain: "After a sell the spot price is no higher.",
  },
  {
    name: "lp_price_continuity",
    file: "Sorryless/Math.lean",
    statement: "lpTokens r s * (V0 + r) ≤ r * (T0 - s) < (lpTokens r s + 1) * (V0 + r)",
    plain: "At migration the AMM pool opens at the curve's last price — never below it, and as close as a whole token allows.",
  },
  {
    name: "total_supply_bound",
    file: "Sorryless/Math.lean",
    statement: "s < T0 → s + lpTokens r s < T0",
    plain: "Tokens sold on the curve plus tokens put in the pool never exceed the 1.073B virtual supply.",
  },
  {
    name: "zero_fee",
    file: "Sorryless/Math.lean",
    statement: "buyOut r s e = e * (T0 - s) / (V0 + r + e) ∧ sellOut r s e = e * (V0 + r) / (T0 - s + e)",
    plain: "No fee: what a trade gets depends only on the curve and the amount paid; nothing is set aside for anyone.",
  },
  {
    name: "buyStep_ok",
    file: "Sorryless/Verify.lean",
    statement: "buyStep r s l m = ok (eff, out, r', s') → eff = buyEff r l ∧ out = buyOut r s eff ∧ m ≤ out ∧ r' ≤ TARGET ∧ (Inv r s → Inv r' s')",
    plain: "Whenever the on-chain buy succeeds, the 64-bit code computed exactly the proven formulas (no overflow, no rounding drift).",
  },
  {
    name: "sellStep_ok",
    file: "Sorryless/Verify.lean",
    statement: "sellStep r s t m = ok (gross, r', s') → gross = sellOut r s t ∧ m ≤ gross ≤ r ∧ t ≤ s ∧ (Inv r s → Inv r' s')",
    plain: "Whenever the on-chain sell succeeds, it paid exactly the proven formula and never more than the curve's real SOL.",
  },
  {
    name: "migrateStep_ok",
    file: "Sorryless/Verify.lean",
    statement: "migrateStep r s = ok lp → r = TARGET ∧ lp = lpTokens r s ∧ 0 < lp ∧ s + lp < T0",
    plain: "Migration only happens at the target, and puts exactly the proven amount of tokens in the pool.",
  },
  {
    name: "buyOut_mono",
    file: "Sorryless/Math.lean",
    statement: "e ≤ e' → buyOut r s e ≤ buyOut r s e'",
    plain: "More SOL never buys fewer tokens.",
  },
  {
    name: "sellOut_mono",
    file: "Sorryless/Math.lean",
    statement: "s < T0 → t ≤ t' → sellOut r s t ≤ sellOut r s t'",
    plain: "More tokens never sell for less SOL.",
  },
  {
    name: "earlier_buy_never_helps",
    file: "Sorryless/Math.lean",
    statement: "buyOut (r + f) (s + o) e ≤ buyOut r s e",
    plain: "Whoever buys before you can only lower what your SOL buys; the curve cannot favour anyone.",
  },
  {
    name: "buy_pays_at_least_spot",
    file: "Sorryless/Math.lean",
    statement: "buyOut r s e * (V0 + r) ≤ e * (T0 - s)",
    plain: "A buyer's average price is at least the spot price before the buy.",
  },
  {
    name: "sell_gets_at_most_spot",
    file: "Sorryless/Math.lean",
    statement: "sellOut r s t * (T0 - s) ≤ t * (V0 + r)",
    plain: "A seller's average price is at most the spot price before the sell.",
  },
  {
    name: "split_buy_no_gain",
    file: "Sorryless/Math.lean",
    statement: "buyOut r s e1 + buyOut (r+e1) (s+o1) e2 ≤ buyOut r s (e1+e2)",
    plain: "Splitting a buy into two never gets more tokens: rounding cannot be farmed.",
  },
  {
    name: "initCurve_ok",
    file: "Sorryless/Handlers.lean",
    statement: "initCurve … s = ok s' → creator signed ∧ curve was a bare system account ∧ MintOk (authority = curve, supply 0, no freeze, 6 decimals) ∧ s' curve: magic, trading, real 0, sold 0",
    plain: "The whole InitCurve instruction, as compiled: what it checks on its input, and that every curve starts at the proven initial state.",
  },
  {
    name: "buy_ok / buy_ok_math",
    file: "Sorryless/Handlers.lean",
    statement: "buy … s = ok s' → CurveOk ∧ trading ∧ Token-2022 ∧ system ∧ signed ∧ s'.real = r + buyEff ∧ s'.sold = s + buyOut ∧ (Inv → Inv)",
    plain: "The whole Buy instruction, for every behaviour of the programs it calls: the curve state it writes is exactly the proven formulas, and the invariant carries over.",
  },
  {
    name: "sell_ok / sell_ok_math",
    file: "Sorryless/Handlers.lean",
    statement: "sell … s = ok s' → checks ∧ s'.real = r − sellOut ∧ s'.sold = s − t ∧ curve lamports −= sellOut ∧ seller lamports += sellOut ∧ sum unchanged ∧ curve ≥ rent",
    plain: "The whole Sell instruction: exactly sellOut lamports move from the curve to the seller, nothing is created or lost, the curve keeps its rent, and its state is the proven one.",
  },
  {
    name: "migrate_ok / migrate_ok_math",
    file: "Sorryless/Handlers.lean",
    statement: "migrate … s = ok s' → AMM id, WSOL, token programs, curve's own token accounts checked ∧ r = TARGET ∧ pool gets lpTokens ∧ s'.status = migrated ∧ s'.real = 0",
    plain: "The whole Migrate instruction: only a complete curve migrates, only into the Lean AMM, with the proven amount of tokens, and the curve is closed for trading for ever.",
  },
  {
    name: "moveLamports_ok",
    file: "Sorryless/Handlers.lean",
    statement: "moveLamports f t a = ok (f', t') → f' = f − a ∧ t' = t + a ∧ f' + t' = f + t ∧ rent ≤ f'",
    plain: "Every lamport the program moves itself is conserved, and the curve never drops below its rent.",
  },
];
