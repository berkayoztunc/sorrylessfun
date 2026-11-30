/-!
# The curve's arithmetic, and what is proven about it

Everything the program computes about amounts is one of the functions below, on natural numbers.
The program computes the same with 64-bit words and lean-svm's exact 128-bit multiply-and-divide;
`Sorryless.Verify` proves that whenever an instruction's arithmetic succeeds its results *are* these
functions of its inputs.

## The curve

A virtual constant-product curve with **no fee of any kind**. The curve account stores only two
numbers: `r`, the real SOL (lamports) it holds for buyers, and `s`, the tokens it has sold. Its virtual
reserves are derived from them, never stored:

    virtual SOL    = V0 + r
    virtual tokens = T0 - s

so "the reserves move together with what is paid and sold" holds by construction. Buying stops when
`r` reaches `TARGET`; the curve is then complete and frozen until it migrates to the Lean AMM.

## Proven here (Lean kernel, no `sorry`, no axiom of our own)

* `cp_keeps_k`: a constant-product trade never lowers the product of the reserves.
* `Inv` (the product never fell below its start, `V0 * T0`) holds initially (`inv_init`) and after
  every buy (`buy_keeps_inv`) and sell (`sell_keeps_inv`).
* `sell_solvent`: under `Inv`, selling any tokens that were sold pays at most `r`: the curve can always
  pay every seller, even if all of them sell.
* `round_trip_no_profit`: buying and immediately selling what was bought returns at most what was paid.
* `buy_within_target`: `r` never exceeds `TARGET`.
* `buy_raises_price`, `sell_lowers_price`: the spot price moves with the trade.
* `lp_price_continuity`: at migration the AMM pool opens at the curve's last price (rounded so the
  pool's price is never below it, and as close as a whole token allows).
* `total_supply_bound`: tokens sold plus tokens put in the pool never exceed `T0`.
-/

namespace Sorryless.Math

/-- Virtual SOL at the start: 30 SOL, in lamports. -/
def V0 : Nat := 30000000000
/-- Virtual tokens at the start: 1.073 billion, 6 decimals. -/
def T0 : Nat := 1073000000000000
/-- Real SOL at which the curve is complete: 85 SOL, in lamports. -/
def TARGET : Nat := 85000000000

/-- SOL a buy of `lamportsIn` actually takes: no more than fills the curve to `TARGET`. -/
def buyEff (r lamportsIn : Nat) : Nat := min lamportsIn (TARGET - r)

/-- Tokens a buy of `e` lamports gets from a curve at `(r, s)`, rounded down. -/
def buyOut (r s e : Nat) : Nat := e * (T0 - s) / (V0 + r + e)

/-- Lamports a sell of `t` tokens gets from a curve at `(r, s)`, rounded down. -/
def sellOut (r s t : Nat) : Nat := t * (V0 + r) / (T0 - s + t)

/-- Tokens put in the AMM pool next to the curve's `r` lamports at migration: the curve's last price,
rounded down (so the pool's price is at least the curve's). -/
def lpTokens (r s : Nat) : Nat := r * (T0 - s) / (V0 + r)

/-- The curve's invariant: not all tokens sold, and the product of the virtual reserves never below
where it started. -/
def Inv (r s : Nat) : Prop := s < T0 ∧ V0 * T0 ≤ (V0 + r) * (T0 - s)

/-! ## Constant product -/

/-- A trade of `d` into a pool holding `x` (of what is paid) and `y` (of what is paid out), paying
`d * y / (x + d)`, never lowers the product. -/
theorem cp_keeps_k (x y d : Nat) : (x + d) * (y - d * y / (x + d)) ≥ x * y := by
  by_cases hz : x + d = 0
  · have : x = 0 := by omega
    subst this; simp
  · have hmul : d * y / (x + d) * (x + d) ≤ d * y := Nat.div_mul_le_self (d * y) (x + d)
    generalize d * y / (x + d) = out at hmul ⊢
    rw [Nat.mul_sub_left_distrib]
    have : (x + d) * out ≤ d * y := by rw [Nat.mul_comm]; exact hmul
    have : (x + d) * y = x * y + d * y := Nat.add_mul x d y
    omega

/-- A trade never pays out the whole reserve. -/
theorem cp_never_drains (x y d : Nat) (hx : 0 < x) (hy : 0 < y) : d * y / (x + d) < y := by
  apply (Nat.div_lt_iff_lt_mul (by omega : 0 < x + d)).mpr
  have : 0 < x * y := Nat.mul_pos hx hy
  have : y * (x + d) = x * y + d * y := by rw [Nat.mul_comm, Nat.add_mul]
  omega

/-! ## The invariant -/

