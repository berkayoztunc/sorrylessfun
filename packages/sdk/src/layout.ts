import { PublicKey, type Connection, type Commitment } from "@solana/web3.js";
import { unpack as unpackTokenMetadata, type TokenMetadata } from "@solana/spl-token-metadata";
import { CURVE_MAGIC, CURVE_SIZE, POOL_SIZE, STATUS_MIGRATED, STATUS_TRADING, TARGET } from "./constants.js";

const ZERO_KEY = new PublicKey(new Uint8Array(32));

function view(data: Uint8Array): DataView {
  return new DataView(data.buffer, data.byteOffset, data.byteLength);
}
export function readU64(data: Uint8Array, off: number): bigint {
  return view(data).getBigUint64(off, true);
}
export function readU16(data: Uint8Array, off: number): number {
  return view(data).getUint16(off, true);
}
export function readKey(data: Uint8Array, off: number): PublicKey {
  return new PublicKey(data.subarray(off, off + 32));
}

export interface CurveState {
  status: number;
  bump: number;
  mint: PublicKey;
  creator: PublicKey;
  realSol: bigint;
  sold: bigint;
  /** AMM pool, after migration. */
  pool: PublicKey | null;
  trading: boolean;
  migrated: boolean;
  /** Trading and filled to TARGET: ready to migrate. */
  complete: boolean;
}

/** Decode a 128-byte curve account. Throws if it isn't one. */
export function decodeCurve(data: Uint8Array): CurveState {
  if (data.length !== CURVE_SIZE) throw new Error(`curve: bad size ${data.length}`);
  for (let i = 0; i < 8; i++) if (data[i] !== CURVE_MAGIC[i]) throw new Error("curve: bad magic");
  const status = data[8];
  const pool = readKey(data, 96);
  const realSol = readU64(data, 80);
  return {
    status,
    bump: data[9],
    mint: readKey(data, 16),
    creator: readKey(data, 48),
    realSol,
    sold: readU64(data, 88),
    pool: pool.equals(ZERO_KEY) ? null : pool,
    trading: status === STATUS_TRADING,
    migrated: status === STATUS_MIGRATED,
    complete: status === STATUS_TRADING && realSol === TARGET,
  };
}

export async function fetchCurve(
  connection: Connection,
  curve: PublicKey,
  commitment: Commitment = "confirmed",
): Promise<CurveState | null> {
  const info = await connection.getAccountInfo(curve, commitment);
  if (!info) return null;
  return decodeCurve(info.data);
}

export interface PoolState {
  fee: number;
  mintA: PublicKey;
  mintB: PublicKey;
  vaultA: PublicKey;
  vaultB: PublicKey;
  lpMint: PublicKey;
  auth: PublicKey;
  resA: bigint;
  resB: bigint;
}

/** Decode a Lean AMM pool account (256 bytes). */
export function decodePool(data: Uint8Array): PoolState {
  if (data.length < POOL_SIZE) throw new Error(`pool: bad size ${data.length}`);
  return {
    fee: readU16(data, 12),
    mintA: readKey(data, 16),
    mintB: readKey(data, 48),
    vaultA: readKey(data, 80),
    vaultB: readKey(data, 112),
    lpMint: readKey(data, 144),
    auth: readKey(data, 176),
    resA: readU64(data, 208),
    resB: readU64(data, 216),
  };
}

export async function fetchPool(
  connection: Connection,
  pool: PublicKey,
  commitment: Commitment = "confirmed",
): Promise<PoolState | null> {
  const info = await connection.getAccountInfo(pool, commitment);
  if (!info) return null;
  return decodePool(info.data);
}

/** Token-2022 TLV extensions of a mint account (data after the 165-byte base + account type byte). */
export function mintExtensions(data: Uint8Array): { type: number; data: Uint8Array }[] {
  const out: { type: number; data: Uint8Array }[] = [];
  if (data.length <= 166 || data[165] !== 1) return out;
  let off = 166;
  while (off + 4 <= data.length) {
    const t = readU16(data, off);
    const len = readU16(data, off + 2);
    if (t === 0) break;
    out.push({ type: t, data: data.subarray(off + 4, off + 4 + len) });
    off += 4 + len;
  }
  return out;
}

/** Read the on-mint Token-2022 metadata (extension 19), or null. */
export function decodeMintMetadata(data: Uint8Array): TokenMetadata | null {
  const ext = mintExtensions(data).find((e) => e.type === 19);
  if (!ext) return null;
  try {
    return unpackTokenMetadata(ext.data);
  } catch {
    return null;
  }
}

/** Base mint fields (works for SPL and Token-2022). */
export function decodeMintBase(data: Uint8Array): {
  mintAuthority: PublicKey | null;
  supply: bigint;
  decimals: number;
  initialized: boolean;
  freezeAuthority: PublicKey | null;
} {
  const v = view(data);
  return {
    mintAuthority: v.getUint32(0, true) === 1 ? readKey(data, 4) : null,
    supply: readU64(data, 36),
    decimals: data[44],
    initialized: data[45] === 1,
    freezeAuthority: v.getUint32(46, true) === 1 ? readKey(data, 50) : null,
  };
}
