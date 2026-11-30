import { PublicKey, SystemProgram, TransactionInstruction, type AccountMeta } from "@solana/web3.js";
import { Buffer } from "buffer";
import {
  AMM_OP_SWAP,
  AMM_PROGRAM_ID,
  OP_BUY,
  OP_INIT,
  OP_MIGRATE,
  OP_SELL,
  TOKEN_2022_PROGRAM_ID,
  TOKEN_PROGRAM_ID,
  WSOL_MINT,
} from "./constants.js";
import { findCurvePda, migrationAccounts, tokenAta } from "./pda.js";

const w = (pubkey: PublicKey, isSigner = false): AccountMeta => ({ pubkey, isSigner, isWritable: true });
const r = (pubkey: PublicKey, isSigner = false): AccountMeta => ({ pubkey, isSigner, isWritable: false });

function u64(x: bigint): Uint8Array {
  if (x < 0n || x >= 1n << 64n) throw new Error("u64 out of range");
  const b = new Uint8Array(8);
  new DataView(b.buffer).setBigUint64(0, x, true);
  return b;
}

function data(...parts: (number | Uint8Array)[]): Buffer {
  const chunks = parts.map((p) => (typeof p === "number" ? Uint8Array.of(p) : p));
  return Buffer.concat(chunks.map((c) => Buffer.from(c)));
}

/** 0 InitCurve `[0, bump]`: creator (S,W), curve (W), mint, System, Token-2022. */
export function initCurveIx(args: { programId: PublicKey; creator: PublicKey; mint: PublicKey }): TransactionInstruction {
  const [curve, bump] = findCurvePda(args.mint, args.programId);
  return new TransactionInstruction({
    programId: args.programId,
    keys: [w(args.creator, true), w(curve), r(args.mint), r(SystemProgram.programId), r(TOKEN_2022_PROGRAM_ID)],
    data: data(OP_INIT, bump),
  });
}

/** 1 Buy `[1, lamportsIn, minTokensOut]`: buyer (S,W), curve (W), mint (W), buyer ATA (W), Token-2022, System. */
export function buyIx(args: {
  programId: PublicKey;
  buyer: PublicKey;
  mint: PublicKey;
  lamportsIn: bigint;
  minTokensOut: bigint;
  buyerAta?: PublicKey;
}): TransactionInstruction {
  const [curve] = findCurvePda(args.mint, args.programId);
  const ata = args.buyerAta ?? tokenAta(args.buyer, args.mint);
  return new TransactionInstruction({
    programId: args.programId,
    keys: [w(args.buyer, true), w(curve), w(args.mint), w(ata), r(TOKEN_2022_PROGRAM_ID), r(SystemProgram.programId)],
    data: data(OP_BUY, u64(args.lamportsIn), u64(args.minTokensOut)),
  });
}

/** 2 Sell `[2, tokensIn, minLamportsOut]`: seller (S,W), curve (W), mint (W), seller ATA (W), Token-2022. */
export function sellIx(args: {
  programId: PublicKey;
  seller: PublicKey;
  mint: PublicKey;
  tokensIn: bigint;
  minLamportsOut: bigint;
  sellerAta?: PublicKey;
}): TransactionInstruction {
  const [curve] = findCurvePda(args.mint, args.programId);
  const ata = args.sellerAta ?? tokenAta(args.seller, args.mint);
  return new TransactionInstruction({
    programId: args.programId,
    keys: [w(args.seller, true), w(curve), w(args.mint), w(ata), r(TOKEN_2022_PROGRAM_ID)],
    data: data(OP_SELL, u64(args.tokensIn), u64(args.minLamportsOut)),
  });
}

/** 3 Migrate `[3, ammAuthBump]` with its 16 accounts, in the program's order. */
export function migrateIx(args: {
  programId: PublicKey;
  cranker: PublicKey;
  mint: PublicKey;
  pool: PublicKey;
  lpMint: PublicKey;
  ammProgramId?: PublicKey;
}): TransactionInstruction {
  const amm = args.ammProgramId ?? AMM_PROGRAM_ID;
  const m = migrationAccounts({ ...args, ammProgramId: amm });
  return new TransactionInstruction({
    programId: args.programId,
    keys: [
      w(args.cranker, true),
      w(m.curve),
      w(args.mint),
      r(WSOL_MINT),
      w(m.curveTok),
      w(m.curveWsol),
      w(m.curveLp),
      w(args.pool, true),
      w(m.ammAuth),
      w(m.vaultA),
      w(m.vaultB),
      w(args.lpMint),
      r(SystemProgram.programId),
      r(TOKEN_PROGRAM_ID),
      r(TOKEN_2022_PROGRAM_ID),
      r(amm),
    ],
    data: data(OP_MIGRATE, m.ammAuthBump),
  });
}

/**
 * Lean AMM Swap `[2, dir, amountIn, minOut]`. dir 0: A→B (token → WSOL), dir 1: B→A (WSOL → token).
 * Accounts: user (S), pool (W), auth, mintIn, mintOut, vaultIn (W), vaultOut (W), userIn (W), userOut (W), progIn, progOut.
 */
export function ammSwapIx(args: {
  user: PublicKey;
  pool: PublicKey;
  auth: PublicKey;
  dir: 0 | 1;
  mintIn: PublicKey;
  mintOut: PublicKey;
  vaultIn: PublicKey;
  vaultOut: PublicKey;
  userIn: PublicKey;
  userOut: PublicKey;
  progIn: PublicKey;
  progOut: PublicKey;
  amountIn: bigint;
  minOut: bigint;
  ammProgramId?: PublicKey;
}): TransactionInstruction {
  return new TransactionInstruction({
    programId: args.ammProgramId ?? AMM_PROGRAM_ID,
    keys: [
      r(args.user, true),
      w(args.pool),
      r(args.auth),
      r(args.mintIn),
      r(args.mintOut),
      w(args.vaultIn),
      w(args.vaultOut),
      w(args.userIn),
      w(args.userOut),
      r(args.progIn),
      r(args.progOut),
    ],
    data: data(AMM_OP_SWAP, args.dir, u64(args.amountIn), u64(args.minOut)),
  });
}
