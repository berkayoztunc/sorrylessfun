/**
 * Local demo: random buys and sells on one token, one every ~1.5 s, so the second-level charts move.
 *   pnpm -C packages/sdk exec tsx scripts/activity.ts <PROGRAM_ID> <MINT> [seconds=120] [rpc]
 */
import { Connection, Keypair, LAMPORTS_PER_SOL, PublicKey, Transaction } from "@solana/web3.js";
import { buyTx, sellTx, tokenAta } from "../src/index.js";

const [programArg, mintArg, secsArg = "120", rpc = "http://127.0.0.1:8899"] = process.argv.slice(2);
const programId = new PublicKey(programArg);
const mint = new PublicKey(mintArg);
const conn = new Connection(rpc, "confirmed");

async function send(tx: Transaction, payer: Keypair) {
  const bh = await conn.getLatestBlockhash();
  tx.recentBlockhash = bh.blockhash;
  tx.feePayer = payer.publicKey;
  tx.sign(payer);
  const sig = await conn.sendRawTransaction(tx.serialize());
  await conn.confirmTransaction({ signature: sig, ...bh }, "confirmed");
}

async function main() {
  const traders = await Promise.all(
    [0, 1, 2].map(async () => {
      const k = Keypair.generate();
      const bh = await conn.getLatestBlockhash();
      await conn.confirmTransaction({ signature: await conn.requestAirdrop(k.publicKey, 50 * LAMPORTS_PER_SOL), ...bh }, "confirmed");
      return k;
    }),
  );
  const end = Date.now() + Number(secsArg) * 1000;
  let n = 0;
  while (Date.now() < end) {
    const t = traders[n++ % traders.length];
    try {
      const bal = await conn.getTokenAccountBalance(tokenAta(t.publicKey, mint)).then((b) => BigInt(b.value.amount)).catch(() => 0n);
      if (bal > 0n && Math.random() < 0.4) {
        await send(sellTx({ programId, seller: t.publicKey, mint, tokensIn: (bal * BigInt(20 + Math.floor(Math.random() * 60))) / 100n, minLamportsOut: 0n }).tx, t);
      } else {
        const l = BigInt(Math.floor((0.05 + Math.random() * 0.6) * LAMPORTS_PER_SOL));
        await send(buyTx({ programId, buyer: t.publicKey, mint, lamportsIn: l, minTokensOut: 0n }).tx, t);
      }
    } catch (e) {
      console.error(String(e).slice(0, 120));
    }
    await new Promise((r) => setTimeout(r, 800 + Math.random() * 1200));
  }
  console.log(`${n} trades`);
}
main();
