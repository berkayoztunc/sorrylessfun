import { ComputeBudgetProgram, Connection, Keypair, PACKET_DATA_SIZE, Transaction, TransactionInstruction } from "@solana/web3.js";
import { explainError } from "@sorryless/sdk";
import { getSettings } from "./settings";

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

const CB = ComputeBudgetProgram.programId;
/** ComputeBudget instruction tags: 2 = SetComputeUnitLimit, 3 = SetComputeUnitPrice. */
const hasCb = (tx: Transaction, tag: number) => tx.instructions.some((ix) => ix.programId.equals(CB) && ix.data[0] === tag);

/** Prepend `ix` unless the transaction would no longer fit in a packet (then leave it as it is). */
function tryPrepend(tx: Transaction, ix: TransactionInstruction): boolean {
  tx.instructions.unshift(ix);
  try {
    const sigs = tx.compileMessage().header.numRequiredSignatures;
    if (tx.serializeMessage().length + 1 + 64 * sigs <= PACKET_DATA_SIZE) return true;
  } catch {}
  tx.instructions.shift();
  return false;
}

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

  // priority fee from the settings menu (µ-lamports per compute unit)
  const priority = getSettings().priorityMicroLamports;
  const priced = priority > 0 && !hasCb(tx, 3) && tryPrepend(tx, ComputeBudgetProgram.setComputeUnitPrice({ microLamports: priority }));

  onStatus?.("Simulating…");
  const sim = await connection.simulateTransaction(tx.compileMessage(), undefined);
  if (sim.value.err) {
    throw new TxError(explainError(sim.value.err, sim.value.logs), sim.value.logs);
  }
  // with a priority fee, pay for the units the transaction uses (+20%), not the 200k-per-instruction default
  if (priced && !hasCb(tx, 2) && sim.value.unitsConsumed) {
    tryPrepend(tx, ComputeBudgetProgram.setComputeUnitLimit({ units: Math.min(1_400_000, Math.ceil(sim.value.unitsConsumed * 1.2) + 1_000) }));
  }
  if (signers.length) tx.partialSign(...signers);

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