theorem inv_init : Inv 0 0 := by
  unfold Inv V0 T0; decide

/-- `V0 * s ≤ r * (T0 - s)`: the form of `Inv` the solvency proof uses. -/
theorem inv_iff_cover (r s : Nat) (hs : s < T0) :
    V0 * T0 ≤ (V0 + r) * (T0 - s) ↔ V0 * s ≤ r * (T0 - s) := by
  have e1 : V0 * T0 = V0 * (T0 - s) + V0 * s := by
    rw [← Nat.mul_add]; congr 1; omega
  have e2 : (V0 + r) * (T0 - s) = V0 * (T0 - s) + r * (T0 - s) := Nat.add_mul _ _ _
  rw [e1, e2]; omega

theorem buy_keeps_k (r s e : Nat) :
    (V0 + r + e) * (T0 - s - buyOut r s e) ≥ (V0 + r) * (T0 - s) := by
  unfold buyOut
  exact cp_keeps_k (V0 + r) (T0 - s) e

theorem buy_keeps_inv (r s e : Nat) (h : Inv r s) (hlt : buyOut r s e < T0 - s) :
    Inv (r + e) (s + buyOut r s e) := by
  obtain ⟨hs, hk⟩ := h
  refine ⟨by omega, ?_⟩
  have hk2 := buy_keeps_k r s e
  have e1 : T0 - (s + buyOut r s e) = T0 - s - buyOut r s e := by omega
  rw [e1, ← Nat.add_assoc]
  omega

theorem sell_keeps_k (r s t : Nat) :
    (T0 - s + t) * (V0 + r - sellOut r s t) ≥ (T0 - s) * (V0 + r) := by
  unfold sellOut
  exact cp_keeps_k (T0 - s) (V0 + r) t

/-- Under `Inv`, a sell of tokens that were sold pays no more than the curve's real SOL. -/
theorem sell_solvent (r s t : Nat) (h : Inv r s) (ht : t ≤ s) : sellOut r s t ≤ r := by
  obtain ⟨hs, hk⟩ := h
  have hc := (inv_iff_cover r s hs).mp hk
  unfold sellOut
  apply Nat.div_le_of_le_mul
  -- t * (V0 + r) ≤ (T0 - s + t) * r
  have h1 : V0 * t ≤ V0 * s := Nat.mul_le_mul_left V0 ht
  have e1 : t * (V0 + r) = V0 * t + t * r := by rw [Nat.mul_add, Nat.mul_comm t V0]
  have e2 : (T0 - s + t) * r = r * (T0 - s) + t * r := by rw [Nat.add_mul, Nat.mul_comm (T0 - s) r]
  rw [e1, e2]; omega

theorem sell_keeps_inv (r s t : Nat) (h : Inv r s) (ht : t ≤ s) :
    Inv (r - sellOut r s t) (s - t) := by
  have hsol := sell_solvent r s t h ht
  obtain ⟨hs, hk⟩ := h
  refine ⟨by omega, ?_⟩
  have hk2 := sell_keeps_k r s t
  have e1 : V0 + (r - sellOut r s t) = V0 + r - sellOut r s t := by omega
  have e2 : T0 - (s - t) = T0 - s + t := by omega
  rw [e1, e2]
  rw [Nat.mul_comm (T0 - s + t), Nat.mul_comm (T0 - s)] at hk2
  omega

/-! ## Users -/

/-- Buying with `e` lamports and selling straight back what was bought returns at most `e`. -/
theorem round_trip_no_profit (r s e : Nat) (hlt : buyOut r s e < T0 - s) :
    sellOut (r + e) (s + buyOut r s e) (buyOut r s e) ≤ e := by
  have hdm : buyOut r s e * (V0 + r + e) ≤ e * (T0 - s) := by
    unfold buyOut; exact Nat.div_mul_le_self _ _
  unfold sellOut
  have e1 : T0 - (s + buyOut r s e) + buyOut r s e = T0 - s := by omega
  rw [e1, ← Nat.add_assoc]
  apply Nat.div_le_of_le_mul
  rw [Nat.mul_comm (T0 - s) e]; exact hdm

theorem buy_within_target (r l : Nat) (hr : r ≤ TARGET) : r + buyEff r l ≤ TARGET := by
  unfold buyEff; omega

/-- A buy pays `buyEff ≤ lamportsIn`: never more than the buyer offered. -/
theorem buyEff_le (r l : Nat) : buyEff r l ≤ l := by unfold buyEff; omega

/-- Spot price is `(V0 + r) / (T0 - s)`; after a buy it is no lower (cross-multiplied). -/
theorem buy_raises_price (r s e : Nat) :
    (V0 + r) * (T0 - s - buyOut r s e) ≤ (V0 + r + e) * (T0 - s) :=
  Nat.mul_le_mul (by omega) (by omega)

