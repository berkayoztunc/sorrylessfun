# make            program: build/sorryless.so (Lean 4.36.0, lean-svm pinned in lakefile.toml)
# make amm AMM=<id>   point migrations at another Lean AMM deployment (devnet/localnet); default mainnet
# make proofs     lake build (kernel-checks every theorem)
# make axioms     fail on sorry / custom axioms
# make test       LiteSVM tests (tests/) against sorryless.so + vendor/lean_amm.so
# make onchain PROGRAM=<addr> [URL=d|m|…]   deployed bytes == this build? (default: mainnet)
# make verify-image   solana-verify base image (verify/Dockerfile)
LAKE ?= lake

build/sorryless.so: Sorryless.lean Sorryless/*.lean lakefile.toml lean-toolchain scripts/Axioms.lean
	$(LAKE) build
	scripts/check-axioms.sh > /dev/null
	mkdir -p build
	$(LAKE) exe lean-svm build Sorryless.Program Sorryless.entrypoint -o build/sorryless.so
	@(sha256sum build/sorryless.so 2>/dev/null || shasum -a 256 build/sorryless.so)

proofs:
	$(LAKE) build

axioms: proofs
	scripts/check-axioms.sh

test: build/sorryless.so vendor/lean_amm.so
	cargo run --release --manifest-path tests/Cargo.toml

onchain: build/sorryless.so
	scripts/onchain.sh $(PROGRAM) $(or $(URL),m)

verify-image:
	docker build -t sorryless-verify verify

amm:
	node scripts/gen-amm-id.mjs $(AMM)

.PHONY: proofs axioms test onchain verify-image amm
