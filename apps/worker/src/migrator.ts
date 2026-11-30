/**
 * Auto-migrate keeper. `migrate` is permissionless: any signer may crank a complete curve. The Worker
 * holds a hot wallet (`CRANKER_KEY`) and migrates every curve the indexer has marked `complete`,
 * from the Helius webhook (right after the completing buy) and from the cron (fallback sweep).
 *
 * The pool and LP-mint keypairs of a migration are kept in `kv` until it succeeds, so a retry reuses
 * the accounts an earlier attempt created instead of paying their rent again. A D1 lease keeps the
 * webhook and the cron from cranking the same curve at once.
 */
import { Keypair, PublicKey, SystemProgram, Transaction } from "@solana/web3.js";
import { decodeCurve, findCurvePda, prepareMigrateTxs, type CurveState } from "@sorryless/sdk";
import type { Env } from "./env";
import { rpc } from "./rpc";

/** Lease on one curve's migration, in ms: longer than one attempt can take. */
const LEASE_MS = 3 * 60_000;
/** Most curves migrated per invocation (each takes a few transactions and confirmations). */
const MAX_PER_RUN = 2;
/** Below this the keeper doesn't start a migration: rent of the new accounts + fees ≈ 0.0145 SOL. */
const MIN_BALANCE = 20_000_000;

/** `CRANKER_KEY` as a solana-keygen JSON array of 64 bytes. */
export function crankerKeypair(env: Env): Keypair | null {
  if (!env.CRANKER_KEY) return null;
  try {
    const bytes = JSON.parse(env.CRANKER_KEY) as number[];
    return Keypair.fromSecretKey(Uint8Array.from(bytes));
  } catch {
    console.error("CRANKER_KEY: not a 64-byte JSON array");
    return null;
  }
}

const b64 = {
  enc: (b: Uint8Array) => btoa(String.fromCharCode(...b)),
  dec: (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0)),
};

async function accountExists(env: Env, key: PublicKey): Promise<boolean> {
  const r = await rpc<{ value: unknown | null }>(env, "getAccountInfo", [key.toBase58(), { encoding: "base64", commitment: "confirmed" }]);
  return !!r?.value;
}

async function readCurve(env: Env, curve: PublicKey): Promise<CurveState | null> {
  const r = await rpc<{ value: { data: [string, string] } | null }>(env, "getAccountInfo", [
    curve.toBase58(),
    { encoding: "base64", commitment: "confirmed" },
  ]);
  return r?.value ? decodeCurve(b64.dec(r.value.data[0])) : null;
}

async function balance(env: Env, key: PublicKey): Promise<number> {
  return (await rpc<{ value: number }>(env, "getBalance", [key.toBase58(), { commitment: "confirmed" }])).value;
}

/** Take the lease on `mint`'s migration; false if another run holds a live one. */
async function lease(env: Env, mint: string): Promise<boolean> {
  const now = Date.now();
  const r = await env.DB.prepare(
    "INSERT INTO kv (k, v) VALUES (?, ?) ON CONFLICT (k) DO UPDATE SET v = excluded.v WHERE CAST(kv.v AS INTEGER) < ?",
  )
    .bind(`migrate-lease:${mint}`, String(now + LEASE_MS), now)
    .run();
  return (r.meta.changes ?? 0) > 0;
}

async function release(env: Env, mint: string): Promise<void> {
  await env.DB.prepare("DELETE FROM kv WHERE k = ?").bind(`migrate-lease:${mint}`).run();
}

/** The pool / LP-mint keypairs of `mint`'s migration: the stored ones, or fresh ones (stored). */
async function migrationKeys(env: Env, mint: string): Promise<{ pool: Keypair; lpMint: Keypair }> {
  const k = `migrate-keys:${mint}`;
  const row = await env.DB.prepare("SELECT v FROM kv WHERE k = ?").bind(k).first<{ v: string }>();
  if (row) {
    const j = JSON.parse(row.v) as { pool: string; lpMint: string };
    return { pool: Keypair.fromSecretKey(b64.dec(j.pool)), lpMint: Keypair.fromSecretKey(b64.dec(j.lpMint)) };
  }
  const pool = Keypair.generate();
  const lpMint = Keypair.generate();
  await env.DB.prepare("INSERT INTO kv (k, v) VALUES (?, ?)")
    .bind(k, JSON.stringify({ pool: b64.enc(pool.secretKey), lpMint: b64.enc(lpMint.secretKey) }))
    .run();
  return { pool, lpMint };
}

