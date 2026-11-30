/**
 * The curve's arithmetic — a line-by-line port of `Sorryless/Math.lean` (and the checks of
 * `buyStep` / `sellStep` / `migrateStep` in `Sorryless/Program.lean`). All BigInt, floor division.
 */
import { V0, T0, TARGET, TOKEN_UNIT, LAMPORTS, TOTAL_SUPPLY_WHOLE } from "./constants.js";

const U64_MAX = (1n << 64n) - 1n;

/** SOL a buy of `lamportsIn` actually takes: no more than fills the curve to `TARGET`. */
export function buyEff(r: bigint, lamportsIn: bigint): bigint {
  const room = TARGET > r ? TARGET - r : 0n;
  return lamportsIn < room ? lamportsIn : room;
}

/** Tokens a buy of `e` lamports gets from a curve at `(r, s)`, rounded down. */
export function buyOut(r: bigint, s: bigint, e: bigint): bigint {
  return (e * (T0 - s)) / (V0 + r + e);
}

/** Lamports a sell of `t` tokens gets from a curve at `(r, s)`, rounded down. */
export function sellOut(r: bigint, s: bigint, t: bigint): bigint {
  return (t * (V0 + r)) / (T0 - s + t);
}

/** Tokens put in the AMM pool next to the curve's `r` lamports at migration. */
export function lpTokens(r: bigint, s: bigint): bigint {
  return (r * (T0 - s)) / (V0 + r);
}

/** `x * (10000 - bps) / 10000`. */
export function withSlippage(x: bigint, bps: number | bigint): bigint {
  const b = BigInt(bps);
  if (b < 0n || b > 10_000n) throw new Error("slippage bps out of range");
  return (x * (10_000n - b)) / 10_000n;
}

/** Spot price in lamports per base unit, as a float: (V0 + r) / (T0 - s). */
export function spotPriceLamportsPerUnit(r: bigint, s: bigint): number {
  return Number(V0 + r) / Number(T0 - s);
}

/** Spot price in lamports per whole token. */
export function spotPriceLamports(r: bigint, s: bigint): number {
  return spotPriceLamportsPerUnit(r, s) * Number(TOKEN_UNIT);
}

/** Spot price in SOL per whole token. */
export function spotPriceSol(r: bigint, s: bigint): number {
  return spotPriceLamports(r, s) / Number(LAMPORTS);
}

/** Market cap in SOL: spot price × ~1B tokens. */
export function marketCapSol(r: bigint, s: bigint): number {
  return spotPriceSol(r, s) * TOTAL_SUPPLY_WHOLE;
}

/** Fraction (0..1) of the way to `TARGET`. */
export function progress(r: bigint): number {
  const p = Number(r) / Number(TARGET);
  return p < 0 ? 0 : p > 1 ? 1 : p;
}

export class QuoteError extends Error {
  constructor(
    public code: "complete" | "invalid" | "slippage" | "insufficient",
    msg: string,
  ) {
    super(msg);
  }
}

export interface BuyQuote {
  /** Lamports actually taken (clamped to TARGET - r). */
  eff: bigint;
  /** Tokens received (base units). */
  out: bigint;
  /** Least tokens accepted for `eff` (what the UI shows). */
  minOut: bigint;
  /** minTokensOut to pass on-chain together with `lamportsIn`: a price limit for the whole amount. */
  minOutArg: bigint;
  /** What the buyer asked to spend (send this; only `eff` is taken). */
  lamportsIn: bigint;
  newReal: bigint;
  newSold: bigint;
  /** Average price paid, lamports per whole token. */
  avgPriceLamports: number;
  /** Relative price impact (0.01 = 1%). */
  priceImpact: number;
  /** Whether this buy completes the curve. */
  completes: boolean;
  /** Whether the input was clamped. */
  clamped: boolean;
}

/** Quote a buy, mirroring every check of `buyStep`. Throws `QuoteError` if it would fail on-chain. */
export function quoteBuy(r: bigint, s: bigint, lamportsIn: bigint, slippageBps: number | bigint = 100): BuyQuote {
  if (!(r < TARGET)) throw new QuoteError("complete", "curve is complete");
  if (!(s < T0 && lamportsIn > 0n)) throw new QuoteError("invalid", "invalid amount");
  if (lamportsIn > U64_MAX) throw new QuoteError("invalid", "amount too large");
  const eff = buyEff(r, lamportsIn);
  const out = buyOut(r, s, eff);
  if (!(out > 0n && out < T0 - s)) throw new QuoteError("invalid", "amount too small");
  const newReal = r + eff;
  const newSold = s + out;
  const spot0 = spotPriceLamportsPerUnit(r, s);
  const spot1 = spotPriceLamportsPerUnit(newReal, newSold);
  return {
    eff,
    out,
    minOut: withSlippage(out, slippageBps),
    // the on-chain limit is a price: minTokensOut for the whole lamportsIn, scaled down on chain to
    // the part the curve has room for (so a last buy that gets less room still goes through)
    minOutArg: (withSlippage(out, slippageBps) * lamportsIn) / eff,
    lamportsIn,
    newReal,
    newSold,
    avgPriceLamports: (Number(eff) / Number(out)) * Number(TOKEN_UNIT),
    priceImpact: spot0 > 0 ? spot1 / spot0 - 1 : 0,
    completes: newReal === TARGET,
    clamped: eff < lamportsIn,
  };
}

