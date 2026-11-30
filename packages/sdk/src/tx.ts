import {
  ComputeBudgetProgram,
  Keypair,
  PublicKey,
  SystemProgram,
  Transaction,
  type Connection,
  type TransactionInstruction,
} from "@solana/web3.js";
import {
  AuthorityType,
  ExtensionType,
  LENGTH_SIZE,
  TYPE_SIZE,
  createAssociatedTokenAccountIdempotentInstruction,
  createCloseAccountInstruction,
  createInitializeMetadataPointerInstruction,
  createInitializeMint2Instruction,
  createInitializeMintInstruction,
  createSetAuthorityInstruction,
  createSyncNativeInstruction,
  getMintLen,
} from "@solana/spl-token";
import {
  createInitializeInstruction as createInitializeMetadataInstruction,
  createUpdateAuthorityInstruction,
  pack as packMetadata,
} from "@solana/spl-token-metadata";
import {
  AMM_PROGRAM_ID,
  DECIMALS,
  LP_DECIMALS,
  MIGRATE_CU,
  MINT_SIZE_LEGACY,
  PACKET_DATA_SIZE,
  POOL_SIZE,
  TOKEN_2022_PROGRAM_ID,
  TOKEN_PROGRAM_ID,
  WSOL_MINT,
} from "./constants.js";
import { ammSwapIx, buyIx, initCurveIx, migrateIx, sellIx } from "./instructions.js";
import { findCurvePda, migrationAccounts, splAta, tokenAta, wsolAta } from "./pda.js";
import { quoteBuy } from "./math.js";
import type { PoolState } from "./layout.js";

export interface BuiltTx {
  tx: Transaction;
  /** Extra keypairs that must sign (besides the wallet / fee payer). */
  signers: Keypair[];
}

const DUMMY_BLOCKHASH = "11111111111111111111111111111111";

function newTx(feePayer: PublicKey, ixs: TransactionInstruction[], recentBlockhash?: string): Transaction {
  const tx = new Transaction();
  tx.feePayer = feePayer;
  if (recentBlockhash) tx.recentBlockhash = recentBlockhash;
  tx.add(...ixs);
  return tx;
}

/** Serialized size of a legacy transaction (signatures + message). */
export function txSize(tx: Transaction): number {
  const t = new Transaction();
  t.feePayer = tx.feePayer;
  t.recentBlockhash = tx.recentBlockhash ?? DUMMY_BLOCKHASH;
  t.add(...tx.instructions);
  const msg = t.compileMessage();
  const nSig = msg.header.numRequiredSignatures;
  const compactLen = nSig < 0x80 ? 1 : 2;
  return compactLen + 64 * nSig + msg.serialize().length;
}

export function assertTxSize(tx: Transaction): void {
  const n = txSize(tx);
  if (n > PACKET_DATA_SIZE) throw new Error(`transaction too large: ${n} > ${PACKET_DATA_SIZE} bytes`);
}

/** Limits enforced by the Token-2022 metadata / UI. */
export const NAME_MAX = 32;
export const SYMBOL_MAX = 10;
export const URI_MAX = 200;

export interface CreateTokenArgs {
  connection: Pick<Connection, "getMinimumBalanceForRentExemption">;
  programId: PublicKey;
  creator: PublicKey;
  mint: Keypair;
  name: string;
  symbol: string;
  uri: string;
  /** Optional first buy in the same transaction (lamports). */
  initialBuyLamports?: bigint;
  slippageBps?: number;
  recentBlockhash?: string;
}

/**
 * Create a Token-2022 mint with immutable on-mint metadata, hand its mint authority to the curve PDA,
 * initialize the curve, and optionally make the first buy — one transaction.
 */
