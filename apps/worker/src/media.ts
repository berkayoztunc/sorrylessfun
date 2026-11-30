import type { Context } from "hono";
import type { AppEnv } from "./env";

export const MAX_IMAGE_BYTES = 1024 * 1024;
const HEX64 = /^[0-9a-f]{64}$/;

export async function sha256Hex(data: ArrayBuffer | Uint8Array): Promise<string> {
  const d = await crypto.subtle.digest("SHA-256", data);
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** Detect an allowed image type from its magic bytes. */
export function sniffImage(b: Uint8Array): string | null {
  if (b.length >= 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return "image/png";
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "image/jpeg";
  if (b.length >= 6 && b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x38) return "image/gif";
  if (
    b.length >= 12 &&
    b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 &&
    b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50
  )
    return "image/webp";
  return null;
}

const IMMUTABLE = "public, max-age=31536000, immutable";

/** POST /api/upload — multipart field "file" (or a raw body). */
export async function upload(c: Context<AppEnv>): Promise<Response> {
  const len = Number(c.req.header("content-length") ?? "0");
  if (len > MAX_IMAGE_BYTES + 16 * 1024) return c.json({ error: "image too large (max 1 MB)" }, 413);
  let bytes: Uint8Array;
  const ct = c.req.header("content-type") ?? "";
  if (ct.startsWith("multipart/form-data")) {
    const form = await c.req.formData();
    const f = form.get("file");
    if (!f || typeof f === "string") return c.json({ error: "missing file" }, 400);
    bytes = new Uint8Array(await (f as File).arrayBuffer());
  } else {
    bytes = new Uint8Array(await c.req.arrayBuffer());
  }
  if (bytes.length === 0) return c.json({ error: "empty file" }, 400);
  if (bytes.length > MAX_IMAGE_BYTES) return c.json({ error: "image too large (max 1 MB)" }, 413);
  const type = sniffImage(bytes);
  if (!type) return c.json({ error: "only png, jpeg, gif or webp" }, 415);
  const key = await sha256Hex(bytes);
  const objKey = `media/${key}`;
  if (!(await c.env.MEDIA.head(objKey))) {
    await c.env.MEDIA.put(objKey, bytes, { httpMetadata: { contentType: type, cacheControl: IMMUTABLE } });
  }
  const origin = new URL(c.req.url).origin;
  return c.json({ key, url: `${origin}/api/media/${key}` });
}

/** GET /api/media/:key */
export async function getMedia(c: Context<AppEnv>): Promise<Response> {
  const key = c.req.param("key") ?? "";
  if (!HEX64.test(key)) return c.json({ error: "not found" }, 404);
  const obj = await c.env.MEDIA.get(`media/${key}`);
  if (!obj) return c.json({ error: "not found" }, 404);
  return new Response(obj.body, {
    headers: {
      "content-type": obj.httpMetadata?.contentType ?? "application/octet-stream",
      "cache-control": IMMUTABLE,
      etag: `"${key}"`,
      "x-content-type-options": "nosniff",
      "content-security-policy": "default-src 'none'",
    },
  });
}

const str = (v: unknown, max: number): string | undefined =>
  typeof v === "string" && v.trim().length > 0 && v.length <= max ? v.trim() : undefined;

const httpUrl = (v: unknown): string | undefined => {
  const s = str(v, 300);
  if (!s) return undefined;
  try {
    const u = new URL(s);
    return u.protocol === "https:" || u.protocol === "http:" ? u.toString() : undefined;
  } catch {
    return undefined;
  }
};

export interface MetaInput {
  name: string;
  symbol: string;
  description?: string;
  image?: string;
  socials?: { twitter?: string; telegram?: string; website?: string };
}

/** Validate and normalize token metadata JSON. */
export function normalizeMeta(body: unknown): { ok: true; meta: Record<string, unknown> } | { ok: false; error: string } {
  if (!body || typeof body !== "object") return { ok: false, error: "invalid body" };
  const b = body as Record<string, unknown>;
  const name = str(b.name, 32);
  const symbol = str(b.symbol, 10);
  if (!name) return { ok: false, error: "name required (≤ 32 chars)" };
  if (!symbol) return { ok: false, error: "symbol required (≤ 10 chars)" };
  const description = typeof b.description === "string" ? b.description.slice(0, 1000) : "";
  const image = b.image === undefined || b.image === "" ? undefined : httpUrl(b.image);
  if (b.image && !image) return { ok: false, error: "image must be an http(s) URL" };
  const s = (b.socials && typeof b.socials === "object" ? b.socials : {}) as Record<string, unknown>;
  const socials: Record<string, string> = {};
  for (const k of ["twitter", "telegram", "website"] as const) {
    if (s[k] === undefined || s[k] === "") continue;
    const u = httpUrl(s[k]);
    if (!u) return { ok: false, error: `${k} must be an http(s) URL` };
    socials[k] = u;
  }
  const meta: Record<string, unknown> = { name, symbol, description };
  if (image) meta.image = image;
  if (Object.keys(socials).length) {
    meta.extensions = socials;
    if (socials.website) meta.external_url = socials.website;
  }
  return { ok: true, meta };
}

/** POST /api/meta */
export async function postMeta(c: Context<AppEnv>): Promise<Response> {
  const text = await c.req.text();
  if (text.length > 8 * 1024) return c.json({ error: "too large" }, 413);
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    return c.json({ error: "invalid JSON" }, 400);
  }
  const r = normalizeMeta(body);
  if (!r.ok) return c.json({ error: r.error }, 400);
  const json = JSON.stringify(r.meta);
  const key = await sha256Hex(new TextEncoder().encode(json));
  const objKey = `meta/${key}.json`;
  if (!(await c.env.MEDIA.head(objKey))) {
    await c.env.MEDIA.put(objKey, json, { httpMetadata: { contentType: "application/json", cacheControl: IMMUTABLE } });
  }
  const origin = new URL(c.req.url).origin;
  return c.json({ key, uri: `${origin}/api/meta/${key}.json` });
}

/** GET /api/meta/:file (":key.json") */
export async function getMeta(c: Context<AppEnv>): Promise<Response> {
  const file = c.req.param("file") ?? "";
  const key = file.endsWith(".json") ? file.slice(0, -5) : file;
  if (!HEX64.test(key)) return c.json({ error: "not found" }, 404);
  const obj = await c.env.MEDIA.get(`meta/${key}.json`);
  if (!obj) return c.json({ error: "not found" }, 404);
  return new Response(obj.body, {
    headers: {
      "content-type": "application/json",
      "cache-control": IMMUTABLE,
      "access-control-allow-origin": "*",
    },
  });
}

/** Read stored metadata JSON straight from R2 if `uri` points at our own /api/meta/<key>.json. */
export async function readOwnMeta(bucket: R2Bucket, uri: string): Promise<Record<string, unknown> | null> {
  const m = uri.match(/\/api\/meta\/([0-9a-f]{64})\.json$/);
  if (!m) return null;
  const obj = await bucket.get(`meta/${m[1]}.json`);
  if (!obj) return null;
  try {
    return (await obj.json()) as Record<string, unknown>;
  } catch {
    return null;
  }
}
