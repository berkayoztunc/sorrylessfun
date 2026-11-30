import { describe, expect, it } from "vitest";
import { Keypair, PublicKey } from "@solana/web3.js";
import {
  T0,
  TARGET,
  V0,
  buyEff,
  buyOut,
  sellOut,
  lpTokens,
  quoteBuy,
  quoteSell,
  withSlippage,
  marketCapSol,
  spotPriceSol,
  parseEvents,
  decodeCurve,
  decodeTransactionEvents,
  findCurvePda,
  createTokenTx,
  prepareMigrateTxs,
  buyTx,
  sellTx,
  txSize,
  explainError,
  parseUnits,
  formatUnits,
  lamportsForTokens,
  CURVE_SIZE,
  buyIx,
} from "../src/index.js";

const PROGRAM = new PublicKey("LeanBC1111111111111111111111111111111111111");
const conn = { getMinimumBalanceForRentExemption: async (n: number) => (n + 128) * 6960 };

describe("math (Sorryless/Math.lean)", () => {
  it("first buy of 1 SOL", () => {
    const e = 1_000_000_000n;
    expect(buyOut(0n, 0n, e)).toBe((e * T0) / (V0 + e));
    expect(buyOut(0n, 0n, e)).toBe(34_612_903_225_806n);
  });

  it("buyEff clamps to TARGET", () => {
    expect(buyEff(0n, 100_000_000_000n)).toBe(TARGET);
    expect(buyEff(80_000_000_000n, 1n)).toBe(1n);
    expect(buyEff(TARGET, 5n)).toBe(0n);
  });

  it("full fill sells ~793.1M tokens and lp ~206.9M", () => {
    const sold = buyOut(0n, 0n, TARGET);
    expect(Number(sold) / 1e6).toBeCloseTo(793_100_000, -5);
    const lp = lpTokens(TARGET, sold);
    expect(Number(lp) / 1e6).toBeCloseTo(206_900_000, -5);
    expect(sold + lp < T0).toBe(true);
  });

  it("round trip never profits", () => {
    let r = 0n,
      s = 0n;
    for (const e of [1n, 7n, 1_000n, 123_456_789n, 1_000_000_000n, 5_000_000_000n, 33_333_333_333n]) {
      const out = buyOut(r, s, e);
      expect(sellOut(r + e, s + out, out) <= e).toBe(true);
      r += e;
      s += out;
    }
  });

  it("invariant holds across random trades", () => {
    let r = 0n,
      s = 0n,
      seed = 42;
    const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2 ** 31), seed);
    for (let i = 0; i < 500 && r < TARGET; i++) {
      if (rnd() % 3 !== 0 || s === 0n) {
        const q = quoteBuy(r, s, BigInt(rnd()) * 100n + 1_000_000n, 0);
        r = q.newReal;
        s = q.newSold;
      } else {
        const t = (s * BigInt(rnd() % 100)) / 100n + 1n;
        try {
          const q = quoteSell(r, s, t > s ? s : t, 0);
          expect(q.gross <= r).toBe(true);
          r = q.newReal;
          s = q.newSold;
        } catch {}
      }
      expect((V0 + r) * (T0 - s) >= V0 * T0).toBe(true);
      expect(r <= TARGET).toBe(true);
    }
  });

  it("quotes + slippage", () => {
    expect(withSlippage(10_000n, 100)).toBe(9_900n);
    const q = quoteBuy(0n, 0n, 2n * TARGET, 50);
    expect(q.eff).toBe(TARGET);
    expect(q.clamped).toBe(true);
    expect(q.completes).toBe(true);
    expect(() => quoteBuy(TARGET, q.newSold, 1n)).toThrow();
    expect(() => quoteSell(0n, 0n, 1n)).toThrow();
    const need = lamportsForTokens(0n, 0n, 1_000_000_000n)!;
    expect(buyOut(0n, 0n, need) >= 1_000_000_000n).toBe(true);
    expect(buyOut(0n, 0n, need - 1n) < 1_000_000_000n).toBe(true);
  });

  it("price + market cap", () => {
    // 30 SOL / 1.073B tokens ≈ 2.796e-8 SOL per token, mcap ≈ 27.96 SOL
    expect(spotPriceSol(0n, 0n)).toBeCloseTo(30 / 1.073e9, 15);
    expect(marketCapSol(0n, 0n)).toBeCloseTo(27.96, 1);
  });

  it("units", () => {
    expect(parseUnits("1.5", 9)).toBe(1_500_000_000n);
    expect(parseUnits("0.0000001", 6)).toBe(0n);
    expect(formatUnits(1_234_567_890n, 9)).toBe("1.23456789");
    expect(formatUnits(1_000_000_000_000n, 6, 2)).toBe("1,000,000");
  });
});

describe("layout", () => {
  it("decodes a curve", () => {
    const d = new Uint8Array(CURVE_SIZE);
    d.set(new TextEncoder().encode("LEANBC01"), 0);
    d[8] = 1;
    d[9] = 254;
    const mint = Keypair.generate().publicKey;
    d.set(mint.toBytes(), 16);
    new DataView(d.buffer).setBigUint64(80, TARGET, true);
    new DataView(d.buffer).setBigUint64(88, 123n, true);
    const c = decodeCurve(d);
    expect(c.mint.equals(mint)).toBe(true);
    expect(c.complete).toBe(true);
    expect(c.pool).toBeNull();
    expect(c.sold).toBe(123n);
  });
});

