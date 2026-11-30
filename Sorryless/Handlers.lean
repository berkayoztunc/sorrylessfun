import Sorryless.Verify

/-!
# Whole instructions, verified

`Sorryless.Verify` proves the arithmetic of each instruction. This file proves things about the
**instructions themselves** (`buy`, `sell`, `migrate`, `initCurve`, exactly as compiled), over
lean-svm's machine model `SvmState`, for **every** behaviour of the programs they call (the CPI
callee is an arbitrary `s.cpiHandler`):

* **What was checked.** If an instruction succeeds, then on the input it was given: the curve account
  is this program's, 128 bytes, initialized (magic), for this mint, and trading; the token program is
  Token-2022 and the system program is the system program; the user signed. Everything the
  instruction checks before it computes is read-only, so these facts are about the input as it was.
* **What was written.** The curve's real SOL and tokens sold after the instruction are exactly the
  results of `buyStep` / `sellStep` on the values the curve held before, whatever the token and system
  programs did in between (the writes come last). With `Verify.buyStep_ok` this means the stored
  state *is* `Math.buyOut` etc., and `Math.Inv` holds of it.
* **Lamports.** A sell moves exactly `gross` lamports from the curve to the seller (their sum is
  unchanged), never takes the curve below its rent, and leaves the curve's surplus over its real SOL
  unchanged. A migration moves exactly the real SOL into the curve's wrapped-SOL account, likewise.

