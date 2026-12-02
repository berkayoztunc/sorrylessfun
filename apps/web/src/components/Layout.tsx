import { useState, type ReactNode } from "react";
import { Link, NavLink, Outlet } from "react-router-dom";
import { WalletMultiButton } from "@solana/wallet-adapter-react-ui";
import { useConfig } from "../config";
import { useTheme } from "../theme";
import { clusterLabel, explorerAccount, otterSecStatus, solanaExplorerAccount } from "../solana";
import { LOGO_PATH, LOGO_VIEWBOX } from "../logo-path";
import { TermsGate, useTerms } from "./TermsGate";
import { SettingsMenu } from "./SettingsMenu";

const nav = [
  { to: "/", label: "Tokens", end: true },
  { to: "/create", label: "Launch" },
  { to: "/proofs", label: "Proofs" },
];

/** Sorryless' mark: the pixel sad face (no `sorry` here), in the current text colour. */
export function Logo({ className = "h-7 w-7" }: { className?: string }) {
  return (
    <svg viewBox={LOGO_VIEWBOX} className={className} shapeRendering="crispEdges" aria-hidden>
      <path fill="currentColor" d={LOGO_PATH} />
    </svg>
  );
}

/** Page-width content on the page itself (heroes). */
export function Container({ children, className = "", wide = false }: { children: ReactNode; className?: string; wide?: boolean }) {
  return <div className={`mx-auto px-5 ${wide ? "max-w-7xl" : "max-w-6xl"} ${className}`}>{children}</div>;
}

/** A full-bleed band of the sheet colour (white on blue, navy at night) holding a page's content. */
export function Sheet({ children, className = "", tight = false }: { children: ReactNode; className?: string; tight?: boolean }) {
  return (
    <section className={`rounded-t-[var(--radius-2xl)] bg-sheet text-ink ${className}`}>
      <div className={`mx-auto px-5 ${tight ? "max-w-7xl py-6 sm:py-8" : "max-w-6xl py-14 sm:py-20"}`}>{children}</div>
    </section>
  );
}

function ThemeToggle() {
  const { theme, toggle } = useTheme();
  return (
    <button
      onClick={toggle}
      className="flex h-[42px] items-center gap-2 rounded-[8px] px-3 text-sm text-on shadow-[inset_0_0_0_1px_var(--on-line)] hover:bg-white/10"
      aria-label="Switch theme"
      title="Switch theme"
    >
      <svg viewBox="0 0 16 16" className="h-4 w-4" shapeRendering="crispEdges" aria-hidden>
        <path fill="currentColor" d="M6 2h5v2H8v2H6v4h2v2h3v2H6v-2H4V4h2z" />
      </svg>
      {theme === "blue" ? "Day" : "Night"}
    </button>
  );
}

