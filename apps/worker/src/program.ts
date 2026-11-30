import type { Context } from "hono";
import type { AppEnv } from "./env";
import { rpc } from "./rpc";

const B58 = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";

export function base58(bytes: Uint8Array): string {
  let n = 0n;
  for (const b of bytes) n = (n << 8n) | BigInt(b);
  let s = "";
  while (n > 0n) {
    s = B58[Number(n % 58n)] + s;
    n /= 58n;
  }
  for (const b of bytes) {
    if (b !== 0) break;
    s = "1" + s;
  }
  return s;
}

function b64(s: string): Uint8Array {
  return Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
}

type AccountInfo = { value: { owner: string; data: [string, string] } | null };

const UPGRADEABLE_LOADER = "BPFLoaderUpgradeab1e11111111111111111111111";

export interface ProgramInfo {
  /** The program account exists and is owned by the upgradeable loader. */
  deployed: boolean;
  /** "immutable": no one can change the code; "upgradeable": `authority` can. */
  mode: "immutable" | "upgradeable" | "unknown";
  authority: string | null;
  programData: string | null;
  /** Slot of the last deploy or upgrade. */
  lastDeploySlot: number | null;
  error?: string;
}

/**
 * Who can change the program's code, read from chain: loader-v3 Program account (u32 tag 2,
 * ProgramData address) → ProgramData account (u32 tag 3, u64 slot, Option<Pubkey> authority).
 */
export async function readProgramInfo(c: Context<AppEnv>): Promise<ProgramInfo> {
  const pid = c.env.PROGRAM_ID;
  const none: ProgramInfo = { deployed: false, mode: "unknown", authority: null, programData: null, lastDeploySlot: null };
  if (!pid) return { ...none, error: "PROGRAM_ID not set" };
  const prog = await rpc<AccountInfo>(c.env, "getAccountInfo", [pid, { encoding: "base64" }]);
  if (!prog.value) return { ...none, error: "program account not found" };
  if (prog.value.owner !== UPGRADEABLE_LOADER) return { ...none, deployed: true, error: `owned by ${prog.value.owner}` };
  const p = b64(prog.value.data[0]);
  if (p.length < 36 || new DataView(p.buffer).getUint32(0, true) !== 2) return { ...none, deployed: true, error: "not a program account" };
  const programData = base58(p.subarray(4, 36));
  const pd = await rpc<AccountInfo>(c.env, "getAccountInfo", [
    programData,
    { encoding: "base64", dataSlice: { offset: 0, length: 45 } },
  ]);
  if (!pd.value) return { ...none, deployed: true, programData, error: "programdata not found" };
  const d = b64(pd.value.data[0]);
  const dv = new DataView(d.buffer);
  if (d.length < 13 || dv.getUint32(0, true) !== 3) return { ...none, deployed: true, programData, error: "bad programdata" };
  const lastDeploySlot = Number(dv.getBigUint64(4, true));
  const hasAuthority = d[12] === 1 && d.length >= 45;
  return {
    deployed: true,
    mode: hasAuthority ? "upgradeable" : "immutable",
    authority: hasAuthority ? base58(d.subarray(13, 45)) : null,
    programData,
    lastDeploySlot,
  };
}

export async function getProgram(c: Context<AppEnv>): Promise<Response> {
  const cache = caches.default;
  const key = new Request(`https://program-cache.internal/${c.env.CLUSTER}/${c.env.PROGRAM_ID}`);
  const hit = await cache.match(key);
  if (hit) return new Response(hit.body, hit);
  let info: ProgramInfo;
  try {
    info = await readProgramInfo(c);
  } catch (e) {
    info = { deployed: false, mode: "unknown", authority: null, programData: null, lastDeploySlot: null, error: String(e) };
  }
  const resp = new Response(JSON.stringify(info), {
    headers: { "content-type": "application/json", "cache-control": "public, max-age=60" },
  });
  c.executionCtx.waitUntil(cache.put(key, resp.clone()));
  return resp;
}
