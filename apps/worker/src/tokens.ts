import type { Context } from "hono";
import { TARGET, marketCapSol, priceSolAt, spotPriceSol } from "@sorryless/sdk";
import type { AppEnv } from "./env";
import { poolPrice } from "./pools";

export interface TokenDbRow {
  mint: string;
  curve: string;
  creator: string;
  name: string;
  symbol: string;
  uri: string;
  image: string | null;
  description: string | null;
  created_at: number;
  status: string;
  real_sol: number;
  sold: number;
  pool: string | null;
  last_trade_at: number | null;
  last_price: number | null;
  updated_slot?: number;
}

export interface TradeDbRow {
  sig: string;
  ix_index: number;
  mint: string;
  side: "buy" | "sell";
  trader: string;
  sol: number;
  tokens: number;
  real_sol_after: number;
  sold_after: number;
  slot: number;
  ts: number;
}

const TARGET_N = Number(TARGET);
const MINT_RE = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

export function tokenView(r: TokenDbRow) {
  const real = BigInt(r.real_sol);
  const sold = BigInt(r.sold);
  const price = r.last_price ?? spotPriceSol(real, sold);
  const { updated_slot: _u, ...rest } = r;
  return {
    ...rest,
    last_price: price,
    mcap_sol: r.status === "migrated" && r.last_price ? r.last_price * 1e9 : marketCapSol(real, sold),
    progress: r.status === "migrated" ? 1 : Math.min(1, r.real_sol / TARGET_N),
  };
}

export function tradeView(t: TradeDbRow) {
  return { ...t, price: spotPriceSol(BigInt(t.real_sol_after), BigInt(t.sold_after)) };
}

const clampInt = (v: string | undefined, def: number, min: number, max: number) => {
  const n = Number.parseInt(v ?? "", 10);
  return Number.isFinite(n) ? Math.max(min, Math.min(max, n)) : def;
};

/** GET /api/tokens */
export async function listTokens(c: Context<AppEnv>): Promise<Response> {
  const sort = c.req.query("sort") ?? "new";
  const status = c.req.query("status");
  const limit = clampInt(c.req.query("limit"), 30, 1, 100);
  const offset = (() => {
    const cur = c.req.query("cursor");
    if (!cur) return 0;
    try {
      return clampInt(atob(cur), 0, 0, 100_000);
    } catch {
      return 0;
    }
  })();
  const order =
    sort === "mcap"
      ? "COALESCE(last_price, 0) DESC, created_at DESC"
      : sort === "progress"
        ? "real_sol DESC, created_at DESC"
        : sort === "active"
          ? "COALESCE(last_trade_at, 0) DESC, created_at DESC"
          : "created_at DESC, mint";
  const where: string[] = [];
  const binds: unknown[] = [];
  if (status && ["trading", "complete", "migrated"].includes(status)) {
    where.push("status = ?");
    binds.push(status);
  }
  const sql = `SELECT * FROM tokens ${where.length ? "WHERE " + where.join(" AND ") : ""} ORDER BY ${order} LIMIT ? OFFSET ?`;
  const { results } = await c.env.DB.prepare(sql)
    .bind(...binds, limit + 1, offset)
    .all<TokenDbRow>();
  const more = results.length > limit;
  const items = results.slice(0, limit).map(tokenView);
  c.header("cache-control", "public, max-age=2");
  return c.json({ items, nextCursor: more ? btoa(String(offset + limit)) : null });
}

/** GET /api/tokens/:mint */
export async function getToken(c: Context<AppEnv>): Promise<Response> {
  const mint = c.req.param("mint") ?? "";
  if (!MINT_RE.test(mint)) return c.json({ error: "invalid mint" }, 400);
  const row = await c.env.DB.prepare("SELECT * FROM tokens WHERE mint = ?").bind(mint).first<TokenDbRow>();
  if (!row) return c.json({ error: "not found" }, 404);
  const vol = await tokenVolume(c.env.DB, mint, row.status === "migrated");
  if (row.status !== "migrated") return c.json({ ...tokenView(row), ...vol });
  const snap = await c.env.DB.prepare("SELECT sol, tokens FROM pool_snaps WHERE mint = ? ORDER BY t DESC LIMIT 1")
    .bind(mint)
    .first<{ sol: number; tokens: number }>();
  return c.json({ ...tokenView(row), ...vol, pool_sol: snap?.sol ?? null, pool_tokens: snap?.tokens ?? null });
}

