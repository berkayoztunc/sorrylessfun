#!/usr/bin/env bash
# Proof gate: no sorry/admit/native_decide/custom axioms in sources, and every theorem
# printed by scripts/Axioms.lean rests only on the whitelisted axioms.
set -euo pipefail
cd "$(dirname "$0")/.."
# (mentions inside backquotes, i.e. documentation, are allowed)
if grep -rnE '\bsorry\b|\badmit\b|native_decide|^\s*axiom\s' Sorryless Sorryless.lean | grep -vE '`(sorry|admit|native_decide)`'; then
  echo "FAIL: forbidden construct in sources" >&2; exit 1
fi
out=$(lake env lean scripts/Axioms.lean 2>&1)
echo "$out"
bad=$(echo "$out" | tr "\n" " " | grep -oE '\[[^]]*\]' | tr -d '[]' | tr ',' '\n' | sed 's/^ *//' | grep -v '^$' \
  | grep -vE '^(propext|Quot\.sound|Classical\.choice|.*bv_decide\.ax_.*)$' || true)
if echo "$out" | grep -q sorryAx || [ -n "$bad" ]; then
  echo "FAIL: non-whitelisted axioms: $bad" >&2; exit 1
fi
echo "OK: axioms whitelisted, 0 sorry"
