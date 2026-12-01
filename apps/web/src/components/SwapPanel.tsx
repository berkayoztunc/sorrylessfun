import { useMemo, useState } from "react";
import { PublicKey } from "@solana/web3.js";
import { useConnection, useWallet } from "@solana/wallet-adapter-react";
import { useWalletModal } from "@solana/wallet-adapter-react-ui";
import { ammSwapOut, ammSwapTx, formatSol, formatTokens, parseUnits, withSlippage, type PoolState } from "@sorryless/sdk";
import { useConfig } from "../config";
import { explorerAccount, explorerTx, sendAndConfirm } from "../solana";
import { Spinner } from "./bits";
import { Row, SlippageInput } from "./TradePanel";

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

  return (
    <div className="card">
      <div className="mb-3 flex items-center justify-between">
        <h3 className="font-semibold">Swap on Lean AMM</h3>
        <a className="text-xs text-accent hover:underline" href={explorerAccount(poolAddress.toBase58(), cfg.cluster)} target="_blank" rel="noreferrer">
          Pool ↗
        </a>
      </div>
      <div className="well grid grid-cols-2 gap-1 p-1">
        {(["buy", "sell"] as const).map((s) => (
          <button
            key={s}
            onClick={() => {
              setSide(s);
              setAmount("");
            }}
            className={`rounded-[9px] py-2.5 text-sm font-semibold capitalize transition ${
              side === s ? (s === "buy" ? "bg-ok text-white" : "bg-danger text-white") : "text-muted hover:text-ink"
            }`}
          >
            {s}
          </button>
        ))}
      </div>
      <div className="mb-1.5 mt-4 flex justify-between text-xs text-muted">
        <span>Amount ({side === "buy" ? "SOL" : symbol})</span>
        <span>
          Balance:{" "}
          {side === "buy" ? (solBalance !== null ? `${formatSol(solBalance, 4)} SOL` : "–") : tokenBalance !== null ? formatTokens(tokenBalance) : "–"}
        </span>
      </div>
      <input className="input text-lg" inputMode="decimal" placeholder="0.0" value={amount} onChange={(e) => setAmount(e.target.value)} />
      <div className="mt-3">
        <SlippageInput bps={bps} setBps={setBps} />
      </div>
      <div className="mt-4 space-y-1.5 font-mono text-xs">
        <Row k="Pool reserves" v={`${formatTokens(pool.resA, 0)} ${symbol} / ${formatSol(pool.resB, 2)} SOL`} />
        <Row k="Price" v={`${priceSol.toExponential(3)} SOL`} />
        <Row k="Pool fee" v={`${pool.fee / 100}%`} accent />
        {quote && "error" in quote && <div className="text-danger">{quote.error}</div>}
        {quote && !("error" in quote) && (
          <>
            <Row k="You receive" v={side === "buy" ? `${formatTokens(quote.out)} ${symbol}` : `${formatSol(quote.out, 6)} SOL`} />
            <Row k="Minimum received" v={side === "buy" ? `${formatTokens(quote.minOut)} ${symbol}` : `${formatSol(quote.minOut, 6)} SOL`} />
          </>
        )}
      </div>
      {error && <div className="mt-3 border-l-2 border-danger pl-3 text-xs text-danger">{error}</div>}
      {sig && (
        <a className="mt-3 block text-xs text-accent hover:underline" href={explorerTx(sig, cfg.cluster)} target="_blank" rel="noreferrer">
          Confirmed — view transaction ↗
        </a>
      )}
      <button
        className={`${side === "buy" ? "btn-primary" : "btn-danger"} mt-4 w-full py-3`}
        disabled={busy || (!!wallet.publicKey && (!quote || "error" in quote))}
        onClick={submit}
      >
        {busy ? (
          <>
            <Spinner /> {status}
          </>
        ) : !wallet.publicKey ? (
          "Connect wallet"
        ) : (
          `Swap ${side === "buy" ? "SOL → " + symbol : symbol + " → SOL"}`
        )}
      </button>
      <a className="btn-ghost mt-2 w-full py-3" href="https://amm.leanclient.app/" target="_blank" rel="noreferrer">
        Lean AMM ↗
      </a>
      <p className="mt-2 text-center text-xs text-muted">Same pool, also tradable on the Lean AMM site.</p>
    </div>
  );
}