const DAY = 86_400;
const now = () => Math.floor(Date.now() / 1000);

/** Net SOL-reserve moves between pool snapshots: a lower bound on AMM volume (swaps are not indexed). */
const AMM_MOVES = `SELECT t, ABS(sol - LAG(sol) OVER (PARTITION BY mint ORDER BY t)) AS d FROM pool_snaps`;

/** SOL volume of one token: curve trades are exact; the AMM part (migrated tokens) is a lower bound. */
async function tokenVolume(db: D1Database, mint: string, migrated: boolean) {
  const since = now() - DAY;
  const curve = await db
    .prepare("SELECT COALESCE(SUM(sol), 0) AS all_sol, COALESCE(SUM(CASE WHEN ts >= ? THEN sol ELSE 0 END), 0) AS day_sol FROM trades WHERE mint = ?")
    .bind(since, mint)
    .first<{ all_sol: number; day_sol: number }>();
  let amm = { all_sol: 0, day_sol: 0 };
  if (migrated) {
    const r = await db
      .prepare(
        `SELECT COALESCE(SUM(d), 0) AS all_sol, COALESCE(SUM(CASE WHEN t >= ? THEN d ELSE 0 END), 0) AS day_sol
           FROM (${AMM_MOVES} WHERE mint = ?)`,
      )
      .bind(since, mint)
      .first<{ all_sol: number; day_sol: number }>();
    if (r) amm = r;
  }
  return {
    vol_curve_sol: (curve?.all_sol ?? 0) / 1e9,
    vol_curve_24h_sol: (curve?.day_sol ?? 0) / 1e9,
    vol_amm_min_sol: amm.all_sol / 1e9,
    vol_amm_24h_min_sol: amm.day_sol / 1e9,
  };
}

/** GET /api/stats — platform totals: SOL volume (curve exact, AMM lower bound), trades, tokens. */
export async function getStats(c: Context<AppEnv>): Promise<Response> {
  const since = now() - DAY;
  const [curve, amm, toks] = await c.env.DB.batch([
    c.env.DB.prepare(
      `SELECT COALESCE(SUM(sol), 0) AS all_sol, COUNT(*) AS n,
              COALESCE(SUM(CASE WHEN ts >= ?1 THEN sol ELSE 0 END), 0) AS day_sol,
              COALESCE(SUM(CASE WHEN ts >= ?1 THEN 1 ELSE 0 END), 0) AS day_n,
              COUNT(DISTINCT trader) AS traders,
              COUNT(DISTINCT CASE WHEN ts >= ?1 THEN trader END) AS traders_24h
         FROM trades`,
    ).bind(since),
    c.env.DB.prepare(
      `SELECT COALESCE(SUM(d), 0) AS all_sol, COALESCE(SUM(CASE WHEN t >= ? THEN d ELSE 0 END), 0) AS day_sol FROM (${AMM_MOVES})`,
    ).bind(since),
    c.env.DB.prepare(
      "SELECT COUNT(*) AS n, COALESCE(SUM(CASE WHEN status = 'migrated' THEN 1 ELSE 0 END), 0) AS migrated FROM tokens",
    ),
  ]);
  const cr = curve.results[0] as { all_sol: number; n: number; day_sol: number; day_n: number; traders: number; traders_24h: number };
  const ar = amm.results[0] as { all_sol: number; day_sol: number };
  const tr = toks.results[0] as { n: number; migrated: number };
  c.header("cache-control", "public, max-age=30");
  return c.json({
    vol_curve_sol: cr.all_sol / 1e9,
    vol_curve_24h_sol: cr.day_sol / 1e9,
    vol_amm_min_sol: ar.all_sol / 1e9,
    vol_amm_24h_min_sol: ar.day_sol / 1e9,
    trades: cr.n,
    trades_24h: cr.day_n,
    traders: cr.traders,
    traders_24h: cr.traders_24h,
    tokens: tr.n,
    migrated: tr.migrated,
  });
}

