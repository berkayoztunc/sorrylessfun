import { useCallback, useEffect, useMemo, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { THEOREMS_PROVEN } from "@sorryless/sdk";
import { api, type LiveMessage, type PlatformStats, type TokenRow, type Trade } from "../api";
import { StatusBadge, TokenCard, TokenImage, Spinner } from "../components/bits";
import { Container, Sheet } from "../components/Layout";
import { fmtNum, fmtUsd, short, timeAgo, useLive, usePoll, useSolUsd } from "../hooks";
import { useConfig } from "../config";
import { clusterLabel } from "../solana";

const SORTS = [
  { id: "new", label: "New" },
  { id: "mcap", label: "Market cap" },
  { id: "progress", label: "Progress" },
  { id: "active", label: "Active" },
] as const;
const STATUSES = [
  { id: "", label: "All" },
  { id: "trading", label: "Bonding" },
  { id: "complete", label: "Complete" },
  { id: "migrated", label: "Migrated" },
] as const;

export function Home() {
  const cfg = useConfig();
  const solUsd = useSolUsd();
  const [sort, setSort] = useState<string>("new");
  const [status, setStatus] = useState<string>("");
  const [items, setItems] = useState<TokenRow[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [flash, setFlash] = useState<string | null>(null);
  const [q, setQ] = useState("");
  const [recent, setRecent] = useState<Trade[]>([]);
  const [view, setView] = useState<"list" | "grid">("grid");
  const navigate = useNavigate();
  const shown = useMemo(() => {
    const k = q.trim().toLowerCase();
    if (!k) return items;
    return items.filter((t) => [t.name, t.symbol, t.mint].some((v) => v?.toLowerCase().includes(k)));
  }, [items, q]);

  const load = useCallback(
    async (more = false) => {
      setLoading(true);
      setError(null);
      try {
        const r = await api.tokens({ sort, status: status || undefined, limit: 30, cursor: more ? cursor : null });
        setItems((prev) => (more ? [...prev, ...r.items] : r.items));
        setCursor(r.nextCursor);
      } catch (e) {
        setError(String((e as Error).message));
      } finally {
        setLoading(false);
      }
    },
    [sort, status, cursor],
  );

  useEffect(() => {
    void load(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sort, status]);

  const onLive = useCallback(
    (m: LiveMessage) => {
      if (m.type === "trade") {
        setItems((prev) =>
          prev.map((x) =>
            x.mint === m.trade.mint
              ? {
                  ...x,
                  real_sol: m.trade.real_sol_after,
                  sold: m.trade.sold_after,
                  last_price: m.trade.price,
                  mcap_sol: m.trade.price * 1e9,
                  progress: Math.min(1, m.trade.real_sol_after / 85e9),
                  last_trade_at: m.trade.ts,
                }
              : x,
          ),
        );
        setFlash(m.trade.mint);
        setRecent((r) => [m.trade, ...r.filter((x) => x.sig !== m.trade.sig)].slice(0, 12));
        setTimeout(() => setFlash((f) => (f === m.trade.mint ? null : f)), 1200);
      } else if (m.type === "token") {
        setItems((prev) => {
          const i = prev.findIndex((x) => x.mint === m.token.mint);
          if (i >= 0) return prev.map((x) => (x.mint === m.token.mint ? m.token : x));
          if (sort === "new" && (!status || status === m.token.status)) return [m.token, ...prev];
          return prev;
        });
      }
    },
    [sort, status],
  );
  useLive(onLive);

  return (
    <>
      <Container className="pb-8 pt-8 sm:pt-10">
        <div className="grid items-center gap-8 lg:grid-cols-[1.1fr_1fr]">
          <div>
            <Link
              to="/proofs"
              className="inline-flex items-center gap-2.5 rounded-full bg-tile py-1 pl-1.5 pr-3.5 font-pixel text-[11px] uppercase tracking-[0.06em] text-on-2 shadow-[inset_0_0_0_1px_var(--on-line)] transition hover:text-on"
            >
              <span className="rounded-full bg-on px-2 py-0.5 text-page">Lean 4</span>
              {THEOREMS_PROVEN} theorems · 0 sorry · {clusterLabel(cfg.cluster)}
              <span aria-hidden>→</span>
            </Link>
            <h1 className="display mt-5 text-[40px] text-on sm:text-[56px]">
              Launch a token.
              <br />
              <span className="hero-shine">Nobody takes a cut.</span>
            </h1>
            <p className="mt-4 max-w-lg text-[15.5px] leading-relaxed text-on-2">
              A bonding curve <span className="text-on">proven in Lean 4</span>. 0% to launch, 0% to trade, graduates at 85 SOL to a
              0%-fee pool with the LP burned.
            </p>
            <div className="mt-6 flex flex-wrap items-center gap-3">
              <Link to="/create" className="btn-on px-6">
                Launch a token →
              </Link>
              <Link to="/proofs" className="btn-ghost-on">
                Read the proofs
              </Link>
            </div>
            <HeroFigures items={items} solUsd={solUsd} />
          </div>
          <FeaturedCurve featured={[...items].filter((x) => x.status !== "migrated").sort((x, y) => y.progress - x.progress)[0]} solUsd={solUsd} />
        </div>
      </Container>
      <Ticker items={items} trades={recent} solUsd={solUsd} />

      <Sheet>
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <div className="eyebrow">Live on {clusterLabel(cfg.cluster)}</div>
            <h2 className="mt-1.5 flex items-baseline gap-2 font-display text-[28px] font-semibold tracking-tight">
              Tokens <span className="font-mono text-sm font-normal text-muted">{shown.length}</span>
            </h2>
          </div>
          <label className="relative w-full sm:w-72">
            <svg aria-hidden viewBox="0 0 20 20" className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" fill="none" stroke="currentColor" strokeWidth="2">
              <circle cx="9" cy="9" r="6" />
              <path d="m14 14 4 4" strokeLinecap="round" />
            </svg>
            <input className="input pl-10" placeholder="Search name, symbol or mint" value={q} onChange={(e) => setQ(e.target.value)} />
          </label>
        </div>
        <div className="mt-5 flex flex-wrap items-center gap-2">
          <div className="seg" aria-label="Sort">
            {SORTS.map((s) => (
              <button key={s.id} onClick={() => setSort(s.id)} className={sort === s.id ? "on" : ""}>
                {s.label}
              </button>
            ))}
          </div>
          <div className="seg" aria-label="Status">
            {STATUSES.map((s) => (
              <button key={s.id} onClick={() => setStatus(s.id)} className={status === s.id ? "on" : ""}>
                {s.label}
              </button>
            ))}
          </div>
          <div className="seg ml-auto" aria-label="View">
            {(["list", "grid"] as const).map((v) => (
              <button key={v} onClick={() => setView(v)} className={view === v ? "on" : ""} aria-label={v}>
                {v === "list" ? "☰ List" : "▦ Grid"}
              </button>
            ))}
          </div>
        </div>

        {error && <div className="mt-6 text-sm text-danger">Could not load tokens: {error}</div>}

        {view === "list" ? (
          <div className="mt-6 overflow-x-auto">
            <table className="tbl min-w-[820px] text-sm">
              <thead>
                <tr>
                  <th className="w-10">#</th>
                  <th>Token</th>
                  <th className="!text-right">Market cap</th>
                  <th className="w-[28%]">Progress to 85 SOL</th>
                  <th className="!text-right">Last trade</th>
                  <th className="!text-right">Status</th>
                </tr>
              </thead>
              <tbody>
                {shown.map((t, i) => {
                  const hot = !!t.last_trade_at && Date.now() / 1000 - t.last_trade_at < 300;
                  return (
                    <tr
                      key={t.mint}
                      onClick={() => navigate(`/t/${t.mint}`)}
                      className={`group cursor-pointer ${flash === t.mint ? "[&>td]:bg-panel-2" : ""}`}
                    >
                      <td className="font-mono text-xs text-muted">{i + 1}</td>
                      <td>
                        <div className="flex items-center gap-3">
                          <TokenImage src={t.image} alt={t.symbol || "?"} className="h-11 w-11 shrink-0 rounded-[var(--radius-md)] text-xs shadow-[0_0_0_1px_var(--line)]" />
                          <div className="min-w-0">
                            <div className="flex items-center gap-2">
                              <span className="truncate font-semibold text-ink group-hover:text-accent">{t.name || "Unnamed"}</span>
                              <span className="font-mono text-xs text-muted">${t.symbol || "???"}</span>
                            </div>
                            <div className="mt-0.5 font-mono text-[11px] text-muted">
                              {short(t.mint)} · {timeAgo(t.created_at)}
                            </div>
                          </div>
                        </div>
                      </td>
                      <td className="text-right font-mono tabular-nums">
                        <div className="text-[15px] text-ink">{solUsd ? fmtUsd(t.mcap_sol * solUsd) : `${fmtNum(t.mcap_sol)} SOL`}</div>
                        {solUsd && <div className="text-[11px] text-muted">{fmtNum(t.mcap_sol)} SOL</div>}
                      </td>
                      <td>
                        {t.status === "migrated" ? (
                          <span className="font-mono text-xs text-ink-2">graduated · LP burned</span>
                        ) : (
                          <div className="flex items-center gap-3">
                            <div className="flex-1">
                              <SoftBar value={t.progress} />
                            </div>
                            <span className="w-12 text-right font-mono text-xs tabular-nums text-ink-2">{(t.progress * 100).toFixed(1)}%</span>
                          </div>
                        )}
                      </td>
                      <td className="text-right text-xs text-muted">
                        <span className="inline-flex items-center gap-1.5">
                          {hot && <span className="h-1.5 w-1.5 rounded-full bg-up" />}
                          {t.last_trade_at ? timeAgo(t.last_trade_at) : "–"}
                        </span>
                      </td>
                      <td className="text-right">
                        <StatusBadge status={t.status} />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {shown.map((t) => (
              <TokenCard key={t.mint} t={t} flash={flash === t.mint} />
            ))}
          </div>
        )}
        {!loading && shown.length === 0 && !error && (
          <div className="mt-6 py-16 text-center text-muted">
            {q ? "No token matches your search." : "No tokens yet."}{" "}
            <Link to="/create" className="text-accent hover:underline">
              Launch one →
            </Link>
          </div>
        )}
        <div className="mt-8 flex justify-center">
          {loading ? (
            <Spinner />
          ) : (
            cursor && (
              <button className="btn-ghost" onClick={() => load(true)}>
                Load more
              </button>
            )
          )}
        </div>
      </Sheet>
    </>
  );
}

/** The bonding curve in pixels: one column per 3.4 SOL raised, its height the spot price
(V0 + r)² / (V0·T0); columns the furthest token has passed are filled, its own one highlighted. */
function PixelCurve({ featured }: { featured?: TokenRow }) {
  const COLS = 25;
  const ROWS = 11;
  const V0 = 30;
  const R = 85;
  const price = (r: number) => (V0 + r) ** 2;
  const heights = Array.from({ length: COLS }, (_, c) => Math.max(1, Math.round((price(((c + 1) / COLS) * R) / price(R)) * ROWS)));
  const at = featured ? Math.min(COLS - 1, Math.floor(((featured.real_sol / 1e9) / R) * COLS)) : -1;
  return (
    <div>
      <div className="flex items-center justify-between">
        <span className="eyebrow-on">▸ The curve · price vs SOL raised</span>
        <span className="font-pixel text-[11px] uppercase text-hl">0% fee</span>
      </div>
      <div className="relative mt-4">
        <div className="grid h-[190px] items-end gap-[4px]" style={{ gridTemplateColumns: `repeat(${COLS}, 1fr)` }}>
          {heights.map((h, c) => (
            <div key={c} className="flex h-full flex-col-reverse gap-[4px]">
              {Array.from({ length: ROWS }, (_, r) => (
                <div
                  key={r}
                  className={`flex-1 ${
                    r >= h ? "" : c === at ? "animate-blink bg-hl" : c < at ? "bg-on" : "shadow-[inset_0_0_0_1px_var(--on-line)]"
                  }`}
                />
              ))}
            </div>
          ))}
        </div>
      </div>
      <div className="mt-3 flex justify-between font-mono text-xs text-on-2">
        <span>0 SOL</span>
        <span>85 SOL → Lean AMM, LP burned</span>
      </div>
    </div>
  );
}

/** The pixel curve, and under it the token closest to graduation (links to it). */
function FeaturedCurve({ featured, solUsd }: { featured?: TokenRow; solUsd: number | null }) {
  return (
    <div className="hidden lg:block">
      <PixelCurve featured={featured} />
      {featured && (
        <Link to={`/t/${featured.mint}`} className="group mt-4 flex items-center gap-3 border-t border-on-line pt-3">
          <span className="h-2.5 w-2.5 shrink-0 animate-blink bg-hl" />
          <TokenImage src={featured.image} alt={featured.symbol || "?"} className="h-8 w-8 shrink-0 rounded-[6px] text-[10px]" />
          <div className="min-w-0 flex-1 truncate text-[14px] text-on">
            <span className="font-semibold group-hover:underline">{featured.name || "Unnamed"}</span>{" "}
            <span className="font-mono text-xs text-on-3">${featured.symbol} · closest to graduation</span>
          </div>
          <div className="text-right font-mono text-[13px] text-on">
            {(featured.progress * 100).toFixed(1)}%{" "}
            <span className="text-on-3">· {solUsd ? fmtUsd(featured.mcap_sol * solUsd) : `${fmtNum(featured.mcap_sol)} SOL`}</span>
          </div>
        </Link>
      )}
    </div>
  );
}

/** A smooth progress bar for dense rows. */
function SoftBar({ value }: { value: number }) {
  const pct = Math.max(0, Math.min(1, value)) * 100;
  return (
    <div className="h-1.5 w-full overflow-hidden rounded-full bg-panel-2">
      <div className={`h-full rounded-full transition-all ${pct >= 90 ? "bg-up" : "bg-accent"}`} style={{ width: `${Math.max(pct, 2)}%` }} />
    </div>
  );
}

/** A few big numbers under the hero buttons, no boxes: volume when the Worker serves /api/stats. */
function HeroFigures({ items, solUsd }: { items: TokenRow[]; solUsd: number | null }) {
  const [s, setS] = useState<PlatformStats | null>(null);
  usePoll(
    async () => {
      try {
        setS(await api.stats());
      } catch {}
    },
    60_000,
    [],
  );
  const vol = s ? s.vol_curve_sol + s.vol_amm_min_sol : null;
  const day = s ? s.vol_curve_24h_sol + s.vol_amm_24h_min_sol : null;
  const money = (x: number) => (solUsd ? fmtUsd(x * solUsd) : `${fmtNum(x)} SOL`);
  const volNote = "Bonding-curve trades exactly, plus Lean AMM swaps estimated from 30 s pool snapshots (a lower bound)";
  const figs: [string, string, string?][] = [
    ["0%", "fees, ever"],
    ...(s && vol !== null && day !== null
      ? ([
          [money(vol), "volume · all time", volNote],
          [money(day), "volume · last 24h", volNote],
        ] as [string, string, string?][])
      : ([
          [String(items.length), "tokens live"],
          [String(items.filter((x) => x.status === "migrated").length), "graduated"],
        ] as [string, string, string?][])),
    [String(THEOREMS_PROVEN), "theorems proven"],
  ];
  return (
    <dl className="mt-8 flex flex-wrap gap-x-7 gap-y-3">
      {figs.map(([v, k, title], i) => (
        <div key={k} className={`${i ? "border-l border-on-line pl-7" : ""}`} title={title}>
          <dt className="sr-only">{k}</dt>
          <dd className={`font-display text-[26px] font-semibold leading-none tracking-tight tabular-nums ${i === 0 ? "text-hl" : "text-on"}`}>{v}</dd>
          <div className="mt-1.5 text-[12px] text-on-3">{k}</div>
        </div>
      ))}
    </dl>
  );
}

/** Full-width marquee under the hero: live trades first, then the tokens; pauses on hover. */
function Ticker({ items, trades, solUsd }: { items: TokenRow[]; trades: Trade[]; solUsd: number | null }) {
  const toks = [...items].sort((a, b) => b.mcap_sol - a.mcap_sol).slice(0, 16);
  if (toks.length === 0 && trades.length === 0) return null;
  const cells = (
    <>
      {trades.map((t) => (
        <Link key={`${t.sig}-${t.ix_index}`} to={`/t/${t.mint}`} className="flex shrink-0 items-center gap-2 px-5 text-[13px]">
          <span className={`rounded-[4px] px-1.5 py-0.5 font-pixel text-[10px] uppercase ${t.side === "buy" ? "bg-up/20 text-up" : "bg-down/20 text-down"}`}>{t.side}</span>
          <span className="font-mono text-on">{fmtNum(t.sol / 1e9, 2)} SOL</span>
          <span className="text-on-3">${t.symbol ?? short(t.mint)}</span>
          <span className="text-on-line">/</span>
        </Link>
      ))}
      {toks.map((t) => (
        <Link key={t.mint} to={`/t/${t.mint}`} className="flex shrink-0 items-center gap-2.5 px-5 text-[13px] hover:text-on">
          <TokenImage src={t.image} alt={t.symbol || "?"} className="h-6 w-6 shrink-0 rounded-[5px] text-[9px]" />
          <span className="font-semibold text-on">${t.symbol || "???"}</span>
          <span className="font-mono text-on-2">{solUsd ? fmtUsd(t.mcap_sol * solUsd) : `${fmtNum(t.mcap_sol)} SOL`}</span>
          <span className={`font-mono text-xs ${t.status === "migrated" ? "text-hl" : "text-on-3"}`}>
            {t.status === "migrated" ? "graduated" : `${(t.progress * 100).toFixed(0)}%`}
          </span>
        </Link>
      ))}
    </>
  );
  return (
    <div className="group relative overflow-hidden border-y border-on-line bg-deep/40 py-3 [mask-image:linear-gradient(90deg,transparent,#000_6%,#000_94%,transparent)]">
      <div className="animate-ticker flex w-max group-hover:[animation-play-state:paused]">
        <div className="flex">{cells}</div>
        <div className="flex" aria-hidden>
          {cells}
        </div>
      </div>
    </div>
  );
}
