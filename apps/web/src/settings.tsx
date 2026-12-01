import { useEffect, useState } from "react";

/**
 * Per-browser settings: a custom RPC endpoint (empty = our /api/rpc proxy) and a priority fee in
 * micro-lamports per compute unit (0 = none). Stored in localStorage; read by sendAndConfirm.
 */
export interface Settings {
  rpc: string;
  priorityMicroLamports: number;
}

const KEY = "sorryless.settings";
const DEFAULTS: Settings = { rpc: "", priorityMicroLamports: 0 };
/** Upper bound on the priority fee we accept (5M µ-lamports/CU ≈ 1 SOL at 200k CU): protects against typos. */
export const MAX_PRIORITY = 5_000_000;

function load(): Settings {
  try {
    const j = JSON.parse(localStorage.getItem(KEY) ?? "null") as Partial<Settings> | null;
    if (!j) return DEFAULTS;
    const p = Number(j.priorityMicroLamports);
    return {
      rpc: typeof j.rpc === "string" ? j.rpc : "",
      priorityMicroLamports: Number.isFinite(p) && p >= 0 ? Math.min(MAX_PRIORITY, Math.floor(p)) : 0,
    };
  } catch {
    return DEFAULTS;
  }
}

let current: Settings = load();
const subs = new Set<(s: Settings) => void>();

export function getSettings(): Settings {
  return current;
}

export function saveSettings(next: Settings) {
  current = next;
  try {
    localStorage.setItem(KEY, JSON.stringify(next));
  } catch {}
  subs.forEach((f) => f(next));
}

export function useSettings(): Settings {
  const [s, setS] = useState(current);
  useEffect(() => {
    subs.add(setS);
    setS(current);
    return () => {
      subs.delete(setS);
    };
  }, []);
  return s;
}

/** Our proxy, used when no custom RPC is set. */
export const defaultRpc = () => `${location.origin}/api/rpc`;

const GENESIS: Record<string, string> = {
  "5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d": "mainnet",
  EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG: "devnet",
  "4uhcVJyU9pJkvQyS88uRDiswHXSCkY3zQawwpjk2NsNY": "testnet",
};

/** "https://…" (or http://localhost…) — the only URLs we let the browser send RPC requests to. */
export function rpcUrlError(url: string): string | null {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return "Not a valid URL.";
  }
  const local = ["localhost", "127.0.0.1", "[::1]"].includes(u.hostname);
  if (u.protocol !== "https:" && !(local && u.protocol === "http:")) return "Use an https:// URL.";
  return null;
}

/** Ask the endpoint for its genesis hash: it must answer, and be on the same cluster as the site. */
export async function checkRpc(url: string, cluster: string): Promise<{ ok: true; ms: number } | { ok: false; error: string }> {
  const bad = rpcUrlError(url);
  if (bad) return { ok: false, error: bad };
  const t = performance.now();
  try {
    const res = await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "getGenesisHash" }),
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) return { ok: false, error: `The endpoint answered HTTP ${res.status}.` };
    const j = (await res.json()) as { result?: string; error?: { message?: string } };
    if (!j.result) return { ok: false, error: j.error?.message ?? "No answer to getGenesisHash." };
    const net = GENESIS[j.result] ?? "an unknown cluster";
    const want = cluster === "mainnet-beta" ? "mainnet" : cluster;
    if (net !== want) return { ok: false, error: `This endpoint is on ${net}, the site is on ${want}.` };
    return { ok: true, ms: Math.round(performance.now() - t) };
  } catch (e) {
    const msg = (e as Error).name === "TimeoutError" ? "Timed out." : "Could not reach it (offline, or it blocks browser requests).";
    return { ok: false, error: msg };
  }
}
