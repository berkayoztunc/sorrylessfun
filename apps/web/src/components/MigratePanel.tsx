import { useState } from "react";
import { Keypair, PublicKey } from "@solana/web3.js";
import { useConnection, useWallet } from "@solana/wallet-adapter-react";
import { useWalletModal } from "@solana/wallet-adapter-react-ui";
import { formatSol, formatTokens, prepareMigrateTxs, quoteMigrate, type CurveState } from "@sorryless/sdk";
import { useConfig } from "../config";
import { explorerTx, sendAndConfirm } from "../solana";
import { Spinner } from "./bits";

interface Saved {
  pool: number[];
  lpMint: number[];
  done: number;
}

const key = (mint: string) => `lean-migrate:${mint}`;

function load(mint: string): Saved | null {
  try {
    const s = sessionStorage.getItem(key(mint));
    return s ? (JSON.parse(s) as Saved) : null;
  } catch {
    return null;
  }
}
function save(mint: string, s: Saved | null) {
  try {
    if (s) sessionStorage.setItem(key(mint), JSON.stringify(s));
    else sessionStorage.removeItem(key(mint));
  } catch {}
}

export function MigratePanel({ mint, curve, onDone }: { mint: PublicKey; curve: CurveState; onDone: () => void }) {
  const cfg = useConfig();
  const { connection } = useConnection();
  const wallet = useWallet();
  const { setVisible } = useWalletModal();
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [sigs, setSigs] = useState<string[]>([]);
  const m = (() => {
    try {
      return quoteMigrate(curve.realSol, curve.sold);
    } catch {
      return null;
    }
  })();

  const run = async () => {
    setError(null);
    if (!wallet.publicKey) return setVisible(true);
    if (!cfg.programPk) return;
    setBusy(true);
    const mintStr = mint.toBase58();
    try {
      let saved = load(mintStr);
      if (!saved) {
        saved = { pool: [...Keypair.generate().secretKey], lpMint: [...Keypair.generate().secretKey], done: 0 };
        save(mintStr, saved);
      }
      const plan = await prepareMigrateTxs({
        connection,
        programId: cfg.programPk,
        cranker: wallet.publicKey,
        mint,
        ammProgramId: cfg.ammPk,
        pool: Keypair.fromSecretKey(Uint8Array.from(saved.pool)),
        lpMint: Keypair.fromSecretKey(Uint8Array.from(saved.lpMint)),
      });
      for (let i = saved.done; i < plan.txs.length; i++) {
        const label = i === plan.txs.length - 1 ? "Migrating" : `Preparing accounts (${i + 1}/${plan.txs.length - 1})`;
        const sig = await sendAndConfirm(connection, wallet, plan.txs[i].tx, plan.txs[i].signers, (s) => setStatus(`${label}: ${s}`));
        setSigs((x) => [...x, sig]);
        saved = { ...saved, done: i + 1 };
        save(mintStr, saved);
      }
      save(mintStr, null);
      onDone();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
      setStatus("");
    }
  };

  return (
    <div className="card !shadow-[0_0_0_1.5px_var(--warn)]">
      <div className="flex items-center gap-2">
        <span className="text-lg">🎓</span>
        <h3 className="font-semibold">Curve complete</h3>
      </div>
      <p className="mt-2 text-sm text-muted">
        The curve reached 85 SOL. Anyone can migrate it: the program mints the pool's share at the curve's last price, removes the mint
        authority forever, opens a 0%-fee Lean AMM pool and burns all LP tokens.
      </p>
      {m && (
        <div className="mt-4 space-y-1.5 text-xs">
          <div className="flex justify-between">
            <span className="text-muted">SOL into pool</span>
            <span>{formatSol(m.sol, 2)} SOL</span>
          </div>
          <div className="flex justify-between">
            <span className="text-muted">Tokens into pool</span>
            <span>{formatTokens(m.lp, 0)}</span>
          </div>
          <div className="flex justify-between">
            <span className="text-muted">You pay</span>
            <span>only rent + network fees (~0.01 SOL)</span>
          </div>
        </div>
      )}
      {error && <div className="mt-3 border-l-2 border-danger pl-3 text-xs text-danger">{error}</div>}
      {sigs.map((s) => (
        <a key={s} className="mt-1 block truncate text-xs text-accent hover:underline" href={explorerTx(s, cfg.cluster)} target="_blank" rel="noreferrer">
          ✓ {s}
        </a>
      ))}
      <button className="btn-primary mt-4 w-full py-3" onClick={run} disabled={busy}>
        {busy ? (
          <>
            <Spinner /> {status}
          </>
        ) : wallet.publicKey ? (
          "Migrate to Lean AMM"
        ) : (
          "Connect wallet to migrate"
        )}
      </button>
    </div>
  );
}
