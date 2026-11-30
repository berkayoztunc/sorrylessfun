import { DurableObject } from "cloudflare:workers";
import type { Env } from "./env";

const ALL = "all";

/**
 * One global live feed. Browsers connect with WebSockets (hibernation API, so idle sockets cost
 * nothing); the indexer pushes trade / token messages with `broadcast`.
 */
export class LiveFeed extends DurableObject<Env> {
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair("ping", "pong"));
  }

  async fetch(request: Request): Promise<Response> {
    if (request.headers.get("Upgrade")?.toLowerCase() !== "websocket") {
      return new Response("expected websocket", { status: 426 });
    }
    const mint = new URL(request.url).searchParams.get("mint");
    const tag = mint && /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(mint) ? `m:${mint}` : ALL;
    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);
    this.ctx.acceptWebSocket(server, [tag]);
    return new Response(null, { status: 101, webSocket: client });
  }

  /** Send `message` to every global subscriber and to subscribers of `mint`. */
  async broadcast(message: string, mint?: string): Promise<number> {
    const targets = [...this.ctx.getWebSockets(ALL), ...(mint ? this.ctx.getWebSockets(`m:${mint}`) : [])];
    let n = 0;
    for (const ws of targets) {
      try {
        ws.send(message);
        n++;
      } catch {
        // closed socket: ignore
      }
    }
    return n;
  }

  /** Many messages at once (one RPC from the indexer). */
  async broadcastMany(items: { message: string; mint?: string }[]): Promise<void> {
    for (const it of items) await this.broadcast(it.message, it.mint);
  }

  async webSocketMessage(_ws: WebSocket, _message: string | ArrayBuffer): Promise<void> {
    // read-only feed: client messages are ignored ("ping" is auto-answered)
  }

  async webSocketClose(ws: WebSocket, code: number, _reason: string, _wasClean: boolean): Promise<void> {
    try {
      ws.close(code === 1005 ? 1000 : code, "bye");
    } catch {}
  }

  async webSocketError(ws: WebSocket): Promise<void> {
    try {
      ws.close(1011, "error");
    } catch {}
  }
}

export function liveStub(env: Env) {
  return env.LIVE.get(env.LIVE.idFromName("global"));
}
