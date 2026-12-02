import { useEffect, useState } from "react";
import { THEOREMS, THEOREMS_PROVEN } from "@sorryless/sdk";
import { api, type ProgramInfo } from "../api";
import { useConfig } from "../config";
import { clusterLabel, explorerAccount, otterSecStatus, solanaExplorerAccount } from "../solana";
import { Container, Sheet } from "../components/Layout";

const GITHUB_PLACEHOLDER = "https://github.com/berkayoztunc/sorrylessfun";

const WHY_LEAN: { k: string; title: string; text: string }[] = [
  {
    k: "01",
    title: "One language for code and proof",
    text: "Lean 4 is a functional programming language and a proof assistant at once. The curve the program runs and the theorems about it are written side by side, about the same definitions: there is no model to drift away from the code.",
  },
  {
    k: "02",
    title: "A small kernel checks everything",
    text: "Tactics may search, automate and guess; none of that is trusted. Every proof is reduced to terms that Lean's kernel, a few thousand lines of code, re-checks from first principles.",
  },
  {
    k: "03",
    title: "No sorry, nothing assumed",
    text: "In Lean, sorry is how you skip a proof: the file still compiles. Our build fails on any sorry, admit or native_decide, and on any axiom outside Lean's standard ones and bv_decide's checked SAT certificates, so a gap cannot ship by accident. Hence the name.",
  },
  {
    k: "04",
    title: "Compiled straight to sBPF",
    text: "lean-svm turns the same Lean definitions into Solana bytecode, with no hand-written Rust in between: the theorems are about the functions that execute on chain, not a copy of them.",
  },
];

const LEAN_STACK: { name: string; href: string; role: string; text: string }[] = [
  { name: "Lean 4", href: "https://lean-lang.org", role: "language & prover", text: "The functional language and theorem prover everything here is written in." },
  { name: "lean-svm", href: "https://github.com/aeyakovenko/lean-svm", role: "compiler", text: "Compiles Lean programs to sBPF and models the Solana runtime they are proven against." },
  { name: "Lean Client", href: "https://leanclient.app", role: "validator client", text: "An open-source Solana validator written in Lean 4, every array access proven in bounds." },
  { name: "Lean AMM", href: "https://amm.leanclient.app", role: "where tokens graduate", text: "The 0%-fee constant-product market, also in Lean, that every curve migrates into at 85 SOL." },
];

const GROUPS: { file: string; eyebrow: string; title: string; text: string }[] = [
  {
    file: "Sorryless/Handlers.lean",
    eyebrow: "Whole instructions",
    title: "Every instruction, as compiled.",
    text: "InitCurve, Buy, Sell and Migrate proven as lean-svm runs them, for every behaviour of the programs they call: what each one checks on its input, the curve state it leaves, and the lamports it moves.",
  },
  {
    file: "Sorryless/Verify.lean",
    eyebrow: "The 64-bit code",
    title: "The arithmetic that runs on chain.",
    text: "The step functions the program calls, with 64-bit words and 128-bit products, are exactly the formulas below whenever they succeed: no overflow, no rounding drift.",
  },
  {
    file: "Sorryless/Math.lean",
    eyebrow: "The curve",
    title: "The math, over unbounded numbers.",
    text: "The constant-product curve with no fee: solvent for every seller, no profit from a round trip, fair to whoever comes first, and a pool that opens at the curve's last price.",
  },
];

