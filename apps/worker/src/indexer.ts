import {
  TARGET,
  decodeMintMetadata,
  decodeTransactionEvents,
  priceSolAt,
  type DecodedEvent,
  type RawTransaction,
} from "@sorryless/sdk";
import type { Env } from "./env";
import { rpc, rpcBatch } from "./rpc";
import { readOwnMeta } from "./media";
import { liveStub } from "./live";
import { TIMEFRAMES, tokenView, tradeView, type TokenDbRow, type TradeDbRow } from "./tokens";

const TARGET_N = Number(TARGET);
type Msg = { message: string; mint?: string };

function b64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/** Name / symbol / uri from the mint's Token-2022 metadata, then image / description from the uri JSON. */
export async function fetchTokenMetadata(env: Env, mint: string) {
  const info = await rpc<{ value: { data: [string, string] } | null }>(env, "getAccountInfo", [
    mint,
    { encoding: "base64", commitment: "confirmed" },
  ]);
  if (!info?.value) return null;
  const md = decodeMintMetadata(b64ToBytes(info.value.data[0]));
  if (!md) return null;
  let image: string | null = null;
  let description: string | null = null;
  if (md.uri) {
    let json: Record<string, unknown> | null = await readOwnMeta(env.MEDIA, md.uri);
    if (!json && /^https:\/\//.test(md.uri)) {
      try {
        const res = await fetch(md.uri, { signal: AbortSignal.timeout(5000), headers: { accept: "application/json" } });
        const text = res.ok ? await res.text() : "";
        if (text.length < 64 * 1024) json = JSON.parse(text);
      } catch {
        json = null;
      }
    }
    if (json) {
      if (typeof json.image === "string" && /^https?:\/\//.test(json.image)) image = json.image.slice(0, 500);
      if (typeof json.description === "string") description = json.description.slice(0, 1000);
    }
  }
  return { name: md.name.slice(0, 64), symbol: md.symbol.slice(0, 16), uri: md.uri.slice(0, 300), image, description };
}

async function ensureToken(env: Env, d: DecodedEvent, msgs: Msg[]): Promise<void> {
  const ts = d.blockTime ?? Math.floor(Date.now() / 1000);
  const res = await env.DB.prepare(
    "INSERT OR IGNORE INTO tokens (mint, curve, creator, created_at, status, real_sol, sold, updated_slot) VALUES (?, ?, ?, ?, 'trading', 0, 0, 0)",
  )
    .bind(d.mint, d.curve, d.event.kind === "init" ? d.user : "", ts)
    .run();
  if (!res.meta.changes) {
    if (d.event.kind === "init") await env.DB.prepare("UPDATE tokens SET creator = ?, created_at = ? WHERE mint = ?").bind(d.user, ts, d.mint).run();
    return;
  }
  try {
    const md = await fetchTokenMetadata(env, d.mint);
    if (md) {
      await env.DB.prepare("UPDATE tokens SET name = ?, symbol = ?, uri = ?, image = ?, description = ? WHERE mint = ?")
        .bind(md.name, md.symbol, md.uri, md.image, md.description, d.mint)
        .run();
    }
  } catch (e) {
    console.warn("metadata fetch failed", d.mint, String(e));
  }
  const row = await env.DB.prepare("SELECT * FROM tokens WHERE mint = ?").bind(d.mint).first<TokenDbRow>();
  if (row) msgs.push({ message: JSON.stringify({ type: "token", token: tokenView(row) }) });
}

async function applyTrade(env: Env, d: DecodedEvent, msgs: Msg[]): Promise<void> {
  const ev = d.event;
  if (ev.kind !== "buy" && ev.kind !== "sell") return;
  const ts = d.blockTime ?? Math.floor(Date.now() / 1000);
  const ins = await env.DB.prepare(
    "INSERT OR IGNORE INTO trades (sig, ix_index, mint, side, trader, sol, tokens, real_sol_after, sold_after, slot, ts) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
  )
    .bind(d.signature, ev.invocation, d.mint, ev.kind, d.user, Number(ev.sol), Number(ev.tokens), Number(ev.realSol), Number(ev.sold), d.slot, ts)
    .run();
  if (!ins.meta.changes) return; // already indexed

  const after = priceSolAt(ev.realSol, ev.sold);
  const before =
    ev.kind === "buy" ? priceSolAt(ev.realSol - ev.sol, ev.sold - ev.tokens) : priceSolAt(ev.realSol + ev.sol, ev.sold + ev.tokens);
  const vol = Number(ev.sol) / 1e9;
  const stmts: D1PreparedStatement[] = [];
  for (const [tf, secs] of Object.entries(TIMEFRAMES)) {
    const t = Math.floor(ts / secs) * secs;
    stmts.push(
      env.DB.prepare(
        `INSERT INTO candles (mint, tf, t, o, h, l, c, v) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (mint, tf, t) DO UPDATE SET h = MAX(h, excluded.h), l = MIN(l, excluded.l), c = excluded.c, v = v + excluded.v`,
      ).bind(d.mint, tf, t, before, Math.max(before, after), Math.min(before, after), after, vol),
    );
  }
  stmts.push(
    env.DB.prepare(
      `UPDATE tokens SET real_sol = ?, sold = ?, last_price = ?, last_trade_at = ?, updated_slot = ?,
         status = CASE WHEN status = 'migrated' THEN status WHEN ? >= ? THEN 'complete' ELSE 'trading' END
       WHERE mint = ? AND updated_slot <= ?`,
    ).bind(Number(ev.realSol), Number(ev.sold), after, ts, d.slot, Number(ev.realSol), TARGET_N, d.mint, d.slot),
  );
  await env.DB.batch(stmts);

  const token = await env.DB.prepare("SELECT name, symbol, image FROM tokens WHERE mint = ?")
    .bind(d.mint)
    .first<{ name: string; symbol: string; image: string | null }>();
  const trade: TradeDbRow = {
    sig: d.signature,
    ix_index: ev.invocation,
    mint: d.mint,
    side: ev.kind,
    trader: d.user,
    sol: Number(ev.sol),
    tokens: Number(ev.tokens),
    real_sol_after: Number(ev.realSol),
    sold_after: Number(ev.sold),
    slot: d.slot,
    ts,
  };
  msgs.push({ message: JSON.stringify({ type: "trade", trade: { ...tradeView(trade), ...(token ?? {}) } }), mint: d.mint });
}

async function applyMigrate(env: Env, d: DecodedEvent, msgs: Msg[]): Promise<void> {
  if (d.event.kind !== "migrate") return;
  await env.DB.prepare(
    "UPDATE tokens SET status = 'migrated', pool = ?, real_sol = ?, updated_slot = MAX(updated_slot, ?) WHERE mint = ?",
  )
    .bind(d.pool ?? null, Number(d.event.realSol), d.slot, d.mint)
    .run();
  const row = await env.DB.prepare("SELECT * FROM tokens WHERE mint = ?").bind(d.mint).first<TokenDbRow>();
  if (row) msgs.push({ message: JSON.stringify({ type: "token", token: tokenView(row) }), mint: d.mint });
}

/** Index every launchpad event of the given transactions (idempotent by signature + invocation). */
export async function processTransactions(env: Env, txs: RawTransaction[]): Promise<number> {
  if (!env.PROGRAM_ID) return 0;
  const msgs: Msg[] = [];
  let n = 0;
  for (const tx of txs) {
    let events: DecodedEvent[];
    try {
      events = decodeTransactionEvents(tx, env.PROGRAM_ID);
    } catch (e) {
      console.warn("decode failed", String(e));
      continue;
    }
    for (const d of events) {
      await ensureToken(env, d, msgs);
      if (d.event.kind === "buy" || d.event.kind === "sell") await applyTrade(env, d, msgs);
      else if (d.event.kind === "migrate") await applyMigrate(env, d, msgs);
      n++;
    }
  }
  if (msgs.length) {
    try {
      await liveStub(env).broadcastMany(msgs);
    } catch (e) {
      console.warn("broadcast failed", String(e));
    }
  }
  return n;
}

/** Fetch transactions by signature (one batched RPC call per 25) in "json" encoding. */
export async function fetchTransactions(env: Env, sigs: string[]): Promise<RawTransaction[]> {
  const out: RawTransaction[] = [];
  for (let i = 0; i < sigs.length; i += 25) {
    const chunk = sigs.slice(i, i + 25);
    const res = await rpcBatch<RawTransaction>(
      env,
      chunk.map((s) => ({
        method: "getTransaction",
        params: [s, { encoding: "json", maxSupportedTransactionVersion: 0, commitment: "confirmed" }],
      })),
    );
    for (const t of res) if (t) out.push(t);
  }
  return out;
}

const LAST_SIG = "last_sig";
const MAX_PER_RUN = 100;

/**
 * Cron backfill: walk getSignaturesForAddress(PROGRAM_ID) back to the last processed signature,
 * then process the oldest unprocessed ones (up to MAX_PER_RUN per run) in chronological order.
 */
export async function backfill(env: Env): Promise<{ processed: number; pending: number }> {
  if (!env.PROGRAM_ID || !env.HELIUS_RPC_URL) return { processed: 0, pending: 0 };
  const last = (await env.DB.prepare("SELECT v FROM kv WHERE k = ?").bind(LAST_SIG).first<{ v: string }>())?.v ?? null;
  type SigInfo = { signature: string; err: unknown; slot: number };
  const newer: SigInfo[] = [];
  let before: string | undefined;
  // `until` names the last signature processed. An RPC that no longer knows it (pruned history,
  // a different node) answers "not found"; then walk without it and stop at it by hand if seen.
  // Re-processing is harmless: every write is idempotent by signature.
  let useUntil = !!last;
  for (let page = 0; page < 5; page++) {
    const opts: Record<string, unknown> = { limit: 1000, commitment: "confirmed" };
    if (useUntil) opts.until = last;
    if (before) opts.before = before;
    let sigs: SigInfo[];
    try {
      sigs = await rpc<SigInfo[]>(env, "getSignaturesForAddress", [env.PROGRAM_ID, opts]);
    } catch (e) {
      if (useUntil && /not found/i.test(String(e))) {
        useUntil = false;
        page--;
        continue;
      }
      throw e;
    }
    if (!useUntil && last) {
      const i = sigs.findIndex((x) => x.signature === last);
      if (i >= 0) {
        newer.push(...sigs.slice(0, i));
        break;
      }
    }
    newer.push(...sigs);
    if (sigs.length < 1000) break;
    before = sigs[sigs.length - 1].signature;
  }
  if (newer.length === 0) return { processed: 0, pending: 0 };
  const chrono = newer.reverse(); // oldest first
  const batch = chrono.slice(0, MAX_PER_RUN);
  const ok = batch.filter((s) => !s.err).map((s) => s.signature);
  const txs = await fetchTransactions(env, ok);
  const bySig = new Map(txs.map((t) => [t.transaction.signatures[0], t]));
  // keep chronological order
  await processTransactions(env, ok.map((s) => bySig.get(s)).filter((t): t is RawTransaction => !!t));
  // only advance past signatures whose transaction we could read
  let advanceTo: string | null = null;
  for (const s of batch) {
    if (!s.err && !bySig.has(s.signature)) break;
    advanceTo = s.signature;
  }
  if (advanceTo) {
    await env.DB.prepare("INSERT INTO kv (k, v) VALUES (?, ?) ON CONFLICT (k) DO UPDATE SET v = excluded.v").bind(LAST_SIG, advanceTo).run();
  }
  return { processed: batch.length, pending: chrono.length - batch.length };
}

/** Constant-time string comparison. */
export function safeEqual(a: string, b: string): boolean {
  const ea = new TextEncoder().encode(a);
  const eb = new TextEncoder().encode(b);
  let diff = ea.length ^ eb.length;
  for (let i = 0; i < Math.max(ea.length, eb.length); i++) diff |= (ea[i] ?? 0) ^ (eb[i] ?? 0);
  return diff === 0;
}

/**
 * Helius webhook body: an array of transactions. "raw" webhooks carry getTransaction-shaped objects
 * (with logs) which are indexed directly; "enhanced" ones carry only a signature, so those are fetched.
 */
export async function handleWebhook(env: Env, body: unknown): Promise<number> {
  const items = Array.isArray(body) ? body : [body];
  const raw: RawTransaction[] = [];
  const sigs: string[] = [];
  for (const it of items.slice(0, 200)) {
    if (!it || typeof it !== "object") continue;
    const o = it as Record<string, unknown>;
    if (o.meta && o.transaction && typeof o.transaction === "object" && "message" in (o.transaction as object)) {
      raw.push(o as unknown as RawTransaction);
    } else if (typeof o.signature === "string") {
      sigs.push(o.signature);
    }
  }
  if (sigs.length) raw.push(...(await fetchTransactions(env, sigs)));
  return processTransactions(env, raw);
}