/-- After a sell the spot price is no higher (cross-multiplied). -/
theorem sell_lowers_price (r s t : Nat) :
    (V0 + r - sellOut r s t) * (T0 - s) ≤ (V0 + r) * (T0 - s + t) :=
  Nat.mul_le_mul (by omega) (by omega)

/-! ## Migration -/

/-- The pool opens with `r` lamports against `lpTokens r s` tokens: its price `r / lp` is at least the
curve's last price `(V0 + r) / (T0 - s)`, and one more token would put it below. -/
theorem lp_price_continuity (r s : Nat) :
    lpTokens r s * (V0 + r) ≤ r * (T0 - s) ∧ r * (T0 - s) < (lpTokens r s + 1) * (V0 + r) := by
  unfold lpTokens
  have hpos : 0 < V0 + r := by unfold V0; omega
  refine ⟨Nat.div_mul_le_self _ _, ?_⟩
  have := Nat.lt_div_mul_add (a := r * (T0 - s)) hpos
  rw [Nat.add_mul, Nat.one_mul]; exact this

/-- Tokens sold on the curve plus tokens put in the pool stay below `T0`. -/
theorem total_supply_bound (r s : Nat) (hs : s < T0) : s + lpTokens r s < T0 := by
  have : lpTokens r s < T0 - s := by
    unfold lpTokens
    apply (Nat.div_lt_iff_lt_mul (by unfold V0; omega : 0 < V0 + r)).mpr
    have : 0 < (T0 - s) * V0 := Nat.mul_pos (by omega) (by unfold V0; omega)
    rw [Nat.mul_add, Nat.mul_comm r]; omega
  omega

/-- No fee: the tokens a buy gets depend only on the curve and the SOL paid in, and all of that SOL
is counted as the curve's real SOL (`r + e`); nothing is set aside for anyone. -/
theorem zero_fee (r s e : Nat) :
    buyOut r s e = e * (T0 - s) / (V0 + r + e) ∧ sellOut r s e = e * (V0 + r) / (T0 - s + e) :=
  ⟨rfl, rfl⟩

/-! ## Fairness to traders -/

/-- `a / b ≤ c / d` when `a · d ≤ c · b` (cross-multiplied), `b, d > 0`. -/
theorem div_le_div_cross {a b c d : Nat} (hb : 0 < b) (hd : 0 < d) (h : a * d ≤ c * b) : a / b ≤ c / d := by
  apply (Nat.le_div_iff_mul_le hd).mpr
  have h1 : a / b * b ≤ a := Nat.div_mul_le_self a b
  have h2 : a / b * b * d ≤ a * d := Nat.mul_le_mul_right d h1
  have h3 : a / b * d * b ≤ c * b := by
    calc a / b * d * b = a / b * b * d := by rw [Nat.mul_right_comm]
      _ ≤ a * d := h2
      _ ≤ c * b := h
  exact Nat.le_of_mul_le_mul_right h3 hb

