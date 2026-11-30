/**
 * End-to-end on a real validator with the SDK's own transaction builders:
 * create (Token-2022 + metadata + InitCurve + first buy) → trades → fill to TARGET → prepare → migrate
 * into the Lean AMM → swap on the pool. Checks every amount against the proven formulas.
 *
 *   solana-test-validator --reset \
 *     --bpf-program <PROGRAM_ID> build/sorryless.so \
 *     --bpf-program AMXwyCL9aEBrbEWdMEi1ro89VCwPhNrQPdeRkGCf9n8E vendor/lean_amm.so
 *   pnpm -C packages/sdk exec tsx scripts/e2e.ts <PROGRAM_ID> [rpc] [ammProgramId]
 */
import { Connection, Keypair, LAMPORTS_PER_SOL, PublicKey, Transaction } from "@solana/web3.js";
import {
  TARGET,
  buyEff,
  buyOut,
  sellOut,
  lpTokens,
  createTokenTx,
  buyTx,
  sellTx,
  prepareMigrateTxs,
  ammSwapTx,
  fetchCurve,
  fetchPool,
  tokenAta,
  parseEvents,
  decodeMintMetadata,
} from "../src/index.js";

const [programArg, rpc = "http://127.0.0.1:8899", ammArg] = process.argv.slice(2);
if (!programArg) throw new Error("usage: e2e.ts <PROGRAM_ID> [rpc] [amm]");
const programId = new PublicKey(programArg);
const ammProgramId = ammArg ? new PublicKey(ammArg) : undefined;
const conn = new Connection(rpc, "confirmed");

let passed = 0;
function check(what: string, cond: boolean) {
  if (!cond) throw new Error(`FAILED: ${what}`);
  passed++;
  console.log(`  ok   ${what}`);
}

async function send(tx: Transaction, payer: Keypair, extra: Keypair[] = []): Promise<string[]> {
  const { blockhash, lastValidBlockHeight } = await conn.getLatestBlockhash();
  tx.recentBlockhash = blockhash;
  tx.feePayer = payer.publicKey;
  tx.sign(payer, ...extra);
  const sig = await conn.sendRawTransaction(tx.serialize());
  await conn.confirmTransaction({ signature: sig, blockhash, lastValidBlockHeight }, "confirmed");
  const t = await conn.getTransaction(sig, { commitment: "confirmed", maxSupportedTransactionVersion: 0 });
  if (t?.meta?.err) throw new Error(`tx failed: ${JSON.stringify(t.meta.err)} ${t.meta.logMessages?.slice(-6).join("\n")}`);
  return t?.meta?.logMessages ?? [];
}

async function funded(sol: number): Promise<Keypair> {
  const k = Keypair.generate();
  const sig = await conn.requestAirdrop(k.publicKey, sol * LAMPORTS_PER_SOL);
  const bh = await conn.getLatestBlockhash();
  await conn.confirmTransaction({ signature: sig, ...bh }, "confirmed");
  return k;
}

async function tokenBalance(owner: PublicKey, mint: PublicKey): Promise<bigint> {
  const b = await conn.getTokenAccountBalance(tokenAta(owner, mint)).catch(() => null);
  return b ? BigInt(b.value.amount) : 0n;
}

