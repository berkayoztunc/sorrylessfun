<p align="center">
  <a href="https://sorryless.fun"><img src="apps/web/public/logo.png" alt="Sorryless" width="140" /></a>
</p>

<h1 align="center">Sorryless</h1>

<p align="center">
  <b><a href="https://sorryless.fun">sorryless.fun</a></b> · Launch a token on Solana. Nobody takes a cut.
</p>

<p align="center">
  <a href="https://explorer.solana.com/address/7LkrYDeF8bdzVgaW3jRoa1ppbd27V4hVF8sZ7e2Z9Dyu">Solana Explorer</a> ·
  <a href="https://solscan.io/account/7LkrYDeF8bdzVgaW3jRoa1ppbd27V4hVF8sZ7e2Z9Dyu">Solscan</a> ·
  <a href="https://verify.osec.io/status/7LkrYDeF8bdzVgaW3jRoa1ppbd27V4hVF8sZ7e2Z9Dyu">OtterSec verified ✓</a> ·
  <a href="https://sorryless.fun/proofs">Proofs</a>
</p>

Sorryless is a fee-free bonding-curve launchpad whose on-chain program is written in **Lean 4**,
proven in Lean's kernel, and compiled straight to Solana bytecode (sBPF v3) by
[lean-svm](https://github.com/aeyakovenko/lean-svm). In Lean, `sorry` is how you skip a proof.
This program has none.

- **0%** to launch, **0%** to trade, **0%** on the pool a token graduates to.
- At **85 SOL** a curve migrates, in one permissionless transaction, into a 0%-fee pool on
  [Lean AMM](https://github.com/MidTermDev/lean-amm). Every LP token is burned and the mint authority
  is removed, so the liquidity is locked and the supply is fixed for good.
- **49 theorems** about the program, checked by Lean's kernel, including whole-instruction proofs of
  `InitCurve`, `Buy`, `Sell` and `Migrate` *as compiled*.
- No config account, no admin instruction, no fee switch. The parameters are compiled into the program.

| | |
|---|---|
| Program build | `build/sorryless.so`: 17,808 bytes, sBPF v3, zero heap, sha256 `f06faba51b70ca310a4dff37e973f338a93a2522669cdfc71438ab8b2c0879e1` (mainnet AMM id compiled in) |
| Mainnet program | `7LkrYDeF8bdzVgaW3jRoa1ppbd27V4hVF8sZ7e2Z9Dyu` · [Solana Explorer](https://explorer.solana.com/address/7LkrYDeF8bdzVgaW3jRoa1ppbd27V4hVF8sZ7e2Z9Dyu) · [Solscan](https://solscan.io/account/7LkrYDeF8bdzVgaW3jRoa1ppbd27V4hVF8sZ7e2Z9Dyu) · [OtterSec verified build](https://verify.osec.io/status/7LkrYDeF8bdzVgaW3jRoa1ppbd27V4hVF8sZ7e2Z9Dyu) |
| IDL | [`idl.json`](idl.json), also on chain in the program-metadata account (`npx @solana-program/program-metadata fetch idl 7LkrYDeF8bdzVgaW3jRoa1ppbd27V4hVF8sZ7e2Z9Dyu`) |
| Lean AMM | migrations go into `AMXwyCL9aEBrbEWdMEi1ro89VCwPhNrQPdeRkGCf9n8E` |
| Devnet | program `ExMzXnDJcaZnm5Tjg9NrT2eaCpAukhTfNvWJ5jUsFeLU`, with its own Lean AMM copy at `7YFp3RDusNHHnHotGLpdpLX8sdEZz5fa57j89e4QR4Ra` |
| Compute units | InitCurve 5.4k · Buy 5.6k · Sell 4.6k · Migrate 22.6k |
| Tests | 80 LiteSVM checks against the real SPL Token, Token-2022, ATA and Lean AMM programs, plus an end-to-end run on a local validator |

---

## How it works

* **Curve.** A virtual constant product with `V0 = 30 SOL` and `T0 = 1.073B` tokens (6 decimals). Buying
  stops at `TARGET = 85 SOL` of real SOL. The curve stores only `realSol` and `sold`. The virtual
  reserves are always derived as `V0 + realSol` and `T0 − sold`, so they cannot drift from what was
  actually paid and sold.
* **Tokens.** Token-2022 mints with their metadata on the mint (MetadataPointer and TokenMetadata
  extensions). In the create transaction the creator makes the mint, makes its metadata immutable and
  hands the mint authority to the curve PDA `["curv", mint]`. `InitCurve` refuses any mint that has a
  freeze authority, a premint, the wrong decimals, or any extension other than the metadata ones.
* **Buy** mints tokens. The SOL taken is clamped so `realSol` never passes `TARGET`, and only the
  lamports actually used are taken. **Sell** burns the tokens and pays lamports out of the curve.
* **Migrate** is permissionless: anyone can run it once `realSol == TARGET`. In one transaction it:
  1. Mints `lpTokens = realSol·(T0−sold)/(V0+realSol)` to the curve, so the pool opens at the curve's
     last price.
  2. Sets the mint authority to None.
  3. Wraps the SOL.
  4. Opens a Lean AMM pool with fee 0 and deposits both sides, with the curve PDA signing.
  5. Burns every LP token.

The UI and the API are **one Cloudflare Worker**: the static React app plus `/api/*` (RPC proxy,
metadata and image storage on R2, a D1 index of every trade, a live feed on a Durable Object, and a
cron backfill).

---

## Why the code on chain is the code that was proven

A proof is only worth something if it is about the bytes that actually run. Sorryless ties the two
together in seven links, and anyone can check each one.

1. **The proofs are about the executed functions, not a model.** `Sorryless/Program.lean` computes every
   amount with three step functions in the `SolanaM` monad, on 64-bit words with 128-bit products.
   `Sorryless/Verify.lean` proves that whenever one of them succeeds, its results equal the formulas of
   `Sorryless/Math.lean` exactly: no overflow, no wrap, no rounding drift. `Sorryless/Handlers.lean` then
   proves whole instructions (`initCurve_ok`, `buy_ok`, `sell_ok`, `migrate_ok`, `moveLamports_ok`):
   the checks each instruction makes on its accounts, the state it writes, and the lamports it moves.
2. **The proofs hold whatever the called programs do.** The instruction proofs take the CPI handler as
   an arbitrary function, so they do not assume anything about System, Token-2022 or Lean AMM.
3. **Lean's kernel checks every proof.** `lake build` fails on any proof that does not check.
4. **No shortcuts.** `scripts/check-axioms.sh` (`make axioms`) rejects `sorry`, `admit`,
   `native_decide` and any `axiom` in the sources. It also runs `#print axioms` on all 49 theorems
   (`scripts/Axioms.lean`) and fails unless each one rests only on Lean's three standard axioms
   (`propext`, `Quot.sound`, `Classical.choice`) and lean-svm's `bv_decide` lemmas.
5. **No binary without the proofs.** `make` builds `build/sorryless.so` only after steps 3 and 4 pass.
   lean-svm compiles the same `Sorryless.Program` the theorems are about.
6. **The build is reproducible and published.** `verify/Dockerfile` pins Debian by digest and the Lean
   toolchain by sha256. Its `cargo build-sbf` is `make`, so OtterSec's verified build re-runs every
   proof before it compares hashes. A program with the "verified" mark on Solscan or Solana Explorer was
   built from a public commit of this repository, and that commit's proofs all passed.
7. **Anyone can compare by hand.** `make onchain PROGRAM=<id>` dumps the deployed
   program and checks it byte for byte against a local build of the current commit (trailing account
   padding must be zeros).

Then there is who can change the code. The program has no admin instruction, but a Solana program has
an **upgrade authority** until that authority is removed. At launch the authority is the deploying
(hardware) wallet; it then moves to a Squads multisig with a time lock, and is set to None (`--final`)
once the program has settled (see
[Upgrade policy](#upgrade-policy)). The site reads the authority from chain and shows
it on [/proofs](https://sorryless.fun/proofs) (`GET /api/program`).

### What the proofs trust

These sit outside the proofs and are trusted:

- Lean's kernel and compiler, lean-svm's code generator, and the Solana runtime.
- The behaviour of System, SPL Token, Token-2022 and Lean AMM. The proofs hold whatever they do, but
  whether a migration's pool behaves as expected depends on Lean AMM; that is covered by the LiteSVM
  suite (80 checks, including a 600-operation random run and a full migration) and an end-to-end run
  on a real validator.
- The instruction proofs assume the runtime lays accounts out without wrapping the 64-bit address
  space (with the signer's entry before the curve's), as Solana does.

---

## Proofs

Full list with statements: [docs/THEOREMS.md](docs/THEOREMS.md), also shown on
[/proofs](https://sorryless.fun/proofs).

| Theorem | Statement |
|---|---|
| `cp_keeps_k` | a constant-product trade never lowers `x·y` |
| `buy_keeps_inv`, `sell_keeps_inv`, `inv_init` | `Inv`: `V0·T0 ≤ (V0+r)(T0−s)` holds from launch through every trade |
| `sell_solvent` | under `Inv`, any sell of sold tokens pays `≤ realSol`, so everyone can always sell |
| `round_trip_no_profit` | buying and then selling straight back returns at most what was paid |
| `buy_within_target`, `buyEff_le` | `realSol ≤ TARGET`; a buy never takes more than the buyer offered |
| `buy_raises_price`, `sell_lowers_price` | the spot price moves in the direction of the trade |
| `lp_price_continuity` | the pool's opening price is at least the curve's last price, and lower than that price would be with one more token |
| `total_supply_bound` | tokens sold plus pool tokens `< T0` |
| `zero_fee` | outputs depend only on the reserves and the input |
| **`buyStep_ok`, `sellStep_ok`, `migrateStep_ok`** | **for the executed `SolanaM` functions:** on success, every result equals the `Math` formula (no overflow or wrap) and `Inv` carries over |
| `buyStep_complete`, `sellStep_complete`, `migrateStep_incomplete`, `requireTrading_migrated` | the state machine: a complete curve refuses trades, an incomplete one refuses migration, and a migrated one refuses everything |
| `buyOut_mono`, `sellOut_mono` | more SOL never buys fewer tokens; more tokens never sell for less |
| `earlier_buy_never_helps` | whoever buys before you can only lower what your SOL buys |
| `buy_pays_at_least_spot`, `sell_gets_at_most_spot` | the average trade price is on the right side of the pre-trade spot price |
| `split_buy_no_gain` | splitting a buy in two never gets more tokens (rounding cannot be farmed) |
| **`initCurve_ok`** | **whole instruction:** creator signed, curve was a bare system account, mint fit to launch (authority = curve, supply 0, no freeze, 6 decimals); the curve starts at magic / trading / real 0 / sold 0 |
| **`buy_ok`, `buy_ok_math`** | **whole instruction, for every behaviour of the called programs:** curve, Token-2022, system program and signature checked on the input; the stored real SOL and sold are exactly `r + buyEff` and `s + buyOut`; `Inv` carries over |
| **`sell_ok`, `sell_ok_math`** | **whole instruction:** checks as above; stored state = `sellOut` formulas; exactly `sellOut` lamports move curve → seller, their sum unchanged, curve never below rent, curve surplus over real SOL unchanged |
| **`migrate_ok`, `migrate_ok_math`** | **whole instruction:** AMM program id, WSOL mint, token programs, the curve's own token accounts and both signatures checked; only at `TARGET`; the pool gets `lpTokens`; the curve is left migrated with real SOL 0 |
| `moveLamports_ok` | every lamport the program moves itself is conserved; the curve keeps its rent |

---

## Repository

```
Sorryless/Math.lean       the curve over Nat + its theorems     Sorryless/Verify.lean   theorems on the executed 64-bit code
Sorryless/Program.lean    instructions, checks, step functions  Sorryless/Handlers.lean whole-instruction theorems
Sorryless/Cpi.lean        invoke_signed, SetAuthority, Burn…    Sorryless/AmmId.lean    generated: the AMM to migrate into
scripts/                  axiom gate, onchain check, gen-amm-id, local stack
tests/                    LiteSVM suite (real Token / Token-2022 / ATA + vendor/lean_amm.so)
verify/                   solana-verify build image (cargo build-sbf → make, so the proofs gate the build)
packages/sdk              TypeScript: formulas, PDAs, instruction and transaction builders, log parser, theorem table
apps/worker               Cloudflare Worker (Hono): static app + /api
apps/web                  Vite + React app
idl.json                  the program interface (instructions, Curve account, errors), as uploaded on chain
docs/THEOREMS.md          every theorem with its statement (generated)
docs/logo.png             the logo; scripts/gen-brand.py makes the favicon, app icons and link preview from it
```

## Build and test

Requirements: elan (Lean `v4.36.0` is pinned by `lean-toolchain`), Rust, Solana CLI **4.x or later**
(sBPF v3), Node 20+ with pnpm, wrangler 4, and for verified builds Docker plus
`cargo install solana-verify`.

```sh
make                 # lake build (kernel-checks every proof) + axiom gate + lean-svm → build/sorryless.so, prints sha256
make axioms          # #print axioms for every theorem; fails on sorry or a custom axiom
make test            # LiteSVM: 80 checks, incl. a 600-op random run and a full migration into Lean AMM
make amm AMM=<id>    # build against another Lean AMM deployment (devnet / localnet)
pnpm install && pnpm test && pnpm typecheck
scripts/local.sh     # whole stack locally: validator with both programs, Worker, indexer, demo tokens
```

---

## Upgrade policy

A Solana program can be changed by its **upgrade authority** until that authority is removed. Sorryless
has no admin instruction, so this is the only key that matters, and its path is fixed:

1. **Launch:** the authority is the deploying hardware wallet, used for nothing else.
2. **Then:** it moves to a **Squads v4 multisig** (at least 2-of-3, keys held by different people) with a
   **time lock**, so any upgrade is public for a day or more before it can run. Upgrades go through a
   buffer whose hash every member checks against a build of the public commit before approving.
3. **Finally:** once the program has run unchanged long enough, the multisig sets the authority to
   None. From then on no one can change the code the theorems are about.

Every deployed version is built from a public commit and carries OtterSec's verified-build record.

## Check it yourself

```sh
solana program show 7LkrYDeF8bdzVgaW3jRoa1ppbd27V4hVF8sZ7e2Z9Dyu -um   # "Authority:" is the current upgrade authority (or none)
make onchain PROGRAM=7LkrYDeF8bdzVgaW3jRoa1ppbd27V4hVF8sZ7e2Z9Dyu      # deployed bytes == this commit's proven build? (mainnet)
curl https://verify.osec.io/status/7LkrYDeF8bdzVgaW3jRoa1ppbd27V4hVF8sZ7e2Z9Dyu   # OtterSec's verified build of this repository
```

The site shows the same on [sorryless.fun/proofs](https://sorryless.fun/proofs): the program id, the
build hash, the verified-build status and the upgrade authority, read live from chain.
