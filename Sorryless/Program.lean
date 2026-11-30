import LeanSVM
import Sorryless.Cpi
import Sorryless.AmmId

/-!
# Sorryless: the program

A fee-free, Pump-style bonding-curve launchpad compiled to sBPF v3 by lean-svm. Every token is a
Token-2022 mint (with on-mint metadata) whose only mint authority is its curve. Buyers pay SOL into
the curve and get tokens minted; sellers burn tokens and get SOL back, on a virtual constant-product
curve (`Sorryless.Math`). When the curve has taken `TARGET` lamports it is complete: trading stops and
anyone may migrate it, which mints the pool's share of tokens at the curve's last price, removes the
mint authority for ever, wraps the SOL, opens a 0%-fee pool on the Lean AMM, deposits both sides and
burns every LP token it gets. No fee, no admin, no upgrade key in the program's logic.

## Curve account (128 bytes, PDA `["curv", mint, bump]`, owned by this program)

    [0..8]    magic "LEANBC01"
    [8]       status (1 trading, 2 migrated)
    [9]       bump
    [16..48]  mint                 [48..80]  creator
    [80..88]  real SOL (lamports)  [88..96]  tokens sold
    [96..128] AMM pool (after migration)

## Instructions

    0 InitCurve  [0, bump]
                 creator (S,W), curve (W), mint, system program, Token-2022
    1 Buy        [1, lamportsIn u64, minTokensOut u64]
                 buyer (S,W), curve (W), mint (W), buyer's token account (W), Token-2022, system program
    2 Sell       [2, tokensIn u64, minLamportsOut u64]
                 seller (S,W), curve (W), mint (W), seller's token account (W), Token-2022
    3 Migrate    [3, ammAuthBump]
                 cranker (S,W), curve (W), mint (W), WSOL mint, curve's token account (W),
                 curve's WSOL account (W), curve's LP account (W), pool (W,S), AMM authority (W),
                 vault A (W), vault B (W), LP mint (W), system program, SPL Token, Token-2022, Lean AMM
-/

open LeanSVM
open LeanSVM.Math
open LeanSVM.CPI
open Sorryless.Cpi

namespace Sorryless

/-! ## Constants -/

/-- "LEANBC01", little-endian. -/
abbrev magic : UInt64 := 0x313043424e41454c

abbrev offMagic   : UInt64 := 0
abbrev offStatus  : UInt64 := 8
abbrev offBump    : UInt64 := 9
abbrev offMint    : UInt64 := 16
abbrev offCreator : UInt64 := 48
abbrev offReal    : UInt64 := 80
abbrev offSold    : UInt64 := 88
abbrev offPool    : UInt64 := 96
abbrev curveSize  : UInt64 := 128

abbrev statusTrading  : UInt8 := 1
abbrev statusMigrated : UInt8 := 2

/-- Rent-exempt minimum of a 128-byte account: (128 + 128) × 3480 × 2. -/
abbrev rentCurve : UInt64 := 1781760

/-- The curve's parameters (`Sorryless.Math.V0`, `T0`, `TARGET`). -/
abbrev V0 : UInt64 := 30000000000
abbrev T0 : UInt64 := 1073000000000000
abbrev TARGET : UInt64 := 85000000000

abbrev decimals : UInt8 := 6

/-- Custom errors. -/
abbrev errComplete    : UInt64 := Err.custom 1   -- the curve is complete: no more trading
abbrev errSlippage    : UInt64 := Err.custom 2   -- fewer tokens / lamports than the minimum asked
abbrev errNotComplete : UInt64 := Err.custom 3   -- migration before the curve is complete
abbrev errMigrated    : UInt64 := Err.custom 4   -- the curve has migrated

/-- The Lean AMM migrations go into (`Sorryless.AmmId`, generated per cluster; mainnet
`AMXwyCL9aEBrbEWdMEi1ro89VCwPhNrQPdeRkGCf9n8E` by default) as 4 little-endian words. -/
abbrev AMM_W0 : UInt64 := AmmId.W0
abbrev AMM_W1 : UInt64 := AmmId.W1
abbrev AMM_W2 : UInt64 := AmmId.W2
abbrev AMM_W3 : UInt64 := AmmId.W3

