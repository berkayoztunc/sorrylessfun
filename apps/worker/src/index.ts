import { Hono } from "hono";
import { createMiddleware } from "hono/factory";
import type { AppEnv, Env } from "./env";
import { rpcProxy } from "./rpc";
import { getMedia, getMeta, postMeta, upload } from "./media";
import { getToken, listCandles, listTokens, listTrades } from "./tokens";
import { backfill, handleWebhook, safeEqual } from "./indexer";
import { snapshotPools } from "./pools";
import { keeperInfo, migrateCompleted } from "./migrator";
import { liveStub } from "./live";
import { getProgram } from "./program";

export { LiveFeed } from "./live";

const app = new Hono<AppEnv>().basePath("/api");

app.onError((err, c) => {
  console.error(err);
  return c.json({ error: "internal error" }, 500);
});

app.get("/config", (c) =>
  c.json({
    cluster: c.env.CLUSTER,
    programId: c.env.PROGRAM_ID,
    ammProgramId: c.env.AMM_PROGRAM_ID,
    buildSha256: c.env.BUILD_SHA256 || null,
    githubUrl: c.env.GITHUB_URL || null,
  }),
);

/** 429 once the client IP passes the binding's per-minute budget. */
const limited = (which: "WRITE_LIMIT" | "RPC_LIMIT") =>
  createMiddleware<AppEnv>(async (c, next) => {
    const rl = c.env[which];
    if (rl) {
      const ip = c.req.header("cf-connecting-ip") ?? "unknown";
      const { success } = await rl.limit({ key: ip });
      if (!success) return c.json({ error: "too many requests, slow down" }, 429);
    }
    await next();
  });

app.post("/rpc", limited("RPC_LIMIT"), rpcProxy);

app.post("/upload", limited("WRITE_LIMIT"), upload);
app.get("/media/:key", getMedia);
app.post("/meta", limited("WRITE_LIMIT"), postMeta);
app.get("/meta/:file", getMeta);

app.get("/tokens", listTokens);
app.get("/tokens/:mint", getToken);
app.get("/tokens/:mint/trades", listTrades);
app.get("/tokens/:mint/candles", listCandles);

app.post("/webhook/helius", async (c) => {
  const secret = c.env.HELIUS_WEBHOOK_SECRET;
  const auth = c.req.header("authorization") ?? "";
  if (!secret || !(safeEqual(auth, secret) || safeEqual(auth, `Bearer ${secret}`))) return c.json({ error: "unauthorized" }, 401);
  let body: unknown;
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: "invalid JSON" }, 400);
  }
  const n = await handleWebhook(c.env, body);
  // a buy may have completed a curve: migrate it now (after the response)
  if (n > 0) c.executionCtx.waitUntil(migrateCompleted(c.env).catch((e) => console.error("keeper failed", String(e))));
  return c.json({ ok: true, events: n });
});

app.get("/live", async (c) => {
  if (c.req.header("upgrade")?.toLowerCase() !== "websocket") return c.json({ error: "expected websocket" }, 426);
  return liveStub(c.env).fetch(c.req.raw);
});

app.get("/program", getProgram);

const WSOL = "So11111111111111111111111111111111111111112";

/** SOL in USD from GeckoTerminal's free API (30 calls/min), cached 60 s per colo; { usd: null } if unavailable. */
app.get("/sol-price", async (c) => {
  const cache = caches.default;
  const key = new Request("https://sol-price-cache.internal/usd");
  const hit = await cache.match(key);
  if (hit) return new Response(hit.body, hit);
  let usd: number | null = null;
  try {
    const res = await fetch(`https://api.geckoterminal.com/api/v2/simple/networks/solana/token_price/${WSOL}`, {
      headers: { accept: "application/json" },
      signal: AbortSignal.timeout(5000),
    });
    if (res.ok) {
      const j = (await res.json()) as { data?: { attributes?: { token_prices?: Record<string, string> } } };
      const v = Number(j.data?.attributes?.token_prices?.[WSOL]);
      if (Number.isFinite(v) && v > 0) usd = v;
    }
  } catch {
    usd = null;
  }
  const resp = new Response(JSON.stringify({ usd, source: "geckoterminal" }), {
    headers: { "content-type": "application/json", "cache-control": `public, max-age=${usd === null ? 10 : 60}` },
  });
  if (usd !== null) c.executionCtx.waitUntil(cache.put(key, resp.clone()));
  return resp;
});

app.get("/keeper", async (c) => c.json(await keeperInfo(c.env)));

app.get("/verify", async (c) => {
  const pid = c.env.PROGRAM_ID;
  if (!pid) return c.json({ verified: false, error: "PROGRAM_ID not set" });
  const cache = caches.default;
  const key = new Request(`https://verify-cache.internal/status/${pid}`);
  const hit = await cache.match(key);
  if (hit) return new Response(hit.body, hit);
  let payload: Record<string, unknown>;
  try {
    const res = await fetch(`https://verify.osec.io/status/${pid}`, { signal: AbortSignal.timeout(8000) });
    const j = res.ok ? ((await res.json()) as Record<string, unknown>) : { error: `HTTP ${res.status}` };
    payload = { ...j, verified: j.is_verified === true || j.verified === true };
  } catch (e) {
    payload = { verified: false, error: String(e) };
  }
  const resp = new Response(JSON.stringify(payload), {
    headers: { "content-type": "application/json", "cache-control": "public, max-age=300" },
  });
  c.executionCtx.waitUntil(cache.put(key, resp.clone()));
  return resp;
});

app.all("*", (c) => c.json({ error: "not found" }, 404));

export default {
  fetch: app.fetch,
  async scheduled(_controller: ScheduledController, env: Env, ctx: ExecutionContext) {
    // migrated pools: reserves now and again in 30 s (cron is per minute): 2 RPC calls a minute in all
    const snap = () => snapshotPools(env).catch((e) => console.error("pool snapshot failed", String(e)));
    ctx.waitUntil(snap().then(() => new Promise((r) => setTimeout(r, 30_000))).then(snap));
    ctx.waitUntil(
      backfill(env)
        .then(
          (r) => r.processed && console.log("backfill", r),
          (e) => console.error("backfill failed", e),
        )
        // fallback for a missed webhook: migrate whatever is still complete
        .then(() => migrateCompleted(env))
        .catch((e) => console.error("keeper failed", String(e))),
    );
  },
} satisfies ExportedHandler<Env>;
