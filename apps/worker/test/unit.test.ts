import { describe, expect, it } from "vitest";
import { validateRpcBody } from "../src/rpc";
import { normalizeMeta, sniffImage } from "../src/media";

describe("rpc allowlist", () => {
  it("accepts allowed methods, rejects others", () => {
    expect(validateRpcBody({ jsonrpc: "2.0", id: 1, method: "getAccountInfo", params: [] })).toBeNull();
    expect(validateRpcBody([{ method: "getSlot" }, { method: "getBalance" }])).toBeNull();
    expect(validateRpcBody({ method: "requestAirdrop" })?.status).toBe(403);
    expect(validateRpcBody([])?.status).toBe(400);
    expect(validateRpcBody(Array.from({ length: 21 }, () => ({ method: "getSlot" })))?.status).toBe(400);
  });
});

describe("media", () => {
  it("sniffs images", () => {
    expect(sniffImage(Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0, 0, 0, 0]))).toBe("image/png");
    expect(sniffImage(Uint8Array.from([0xff, 0xd8, 0xff, 0]))).toBe("image/jpeg");
    expect(sniffImage(new TextEncoder().encode("<svg></svg>"))).toBeNull();
  });
  it("normalizes metadata", () => {
    const r = normalizeMeta({ name: "Lean", symbol: "LEAN", description: "x", image: "https://a.b/c.png", socials: { website: "https://lean.dev" } });
    expect(r.ok).toBe(true);
    expect(normalizeMeta({ name: "", symbol: "X" }).ok).toBe(false);
    expect(normalizeMeta({ name: "A", symbol: "X", image: "javascript:alert(1)" }).ok).toBe(false);
  });
});

describe("program info", () => {
  it("base58 encodes pubkeys like the CLI", async () => {
    const { base58 } = await import("../src/program");
    expect(base58(new Uint8Array(32))).toBe("11111111111111111111111111111111");
    // the upgradeable loader's own id round-trips through its bytes
    const id = "BPFLoaderUpgradeab1e11111111111111111111111";
    const A = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
    let n = 0n;
    for (const ch of id) n = n * 58n + BigInt(A.indexOf(ch));
    const bytes = new Uint8Array(32);
    for (let i = 31; i >= 0; i--) {
      bytes[i] = Number(n & 255n);
      n >>= 8n;
    }
    expect(base58(bytes)).toBe(id);
  });
});

describe("pool snapshots", async () => {
  const { parseReserves, poolPrice } = await import("../src/pools");
  it("reads reserves from the 16-byte slice", () => {
    const b = new Uint8Array(16);
    const v = new DataView(b.buffer);
    v.setBigUint64(0, 205_490_434_644_794n, true);
    v.setBigUint64(8, 85_579_853_128n, true);
    const r = parseReserves(btoa(String.fromCharCode(...b)))!;
    expect(r).toEqual({ tokens: 205_490_434_644_794, sol: 85_579_853_128 });
    expect(poolPrice(r.sol, r.tokens)).toBeCloseTo(4.16466e-7, 10);
    expect(parseReserves(btoa("short"))).toBeNull();
  });
});