/-- The native (wrapped SOL) mint `So11111111111111111111111111111111111111112`. -/
abbrev WSOL_W0 : UInt64 := 0x8481abfe57889b06
abbrev WSOL_W1 : UInt64 := 0x35c01846637f68fb
abbrev WSOL_W2 : UInt64 := 0x553beb1adc39c4da
abbrev WSOL_W3 : UInt64 := 0x0100000000f0a098

/-! ## The arithmetic of each instruction

`Sorryless.Verify` proves, of these very functions, that whenever one succeeds its results are the
formulas of `Sorryless.Math` and keep the curve's invariant. -/

/-- A buy of up to `lamportsIn` from a curve with `realSol` and `sold`: what it takes (no more than fills
the curve to `TARGET`: the last buyer gets the rest, never an error for asking too much), the tokens it
gets, and the curve's real SOL and tokens sold after. -/
def buyStep (realSol sold lamportsIn minOut : UInt64) : SolanaM (UInt64 × UInt64 × UInt64 × UInt64) := do
  SolanaM.require (realSol < TARGET) errComplete
  SolanaM.require (sold < T0 && lamportsIn > 0) Err.invalidArgument
  let room := TARGET - realSol
  let eff := if lamportsIn <= room then lamportsIn else room
  let vSol ← checkedAdd64 V0 realSol
  let total ← checkedAdd64 vSol eff
  let out ← mulDiv64 eff (T0 - sold) total
  SolanaM.require (out > 0 && out < T0 - sold) Err.invalidArgument
  -- slippage is a price limit: `minOut` is for the whole `lamportsIn`; when the curve has room for
  -- only part of it (the last buys before it completes), the part taken must buy its share of it
  let minScaled ← mulDiv64 minOut eff lamportsIn
  SolanaM.require (out >= minScaled) errSlippage
  let newReal ← checkedAdd64 realSol eff
  let newSold ← checkedAdd64 sold out
  return (eff, out, newReal, newSold)

/-- A sell of `tokensIn`: the lamports it gets, and the curve's real SOL and tokens sold after. -/
def sellStep (realSol sold tokensIn minOut : UInt64) : SolanaM (UInt64 × UInt64 × UInt64) := do
  SolanaM.require (realSol < TARGET) errComplete
  SolanaM.require (sold < T0 && tokensIn > 0 && tokensIn <= sold) Err.invalidArgument
  let vSol ← checkedAdd64 V0 realSol
  let denom ← checkedAdd64 (T0 - sold) tokensIn
  let gross ← mulDiv64 tokensIn vSol denom
  SolanaM.require (gross > 0 && gross <= realSol) Err.insufficientFunds
  SolanaM.require (gross >= minOut) errSlippage
  return (gross, realSol - gross, sold - tokensIn)

/-- Migration of a complete curve: the tokens that go into the pool beside its real SOL. -/
def migrateStep (realSol sold : UInt64) : SolanaM UInt64 := do
  SolanaM.require (realSol == TARGET) errNotComplete
  SolanaM.require (sold < T0) Err.invalidArgument
  let vSol ← checkedAdd64 V0 realSol
  let lp ← mulDiv64 realSol (T0 - sold) vSol
  SolanaM.require (lp > 0) Err.invalidArgument
  return lp

/-- Moving `amount` lamports out of the curve (holding `fromLam`) into an account holding `toLam`:
both balances after. Refused if the curve would fall below its rent or anything overflows. -/
def moveLamports (fromLam toLam amount : UInt64) : SolanaM (UInt64 × UInt64) := do
  let newFrom ← checkedSub64 fromLam amount Err.insufficientFunds
  SolanaM.require (newFrom >= rentCurve) Err.insufficientFunds
  let newTo ← checkedAdd64 toLam amount
  return (newFrom, newTo)

