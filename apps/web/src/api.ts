export interface AppConfig {
  cluster: string;
  programId: string;
  ammProgramId: string;
  buildSha256: string | null;
  githubUrl: string | null;
}

export type TokenStatus = "trading" | "complete" | "migrated";

export interface TokenRow {
  mint: string;
  curve: string;
  creator: string;
  name: string;
  symbol: string;
  uri: string;
  image: string | null;
  description: string | null;
  created_at: number;
  status: TokenStatus;
  real_sol: number;
  sold: number;
  pool: string | null;
  last_trade_at: number | null;
  last_price: number | null;
  mcap_sol: number;
  progress: number;
  /** latest pool reserves (migrated tokens; sampled every 30 s by the Worker) */
  pool_sol?: number | null;
  pool_tokens?: number | null;
  /** SOL volume (GET /api/tokens/:mint only): curve trades exact, AMM a lower bound from pool snapshots */
  vol_curve_sol?: number;
  vol_curve_24h_sol?: number;
  vol_amm_min_sol?: number;
  vol_amm_24h_min_sol?: number;
}

/** GET /api/stats: platform totals. AMM swaps are not indexed, so the AMM volume is a lower bound. */
export interface PlatformStats {
  vol_curve_sol: number;
  vol_curve_24h_sol: number;
  vol_amm_min_sol: number;
  vol_amm_24h_min_sol: number;
  trades: number;
  trades_24h: number;
  /** distinct wallets that traded on a bonding curve (AMM swaps are not indexed) */
  traders: number;
  traders_24h?: number;
  tokens: number;
  migrated: number;
}

export interface Trade {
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
  price: number;
  name?: string;
  symbol?: string;
  image?: string | null;
}

export interface Candle {
  t: number;
  o: number;
  h: number;
  l: number;
  c: number;
  v: number;
}

export type LiveMessage = { type: "trade"; trade: Trade } | { type: "token"; token: TokenRow };

async function json<T>(res: Response): Promise<T> {
  const body = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) throw new Error((body as { error?: string }).error ?? `HTTP ${res.status}`);
  return body;
}

/** Who can change the program's code (GET /api/program, read from chain). */
export interface ProgramInfo {
  deployed: boolean;
  mode: "immutable" | "upgradeable" | "unknown";
  authority: string | null;
  programData: string | null;
  lastDeploySlot: number | null;
  error?: string;
}

export const api = {
  config: () => fetch("/api/config").then((r) => json<AppConfig>(r)),
  tokens: (p: { sort?: string; status?: string; limit?: number; cursor?: string | null } = {}) => {
    const q = new URLSearchParams();
    if (p.sort) q.set("sort", p.sort);
    if (p.status) q.set("status", p.status);
    if (p.limit) q.set("limit", String(p.limit));
    if (p.cursor) q.set("cursor", p.cursor);
    return fetch(`/api/tokens?${q}`).then((r) => json<{ items: TokenRow[]; nextCursor: string | null }>(r));
  },
  token: async (mint: string): Promise<TokenRow | null> => {
    const r = await fetch(`/api/tokens/${mint}`);
    if (r.status === 404) return null;
    return json<TokenRow>(r);
  },
  trades: (mint: string, limit = 50) => fetch(`/api/tokens/${mint}/trades?limit=${limit}`).then((r) => json<{ items: Trade[] }>(r)),
  candles: (mint: string, tf: string) => fetch(`/api/tokens/${mint}/candles?tf=${tf}`).then((r) => json<{ tf: string; items: Candle[] }>(r)),
  stats: () => fetch("/api/stats").then((r) => json<PlatformStats>(r)),
  upload: (file: File) => {
    const fd = new FormData();
    fd.set("file", file);
    return fetch("/api/upload", { method: "POST", body: fd }).then((r) => json<{ key: string; url: string }>(r));
  },
  meta: (m: { name: string; symbol: string; description: string; image?: string; socials?: Record<string, string> }) =>
    fetch("/api/meta", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(m) }).then((r) =>
      json<{ key: string; uri: string }>(r),
    ),
  verify: () => fetch("/api/verify").then((r) => json<{ verified: boolean; error?: string; [k: string]: unknown }>(r)),
  program: () => fetch("/api/program").then((r) => json<ProgramInfo>(r)),
  solPrice: () => fetch("/api/sol-price").then((r) => json<{ usd: number | null }>(r)),
};

export function liveUrl(mint?: string): string {
  const proto = location.protocol === "https:" ? "wss:" : "ws:";
  return `${proto}//${location.host}/api/live${mint ? `?mint=${mint}` : ""}`;
}
