#!/bin/sh
# Whole stack locally: validator (real programs) + Worker (UI + API) + indexer poke + demo tokens.
#   scripts/local.sh [your-wallet-address-to-fund]
set -eu
cd "$(dirname "$0")/.."
P=ExMzXnDJcaZnm5Tjg9NrT2eaCpAukhTfNvWJ5jUsFeLU
AMM=AMXwyCL9aEBrbEWdMEi1ro89VCwPhNrQPdeRkGCf9n8E
[ -f build/sorryless.so ] || make build/sorryless.so
[ -f apps/worker/.dev.vars ] || cat > apps/worker/.dev.vars <<V
HELIUS_RPC_URL="http://127.0.0.1:8899"
HELIUS_WEBHOOK_SECRET="local-dev"
CLUSTER="localnet"
AMM_PROGRAM_ID="$AMM"
V
mkdir -p .local
solana-test-validator --reset --quiet --ledger .local/ledger --bpf-program $P build/sorryless.so --bpf-program $AMM vendor/lean_amm.so > .local/validator.log 2>&1 &
pnpm -C apps/web build >/dev/null
(cd apps/worker && rm -rf .wrangler/state && pnpm db:migrate:local >/dev/null && npx wrangler dev --port 8787 --ip 127.0.0.1 --test-scheduled > ../../.local/worker.log 2>&1) &
until solana cluster-version --url localhost >/dev/null 2>&1; do sleep 1; done
until grep -q "Ready on" .local/worker.log 2>/dev/null; do sleep 1; done
node scripts/local-cron.mjs > /dev/null 2>&1 &
pnpm -C packages/sdk exec tsx scripts/seed.ts $P http://127.0.0.1:8899 ${1:-}
echo "open http://127.0.0.1:8787  (wallet RPC: http://127.0.0.1:8899). Ctrl-C to stop."
wait