/-- More SOL never buys fewer tokens. -/
theorem buyOut_mono (r s e e' : Nat) (h : e ≤ e') : buyOut r s e ≤ buyOut r s e' := by
  unfold buyOut
  apply div_le_div_cross (by unfold V0; omega) (by unfold V0; omega)
  -- e·T·(V+e') ≤ e'·T·(V+e)
  generalize T0 - s = T
  generalize hV : V0 + r = V
  have : e * T * V ≤ e' * T * V := Nat.mul_le_mul_right V (Nat.mul_le_mul_right T h)
  have e1 : e * T * (V + e') = e * T * V + e * T * e' := Nat.mul_add _ _ _
  have e2 : e' * T * (V + e) = e' * T * V + e' * T * e := Nat.mul_add _ _ _
  have e3 : e * T * e' = e' * T * e := by
    rw [Nat.mul_comm e T, Nat.mul_comm e' T, Nat.mul_assoc, Nat.mul_assoc, Nat.mul_comm e e']
  rw [e1, e2, e3]; omega

/-- More tokens never sell for less SOL. -/
theorem sellOut_mono (r s t t' : Nat) (hs : s < T0) (h : t ≤ t') : sellOut r s t ≤ sellOut r s t' := by
  unfold sellOut
  apply div_le_div_cross (by omega) (by omega)
  generalize T0 - s = T
  generalize V0 + r = V
  have : t * V * T ≤ t' * V * T := Nat.mul_le_mul_right T (Nat.mul_le_mul_right V h)
  have e1 : t * V * (T + t') = t * V * T + t * V * t' := Nat.mul_add _ _ _
  have e2 : t' * V * (T + t) = t' * V * T + t' * V * t := Nat.mul_add _ _ _
  have e3 : t * V * t' = t' * V * t := by
    rw [Nat.mul_comm t V, Nat.mul_comm t' V, Nat.mul_assoc, Nat.mul_assoc, Nat.mul_comm t t']
  rw [e1, e2, e3]; omega

/-- Whoever buys before you can only lower what your SOL buys (the curve has no way to favour a
later buyer): from `(r, s)`, after any other buy of `f` lamports for `o` tokens, `e` lamports buy at
most what they would have. -/
theorem earlier_buy_never_helps (r s f o e : Nat) : buyOut (r + f) (s + o) e ≤ buyOut r s e := by
  unfold buyOut
  apply Nat.le_trans (Nat.div_le_div_right (Nat.mul_le_mul_left e (by omega : T0 - (s + o) ≤ T0 - s)))
  apply div_le_div_cross (by unfold V0; omega) (by unfold V0; omega)
  apply Nat.mul_le_mul_left; omega

/-- A buyer pays at least the spot price before their buy: tokens × (V0 + r) ≤ SOL × (T0 − s). -/
theorem buy_pays_at_least_spot (r s e : Nat) : buyOut r s e * (V0 + r) ≤ e * (T0 - s) := by
  unfold buyOut
  have := Nat.div_mul_le_self (e * (T0 - s)) (V0 + r + e)
  have : e * (T0 - s) / (V0 + r + e) * (V0 + r) ≤ e * (T0 - s) / (V0 + r + e) * (V0 + r + e) :=
    Nat.mul_le_mul_left _ (by omega)
  omega

/-- A seller gets at most the spot price before their sell: SOL × (T0 − s) ≤ tokens × (V0 + r). -/
theorem sell_gets_at_most_spot (r s t : Nat) : sellOut r s t * (T0 - s) ≤ t * (V0 + r) := by
  unfold sellOut
  have := Nat.div_mul_le_self (t * (V0 + r)) (T0 - s + t)
  have : t * (V0 + r) / (T0 - s + t) * (T0 - s) ≤ t * (V0 + r) / (T0 - s + t) * (T0 - s + t) :=
    Nat.mul_le_mul_left _ (by omega)
  omega

theorem split_core (V T e1 e2 o o2 : Nat) (h1 : o * (V + e1) ≤ e1 * T) (hoT : o ≤ T)
    (h2 : o2 * (V + e1 + e2) ≤ e2 * (T - o)) : (o + o2) * (V + e1 + e2) ≤ (e1 + e2) * T := by
  have a : (o + o2) * (V + e1 + e2) = o * (V + e1) + o * e2 + o2 * (V + e1 + e2) := by
    rw [Nat.add_mul, Nat.mul_add o (V + e1) e2]
  have b : e2 * (T - o) + o * e2 = e2 * T := by
    rw [Nat.mul_sub, Nat.mul_comm o e2]; have := Nat.mul_le_mul_left e2 hoT; omega
  have c : (e1 + e2) * T = e1 * T + e2 * T := Nat.add_mul _ _ _
  omega

/-- Splitting a buy in two never gets more tokens than buying at once: rounding cannot be farmed. -/
theorem split_buy_no_gain (r s e1 e2 : Nat) :
    buyOut r s e1 + buyOut (r + e1) (s + buyOut r s e1) e2 ≤ buyOut r s (e1 + e2) := by
  have hV : 0 < V0 + r := by unfold V0; omega
  have h1 : buyOut r s e1 * (V0 + r + e1) ≤ e1 * (T0 - s) := by unfold buyOut; exact Nat.div_mul_le_self _ _
  have hoT : buyOut r s e1 ≤ T0 - s := by
    unfold buyOut; apply Nat.div_le_of_le_mul; exact Nat.mul_le_mul_right _ (by omega)
  generalize buyOut r s e1 = o at h1 hoT ⊢
  have h2 : buyOut (r + e1) (s + o) e2 * (V0 + r + e1 + e2) ≤ e2 * (T0 - s - o) := by
    unfold buyOut
    have d1 : V0 + (r + e1) + e2 = V0 + r + e1 + e2 := by omega
    have d2 : T0 - (s + o) = T0 - s - o := by omega
    rw [d1, d2]; exact Nat.div_mul_le_self _ _
  generalize buyOut (r + e1) (s + o) e2 = o2 at h2 ⊢
  unfold buyOut
  have d3 : V0 + r + (e1 + e2) = V0 + r + e1 + e2 := by omega
  rw [d3]
  apply (Nat.le_div_iff_mul_le (by omega)).mpr
  exact split_core (V0 + r) (T0 - s) e1 e2 o o2 h1 hoT h2

end Sorryless.Math
