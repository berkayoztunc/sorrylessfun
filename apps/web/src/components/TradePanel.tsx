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
          className={`rounded-[5px] px-1.5 py-0.5 font-mono ${bps === b ? "bg-ink text-sheet" : "hover:text-ink"}`}
        >
          {b / 100}%
        </button>
      ))}
      <input
        className="w-12 rounded-[5px] bg-panel px-1.5 py-0.5 text-right font-mono text-ink outline-none focus:shadow-[inset_0_0_0_1px_var(--accent)]"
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

  const paySym = side === "buy" ? "SOL" : symbol;
  const getSym = side === "buy" ? symbol : "SOL";
  const payBal =
    side === "buy" ? (solBalance !== null ? `${formatSol(solBalance, 4)} SOL` : "—") : tokenBalance !== null ? formatTokens(tokenBalance, 2) : "—";
  const receive =
    quote?.kind === "buy" ? formatTokens(quote.q.out, 2) : quote?.kind === "sell" ? formatSol(quote.q.gross, 6) : "";
  const atLeast =
    quote?.kind === "buy" ? formatTokens(quote.q.minOut, 2) : quote?.kind === "sell" ? formatSol(quote.q.minOut, 6) : null;
  const pick = (x: "buy" | "sell") => {
    if (x === side) return;
    setSide(x);
    setAmount("");
    setError(null);
  };

  return (
    <div className="card !p-4">
      <SideTabs side={side} onPick={pick} />

      <div className="well mt-3 p-3.5">
        <div className="flex justify-between text-[11px] text-muted">
          <span>You pay</span>
          <span className="font-mono">Bal {payBal}</span>
        </div>
        <div className="mt-1.5 flex items-center gap-3">
          <input
            className="min-w-0 flex-1 bg-transparent font-display text-[26px] font-semibold text-ink outline-none placeholder:text-muted/50"
            inputMode="decimal"
            placeholder="0"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
          />
          <span className="shrink-0 rounded-full bg-sheet px-3 py-1 text-sm font-semibold text-ink shadow-[0_0_0_1px_var(--line)]">{paySym}</span>
        </div>
      </div>
      <AmountPresets side={side} amount={amount} setAmount={setAmount} solBalance={solBalance} tokenBalance={tokenBalance} />

      <div className="mt-3 flex items-center justify-between rounded-[var(--radius-md)] px-1 text-sm">
        <span className="text-muted">You receive</span>
        <span className={`font-mono ${receive ? "text-ink" : "text-muted"}`}>
          {receive || "0"} <span className="text-muted">{getSym}</span>
        </span>
      </div>

      <div className="mt-2 space-y-1 border-t border-line px-1 pt-2.5 text-xs">
        {quote?.kind === "error" && <div className="text-danger">{quote.msg}</div>}
        {atLeast && <Row k="Minimum" v={`${atLeast} ${getSym}`} />}
        {quote && quote.kind !== "error" && <Row k="Price impact" v={`${(quote.q.priceImpact * 100).toFixed(2)}%`} />}
        <Row k="Fee" v="0%" accent />
        <div className="flex items-center justify-between pt-0.5">
          <span className="text-muted">Slippage</span>
          <SlippageInput bps={bps} setBps={setBps} />
        </div>
        {quote?.kind === "buy" && quote.q.clamped && (
          <div className="mt-1.5 border-l-2 border-accent pl-3 text-ink-2">
            Only {formatSol(quote.q.eff, 4)} of {formatSol(quote.q.lamportsIn, 4)} SOL is left on the curve: you pay just that, and the
            rest stays in your wallet. If someone buys first you get what is left then, at your price limit.
          </div>
        )}
        {quote?.kind === "buy" && quote.q.completes && (
          <div className="mt-1.5 border-l-2 border-accent pl-3 text-ink-2">This buy completes the curve; it can then be migrated to the Lean AMM.</div>
        )}
      </div>

      {error && <div className="mt-3 border-l-2 border-danger pl-3 text-xs text-danger">{error}</div>}
      {sig && (
        <a className="mt-3 block text-xs text-accent hover:underline" href={explorerTx(sig, cfg.cluster)} target="_blank" rel="noreferrer">
          Confirmed — view transaction ↗
        </a>
      )}

      <TradeButton
        side={side}
        busy={busy}
        status={status}
        disabled={busy || (!!wallet.publicKey && (!quote || quote.kind === "error" || insufficient))}
        onClick={submit}
        label={!wallet.publicKey ? "Connect a wallet" : insufficient ? "Insufficient balance" : `${side === "buy" ? "Buy" : "Sell"} ${symbol}`}
      />
    </div>
  );
}