Assumption, stated where used: the curve account's data does not wrap around the top of the 64-bit
address space (Solana's input buffer lives at 0x400000000), and two different accounts' lamport
fields do not overlap.
-/

namespace Sorryless.Handlers

open LeanSVM LeanSVM.Math LeanSVM.CPI Sorryless.Verify

/-! ## Facts about memory -/

/-- The 32-byte key at `p` is the one at `q`. -/
def KeyEq (s : SvmState) (p q : Ptr) : Prop :=
  s.readU64 p = s.readU64 q ∧ s.readU64 (p + 8) = s.readU64 (q + 8) ∧
  s.readU64 (p + 16) = s.readU64 (q + 16) ∧ s.readU64 (p + 24) = s.readU64 (q + 24)

/-- The 32-byte key at `p` is `w0 w1 w2 w3`. -/
def KeyIs (s : SvmState) (p : Ptr) (w0 w1 w2 w3 : UInt64) : Prop :=
  s.readU64 p = w0 ∧ s.readU64 (p + 8) = w1 ∧ s.readU64 (p + 16) = w2 ∧ s.readU64 (p + 24) = w3

/-- A curve account of this program's, for `mint`, as `checkCurve` checks it. -/
def CurveOk (s : SvmState) (curve mint : AccountView) (progId : Ptr) : Prop :=
  s.readU8 (curve + 2) ≠ 0 ∧
  KeyEq s (AccountView.ownerPtr curve) progId ∧
  s.readU64 (curve + 80) = curveSize ∧
  s.readU64 (AccountView.dataPtr curve + offMagic) = magic ∧
  KeyEq s (AccountView.dataPtr curve + offMint) (AccountView.keyPtr mint)

/-! ## Read-only steps -/

theorem rawLoadU8_ok {p : Ptr} {s s' : SvmState} {v : UInt8} (h : rawLoadU8 p s = .ok v s') :
    v = s.readU8 p ∧ s' = s := by
  unfold rawLoadU8 at h; cases h; exact ⟨rfl, rfl⟩

theorem rawLoadU64_ok {p : Ptr} {s s' : SvmState} {v : UInt64} (h : rawLoadU64 p s = .ok v s') :
    v = s.readU64 p ∧ s' = s := by
  unfold rawLoadU64 at h; cases h; exact ⟨rfl, rfl⟩

theorem rawStoreU64_ok {p v : UInt64} {s s' : SvmState} {u : Unit} (h : rawStoreU64 p v s = .ok u s') :
    s' = s.writeU64 p v := by
  unfold rawStoreU64 at h; cases h; rfl

theorem rawStoreU8_ok {p : UInt64} {v : UInt8} {s s' : SvmState} {u : Unit} (h : rawStoreU8 p v s = .ok u s') :
    s' = s.writeU8 p v := by
  unfold rawStoreU8 at h; cases h; rfl

theorem log64_ok {a b c d e : UInt64} {s s' : SvmState} {u : Unit} (h : log64 a b c d e s = .ok u s') :
    s'.mem = s.mem := by
  unfold log64 sysLog64 at h; cases h; rfl

theorem readU64_of_mem {s t : SvmState} (h : t.mem = s.mem) (a : UInt64) : t.readU64 a = s.readU64 a := by
  unfold SvmState.readU64 SvmState.readU32; rw [h]

theorem isSigner_ok {acc : AccountView} {s s' : SvmState} {b : Bool}
    (h : AccountView.isSigner acc s = .ok b s') : b = (s.readU8 (acc + 1) != 0) ∧ s' = s := by
  unfold AccountView.isSigner at h
  obtain ⟨v, s1, h1, h2⟩ := bind_ok h
  obtain ⟨rfl, rfl⟩ := rawLoadU8_ok h1
  obtain ⟨rfl, rfl⟩ := pure_ok h2
  exact ⟨rfl, rfl⟩

theorem isWritable_ok {acc : AccountView} {s s' : SvmState} {b : Bool}
    (h : AccountView.isWritable acc s = .ok b s') : b = (s.readU8 (acc + 2) != 0) ∧ s' = s := by
  unfold AccountView.isWritable at h
  obtain ⟨v, s1, h1, h2⟩ := bind_ok h
  obtain ⟨rfl, rfl⟩ := rawLoadU8_ok h1
  obtain ⟨rfl, rfl⟩ := pure_ok h2
  exact ⟨rfl, rfl⟩

theorem requireNonDup_ok {acc : AccountView} {e : UInt64} {s s' : SvmState} {u : Unit}
    (h : AccountView.requireNonDup acc e s = .ok u s') : s' = s :=
  ((AccountView.requireNonDup_ok_iff acc e s s').mp h).2

theorem nextCursor_ok {acc : AccountView} {s s' : SvmState} {v : Ptr}
    (h : AccountView.nextCursor acc s = .ok v s') : s' = s := by
  rw [AccountView.nextCursor_exact] at h; cases h; rfl

theorem nextDistinct_ok {acc : AccountView} {s s' : SvmState} {v : Ptr}
    (h : nextDistinct acc s = .ok v s') : s' = s := by
  unfold nextDistinct at h
  obtain ⟨n, s1, h1, h2⟩ := bind_ok h
  have := nextCursor_ok h1; subst this
  obtain ⟨_, s2, h3, h4⟩ := bind_ok h2
  have := requireNonDup_ok h3; subst this
  exact (pure_ok h4).2

theorem pubkeyEq_ok {p q : Ptr} {s s' : SvmState} {b : Bool} (h : pubkeyEq p q s = .ok b s') :
    s' = s ∧ (b = true → KeyEq s p q) := by
  unfold pubkeyEq at h
  simp only [Bind.bind, SolanaM.bind, rawLoadU64, Pure.pure] at h
  unfold KeyEq
  split at h
  · simp only [SolanaM.pure] at h; cases h; exact ⟨rfl, by simp⟩
  · rename_i h0
    simp only [SolanaM.bind, rawLoadU64] at h
    split at h
    · simp only [SolanaM.pure] at h; cases h; exact ⟨rfl, by simp⟩
    · rename_i h1
      simp only [SolanaM.bind, rawLoadU64] at h
      split at h
      · simp only [SolanaM.pure] at h; cases h; exact ⟨rfl, by simp⟩
      · rename_i h2
        simp only [SolanaM.bind, rawLoadU64, SolanaM.pure] at h
        cases h
        refine ⟨rfl, fun hb => ?_⟩
        simp only [bne_iff_ne, ne_eq, Decidable.not_not] at h0 h1 h2
        simp only [beq_iff_eq] at hb
        exact ⟨h0, h1, h2, hb⟩

theorem requireKey_ok {acc : AccountView} {w0 w1 w2 w3 : UInt64} {s s' : SvmState} {u : Unit}
    (h : requireKey acc w0 w1 w2 w3 s = .ok u s') : s' = s ∧ KeyIs s (AccountView.keyPtr acc) w0 w1 w2 w3 := by
  unfold requireKey at h
  simp only [Bind.bind, SolanaM.bind, loadU64, rawLoadU64] at h
  obtain ⟨hc, rfl⟩ := require_ok h
  simp only [Bool.and_eq_true, beq_iff_eq] at hc
  obtain ⟨⟨⟨h0, h1⟩, h2⟩, h3⟩ := hc
  refine ⟨rfl, ?_, h1, h2, h3⟩
  have : AccountView.keyPtr acc + 0 = AccountView.keyPtr acc := by bv_decide
  rw [this] at h0; exact h0

theorem checkSystemProg_ok {acc : AccountView} {s s' : SvmState} {u : Unit}
    (h : checkSystemProg acc s = .ok u s') : s' = s ∧ KeyIs s (AccountView.keyPtr acc) 0 0 0 0 := by
  obtain ⟨rfl, h0, h1, h2, h3⟩ := checkSystemProg_sound acc s s' h
  have : AccountView.keyPtr acc + 0 = AccountView.keyPtr acc := by bv_decide
  rw [this] at h0
  exact ⟨rfl, h0, h1, h2, h3⟩

theorem checkCurve_ok {curve mint : AccountView} {progId : Ptr} {s s' : SvmState} {u : Unit}
    (h : checkCurve curve mint progId s = .ok u s') : s' = s ∧ CurveOk s curve mint progId := by
  unfold checkCurve at h
  obtain ⟨w, s1, h1, k1⟩ := bind_ok h
  obtain ⟨rfl, rfl⟩ := isWritable_ok h1
  obtain ⟨_, s2, h2, k2⟩ := bind_ok k1
  obtain ⟨hw, rfl⟩ := require_ok h2
  obtain ⟨b, s3, h3, k3⟩ := bind_ok k2
  obtain ⟨rfl, hown⟩ := pubkeyEq_ok h3
  obtain ⟨_, s4, h4, k4⟩ := bind_ok k3
  obtain ⟨hb, rfl⟩ := require_ok h4
  obtain ⟨len, s5, h5, k5⟩ := bind_ok k4
  obtain ⟨rfl, rfl⟩ := rawLoadU64_ok h5
  obtain ⟨_, s6, h6, k6⟩ := bind_ok k5
  obtain ⟨hlen, rfl⟩ := require_ok h6
  obtain ⟨mg, s7, h7, k7⟩ := bind_ok k6
  obtain ⟨rfl, rfl⟩ := rawLoadU64_ok h7
  obtain ⟨_, s8, h8, k8⟩ := bind_ok k7
  obtain ⟨hmg, rfl⟩ := require_ok h8
  obtain ⟨b2, s9, h9, k9⟩ := bind_ok k8
  obtain ⟨rfl, hmint⟩ := pubkeyEq_ok h9
  obtain ⟨hb2, rfl⟩ := require_ok k9
  simp only [bne_iff_ne, ne_eq, beq_iff_eq] at hw hlen hmg
  exact ⟨rfl, hw, hown hb, hlen, hmg, hmint hb2⟩

theorem requireTrading_ok' {st : UInt8} {s s' : SvmState} {u : Unit}
    (h : requireTrading st s = .ok u s') : st = statusTrading ∧ s' = s := by
  unfold requireTrading at h
  obtain ⟨hc, rfl⟩ := require_ok h
  simpa using hc

/-! ## Memory after the final writes -/

theorem read_after_two_writes (s : SvmState) (d v1 v2 : UInt64) (hd : d.toNat + 96 < 2 ^ 64) :
    ((s.writeU64 (d + 80) v1).writeU64 (d + 88) v2).readU64 (d + 80) = v1 ∧
    ((s.writeU64 (d + 80) v1).writeU64 (d + 88) v2).readU64 (d + 88) = v2 := by
  have h80 : (d + 80).toNat = d.toNat + 80 := by rw [UInt64.toNat_add]; (try simp); (try omega)
  have h88 : (d + 88).toNat = d.toNat + 88 := by rw [UInt64.toNat_add]; (try simp); (try omega)
  have hle : d + 80 + 8 ≤ d + 88 := UInt64.le_iff_toNat_le.mpr (by rw [UInt64.toNat_add, h80]; (try simp); (try omega))
  have ha : d + 88 ≤ 0xFFFFFFFFFFFFFFF7 := UInt64.le_iff_toNat_le.mpr (by rw [h88]; (try simp); (try omega))
  have hb : d + 80 ≤ 0xFFFFFFFFFFFFFFF7 := UInt64.le_iff_toNat_le.mpr (by rw [h80]; (try simp); (try omega))
  refine ⟨?_, SvmState.readU64_writeU64_same _ _ _⟩
  rw [SvmState.readU64_writeU64_disjoint _ _ _ _ (Or.inr hle) ha hb]
  exact SvmState.readU64_writeU64_same _ _ _

/-! ## Buy -/

/-- **A successful buy**: it checked the curve (this program's, initialized, for this mint, trading),
Token-2022, the system program and the buyer's signature, on the input as given; and the curve's real
SOL and tokens sold after it are exactly `buyStep` of the values the curve held before, whatever the
system and token programs did in between. -/
theorem buy_ok (a0 : AccountView) (progId ixPtr ixLen : UInt64) (s s' : SvmState)
    (h : buy a0 progId ixPtr ixLen s = .ok () s') :
    ∃ curve mint t22 sysProg : AccountView,
      s.readU8 (a0 + 1) ≠ 0 ∧
      CurveOk s curve mint progId ∧
      s.readU8 (AccountView.dataPtr curve + offStatus) = statusTrading ∧
      KeyIs s (AccountView.keyPtr t22) TOKEN_2022_W0 TOKEN_2022_W1 TOKEN_2022_W2 TOKEN_2022_W3 ∧
      KeyIs s (AccountView.keyPtr sysProg) 0 0 0 0 ∧
      ∃ eff out newReal newSold sB,
        buyStep (s.readU64 (AccountView.dataPtr curve + offReal)) (s.readU64 (AccountView.dataPtr curve + offSold))
          (s.readU64 (ixPtr + 1)) (s.readU64 (ixPtr + 9)) s = .ok (eff, out, newReal, newSold) sB ∧
        ((AccountView.dataPtr curve).toNat + 96 < 2 ^ 64 →
          s'.readU64 (AccountView.dataPtr curve + offReal) = newReal ∧
          s'.readU64 (AccountView.dataPtr curve + offSold) = newSold) := by
  unfold buy at h
  obtain ⟨_, s1, h1, k1⟩ := bind_ok h
  obtain ⟨_, rfl⟩ := require_ok h1
  obtain ⟨_, s2, h2, k2⟩ := bind_ok k1
  have := requireNonDup_ok h2; subst this
  obtain ⟨curve, s3, h3, k3⟩ := bind_ok k2
  have := nextDistinct_ok h3; subst this
  obtain ⟨mint, s4, h4, k4⟩ := bind_ok k3
  have := nextDistinct_ok h4; subst this
  obtain ⟨ata, s5, h5, k5⟩ := bind_ok k4
  have := nextDistinct_ok h5; subst this
  obtain ⟨t22, s6, h6, k6⟩ := bind_ok k5
  have := nextDistinct_ok h6; subst this
  obtain ⟨sysProg, s7, h7, k7⟩ := bind_ok k6
  have := nextDistinct_ok h7; subst this
  obtain ⟨sg, s8, h8, k8⟩ := bind_ok k7
  obtain ⟨rfl, rfl⟩ := isSigner_ok h8
  obtain ⟨_, s9, h9, k9⟩ := bind_ok k8
  obtain ⟨hsg, rfl⟩ := require_ok h9
  obtain ⟨wr, s10, h10, k10⟩ := bind_ok k9
  obtain ⟨rfl, rfl⟩ := isWritable_ok h10
  obtain ⟨_, s11, h11, k11⟩ := bind_ok k10
  obtain ⟨_, rfl⟩ := require_ok h11
  obtain ⟨_, s12, h12, k12⟩ := bind_ok k11
  obtain ⟨rfl, hcurve⟩ := checkCurve_ok h12
  obtain ⟨_, s13, h13, k13⟩ := bind_ok k12
  obtain ⟨rfl, ht22⟩ := requireKey_ok h13
  obtain ⟨_, s14, h14, k14⟩ := bind_ok k13
  obtain ⟨rfl, hsys⟩ := checkSystemProg_ok h14
  obtain ⟨st, s15, h15, k15⟩ := bind_ok k14
  obtain ⟨rfl, rfl⟩ := rawLoadU8_ok h15
  obtain ⟨_, s16, h16, k16⟩ := bind_ok k15
  obtain ⟨hst, rfl⟩ := requireTrading_ok' h16
  obtain ⟨li, s17, h17, k17⟩ := bind_ok k16
  obtain ⟨rfl, rfl⟩ := rawLoadU64_ok h17
  obtain ⟨mo, s18, h18, k18⟩ := bind_ok k17
  obtain ⟨rfl, rfl⟩ := rawLoadU64_ok h18
  obtain ⟨rs, s19, h19, k19⟩ := bind_ok k18
  obtain ⟨rfl, rfl⟩ := rawLoadU64_ok h19
  obtain ⟨sd, s20, h20, k20⟩ := bind_ok k19
  obtain ⟨rfl, rfl⟩ := rawLoadU64_ok h20
  obtain ⟨⟨eff, out, nr, ns⟩, sB, hB, kB⟩ := bind_ok k20
  -- everything after the arithmetic: two CPIs, then the writes
  obtain ⟨_, s21, h21, k21⟩ := bind_ok kB
  obtain ⟨_, s22, h22, k22⟩ := bind_ok k21
  obtain ⟨_, s23, h23, k23⟩ := bind_ok k22
  obtain ⟨_, s24, h24, k24⟩ := bind_ok k23
  have e24 := rawStoreU64_ok h24
  obtain ⟨_, s25, h25, k25⟩ := bind_ok k24
  have e25 := rawStoreU64_ok h25
  have e26 := log64_ok k25
  simp only [bne_iff_ne, ne_eq] at hsg
  refine ⟨curve, mint, t22, sysProg, hsg, hcurve, hst, ht22, hsys, eff, out, nr, ns, sB, hB, fun hd => ?_⟩
  rw [readU64_of_mem e26, readU64_of_mem e26, e25, e24]
  exact read_after_two_writes s23 _ nr ns hd

/-! ## More reading and writing -/

theorem toNat_add_lt {a b : UInt64} (h : a.toNat + b.toNat < 2 ^ 64) : (a + b).toNat = a.toNat + b.toNat := by
  rw [UInt64.toNat_add]; exact Nat.mod_eq_of_lt h

theorem rawLoadU32_ok {p : Ptr} {s s' : SvmState} {v : UInt32} (h : rawLoadU32 p s = .ok v s') :
    v = s.readU32 p ∧ s' = s := by
  unfold rawLoadU32 at h; cases h; exact ⟨rfl, rfl⟩

theorem checkedSub64_ok {a b r e : UInt64} {s s' : SvmState} (h : checkedSub64 a b e s = .ok r s') :
    b.toNat ≤ a.toNat ∧ r.toNat = a.toNat - b.toNat ∧ s' = s := by
  unfold checkedSub64 at h
  obtain ⟨_, s1, h1, h2⟩ := bind_ok h
  obtain ⟨hc, rfl⟩ := require_ok h1
  obtain ⟨rfl, rfl⟩ := pure_ok h2
  simp only [ge_iff_le, decide_eq_true_eq] at hc
  exact ⟨le_toNat hc, UInt64.toNat_sub_of_le _ _ hc, rfl⟩

/-- Reading 8 bytes depends only on those 8 bytes. -/
theorem readU64_congr (s t : SvmState) (a : UInt64) (ha : a.toNat + 8 < 2 ^ 64)
    (h : ∀ x : UInt64, a.toNat ≤ x.toNat → x.toNat < a.toNat + 8 → t.mem x = s.mem x) :
    t.readU64 a = s.readU64 a := by
  have g : ∀ k : UInt64, k.toNat < 8 → t.mem (a + k) = s.mem (a + k) := fun k hk =>
    h _ (by rw [toNat_add_lt (by omega)]; omega) (by rw [toNat_add_lt (by omega)]; omega)
  unfold SvmState.readU64 SvmState.readU32
  have p41 : a + 4 + 1 = a + 5 := by bv_decide
  have p42 : a + 4 + 2 = a + 6 := by bv_decide
  have p43 : a + 4 + 3 = a + 7 := by bv_decide
  have p0 : t.mem a = s.mem a := by have := g 0 (by decide); rwa [show a + 0 = a by bv_decide] at this
  simp only [p41, p42, p43, p0, g 1 (by decide), g 2 (by decide), g 3 (by decide), g 4 (by decide),
    g 5 (by decide), g 6 (by decide), g 7 (by decide)]

theorem readU64_write_other (s : SvmState) (x y v : UInt64) (hx : x.toNat + 8 < 2 ^ 64)
    (hy : y.toNat + 8 < 2 ^ 64) (hd : x.toNat + 8 ≤ y.toNat ∨ y.toNat + 8 ≤ x.toNat) :
    (s.writeU64 y v).readU64 x = s.readU64 x :=
  readU64_congr _ _ x hx (fun z h1 h2 => mem_writeU64_outside_nat s y z v hy (by omega))

theorem mem_writeU8_other (s : SvmState) (x y : UInt64) (v : UInt8) (h : x.toNat ≠ y.toNat) :
    (s.writeU8 y v).mem x = s.mem x := by
  unfold SvmState.writeU8
  have : (x == y) = false := by
    rw [beq_eq_false_iff_ne]; intro e; exact h (by rw [e])
  simp [this]

theorem mem_writeU8_same (s : SvmState) (y : UInt64) (v : UInt8) : (s.writeU8 y v).mem y = v := by
  unfold SvmState.writeU8; simp

theorem readU64_write8_other (s : SvmState) (x y : UInt64) (v : UInt8) (hx : x.toNat + 8 < 2 ^ 64)
    (hd : y.toNat < x.toNat ∨ x.toNat + 8 ≤ y.toNat) : (s.writeU8 y v).readU64 x = s.readU64 x :=
  readU64_congr _ _ x hx (fun z h1 h2 => mem_writeU8_other s z y v (by omega))

/-! ## Buy, in numbers -/

/-- A successful buy leaves the curve's stored state exactly `Math`'s: real SOL `r + buyEff`, tokens
sold `s + buyOut`, never past `TARGET`, slippage respected, and the invariant `Math.Inv` carried over
from the curve's state before. -/
theorem buy_ok_math (a0 : AccountView) (progId ixPtr ixLen : UInt64) (s s' : SvmState)
    (hsp : 32 ≤ s.stackSp.toNat) (h : buy a0 progId ixPtr ixLen s = .ok () s') :
    ∃ curve mint : AccountView, CurveOk s curve mint progId ∧
      let r := (s.readU64 (AccountView.dataPtr curve + offReal)).toNat
      let sd := (s.readU64 (AccountView.dataPtr curve + offSold)).toNat
      let paid := Math.buyEff r (s.readU64 (ixPtr + 1)).toNat
      0 < paid ∧ (s.readU64 (ixPtr + 9)).toNat * paid / (s.readU64 (ixPtr + 1)).toNat ≤ Math.buyOut r sd paid ∧
      r + paid ≤ Math.TARGET ∧
      ((AccountView.dataPtr curve).toNat + 96 < 2 ^ 64 →
        (s'.readU64 (AccountView.dataPtr curve + offReal)).toNat = r + paid ∧
        (s'.readU64 (AccountView.dataPtr curve + offSold)).toNat = sd + Math.buyOut r sd paid ∧
        (Math.Inv r sd → Math.Inv (r + paid) (sd + Math.buyOut r sd paid))) := by
  obtain ⟨curve, mint, _, _, _, hc, _, _, _, eff, out, nr, ns, sB, hB, hw⟩ := buy_ok a0 progId ixPtr ixLen s s' h
  obtain ⟨he, ho, hnr, hns, hep, _, hmin, htgt, hinv⟩ := buyStep_ok _ _ _ _ s sB eff out nr ns hsp hB
  refine ⟨curve, mint, hc, ?_⟩
  simp only
  rw [← he, ← ho]
  refine ⟨hep, hmin, by rw [← hnr]; exact htgt, fun hd => ?_⟩
  obtain ⟨w1, w2⟩ := hw hd
  rw [w1, w2, hnr, hns]
  refine ⟨rfl, rfl, fun hi => ?_⟩
  have := hinv hi; rwa [hnr, hns] at this

/-! ## Sell -/

theorem moveLamports_ok {f t a nf nt : UInt64} {s s' : SvmState}
    (h : moveLamports f t a s = .ok (nf, nt) s') :
    a.toNat ≤ f.toNat ∧ nf.toNat = f.toNat - a.toNat ∧ nt.toNat = t.toNat + a.toNat ∧
    nf.toNat + nt.toNat = f.toNat + t.toNat ∧ rentCurve.toNat ≤ nf.toNat ∧ s' = s := by
  unfold moveLamports at h
  obtain ⟨x, s1, h1, k1⟩ := bind_ok h
  obtain ⟨hle, hx, rfl⟩ := checkedSub64_ok h1
  obtain ⟨_, s2, h2, k2⟩ := bind_ok k1
  obtain ⟨hr, rfl⟩ := require_ok h2
  obtain ⟨y, s3, h3, k3⟩ := bind_ok k2
  obtain ⟨hy, rfl⟩ := checkedAdd64_ok h3
  obtain ⟨hp, rfl⟩ := pure_ok k3
  simp only [Prod.mk.injEq] at hp
  obtain ⟨rfl, rfl⟩ := hp
  simp only [ge_iff_le, decide_eq_true_eq] at hr
  have := le_toNat hr
  refine ⟨hle, hx, hy, by omega, this, rfl⟩

/-- **A successful sell**: it checked the curve, Token-2022 and the seller's signature on the input;
the curve's stored state after it is `sellStep` of the state before; and the lamports: the curve and
the seller end with exactly the balances `moveLamports` worked out from what they held after the burn
(`gross` moved, the sum unchanged, the curve never below its rent). Assumed: the seller's entry comes
before the curve's in the input (as the runtime lays them out) and nothing wraps the address space. -/
theorem sell_ok (a0 : AccountView) (progId ixPtr ixLen : UInt64) (s s' : SvmState)
    (h : sell a0 progId ixPtr ixLen s = .ok () s') :
    ∃ curve mint t22 : AccountView,
      s.readU8 (a0 + 1) ≠ 0 ∧ s.readU8 (a0 + 2) ≠ 0 ∧
      CurveOk s curve mint progId ∧
      s.readU8 (AccountView.dataPtr curve + offStatus) = statusTrading ∧
      KeyIs s (AccountView.keyPtr t22) TOKEN_2022_W0 TOKEN_2022_W1 TOKEN_2022_W2 TOKEN_2022_W3 ∧
      ∃ gross newReal newSold sS curveLam sellerLam newCurveLam newSellerLam sM sM',
        sellStep (s.readU64 (AccountView.dataPtr curve + offReal)) (s.readU64 (AccountView.dataPtr curve + offSold))
          (s.readU64 (ixPtr + 1)) (s.readU64 (ixPtr + 9)) s = .ok (gross, newReal, newSold) sS ∧
        moveLamports curveLam sellerLam gross sM = .ok (newCurveLam, newSellerLam) sM' ∧
        (a0.toNat + 80 ≤ curve.toNat → curve.toNat + 256 < 2 ^ 64 →
          s'.readU64 (AccountView.dataPtr curve + offReal) = newReal ∧
          s'.readU64 (AccountView.dataPtr curve + offSold) = newSold ∧
          s'.readU64 (curve + ABI.accLamportsOffset) = newCurveLam ∧
          s'.readU64 (a0 + ABI.accLamportsOffset) = newSellerLam) := by
  unfold sell at h
  obtain ⟨_, s1, h1, k1⟩ := bind_ok h
  obtain ⟨_, rfl⟩ := require_ok h1
  obtain ⟨_, s2, h2, k2⟩ := bind_ok k1
  have := requireNonDup_ok h2; subst this
  obtain ⟨curve, s3, h3, k3⟩ := bind_ok k2
  have := nextDistinct_ok h3; subst this
  obtain ⟨mint, s4, h4, k4⟩ := bind_ok k3
  have := nextDistinct_ok h4; subst this
  obtain ⟨ata, s5, h5, k5⟩ := bind_ok k4
  have := nextDistinct_ok h5; subst this
  obtain ⟨t22, s6, h6, k6⟩ := bind_ok k5
  have := nextDistinct_ok h6; subst this
  obtain ⟨sg, s8, h8, k8⟩ := bind_ok k6
  obtain ⟨rfl, rfl⟩ := isSigner_ok h8
  obtain ⟨_, s9, h9, k9⟩ := bind_ok k8
  obtain ⟨hsg, rfl⟩ := require_ok h9
  obtain ⟨wr, s10, h10, k10⟩ := bind_ok k9
  obtain ⟨rfl, rfl⟩ := isWritable_ok h10
  obtain ⟨_, s11, h11, k11⟩ := bind_ok k10
  obtain ⟨hwr, rfl⟩ := require_ok h11
  obtain ⟨_, s12, h12, k12⟩ := bind_ok k11
  obtain ⟨rfl, hcurve⟩ := checkCurve_ok h12
  obtain ⟨_, s13, h13, k13⟩ := bind_ok k12
  obtain ⟨rfl, ht22⟩ := requireKey_ok h13
  obtain ⟨st, s15, h15, k15⟩ := bind_ok k13
  obtain ⟨rfl, rfl⟩ := rawLoadU8_ok h15
  obtain ⟨_, s16, h16, k16⟩ := bind_ok k15
  obtain ⟨hst, rfl⟩ := requireTrading_ok' h16
  obtain ⟨ti, s17, h17, k17⟩ := bind_ok k16
  obtain ⟨rfl, rfl⟩ := rawLoadU64_ok h17
  obtain ⟨mo, s18, h18, k18⟩ := bind_ok k17
  obtain ⟨rfl, rfl⟩ := rawLoadU64_ok h18
  obtain ⟨rs, s19, h19, k19⟩ := bind_ok k18
  obtain ⟨rfl, rfl⟩ := rawLoadU64_ok h19
  obtain ⟨sd, s20, h20, k20⟩ := bind_ok k19
  obtain ⟨rfl, rfl⟩ := rawLoadU64_ok h20
  obtain ⟨⟨gross, nr, ns⟩, sS, hS, kS⟩ := bind_ok k20
  -- the burn, then the two balances read, then the move
  obtain ⟨_, sX, hX, kX⟩ := bind_ok kS
  obtain ⟨cl, sY, hY, kY⟩ := bind_ok kX
  obtain ⟨rfl, rfl⟩ := rawLoadU64_ok hY
  obtain ⟨sl, sZ, hZ, kZ⟩ := bind_ok kY
  obtain ⟨rfl, rfl⟩ := rawLoadU64_ok hZ
  obtain ⟨⟨ncl, nsl⟩, sM, hM, kM⟩ := bind_ok kZ
  have hMs := (moveLamports_ok hM).2.2.2.2.2; subst hMs
  obtain ⟨_, w1, e1, k21⟩ := bind_ok kM
  have e1 := rawStoreU64_ok e1
  obtain ⟨_, w2, e2, k22⟩ := bind_ok k21
  have e2 := rawStoreU64_ok e2
  obtain ⟨_, w3, e3, k23⟩ := bind_ok k22
  have e3 := rawStoreU64_ok e3
  obtain ⟨_, w4, e4, k24⟩ := bind_ok k23
  have e4 := rawStoreU64_ok e4
  have e5 := log64_ok k24
  simp only [bne_iff_ne, ne_eq] at hsg hwr
  refine ⟨curve, mint, t22, hsg, hwr, hcurve, hst, ht22, gross, nr, ns, sS, _, _, ncl, nsl, _, _, hS, hM,
    fun hsc hcb => ?_⟩
  have hR : (AccountView.dataPtr curve + offReal).toNat = curve.toNat + 168 := by
    simp only [AccountView.dataPtr, ABI.accDataOffset, offReal]; rw [toNat_add_lt, toNat_add_lt] <;> simp <;> omega
  have hD : (AccountView.dataPtr curve + offSold).toNat = curve.toNat + 176 := by
    simp only [AccountView.dataPtr, ABI.accDataOffset, offSold]; rw [toNat_add_lt, toNat_add_lt] <;> simp <;> omega
  have h72 : ABI.accLamportsOffset.toNat = 72 := rfl
  have hC : (curve + ABI.accLamportsOffset).toNat = curve.toNat + 72 := by
    rw [toNat_add_lt (by rw [h72]; omega), h72]
  have hA : (a0 + ABI.accLamportsOffset).toNat = a0.toNat + 72 := by
    rw [toNat_add_lt (by rw [h72]; omega), h72]
  simp only [readU64_of_mem e5]
  subst e1 e2 e3 e4
  refine ⟨?_, SvmState.readU64_writeU64_same _ _ _, ?_, ?_⟩
  · rw [readU64_write_other _ _ _ _ (by omega) (by omega) (by omega)]
    exact SvmState.readU64_writeU64_same _ _ _
  · rw [readU64_write_other _ _ _ _ (by omega) (by omega) (by omega),
        readU64_write_other _ _ _ _ (by omega) (by omega) (by omega),
        readU64_write_other _ _ _ _ (by omega) (by omega) (by omega)]
    exact SvmState.readU64_writeU64_same _ _ _
  · rw [readU64_write_other _ _ _ _ (by omega) (by omega) (by omega),
        readU64_write_other _ _ _ _ (by omega) (by omega) (by omega)]
    exact SvmState.readU64_writeU64_same _ _ _

/-- A successful sell, in numbers: the seller is paid `Math.sellOut`, which never exceeds the curve's
real SOL; the curve's stored state is `Math`'s; the lamports moved are exactly that payment, the
curve's and seller's balances summing as before; and the curve's surplus over its real SOL is
unchanged (`newCurveLam + realSol = curveLam + newReal`). -/
theorem sell_ok_math (a0 : AccountView) (progId ixPtr ixLen : UInt64) (s s' : SvmState)
    (hsp : 32 ≤ s.stackSp.toNat) (h : sell a0 progId ixPtr ixLen s = .ok () s') :
    ∃ curve mint : AccountView, CurveOk s curve mint progId ∧
      let r := (s.readU64 (AccountView.dataPtr curve + offReal)).toNat
      let sd := (s.readU64 (AccountView.dataPtr curve + offSold)).toNat
      let t := (s.readU64 (ixPtr + 1)).toNat
      t ≤ sd ∧ Math.sellOut r sd t ≤ r ∧ (s.readU64 (ixPtr + 9)).toNat ≤ Math.sellOut r sd t ∧
      ∃ curveLam sellerLam newCurveLam newSellerLam : Nat,
        newCurveLam = curveLam - Math.sellOut r sd t ∧ newSellerLam = sellerLam + Math.sellOut r sd t ∧
        newCurveLam + newSellerLam = curveLam + sellerLam ∧ rentCurve.toNat ≤ newCurveLam ∧
        newCurveLam + r = curveLam + (r - Math.sellOut r sd t) ∧
        (a0.toNat + 80 ≤ curve.toNat → curve.toNat + 256 < 2 ^ 64 →
          (s'.readU64 (AccountView.dataPtr curve + offReal)).toNat = r - Math.sellOut r sd t ∧
          (s'.readU64 (AccountView.dataPtr curve + offSold)).toNat = sd - t ∧
          (s'.readU64 (curve + ABI.accLamportsOffset)).toNat = newCurveLam ∧
          (s'.readU64 (a0 + ABI.accLamportsOffset)).toNat = newSellerLam ∧
          (Math.Inv r sd → Math.Inv (r - Math.sellOut r sd t) (sd - t))) := by
  obtain ⟨curve, mint, _, _, _, hc, _, _, gross, nr, ns, sS, cl, sl, ncl, nsl, sM, sM', hS, hM, hw⟩ :=
    sell_ok a0 progId ixPtr ixLen s s' h
  obtain ⟨hg, hnr, hns, _, hmin, hle, htle, hinv⟩ := sellStep_ok _ _ _ _ s sS gross nr ns hsp hS
  obtain ⟨hmv, hnc, hnsl, hsum, hrent, _⟩ := moveLamports_ok hM
  refine ⟨curve, mint, hc, ?_⟩
  simp only
  rw [← hg]
  refine ⟨htle, hle, hmin, cl.toNat, sl.toNat, ncl.toNat, nsl.toNat, hnc, hnsl, hsum, hrent, by omega,
    fun h1 h2 => ?_⟩
  obtain ⟨w1, w2, w3, w4⟩ := hw h1 h2
  rw [w1, w2, w3, w4, hnr, hns]
  refine ⟨rfl, rfl, rfl, rfl, fun hi => ?_⟩
  have := hinv hi; rwa [hnr, hns] at this

/-! ## Migrate -/

/-- A token account owned by `tokProg`, for `mint`, belonging to `owner`, as `checkTokenAccount`
checks it. -/
def TokenAccountOk (s : SvmState) (acc tokProg mint owner : AccountView) : Prop :=
  KeyEq s (AccountView.ownerPtr acc) (AccountView.keyPtr tokProg) ∧ 165 ≤ (s.readU64 (acc + 80)).toNat ∧
  KeyEq s (AccountView.dataPtr acc) (AccountView.keyPtr mint) ∧
  KeyEq s (AccountView.dataPtr acc + 32) (AccountView.keyPtr owner)

theorem checkTokenAccount_ok {acc tp mint owner : AccountView} {s s' : SvmState} {u : Unit}
    (h : checkTokenAccount acc tp mint owner s = .ok u s') : s' = s ∧ TokenAccountOk s acc tp mint owner := by
  unfold checkTokenAccount at h
  obtain ⟨b, s1, h1, k1⟩ := bind_ok h
  obtain ⟨rfl, ho⟩ := pubkeyEq_ok h1
  obtain ⟨_, s2, h2, k2⟩ := bind_ok k1
  obtain ⟨hb, rfl⟩ := require_ok h2
  obtain ⟨len, s3, h3, k3⟩ := bind_ok k2
  obtain ⟨rfl, rfl⟩ := rawLoadU64_ok h3
  obtain ⟨_, s4, h4, k4⟩ := bind_ok k3
  obtain ⟨hl, rfl⟩ := require_ok h4
  obtain ⟨b2, s5, h5, k5⟩ := bind_ok k4
  obtain ⟨rfl, hm⟩ := pubkeyEq_ok h5
  obtain ⟨_, s6, h6, k6⟩ := bind_ok k5
  obtain ⟨hb2, rfl⟩ := require_ok h6
  obtain ⟨b3, s7, h7, k7⟩ := bind_ok k6
  obtain ⟨rfl, hw⟩ := pubkeyEq_ok h7
  obtain ⟨hb3, rfl⟩ := require_ok k7
  simp only [ge_iff_le, decide_eq_true_eq] at hl
  exact ⟨rfl, ho hb, by have := le_toNat hl; simpa using this, hm hb2, hw hb3⟩

theorem checkTokenProg_ok {acc : AccountView} {s s' : SvmState} {u : Unit} (h : checkTokenProg acc s = .ok u s') :
    s' = s ∧ KeyIs s (AccountView.keyPtr acc) TOKEN_PROG_W0 TOKEN_PROG_W1 TOKEN_PROG_W2 TOKEN_PROG_W3 := by
  obtain ⟨rfl, h0, h1, h2, h3⟩ := checkTokenProg_sound acc s s' h
  have : AccountView.keyPtr acc + 0 = AccountView.keyPtr acc := by bv_decide
  rw [this] at h0
  exact ⟨rfl, h0, h1, h2, h3⟩

/-- What `migrateAccounts` checks, of the accounts it returns. -/
def MigrateOk (s : SvmState) (m : MigrateAccounts) (progId : Ptr) : Prop :=
  s.readU8 (m.cranker + 1) ≠ 0 ∧ s.readU8 (m.pool + 1) ≠ 0 ∧
  CurveOk s m.curve m.mint progId ∧
  KeyIs s (AccountView.keyPtr m.sysProg) 0 0 0 0 ∧
  KeyIs s (AccountView.keyPtr m.splToken) TOKEN_PROG_W0 TOKEN_PROG_W1 TOKEN_PROG_W2 TOKEN_PROG_W3 ∧
  KeyIs s (AccountView.keyPtr m.t22) TOKEN_2022_W0 TOKEN_2022_W1 TOKEN_2022_W2 TOKEN_2022_W3 ∧
  KeyIs s (AccountView.keyPtr m.amm) AMM_W0 AMM_W1 AMM_W2 AMM_W3 ∧
  KeyIs s (AccountView.keyPtr m.wsolMint) WSOL_W0 WSOL_W1 WSOL_W2 WSOL_W3 ∧
  TokenAccountOk s m.curveTok m.t22 m.mint m.curve ∧
  TokenAccountOk s m.curveWsol m.splToken m.wsolMint m.curve ∧
  TokenAccountOk s m.curveLp m.splToken m.lpMint m.curve

theorem migrateAccounts_ok {a0 : AccountView} {progId : Ptr} {s s' : SvmState} {m : MigrateAccounts}
    (h : migrateAccounts a0 progId s = .ok m s') : s' = s ∧ m.cranker = a0 ∧ MigrateOk s m progId := by
  unfold migrateAccounts at h
  obtain ⟨_, s1, h1, k1⟩ := bind_ok h
  have := requireNonDup_ok h1; subst this
  obtain ⟨curve, s_2, h_2, k2⟩ := bind_ok k1; have := nextDistinct_ok h_2; subst this
  obtain ⟨mint, s_3, h_3, k3⟩ := bind_ok k2; have := nextDistinct_ok h_3; subst this
  obtain ⟨wsolMint, s_4, h_4, k4⟩ := bind_ok k3; have := nextDistinct_ok h_4; subst this
  obtain ⟨curveTok, s_5, h_5, k5⟩ := bind_ok k4; have := nextDistinct_ok h_5; subst this
  obtain ⟨curveWsol, s_6, h_6, k6⟩ := bind_ok k5; have := nextDistinct_ok h_6; subst this
  obtain ⟨curveLp, s_7, h_7, k7⟩ := bind_ok k6; have := nextDistinct_ok h_7; subst this
  obtain ⟨pool, s_8, h_8, k8⟩ := bind_ok k7; have := nextDistinct_ok h_8; subst this
  obtain ⟨ammAuth, s_9, h_9, k9⟩ := bind_ok k8; have := nextDistinct_ok h_9; subst this
  obtain ⟨vaultA, s_10, h_10, k10⟩ := bind_ok k9; have := nextDistinct_ok h_10; subst this
  obtain ⟨vaultB, s_11, h_11, k11⟩ := bind_ok k10; have := nextDistinct_ok h_11; subst this
  obtain ⟨lpMint, s_12, h_12, k12⟩ := bind_ok k11; have := nextDistinct_ok h_12; subst this
  obtain ⟨sysProg, s_13, h_13, k13⟩ := bind_ok k12; have := nextDistinct_ok h_13; subst this
  obtain ⟨splToken, s_14, h_14, k14⟩ := bind_ok k13; have := nextDistinct_ok h_14; subst this
  obtain ⟨t22, s_15, h_15, k15⟩ := bind_ok k14; have := nextDistinct_ok h_15; subst this
  obtain ⟨amm, s_16, h_16, k16⟩ := bind_ok k15; have := nextDistinct_ok h_16; subst this
  obtain ⟨_, s_17, h_17, k17⟩ := bind_ok k16; obtain ⟨rfl, rfl⟩ := isSigner_ok h_17
  obtain ⟨_, s_18, h_18, k18⟩ := bind_ok k17; obtain ⟨hcr, rfl⟩ := require_ok h_18
  obtain ⟨_, s_19, h_19, k19⟩ := bind_ok k18; obtain ⟨rfl, rfl⟩ := isSigner_ok h_19
  obtain ⟨_, s_20, h_20, k20⟩ := bind_ok k19; obtain ⟨hpl, rfl⟩ := require_ok h_20
  obtain ⟨_, s_21, h_21, k21⟩ := bind_ok k20; obtain ⟨rfl, hcv⟩ := checkCurve_ok h_21
  obtain ⟨_, s_22, h_22, k22⟩ := bind_ok k21; obtain ⟨rfl, hsy⟩ := checkSystemProg_ok h_22
  obtain ⟨_, s_23, h_23, k23⟩ := bind_ok k22; obtain ⟨rfl, hsp⟩ := checkTokenProg_ok h_23
  obtain ⟨_, s_24, h_24, k24⟩ := bind_ok k23; obtain ⟨rfl, ht2⟩ := requireKey_ok h_24
  obtain ⟨_, s_25, h_25, k25⟩ := bind_ok k24; obtain ⟨rfl, ham⟩ := requireKey_ok h_25
  obtain ⟨_, s_26, h_26, k26⟩ := bind_ok k25; obtain ⟨rfl, hws⟩ := requireKey_ok h_26
  obtain ⟨_, s_27, h_27, k27⟩ := bind_ok k26; obtain ⟨rfl, hta⟩ := checkTokenAccount_ok h_27
  obtain ⟨_, s_28, h_28, k28⟩ := bind_ok k27; obtain ⟨rfl, htw⟩ := checkTokenAccount_ok h_28
  obtain ⟨_, s_29, h_29, k29⟩ := bind_ok k28; obtain ⟨rfl, htl⟩ := checkTokenAccount_ok h_29
  obtain ⟨rfl, rfl⟩ := pure_ok k29
  simp only [bne_iff_ne, ne_eq] at hcr hpl
  exact ⟨rfl, rfl, hcr, hpl, hcv, hsy, hsp, ht2, ham, hws, hta, htw, htl⟩

/-- **A successful migration**: it checked every account (the curve, the Lean AMM's program id, the
wrapped-SOL mint, the token programs, the curve's own three token accounts, the cranker's and the
pool's signatures) on the input; the tokens it put in the pool are `migrateStep` of the curve's state
before (so `Verify.migrateStep_ok`: the curve was complete and the pool opens at its last price); and
after it the curve is marked migrated with no real SOL left, whatever the programs it called did. -/
theorem migrate_ok (a0 : AccountView) (progId ixPtr ixLen : UInt64) (s s' : SvmState)
    (h : migrate a0 progId ixPtr ixLen s = .ok () s') :
    ∃ m : MigrateAccounts, m.cranker = a0 ∧ MigrateOk s m progId ∧
      s.readU8 (AccountView.dataPtr m.curve + offStatus) = statusTrading ∧
      ∃ lp sL, migrateStep (s.readU64 (AccountView.dataPtr m.curve + offReal))
          (s.readU64 (AccountView.dataPtr m.curve + offSold)) s = .ok lp sL ∧
        (m.curve.toNat + 256 < 2 ^ 64 →
          s'.readU8 (AccountView.dataPtr m.curve + offStatus) = statusMigrated ∧
          s'.readU64 (AccountView.dataPtr m.curve + offReal) = 0) := by
  unfold migrate at h
  obtain ⟨_, s1, h1, k1⟩ := bind_ok h
  obtain ⟨_, rfl⟩ := require_ok h1
  obtain ⟨m, s_2, h_2, k2⟩ := bind_ok k1
  obtain ⟨rfl, hcr, hm⟩ := migrateAccounts_ok h_2
  obtain ⟨st, s3, h3, k3⟩ := bind_ok k2
  obtain ⟨rfl, rfl⟩ := rawLoadU8_ok h3
  obtain ⟨_, s4, h4, k4⟩ := bind_ok k3
  obtain ⟨hst, rfl⟩ := requireTrading_ok' h4
  obtain ⟨rs, s5, h5, k5⟩ := bind_ok k4
  obtain ⟨rfl, rfl⟩ := rawLoadU64_ok h5
  obtain ⟨sd, s6, h6, k6⟩ := bind_ok k5
  obtain ⟨rfl, rfl⟩ := rawLoadU64_ok h6
  obtain ⟨lp, sL, hL, k7⟩ := bind_ok k6
  -- bump, AMM bump, the table, the effects: whatever they do
  obtain ⟨_, _, _, k8⟩ := bind_ok k7
  obtain ⟨_, _, _, k9⟩ := bind_ok k8
  obtain ⟨_, _, _, k10⟩ := bind_ok k9
  obtain ⟨_, _, _, k11⟩ := bind_ok k10
  obtain ⟨_, sE, _, k12⟩ := bind_ok k11
  -- the final writes
  obtain ⟨_, w1, e1, k13⟩ := bind_ok k12
  have e1 := rawStoreU8_ok e1
  obtain ⟨_, w2, e2, k14⟩ := bind_ok k13
  have e2 := rawStoreU64_ok e2
  obtain ⟨_, w3, e3, k15⟩ := bind_ok k14
  have e4 := log64_ok k15
  refine ⟨m, hcr, hm, hst, lp, sL, hL, fun hb => ?_⟩
  have hdp : (AccountView.dataPtr m.curve).toNat = m.curve.toNat + 88 := by
    simp only [AccountView.dataPtr, ABI.accDataOffset]; rw [toNat_add_lt] <;> simp <;> omega
  have hS : (AccountView.dataPtr m.curve + offStatus).toNat = m.curve.toNat + 96 := by
    simp only [AccountView.dataPtr, ABI.accDataOffset, offStatus]; rw [toNat_add_lt, toNat_add_lt] <;> simp <;> omega
  have hR : (AccountView.dataPtr m.curve + offReal).toNat = m.curve.toNat + 168 := by
    simp only [AccountView.dataPtr, ABI.accDataOffset, offReal]; rw [toNat_add_lt, toNat_add_lt] <;> simp <;> omega
  have hP : (AccountView.dataPtr m.curve + offPool).toNat = m.curve.toNat + 184 := by
    simp only [AccountView.dataPtr, ABI.accDataOffset, offPool]; rw [toNat_add_lt, toNat_add_lt] <;> simp <;> omega
  obtain ⟨_, hout⟩ := pubkeyCopy_preserves_outside _ _ _ _ (by omega) e3
  subst e1 e2
  constructor
  · show s'.mem _ = _
    rw [e4, hout _ (by omega), mem_writeU64_outside_nat _ _ _ _ (by omega) (by omega)]
    exact mem_writeU8_same _ _ _
  · rw [readU64_of_mem e4, readU64_congr _ _ _ (by omega) (fun x h1 h2 => hout x (by omega))]
    exact SvmState.readU64_writeU64_same _ _ _

/-- A successful migration, in numbers: the curve was complete (real SOL = `TARGET`), the pool gets
`Math.lpTokens` tokens, opening at a price no lower than the curve's last and within one token of
it, and tokens sold plus pool tokens stay below `T0`. -/
theorem migrate_ok_math (a0 : AccountView) (progId ixPtr ixLen : UInt64) (s s' : SvmState)
    (hsp : 32 ≤ s.stackSp.toNat) (h : migrate a0 progId ixPtr ixLen s = .ok () s') :
    ∃ m : MigrateAccounts, MigrateOk s m progId ∧
      let r := (s.readU64 (AccountView.dataPtr m.curve + offReal)).toNat
      let sd := (s.readU64 (AccountView.dataPtr m.curve + offSold)).toNat
      r = Math.TARGET ∧ 0 < Math.lpTokens r sd ∧ sd + Math.lpTokens r sd < Math.T0 ∧
      Math.lpTokens r sd * (Math.V0 + r) ≤ r * (Math.T0 - sd) ∧
      r * (Math.T0 - sd) < (Math.lpTokens r sd + 1) * (Math.V0 + r) ∧
      (m.curve.toNat + 256 < 2 ^ 64 →
        s'.readU8 (AccountView.dataPtr m.curve + offStatus) = statusMigrated ∧
        s'.readU64 (AccountView.dataPtr m.curve + offReal) = 0) := by
  obtain ⟨m, _, hm, _, lp, sL, hL, hw⟩ := migrate_ok a0 progId ixPtr ixLen s s' h
  obtain ⟨ht, hl, hpos, h1, h2, h3⟩ := migrateStep_ok _ _ s sL lp hsp hL
  refine ⟨m, hm, ?_⟩
  simp only
  rw [← hl]
  exact ⟨ht, hpos, h3, h1, h2, hw⟩

/-! ## InitCurve -/

/-- A mint fit to launch, as `checkLaunchMint` checks it before walking its extensions: Token-2022's,
its mint authority the curve, nothing minted, 6 decimals, initialized, no freeze authority, a mint. -/
def MintOk (s : SvmState) (mint t22 curve : AccountView) : Prop :=
  KeyEq s (AccountView.ownerPtr mint) (AccountView.keyPtr t22) ∧
  166 ≤ (s.readU64 (mint + 80)).toNat ∧
  s.readU32 (AccountView.dataPtr mint + 0) = 1 ∧
  KeyEq s (AccountView.dataPtr mint + 4) (AccountView.keyPtr curve) ∧
  s.readU64 (AccountView.dataPtr mint + 36) = 0 ∧
  s.readU8 (AccountView.dataPtr mint + 44) = decimals ∧
  s.readU8 (AccountView.dataPtr mint + 45) = 1 ∧
  s.readU32 (AccountView.dataPtr mint + 46) = 0 ∧
  s.readU8 (AccountView.dataPtr mint + 165) = 1

theorem checkLaunchMint_ok {mint t22 curve : AccountView} {s s' : SvmState} {u : Unit}
    (h : checkLaunchMint mint t22 curve s = .ok u s') : MintOk s mint t22 curve := by
  unfold checkLaunchMint at h
  obtain ⟨b, s1, h1, k1⟩ := bind_ok h; obtain ⟨rfl, ho⟩ := pubkeyEq_ok h1
  obtain ⟨_, s_2, h_2, k2⟩ := bind_ok k1; obtain ⟨hb, rfl⟩ := require_ok h_2
  obtain ⟨len, s_3, h_3, k3⟩ := bind_ok k2; obtain ⟨rfl, rfl⟩ := rawLoadU64_ok h_3
  obtain ⟨_, s_4, h_4, k4⟩ := bind_ok k3; obtain ⟨hl, rfl⟩ := require_ok h_4
  obtain ⟨_, s_5, h_5, k5⟩ := bind_ok k4; obtain ⟨rfl, rfl⟩ := rawLoadU32_ok h_5
  obtain ⟨_, s_6, h_6, k6⟩ := bind_ok k5; obtain ⟨ha, rfl⟩ := require_ok h_6
  obtain ⟨b2, s_7, h_7, k7⟩ := bind_ok k6; obtain ⟨rfl, hc⟩ := pubkeyEq_ok h_7
  obtain ⟨_, s_8, h_8, k8⟩ := bind_ok k7; obtain ⟨hb2, rfl⟩ := require_ok h_8
  obtain ⟨_, s_9, h_9, k9⟩ := bind_ok k8; obtain ⟨rfl, rfl⟩ := rawLoadU64_ok h_9
  obtain ⟨_, s_10, h_10, k10⟩ := bind_ok k9; obtain ⟨hsup, rfl⟩ := require_ok h_10
  obtain ⟨_, s_11, h_11, k11⟩ := bind_ok k10; obtain ⟨rfl, rfl⟩ := rawLoadU8_ok h_11
  obtain ⟨_, s_12, h_12, k12⟩ := bind_ok k11; obtain ⟨hdec, rfl⟩ := require_ok h_12
  obtain ⟨_, s_13, h_13, k13⟩ := bind_ok k12; obtain ⟨rfl, rfl⟩ := rawLoadU8_ok h_13
  obtain ⟨_, s_14, h_14, k14⟩ := bind_ok k13; obtain ⟨hini, rfl⟩ := require_ok h_14
  obtain ⟨_, s_15, h_15, k15⟩ := bind_ok k14; obtain ⟨rfl, rfl⟩ := rawLoadU32_ok h_15
  obtain ⟨_, s_16, h_16, k16⟩ := bind_ok k15; obtain ⟨hfr, rfl⟩ := require_ok h_16
  obtain ⟨_, s_17, h_17, k17⟩ := bind_ok k16; obtain ⟨rfl, rfl⟩ := rawLoadU8_ok h_17
  obtain ⟨_, s_18, h_18, k18⟩ := bind_ok k17; obtain ⟨hty, rfl⟩ := require_ok h_18
  simp only [ge_iff_le, decide_eq_true_eq, beq_iff_eq] at hl ha hsup hdec hini hfr hty
  exact ⟨ho hb, by have := le_toNat hl; simpa using this, ha, hc hb2, hsup, hdec, hini, hfr, hty⟩

/-- **A successful InitCurve**: the creator signed; the curve was a bare system account with no data
(so this is its first initialization) and is now this program's; the mint is fit to launch
(`MintOk`: minted by the curve alone, nothing minted, no freeze authority, 6 decimals); and the curve
starts trading at real SOL 0 and tokens sold 0, i.e. at `Math.inv_init`. -/
theorem initCurve_ok (a0 : AccountView) (progId ixPtr ixLen : UInt64) (s s' : SvmState)
    (h : initCurve a0 progId ixPtr ixLen s = .ok () s') :
    ∃ curve mint sysProg t22 : AccountView,
      s.readU8 (a0 + 1) ≠ 0 ∧ s.readU8 (a0 + 2) ≠ 0 ∧ s.readU8 (curve + 2) ≠ 0 ∧
      KeyIs s (AccountView.keyPtr sysProg) 0 0 0 0 ∧
      KeyIs s (AccountView.keyPtr t22) TOKEN_2022_W0 TOKEN_2022_W1 TOKEN_2022_W2 TOKEN_2022_W3 ∧
      KeyEq s (AccountView.ownerPtr curve) (AccountView.keyPtr sysProg) ∧ s.readU64 (curve + 80) = 0 ∧
      MintOk s mint t22 curve ∧
      (curve.toNat + 256 < 2 ^ 64 →
        s'.readU64 (AccountView.dataPtr curve + offMagic) = magic ∧
        s'.readU8 (AccountView.dataPtr curve + offStatus) = statusTrading ∧
        s'.readU64 (AccountView.dataPtr curve + offReal) = 0 ∧
        s'.readU64 (AccountView.dataPtr curve + offSold) = 0) := by
  unfold initCurve at h
  obtain ⟨_, s1, h1, k1⟩ := bind_ok h
  obtain ⟨_, rfl⟩ := require_ok h1
  obtain ⟨_, s_2, h_2, k2⟩ := bind_ok k1
  have := requireNonDup_ok h_2; subst this
  obtain ⟨curve, s_3, h_3, k3⟩ := bind_ok k2; have := nextDistinct_ok h_3; subst this
  obtain ⟨mint, s_4, h_4, k4⟩ := bind_ok k3; have := nextDistinct_ok h_4; subst this
  obtain ⟨sysProg, s_5, h_5, k5⟩ := bind_ok k4; have := nextDistinct_ok h_5; subst this
  obtain ⟨t22, s_6, h_6, k6⟩ := bind_ok k5; have := nextDistinct_ok h_6; subst this
  obtain ⟨_, s_7, h_7, k7⟩ := bind_ok k6; obtain ⟨rfl, rfl⟩ := isSigner_ok h_7
  obtain ⟨_, s_8, h_8, k8⟩ := bind_ok k7; obtain ⟨hsg, rfl⟩ := require_ok h_8
  obtain ⟨_, s_9, h_9, k9⟩ := bind_ok k8; obtain ⟨rfl, rfl⟩ := isWritable_ok h_9
  obtain ⟨_, s_10, h_10, k10⟩ := bind_ok k9; obtain ⟨hwc, rfl⟩ := require_ok h_10
  obtain ⟨_, s_11, h_11, k11⟩ := bind_ok k10; obtain ⟨rfl, rfl⟩ := isWritable_ok h_11
  obtain ⟨_, s_12, h_12, k12⟩ := bind_ok k11; obtain ⟨hwv, rfl⟩ := require_ok h_12
  obtain ⟨_, s_13, h_13, k13⟩ := bind_ok k12; obtain ⟨rfl, hsy⟩ := checkSystemProg_ok h_13
  obtain ⟨_, s_14, h_14, k14⟩ := bind_ok k13; obtain ⟨rfl, ht2⟩ := requireKey_ok h_14
  obtain ⟨b, s_15, h_15, k15⟩ := bind_ok k14; obtain ⟨rfl, hown⟩ := pubkeyEq_ok h_15
  obtain ⟨_, s_16, h_16, k16⟩ := bind_ok k15; obtain ⟨hb, rfl⟩ := require_ok h_16
  obtain ⟨_, s_17, h_17, k17⟩ := bind_ok k16; obtain ⟨rfl, rfl⟩ := rawLoadU64_ok h_17
  obtain ⟨_, s_18, h_18, k18⟩ := bind_ok k17; obtain ⟨hlen, rfl⟩ := require_ok h_18
  obtain ⟨_, s_19, h_19, k19⟩ := bind_ok k18
  have hmint := checkLaunchMint_ok h_19
  -- bump, rent top-up, allocate, assign: whatever they do
  obtain ⟨_, _, _, k20⟩ := bind_ok k19
  obtain ⟨_, _, _, k21⟩ := bind_ok k20
  obtain ⟨_, _, _, k22⟩ := bind_ok k21
  obtain ⟨_, _, _, k24⟩ := bind_ok k22
  -- the writes
  obtain ⟨_, wz, ez, k25⟩ := bind_ok k24
  obtain ⟨_, w1, e1, k26⟩ := bind_ok k25
  have e1 := rawStoreU64_ok e1
  obtain ⟨_, w2, e2, k27⟩ := bind_ok k26
  have e2 := rawStoreU8_ok e2
  obtain ⟨_, w3, e3, k28⟩ := bind_ok k27
  have e3 := rawStoreU8_ok e3
  obtain ⟨_, w4, e4, k29⟩ := bind_ok k28
  obtain ⟨_, w5, e5, k30⟩ := bind_ok k29
  have e6 := log64_ok k30
  simp only [bne_iff_ne, ne_eq, beq_iff_eq] at hsg hwc hwv hlen
  refine ⟨curve, mint, sysProg, t22, hsg, hwc, hwv, hsy, ht2, hown hb, hlen, hmint, fun hb2 => ?_⟩
  have hdp : (AccountView.dataPtr curve).toNat = curve.toNat + 88 := by
    simp only [AccountView.dataPtr, ABI.accDataOffset]; rw [toNat_add_lt] <;> simp <;> omega
  have hM : (AccountView.dataPtr curve + offMagic).toNat = curve.toNat + 88 := by
    simp only [AccountView.dataPtr, ABI.accDataOffset, offMagic]; rw [toNat_add_lt, toNat_add_lt] <;> simp <;> omega
  have hS : (AccountView.dataPtr curve + offStatus).toNat = curve.toNat + 96 := by
    simp only [AccountView.dataPtr, ABI.accDataOffset, offStatus]; rw [toNat_add_lt, toNat_add_lt] <;> simp <;> omega
  have hB : (AccountView.dataPtr curve + offBump).toNat = curve.toNat + 97 := by
    simp only [AccountView.dataPtr, ABI.accDataOffset, offBump]; rw [toNat_add_lt, toNat_add_lt] <;> simp <;> omega
  have hR : (AccountView.dataPtr curve + offReal).toNat = curve.toNat + 168 := by
    simp only [AccountView.dataPtr, ABI.accDataOffset, offReal]; rw [toNat_add_lt, toNat_add_lt] <;> simp <;> omega
  have hD : (AccountView.dataPtr curve + offSold).toNat = curve.toNat + 176 := by
    simp only [AccountView.dataPtr, ABI.accDataOffset, offSold]; rw [toNat_add_lt, toNat_add_lt] <;> simp <;> omega
  have hMi : (AccountView.dataPtr curve + offMint).toNat = curve.toNat + 104 := by
    simp only [AccountView.dataPtr, ABI.accDataOffset, offMint]; rw [toNat_add_lt, toNat_add_lt] <;> simp <;> omega
  have hCr : (AccountView.dataPtr curve + offCreator).toNat = curve.toNat + 136 := by
    simp only [AccountView.dataPtr, ABI.accDataOffset, offCreator]; rw [toNat_add_lt, toNat_add_lt] <;> simp <;> omega
  obtain ⟨_, hz, _⟩ := zeroWords_exact _ _ _ _ _ (by simp [hdp]; omega) ez
  obtain ⟨_, o4⟩ := pubkeyCopy_preserves_outside _ _ _ _ (by omega) e4
  obtain ⟨_, o5⟩ := pubkeyCopy_preserves_outside _ _ _ _ (by omega) e5
  -- every byte from the real SOL on is still zero
  have zero_from (a : UInt64) (ha : curve.toNat + 168 ≤ a.toNat) (hb : a.toNat + 8 ≤ curve.toNat + 184) :
      s'.readU64 a = 0 := by
    rw [readU64_of_mem e6]
    apply readU64_of_mem_zero _ _ (by omega)
    intro x hx1 hx2
    rw [o5 x (by omega), o4 x (by omega), e3, mem_writeU8_other _ _ _ _ (by omega), e2,
      mem_writeU8_other _ _ _ _ (by omega), e1, mem_writeU64_outside_nat _ _ _ _ (by omega) (by omega)]
    exact hz x (by simp [hdp]; omega) (by simp [hdp]; omega)
  refine ⟨?_, ?_, zero_from _ (by omega) (by omega), zero_from _ (by omega) (by omega)⟩
  · rw [readU64_of_mem e6, readU64_congr w1 w5 _ (by omega) (fun x h1 h2 => by
      rw [o5 x (by omega), o4 x (by omega), e3, mem_writeU8_other _ _ _ _ (by omega), e2,
        mem_writeU8_other _ _ _ _ (by omega)]), e1]
    exact SvmState.readU64_writeU64_same _ _ _
  · show s'.mem _ = _
    rw [e6, o5 _ (by omega), o4 _ (by omega), e3, mem_writeU8_other _ _ _ _ (by omega), e2]
    exact mem_writeU8_same _ _ _

end Sorryless.Handlers