/-- Only a trading curve may be traded or migrated. -/
def requireTrading (status : UInt8) : SolanaM Unit :=
  SolanaM.require (status == statusTrading) errMigrated

/-! ## Checks -/

@[noinline] def nextDistinct (acc : AccountView) : SolanaM AccountView := do
  let next ← AccountView.nextCursor acc
  AccountView.requireNonDup next
  return next

/-- `acc` is the program with key words `w0..w3`. -/
@[noinline] def requireKey (acc : AccountView) (w0 w1 w2 w3 : UInt64) : SolanaM Unit := do
  let k := AccountView.keyPtr acc
  SolanaM.require ((← loadU64 k 0) == w0 && (← loadU64 k 8) == w1 &&
                   (← loadU64 k 16) == w2 && (← loadU64 k 24) == w3) Err.incorrectProgramId

@[inline] def checkToken2022 (acc : AccountView) : SolanaM Unit :=
  requireKey acc TOKEN_2022_W0 TOKEN_2022_W1 TOKEN_2022_W2 TOKEN_2022_W3

/-- Token-2022 extensions a launched mint may carry: its metadata pointer (18) and metadata (19). -/
def extensionsMetadataOnly (data off stop : UInt64) (fuel : UInt64) : SolanaM Bool := do
  if h : fuel = 0 then
    return false
  else
    if off + 4 > stop then
      return true
    let t ← loadU16 data off
    if t == 0 then
      return true
    if !(t == 18 || t == 19) then
      return false
    let len ← loadU16 data (off + 2)
    extensionsMetadataOnly data (off + 4 + len.toUInt64) stop (fuel - 1)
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

/-- A mint fit to launch: Token-2022, initialized, 6 decimals, nothing minted, minted by `curve` alone,
no freeze authority, and no extension but metadata. -/
@[noinline] def checkLaunchMint (mint t22 curve : AccountView) : SolanaM Unit := do
  SolanaM.require (← pubkeyEq (AccountView.ownerPtr mint) (AccountView.keyPtr t22)) Err.illegalOwner
  let len ← AccountView.dataLen mint
  SolanaM.require (len >= 166) Err.invalidAccountData
  let d := AccountView.dataPtr mint
  SolanaM.require ((← loadU32 d 0) == 1) Err.invalidAccountData
  SolanaM.require (← pubkeyEq (d + 4) (AccountView.keyPtr curve)) Err.invalidAccountData
  SolanaM.require ((← loadU64 d 36) == 0) Err.invalidAccountData
  SolanaM.require ((← loadU8 d 44) == decimals) Err.invalidAccountData
  SolanaM.require ((← loadU8 d 45) == 1) Err.uninitializedAccount
  SolanaM.require ((← loadU32 d 46) == 0) Err.invalidAccountData
  SolanaM.require ((← loadU8 d 165) == 1) Err.invalidAccountData
  SolanaM.require (← extensionsMetadataOnly d 166 len 16) Err.invalidAccountData

/-- A curve of this program's, for `mint`. -/
@[noinline] def checkCurve (curve mint : AccountView) (progId : Ptr) : SolanaM Unit := do
  SolanaM.require (← AccountView.isWritable curve) Err.invalidAccountData
  SolanaM.require (← pubkeyEq (AccountView.ownerPtr curve) progId) Err.illegalOwner
  SolanaM.require ((← AccountView.dataLen curve) == curveSize) Err.invalidAccountData
  let d := AccountView.dataPtr curve
  SolanaM.require ((← loadU64 d offMagic) == magic) Err.uninitializedAccount
  SolanaM.require (← pubkeyEq (d + offMint) (AccountView.keyPtr mint)) Err.invalidAccountData