async function main() {
  console.log(`e2e on ${rpc}, program ${programId.toBase58()}`);
  const creator = await funded(200);
  const mint = Keypair.generate();
  const first = 500_000_000n;
  const c = await createTokenTx({
    connection: conn, programId, creator: creator.publicKey, mint,
    name: "Lean Coin", symbol: "LEAN", uri: "https://example.org/lean.json", initialBuyLamports: first,
  });
  const logs = await send(c.tx, creator, c.signers);
  const evs = parseEvents(logs, programId);
  check(`create + first buy in one tx (events: ${evs.map((e) => e.kind).join(", ")})`, evs.length === 2);
  let st = await fetchCurve(conn as any, c.curve);
  check("curve trading, first buy counted exactly", !!st && st.status === 1 && st.realSol === first && st.sold === buyOut(0n, 0n, first));
  check("creator got Math.buyOut tokens", (await tokenBalance(creator.publicKey, mint.publicKey)) === buyOut(0n, 0n, first));
  const mi = await conn.getAccountInfo(mint.publicKey);
  const md = mi && decodeMintMetadata(mi.data);
  check(`on-mint metadata: ${md?.name} / ${md?.symbol}`, md?.name === "Lean Coin" && md?.symbol === "LEAN");

  const trader = await funded(150);
  st = (await fetchCurve(conn as any, c.curve))!;
  const out = buyOut(st.realSol, st.sold, 3n * BigInt(LAMPORTS_PER_SOL));
  await send(buyTx({ programId, buyer: trader.publicKey, mint: mint.publicKey, lamportsIn: 3n * BigInt(LAMPORTS_PER_SOL), minTokensOut: out }).tx, trader);
  check("buy 3 SOL = Math.buyOut", (await tokenBalance(trader.publicKey, mint.publicKey)) === out);
  st = (await fetchCurve(conn as any, c.curve))!;
  const half = out / 2n;
  const gross = sellOut(st.realSol, st.sold, half);
  const before = BigInt(await conn.getBalance(trader.publicKey));
  await send(sellTx({ programId, seller: trader.publicKey, mint: mint.publicKey, tokensIn: half, minLamportsOut: gross }).tx, trader);
  const after = BigInt(await conn.getBalance(trader.publicKey));
  check(`sell half = Math.sellOut ${gross} (minus the 5000-lamport tx fee)`, after - before === gross - 5000n);

  st = (await fetchCurve(conn as any, c.curve))!;
  const eff = buyEff(st.realSol, 100n * BigInt(LAMPORTS_PER_SOL));
  await send(buyTx({ programId, buyer: trader.publicKey, mint: mint.publicKey, lamportsIn: 100n * BigInt(LAMPORTS_PER_SOL), minTokensOut: 0n }).tx, trader);
  const full = (await fetchCurve(conn as any, c.curve))!;
  check(`filled: took ${eff} of 100 SOL, real SOL = TARGET`, full.realSol === TARGET && full.realSol - st.realSol === eff);

  const plan = await prepareMigrateTxs({ connection: conn, programId, cranker: creator.publicKey, mint: mint.publicKey, ammProgramId });
  let mlogs: string[] = [];
  for (const t of plan.txs) mlogs = await send(t.tx, creator, t.signers);
  check(`prepare + migrate (${plan.txs.length} txs)`, parseEvents(mlogs, programId).some((e) => e.kind === "migrate"));
  const pool = await fetchPool(conn as any, plan.pool.publicKey);
  const lp = lpTokens(full.realSol, full.sold);
  check(`pool reserves = (lpTokens ${lp}, ${TARGET})`, !!pool && pool.resA === lp && pool.resB === TARGET && pool.fee === 0);
  const mc = (await fetchCurve(conn as any, c.curve))!;
  check("curve migrated, pool recorded", mc.status === 2 && mc.pool.equals(plan.pool.publicKey));

  const amount = 1n * BigInt(LAMPORTS_PER_SOL);
  const want = (amount * pool!.resA) / (pool!.resB + amount);
  const tb = await tokenBalance(trader.publicKey, mint.publicKey);
  await send(ammSwapTx({ user: trader.publicKey, poolAddress: plan.pool.publicKey, pool: pool!, side: "buy", amountIn: amount, minOut: want, ammProgramId }).tx, trader);
  check(`AMM swap 1 SOL → ${want} tokens, 0% fee`, (await tokenBalance(trader.publicKey, mint.publicKey)) - tb === want);
  console.log(`\nall ${passed} e2e checks passed`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