describe("events", () => {
  const pid = PROGRAM.toBase58();
  const logs = [
    "Program ComputeBudget111111111111111111111111111111 invoke [1]",
    "Program ComputeBudget111111111111111111111111111111 success",
    `Program ${pid} invoke [1]`,
    "Program 11111111111111111111111111111111 invoke [2]",
    "Program log: 0x9, 0x9, 0x9, 0x9, 0x9",
    "Program 11111111111111111111111111111111 success",
    "Program log: 0x3b9aca00, 0x1f7b2d0cbe8e, 0x3b9aca00, 0x1f7b2d0cbe8e",
    "Program log: 0x1, 0x3b9aca00, 0x1f7b2d0cbe8e, 0x3b9aca00, 0x1f7b2d0cbe8e",
    `Program ${pid} consumed 5000 of 200000 compute units`,
    `Program ${pid} success`,
    `Program ${pid} invoke [1]`,
    "Program log: 0x2, 0x1, 0x2, 0x3, 0x4",
    `Program ${pid} failed: custom program error: 0x2`,
  ];
  it("parses only successful, own, top-of-stack log64 lines", () => {
    const ev = parseEvents(logs, pid);
    expect(ev).toHaveLength(1);
    expect(ev[0]).toMatchObject({ kind: "buy", invocation: 0, sol: 1_000_000_000n, tokens: 0x1f7b2d0cbe8en });
  });

  it("maps events to instruction accounts", () => {
    const mint = Keypair.generate().publicKey.toBase58();
    const buyer = Keypair.generate().publicKey.toBase58();
    const [curve] = findCurvePda(mint, PROGRAM);
    const decoded = decodeTransactionEvents(
      {
        slot: 10,
        blockTime: 1700000000,
        transaction: {
          signatures: ["sig1"],
          message: {
            accountKeys: [buyer, curve.toBase58(), mint, "ata", "ComputeBudget111111111111111111111111111111", pid],
            instructions: [
              { programIdIndex: 4, accounts: [] },
              { programIdIndex: 5, accounts: [0, 1, 2, 3] },
            ],
          },
        },
        meta: { err: null, logMessages: logs.slice(0, 10), innerInstructions: [] },
      },
      pid,
    );
    expect(decoded).toHaveLength(1);
    expect(decoded[0].mint).toBe(mint);
    expect(decoded[0].user).toBe(buyer);
  });
});

describe("transactions", () => {
  it("createTokenTx with initial buy fits", async () => {
    const creator = Keypair.generate().publicKey;
    const mint = Keypair.generate();
    const { tx, signers } = await createTokenTx({
      connection: conn,
      programId: PROGRAM,
      creator,
      mint,
      name: "A".repeat(32),
      symbol: "B".repeat(10),
      uri: "https://sorryless.example.workers.dev/api/meta/" + "f".repeat(64) + ".json",
      initialBuyLamports: 1_000_000_000n,
    });
    expect(signers).toHaveLength(1);
    expect(txSize(tx)).toBeLessThanOrEqual(1232);
    expect(tx.instructions).toHaveLength(9);
  });

  it("buy/sell ix layout", () => {
    const buyer = Keypair.generate().publicKey;
    const mint = Keypair.generate().publicKey;
    const ix = buyIx({ programId: PROGRAM, buyer, mint, lamportsIn: 5n, minTokensOut: 7n });
    expect(ix.keys).toHaveLength(6);
    expect([...ix.data]).toEqual([1, 5, 0, 0, 0, 0, 0, 0, 0, 7, 0, 0, 0, 0, 0, 0, 0]);
    expect(buyTx({ programId: PROGRAM, buyer, mint, lamportsIn: 1n, minTokensOut: 1n }).tx.instructions).toHaveLength(2);
    expect(sellTx({ programId: PROGRAM, seller: buyer, mint, tokensIn: 1n, minLamportsOut: 0n }).tx.instructions[0].keys).toHaveLength(5);
  });

  it("migration plan fits and pool signs both", async () => {
    const cranker = Keypair.generate().publicKey;
    const mint = Keypair.generate().publicKey;
    const plan = await prepareMigrateTxs({ connection: conn, programId: PROGRAM, cranker, mint });
    expect(plan.txs.length).toBeGreaterThanOrEqual(2);
    for (const t of plan.txs) expect(txSize(t.tx)).toBeLessThanOrEqual(1232);
    const poolKey = plan.pool.publicKey.toBase58();
    expect(plan.txs[0].signers.map((k) => k.publicKey.toBase58())).toContain(poolKey);
    const last = plan.txs[plan.txs.length - 1];
    expect(last.signers.map((k) => k.publicKey.toBase58())).toEqual([poolKey]);
    const mig = last.tx.instructions[1];
    expect(mig.keys).toHaveLength(16);
    expect(mig.data[0]).toBe(3);
    expect(mig.keys[7].isSigner).toBe(true);
  });

  it("explains errors", () => {
    expect(explainError({ InstructionError: [1, { Custom: 2 }] })).toMatch(/Slippage/);
    expect(explainError(new Error("failed: custom program error: 0x4"))).toMatch(/migrated/);
  });
});