export async function createTokenTx(a: CreateTokenArgs): Promise<BuiltTx & { curve: PublicKey; minTokensOut?: bigint }> {
  const enc = new TextEncoder();
  if (!a.name || enc.encode(a.name).length > NAME_MAX) throw new Error(`name must be 1..${NAME_MAX} bytes`);
  if (!a.symbol || enc.encode(a.symbol).length > SYMBOL_MAX) throw new Error(`symbol must be 1..${SYMBOL_MAX} bytes`);
  if (enc.encode(a.uri).length > URI_MAX) throw new Error(`uri must be at most ${URI_MAX} bytes`);

  const mint = a.mint.publicKey;
  const [curve] = findCurvePda(mint, a.programId);
  const mintLen = getMintLen([ExtensionType.MetadataPointer]);
  const metadataLen =
    TYPE_SIZE +
    LENGTH_SIZE +
    packMetadata({ mint, updateAuthority: a.creator, name: a.name, symbol: a.symbol, uri: a.uri, additionalMetadata: [] }).length;
  const lamports = await a.connection.getMinimumBalanceForRentExemption(mintLen + metadataLen);

  const ixs: TransactionInstruction[] = [
    SystemProgram.createAccount({
      fromPubkey: a.creator,
      newAccountPubkey: mint,
      space: mintLen,
      lamports,
      programId: TOKEN_2022_PROGRAM_ID,
    }),
    createInitializeMetadataPointerInstruction(mint, null, mint, TOKEN_2022_PROGRAM_ID),
    createInitializeMintInstruction(mint, DECIMALS, a.creator, null, TOKEN_2022_PROGRAM_ID),
    createInitializeMetadataInstruction({
      programId: TOKEN_2022_PROGRAM_ID,
      metadata: mint,
      updateAuthority: a.creator,
      mint,
      mintAuthority: a.creator,
      name: a.name,
      symbol: a.symbol,
      uri: a.uri,
    }),
    // metadata is immutable from now on
    createUpdateAuthorityInstruction({
      programId: TOKEN_2022_PROGRAM_ID,
      metadata: mint,
      oldAuthority: a.creator,
      newAuthority: null,
    }),
    // the curve becomes the only mint authority
    createSetAuthorityInstruction(mint, a.creator, AuthorityType.MintTokens, curve, [], TOKEN_2022_PROGRAM_ID),
    initCurveIx({ programId: a.programId, creator: a.creator, mint }),
  ];

  let minTokensOut: bigint | undefined;
  if (a.initialBuyLamports && a.initialBuyLamports > 0n) {
    const q = quoteBuy(0n, 0n, a.initialBuyLamports, a.slippageBps ?? 100);
    minTokensOut = q.minOutArg;
    const ata = tokenAta(a.creator, mint);
    ixs.push(
      createAssociatedTokenAccountIdempotentInstruction(a.creator, ata, a.creator, mint, TOKEN_2022_PROGRAM_ID),
      buyIx({ programId: a.programId, buyer: a.creator, mint, lamportsIn: a.initialBuyLamports, minTokensOut: q.minOutArg, buyerAta: ata }),
    );
  }
  const tx = newTx(a.creator, ixs, a.recentBlockhash);
  assertTxSize(tx);
  return { tx, signers: [a.mint], curve, minTokensOut };
}

/** Buy on the curve (creates the buyer's Token-2022 ATA if needed). */
export function buyTx(a: {
  programId: PublicKey;
  buyer: PublicKey;
  mint: PublicKey;
  lamportsIn: bigint;
  minTokensOut: bigint;
  priorityMicroLamports?: number;
  recentBlockhash?: string;
}): BuiltTx {
  const ata = tokenAta(a.buyer, a.mint);
  const ixs: TransactionInstruction[] = [];
  if (a.priorityMicroLamports) ixs.push(ComputeBudgetProgram.setComputeUnitPrice({ microLamports: a.priorityMicroLamports }));
  ixs.push(
    createAssociatedTokenAccountIdempotentInstruction(a.buyer, ata, a.buyer, a.mint, TOKEN_2022_PROGRAM_ID),
    buyIx({ programId: a.programId, buyer: a.buyer, mint: a.mint, lamportsIn: a.lamportsIn, minTokensOut: a.minTokensOut, buyerAta: ata }),
  );
  return { tx: newTx(a.buyer, ixs, a.recentBlockhash), signers: [] };
}

/** Sell back to the curve. */
export function sellTx(a: {
  programId: PublicKey;
  seller: PublicKey;
  mint: PublicKey;
  tokensIn: bigint;
  minLamportsOut: bigint;
  priorityMicroLamports?: number;
  recentBlockhash?: string;
}): BuiltTx {
  const ixs: TransactionInstruction[] = [];
  if (a.priorityMicroLamports) ixs.push(ComputeBudgetProgram.setComputeUnitPrice({ microLamports: a.priorityMicroLamports }));
  ixs.push(sellIx({ programId: a.programId, seller: a.seller, mint: a.mint, tokensIn: a.tokensIn, minLamportsOut: a.minLamportsOut }));
  return { tx: newTx(a.seller, ixs, a.recentBlockhash), signers: [] };
}

