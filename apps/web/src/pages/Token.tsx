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
import { PriceChart } from "../components/Chart";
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

  return (
    <>
      <Container className="pb-12 pt-8">
        <Link to="/" className="font-pixel text-[11px] uppercase text-on-2 hover:text-on">
          ← All tokens
        </Link>
        <div className="mt-6 grid items-end gap-8 lg:grid-cols-[1fr_auto]">
          <div className="flex min-w-0 flex-col gap-6 sm:flex-row sm:items-end">
            <TokenImage src={info?.image} alt={symbol} className="h-28 w-28 shrink-0 rounded-[18px]" />
            <div className="min-w-0">
              <div className="eyebrow-on">
                ${symbol} · {status === "migrated" ? "on Lean AMM" : status === "complete" ? "ready to migrate" : "bonding curve"}
              </div>
              <h1 className="display mt-3 truncate text-[44px] text-on sm:text-[64px]">{name}</h1>
              {info?.description && <p className="mt-3 max-w-2xl text-[16px] leading-relaxed text-on-2">{info.description}</p>}
              <div className="mt-4 flex flex-wrap gap-2">
                <AddrChip label="Mint" addr={mintStr} href={explorerAccount(mintStr, cfg.cluster)} />
                {creator && <AddrChip label="Creator" addr={creator} href={explorerAccount(creator, cfg.cluster)} />}
              </div>
            </div>
          </div>
          <div className="lg:text-right">
            <div className="font-pixel text-[11px] uppercase text-on-2">Price · SOL</div>
            <div className="mt-2 font-mono text-[34px] leading-none text-on">{fmtPrice(price)}</div>
            {change !== null && (
              <div className={`mt-2 font-mono text-sm ${change >= 0 ? "text-on" : "text-[#ffb4b6]"}`}>
                {change >= 0 ? "▲" : "▼"} {(Math.abs(change) * 100).toFixed(2)}% <span className="text-on-3">{migrated ? "since migration" : `over the last ${trades.length} trades`}</span>
              </div>
            )}
          </div>
        </div>
      </Container>

      <Sheet>
        <div>
          <div className="grid grid-cols-2 gap-x-8 gap-y-6 sm:grid-cols-3 lg:grid-cols-5">
            <Stat k={solUsd ? `Market cap · ${fmtNum(mcap)} SOL` : "Market cap"} v={solUsd ? fmtUsd(mcap * solUsd) : `${fmtNum(mcap)} SOL`} />
            {migrated ? (
              <>
                <Stat k="SOL in pool" v={`${formatSol(pool!.resB, 2)} SOL`} />
                <Stat k={`${symbol} in pool`} v={formatTokens(pool!.resA, 0)} />
                <Stat
                  k="Since migration"
                  v={sinceMig === null ? "–" : `${sinceMig >= 0 ? "▲" : "▼"} ${(Math.abs(sinceMig) * 100).toFixed(2)}%`}
                  tone={sinceMig === null ? undefined : sinceMig >= 0 ? "ok" : "danger"}
                />
              </>
            ) : (
              <>
                <Stat k="Bonded" v={`${formatSol(realSol, 2)} SOL`} />
                <Stat k="Tokens sold" v={formatTokens(sold, 0)} />
                <Stat k={`Volume · last ${trades.length}`} v={`${fmtNum(vol)} SOL`} />
              </>
            )}
            <Stat k="Fee" v="0%" accent />
          </div>
          <div className="mt-8">
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
              <span className="font-pixel text-[11px] uppercase text-muted">{migrated ? "Lean AMM pool" : "Bonding curve"}</span>
              <span className="font-mono text-xs text-ink-2">
                {migrated
                  ? `bonded ${Number(TARGET) / 1e9} SOL → ${formatSol(pool!.resB, 2)} SOL in pool now (${poolSolDelta >= 0n ? "+" : "−"}${formatSol(poolSolDelta >= 0n ? poolSolDelta : -poolSolDelta, 2)}) · 0% fee, LP burned`
                  : curve?.migrated
                    ? "complete · migrated to a 0%-fee Lean AMM pool, LP burned"
                    : `${formatSol(realSol, 2)} / ${Number(TARGET) / 1e9} SOL · ${formatSol(TARGET - realSol, 2)} SOL to migration`}
              </span>
            </div>
            {migrated ? (
              <PoolBar sol={pool!.resB} />
            ) : (
              <ProgressBar value={prog} label={false} />
            )}
          </div>
        </div>

        <div className="mt-14 grid gap-12 lg:grid-cols-[minmax(0,1fr)_380px]">
          <div className="min-w-0 space-y-14">
            <div className="card">
              <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
                <div>
                  <div className="font-display text-lg font-semibold">${symbol} / SOL</div>
                  <div className="font-mono text-xs text-muted">
                    {curve?.migrated
                      ? "bonding curve, then the pool price sampled every 30 s"
                      : "candles from every trade · on-chain state refreshed every 5 s"}
                  </div>
                </div>
                <div className="flex gap-1">
                  {tfs.map((t) => (
                    <button
                      key={t}
                      onClick={() => setTf(t)}
                      className={`rounded-full px-2.5 py-1 font-mono text-xs transition ${tf === t ? "bg-ink text-sheet" : "text-ink-2 hover:bg-panel hover:text-ink"}`}
                    >
                      {t}
                    </button>
                  ))}
                </div>
              </div>
              <PriceChart candles={candles} seconds={tf.endsWith("s")} />
            </div>

            {!isMigrated && (
            <div className="card">
              <div className="mb-4 flex items-center justify-between">
                <span className="font-display text-lg font-semibold">Trades</span>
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
                          <span className={t.side === "buy" ? "text-ok" : "text-danger"}>{t.side}</span>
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

          <aside className="space-y-10 lg:sticky lg:top-24 lg:h-fit">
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
              <div className="card flex items-center justify-between">
                <span className="font-pixel text-[11px] uppercase text-muted">Your ${symbol}</span>
                <span className="font-mono text-lg">{formatTokens(tokBal, 2)}</span>
              </div>
            )}
            <div className="card">
              <div className="eyebrow">Proven for this token</div>
              <ul className="mt-4 space-y-3 text-sm">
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
            <div className="card-2 space-y-2.5 font-mono text-xs">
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

function Stat({ k, v, accent, tone }: { k: string; v: string; accent?: boolean; tone?: "ok" | "danger" }) {
  const color = tone === "danger" ? "text-danger" : accent || tone === "ok" ? "text-ok" : "text-ink";
  return (
    <div>
      <div className="text-[13px] text-muted">{k}</div>
      <div className={`mt-2 truncate font-mono text-xl ${color}`}>{v}</div>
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