/-- A token account owned by `tokProg`, for `mint`, belonging to `owner`. -/
@[noinline] def checkTokenAccount (acc tokProg mint owner : AccountView) : SolanaM Unit := do
  SolanaM.require (← pubkeyEq (AccountView.ownerPtr acc) (AccountView.keyPtr tokProg)) Err.illegalOwner
  SolanaM.require ((← AccountView.dataLen acc) >= 165) Err.invalidAccountData
  let d := AccountView.dataPtr acc
  SolanaM.require (← pubkeyEq d (AccountView.keyPtr mint)) Err.invalidAccountData
  SolanaM.require (← pubkeyEq (d + 32) (AccountView.keyPtr owner)) Err.invalidAccountData

/-! ## Instructions -/

/-- Pay the curve's rent from the creator, if it does not hold it already. -/
@[noinline] def topUpRent (sysProg creator curve : AccountView) : SolanaM Unit := do
  let lam ← AccountView.lamports curve
  if lam < rentCurve then
    systemTransfer sysProg creator curve (rentCurve - lam)

@[noinline] def initCurve (a0 : AccountView) (progId ixPtr : Ptr) (ixLen : UInt64) : SolanaM Unit := do
  SolanaM.require (ixLen >= 2) Err.invalidInstructionData
  let creator := a0
  AccountView.requireNonDup creator
  let curve ← nextDistinct creator
  let mint ← nextDistinct curve
  let sysProg ← nextDistinct mint
  let t22 ← nextDistinct sysProg
  SolanaM.require (← AccountView.isSigner creator) Err.missingRequiredSignature
  SolanaM.require (← AccountView.isWritable creator) Err.invalidAccountData
  SolanaM.require (← AccountView.isWritable curve) Err.invalidAccountData
  checkSystemProg sysProg
  checkToken2022 t22
  -- the curve is still a bare system account: this is its first and only initialization
  SolanaM.require (← pubkeyEq (AccountView.ownerPtr curve) (AccountView.keyPtr sysProg)) Err.accountAlreadyInitialized
  SolanaM.require ((← AccountView.dataLen curve) == 0) Err.accountAlreadyInitialized
  checkLaunchMint mint t22 curve
  let bump ← loadU8 ixPtr 1
  topUpRent sysProg creator curve
  -- only this program can sign for ["curv", mint, bump]: the curve is the mint's PDA
  systemAllocateSigned sysProg curve curveSize tagCurv (AccountView.keyPtr mint) bump
  systemAssignSigned sysProg curve progId tagCurv (AccountView.keyPtr mint) bump
  let d := AccountView.dataPtr curve
  zeroWords d 0 16
  storeU64 d offMagic magic
  storeU8 d offStatus statusTrading
  storeU8 d offBump bump
  pubkeyCopy (d + offMint) (AccountView.keyPtr mint)
  pubkeyCopy (d + offCreator) (AccountView.keyPtr creator)
  log64 0 0 0 0 0

@[noinline] def buy (a0 : AccountView) (progId ixPtr : Ptr) (ixLen : UInt64) : SolanaM Unit := do
  SolanaM.require (ixLen >= 17) Err.invalidInstructionData
  let buyer := a0
  AccountView.requireNonDup buyer
  let curve ← nextDistinct buyer
  let mint ← nextDistinct curve
  let buyerAta ← nextDistinct mint
  let t22 ← nextDistinct buyerAta
  let sysProg ← nextDistinct t22
  SolanaM.require (← AccountView.isSigner buyer) Err.missingRequiredSignature
  SolanaM.require (← AccountView.isWritable buyer) Err.invalidAccountData
  checkCurve curve mint progId
  checkToken2022 t22
  checkSystemProg sysProg
  let d := AccountView.dataPtr curve
  requireTrading (← loadU8 d offStatus)
  let lamportsIn ← loadU64 ixPtr 1
  let minOut ← loadU64 ixPtr 9
  let realSol ← loadU64 d offReal
  let sold ← loadU64 d offSold
  let (eff, out, newReal, newSold) ← buyStep realSol sold lamportsIn minOut
  systemTransfer sysProg buyer curve eff
  let bump ← loadU8 d offBump
  tokenMintToSigned t22 mint buyerAta curve out tagCurv (AccountView.keyPtr mint) bump
  storeU64 d offReal newReal
  storeU64 d offSold newSold
  log64 1 eff out newReal newSold