/** Sign, send and wait for `confirmed`. Throws on a failed or unconfirmed transaction. */
async function sendAndConfirm(env: Env, tx: Transaction, signers: Keypair[]): Promise<string> {
  const { value } = await rpc<{ value: { blockhash: string; lastValidBlockHeight: number } }>(env, "getLatestBlockhash", [
    { commitment: "confirmed" },
  ]);
  tx.recentBlockhash = value.blockhash;
  const needed = new Set(tx.compileMessage().accountKeys.slice(0, tx.compileMessage().header.numRequiredSignatures).map((k) => k.toBase58()));
  tx.sign(...signers.filter((s) => needed.has(s.publicKey.toBase58())));
  const raw = b64.enc(tx.serialize());
  const sig = await rpc<string>(env, "sendTransaction", [raw, { encoding: "base64", preflightCommitment: "confirmed", maxRetries: 5 }]);
  for (let i = 0; i < 30; i++) {
    await new Promise((r) => setTimeout(r, 1500));
    const st = await rpc<{ value: ({ err: unknown; confirmationStatus?: string } | null)[] }>(env, "getSignatureStatuses", [[sig]]);
    const s = st.value[0];
    if (s?.err) throw new Error(`tx ${sig} failed: ${JSON.stringify(s.err)}`);
    if (s && (s.confirmationStatus === "confirmed" || s.confirmationStatus === "finalized")) return sig;
  }
  throw new Error(`tx ${sig} not confirmed in time`);
}

/** Migrate one curve, if it is complete. Returns the migrate signature, or null if nothing to do. */
export async function migrateMint(env: Env, cranker: Keypair, mintStr: string): Promise<string | null> {
  const programId = new PublicKey(env.PROGRAM_ID);
  const ammProgramId = new PublicKey(env.AMM_PROGRAM_ID);
  const mint = new PublicKey(mintStr);
  const [curvePda] = findCurvePda(mint, programId);

  const curve = await readCurve(env, curvePda);
  if (!curve || !curve.complete) return null;
  if (!(await lease(env, mintStr))) return null;
  try {
    const bal = await balance(env, cranker.publicKey);
    if (bal < MIN_BALANCE) {
      console.error(`keeper: balance ${bal / 1e9} SOL too low to migrate ${mintStr}; fund ${cranker.publicKey.toBase58()}`);
      return null;
    }
    const { pool, lpMint } = await migrationKeys(env, mintStr);
    const plan = await prepareMigrateTxs({
      connection: {
        getMinimumBalanceForRentExemption: (n: number) => rpc<number>(env, "getMinimumBalanceForRentExemption", [n]),
      } as never,
      programId,
      cranker: cranker.publicKey,
      mint,
      ammProgramId,
      pool,
      lpMint,
    });

    // Accounts an earlier attempt already created: drop the instructions that would create them again.
    const made = new Set<string>();
    for (const k of [pool.publicKey, lpMint.publicKey]) if (await accountExists(env, k)) made.add(k.toBase58());

    let sig = "";
    for (let i = 0; i < plan.txs.length; i++) {
      const last = i === plan.txs.length - 1;
      const { tx, signers } = plan.txs[i];
      if (!last && made.size) {
        tx.instructions = tx.instructions.filter(
          (ix) => !ix.keys.some((k) => made.has(k.pubkey.toBase58()) && (ix.programId.equals(SystemProgram.programId) || k.isWritable)),
        );
        if (tx.instructions.length === 0) continue;
      }
      if (last) {
        // someone else may have migrated it meanwhile
        const now = await readCurve(env, curvePda);
        if (!now?.complete) return null;
      }
      sig = await sendAndConfirm(env, tx, [cranker, ...signers]);
    }
    await env.DB.prepare("DELETE FROM kv WHERE k = ?").bind(`migrate-keys:${mintStr}`).run();
    console.log(`keeper: migrated ${mintStr} ${sig}`);
    return sig;
  } finally {
    await release(env, mintStr);
  }
}

/** Migrate the curves the indexer has marked complete (up to `MAX_PER_RUN`). */
export async function migrateCompleted(env: Env): Promise<number> {
  const cranker = crankerKeypair(env);
  if (!cranker || !env.PROGRAM_ID || !env.HELIUS_RPC_URL) return 0;
  const rows = await env.DB.prepare("SELECT mint FROM tokens WHERE status = 'complete' ORDER BY updated_slot ASC LIMIT ?")
    .bind(MAX_PER_RUN)
    .all<{ mint: string }>();
  let n = 0;
  for (const { mint } of rows.results ?? []) {
    try {
      if (await migrateMint(env, cranker, mint)) n++;
    } catch (e) {
      console.error(`keeper: migrate ${mint} failed`, String(e));
    }
  }
  return n;
}

/** The keeper's public state: its address (to fund) and balance. */
export async function keeperInfo(env: Env): Promise<{ enabled: boolean; address?: string; balanceSol?: number }> {
  const cranker = crankerKeypair(env);
  if (!cranker) return { enabled: false };
  const address = cranker.publicKey.toBase58();
  try {
    return { enabled: true, address, balanceSol: (await balance(env, cranker.publicKey)) / 1e9 };
  } catch {
    return { enabled: true, address };
  }
}