export interface SellQuote {
  /** Lamports received. */
  gross: bigint;
  /** minLamportsOut to pass on-chain. */
  minOut: bigint;
  newReal: bigint;
  newSold: bigint;
  avgPriceLamports: number;
  priceImpact: number;
}

/** Quote a sell, mirroring every check of `sellStep`. */
export function quoteSell(r: bigint, s: bigint, tokensIn: bigint, slippageBps: number | bigint = 100): SellQuote {
  if (!(r < TARGET)) throw new QuoteError("complete", "curve is complete");
  if (!(s < T0 && tokensIn > 0n && tokensIn <= s)) throw new QuoteError("invalid", "invalid amount");
  const gross = sellOut(r, s, tokensIn);
  if (!(gross > 0n && gross <= r)) throw new QuoteError("insufficient", "amount too small");
  const newReal = r - gross;
  const newSold = s - tokensIn;
  const spot0 = spotPriceLamportsPerUnit(r, s);
  const spot1 = spotPriceLamportsPerUnit(newReal, newSold);
  return {
    gross,
    minOut: withSlippage(gross, slippageBps),
    newReal,
    newSold,
    avgPriceLamports: (Number(gross) / Number(tokensIn)) * Number(TOKEN_UNIT),
    priceImpact: spot0 > 0 ? spot1 / spot0 - 1 : 0,
  };
}

/** Tokens and SOL that migration will put in the pool (mirrors `migrateStep`). */
export function quoteMigrate(r: bigint, s: bigint): { lp: bigint; sol: bigint } {
  if (r !== TARGET) throw new QuoteError("invalid", "curve not complete");
  if (!(s < T0)) throw new QuoteError("invalid", "invalid curve");
  const lp = lpTokens(r, s);
  if (!(lp > 0n)) throw new QuoteError("invalid", "invalid curve");
  return { lp, sol: r };
}

/** Constant-product swap out for the Lean AMM: inAfterFee * resOut / (resIn + inAfterFee). */
export function ammSwapOut(resIn: bigint, resOut: bigint, amountIn: bigint, feeBps = 0): bigint {
  const inAfterFee = (amountIn * (10_000n - BigInt(feeBps))) / 10_000n;
  if (resIn + inAfterFee === 0n) return 0n;
  return (inAfterFee * resOut) / (resIn + inAfterFee);
}

/** Smallest lamportsIn that buys at least `tokens` base units (or null if impossible before TARGET). */
export function lamportsForTokens(r: bigint, s: bigint, tokens: bigint): bigint | null {
  if (tokens <= 0n || tokens >= T0 - s) return null;
  // e * (T0 - s) / (V0 + r + e) >= tokens  <=>  e >= tokens*(V0+r) / (T0 - s - tokens)
  const num = tokens * (V0 + r);
  const den = T0 - s - tokens;
  let e = (num + den - 1n) / den;
  while (buyOut(r, s, e) < tokens) e += 1n;
  if (e > TARGET - r) return null;
  return e;
}

/** Format base-unit amounts as decimal strings. */
export function formatUnits(x: bigint, decimals: number, maxFrac = decimals): string {
  const neg = x < 0n;
  const v = neg ? -x : x;
  const base = 10n ** BigInt(decimals);
  const whole = v / base;
  let frac = (v % base).toString().padStart(decimals, "0").slice(0, maxFrac).replace(/0+$/, "");
  const w = whole.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return (neg ? "-" : "") + w + (frac ? "." + frac : "");
}

/** Parse a decimal string into base units (truncates extra decimals). */
export function parseUnits(s: string, decimals: number): bigint {
  const t = s.trim().replace(/,/g, "");
  if (!/^\d*(\.\d*)?$/.test(t) || t === "" || t === ".") throw new Error("invalid number");
  const [w, f = ""] = t.split(".");
  const frac = (f + "0".repeat(decimals)).slice(0, decimals);
  return BigInt(w || "0") * 10n ** BigInt(decimals) + BigInt(frac || "0");
}

export const formatSol = (lamports: bigint, maxFrac = 4) => formatUnits(lamports, 9, maxFrac);
export const formatTokens = (units: bigint, maxFrac = 2) => formatUnits(units, 6, maxFrac);