/** Buy / Sell as two halves of one track. */
export function SideTabs({ side, onPick }: { side: "buy" | "sell"; onPick: (s: "buy" | "sell") => void }) {
  return (
    <div className="grid grid-cols-2 gap-1 rounded-[var(--radius-md)] bg-panel p-1">
      {(["buy", "sell"] as const).map((x) => (
        <button
          key={x}
          onClick={() => onPick(x)}
          className={`rounded-[8px] py-2 text-sm font-semibold capitalize transition ${
            side === x ? (x === "buy" ? "bg-up text-white shadow-sm" : "bg-down text-white shadow-sm") : "text-muted hover:text-ink"
          }`}
        >
          {x}
        </button>
      ))}
    </div>
  );
}

const BUY_PRESETS = ["0.1", "0.5", "1", "5"];
const SELL_PCTS = [10, 25, 50, 100];
const plain = (s: string) => s.replace(/,/g, "");

/** One-tap amounts: SOL sizes for a buy, a share of the balance for a sell. */
export function AmountPresets({
  side,
  amount,
  setAmount,
  solBalance,
  tokenBalance,
}: {
  side: "buy" | "sell";
  amount: string;
  setAmount: (s: string) => void;
  solBalance: bigint | null;
  tokenBalance: bigint | null;
}) {
  const opts =
    side === "buy"
      ? BUY_PRESETS.map((p) => ({ label: `${p} SOL`, value: p, ok: solBalance === null || parseUnitsSafe(p, 9) <= solBalance }))
      : SELL_PCTS.map((p) => ({
          label: p === 100 ? "Max" : `${p}%`,
          value: tokenBalance ? plain(formatTokens((tokenBalance * BigInt(p)) / 100n, 6)) : "",
          ok: !!tokenBalance && tokenBalance > 0n,
        }));
  return (
    <div className="mt-2 grid grid-cols-4 gap-1.5">
      {opts.map((o) => {
        const on = !!o.value && plain(amount) === o.value;
        return (
          <button
            key={o.label}
            type="button"
            disabled={!o.ok}
            onClick={() => setAmount(o.value)}
            className={`rounded-[8px] py-1.5 font-mono text-xs transition disabled:cursor-not-allowed disabled:opacity-40 ${
              on
                ? side === "buy"
                  ? "bg-up/15 text-up shadow-[inset_0_0_0_1px_var(--up)]"
                  : "bg-down/15 text-down shadow-[inset_0_0_0_1px_var(--down)]"
                : "bg-panel text-ink-2 hover:bg-panel-2 hover:text-ink"
            }`}
          >
            {o.label}
          </button>
        );
      })}
    </div>
  );
}

function parseUnitsSafe(v: string, d: number): bigint {
  try {
    return parseUnits(v, d);
  } catch {
    return 0n;
  }
}

export function TradeButton({
  side,
  busy,
  status,
  disabled,
  onClick,
  label,
}: {
  side: "buy" | "sell";
  busy: boolean;
  status: string;
  disabled: boolean;
  onClick: () => void;
  label: string;
}) {
  return (
    <button
      className={`btn mt-4 w-full py-3.5 text-[15px] text-white hover:opacity-90 ${side === "buy" ? "bg-up" : "bg-down"}`}
      disabled={disabled}
      onClick={onClick}
    >
      {busy ? (
        <>
          <Spinner /> {status}
        </>
      ) : (
        label
      )}
    </button>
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
