import type { LiveFeed } from "./live";

export interface Env {
  ASSETS: Fetcher;
  DB: D1Database;
  MEDIA: R2Bucket;
  LIVE: DurableObjectNamespace<LiveFeed>;
  /** Rate limits per client IP (absent in tests / old local configs: then unlimited). */
  WRITE_LIMIT?: RateLimit;
  RPC_LIMIT?: RateLimit;
  CLUSTER: string;
  PROGRAM_ID: string;
  AMM_PROGRAM_ID: string;
  BUILD_SHA256: string;
  GITHUB_URL: string;
  /** secret */
  HELIUS_RPC_URL: string;
  /** secret */
  HELIUS_WEBHOOK_SECRET: string;
  /** secret, optional: the auto-migrate keeper's hot wallet (solana-keygen JSON array). Unset = keeper off. */
  CRANKER_KEY?: string;
}

export type AppEnv = { Bindings: Env };
