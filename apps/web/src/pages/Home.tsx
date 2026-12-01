import { useCallback, useEffect, useMemo, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { THEOREMS_PROVEN } from "@sorryless/sdk";
import { api, type LiveMessage, type TokenRow } from "../api";
import { ProgressBar, StatusBadge, TokenCard, TokenImage, Spinner } from "../components/bits";
import { Container, Sheet } from "../components/Layout";
import { fmtNum, fmtUsd, short, timeAgo, useLive, useSolUsd } from "../hooks";
import { useConfig } from "../config";
import { clusterLabel, explorerAccount } from "../solana";

const SORTS = [
  { id: "new", label: "New" },
  { id: "mcap", label: "Market cap" },
  { id: "progress", label: "Progress" },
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
  const [view, setView] = useState<"list" | "grid">("list");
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
      <Container className="grid items-center gap-12 pb-14 pt-14 lg:grid-cols-[1.2fr_1fr]">
        <div>
          <Link
            to="/proofs"
            className="inline-flex items-center gap-2.5 rounded-full bg-tile py-1.5 pl-2 pr-4 font-pixel text-[11.5px] uppercase tracking-[0.06em] text-on-2 shadow-[inset_0_0_0_1px_var(--on-line)] transition hover:text-on"
          >
            <span className="rounded-full bg-on px-2 py-0.5 text-page">Lean 4</span>
            {THEOREMS_PROVEN} theorems · 0 sorry · {clusterLabel(cfg.cluster)}
            <span aria-hidden>→</span>
          </Link>
          <h1 className="display mt-7 text-[54px] text-on sm:text-[80px]">
            Launch a token.
            <br />
            <span className="text-hl">Nobody takes a cut.</span>
          </h1>
          <p className="mt-7 max-w-xl text-[18px] leading-relaxed text-on-2">
            One transaction puts your token on a bonding curve that is <span className="text-on">written and proven in Lean 4</span>.
            No fee to launch, none to trade, none on the pool it graduates to at 85 SOL, where the liquidity is locked for ever.
          </p>
          <div className="mt-9 flex flex-wrap items-center gap-4">
            <Link to="/create" className="btn-on px-6 text-[15px]">
              Launch a token →
            </Link>
            <Link to="/proofs" className="btn-ghost-on text-[15px]">
              Read the proofs
            </Link>
          </div>
          <ul className="mt-10 grid max-w-xl gap-x-6 gap-y-4 sm:grid-cols-3">
            {[
              ["0 SOL", "to launch, only rent"],
              ["0%", "on every buy and sell"],
              ["LP burned", "at 85 SOL, on Lean AMM"],
            ].map(([k, v]) => (
              <li key={k} className="border-l-2 border-hl pl-3">
                <div className="font-mono text-[17px] text-on">{k}</div>
                <div className="mt-0.5 text-[12.5px] text-on-3">{v}</div>
              </li>
            ))}
          </ul>
        </div>
        <PixelCurve featured={[...items].filter((x) => x.status !== "migrated").sort((x, y) => y.progress - x.progress)[0]} />
      </Container>

      <Container className="pb-16">
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
          <Stat
            label="Network"
            value={
              <span className="flex items-center gap-2">
                <span className="relative flex h-2 w-2">
                  <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-ok opacity-70" />
                  <span className="relative inline-flex h-2 w-2 rounded-full bg-ok" />
                </span>
                {clusterLabel(cfg.cluster)}
              </span>
            }
            sub="live"
          />
          <Stat label="Program" value={cfg.programId ? short(cfg.programId) : "—"} sub="view on Solscan ↗" href={cfg.programId ? explorerAccount(cfg.programId, cfg.cluster) : undefined} />
          <Stat label="Curves" value={String(items.length)} sub={`${items.filter((x) => x.status === "migrated").length} graduated`} />
          <Stat label="Fees" value="0%" sub="curve and pool" accent />
          <Stat label="Binary" value="17.8 KB" sub="sBPF v3, no heap" />
          <Stat label="Theorems" value={String(THEOREMS_PROVEN)} sub="kernel-checked ↗" to="/proofs" />
        </div>
      </Container>

      <Sheet>
        <div className="flex flex-wrap items-center gap-3">
          <div className="mr-auto flex items-baseline gap-2">
            <h2 className="text-xl font-semibold tracking-tight">Tokens</h2>
            <span className="font-mono text-xs text-muted">{shown.length}</span>
          </div>
          <input
            className="input w-full sm:w-64"
            placeholder="Search name, symbol or mint"
            value={q}
            onChange={(e) => setQ(e.target.value)}
          />
          <div className="flex gap-1">
            {SORTS.map((s) => (
              <button
                key={s.id}
                onClick={() => setSort(s.id)}
                className={`rounded-full px-3.5 py-1.5 text-sm transition ${sort === s.id ? "bg-ink text-sheet" : "text-ink-2 hover:bg-panel hover:text-ink"}`}
              >
                {s.label}
              </button>
            ))}
          </div>
          <select className="input w-auto py-2" value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Status">
            {STATUSES.map((s) => (
              <option key={s.id} value={s.id}>
                {s.label}
              </option>
            ))}
          </select>
          <div className="flex gap-1" aria-label="View">
            {(["list", "grid"] as const).map((v) => (
              <button
                key={v}
                onClick={() => setView(v)}
                className={`rounded-full px-3.5 py-1.5 text-sm capitalize transition ${view === v ? "bg-ink text-sheet" : "text-ink-2 hover:bg-panel hover:text-ink"}`}
              >
                {v}
              </button>
            ))}
          </div>
        </div>

        {error && <div className="mt-6 text-sm text-danger">Could not load tokens: {error}</div>}

        {view === "list" ? (
          <div className="mt-8 overflow-x-auto">
            <table className="tbl min-w-[820px] text-sm">
              <thead>
                <tr>
                  <th className="w-12">#</th>
                  <th>Token</th>
                  <th className="!text-right">Market cap</th>
                  <th className="w-[26%]">Bonding curve</th>
                  <th className="!text-right">Last trade</th>
                  <th className="!text-right">Age</th>
                  <th className="!text-right">Status</th>
                </tr>
              </thead>
              <tbody>
                {shown.map((t, i) => (
                  <tr
                    key={t.mint}
                    onClick={() => navigate(`/t/${t.mint}`)}
                    className={`cursor-pointer ${flash === t.mint ? "[&>td]:bg-panel-2" : ""}`}
                  >
                    <td className="font-mono text-xs text-muted">{i + 1}</td>
                    <td>
                      <div className="flex items-center gap-3">
                        <TokenImage src={t.image} alt={t.symbol || "?"} className="h-10 w-10 shrink-0 rounded-full text-xs" />
                        <div className="min-w-0">
                          <div className="truncate font-medium text-ink">{t.name || "Unnamed"}</div>
                          <div className="font-mono text-xs text-muted">${t.symbol || "???"}</div>
                        </div>
                      </div>
                    </td>
                    <td className="text-right font-mono">
                      {solUsd ? (
                        <>
                          {fmtUsd(t.mcap_sol * solUsd)}
                          <div className="text-xs text-muted">{fmtNum(t.mcap_sol)} SOL</div>
                        </>
                      ) : (
                        `${fmtNum(t.mcap_sol)} SOL`
                      )}
                    </td>
                    <td>
                      <div className="flex items-center gap-3">
                        <div className="flex-1">
                          <ProgressBar value={t.progress} label={false} />
                        </div>
                        <span className="w-24 text-right font-mono text-xs text-ink-2">
                          {t.status === "migrated" ? "graduated" : `${((t.real_sol / 1e9) || 0).toFixed(1)} / 85`}
                        </span>
                      </div>
                    </td>
                    <td className="text-right text-xs text-muted">{t.last_trade_at ? timeAgo(t.last_trade_at) : "–"}</td>
                    <td className="text-right text-xs text-muted">{timeAgo(t.created_at)}</td>
                    <td className="text-right">
                      <StatusBadge status={t.status} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="mt-8 grid gap-x-8 gap-y-2 sm:grid-cols-2 lg:grid-cols-3">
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

function Stat({
  label,
  value,
  sub,
  href,
  to,
  accent,
}: {
  label: string;
  value: React.ReactNode;
  sub?: string;
  href?: string;
  to?: string;
  accent?: boolean;
}) {
  const cls = `group relative block overflow-hidden rounded-[14px] p-4 transition ${
    accent ? "bg-on text-page" : "bg-tile text-on shadow-[inset_0_0_0_1px_var(--on-line)]"
  } ${href || to ? "hover:-translate-y-0.5 hover:shadow-[inset_0_0_0_1px_var(--on-2)]" : ""}`;
  const body = (
    <>
      <div className={`font-pixel text-[10.5px] uppercase tracking-[0.08em] ${accent ? "opacity-70" : "text-on-3"}`}>{label}</div>
      <div className="mt-2.5 truncate font-mono text-[22px] leading-none">{value}</div>
      {sub && <div className={`mt-2 truncate text-[11.5px] ${accent ? "opacity-70" : "text-on-3 group-hover:text-on-2"}`}>{sub}</div>}
    </>
  );
  if (href)
    return (
      <a href={href} target="_blank" rel="noreferrer" className={cls}>
        {body}
      </a>
    );
  if (to)
    return (
      <Link to={to} className={cls}>
        {body}
      </Link>
    );
  return <div className={cls}>{body}</div>;
}

/** The bonding curve in pixels: one column per 3.4 SOL raised, its height the spot price
(V0 + r)² / (V0·T0); columns the furthest token has passed are filled, its own one highlighted. */
function PixelCurve({ featured }: { featured?: TokenRow }) {
  const COLS = 25;
  const ROWS = 14;
  const V0 = 30;
  const R = 85;
  const price = (r: number) => (V0 + r) ** 2;
  const heights = Array.from({ length: COLS }, (_, c) => Math.max(1, Math.round((price(((c + 1) / COLS) * R) / price(R)) * ROWS)));
  const at = featured ? Math.min(COLS - 1, Math.floor(((featured.real_sol / 1e9) / R) * COLS)) : -1;
  return (
    <div className="hidden lg:block">
      <div className="flex items-center justify-between">
        <span className="eyebrow-on">▸ The curve · price vs SOL raised</span>
        <span className="font-pixel text-[11px] uppercase text-hl">0% fee</span>
      </div>
      <div className="relative mt-5">
        <div className="grid h-[300px] items-end gap-[5px]" style={{ gridTemplateColumns: `repeat(${COLS}, 1fr)` }}>
          {heights.map((h, c) => (
            <div key={c} className="flex h-full flex-col-reverse gap-[5px]">
              {Array.from({ length: ROWS }, (_, r) => (
                <div
                  key={r}
                  className={`flex-1 ${
                    r >= h ? "" : c === at ? "bg-hl" : c < at ? "bg-on" : "shadow-[inset_0_0_0_1px_var(--on-line)]"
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
