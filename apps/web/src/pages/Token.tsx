import { useCallback, useEffect, useMemo, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { PublicKey } from "@solana/web3.js";
import { useConnection, useWallet } from "@solana/wallet-adapter-react";
import {
  TARGET,
  decodeCurve,
  decodeMintMetadata,
  decodePool,
  findCurvePda,
  formatSol,
  formatTokens,
  marketCapSol,
  progress as curveProgress,
  quoteMigrate,
  spotPriceSol,
  tokenAta,
  type CurveState,
  type PoolState,
  THEOREMS_PROVEN,
} from "@sorryless/sdk";
import { api, type Candle, type LiveMessage, type TokenRow, type Trade } from "../api";
import { useConfig } from "../config";
import { fmtNum, fmtPrice, fmtUsd, short, timeAgo, useLive, usePoll, useSolUsd } from "../hooks";
import { explorerAccount, explorerTx, clusterLabel } from "../solana";
import { ProgressBar, TokenImage } from "../components/bits";
import { Container, Sheet } from "../components/Layout";
import { PriceChart, type ChartMode, type ChartUnit } from "../components/Chart";
import { TradePanel } from "../components/TradePanel";
import { MigratePanel } from "../components/MigratePanel";
import { SwapPanel } from "../components/SwapPanel";

const TFS = ["1s", "15s", "1m", "5m", "15m", "1h"] as const;

export function TokenPage() {
  const { mint: mintStr = "" } = useParams();
  const mint = useMemo(() => {
    try {
      return new PublicKey(mintStr);
    } catch {
      return null;
    }
  }, [mintStr]);
  if (!mint) return <div className="py-24 text-center text-on-2">Invalid mint address.</div>;
  return <TokenView key={mint.toBase58()} mint={mint} />;
}

function TokenView({ mint }: { mint: PublicKey }) {
  const cfg = useConfig();
  const solUsd = useSolUsd();
  const { connection } = useConnection();
  const { publicKey } = useWallet();
  const mintStr = mint.toBase58();
  const curvePda = useMemo(() => (cfg.programPk ? findCurvePda(mint, cfg.programPk)[0] : null), [mint, cfg.programPk]);

  const [curve, setCurve] = useState<CurveState | null>(null);
  const [curveMissing, setCurveMissing] = useState(false);
  const [onchainMeta, setOnchainMeta] = useState<{ name: string; symbol: string; uri: string } | null>(null);
  const [pool, setPool] = useState<PoolState | null>(null);
  const [info, setInfo] = useState<TokenRow | null>(null);
  const [trades, setTrades] = useState<Trade[]>([]);
  const [candles, setCandles] = useState<Candle[]>([]);
  const [tf, setTf] = useState<string>("1m");
  const [chartView, setChartView] = useState<{ mode: ChartMode; unit: ChartUnit }>(loadChartView);
  const setView = (v: Partial<{ mode: ChartMode; unit: ChartUnit }>) =>
    setChartView((c) => {
      const n = { ...c, ...v };
      try {
        localStorage.setItem(CHART_VIEW_KEY, JSON.stringify(n));
      } catch {}
      return n;
    });
  const chartUsd = chartView.unit === "usd" && !!solUsd;
  const [solBal, setSolBal] = useState<bigint | null>(null);
  const [tokBal, setTokBal] = useState<bigint | null>(null);
  const [tick, setTick] = useState(0);
  const refresh = useCallback(() => setTick((t) => t + 1), []);

  // after migration the price is sampled every 30 s: second timeframes would be empty
  const tfs = curve?.migrated ? TFS.filter((t) => !t.endsWith("s")) : TFS;
  useEffect(() => {
    if (curve?.migrated && tf.endsWith("s")) setTf("1m");
  }, [curve?.migrated, tf]);

  // On-chain state, read ONCE: on load, after the viewer's own trade (tick) and when the status
  // changes. In between, the curve is kept current from the indexer (live trades + /api/tokens),
  // and the pool reserves from the Worker's 30 s snapshots: no RPC polling.
  const statusKey = info?.status ?? "";
  useEffect(() => {
    if (!curvePda) return;
    let stop = false;
    (async () => {
      try {
        const [c, m] = await connection.getMultipleAccountsInfo([curvePda, mint], "confirmed");
        if (stop) return;
        if (c) {
          const st = decodeCurve(c.data);
          setCurve(st);
          setCurveMissing(false);
          if (st.pool) {
            const p = await connection.getAccountInfo(st.pool, "confirmed");
            if (p && !stop) setPool(decodePool(p.data));
          }
        } else setCurveMissing(true);
        if (m && !onchainMeta) {
          const md = decodeMintMetadata(m.data);
          if (md) setOnchainMeta({ name: md.name, symbol: md.symbol, uri: md.uri });
        }
      } catch (e) {
        console.warn(e);
      }
    })();
    return () => {
      stop = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [curvePda?.toBase58(), tick, statusKey]);

  // indexer → curve (bonding) / pool reserves (migrated), without RPC
  useEffect(() => {
    if (!info) return;
    if (info.status === "trading" || info.status === "complete") {
      setCurve((c) =>
        c && !c.migrated && (c.realSol !== BigInt(info.real_sol) || c.sold !== BigInt(info.sold))
          ? { ...c, realSol: BigInt(info.real_sol), sold: BigInt(info.sold) }
          : c,
      );
    }
    if (info.pool_sol != null && info.pool_tokens != null) {
      setPool((p) => (p ? { ...p, resA: BigInt(info.pool_tokens!), resB: BigInt(info.pool_sol!) } : p));
    }
  }, [info]);

  // wallet balances: on connect and after the viewer's own trade only
  useEffect(() => {
    if (!publicKey) {
      setSolBal(null);
      setTokBal(null);
      return;
    }
    let stop = false;
    (async () => {
      try {
        const v = BigInt(await connection.getBalance(publicKey, "confirmed"));
        if (!stop) setSolBal(v);
      } catch {}
      try {
        const b = await connection.getTokenAccountBalance(tokenAta(publicKey, mint), "confirmed");
        if (!stop) setTokBal(BigInt(b.value.amount));
      } catch {
        if (!stop) setTokBal(0n);
      }
    })();
    return () => {
      stop = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [publicKey?.toBase58(), tick]);

  // indexed data; after migration the curve trades are history: no need to fetch them
  const isMigrated = info?.status === "migrated" || !!curve?.migrated;
  usePoll(
    async () => {
      const [i, t] = await Promise.allSettled([api.token(mintStr), isMigrated ? Promise.reject() : api.trades(mintStr, 50)]);
      if (i.status === "fulfilled") setInfo(i.value);
      if (t.status === "fulfilled") setTrades(t.value.items);
    },
    15_000,
    [mintStr, tick, isMigrated],
  );
  usePoll(
    async () => {
      try {
        setCandles((await api.candles(mintStr, tf)).items);
      } catch {}
    },
    tf.endsWith("s") ? 5_000 : 30_000,
    [mintStr, tf, tick],
  );

  const onLive = useCallback(
    (m: LiveMessage) => {
      if (m.type === "trade" && m.trade.mint === mintStr && !isMigrated) {
        setTrades((t) => (t.some((x) => x.sig === m.trade.sig && x.ix_index === m.trade.ix_index) ? t : [m.trade, ...t].slice(0, 100)));
        // the trade carries the curve state after it: no RPC read needed
        const real = BigInt(m.trade.real_sol_after);
        const sold = BigInt(m.trade.sold_after);
        setCurve((c) => (c && !c.migrated ? { ...c, realSol: real, sold, complete: c.complete || real >= TARGET } : c));
        api.candles(mintStr, tf).then((r) => setCandles(r.items), () => {});
      } else if (m.type === "token" && m.token.mint === mintStr) {
        setInfo(m.token);
        refresh();
      }
    },
    [mintStr, tf, refresh, isMigrated],
  );
  useLive(onLive, mintStr);

  const name = info?.name || onchainMeta?.name || "Unknown token";
  const symbol = info?.symbol || onchainMeta?.symbol || "TOKEN";
  const status: TokenRow["status"] = curve ? (curve.migrated ? "migrated" : curve.complete ? "complete" : "trading") : (info?.status ?? "trading");
  const realSol = curve?.realSol ?? BigInt(info?.real_sol ?? 0);
  const sold = curve?.sold ?? BigInt(info?.sold ?? 0);
  const price = curve?.migrated && pool && pool.resA > 0n ? (Number(pool.resB) / Number(pool.resA)) * 1e-3 : spotPriceSol(realSol, sold);
  const mcap = curve?.migrated ? price * 1e9 : marketCapSol(realSol, sold);
  const prog = curve?.migrated ? 1 : curveProgress(realSol);
  const migrated = !!curve?.migrated && !!pool;
  // the pool opened with TARGET lamports against quoteMigrate().lp tokens: that is the migration price
  const migPrice = useMemo(() => {
    if (!curve?.migrated) return null;
    try {
      const { lp, sol } = quoteMigrate(TARGET, curve.sold);
      return (Number(sol) / Number(lp)) * 1e-3;
    } catch {
      return null;
    }
  }, [curve?.migrated, curve?.sold]);
  const sinceMig = migrated && migPrice && price ? (price - migPrice) / migPrice : null;
  const poolSolDelta = migrated ? pool!.resB - TARGET : 0n;

  const creator = curve?.creator.toBase58() ?? info?.creator ?? null;
  const vol = trades.reduce((a, t) => a + Number(t.sol), 0) / 1e9;
  const allVol = info?.vol_curve_sol !== undefined ? info.vol_curve_sol + (info.vol_amm_min_sol ?? 0) : null;
  const first = trades.length ? trades[trades.length - 1].price : null;
  const change = migrated ? sinceMig : first && price ? (price - first) / first : null;

  if (curveMissing && !info) {
    return (
      <Container className="py-24">
        <div className="mx-auto max-w-lg text-center text-on">
          <div className="font-display text-2xl font-semibold">No curve found</div>
          <p className="mt-3 text-sm text-on-2">
            This mint has no Sorryless curve on {clusterLabel(cfg.cluster)} (or it was just created — try again in a moment).
          </p>
          <Link to="/" className="btn-on mt-6">
            ← All tokens
          </Link>
        </div>
      </Container>
    );
  }

  const mcapLabel = solUsd ? fmtUsd(mcap * solUsd) : `${fmtNum(mcap)} SOL`;
  return (
    <>
      <Container wide className="pb-6 pt-5">
        <div className="flex flex-wrap items-center gap-x-6 gap-y-4">
          <Link to="/" className="font-pixel text-[11px] uppercase text-on-2 hover:text-on" aria-label="All tokens">
            ←
          </Link>
          <TokenImage src={info?.image} alt={symbol} className="h-14 w-14 shrink-0 rounded-[var(--radius-md)] shadow-[0_0_0_2px_var(--on-line)]" />
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
              <h1 className="truncate font-display text-[26px] font-semibold leading-tight tracking-tight text-on sm:text-[30px]">{name}</h1>
              <span className="font-mono text-sm text-on-2">${symbol}</span>
              <span className="rounded-full bg-tile px-2.5 py-0.5 font-pixel text-[10px] uppercase tracking-[0.06em] text-on-2 shadow-[inset_0_0_0_1px_var(--on-line)]">
                {status === "migrated" ? "On Lean AMM" : status === "complete" ? "Ready to migrate" : "Bonding curve"}
              </span>
            </div>
            <div className="mt-1.5 flex flex-wrap items-center gap-2">
              <AddrChip label="Mint" addr={mintStr} href={explorerAccount(mintStr, cfg.cluster)} />
              {creator && <AddrChip label="Creator" addr={creator} href={explorerAccount(creator, cfg.cluster)} />}
              {info?.description && (
                <span className="hidden max-w-md truncate text-[13px] text-on-3 md:inline" title={info.description}>
                  {info.description}
                </span>
              )}
            </div>
          </div>
          <div className="flex items-end gap-6 text-right">
            <div>
              <div className="font-pixel text-[10px] uppercase text-on-3">Market cap</div>
              <div className="mt-1 font-mono text-[24px] leading-none text-on">{mcapLabel}</div>
            </div>
            <div>
              <div className="font-pixel text-[10px] uppercase text-on-3">Price · SOL</div>
              <div className="mt-1 font-mono text-[24px] leading-none text-on">{fmtPrice(price)}</div>
            </div>
            {change !== null && (
              <div title={migrated ? "since migration" : `over the last ${trades.length} trades`}>
                <div className="font-pixel text-[10px] uppercase text-on-3">{migrated ? "Since mig." : `Last ${trades.length}`}</div>
                <div className={`mt-1 font-mono text-[24px] leading-none ${change >= 0 ? "text-on" : "text-[#ffb4b6]"}`}>
                  {change >= 0 ? "▲" : "▼"}
                  {(Math.abs(change) * 100).toFixed(1)}%
                </div>
              </div>
            )}
          </div>
        </div>
      </Container>

      <Sheet tight>
        <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_360px]">
          <div className="min-w-0 space-y-6">
            <div className="card !p-0">
              <div className="grid grid-cols-2 divide-line sm:grid-cols-3 lg:grid-cols-4 lg:divide-x [&>*]:border-line [&>*]:px-5 [&>*]:py-3.5">
                {migrated ? (
                  <>
                    <Stat k="SOL in pool" v={`${formatSol(pool!.resB, 2)}`} />
                    <Stat k={`${symbol} in pool`} v={formatTokens(pool!.resA, 0)} />
                  </>
                ) : (
                  <>
                    <Stat k="Bonded · SOL" v={`${formatSol(realSol, 2)} / ${Number(TARGET) / 1e9}`} />
                    <Stat
                      k={`Volume · ${info?.vol_curve_sol !== undefined ? "24h" : `last ${trades.length}`}`}
                      v={`${fmtNum(info?.vol_curve_24h_sol ?? vol)} SOL`}
                      title={solUsd ? fmtUsd((info?.vol_curve_24h_sol ?? vol) * solUsd) : undefined}
                    />
                  </>
                )}
                <Stat
                  k="Volume · all"
                  v={allVol === null ? "–" : `${migrated ? "≥ " : ""}${fmtNum(allVol)} SOL`}
                  title={
                    allVol === null
                      ? "needs the updated Worker"
                      : `${solUsd ? fmtUsd(allVol * solUsd) + " · " : ""}${migrated ? "curve trades exact, AMM swaps estimated from 30 s pool snapshots (a lower bound)" : "every curve trade"}`
                  }
                />
                <Stat k="Fee" v="0%" accent />
              </div>
              <div className="border-t border-line px-5 py-3">
                <div className="mb-1.5 flex items-center justify-between gap-2 font-mono text-[11px] text-ink-2">
                  <span className="font-pixel uppercase text-muted">{migrated ? "Lean AMM pool" : "Bonding curve"}</span>
                  <span className="truncate">
                    {migrated
                      ? `${Number(TARGET) / 1e9} SOL → ${formatSol(pool!.resB, 2)} SOL now (${poolSolDelta >= 0n ? "+" : "−"}${formatSol(poolSolDelta >= 0n ? poolSolDelta : -poolSolDelta, 2)}) · LP burned`
                      : curve?.migrated
                        ? "complete · migrated, LP burned"
                        : `${(prog * 100).toFixed(1)}% · ${formatSol(TARGET - realSol, 2)} SOL to migration`}
                  </span>
                </div>
                {migrated ? <PoolBar sol={pool!.resB} /> : <ProgressBar value={prog} label={false} />}
              </div>
            </div>

            <div className="card !p-4 sm:!p-5">
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <div className="font-display text-[15px] font-semibold" title={curve?.migrated ? "bonding curve, then the pool price sampled every 30 s" : "candles from every trade"}>
                  ${symbol} {chartView.mode === "mcap" ? "market cap" : "price"} · {chartUsd ? "USD" : "SOL"}
                  {chartUsd && <span className="ml-2 font-mono text-[11px] font-normal text-muted">at current SOL price</span>}
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  <div className="seg">
                    {(["price", "mcap"] as const).map((m) => (
                      <button key={m} onClick={() => setView({ mode: m })} className={chartView.mode === m ? "on" : ""}>
                        {m === "mcap" ? "MCap" : "Price"}
                      </button>
                    ))}
                  </div>
                  <div className="seg">
                    {(["sol", "usd"] as const).map((u) => (
                      <button
                        key={u}
                        onClick={() => setView({ unit: u })}
                        disabled={u === "usd" && !solUsd}
                        className={(u === "usd" ? chartUsd : !chartUsd) ? "on" : ""}
                      >
                        {u.toUpperCase()}
                      </button>
                    ))}
                  </div>
                  <div className="seg">
                    {tfs.map((t) => (
                      <button key={t} onClick={() => setTf(t)} className={tf === t ? "on" : ""}>
                        {t}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
              <PriceChart candles={candles} seconds={tf.endsWith("s")} mode={chartView.mode} unit={chartView.unit} solUsd={solUsd} />
            </div>

            {!isMigrated && (
            <div className="card">
              <div className="mb-3 flex items-center justify-between">
                <span className="font-display text-[15px] font-semibold">Trades</span>
                <span className="font-pixel text-[11px] uppercase text-muted">{trades.length} latest</span>
              </div>
              <div className="overflow-x-auto">
                <table className="tbl min-w-[600px] font-mono text-xs">
                  <thead>
                    <tr>
                      <th>Trader</th>
                      <th>Side</th>
                      <th className="!text-right">SOL</th>
                      <th className="!text-right">{symbol}</th>
                      <th className="!text-right">Price</th>
                      <th className="!text-right">When</th>
                    </tr>
                  </thead>
                  <tbody>
                    {trades.map((t) => (
                      <tr key={`${t.sig}-${t.ix_index}`}>
                        <td>
                          <a className="text-ink hover:text-accent" href={explorerAccount(t.trader, cfg.cluster)} target="_blank" rel="noreferrer">
                            {short(t.trader)}
                          </a>
                        </td>
                        <td>
                          <span className={`rounded-[4px] px-1.5 py-0.5 font-pixel text-[10px] uppercase ${t.side === "buy" ? "bg-up/15 text-up" : "bg-down/15 text-down"}`}>{t.side}</span>
                        </td>
                        <td className="text-right text-ink">{formatSol(BigInt(t.sol), 4)}</td>
                        <td className="text-right text-ink-2">{formatTokens(BigInt(t.tokens), 0)}</td>
                        <td className="text-right text-ink-2">{fmtPrice(t.price)}</td>
                        <td className="text-right">
                          <a className="text-muted hover:text-accent" href={explorerTx(t.sig, cfg.cluster)} target="_blank" rel="noreferrer">
                            {timeAgo(t.ts)} ↗
                          </a>
                        </td>
                      </tr>
                    ))}
                    {trades.length === 0 && (
                      <tr>
                        <td colSpan={6} className="!py-10 text-center text-muted">
                          $ no trades indexed yet
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>
            )}
          </div>

          <aside className="space-y-4 lg:sticky lg:top-20 lg:h-fit">
            {!curve && !curveMissing && <div className="card pb-6 text-center font-mono text-sm text-muted">$ loading on-chain state…</div>}
            {curve && curve.trading && !curve.complete && (
              <TradePanel mint={mint} curve={curve} solBalance={solBal} tokenBalance={tokBal} symbol={symbol} onDone={refresh} />
            )}
            {curve && curve.complete && <MigratePanel mint={mint} curve={curve} onDone={refresh} />}
            {curve && curve.migrated && curve.pool && pool && (
              <SwapPanel poolAddress={curve.pool} pool={pool} symbol={symbol} solBalance={solBal} tokenBalance={tokBal} onDone={refresh} />
            )}
            {curve && curve.migrated && !pool && <div className="card pb-6 text-center font-mono text-sm text-muted">$ loading pool…</div>}
            {publicKey && tokBal !== null && (
              <div className="flex items-center justify-between rounded-[var(--radius-md)] bg-panel px-4 py-3">
                <span className="font-pixel text-[11px] uppercase text-muted">Your ${symbol}</span>
                <span className="font-mono">
                  {formatTokens(tokBal, 2)}
                  {price > 0 && tokBal > 0n && (
                    <span className="ml-2 text-xs text-muted">
                      ≈ {solUsd ? fmtUsd((Number(tokBal) / 1e6) * price * solUsd) : `${fmtNum((Number(tokBal) / 1e6) * price)} SOL`}
                    </span>
                  )}
                </span>
              </div>
            )}
            <details className="card group !p-0" open={false}>
              <summary className="flex cursor-pointer list-none items-center justify-between px-5 py-3.5">
                <span className="flex items-center gap-2 text-sm font-semibold">
                  <span className="h-2 w-2 rounded-full bg-ok" /> Proven for this token
                </span>
                <span className="font-mono text-xs text-muted transition group-open:rotate-180">▾</span>
              </summary>
              <div className="border-t border-line px-5 pb-5 pt-4">
              <ul className="space-y-3 text-sm">
                <Guarantee text="No fee: every lamport you pay goes into the curve." thm="zero_fee" />
                <Guarantee text="Your buy gets exactly the proven amount, or the transaction fails." thm="buy_ok_math" />
                <Guarantee text="Every holder can always sell back; the curve can pay them all." thm="sell_solvent" />
                <Guarantee text="No one can mint extra: only the curve can, and never after migration." thm="initCurve_ok" />
                <Guarantee text="At 85 SOL the liquidity goes to a 0%-fee pool and the LP is burned." thm="migrate_ok_math" />
              </ul>
              <Link to="/proofs" className="mt-5 inline-block font-mono text-xs text-accent hover:underline">
                all {THEOREMS_PROVEN} theorems →
              </Link>
              </div>
            </details>
            <div className="space-y-2 px-1 font-mono text-[11.5px]">
              <Fact k="mint authority" v={curve?.migrated ? "none (locked)" : "curve PDA"} />
              <Fact k="freeze authority" v="none" />
              <Fact k="supply at migration" v="≤ 1.073B, fixed" />
              {curvePda && (
                <Fact
                  k="curve"
                  v={
                    <a className="hover:text-accent" href={explorerAccount(curvePda.toBase58(), cfg.cluster)} target="_blank" rel="noreferrer">
                      {short(curvePda.toBase58())} ↗
                    </a>
                  }
                />
              )}
              {curve?.pool && (
                <Fact
                  k="pool"
                  v={
                    <a className="hover:text-accent" href={explorerAccount(curve.pool.toBase58(), cfg.cluster)} target="_blank" rel="noreferrer">
                      {short(curve.pool.toBase58())} ↗
                    </a>
                  }
                />
              )}
            </div>
          </aside>
        </div>
      </Sheet>
    </>
  );
}

function AddrChip({ label, addr, href }: { label: string; addr: string; href: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <span className="inline-flex items-center rounded-full font-mono text-xs text-on shadow-[inset_0_0_0_1px_var(--on-line)]">
      <span className="py-1.5 pl-3 pr-2 font-pixel text-[10px] uppercase text-on-3">{label}</span>
      <a href={href} target="_blank" rel="noreferrer" className="py-1.5 pr-2 hover:underline">
        {short(addr)}
      </a>
      <button
        className="border-l border-on-line py-1.5 pl-2 pr-3 text-on-2 hover:text-on"
        onClick={() => {
          navigator.clipboard?.writeText(addr).then(() => {
            setCopied(true);
            setTimeout(() => setCopied(false), 1200);
          });
        }}
        aria-label={`Copy ${label}`}
      >
        {copied ? "✓" : "copy"}
      </button>
    </span>
  );
}

function Guarantee({ text, thm }: { text: string; thm: string }) {
  return (
    <li className="flex gap-3">
      <span className="mt-[7px] inline-block h-2 w-2 shrink-0 rounded-full bg-ok" />
      <span>
        <span className="text-ink">{text}</span> <span className="font-mono text-[11px] text-muted">{thm}</span>
      </span>
    </li>
  );
}

function Fact({ k, v }: { k: string; v: React.ReactNode }) {
  return (
    <div className="flex justify-between gap-3">
      <span className="text-muted">{k}</span>
      <span className="text-ink">{v}</span>
    </div>
  );
}

function Stat({ k, v, sub, title, accent, tone }: { k: string; v: string; sub?: string; title?: string; accent?: boolean; tone?: "ok" | "danger" }) {
  const color = tone === "danger" ? "text-danger" : accent || tone === "ok" ? "text-ok" : "text-ink";
  return (
    <div className="stat" title={title}>
      <div className="stat-k">{k}</div>
      <div className={`stat-v ${color}`}>{v}</div>
      {sub && <div className="stat-sub">{sub}</div>}
    </div>
  );
}

/** Pool SOL against the 85 SOL it opened with: the bar fills to the larger of the two, a tick marks 85 SOL. */
function PoolBar({ sol }: { sol: bigint }) {
  const now = Number(sol) / 1e9;
  const start = Number(TARGET) / 1e9;
  const max = Math.max(now, start) * 1.1;
  return (
    <div className="pixel-bar relative h-2.5 w-full text-panel-3">
      <div className={`pixel-bar h-full transition-all ${now >= start ? "text-accent" : "text-danger"}`} style={{ width: `${(now / max) * 100}%` }} />
      <div className="absolute inset-y-0 w-0.5 bg-ink" style={{ left: `${(start / max) * 100}%` }} title={`${start} SOL at migration`} />
    </div>
  );
}

const CHART_VIEW_KEY = "sorryless.chart";

/** The chart's Price/MCap and SOL/USD choice; market cap in USD by default. */
function loadChartView(): { mode: ChartMode; unit: ChartUnit } {
  try {
    const v = JSON.parse(localStorage.getItem(CHART_VIEW_KEY) ?? "null") as { mode?: string; unit?: string } | null;
    return { mode: v?.mode === "price" ? "price" : "mcap", unit: v?.unit === "sol" ? "sol" : "usd" };
  } catch {
    return { mode: "mcap", unit: "usd" };
  }
}