export function Layout({ configError }: { configError: string | null }) {
  const cfg = useConfig();
  const [open, setOpen] = useState(false);
  const testnet = cfg.cluster !== "mainnet-beta" && cfg.cluster !== "mainnet";
  return (
    <TermsGate>
    <div className="min-h-screen">
      {(configError || !cfg.programId) && (
        <div className="bg-danger px-4 py-2 text-center text-xs text-white">
          {configError ? `Could not load /api/config (${configError}).` : "PROGRAM_ID is not configured on the server."} Trading is disabled.
        </div>
      )}
      <header className="sticky top-0 z-30 border-b border-on-line bg-page/95 backdrop-blur">
        <div className="mx-auto flex h-16 max-w-6xl items-center justify-between gap-3 px-5">
          <Link to="/" className="flex items-center gap-2.5 text-on">
            <Logo />
            <span className="font-display text-[19px] font-bold tracking-tight">Sorryless</span>
          </Link>
          <div className="flex items-center gap-2">
            <nav className="mr-2 hidden items-center gap-1 md:flex">
              {nav.map((n) => (
                <NavLink
                  key={n.to}
                  to={n.to}
                  end={n.end}
                  className={({ isActive }) =>
                    `px-3 py-2 text-[15px] transition ${isActive ? "text-on underline decoration-2 underline-offset-8" : "text-on-2 hover:text-on"}`
                  }
                >
                  {n.label}
                </NavLink>
              ))}
            </nav>
            <WalletMultiButton />
            <SettingsMenu />
            <div className="hidden sm:block">
              <ThemeToggle />
            </div>
            <button className="btn-ghost-on px-3 py-2 md:hidden" aria-label="Menu" onClick={() => setOpen((o) => !o)}>
              ☰
            </button>
          </div>
        </div>
        {open && (
          <nav className="flex flex-col border-t border-on-line px-5 py-2 md:hidden">
            {nav.map((n) => (
              <NavLink key={n.to} to={n.to} end={n.end} onClick={() => setOpen(false)} className="py-2 text-on-2 hover:text-on">
                {n.label}
              </NavLink>
            ))}
            <div className="py-2">
              <ThemeToggle />
            </div>
          </nav>
        )}
      </header>
      <main>
        <Outlet />
      </main>
      <footer className="border-t border-on-line">
        <div className="mx-auto flex max-w-6xl flex-col gap-8 px-5 py-12 text-on sm:flex-row sm:items-start sm:justify-between">
          <div className="max-w-sm">
            <div className="flex items-center gap-2.5">
              <Logo className="h-6 w-6" />
              <span className="font-display font-bold">Sorryless</span>
            </div>
            <p className="mt-3 text-sm text-on-2">
              No fee on the curve, no fee on the pool, no config account. The program is written in Lean 4, every instruction is
              proven with no <code className="font-mono">sorry</code>, and lean-svm compiles it to Solana bytecode.
            </p>
            {testnet && <p className="mt-3 text-xs text-on-3">Running on {clusterLabel(cfg.cluster)}. Tokens here have no value.</p>}
            {cfg.programId && (
              <div className="mt-6">
                <span className="eyebrow-on">▸ Program · {clusterLabel(cfg.cluster)}</span>
                <div className="mt-2 break-all font-mono text-xs text-on">{cfg.programId}</div>
                <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs">
                  <a href={solanaExplorerAccount(cfg.programId, cfg.cluster)} target="_blank" rel="noreferrer" className="text-on-2 hover:text-on">Solana Explorer ↗</a>
                  <a href={explorerAccount(cfg.programId, cfg.cluster)} target="_blank" rel="noreferrer" className="text-on-2 hover:text-on">Solscan ↗</a>
                  <a href={otterSecStatus(cfg.programId)} target="_blank" rel="noreferrer" className="text-on-2 hover:text-on">OtterSec verified build ↗</a>
                </div>
              </div>
            )}
          </div>
          <div className="grid grid-cols-2 gap-x-12 gap-y-2 text-sm">
            <span className="eyebrow-on col-span-2 mb-1">▸ Explore</span>
            <Link to="/" className="text-on-2 hover:text-on">Tokens</Link>
            <Link to="/create" className="text-on-2 hover:text-on">Launch a token</Link>
            <Link to="/proofs" className="text-on-2 hover:text-on">Proofs</Link>
            <a href="https://leanclient.app" target="_blank" rel="noreferrer" className="text-on-2 hover:text-on">Lean Client ↗</a>
            <a href="https://amm.leanclient.app" target="_blank" rel="noreferrer" className="text-on-2 hover:text-on">Lean AMM ↗</a>
            <TermsLink />
            {cfg.githubUrl ? (
              <a href={cfg.githubUrl} target="_blank" rel="noreferrer" className="text-on-2 hover:text-on">Source ↗</a>
            ) : (
              <span className="text-on-3">Source</span>
            )}
          </div>
        </div>
      </footer>
    </div>
    </TermsGate>
  );
}

function TermsLink() {
  const { openTerms } = useTerms();
  return (
    <button onClick={openTerms} className="text-left text-on-2 hover:text-on">
      Terms of use
    </button>
  );
}
