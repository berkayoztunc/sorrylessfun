# Theorems

Generated from `packages/sdk/src/proofs.ts` by `scripts/gen-proofs-md.ts`. The Lean sources are the
authority; each statement below is a paraphrase of the one in the file named. `make axioms` checks all
49 theorem declarations (some rows below group several) and fails on any `sorry` or
non-whitelisted axiom.

## Whole instructions, as compiled (`Sorryless/Handlers.lean`)

| Theorem | Statement | In plain words |
|---|---|---|
| `initCurve_ok` | `initCurve … s = ok s' → creator signed ∧ curve was a bare system account ∧ MintOk (authority = curve, supply 0, no freeze, 6 decimals) ∧ s' curve: magic, trading, real 0, sold 0` | The whole InitCurve instruction, as compiled: what it checks on its input, and that every curve starts at the proven initial state. |
| `buy_ok / buy_ok_math` | `buy … s = ok s' → CurveOk ∧ trading ∧ Token-2022 ∧ system ∧ signed ∧ s'.real = r + buyEff ∧ s'.sold = s + buyOut ∧ (Inv → Inv)` | The whole Buy instruction, for every behaviour of the programs it calls: the curve state it writes is exactly the proven formulas, and the invariant carries over. |
| `sell_ok / sell_ok_math` | `sell … s = ok s' → checks ∧ s'.real = r − sellOut ∧ s'.sold = s − t ∧ curve lamports −= sellOut ∧ seller lamports += sellOut ∧ sum unchanged ∧ curve ≥ rent` | The whole Sell instruction: exactly sellOut lamports move from the curve to the seller, nothing is created or lost, the curve keeps its rent, and its state is the proven one. |
| `migrate_ok / migrate_ok_math` | `migrate … s = ok s' → AMM id, WSOL, token programs, curve's own token accounts checked ∧ r = TARGET ∧ pool gets lpTokens ∧ s'.status = migrated ∧ s'.real = 0` | The whole Migrate instruction: only a complete curve migrates, only into the Lean AMM, with the proven amount of tokens, and the curve is closed for trading for ever. |
| `moveLamports_ok` | `moveLamports f t a = ok (f', t') → f' = f − a ∧ t' = t + a ∧ f' + t' = f + t ∧ rent ≤ f'` | Every lamport the program moves itself is conserved, and the curve never drops below its rent. |

## The 64-bit step functions the program runs (`Sorryless/Verify.lean`)

| Theorem | Statement | In plain words |
|---|---|---|
| `buyStep_ok` | `buyStep r s l m = ok (eff, out, r', s') → eff = buyEff r l ∧ out = buyOut r s eff ∧ m ≤ out ∧ r' ≤ TARGET ∧ (Inv r s → Inv r' s')` | Whenever the on-chain buy succeeds, the 64-bit code computed exactly the proven formulas (no overflow, no rounding drift). |
| `sellStep_ok` | `sellStep r s t m = ok (gross, r', s') → gross = sellOut r s t ∧ m ≤ gross ≤ r ∧ t ≤ s ∧ (Inv r s → Inv r' s')` | Whenever the on-chain sell succeeds, it paid exactly the proven formula and never more than the curve's real SOL. |
| `migrateStep_ok` | `migrateStep r s = ok lp → r = TARGET ∧ lp = lpTokens r s ∧ 0 < lp ∧ s + lp < T0` | Migration only happens at the target, and puts exactly the proven amount of tokens in the pool. |

## The curve, over unbounded numbers (`Sorryless/Math.lean`)

| Theorem | Statement | In plain words |
|---|---|---|
| `cp_keeps_k` | `(x + d) * (y - d * y / (x + d)) ≥ x * y` | A constant-product trade never lowers the product of the reserves. |
| `buy_keeps_inv` | `Inv r s → buyOut r s e < T0 - s → Inv (r + e) (s + buyOut r s e)` | Every buy keeps the curve's invariant: the product of the virtual reserves never falls below where it started. |
| `sell_keeps_inv` | `Inv r s → t ≤ s → Inv (r - sellOut r s t) (s - t)` | Every sell keeps the curve's invariant too. |
| `sell_solvent` | `Inv r s → t ≤ s → sellOut r s t ≤ r` | Selling any tokens that were sold pays at most the curve's real SOL: the curve can always pay every seller, even if all of them sell. |
| `round_trip_no_profit` | `sellOut (r + e) (s + buyOut r s e) (buyOut r s e) ≤ e` | Buying and immediately selling back what was bought returns at most what was paid — rounding never favours the trader. |
| `buy_within_target` | `r ≤ TARGET → r + buyEff r l ≤ TARGET` | The curve's real SOL never exceeds the 85 SOL target; a buy only takes what fills it. |
| `buy_raises_price` | `(V0 + r) * (T0 - s - buyOut r s e) ≤ (V0 + r + e) * (T0 - s)` | After a buy the spot price is no lower. |
| `sell_lowers_price` | `(V0 + r - sellOut r s t) * (T0 - s) ≤ (V0 + r) * (T0 - s + t)` | After a sell the spot price is no higher. |
| `lp_price_continuity` | `lpTokens r s * (V0 + r) ≤ r * (T0 - s) < (lpTokens r s + 1) * (V0 + r)` | At migration the AMM pool opens at the curve's last price — never below it, and as close as a whole token allows. |
| `total_supply_bound` | `s < T0 → s + lpTokens r s < T0` | Tokens sold on the curve plus tokens put in the pool never exceed the 1.073B virtual supply. |
| `zero_fee` | `buyOut r s e = e * (T0 - s) / (V0 + r + e) ∧ sellOut r s e = e * (V0 + r) / (T0 - s + e)` | No fee: what a trade gets depends only on the curve and the amount paid; nothing is set aside for anyone. |
| `buyOut_mono` | `e ≤ e' → buyOut r s e ≤ buyOut r s e'` | More SOL never buys fewer tokens. |
| `sellOut_mono` | `s < T0 → t ≤ t' → sellOut r s t ≤ sellOut r s t'` | More tokens never sell for less SOL. |
| `earlier_buy_never_helps` | `buyOut (r + f) (s + o) e ≤ buyOut r s e` | Whoever buys before you can only lower what your SOL buys; the curve cannot favour anyone. |
| `buy_pays_at_least_spot` | `buyOut r s e * (V0 + r) ≤ e * (T0 - s)` | A buyer's average price is at least the spot price before the buy. |
| `sell_gets_at_most_spot` | `sellOut r s t * (T0 - s) ≤ t * (V0 + r)` | A seller's average price is at most the spot price before the sell. |
| `split_buy_no_gain` | `buyOut r s e1 + buyOut (r+e1) (s+o1) e2 ≤ buyOut r s (e1+e2)` | Splitting a buy into two never gets more tokens: rounding cannot be farmed. |
