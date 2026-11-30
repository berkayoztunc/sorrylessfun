import { useMemo, useState } from "react";
import { PublicKey } from "@solana/web3.js";
import { useConnection, useWallet } from "@solana/wallet-adapter-react";
import { useWalletModal } from "@solana/wallet-adapter-react-ui";
import {
  QuoteError,
  buyTx,
  formatSol,
  formatTokens,
  parseUnits,
  quoteBuy,
  quoteSell,
  sellTx,
  type CurveState,
} from "@sorryless/sdk";
import { useConfig } from "../config";
import { explorerTx, sendAndConfirm } from "../solana";
import { Spinner } from "./bits";

export function SlippageInput({ bps, setBps }: { bps: number; setBps: (n: number) => void }) {
  return (
    <div className="flex items-center gap-1.5 text-xs text-muted">
      Slippage
      {[50, 100, 300].map((b) => (
        <button
          key={b}
          type="button"
          onClick={() => setBps(b)}
          className={`px-2 py-0.5 font-mono ${bps === b ? "bg-brand text-white" : "hover:text-ink"}`}
        >
          {b / 100}%
        </button>
      ))}
      <input
        className="w-14 bg-sheet px-1.5 py-0.5 text-right font-mono text-ink shadow-[inset_0_0_0_1px_var(--line)]"
        value={bps / 100}
        inputMode="decimal"
        onChange={(e) => {
          const v = Math.round(Number(e.target.value) * 100);
          if (Number.isFinite(v) && v >= 0 && v <= 5000) setBps(v);
        }}
      />
      %
    </div>
  );
}

