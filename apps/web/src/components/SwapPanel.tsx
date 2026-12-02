import { useMemo, useState } from "react";
import { PublicKey } from "@solana/web3.js";
import { useConnection, useWallet } from "@solana/wallet-adapter-react";
import { useWalletModal } from "@solana/wallet-adapter-react-ui";
import { ammSwapOut, ammSwapTx, formatSol, formatTokens, parseUnits, withSlippage, type PoolState } from "@sorryless/sdk";
import { useConfig } from "../config";
import { explorerAccount, explorerTx, sendAndConfirm } from "../solana";
import { AmountPresets, Row, SideTabs, SlippageInput, TradeButton } from "./TradePanel";

export function SwapPanel({
  poolAddress,
  pool,
  symbol,
  solBalance,
  tokenBalance,
  onDone,
}: {
  poolAddress: PublicKey;
  pool: PoolState;
  symbol: string;
  solBalance: bigint | null;
  tokenBalance: bigint | null;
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
      const amountIn = parseUnits(amount, side === "buy" ? 9 : 6);
      if (amountIn <= 0n) return null;
      const out = side === "buy" ? ammSwapOut(pool.resB, pool.resA, amountIn, pool.fee) : ammSwapOut(pool.resA, pool.resB, amountIn, pool.fee);
      if (out <= 0n) return { error: "Amount too small" };
      return { amountIn, out, minOut: withSlippage(out, bps) };
    } catch {
      return { error: "Invalid amount" };
    }
  }, [amount, side, bps, pool]);

  const priceSol = pool.resA > 0n ? (Number(pool.resB) / Number(pool.resA)) * 1e-3 : 0;

  const submit = async () => {
    setError(null);
    setSig(null);
    if (!wallet.publicKey) return setVisible(true);
    if (!quote || "error" in quote) return;
    setBusy(true);
    try {
      const { tx, signers } = ammSwapTx({
        user: wallet.publicKey,
        poolAddress,
        pool,
        side,
        amountIn: quote.amountIn,
        minOut: quote.minOut,
        ammProgramId: cfg.ammPk,
      });
      const s = await sendAndConfirm(connection, wallet, tx, signers, setStatus);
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

  const insufficient =
    quote && !("error" in quote)
      ? side === "buy"
        ? solBalance !== null && quote.amountIn + 10_000_000n > solBalance
        : tokenBalance !== null && quote.amountIn > tokenBalance
      : false;
  const getSym = side === "buy" ? symbol : "SOL";
  const fmtOut = (x: bigint) => (side === "buy" ? formatTokens(x, 2) : formatSol(x, 6));

  return (
    <div className="card !p-4">
      <div className="mb-3 flex items-center justify-between px-1">
        <h3 className="text-sm font-semibold">Swap on Lean AMM</h3>
        <a className="font-mono text-[11px] text-accent hover:underline" href={explorerAccount(poolAddress.toBase58(), cfg.cluster)} target="_blank" rel="noreferrer">
          pool ↗
        </a>
      </div>
      <SideTabs
        side={side}
        onPick={(s) => {
          if (s === side) return;
          setSide(s);
          setAmount("");
          setError(null);
        }}
      />
      <div className="well mt-3 p-3.5">
        <div className="flex justify-between text-[11px] text-muted">
          <span>You pay</span>
          <span className="font-mono">
            Bal {side === "buy" ? (solBalance !== null ? `${formatSol(solBalance, 4)} SOL` : "—") : tokenBalance !== null ? formatTokens(tokenBalance, 2) : "—"}
          </span>
        </div>
        <div className="mt-1.5 flex items-center gap-3">
          <input
            className="min-w-0 flex-1 bg-transparent font-display text-[26px] font-semibold text-ink outline-none placeholder:text-muted/50"
            inputMode="decimal"
            placeholder="0"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
          />
          <span className="shrink-0 rounded-full bg-sheet px-3 py-1 text-sm font-semibold text-ink shadow-[0_0_0_1px_var(--line)]">{side === "buy" ? "SOL" : symbol}</span>
        </div>
      </div>
      <AmountPresets side={side} amount={amount} setAmount={setAmount} solBalance={solBalance} tokenBalance={tokenBalance} />

      <div className="mt-3 flex items-center justify-between px-1 text-sm">
        <span className="text-muted">You receive</span>
        <span className={`font-mono ${quote && !("error" in quote) ? "text-ink" : "text-muted"}`}>
          {quote && !("error" in quote) ? fmtOut(quote.out) : "0"} <span className="text-muted">{getSym}</span>
        </span>
      </div>
      <div className="mt-2 space-y-1 border-t border-line px-1 pt-2.5 text-xs">
        {quote && "error" in quote && <div className="text-danger">{quote.error}</div>}
        {quote && !("error" in quote) && <Row k="Minimum" v={`${fmtOut(quote.minOut)} ${getSym}`} />}
        <Row k="Price" v={`${priceSol.toExponential(3)} SOL`} />
        <Row k="Pool" v={`${formatTokens(pool.resA, 0)} / ${formatSol(pool.resB, 2)} SOL`} />
        <Row k="Pool fee" v={`${pool.fee / 100}%`} accent />
        <div className="flex items-center justify-between pt-0.5">
          <span className="text-muted">Slippage</span>
          <SlippageInput bps={bps} setBps={setBps} />
        </div>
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
        disabled={busy || (!!wallet.publicKey && (!quote || "error" in quote || insufficient))}
        onClick={submit}
        label={!wallet.publicKey ? "Connect a wallet" : insufficient ? "Insufficient balance" : `${side === "buy" ? "Buy" : "Sell"} ${symbol}`}
      />
      <a className="mt-3 block text-center font-mono text-[11px] text-muted hover:text-accent" href="https://amm.leanclient.app/" target="_blank" rel="noreferrer">
        same pool on the Lean AMM site ↗
      </a>
    </div>
  );
}
