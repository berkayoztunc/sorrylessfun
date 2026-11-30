import LeanSVM

/-!
# Cross-program calls lean-svm does not ship

* `cpiInvoke`: a generic `sol_invoke_signed_c` over up to 16 accounts, described by a table of
  16-byte entries `[account u64, writable u8, signer u8, pad 6]` on the caller's stack.
* `curveSigner`: the signer seeds `["curv", mint, bump]` of a curve account.
* Token instructions: `SetAuthority(MintTokens → None)`, `SyncNative`, a PDA-signed `Burn`.
-/

open LeanSVM
open LeanSVM.CPI

namespace Sorryless.Cpi

/-- Write the metas and infos of `fuel` table entries. -/
def writeMetas (entries metas infos : Ptr) (fuel : UInt64) : SolanaM Unit := do
  if h : fuel = 0 then
    return ()
  else
    let acc ← loadU64 entries 0
    let w ← loadU8 entries 8
    let sg ← loadU8 entries 9
    writeMeta metas acc w sg
    writeAccountInfo infos acc
    writeMetas (entries + 16) (metas + 16) (infos + 56) (fuel - 1)
termination_by fuel.toNat
decreasing_by
  have h1 : (1 : UInt64).toNat = 1 := rfl
  have hpos : 0 < fuel.toNat := by
    have hne : fuel.toNat ≠ 0 := fun hz => h (UInt64.toNat_inj.mp (by rw [hz]; rfl))
    omega
  change (fuel - 1).toNat < fuel.toNat
  rw [UInt64.toNat_sub_of_le, h1]
  · omega
  · exact UInt64.le_iff_toNat_le.mpr (by rw [h1]; omega)

/-- Invoke `prog` with the `n` accounts of `entries`, instruction data `[data, data + dataLen)`, and
`nSigners` PDA signers at `signers` (0 for none). -/
@[noinline] def cpiInvoke (prog : AccountView) (entries n data dataLen signers nSigners : UInt64) :
    SolanaM Unit := do
  SolanaM.require (n <= 16) Err.invalidArgument
  -- 40 B instruction + 16 × 16 B metas + 16 × 56 B infos
  let buf ← stackAlloc 1192
  let metas := buf + 40
  let infos := buf + 296
  writeMetas entries metas infos n
  writeInstruction buf (AccountView.keyPtr prog) metas n data dataLen
  let rc ← sysInvokeSignedC buf infos n signers nSigners
  SolanaM.require (rc == 0) rc

/-- Entry `i` of an account table. -/
@[inline] def putAcc (entries i : UInt64) (acc : AccountView) (w sg : UInt8) : SolanaM Unit := do
  storeU64 entries (i * 16) acc
  storeU8 entries (i * 16 + 8) w
  storeU8 entries (i * 16 + 9) sg

/-- "curv", little-endian: the first seed of a curve account. -/
abbrev tagCurv : UInt32 := 0x76727563

/-- Write the one-signer seeds `["curv", mint, bump]` into the 72 bytes at `sbuf`; returns the
`SolSignerSeedsC` array to pass to `sol_invoke_signed_c`. -/
@[inline] def curveSigner (sbuf mintKey : Ptr) (bump : UInt8) : SolanaM Ptr := do
  let seedsArr := sbuf + 8
  let signersArr := sbuf + 56
  storeU32 sbuf 0 tagCurv
  storeU8 sbuf 4 bump
  storeU64 seedsArr 0 sbuf
  storeU64 seedsArr 8 4
  storeU64 seedsArr 16 mintKey
  storeU64 seedsArr 24 32
  storeU64 seedsArr 32 (sbuf + 4)
  storeU64 seedsArr 40 1
  storeU64 signersArr 0 seedsArr
  storeU64 signersArr 8 3
  return signersArr

/-- `SetAuthority(mint, MintTokens, None)`, signed by the curve: no one can ever mint again.
`also` is passed after the instruction's own accounts (the token program ignores it, the authority not
being a multisig): an account whose lamports the caller just changed together with the curve's, so
that the runtime sees both sides of that move in one call and the instruction stays balanced. -/
@[noinline] def setMintAuthorityNone (tokProg mint curve also : AccountView) (bump : UInt8) : SolanaM Unit := do
  let buf ← stackAlloc 128
  let entries := buf
  let data := buf + 48
  let sbuf := buf + 56
  putAcc entries 0 mint 1 0
  putAcc entries 1 curve 1 1
  putAcc entries 2 also 1 0
  storeU8 data 0 6
  storeU8 data 1 0
  storeU8 data 2 0
  let signers ← curveSigner sbuf (AccountView.dataPtr curve + 16) bump
  cpiInvoke tokProg entries 3 data 3 signers 1

/-- `SyncNative(account)`: a wrapped-SOL account's token amount catches up with its lamports. -/
@[noinline] def syncNative (tokProg acc : AccountView) : SolanaM Unit := do
  let buf ← stackAlloc 24
  putAcc buf 0 acc 1 0
  storeU8 buf 16 17
  cpiInvoke tokProg buf 1 (buf + 16) 1 0 0

/-- `Burn(account, mint, amount)` signed by the curve, the account's owner. -/
@[noinline] def burnSigned (tokProg account mint curve : AccountView) (amount : UInt64) (bump : UInt8) :
    SolanaM Unit := do
  let buf ← stackAlloc 136
  let entries := buf
  let data := buf + 48
  let sbuf := buf + 64
  putAcc entries 0 account 1 0
  putAcc entries 1 mint 1 0
  putAcc entries 2 curve 0 1
  storeU8 data 0 8
  storeU64 data 1 amount
  let signers ← curveSigner sbuf (AccountView.dataPtr curve + 16) bump
  cpiInvoke tokProg entries 3 data 9 signers 1

end Sorryless.Cpi
