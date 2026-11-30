#!/usr/bin/env node
// Local only: `wrangler dev` does not fire cron triggers; this pokes the indexer every 5 s.
const url = (process.argv[2] ?? "http://127.0.0.1:8787") + "/__scheduled?cron=*+*+*+*+*";
for (;;) {
  try { await fetch(url); } catch {}
  await new Promise((r) => setTimeout(r, 5000));
}
