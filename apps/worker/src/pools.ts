/**
 * Price of migrated tokens without indexing AMM swaps: every run reads the reserves of all migrated
 * pools in ONE getMultipleAccounts call (16 bytes each via dataSlice) and stores a snapshot when
 * they changed. The chart builds its post-migration candles from these snapshots.
 */
import type { Env } from "./env";
import { rpc } from "./rpc";

/** Offset of resA (token reserve, u64 LE) in a Lean AMM pool account; resB (SOL) follows. */
export const POOL_RES_OFFSET = 208;
const MAX_POOLS = 100; // getMultipleAccounts limit

/** SOL per whole token (9 vs 6 decimals); 0 if the token side is empty. */
export const poolPrice = (sol: number, tokens: number): number => (tokens > 0 ? (sol / tokens) * 1e-3 : 0);

/** { tokens, sol } from the 16-byte base64 dataSlice at POOL_RES_OFFSET, or null if malformed. */
export function parseReserves(b64: string): { tokens: number; sol: number } | null {
  const bin = atob(b64);
  if (bin.length < 16) return null;
  const bytes = new Uint8Array(16);
  for (let i = 0; i < 16; i++) bytes[i] = bin.charCodeAt(i);
  const v = new DataView(bytes.buffer);
  return { tokens: Number(v.getBigUint64(0, true)), sol: Number(v.getBigUint64(8, true)) };
}

export async function snapshotPools(env: Env): Promise<number> {
  if (!env.HELIUS_RPC_URL) return 0;
  const { results: pools } = await env.DB.prepare(
    "SELECT mint, pool FROM tokens WHERE status = 'migrated' AND pool IS NOT NULL ORDER BY COALESCE(last_trade_at, 0) DESC LIMIT ?",
  )
    .bind(MAX_POOLS)
    .all<{ mint: string; pool: string }>();
  if (!pools.length) return 0;
  const res = await rpc<{ value: ({ data: [string, string] } | null)[] }>(env, "getMultipleAccounts", [
    pools.map((p) => p.pool),
    { encoding: "base64", commitment: "confirmed", dataSlice: { offset: POOL_RES_OFFSET, length: 16 } },
  ]);
  const { results: lastRows } = await env.DB.prepare(
    `SELECT s.mint, s.sol, s.tokens FROM pool_snaps s
       JOIN (SELECT mint, MAX(t) t FROM pool_snaps GROUP BY mint) m ON m.mint = s.mint AND m.t = s.t`,
  ).all<{ mint: string; sol: number; tokens: number }>();
  const last = new Map(lastRows.map((r) => [r.mint, r]));
  const now = Math.floor(Date.now() / 1000);
  const stmts: D1PreparedStatement[] = [];
  pools.forEach((p, i) => {
    const acc = res.value[i];
    const r = acc ? parseReserves(acc.data[0]) : null;
    if (!r || r.tokens <= 0) return;
    const prev = last.get(p.mint);
    if (prev && prev.sol === r.sol && prev.tokens === r.tokens) return; // unchanged: no row
    const price = poolPrice(r.sol, r.tokens);
    stmts.push(
      env.DB.prepare("INSERT OR IGNORE INTO pool_snaps (mint, t, sol, tokens) VALUES (?, ?, ?, ?)").bind(p.mint, now, r.sol, r.tokens),
      env.DB.prepare("UPDATE tokens SET last_price = ?, last_trade_at = ? WHERE mint = ?").bind(price, now, p.mint),
    );
  });
  if (stmts.length) await env.DB.batch(stmts);
  return stmts.length / 2;
}
