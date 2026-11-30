import type { Context } from "hono";
import type { AppEnv, Env } from "./env";

/** JSON-RPC methods the browser may call through /api/rpc. */
export const RPC_ALLOWLIST = new Set([
  "getAccountInfo",
  "getMultipleAccounts",
  "getLatestBlockhash",
  "sendTransaction",
  "simulateTransaction",
  "getSignatureStatuses",
  "getBalance",
  "getTokenAccountBalance",
  "getTokenAccountsByOwner",
  "getSignaturesForAddress",
  "getTransaction",
  "getMinimumBalanceForRentExemption",
  "getFeeForMessage",
  "getSlot",
  "getEpochInfo",
  "getRecentPrioritizationFees",
  "isBlockhashValid",
]);

export const RPC_MAX_BODY = 64 * 1024;
export const RPC_MAX_BATCH = 20;

type RpcReq = { jsonrpc?: string; id?: unknown; method?: unknown; params?: unknown };

function rpcError(id: unknown, code: number, message: string) {
  return { jsonrpc: "2.0", id: id ?? null, error: { code, message } };
}

/** Validate a JSON-RPC body (single or batch). Returns an error object or null. */
export function validateRpcBody(body: unknown): { status: number; error: unknown } | null {
  const reqs: RpcReq[] | null = Array.isArray(body) ? body : body && typeof body === "object" ? [body as RpcReq] : null;
  if (!reqs || reqs.length === 0) return { status: 400, error: rpcError(null, -32600, "invalid request") };
  if (reqs.length > RPC_MAX_BATCH) return { status: 400, error: rpcError(null, -32600, `batch too large (max ${RPC_MAX_BATCH})`) };
  for (const r of reqs) {
    if (!r || typeof r !== "object" || typeof r.method !== "string") return { status: 400, error: rpcError(r?.id, -32600, "invalid request") };
    if (!RPC_ALLOWLIST.has(r.method)) return { status: 403, error: rpcError(r.id, -32601, `method not allowed: ${r.method}`) };
  }
  return null;
}

/** POST /api/rpc */
export async function rpcProxy(c: Context<AppEnv>): Promise<Response> {
  if (!c.env.HELIUS_RPC_URL) return c.json(rpcError(null, -32000, "RPC not configured"), 503);
  const len = Number(c.req.header("content-length") ?? "0");
  if (len > RPC_MAX_BODY) return c.json(rpcError(null, -32600, "body too large"), 413);
  const text = await c.req.text();
  if (text.length > RPC_MAX_BODY) return c.json(rpcError(null, -32600, "body too large"), 413);
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    return c.json(rpcError(null, -32700, "parse error"), 400);
  }
  const bad = validateRpcBody(body);
  if (bad) return c.json(bad.error as object, bad.status as 400);
  const upstream = await fetch(c.env.HELIUS_RPC_URL, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: text,
  });
  return new Response(upstream.body, {
    status: upstream.status,
    headers: { "content-type": "application/json", "cache-control": "no-store" },
  });
}

/** Server-side JSON-RPC call to Helius. */
export async function rpc<T>(env: Env, method: string, params: unknown[]): Promise<T> {
  const res = await fetch(env.HELIUS_RPC_URL, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });
  if (!res.ok) throw new Error(`rpc ${method}: HTTP ${res.status}`);
  const j = (await res.json()) as { result?: T; error?: { message: string } };
  if (j.error) throw new Error(`rpc ${method}: ${j.error.message}`);
  return j.result as T;
}

/** Batched JSON-RPC call: one subrequest for many calls. Results in order (null on per-call error). */
export async function rpcBatch<T>(env: Env, calls: { method: string; params: unknown[] }[]): Promise<(T | null)[]> {
  if (calls.length === 0) return [];
  const res = await fetch(env.HELIUS_RPC_URL, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(calls.map((c, i) => ({ jsonrpc: "2.0", id: i, method: c.method, params: c.params }))),
  });
  if (!res.ok) throw new Error(`rpc batch: HTTP ${res.status}`);
  const arr = (await res.json()) as { id: number; result?: T; error?: unknown }[];
  const out: (T | null)[] = calls.map(() => null);
  for (const r of Array.isArray(arr) ? arr : []) if (typeof r.id === "number" && r.result !== undefined) out[r.id] = r.result;
  return out;
}
