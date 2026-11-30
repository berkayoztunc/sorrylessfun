/**
 * Seeds a local validator with demo tokens at different points on their curves (for the local UI).
 *   pnpm -C packages/sdk exec tsx scripts/seed.ts <PROGRAM_ID> [rpc] [walletToFund]
 */
import { Connection, Keypair, LAMPORTS_PER_SOL, PublicKey, Transaction } from "@solana/web3.js";
import { createTokenTx, buyTx, sellTx, fetchCurve, buyOut, tokenAta } from "../src/index.js";

const [programArg, rpc = "http://127.0.0.1:8899", fund] = process.argv.slice(2);
const programId = new PublicKey(programArg);
const conn = new Connection(rpc, "confirmed");
const SOL = BigInt(LAMPORTS_PER_SOL);

async function send(tx: Transaction, payer: Keypair, extra: Keypair[] = []) {
  const bh = await conn.getLatestBlockhash();
  tx.recentBlockhash = bh.blockhash;
  tx.feePayer = payer.publicKey;
  tx.sign(payer, ...extra);
  const sig = await conn.sendRawTransaction(tx.serialize());
  await conn.confirmTransaction({ signature: sig, ...bh }, "confirmed");
}
async function funded(sol: number) {
  const k = Keypair.generate();
  const bh = await conn.getLatestBlockhash();
  await conn.confirmTransaction({ signature: await conn.requestAirdrop(k.publicKey, sol * LAMPORTS_PER_SOL), ...bh }, "confirmed");
  return k;
}

const demos: [string, string, number[]][] = [
  ["Lean Cat", "LCAT", [0.5, 2, 1.2, 3]],
  ["Proof Dog", "PROOF", [5, 8, 3, 10, 6]],
  ["Kernel Frog", "KRNL", [20, 15, 12, 10]],
  ["Zero Fee", "ZERO", [0.2]],
  ["Omega", "OMEGA", [1, 0.5, 0.7, 0.3, 2, 1]],
];

import { deflateSync, crc32 } from "node:zlib";
const COLORS: [number, number, number][] = [[124, 58, 237], [5, 150, 105], [217, 119, 6], [37, 99, 235], [219, 39, 119]];
/** A 128×128 PNG: a diagonal gradient from the token's colour, made without any image library. */
function pngImage([r, g, b]: [number, number, number]): Buffer {
  const W = 128;
  const raw = Buffer.alloc((W * 3 + 1) * W);
  for (let y = 0; y < W; y++) {
    raw[y * (W * 3 + 1)] = 0;
    for (let x = 0; x < W; x++) {
      const t = (x + y) / (2 * W);
      const o = y * (W * 3 + 1) + 1 + x * 3;
      raw[o] = Math.round(r * (1 - t) + 15 * t); raw[o + 1] = Math.round(g * (1 - t) + 23 * t); raw[o + 2] = Math.round(b * (1 - t) + 42 * t);
    }
  }
  const chunk = (type: string, data: Buffer) => {
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type), data]);
    const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td) >>> 0);
    return Buffer.concat([len, td, crc]);
  };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(W, 0); ihdr.writeUInt32BE(W, 4); ihdr[8] = 8; ihdr[9] = 2;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ihdr), chunk("IDAT", deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}

async function main() {
  if (fund) {
    const bh = await conn.getLatestBlockhash();
    await conn.confirmTransaction({ signature: await conn.requestAirdrop(new PublicKey(fund), 500 * LAMPORTS_PER_SOL), ...bh }, "confirmed");
    console.log(`funded ${fund} with 500 SOL`);
  }
  const api = process.env.API ?? "http://127.0.0.1:8787";
  for (const [i, [name, symbol, buys]] of demos.entries()) {
    let uri = "https://example.org/" + symbol + ".json";
    try {
      const up = await fetch(`${api}/api/upload`, { method: "POST", headers: { "content-type": "image/png" }, body: pngImage(COLORS[i]) });
      const image = up.ok ? (await up.json() as { url: string }).url : undefined;
      const r = await fetch(`${api}/api/meta`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ name, symbol, description: `${name}: a demo token on the fee-free Lean curve.`, image }),
      });
      if (r.ok) uri = new URL((await r.json() as { uri: string }).uri, api).toString();
    } catch {}
    const creator = await funded(100);
    const mint = Keypair.generate();
    const c = await createTokenTx({ connection: conn, programId, creator: creator.publicKey, mint, name, symbol, uri, initialBuyLamports: SOL / 10n });
    await send(c.tx, creator, c.signers);
    const traders = await Promise.all([funded(100), funded(100)]);
    for (const [j, sol] of buys.entries()) {
      const t = traders[j % 2];
      const st = (await fetchCurve(conn as any, c.curve))!;
      const l = BigInt(Math.round(sol * LAMPORTS_PER_SOL));
      await send(buyTx({ programId, buyer: t.publicKey, mint: mint.publicKey, lamportsIn: l, minTokensOut: buyOut(st.realSol, st.sold, l) * 99n / 100n }).tx, t);
      if (j === 2) {
        const bal = BigInt((await conn.getTokenAccountBalance(tokenAta(t.publicKey, mint.publicKey))).value.amount);
        await send(sellTx({ programId, seller: t.publicKey, mint: mint.publicKey, tokensIn: bal / 3n, minLamportsOut: 0n }).tx, t);
      }
    }
    const st = (await fetchCurve(conn as any, c.curve))!;
    console.log(`${symbol.padEnd(6)} ${mint.publicKey.toBase58()}  ${(Number(st.realSol) / 1e9).toFixed(2)} SOL`);
  }
}
main().catch((e) => { console.error(e); process.exit(1); });