@[noinline] def sell (a0 : AccountView) (progId ixPtr : Ptr) (ixLen : UInt64) : SolanaM Unit := do
  SolanaM.require (ixLen >= 17) Err.invalidInstructionData
  let seller := a0
  AccountView.requireNonDup seller
  let curve ← nextDistinct seller
  let mint ← nextDistinct curve
  let sellerAta ← nextDistinct mint
  let t22 ← nextDistinct sellerAta
  SolanaM.require (← AccountView.isSigner seller) Err.missingRequiredSignature
  SolanaM.require (← AccountView.isWritable seller) Err.invalidAccountData
  checkCurve curve mint progId
  checkToken2022 t22
  let d := AccountView.dataPtr curve
  requireTrading (← loadU8 d offStatus)
  let tokensIn ← loadU64 ixPtr 1
  let minOut ← loadU64 ixPtr 9
  let realSol ← loadU64 d offReal
  let sold ← loadU64 d offSold
  let (gross, newReal, newSold) ← sellStep realSol sold tokensIn minOut
  -- the tokens are burnt first, by their holder
  tokenBurn t22 sellerAta mint seller tokensIn
  let curveLam ← AccountView.lamports curve
  let sellerLam ← AccountView.lamports seller
  let (newCurveLam, newSellerLam) ← moveLamports curveLam sellerLam gross
  AccountView.setLamports curve newCurveLam
  AccountView.setLamports seller newSellerLam
  storeU64 d offReal newReal
  storeU64 d offSold newSold
  log64 2 gross tokensIn newReal newSold

/-! Migration's 16 accounts live in a table on the stack (one word each), in this order. -/
abbrev mCranker : UInt64 := 0
abbrev mCurve : UInt64 := 8
abbrev mMint : UInt64 := 16
abbrev mWsolMint : UInt64 := 24
abbrev mCurveTok : UInt64 := 32
abbrev mCurveWsol : UInt64 := 40
abbrev mCurveLp : UInt64 := 48
abbrev mPool : UInt64 := 56
abbrev mAmmAuth : UInt64 := 64
abbrev mVaultA : UInt64 := 72
abbrev mVaultB : UInt64 := 80
abbrev mLpMint : UInt64 := 88
abbrev mSysProg : UInt64 := 96
abbrev mSplToken : UInt64 := 104
abbrev mT22 : UInt64 := 112
abbrev mAmm : UInt64 := 120

/-- The accounts of a migration. -/
structure MigrateAccounts where
  cranker : AccountView
  curve : AccountView
  mint : AccountView
  wsolMint : AccountView
  curveTok : AccountView
  curveWsol : AccountView
  curveLp : AccountView
  pool : AccountView
  ammAuth : AccountView
  vaultA : AccountView
  vaultB : AccountView
  lpMint : AccountView
  sysProg : AccountView
  splToken : AccountView
  t22 : AccountView
  amm : AccountView

/-- Walk and check the accounts of a migration (reads only). -/
@[noinline] def migrateAccounts (a0 : AccountView) (progId : Ptr) : SolanaM MigrateAccounts := do
  let cranker := a0
  AccountView.requireNonDup cranker
  let curve ← nextDistinct cranker
  let mint ← nextDistinct curve
  let wsolMint ← nextDistinct mint
  let curveTok ← nextDistinct wsolMint
  let curveWsol ← nextDistinct curveTok
  let curveLp ← nextDistinct curveWsol
  let pool ← nextDistinct curveLp
  let ammAuth ← nextDistinct pool
  let vaultA ← nextDistinct ammAuth
  let vaultB ← nextDistinct vaultA
  let lpMint ← nextDistinct vaultB
  let sysProg ← nextDistinct lpMint
  let splToken ← nextDistinct sysProg
  let t22 ← nextDistinct splToken
  let amm ← nextDistinct t22
  SolanaM.require (← AccountView.isSigner cranker) Err.missingRequiredSignature
  SolanaM.require (← AccountView.isSigner pool) Err.missingRequiredSignature
  checkCurve curve mint progId
  checkSystemProg sysProg
  checkTokenProg splToken
  checkToken2022 t22
  requireKey amm AMM_W0 AMM_W1 AMM_W2 AMM_W3
  requireKey wsolMint WSOL_W0 WSOL_W1 WSOL_W2 WSOL_W3
  -- the curve's three token accounts are the curve's own
  checkTokenAccount curveTok t22 mint curve
  checkTokenAccount curveWsol splToken wsolMint curve
  checkTokenAccount curveLp splToken lpMint curve
  return ⟨cranker, curve, mint, wsolMint, curveTok, curveWsol, curveLp, pool, ammAuth, vaultA, vaultB,
    lpMint, sysProg, splToken, t22, amm⟩

