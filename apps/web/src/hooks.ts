import { useEffect, useRef, useState } from "react";
import { api, liveUrl, type LiveMessage } from "./api";

// SOL/USD, shared by every component: one request per minute for the whole page. The last price
// is remembered in localStorage (up to a day old) so market caps show in USD on first paint.
const SOL_USD_KEY = "sorryless.solUsd";
function loadSolUsd(): number | null {
  try {
    const j = JSON.parse(localStorage.getItem(SOL_USD_KEY) ?? "null") as { usd: number; at: number } | null;
    return j && j.usd > 0 && Date.now() - j.at < 86_400_000 ? j.usd : null;
  } catch {
    return null;
  }
}
let solUsd: number | null = loadSolUsd();
const solUsdSubs = new Set<(v: number | null) => void>();
let solUsdTimer: ReturnType<typeof setTimeout> | null = null;
let solUsdFresh = false;
async function refreshSolUsd() {
  if (typeof document !== "undefined" && document.visibilityState !== "visible" && solUsdFresh) return;
  try {
    const { usd } = await api.solPrice();
    if (usd !== null && usd > 0) {
      solUsd = usd;
      solUsdFresh = true;
      try {
        localStorage.setItem(SOL_USD_KEY, JSON.stringify({ usd, at: Date.now() }));
      } catch {}
      solUsdSubs.forEach((f) => f(usd));
    }
  } catch {
    /* keep the last price */
  }
}
function scheduleSolUsd() {
  // retry soon while we have no live price, then once a minute
  solUsdTimer = setTimeout(async () => {
    await refreshSolUsd();
    if (solUsdSubs.size > 0) scheduleSolUsd();
    else solUsdTimer = null;
  }, solUsdFresh ? 60_000 : 8_000);
}

/** SOL price in USD (null until known or if the price source is down). */
export function useSolUsd(): number | null {
  const [v, setV] = useState(solUsd);
  useEffect(() => {
    solUsdSubs.add(setV);
    if (solUsd !== null) setV(solUsd);
    if (!solUsdTimer) {
      void refreshSolUsd();
      scheduleSolUsd();
    }
    return () => {
      solUsdSubs.delete(setV);
      if (solUsdSubs.size === 0 && solUsdTimer) {
        clearTimeout(solUsdTimer);
        solUsdTimer = null;
      }
    };
  }, []);
  return v;
}

/** "$12.35K"; "–" when unknown. */
export function fmtUsd(x: number | null | undefined): string {
  if (x == null || !Number.isFinite(x)) return "–";
  return "$" + (Math.abs(x) >= 1000 ? fmtNum(x) : x.toFixed(2));
}

/** Subscribe to the live feed (all events, or one mint's). Reconnects with backoff. */
export function useLive(onMessage: (m: LiveMessage) => void, mint?: string): boolean {
  const cb = useRef(onMessage);
  cb.current = onMessage;
  const [connected, setConnected] = useState(false);
  useEffect(() => {
    let ws: WebSocket | null = null;
    let closed = false;
    let retry = 0;
    let ping: ReturnType<typeof setInterval> | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const connect = () => {
      try {
        ws = new WebSocket(liveUrl(mint));
      } catch {
        return;
      }
      ws.onopen = () => {
        retry = 0;
        setConnected(true);
        ping = setInterval(() => ws?.readyState === 1 && ws.send("ping"), 30_000);
      };
      ws.onmessage = (e) => {
        if (typeof e.data !== "string" || e.data === "pong") return;
        try {
          cb.current(JSON.parse(e.data) as LiveMessage);
        } catch {}
      };
      ws.onclose = () => {
        setConnected(false);
        clearInterval(ping);
        if (!closed) timer = setTimeout(connect, Math.min(30_000, 1000 * 2 ** retry++));
      };
    };
    connect();
    return () => {
      closed = true;
      clearInterval(ping);
      clearTimeout(timer);
      ws?.close();
    };
  }, [mint]);
  return connected;
}

/** Run `fn` now and every `ms` while mounted (and the tab is visible). */
export function usePoll(fn: () => void | Promise<void>, ms: number, deps: unknown[]): void {
  const ref = useRef(fn);
  ref.current = fn;
  useEffect(() => {
    let stop = false;
    const tick = () => {
      if (!stop && document.visibilityState === "visible") void ref.current();
    };
    tick();
    const id = setInterval(tick, ms);
    return () => {
      stop = true;
      clearInterval(id);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ms, ...deps]);
}

export function timeAgo(ts: number): string {
  const s = Math.max(0, Math.floor(Date.now() / 1000 - ts));
  if (s < 60) return `${s}s ago`;
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  return `${Math.floor(s / 86400)}d ago`;
}

export const short = (a: string, n = 4) => (a.length > 2 * n + 1 ? `${a.slice(0, n)}…${a.slice(-n)}` : a);

export function fmtNum(x: number, digits = 2): string {
  if (!Number.isFinite(x)) return "–";
  const abs = Math.abs(x);
  if (abs >= 1e9) return (x / 1e9).toFixed(digits) + "B";
  if (abs >= 1e6) return (x / 1e6).toFixed(digits) + "M";
  if (abs >= 1e3) return (x / 1e3).toFixed(digits) + "K";
  return x.toFixed(digits);
}

/** Small prices like 0.0000000279 → "0.0₇279". */
export function fmtPrice(x: number | null | undefined): string {
  if (x === null || x === undefined || !Number.isFinite(x)) return "–";
  if (x === 0) return "0";
  if (x >= 0.001) return x.toPrecision(4);
  const s = x.toExponential(3); // e.g. 2.796e-8
  const [mant, exp] = s.split("e");
  const zeros = -Number(exp) - 1;
  const digits = mant.replace(".", "").replace(/0+$/, "");
  const sub = String(zeros)
    .split("")
    .map((d) => "₀₁₂₃₄₅₆₇₈₉"[Number(d)])
    .join("");
  return `0.0${sub}${digits}`;
}