export interface MigrationPlan {
  /** Fresh keypairs: the pool and the LP mint. */
  pool: Keypair;
  lpMint: Keypair;
  /** Transactions to send, in order. The last is the migration itself. */
  txs: BuiltTx[];
  accounts: ReturnType<typeof migrationAccounts>;
}

/**
 * Everything a migration needs: the pool account (256 B, owned by the Lean AMM), the LP mint
 * (82 B legacy SPL, authority = AMM authority), the five token accounts, then Migrate itself.
 * Instructions are packed into as few transactions as fit in 1232 bytes.
 */
export async function prepareMigrateTxs(a: {
  connection: Pick<Connection, "getMinimumBalanceForRentExemption">;
  programId: PublicKey;
  cranker: PublicKey;
  mint: PublicKey;
  ammProgramId?: PublicKey;
  pool?: Keypair;
  lpMint?: Keypair;
  recentBlockhash?: string;
}): Promise<MigrationPlan> {
  const amm = a.ammProgramId ?? AMM_PROGRAM_ID;
  const pool = a.pool ?? Keypair.generate();
  const lpMint = a.lpMint ?? Keypair.generate();
  const m = migrationAccounts({ programId: a.programId, mint: a.mint, pool: pool.publicKey, lpMint: lpMint.publicKey, ammProgramId: amm });
  const [poolRent, mintRent] = await Promise.all([
    a.connection.getMinimumBalanceForRentExemption(POOL_SIZE),
    a.connection.getMinimumBalanceForRentExemption(MINT_SIZE_LEGACY),
  ]);
  const c = a.cranker;

  // each step: instructions + which fresh keypairs must sign
  const steps: { ixs: TransactionInstruction[]; signers: Keypair[] }[] = [
    {
      ixs: [
        SystemProgram.createAccount({ fromPubkey: c, newAccountPubkey: pool.publicKey, space: POOL_SIZE, lamports: poolRent, programId: amm }),
      ],
      signers: [pool],
    },
    {
      ixs: [
        SystemProgram.createAccount({
          fromPubkey: c,
          newAccountPubkey: lpMint.publicKey,
          space: MINT_SIZE_LEGACY,
          lamports: mintRent,
          programId: TOKEN_PROGRAM_ID,
        }),
        createInitializeMint2Instruction(lpMint.publicKey, LP_DECIMALS, m.ammAuth, null, TOKEN_PROGRAM_ID),
      ],
      signers: [lpMint],
    },
    { ixs: [createAssociatedTokenAccountIdempotentInstruction(c, m.curveTok, m.curve, a.mint, TOKEN_2022_PROGRAM_ID)], signers: [] },
    { ixs: [createAssociatedTokenAccountIdempotentInstruction(c, m.curveWsol, m.curve, WSOL_MINT, TOKEN_PROGRAM_ID)], signers: [] },
    { ixs: [createAssociatedTokenAccountIdempotentInstruction(c, m.curveLp, m.curve, lpMint.publicKey, TOKEN_PROGRAM_ID)], signers: [] },
    { ixs: [createAssociatedTokenAccountIdempotentInstruction(c, m.vaultA, m.ammAuth, a.mint, TOKEN_2022_PROGRAM_ID)], signers: [] },
    { ixs: [createAssociatedTokenAccountIdempotentInstruction(c, m.vaultB, m.ammAuth, WSOL_MINT, TOKEN_PROGRAM_ID)], signers: [] },
  ];

  const txs: BuiltTx[] = [];
  let cur: { ixs: TransactionInstruction[]; signers: Keypair[] } = { ixs: [], signers: [] };
  for (const s of steps) {
    const trial = newTx(c, [...cur.ixs, ...s.ixs], a.recentBlockhash);
    if (cur.ixs.length > 0 && txSize(trial) > PACKET_DATA_SIZE) {
      txs.push({ tx: newTx(c, cur.ixs, a.recentBlockhash), signers: cur.signers });
      cur = { ixs: [], signers: [] };
    }
    cur.ixs.push(...s.ixs);
    cur.signers.push(...s.signers);
  }
  if (cur.ixs.length) txs.push({ tx: newTx(c, cur.ixs, a.recentBlockhash), signers: cur.signers });

  const migrate = newTx(
    c,
    [
      ComputeBudgetProgram.setComputeUnitLimit({ units: MIGRATE_CU }),
      migrateIx({ programId: a.programId, cranker: c, mint: a.mint, pool: pool.publicKey, lpMint: lpMint.publicKey, ammProgramId: amm }),
    ],
    a.recentBlockhash,
  );
  txs.push({ tx: migrate, signers: [pool] });
  for (const t of txs) assertTxSize(t.tx);
  return { pool, lpMint, txs, accounts: m };
}