/-- Entry `i` of a CPI account table: account `off` of the migration table `t`. -/
@[inline] def putM (e i t off : UInt64) (w sg : UInt8) : SolanaM Unit := do
  putAcc e i (← loadU64 t off) w sg

/-- Lean AMM `OpenPool [0, bump, fee = 0]`. -/
@[noinline] def ammOpenPool (t : Ptr) (ammBump : UInt8) : SolanaM Unit := do
  let buf ← stackAlloc 184
  let e := buf
  let data := buf + 176
  putM e 0 t mPool 1 1
  putM e 1 t mAmmAuth 1 0
  putM e 2 t mMint 0 0
  putM e 3 t mWsolMint 0 0
  putM e 4 t mVaultA 0 0
  putM e 5 t mVaultB 0 0
  putM e 6 t mLpMint 0 0
  putM e 7 t mSysProg 0 0
  putM e 8 t mSplToken 0 0
  putM e 9 t mT22 0 0
  putM e 10 t mSplToken 0 0
  storeU8 data 0 0
  storeU8 data 1 ammBump
  storeU16 data 2 0
  cpiInvoke (← loadU64 t mAmm) e 11 data 4 0 0

/-- Lean AMM `Deposit [1, maxA, maxB, minShares = 0]`, the curve signing as the depositor. -/
@[noinline] def ammDeposit (t : Ptr) (maxA maxB : UInt64) (bump : UInt8) : SolanaM Unit := do
  let buf ← stackAlloc 328
  let e := buf
  let data := buf + 224
  let sbuf := buf + 256
  putM e 0 t mCurve 0 1
  putM e 1 t mPool 1 0
  putM e 2 t mAmmAuth 0 0
  putM e 3 t mMint 0 0
  putM e 4 t mWsolMint 0 0
  putM e 5 t mVaultA 1 0
  putM e 6 t mVaultB 1 0
  putM e 7 t mCurveTok 1 0
  putM e 8 t mCurveWsol 1 0
  putM e 9 t mLpMint 1 0
  putM e 10 t mCurveLp 1 0
  putM e 11 t mSplToken 0 0
  putM e 12 t mT22 0 0
  putM e 13 t mSplToken 0 0
  storeU8 data 0 1
  storeU64 data 1 maxA
  storeU64 data 9 maxB
  storeU64 data 17 0
  let curve ← loadU64 t mCurve
  let signers ← curveSigner sbuf (AccountView.dataPtr curve + offMint) bump
  cpiInvoke (← loadU64 t mAmm) e 14 data 25 signers 1

/-- Steps 1 and 2 of a migration: mint the pool's tokens, lock the mint, wrap the SOL. -/
@[noinline] def migrateFund (t : Ptr) (lp realSol : UInt64) (bump : UInt8) : SolanaM Unit := do
  let curve ← loadU64 t mCurve
  let mint ← loadU64 t mMint
  let t22 ← loadU64 t mT22
  let curveWsol ← loadU64 t mCurveWsol
  tokenMintToSigned t22 mint (← loadU64 t mCurveTok) curve lp tagCurv (AccountView.keyPtr mint) bump
  -- the SOL moves from the curve to its wrapped-SOL account; the next call (which locks the mint)
  -- carries both accounts, so the runtime sees the move whole
  let curveLam ← AccountView.lamports curve
  let wsolLam ← AccountView.lamports curveWsol
  let (newCurveLam, newWsolLam) ← moveLamports curveLam wsolLam realSol
  AccountView.setLamports curve newCurveLam
  AccountView.setLamports curveWsol newWsolLam
  setMintAuthorityNone t22 mint curve curveWsol bump
  syncNative (← loadU64 t mSplToken) curveWsol

