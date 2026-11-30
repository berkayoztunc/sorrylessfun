import { PublicKey } from "@solana/web3.js";
import { T0, V0, TOKEN_UNIT, LAMPORTS } from "./constants.js";

/** Events the program emits with `sol_log_64(op, a, b, c, d)`. */
export type CurveEvent =
  | { kind: "init"; invocation: number }
  | { kind: "buy"; invocation: number; sol: bigint; tokens: bigint; realSol: bigint; sold: bigint }
  | { kind: "sell"; invocation: number; sol: bigint; tokens: bigint; realSol: bigint; sold: bigint }
  | { kind: "migrate"; invocation: number; lpTokens: bigint; realSol: bigint; lpBurned: bigint };

const LOG64_RE = /^Program log: 0x([0-9a-fA-F]+), 0x([0-9a-fA-F]+), 0x([0-9a-fA-F]+), 0x([0-9a-fA-F]+), 0x([0-9a-fA-F]+)$/;
const INVOKE_RE = /^Program (\S+) invoke \[(\d+)\]$/;
const SUCCESS_RE = /^Program (\S+) success$/;
const FAILED_RE = /^Program (\S+) failed/;

/**
 * Parse the program's events from a transaction's log messages. Only lines emitted while `programId`
 * is the innermost running program, between its `invoke` and its `success`, count; events of an
 * invocation that fails are dropped. `invocation` is the 0-based index of the program's invocation
 * in the transaction (in execution order, inner invocations included), used to match the event to
 * its instruction's accounts.
 */
export function parseEvents(logs: readonly string[] | null | undefined, programId: PublicKey | string): CurveEvent[] {
  if (!logs) return [];
  const pid = typeof programId === "string" ? programId : programId.toBase58();
  const out: CurveEvent[] = [];
  const stack: { program: string; invocation: number; pending: CurveEvent[] }[] = [];
  let invocations = 0;
  for (const line of logs) {
    let m: RegExpMatchArray | null;
    if ((m = line.match(INVOKE_RE))) {
      const isOurs = m[1] === pid;
      stack.push({ program: m[1], invocation: isOurs ? invocations++ : -1, pending: [] });
      continue;
    }
    if ((m = line.match(SUCCESS_RE))) {
      const top = stack.pop();
      if (top && top.program === m[1] && top.program === pid) out.push(...top.pending);
      continue;
    }
    if ((m = line.match(FAILED_RE))) {
      stack.pop();
      continue;
    }
    const top = stack[stack.length - 1];
    if (!top || top.program !== pid) continue;
    if ((m = line.match(LOG64_RE))) {
      const [op, a, b, c, d] = m.slice(1, 6).map((h) => BigInt("0x" + h));
      const ev = toEvent(Number(op), a, b, c, d, top.invocation);
      if (ev) top.pending.push(ev);
    }
  }
  return out;
}

function toEvent(op: number, a: bigint, b: bigint, c: bigint, d: bigint, invocation: number): CurveEvent | null {
  switch (op) {
    case 0:
      return a === 0n && b === 0n && c === 0n && d === 0n ? { kind: "init", invocation } : null;
    case 1:
      return { kind: "buy", invocation, sol: a, tokens: b, realSol: c, sold: d };
    case 2:
      return { kind: "sell", invocation, sol: a, tokens: b, realSol: c, sold: d };
    case 3:
      return { kind: "migrate", invocation, lpTokens: a, realSol: b, lpBurned: c };
    default:
      return null;
  }
}

/** Minimal shape of a `getTransaction` (encoding "json") result, also what Helius "raw" webhooks send. */
export interface RawTransaction {
  slot: number;
  blockTime?: number | null;
  transaction: {
    signatures: string[];
    message: {
      accountKeys: (string | { pubkey: string })[];
      instructions: { programIdIndex: number; accounts: number[]; data?: string }[];
    };
  };
  meta: {
    err: unknown;
    logMessages?: string[] | null;
    innerInstructions?: { index: number; instructions: { programIdIndex: number; accounts: number[] }[] }[] | null;
    loadedAddresses?: { writable: string[]; readonly: string[] } | null;
  } | null;
}

export interface DecodedEvent {
  signature: string;
  slot: number;
  blockTime: number | null;
  event: CurveEvent;
  /** Account keys of the instruction that emitted the event, in instruction order. */
  accounts: string[];
  /** Convenience: account 0 (creator / buyer / seller / cranker), mint, pool (migrate only). */
  user: string;
  mint: string;
  curve: string;
  pool?: string;
}

/**
 * Decode every event of a successful transaction together with its instruction's accounts. The n-th
 * invocation of the program in the logs is the n-th instruction of the program in execution order
 * (each top-level instruction, then its inner instructions).
 */
export function decodeTransactionEvents(tx: RawTransaction, programId: PublicKey | string): DecodedEvent[] {
  if (!tx.meta || tx.meta.err) return [];
  const pid = typeof programId === "string" ? programId : programId.toBase58();
  const keys = [
    ...tx.transaction.message.accountKeys.map((k) => (typeof k === "string" ? k : k.pubkey)),
    ...(tx.meta.loadedAddresses?.writable ?? []),
    ...(tx.meta.loadedAddresses?.readonly ?? []),
  ];
  const inner = new Map<number, { programIdIndex: number; accounts: number[] }[]>();
  for (const ii of tx.meta.innerInstructions ?? []) inner.set(ii.index, ii.instructions);
  const invocations: string[][] = [];
  tx.transaction.message.instructions.forEach((ix, i) => {
    for (const x of [ix, ...(inner.get(i) ?? [])]) {
      if (keys[x.programIdIndex] === pid) invocations.push(x.accounts.map((a) => keys[a]));
    }
  });
  const events = parseEvents(tx.meta.logMessages, pid);
  const sig = tx.transaction.signatures[0];
  const out: DecodedEvent[] = [];
  for (const ev of events) {
    const accounts = invocations[ev.invocation];
    if (!accounts) continue;
    out.push({
      signature: sig,
      slot: tx.slot,
      blockTime: tx.blockTime ?? null,
      event: ev,
      accounts,
      user: accounts[0],
      curve: accounts[1],
      mint: accounts[2],
      pool: ev.kind === "migrate" ? accounts[7] : undefined,
    });
  }
  return out;
}

/** Spot price (SOL per whole token) after an event's state `(realSol, sold)`. */
export function priceSolAt(realSol: bigint, sold: bigint): number {
  return ((Number(V0 + realSol) / Number(T0 - sold)) * Number(TOKEN_UNIT)) / Number(LAMPORTS);
}
