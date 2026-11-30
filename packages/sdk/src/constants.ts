import { PublicKey } from "@solana/web3.js";
import { TOKEN_2022_PROGRAM_ID, TOKEN_PROGRAM_ID, ASSOCIATED_TOKEN_PROGRAM_ID, NATIVE_MINT } from "@solana/spl-token";

/** Virtual SOL at the start: 30 SOL, in lamports (`Sorryless.Math.V0`). */
export const V0 = 30_000_000_000n;
/** Virtual tokens at the start: 1.073 billion, 6 decimals (`Sorryless.Math.T0`). */
export const T0 = 1_073_000_000_000_000n;
/** Real SOL at which the curve is complete: 85 SOL, in lamports (`Sorryless.Math.TARGET`). */
export const TARGET = 85_000_000_000n;
/** Decimals of every launched mint. */
export const DECIMALS = 6;
/** One whole token in base units. */
export const TOKEN_UNIT = 1_000_000n;
/** Lamports per SOL. */
export const LAMPORTS = 1_000_000_000n;
/** Nominal total supply (whole tokens) used for market cap: ~1B. */
export const TOTAL_SUPPLY_WHOLE = 1_000_000_000;

/** Curve account size. */
export const CURVE_SIZE = 128;
/** Lean AMM pool account size. */
export const POOL_SIZE = 256;
/** Legacy SPL mint size. */
export const MINT_SIZE_LEGACY = 82;
/** Decimals of the Lean AMM LP mint. */
export const LP_DECIMALS = 9;

/** Compute units requested for a migration. */
export const MIGRATE_CU = 600_000;

/** Curve status values. */
export const STATUS_TRADING = 1;
export const STATUS_MIGRATED = 2;

/** "LEANBC01" */
export const CURVE_MAGIC = new Uint8Array([0x4c, 0x45, 0x41, 0x4e, 0x42, 0x43, 0x30, 0x31]);

export const AMM_PROGRAM_ID = new PublicKey("AMXwyCL9aEBrbEWdMEi1ro89VCwPhNrQPdeRkGCf9n8E");
export const WSOL_MINT: PublicKey = NATIVE_MINT;
export { TOKEN_2022_PROGRAM_ID, TOKEN_PROGRAM_ID, ASSOCIATED_TOKEN_PROGRAM_ID };

/** Seeds. */
export const CURVE_SEED = "curv";
export const AMM_AUTH_SEED = "auth";

/** Opcodes. */
export const OP_INIT = 0;
export const OP_BUY = 1;
export const OP_SELL = 2;
export const OP_MIGRATE = 3;

/** Lean AMM opcodes. */
export const AMM_OP_OPEN = 0;
export const AMM_OP_DEPOSIT = 1;
export const AMM_OP_SWAP = 2;

/** Max size of a serialized legacy transaction. */
export const PACKET_DATA_SIZE = 1232;