export function Proofs() {
  const cfg = useConfig();
  const [verify, setVerify] = useState<{ verified: boolean; error?: string } | null>(null);
  const [program, setProgram] = useState<ProgramInfo | null>(null);
  useEffect(() => {
    api.verify().then(setVerify, (e) => setVerify({ verified: false, error: String(e) }));
    api.program().then(setProgram, () => setProgram(null));
  }, []);
  const repo = cfg.githubUrl || GITHUB_PLACEHOLDER;
  const src = (file: string) => (cfg.githubUrl ? `${cfg.githubUrl.replace(/\/$/, "")}/blob/main/${file}` : repo);

  return (
    <>
      <Container className="grid gap-10 pb-16 pt-14 lg:grid-cols-[1.1fr_1fr]">
        <div>
          <div className="eyebrow-on">▸ Proofs</div>
          <h1 className="display mt-6 text-[50px] text-on sm:text-[72px]">
            Every instruction, <span className="text-hl">checked by Lean's kernel.</span>
          </h1>
        </div>
        <div className="self-end">
          <p className="text-[18px] leading-relaxed text-on-2">
            The program is written in Lean 4 and compiled straight to Solana bytecode. {THEOREMS_PROVEN} theorems about it are
            checked by Lean's kernel, with no <code className="font-mono text-on">sorry</code> and no axiom of our own, and the build
            refuses to produce a binary until every one checks out.
          </p>
          <div className="mt-6 flex flex-wrap items-center gap-4">
            <a href={repo} target="_blank" rel="noreferrer" className="btn-on">
              Read the source →
            </a>
            <a href="https://leanclient.app" target="_blank" rel="noreferrer" className="btn-ghost-on">
              Lean Client ↗
            </a>
            <VerifyBadge verify={verify} />
          </div>
        </div>
      </Container>

      <Sheet>
      <div className="space-y-20">
      <section>
        <div className="grid gap-6 lg:grid-cols-2">
          <pre className="terminal">
            <span className="text-term-dim">$</span> make{"\n"}
            lake build: <span className="text-term-ink font-semibold">{THEOREMS_PROVEN} theorems</span> checked by Lean's kernel{"\n"}
            check-axioms: sorry <span className="font-semibold">0</span>, custom axioms <span className="font-semibold">0</span>{"\n"}
            lean-svm: build/sorryless.so, heap <span className="font-semibold">0</span> bytes{"\n"}
            sha256 <span className="text-term-ink">{(cfg.buildSha256 || "not configured").slice(0, 32)}…</span>
          </pre>
          <dl className="grid content-start gap-6 text-xs">
            <div className="card-2">
              <dt className="label">Program id · {clusterLabel(cfg.cluster)}</dt>
              <dd className="break-all font-mono text-[13px] text-ink">{cfg.programId || "not configured"}</dd>
              {cfg.programId && (
                <dd className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-[12px]">
                  <a className="text-accent hover:underline" href={solanaExplorerAccount(cfg.programId, cfg.cluster)} target="_blank" rel="noreferrer">
                    Solana Explorer ↗
                  </a>
                  <a className="text-accent hover:underline" href={explorerAccount(cfg.programId, cfg.cluster)} target="_blank" rel="noreferrer">
                    Solscan ↗
                  </a>
                  <a className="text-accent hover:underline" href={otterSecStatus(cfg.programId)} target="_blank" rel="noreferrer">
                    OtterSec verified build ↗
                  </a>
                </dd>
              )}
            </div>
            <div className="card-2">
              <dt className="label">Build sha256 (reproducible)</dt>
              <dd className="break-all font-mono text-[13px] text-ink">{cfg.buildSha256 || "not configured"}</dd>
            </div>
            <div className="card-2">
              <dt className="label">Who can change this code</dt>
              <dd className="text-[13px] text-ink">
                <UpgradeAuthority program={program} cluster={cfg.cluster} />
              </dd>
            </div>
          </dl>
        </div>
        <div className="mt-12 grid gap-x-8 gap-y-8 sm:grid-cols-2 lg:grid-cols-4">
          {[
            ["write →", "Ordinary Lean: the curve, its checks and its calls, over the bytes Solana hands the program."],
            ["prove →", "Each step function equals the math; each instruction keeps the invariant and conserves lamports."],
            ["check →", "Lean's kernel checks every proof; the build fails on any sorry or unknown axiom."],
            ["verify ✓", "The same build, reproduced in a pinned image, is compared byte for byte with the program on chain."],
          ].map(([t, d]) => (
            <div key={t} className="card">
              <div className="eyebrow">{t}</div>
              <p className="mt-2 text-sm text-ink-2">{d}</p>
            </div>
          ))}
        </div>
      </section>

      <section>
        <div className="grid gap-6 lg:grid-cols-[1fr_1fr]">
          <div>
            <div className="eyebrow">▸ Why Lean 4</div>
            <h2 className="display mt-3 text-[34px] sm:text-[44px]">Tests try cases. Proofs cover all of them.</h2>
          </div>
          <p className="self-end text-[15px] leading-relaxed text-ink-2">
            A test checks the inputs someone thought of; a theorem holds for every input the program can receive. For a contract that
            holds other people's SOL, that difference is the point.{" "}
            <a href="https://lean-lang.org/learn/" target="_blank" rel="noreferrer" className="font-mono text-xs text-accent hover:underline">
              learn Lean ↗
            </a>
          </p>
        </div>
        <div className="mt-10 grid gap-x-8 gap-y-10 sm:grid-cols-2">
          {WHY_LEAN.map((w) => (
            <div key={w.k} className="card">
              <div className="flex items-baseline gap-3">
                <span className="font-pixel text-[12px] text-accent">{w.k}</span>
                <h3 className="font-display text-[19px] font-semibold tracking-tight">{w.title}</h3>
              </div>
              <p className="mt-3 text-[14.5px] leading-relaxed text-ink-2">{w.text}</p>
            </div>
          ))}
        </div>

        <div className="mt-16">
          <div className="eyebrow">▸ The Lean stack on Solana</div>
          <div className="mt-6 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {LEAN_STACK.map((x) => (
              <a
                key={x.name}
                href={x.href}
                target="_blank"
                rel="noreferrer"
                className="group flex flex-col rounded-[14px] bg-panel p-5 transition hover:-translate-y-0.5 hover:bg-panel-2"
              >
                <div className="font-pixel text-[10.5px] uppercase tracking-[0.08em] text-muted">{x.role}</div>
                <div className="mt-2 flex items-center justify-between font-display text-[19px] font-semibold text-ink">
                  {x.name}
                  <span className="text-accent transition group-hover:translate-x-0.5">↗</span>
                </div>
                <p className="mt-2 text-[13px] leading-relaxed text-ink-2">{x.text}</p>
                <div className="mt-auto pt-4 font-mono text-[11px] text-muted">{x.href.replace(/^https:\/\//, "")}</div>
              </a>
            ))}
          </div>
        </div>
      </section>

      {GROUPS.map((g) => {
        const items = THEOREMS.filter((t) => t.file === g.file);
        return (
          <section key={g.file}>
            <div className="grid gap-6 lg:grid-cols-[1fr_1fr]">
              <div>
                <div className="eyebrow">▸ {g.eyebrow}</div>
                <h2 className="display mt-3 text-[34px] sm:text-[44px]">{g.title}</h2>
              </div>
              <p className="self-end text-[15px] leading-relaxed text-ink-2">
                {g.text}{" "}
                <a href={src(g.file)} target="_blank" rel="noreferrer" className="font-mono text-xs text-accent hover:underline">
                  {g.file} ↗
                </a>
              </p>
            </div>
            <div className="mt-10 grid gap-x-10 gap-y-12 md:grid-cols-2">
              {items.map((t) => (
                <article key={t.name} className="card flex flex-col">
                  <div className="flex items-start gap-3">
                    <span className="mt-[5px] inline-block h-2 w-2 shrink-0 rounded-full bg-ok" title="proven" />
                    <h3 className="break-all font-mono text-[13px] font-medium text-accent">{t.name}</h3>
                  </div>
                  <p className="mt-3 text-[15px] leading-relaxed text-ink">{t.plain}</p>
                  <pre className="terminal mt-4 whitespace-pre-wrap text-[11.5px]">{t.statement}</pre>
                </article>
              ))}
            </div>
          </section>
        );
      })}

      <section className="card text-sm text-ink-2 !shadow-[0_0_0_1.5px_var(--danger)]">
        <div className="eyebrow text-danger">What the proofs trust</div>
        <ul className="mt-3 list-none space-y-2">
          <li>■ The Lean compiler, lean-svm's code generator and the Solana runtime are trusted.</li>
          <li>
            ■ What the programs the launchpad calls (System, Token-2022, Lean AMM) do is not proven; it is tested in LiteSVM and on a
            real validator. The instruction proofs hold whatever they do.
          </li>
          <li>■ The instruction proofs assume the runtime lays accounts out without wrapping the 64-bit address space, as Solana does.</li>
        </ul>
      </section>
      </div>
      </Sheet>
    </>
  );
}

