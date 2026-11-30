import { Connection, Keypair, Transaction } from "@solana/web3.js";
import { explainError } from "@sorryless/sdk";

export interface SignerWallet {
  publicKey: { toBase58(): string } | null;
  signTransaction?: <T extends Transaction>(tx: T) => Promise<T>;
}

export class TxError extends Error {
  constructor(
    message: string,
    public logs?: string[] | null,
  ) {
    super(message);
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Sign (extra keypairs + wallet), simulate, send, and confirm by polling getSignatureStatuses
 * (the RPC proxy has no websocket). Throws TxError with a human-readable message.
 */
export async function sendAndConfirm(
  connection: Connection,
  wallet: SignerWallet,
  tx: Transaction,
  signers: Keypair[] = [],
  onStatus?: (s: string) => void,
): Promise<string> {
  if (!wallet.publicKey || !wallet.signTransaction) throw new TxError("Connect a wallet that can sign transactions.");
  const { blockhash, lastValidBlockHeight } = await connection.getLatestBlockhash("confirmed");
  tx.recentBlockhash = blockhash;
  if (signers.length) tx.partialSign(...signers);

  onStatus?.("Simulating…");
  const sim = await connection.simulateTransaction(tx.compileMessage(), undefined);
  if (sim.value.err) {
    throw new TxError(explainError(sim.value.err, sim.value.logs), sim.value.logs);
  }

  onStatus?.("Waiting for wallet…");
  let signed: Transaction;
  try {
    signed = await wallet.signTransaction(tx);
  } catch (e) {
    throw new TxError(explainError(e));
  }

  onStatus?.("Sending…");
  let sig: string;
  try {
    sig = await connection.sendRawTransaction(signed.serialize(), { skipPreflight: true, maxRetries: 0 });
  } catch (e) {
    throw new TxError(explainError(e));
  }

  onStatus?.("Confirming…");
  const raw = signed.serialize();
  for (let i = 0; ; i++) {
    const st = (await connection.getSignatureStatuses([sig])).value[0];
    if (st?.err) throw new TxError(explainError(st.err));
    if (st && (st.confirmationStatus === "confirmed" || st.confirmationStatus === "finalized")) return sig;
    if (i % 5 === 4) {
      const epoch = await connection.getEpochInfo("confirmed");
      if (epoch.blockHeight !== undefined && epoch.blockHeight > lastValidBlockHeight) {
        throw new TxError("Transaction expired before it was confirmed. Please retry.");
      }
      // re-broadcast while still valid
      connection.sendRawTransaction(raw, { skipPreflight: true, maxRetries: 0 }).catch(() => {});
    }
    await sleep(1000);
  }
}

export function explorerTx(sig: string, cluster: string): string {
  return `https://solscan.io/tx/${sig}${cluster === "mainnet-beta" || cluster === "mainnet" ? "" : `?cluster=${cluster}`}`;
}
export function explorerAccount(addr: string, cluster: string): string {
  return `https://solscan.io/account/${addr}${cluster === "mainnet-beta" || cluster === "mainnet" ? "" : `?cluster=${cluster}`}`;
}
/** The same account on the Solana Explorer (explorer.solana.com). */
export function solanaExplorerAccount(addr: string, cluster: string): string {
  return `https://explorer.solana.com/address/${addr}${cluster === "mainnet-beta" || cluster === "mainnet" ? "" : `?cluster=${cluster}`}`;
}
/** OtterSec's verified-build status of a program. */
export function otterSecStatus(programId: string): string {
  return `https://verify.osec.io/status/${programId}`;
}
/** "mainnet-beta" is the RPC moniker; people say "mainnet". */
export function clusterLabel(cluster: string): string {
  return cluster === "mainnet-beta" ? "mainnet" : cluster;
}