/-- The CPI account table of a migration (one word per account, offsets `mCranker`…`mAmm`). -/
@[inline] def writeTable (t : Ptr) (m : MigrateAccounts) : SolanaM Unit := do
  storeU64 t mCranker m.cranker
  storeU64 t mCurve m.curve
  storeU64 t mMint m.mint
  storeU64 t mWsolMint m.wsolMint
  storeU64 t mCurveTok m.curveTok
  storeU64 t mCurveWsol m.curveWsol
  storeU64 t mCurveLp m.curveLp
  storeU64 t mPool m.pool
  storeU64 t mAmmAuth m.ammAuth
  storeU64 t mVaultA m.vaultA
  storeU64 t mVaultB m.vaultB
  storeU64 t mLpMint m.lpMint
  storeU64 t mSysProg m.sysProg
  storeU64 t mSplToken m.splToken
  storeU64 t mT22 m.t22
  storeU64 t mAmm m.amm

/-- Everything a migration does between its arithmetic and its final writes: mint the pool's tokens
and lock the mint, wrap the SOL, open the 0%-fee pool, deposit, burn every LP token. -/
@[noinline] def migrateEffects (t : Ptr) (lp realSol : UInt64) (bump ammBump : UInt8) : SolanaM UInt64 := do
  migrateFund t lp realSol bump
  ammOpenPool t ammBump
  ammDeposit t lp realSol bump
  let curveLp ← loadU64 t mCurveLp
  let lpAmount ← loadU64 (AccountView.dataPtr curveLp) 64
  burnSigned (← loadU64 t mSplToken) curveLp (← loadU64 t mLpMint) (← loadU64 t mCurve) lpAmount bump
  return lpAmount

@[noinline] def migrate (a0 : AccountView) (progId ixPtr : Ptr) (ixLen : UInt64) : SolanaM Unit := do
  SolanaM.require (ixLen >= 2) Err.invalidInstructionData
  let m ← migrateAccounts a0 progId
  let d := AccountView.dataPtr m.curve
  requireTrading (← loadU8 d offStatus)
  let realSol ← loadU64 d offReal
  let sold ← loadU64 d offSold
  let lp ← migrateStep realSol sold
  let bump ← loadU8 d offBump
  let ammBump ← loadU8 ixPtr 1
  let t ← stackAlloc 128
  writeTable t m
  let lpAmount ← migrateEffects t lp realSol bump ammBump
  storeU8 d offStatus statusMigrated
  storeU64 d offReal 0
  pubkeyCopy (d + offPool) (AccountView.keyPtr m.pool)
  log64 3 lp realSol lpAmount 0

def entrypoint (input : Ptr) : SolanaM Unit := do
  let (n, a0, ix, progId) ← Input.parseIxOnly input
  SolanaM.require (ix.len >= 1) Err.invalidInstructionData
  let op ← loadU8 ix.ptr 0
  if op == 0 then
    SolanaM.require (n == 5) Err.notEnoughAccountKeys
    initCurve a0 progId ix.ptr ix.len
  else if op == 1 then
    SolanaM.require (n == 6) Err.notEnoughAccountKeys
    buy a0 progId ix.ptr ix.len
  else if op == 2 then
    SolanaM.require (n == 5) Err.notEnoughAccountKeys
    sell a0 progId ix.ptr ix.len
  else if op == 3 then
    SolanaM.require (n == 16) Err.notEnoughAccountKeys
    migrate a0 progId ix.ptr ix.len
  else
    SolanaM.fail Err.invalidInstructionData

end Sorryless
