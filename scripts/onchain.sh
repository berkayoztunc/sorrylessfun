#!/bin/sh
# Does the program at this address run the code the proofs are about? Compares what runs on chain with
# build/sorryless.so, which `make` builds from this commit only after every proof and the axiom gate pass:
# the build's bytes, then only zeros (a program's account can be larger than its code).
#   scripts/onchain.sh <PROGRAM> [URL]
set -eu
P=${1:?usage: scripts/onchain.sh <PROGRAM> [URL]}
URL=${2:-m}  # Solana CLI moniker: m = mainnet, d = devnet
D=$(mktemp)
trap 'rm -f "$D"' EXIT
sha() { if command -v sha256sum >/dev/null; then sha256sum; else shasum -a 256; fi; }
"${SOLANA:-solana}" program dump "$P" "$D" --url "$URL" >/dev/null
n=$(wc -c < build/sorryless.so | tr -d ' ')
built=$(sha < build/sorryless.so | cut -c1-64)
chain=$(head -c "$n" "$D" | sha | cut -c1-64)
rest=$(tail -c +"$((n + 1))" "$D" | tr -d '\000' | wc -c | tr -d ' ')
echo "built from this commit: $built"
echo "running on chain:       $chain"
if [ "$built" = "$chain" ] && [ "$rest" -eq 0 ]; then
  echo "the same program: the theorems in Sorryless/Math.lean, Verify.lean and Handlers.lean are about the code at $P"
else
  echo "a different program from this commit's build"; exit 1
fi
