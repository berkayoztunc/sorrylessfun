import { PublicKey } from "@solana/web3.js";
import { getAssociatedTokenAddressSync } from "@solana/spl-token";
import { Buffer } from "buffer";
import { AMM_AUTH_SEED, AMM_PROGRAM_ID, CURVE_SEED, TOKEN_2022_PROGRAM_ID, TOKEN_PROGRAM_ID, WSOL_MINT } from "./constants.js";

export const toPk = (k: PublicKey | string): PublicKey => (typeof k === "string" ? new PublicKey(k) : k);

/** Curve PDA `["curv", mint]`. */
export function findCurvePda(mint: PublicKey | string, programId: PublicKey | string): [PublicKey, number] {
  return PublicKey.findProgramAddressSync([Buffer.from(CURVE_SEED), toPk(mint).toBuffer()], toPk(programId));
}

/** Lean AMM authority PDA `["auth", pool]`. */
export function findAmmAuthority(pool: PublicKey | string, ammProgramId: PublicKey = AMM_PROGRAM_ID): [PublicKey, number] {
  return PublicKey.findProgramAddressSync([Buffer.from(AMM_AUTH_SEED), toPk(pool).toBuffer()], ammProgramId);
}

/** Token-2022 ATA of `owner` for a launched mint. */
export function tokenAta(owner: PublicKey, mint: PublicKey): PublicKey {
  return getAssociatedTokenAddressSync(mint, owner, true, TOKEN_2022_PROGRAM_ID);
}

/** SPL Token ATA (WSOL / LP). */
export function splAta(owner: PublicKey, mint: PublicKey): PublicKey {
  return getAssociatedTokenAddressSync(mint, owner, true, TOKEN_PROGRAM_ID);
}

export const wsolAta = (owner: PublicKey) => splAta(owner, WSOL_MINT);

/** All addresses involved in a migration. */
export function migrationAccounts(args: {
  programId: PublicKey;
  mint: PublicKey;
  pool: PublicKey;
  lpMint: PublicKey;
  ammProgramId?: PublicKey;
}) {
  const [curve, curveBump] = findCurvePda(args.mint, args.programId);
  const [ammAuth, ammAuthBump] = findAmmAuthority(args.pool, args.ammProgramId);
  return {
    curve,
    curveBump,
    ammAuth,
    ammAuthBump,
    curveTok: tokenAta(curve, args.mint),
    curveWsol: wsolAta(curve),
    curveLp: splAta(curve, args.lpMint),
    vaultA: tokenAta(ammAuth, args.mint),
    vaultB: wsolAta(ammAuth),
  };
}