export function TradePanel({
  mint,
  curve,
  solBalance,
  tokenBalance,
  symbol,
  onDone,
}: {
  mint: PublicKey;
  curve: CurveState;
  solBalance: bigint | null;
  tokenBalance: bigint | null;
  symbol: string;
  onDone: () => void;
}) {
  const cfg = useConfig();
  const { connection } = useConnection();
  const wallet = useWallet();
  const { setVisible } = useWalletModal();
  const [side, setSide] = useState<"buy" | "sell">("buy");
  const [amount, setAmount] = useState("");
  const [bps, setBps] = useState(100);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [sig, setSig] = useState<string | null>(null);

  const quote = useMemo(() => {
    if (!amount.trim()) return null;
    try {
      if (side === "buy") {
        const l = parseUnits(amount, 9);
        return { kind: "buy" as const, q: quoteBuy(curve.realSol, curve.sold, l, bps) };
      }
      const t = parseUnits(amount, 6);
      return { kind: "sell" as const, q: quoteSell(curve.realSol, curve.sold, t, bps) };
    } catch (e) {
      return { kind: "error" as const, msg: e instanceof QuoteError ? e.message : "Invalid amount" };
    }
  }, [amount, side, bps, curve.realSol, curve.sold]);

  const insufficient =
    quote?.kind === "buy"
      ? solBalance !== null && quote.q.eff + 10_000_000n > solBalance
      : quote?.kind === "sell"
        ? tokenBalance !== null && parseUnits(amount, 6) > tokenBalance
        : false;

  const submit = async () => {
    setError(null);
    setSig(null);
    if (!wallet.publicKey) return setVisible(true);
    if (!cfg.programPk || !quote || quote.kind === "error") return;
    setBusy(true);
    try {
      const built =
        quote.kind === "buy"
          ? buyTx({ programId: cfg.programPk, buyer: wallet.publicKey, mint, lamportsIn: quote.q.lamportsIn, minTokensOut: quote.q.minOutArg })
          : sellTx({ programId: cfg.programPk, seller: wallet.publicKey, mint, tokensIn: parseUnits(amount, 6), minLamportsOut: quote.q.minOut });
      const s = await sendAndConfirm(connection, wallet, built.tx, built.signers, setStatus);
      setSig(s);
      setAmount("");
      onDone();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
      setStatus("");
    }
  };

  const presets =
    side === "buy"
      ? ["0.1", "0.5", "1", "5"]
      : tokenBalance
        ? [25, 50, 100].map((p) => formatTokens((tokenBalance * BigInt(p)) / 100n, 6).replace(/,/g, ""))
        : [];

  const paySym = side === "buy" ? "SOL" : symbol;
  const getSym = side === "buy" ? symbol : "SOL";
  const payBal =
    side === "buy" ? (solBalance !== null ? `${formatSol(solBalance, 4)}` : "—") : tokenBalance !== null ? formatTokens(tokenBalance, 2) : "—";
  const receive =
    quote?.kind === "buy" ? formatTokens(quote.q.out, 2) : quote?.kind === "sell" ? formatSol(quote.q.gross, 6) : "";
  const atLeast =
    quote?.kind === "buy" ? formatTokens(quote.q.minOut, 2) : quote?.kind === "sell" ? formatSol(quote.q.minOut, 6) : "—";
  const flip = () => {
    setSide((x) => (x === "buy" ? "sell" : "buy"));
    setAmount("");
    setError(null);
  };

  return (
    <div className="card">
      <div className="flex items-center justify-between">
        <div className="flex gap-1">
          {(["buy", "sell"] as const).map((x) => (
            <button
              key={x}
              onClick={() => side !== x && flip()}
              className={`rounded-full px-4 py-1.5 text-sm font-semibold capitalize transition ${
                side === x ? (x === "buy" ? "bg-ok text-white" : "bg-danger text-white") : "text-muted hover:bg-panel hover:text-ink"
              }`}
            >
              {x}
            </button>
          ))}
        </div>
        <span className="text-xs text-muted">0% fee</span>
      </div>

      <div className="well mt-4 p-4">
        <div className="flex justify-between text-xs text-muted">
          <span>You pay</span>
          <button
            className="font-medium text-accent hover:underline"
            onClick={() => {
              if (side === "buy" && solBalance !== null) setAmount(formatSol(solBalance > 10_000_000n ? solBalance - 10_000_000n : 0n, 9).replace(/,/g, ""));
              if (side === "sell" && tokenBalance !== null) setAmount(formatTokens(tokenBalance, 6).replace(/,/g, ""));
            }}
          >
            Balance {payBal}
          </button>
        </div>
        <div className="mt-2 flex items-center gap-3">
          <input
            className="min-w-0 flex-1 bg-transparent font-display text-[28px] font-semibold text-ink outline-none placeholder:text-muted/60"
            inputMode="decimal"
            placeholder="0"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
          />
          <span className="shrink-0 rounded-full bg-sheet px-3 py-1.5 text-sm font-semibold text-ink">{paySym}</span>
        </div>
        <div className="mt-3 flex flex-wrap gap-1.5">
          {presets.map((p, i) => (
            <button
              key={p + i}
              className="rounded-full bg-sheet px-2.5 py-1 font-mono text-xs text-ink-2 hover:text-ink"
              onClick={() => setAmount(p)}
            >
              {side === "buy" ? `${p} SOL` : `${[25, 50, 100][i]}%`}
            </button>
          ))}
        </div>
      </div>

      <div className="relative z-10 -my-2.5 flex justify-center">
        <button
          onClick={flip}
          className="flex h-8 w-8 items-center justify-center rounded-[8px] bg-brand text-white ring-4 ring-sheet hover:opacity-90"
          aria-label="Switch buy and sell"
        >
          ⇅
        </button>
      </div>

      <div className="well p-4">
        <div className="text-xs text-muted">You receive (at least {atLeast})</div>
        <div className="mt-2 flex items-center gap-3">
          <div className={`min-w-0 flex-1 truncate font-display text-[28px] font-semibold ${receive ? "text-ink" : "text-muted/60"}`}>
            {receive || "0"}
          </div>
          <span className="shrink-0 rounded-full bg-sheet px-3 py-1.5 text-sm font-semibold text-ink">{getSym}</span>
        </div>
      </div>

      <div className="mt-4 space-y-1.5 text-sm">
        {quote?.kind === "error" && <div className="text-danger">{quote.msg}</div>}
        {quote && quote.kind !== "error" && (
          <>
            <Row k="Price impact" v={`${(quote.q.priceImpact * 100).toFixed(2)}%`} />
            <Row k="Platform fee" v="0" accent />
          </>
        )}
        <div className="flex items-center justify-between">
          <span className="text-muted">Slippage</span>
          <SlippageInput bps={bps} setBps={setBps} />
        </div>
        {quote?.kind === "buy" && quote.q.clamped && (
          <div className="border-l-2 border-accent pl-3 text-xs text-ink-2">
            Only {formatSol(quote.q.eff, 4)} of {formatSol(quote.q.lamportsIn, 4)} SOL is left on the curve: you pay just that, and the
            rest stays in your wallet. If someone buys first you get what is left then, at your price limit.
          </div>
        )}
        {quote?.kind === "buy" && quote.q.completes && (
          <div className="border-l-2 border-accent pl-3 text-xs text-ink-2">
            This buy completes the curve; it can then be migrated to the Lean AMM.
          </div>
        )}
      </div>

      {error && <div className="mt-3 border-l-2 border-danger pl-3 text-xs text-danger">{error}</div>}
      {sig && (
        <a className="mt-3 block text-xs text-accent hover:underline" href={explorerTx(sig, cfg.cluster)} target="_blank" rel="noreferrer">
          Confirmed — view transaction ↗
        </a>
      )}

      <button
        className={`${side === "buy" ? "btn-primary" : "btn-danger"} mt-4 w-full rounded-[10px] py-3.5`}
        disabled={busy || (!!wallet.publicKey && (!quote || quote.kind === "error" || insufficient))}
        onClick={submit}
      >
        {busy ? (
          <>
            <Spinner /> {status}
          </>
        ) : !wallet.publicKey ? (
          "Connect a wallet"
        ) : insufficient ? (
          "Insufficient balance"
        ) : side === "buy" ? (
          `Buy ${symbol}`
        ) : (
          `Sell ${symbol}`
        )}
      </button>
    </div>
  );
}

export function Row({ k, v, accent }: { k: string; v: string; accent?: boolean }) {
  return (
    <div className="flex justify-between">
      <span className="text-muted">{k}</span>
      <span className={accent ? "font-semibold text-accent" : "text-ink"}>{v}</span>
    </div>
  );
}
