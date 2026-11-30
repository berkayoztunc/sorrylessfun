import Sorryless.Math
import Sorryless.Program

/-!
# The program's arithmetic, verified

`Sorryless.Program` works out every amount it moves and every count it writes with three functions:
`buyStep`, `sellStep` and `migrateStep`. These theorems are about those functions themselves, as
lean-svm runs them (its `SolanaM` over its machine state `SvmState`), not about a model: they take
the definitions the program is compiled from and step through them, using lean-svm's own proven
specification of the 128-bit multiply-and-divide (`mulDiv64_ok_spec`).

For each: whenever it succeeds, its results are the formulas of `Sorryless.Math` on the inputs read as
unbounded numbers (nothing overflowed or rounded otherwise), and the curve's invariant `Math.Inv`
carries over to what the instruction then writes. And the state machine: a complete curve refuses
every buy and sell, an incomplete one refuses migration, a migrated one refuses everything.

The only assumption is that the program has 32 bytes of stack below its stack pointer, as it always does.
-/

namespace Sorryless.Verify

open LeanSVM LeanSVM.Math

/-! ## Stepping through `SolanaM` (as in MidTermDev/lean-amm `LeanAmm/Verify.lean`) -/

theorem bind_ok {α β : Type} {m : SolanaM α} {f : α → SolanaM β} {s s' : SvmState} {b : β}
    (h : (m >>= f) s = .ok b s') : ∃ a s1, m s = .ok a s1 ∧ f a s1 = .ok b s' := by
  simp only [Bind.bind, SolanaM.bind] at h
  cases hm : m s with
  | ok a s1 => rw [hm] at h; exact ⟨a, s1, rfl, h⟩
  | err c s1 => rw [hm] at h; cases h

theorem require_ok {c : Bool} {e : UInt64} {s s' : SvmState} {u : Unit}
    (h : SolanaM.require c e s = .ok u s') : c = true ∧ s' = s := by
  unfold SolanaM.require at h
  by_cases hc : c = true
  · simp only [hc, ite_true, SolanaM.pure] at h
    cases h; exact ⟨hc, rfl⟩
  · simp only [hc] at h
    cases h

theorem pure_ok {α : Type} {a b : α} {s s' : SvmState} (h : (pure a : SolanaM α) s = .ok b s') :
    a = b ∧ s' = s := by
  simp only [Pure.pure, SolanaM.pure] at h
  cases h; exact ⟨rfl, rfl⟩

theorem toNat_lt (x : UInt64) : x.toNat < 18446744073709551616 := x.toNat_lt

theorem checkedAdd64_ok {a b r : UInt64} {s s' : SvmState} (h : checkedAdd64 a b s = .ok r s') :
    r.toNat = a.toNat + b.toNat ∧ s' = s := by
  unfold checkedAdd64 at h
  obtain ⟨_, s1, h1, h2⟩ := bind_ok h
  obtain ⟨hc, rfl⟩ := require_ok h1
  obtain ⟨rfl, rfl⟩ := pure_ok h2
  refine ⟨?_, rfl⟩
  have hge : (a + b).toNat ≥ a.toNat := by
    simp only [ge_iff_le, decide_eq_true_eq] at hc
    exact UInt64.le_iff_toNat_le.mp hc
  have hsum : (a + b).toNat = (a.toNat + b.toNat) % 18446744073709551616 := UInt64.toNat_add a b
  have := toNat_lt a
  have := toNat_lt b
  omega

theorem mulDiv64_ok {a b d q : UInt64} {s s' : SvmState} (hsp : 8 ≤ s.stackSp.toNat)
    (h : mulDiv64 a b d s = .ok q s') : 0 < d.toNat ∧ q.toNat = a.toNat * b.toNat / d.toNat := by
  obtain ⟨hd, hq, _, _⟩ := mulDiv64_ok_spec a b d q s s' hsp h
  exact ⟨hd, hq⟩

/-- The same, keeping track of the stack: at most 8 bytes of it are used. -/
theorem mulDiv64_ok_sp {a b d q : UInt64} {s s' : SvmState} (n : Nat) (hsp : n ≤ s.stackSp.toNat) (h8 : 8 ≤ n)
    (h : mulDiv64 a b d s = .ok q s') :
    0 < d.toNat ∧ q.toNat = a.toNat * b.toNat / d.toNat ∧ n - 8 ≤ s'.stackSp.toNat := by
  obtain ⟨hd, hq, hst, _⟩ := mulDiv64_ok_spec a b d q s s' (by omega) h
  refine ⟨hd, hq, ?_⟩
  rcases hst with h1 | h1
  · rw [h1]; omega
  · rw [h1, UInt64.toNat_sub_of_le]
    · simp; omega
    · exact UInt64.le_iff_toNat_le.mpr (by simp; omega)

theorem le_toNat {a b : UInt64} (h : a ≤ b) : a.toNat ≤ b.toNat := UInt64.le_iff_toNat_le.mp h
theorem lt_toNat {a b : UInt64} (h : a < b) : a.toNat < b.toNat := UInt64.lt_iff_toNat_lt.mp h

theorem V0_toNat : (V0 : UInt64).toNat = Math.V0 := rfl
theorem T0_toNat : (T0 : UInt64).toNat = Math.T0 := rfl
theorem TARGET_toNat : (TARGET : UInt64).toNat = Math.TARGET := rfl

/-! ## Buys -/

theorem buyStep_ok (realSol sold lamportsIn minOut : UInt64) (s s' : SvmState)
    (eff out newReal newSold : UInt64) (hsp : 32 ≤ s.stackSp.toNat)
    (h : buyStep realSol sold lamportsIn minOut s = .ok (eff, out, newReal, newSold) s') :
    eff.toNat = Math.buyEff realSol.toNat lamportsIn.toNat ∧
    out.toNat = Math.buyOut realSol.toNat sold.toNat eff.toNat ∧
    newReal.toNat = realSol.toNat + eff.toNat ∧
    newSold.toNat = sold.toNat + out.toNat ∧
    0 < eff.toNat ∧ 0 < out.toNat ∧ minOut.toNat * eff.toNat / lamportsIn.toNat ≤ out.toNat ∧
    newReal.toNat ≤ Math.TARGET ∧
    (Math.Inv realSol.toNat sold.toNat → Math.Inv newReal.toNat newSold.toNat) := by
  unfold buyStep at h
  obtain ⟨_, s1, h1, k1⟩ := bind_ok h
  obtain ⟨hlt, rfl⟩ := require_ok h1
  obtain ⟨_, s2, h2, k2⟩ := bind_ok k1
  obtain ⟨hargs, rfl⟩ := require_ok h2
  obtain ⟨vSol, s3, h3, k3⟩ := bind_ok k2
  obtain ⟨hv, rfl⟩ := checkedAdd64_ok h3
  obtain ⟨total, s4, h4, k4⟩ := bind_ok k3
  obtain ⟨ht, rfl⟩ := checkedAdd64_ok h4
  obtain ⟨o, s5, h5, k5⟩ := bind_ok k4
  obtain ⟨_, hq, hsp5⟩ := mulDiv64_ok_sp 32 hsp (by omega) h5
  obtain ⟨_, s6, h6, k6⟩ := bind_ok k5
  obtain ⟨hout, s6eq⟩ := require_ok h6
  subst s6eq
  obtain ⟨ms, s6b, h6b, k6b⟩ := bind_ok k6
  obtain ⟨_, hms, _⟩ := mulDiv64_ok_sp 24 hsp5 (by omega) h6b
  obtain ⟨_, s7, h7, k7⟩ := bind_ok k6b
  obtain ⟨hmin, rfl⟩ := require_ok h7
  obtain ⟨nr, s8, h8, k8⟩ := bind_ok k7
  obtain ⟨hnr, rfl⟩ := checkedAdd64_ok h8
  obtain ⟨ns, s9, h9, k9⟩ := bind_ok k8
  obtain ⟨hns, rfl⟩ := checkedAdd64_ok h9
  obtain ⟨hpure, rfl⟩ := pure_ok k9
  simp only [Prod.mk.injEq] at hpure
  obtain ⟨e1, e2, e3, e4⟩ := hpure
  subst e2; subst e3; subst e4
  simp only [Bool.and_eq_true, decide_eq_true_eq] at hlt hargs hout hmin
  obtain ⟨hsold, hpos⟩ := hargs
  obtain ⟨hopos, hoLt⟩ := hout
  have hltN := lt_toNat hlt
  have hsoldN := lt_toNat hsold
  have hposN := lt_toNat hpos
  rw [TARGET_toNat] at hltN
  rw [T0_toNat] at hsoldN
  simp only [UInt64.toNat_zero] at hposN
  have hroom : (TARGET - realSol).toNat = Math.TARGET - realSol.toNat := by
    rw [UInt64.toNat_sub_of_le _ _ (UInt64.le_of_lt hlt), TARGET_toNat]
  have hvt : (T0 - sold).toNat = Math.T0 - sold.toNat := by
    rw [UInt64.toNat_sub_of_le _ _ (UInt64.le_of_lt hsold), T0_toNat]
  -- the SOL taken: no more than offered, no more than fills the curve
  have heff : eff.toNat = Math.buyEff realSol.toNat lamportsIn.toNat := by
    unfold Math.buyEff
    rw [← e1]
    by_cases hle : lamportsIn ≤ TARGET - realSol
    · simp only [hle, ite_true]
      have := le_toNat hle; rw [hroom] at this; omega
    · simp only [hle, ite_false]
      have := mt UInt64.le_iff_toNat_le.mpr hle; rw [hroom] at this ⊢; omega
  have heffPos : 0 < eff.toNat := by rw [heff]; unfold Math.buyEff; omega
  have hbo : o.toNat = Math.buyOut realSol.toNat sold.toNat eff.toNat := by
    unfold Math.buyOut
    rw [hq, ht, hv, hvt, V0_toNat, e1]
  have hoLtN : o.toNat < Math.T0 - sold.toNat := by have := lt_toNat hoLt; rwa [hvt] at this
  have hoPosN : 0 < o.toNat := by have := lt_toNat hopos; simpa using this
  have hnrN : nr.toNat = realSol.toNat + eff.toNat := by rw [hnr, e1]
  have hminN : minOut.toNat * eff.toNat / lamportsIn.toNat ≤ o.toNat := by
    have := le_toNat hmin; rw [hms, e1] at this; exact this
  refine ⟨heff, hbo, hnrN, hns, heffPos, hoPosN, hminN, ?_, ?_⟩
  · rw [hnrN, heff]; exact Math.buy_within_target _ _ (by omega)
  · intro hinv
    rw [hnrN, hns, hbo]
    exact Math.buy_keeps_inv _ _ _ hinv (by rw [← hbo]; exact hoLtN)

/-- A buy the curve has room for in full pays at least the minimum asked, exactly as before. -/
theorem buyStep_full_slippage (minOut eff lamportsIn out : Nat) (hl : 0 < lamportsIn) (hfull : eff = lamportsIn)
    (h : minOut * eff / lamportsIn ≤ out) : minOut ≤ out := by
  subst hfull; rwa [Nat.mul_div_cancel _ hl] at h

/-- The last buy before the curve completes: asking for more than the room left is never an error; it
takes exactly the room, and its slippage limit is the asked price, scaled to the part it takes. -/
theorem buyStep_last_buy (realSol sold lamportsIn minOut : UInt64) (s s' : SvmState)
    (eff out newReal newSold : UInt64) (hsp : 32 ≤ s.stackSp.toNat)
    (h : buyStep realSol sold lamportsIn minOut s = .ok (eff, out, newReal, newSold) s')
    (hmore : Math.TARGET - realSol.toNat ≤ lamportsIn.toNat) :
    eff.toNat = Math.TARGET - realSol.toNat ∧ newReal.toNat = Math.TARGET ∧
    out.toNat * lamportsIn.toNat + lamportsIn.toNat > minOut.toNat * eff.toNat := by
  obtain ⟨he, _, hnr, _, _, _, hmin, _, _⟩ := buyStep_ok _ _ _ _ s s' _ _ _ _ hsp h
  have hE : eff.toNat = Math.TARGET - realSol.toNat := by rw [he]; unfold Math.buyEff; omega
  have hr : realSol.toNat ≤ Math.TARGET := by
    have := (buyStep_ok _ _ _ _ s s' _ _ _ _ hsp h).2.2.2.2.2.2.2.1; omega
  refine ⟨hE, by omega, ?_⟩
  -- (minOut·eff / l) ≤ out  ⇒  minOut·eff < (out + 1)·l
  have hl : 0 < lamportsIn.toNat := by have := (buyStep_ok _ _ _ _ s s' _ _ _ _ hsp h).2.2.2.2.1; omega
  have := (Nat.div_lt_iff_lt_mul hl).mp (Nat.lt_succ_of_le hmin)
  rw [Nat.succ_mul] at this; omega

/-- A complete curve sells nothing more. -/
theorem buyStep_complete (realSol sold lamportsIn minOut : UInt64) (s : SvmState)
    (h : TARGET ≤ realSol) : buyStep realSol sold lamportsIn minOut s = .err errComplete s := by
  have hn : (decide (realSol < TARGET)) = false := by
    simp only [decide_eq_false_iff_not]; exact fun hlt => absurd (lt_toNat hlt) (by have := le_toNat h; omega)
  unfold buyStep
  simp only [Bind.bind, SolanaM.bind, SolanaM.require, hn]
  rfl

/-! ## Sells -/

theorem sellStep_ok (realSol sold tokensIn minOut : UInt64) (s s' : SvmState)
    (gross newReal newSold : UInt64) (hsp : 32 ≤ s.stackSp.toNat)
    (h : sellStep realSol sold tokensIn minOut s = .ok (gross, newReal, newSold) s') :
    gross.toNat = Math.sellOut realSol.toNat sold.toNat tokensIn.toNat ∧
    newReal.toNat = realSol.toNat - gross.toNat ∧
    newSold.toNat = sold.toNat - tokensIn.toNat ∧
    0 < gross.toNat ∧ minOut.toNat ≤ gross.toNat ∧ gross.toNat ≤ realSol.toNat ∧
    tokensIn.toNat ≤ sold.toNat ∧
    (Math.Inv realSol.toNat sold.toNat → Math.Inv newReal.toNat newSold.toNat) := by
  unfold sellStep at h
  obtain ⟨_, s1, h1, k1⟩ := bind_ok h
  obtain ⟨hlt, rfl⟩ := require_ok h1
  obtain ⟨_, s2, h2, k2⟩ := bind_ok k1
  obtain ⟨hargs, rfl⟩ := require_ok h2
  obtain ⟨vSol, s3, h3, k3⟩ := bind_ok k2
  obtain ⟨hv, rfl⟩ := checkedAdd64_ok h3
  obtain ⟨denom, s4, h4, k4⟩ := bind_ok k3
  obtain ⟨hd, rfl⟩ := checkedAdd64_ok h4
  obtain ⟨g, s5, h5, k5⟩ := bind_ok k4
  obtain ⟨_, hq⟩ := mulDiv64_ok (by omega) h5
  obtain ⟨_, s6, h6, k6⟩ := bind_ok k5
  obtain ⟨hg, s6eq⟩ := require_ok h6
  subst s6eq
  obtain ⟨_, s7, h7, k7⟩ := bind_ok k6
  obtain ⟨hmin, rfl⟩ := require_ok h7
  obtain ⟨hpure, rfl⟩ := pure_ok k7
  simp only [Prod.mk.injEq] at hpure
  obtain ⟨e1, e2, e3⟩ := hpure
  subst e1; subst e2; subst e3
  simp only [Bool.and_eq_true, decide_eq_true_eq] at hlt hargs hg hmin
  obtain ⟨⟨hsold, hpos⟩, hle⟩ := hargs
  obtain ⟨hgpos, hgle⟩ := hg
  have hsoldN := lt_toNat hsold
  rw [T0_toNat] at hsoldN
  have hvt : (T0 - sold).toNat = Math.T0 - sold.toNat := by
    rw [UInt64.toNat_sub_of_le _ _ (UInt64.le_of_lt hsold), T0_toNat]
  have hso : g.toNat = Math.sellOut realSol.toNat sold.toNat tokensIn.toNat := by
    unfold Math.sellOut
    rw [hq, hd, hv, hvt, V0_toNat]
  have hgleN := le_toNat hgle
  have hleN := le_toNat hle
  have hnr : (realSol - g).toNat = realSol.toNat - g.toNat := UInt64.toNat_sub_of_le _ _ hgle
  have hns : (sold - tokensIn).toNat = sold.toNat - tokensIn.toNat := UInt64.toNat_sub_of_le _ _ hle
  refine ⟨hso, hnr, hns, by have := lt_toNat hgpos; simpa using this, le_toNat hmin, hgleN, hleN, ?_⟩
  intro hinv
  rw [hnr, hns, hso]
  exact Math.sell_keeps_inv _ _ _ hinv hleN

theorem sellStep_complete (realSol sold tokensIn minOut : UInt64) (s : SvmState)
    (h : TARGET ≤ realSol) : sellStep realSol sold tokensIn minOut s = .err errComplete s := by
  have hn : (decide (realSol < TARGET)) = false := by
    simp only [decide_eq_false_iff_not]; exact fun hlt => absurd (lt_toNat hlt) (by have := le_toNat h; omega)
  unfold sellStep
  simp only [Bind.bind, SolanaM.bind, SolanaM.require, hn]
  rfl

/-! ## Migration -/

theorem migrateStep_ok (realSol sold : UInt64) (s s' : SvmState) (lp : UInt64)
    (hsp : 32 ≤ s.stackSp.toNat) (h : migrateStep realSol sold s = .ok lp s') :
    realSol.toNat = Math.TARGET ∧
    lp.toNat = Math.lpTokens realSol.toNat sold.toNat ∧ 0 < lp.toNat ∧
    lp.toNat * (Math.V0 + realSol.toNat) ≤ realSol.toNat * (Math.T0 - sold.toNat) ∧
    realSol.toNat * (Math.T0 - sold.toNat) < (lp.toNat + 1) * (Math.V0 + realSol.toNat) ∧
    sold.toNat + lp.toNat < Math.T0 := by
  unfold migrateStep at h
  obtain ⟨_, s1, h1, k1⟩ := bind_ok h
  obtain ⟨heq, rfl⟩ := require_ok h1
  obtain ⟨_, s2, h2, k2⟩ := bind_ok k1
  obtain ⟨hsold, rfl⟩ := require_ok h2
  obtain ⟨vSol, s3, h3, k3⟩ := bind_ok k2
  obtain ⟨hv, rfl⟩ := checkedAdd64_ok h3
  obtain ⟨l, s4, h4, k4⟩ := bind_ok k3
  obtain ⟨_, hq⟩ := mulDiv64_ok (by omega) h4
  obtain ⟨_, s5, h5, k5⟩ := bind_ok k4
  obtain ⟨hlp, s5eq⟩ := require_ok h5
  subst s5eq
  obtain ⟨rfl, rfl⟩ := pure_ok k5
  simp only [beq_iff_eq, decide_eq_true_eq] at heq hsold hlp
  have hsoldN := lt_toNat hsold
  rw [T0_toNat] at hsoldN
  have hvt : (T0 - sold).toNat = Math.T0 - sold.toNat := by
    rw [UInt64.toNat_sub_of_le _ _ (UInt64.le_of_lt hsold), T0_toNat]
  have hl : l.toNat = Math.lpTokens realSol.toNat sold.toNat := by
    unfold Math.lpTokens; rw [hq, hv, hvt, V0_toNat]
  have hc := Math.lp_price_continuity realSol.toNat sold.toNat
  rw [← hl] at hc
  have hb := Math.total_supply_bound realSol.toNat sold.toNat hsoldN
  rw [← hl] at hb
  refine ⟨by rw [heq, TARGET_toNat], hl, by have := lt_toNat hlp; simpa using this, hc.1, hc.2, hb⟩

theorem migrateStep_incomplete (realSol sold : UInt64) (s : SvmState) (h : realSol ≠ TARGET) :
    migrateStep realSol sold s = .err errNotComplete s := by
  have hn : (realSol == TARGET) = false := by simpa using h
  unfold migrateStep
  simp only [Bind.bind, SolanaM.bind, SolanaM.require, hn]
  rfl

/-! ## The state machine -/

/-- A migrated curve is never traded or migrated again. -/
theorem requireTrading_migrated (s : SvmState) :
    requireTrading statusMigrated s = .err errMigrated s := rfl

theorem requireTrading_ok (st : UInt8) (s s' : SvmState) (h : requireTrading st s = .ok () s') :
    st = statusTrading := by
  unfold requireTrading at h
  obtain ⟨hc, _⟩ := require_ok h
  simpa using hc

end Sorryless.Verify