/** GET /api/tokens/:mint/trades */
export async function listTrades(c: Context<AppEnv>): Promise<Response> {
  const mint = c.req.param("mint") ?? "";
  if (!MINT_RE.test(mint)) return c.json({ error: "invalid mint" }, 400);
  const limit = clampInt(c.req.query("limit"), 50, 1, 200);
  const before = clampInt(c.req.query("before"), 0, 0, Number.MAX_SAFE_INTEGER);
  const stmt = before
    ? c.env.DB.prepare("SELECT * FROM trades WHERE mint = ? AND ts < ? ORDER BY ts DESC, slot DESC, ix_index DESC LIMIT ?").bind(mint, before, limit)
    : c.env.DB.prepare("SELECT * FROM trades WHERE mint = ? ORDER BY ts DESC, slot DESC, ix_index DESC LIMIT ?").bind(mint, limit);
  const { results } = await stmt.all<TradeDbRow>();
  return c.json({ items: results.map(tradeView) });
}

export const TIMEFRAMES: Record<string, number> = { "1m": 60, "5m": 300, "1h": 3600 };

/** Every timeframe the chart offers, in seconds. Candles are built from the trades themselves, so
second-level timeframes are exact (block times have one-second resolution). */
export const CHART_TIMEFRAMES: Record<string, number> = { "1s": 1, "15s": 15, "1m": 60, "5m": 300, "15m": 900, "1h": 3600 };

type Candle = { t: number; o: number; h: number; l: number; c: number; v: number };

/** GET /api/tokens/:mint/candles?tf=1s|15s|1m|5m|15m|1h */
export async function listCandles(c: Context<AppEnv>): Promise<Response> {
  const mint = c.req.param("mint") ?? "";
  if (!MINT_RE.test(mint)) return c.json({ error: "invalid mint" }, 400);
  const tf = c.req.query("tf") ?? "1m";
  const secs = CHART_TIMEFRAMES[tf];
  if (!secs) return c.json({ error: `tf must be one of ${Object.keys(CHART_TIMEFRAMES).join(", ")}` }, 400);
  // the latest 5000 trades, oldest first
  const { results } = await c.env.DB.prepare(
    `SELECT * FROM (SELECT side, sol, tokens, real_sol_after, sold_after, ts, slot, ix_index FROM trades WHERE mint = ?
       ORDER BY ts DESC, slot DESC, ix_index DESC LIMIT 5000) ORDER BY ts ASC, slot ASC, ix_index ASC`,
  )
    .bind(mint)
    .all<{ side: string; sol: number; tokens: number; real_sol_after: number; sold_after: number; ts: number }>();
  // price points: every curve trade, then (after migration) the 30 s pool snapshots
  const points: { ts: number; before: number; after: number; v: number }[] = results.map((r) => {
    const real = BigInt(Math.round(r.real_sol_after));
    const sold = BigInt(Math.round(r.sold_after));
    const sol = BigInt(Math.round(r.sol));
    const tok = BigInt(Math.round(r.tokens));
    const after = priceSolAt(real, sold);
    const before = r.side === "buy" ? priceSolAt(real - sol, sold - tok) : priceSolAt(real + sol, sold + tok);
    return { ts: r.ts, before, after, v: r.sol / 1e9 };
  });
  const { results: snaps } = await c.env.DB.prepare(
    "SELECT * FROM (SELECT t, sol, tokens FROM pool_snaps WHERE mint = ? ORDER BY t DESC LIMIT 5000) ORDER BY t ASC",
  )
    .bind(mint)
    .all<{ t: number; sol: number; tokens: number }>();
  let prevSol: number | null = null;
  for (const s of snaps) {
    const p = poolPrice(s.sol, s.tokens);
    // volume between snapshots is unknown; the net SOL reserve change is a lower bound
    points.push({ ts: s.t, before: p, after: p, v: prevSol === null ? 0 : Math.abs(s.sol - prevSol) / 1e9 });
    prevSol = s.sol;
  }
  const out: Candle[] = [];
  for (const r of points) {
    const { before, after } = r;
    const t = Math.floor(r.ts / secs) * secs;
    const last = out[out.length - 1];
    if (last && last.t === t) {
      last.h = Math.max(last.h, before, after);
      last.l = Math.min(last.l, before, after);
      last.c = after;
      last.v += r.v;
    } else {
      // a new candle opens where the last one closed, so the chart has no gaps in price
      const o = last ? last.c : before;
      out.push({ t, o, h: Math.max(o, after), l: Math.min(o, after), c: after, v: r.v });
    }
  }
  return c.json({ tf, items: out.slice(-1500) });
}