function UpgradeAuthority({ program, cluster }: { program: ProgramInfo | null; cluster: string }) {
  if (!program) return <span className="text-muted">Reading the program account…</span>;
  if (program.mode === "immutable")
    return (
      <span>
        <span className="font-semibold text-ok">No one.</span> The upgrade authority is gone: the code on chain, and so what the
        theorems are about, can never change.
      </span>
    );
  if (program.mode === "upgradeable" && program.authority)
    return (
      <span>
        The upgrade authority{" "}
        <a className="break-all font-mono hover:text-accent" href={explorerAccount(program.authority, cluster)} target="_blank" rel="noreferrer">
          {program.authority}
        </a>
        . Every upgrade is a reproducible build whose hash is checked against this repository; once the program has settled the
        authority is removed for good.
      </span>
    );
  return <span className="text-muted">Unknown{program.error ? ` (${program.error})` : ""}.</span>;
}

function VerifyBadge({ verify }: { verify: { verified: boolean; error?: string } | null }) {
  const base = "rounded-full px-3.5 py-2.5 font-pixel text-[11px] uppercase";
  if (!verify) return <span className={`${base} text-on-2 shadow-[inset_0_0_0_1px_var(--on-line)]`}>Checking OtterSec…</span>;
  if (verify.verified) return <span className={`${base} bg-on text-page`}>■ Verified build</span>;
  return (
    <span className={`${base} text-on shadow-[inset_0_0_0_1px_var(--on-line)]`} title={verify.error}>
      ■ Not verified yet
    </span>
  );
}