/** The migration transaction alone (pool + LP mint + token accounts already exist). */
export function migrateTx(a: {
  programId: PublicKey;
  cranker: PublicKey;
  mint: PublicKey;
  pool: Keypair;
  lpMint: PublicKey;
  ammProgramId?: PublicKey;
  recentBlockhash?: string;
}): BuiltTx {
  const tx = newTx(
    a.cranker,
    [
      ComputeBudgetProgram.setComputeUnitLimit({ units: MIGRATE_CU }),
      migrateIx({ programId: a.programId, cranker: a.cranker, mint: a.mint, pool: a.pool.publicKey, lpMint: a.lpMint, ammProgramId: a.ammProgramId }),
    ],
    a.recentBlockhash,
  );
  return { tx, signers: [a.pool] };
}

/**
 * Swap on the Lean AMM pool a curve migrated to. `side: "buy"` pays SOL (wrapped to WSOL) for tokens;
 * `side: "sell"` pays tokens for WSOL, which is unwrapped back to SOL.
 */
export function ammSwapTx(a: {
  user: PublicKey;
  poolAddress: PublicKey;
  pool: PoolState;
  side: "buy" | "sell";
  amountIn: bigint;
  minOut: bigint;
  ammProgramId?: PublicKey;
  recentBlockhash?: string;
}): BuiltTx {
  const p = a.pool;
  const tokenMint = p.mintA;
  if (!p.mintB.equals(WSOL_MINT)) throw new Error("pool is not TOKEN/WSOL");
  const userTok = tokenAta(a.user, tokenMint);
  const userWsol = wsolAta(a.user);
  const ixs: TransactionInstruction[] = [
    createAssociatedTokenAccountIdempotentInstruction(a.user, userWsol, a.user, WSOL_MINT, TOKEN_PROGRAM_ID),
  ];
  if (a.side === "buy") {
    ixs.push(
      SystemProgram.transfer({ fromPubkey: a.user, toPubkey: userWsol, lamports: a.amountIn }),
      createSyncNativeInstruction(userWsol, TOKEN_PROGRAM_ID),
      createAssociatedTokenAccountIdempotentInstruction(a.user, userTok, a.user, tokenMint, TOKEN_2022_PROGRAM_ID),
      ammSwapIx({
        user: a.user,
        pool: a.poolAddress,
        auth: p.auth,
        dir: 1,
        mintIn: WSOL_MINT,
        mintOut: tokenMint,
        vaultIn: p.vaultB,
        vaultOut: p.vaultA,
        userIn: userWsol,
        userOut: userTok,
        progIn: TOKEN_PROGRAM_ID,
        progOut: TOKEN_2022_PROGRAM_ID,
        amountIn: a.amountIn,
        minOut: a.minOut,
        ammProgramId: a.ammProgramId,
      }),
    );
  } else {
    ixs.push(
      ammSwapIx({
        user: a.user,
        pool: a.poolAddress,
        auth: p.auth,
        dir: 0,
        mintIn: tokenMint,
        mintOut: WSOL_MINT,
        vaultIn: p.vaultA,
        vaultOut: p.vaultB,
        userIn: userTok,
        userOut: userWsol,
        progIn: TOKEN_2022_PROGRAM_ID,
        progOut: TOKEN_PROGRAM_ID,
        amountIn: a.amountIn,
        minOut: a.minOut,
        ammProgramId: a.ammProgramId,
      }),
    );
  }
  // unwrap: close the WSOL account back to the user
  ixs.push(createCloseAccountInstruction(userWsol, a.user, a.user, [], TOKEN_PROGRAM_ID));
  return { tx: newTx(a.user, ixs, a.recentBlockhash), signers: [] };
}

export { splAta, tokenAta, wsolAta };
