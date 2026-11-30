/** Custom errors of the launchpad program. */
export const PROGRAM_ERRORS: Record<number, string> = {
  1: "The curve just completed (another buy filled it first). Nothing was charged; it can be migrated to the Lean AMM now.",
  2: "Slippage: the price moved past your limit.",
  3: "The curve is not complete yet: it cannot migrate.",
  4: "The curve has migrated: trade on the Lean AMM pool.",
};

/** Some built-in Solana program errors worth a friendly message. */
const BUILTIN: Record<string, string> = {
  InsufficientFunds: "Insufficient funds.",
  InvalidArgument: "Invalid amount for the curve's current state.",
  MissingRequiredSignature: "A required signature is missing.",
  AccountAlreadyInitialized: "Already initialized.",
};

/** Extract the custom error code from an RPC/simulation error or message, if any. */
export function customErrorCode(err: unknown): number | null {
  if (err && typeof err === "object") {
    const ie = (err as { InstructionError?: [number, unknown] }).InstructionError;
    if (ie && ie[1] && typeof ie[1] === "object" && "Custom" in (ie[1] as object)) return Number((ie[1] as { Custom: number }).Custom);
  }
  const s = typeof err === "string" ? err : err instanceof Error ? err.message : JSON.stringify(err ?? "");
  const m = s.match(/custom program error: 0x([0-9a-fA-F]+)/) ?? s.match(/"Custom":\s*(\d+)/);
  if (!m) return null;
  return m[0].includes("0x") ? parseInt(m[1], 16) : parseInt(m[1], 10);
}

/** A human-readable message for an error from sending/simulating a launchpad transaction. */
export function explainError(err: unknown, logs?: readonly string[] | null): string {
  const code = customErrorCode(err);
  if (code !== null && PROGRAM_ERRORS[code]) return PROGRAM_ERRORS[code];
  const s = typeof err === "string" ? err : err instanceof Error ? err.message : JSON.stringify(err ?? "");
  for (const [k, v] of Object.entries(BUILTIN)) if (s.includes(k)) return v;
  if (/insufficient lamports|insufficient funds/i.test(s + (logs ?? []).join("\n"))) return BUILTIN.InsufficientFunds;
  if (/User rejected|rejected the request/i.test(s)) return "Transaction rejected in wallet.";
  if (/Blockhash not found|block height exceeded/i.test(s)) return "Transaction expired, please retry.";
  return s.length > 300 ? s.slice(0, 300) + "…" : s;
}
