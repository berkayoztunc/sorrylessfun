import { createContext, useCallback, useContext, useEffect, useId, useRef, useState, type ReactNode } from "react";
import { LOGO_PATH, LOGO_VIEWBOX } from "../logo-path";

/** Bump to ask everyone to accept again (term 16). */
export const TERMS_VERSION = "2026-12-01";
const KEY = "sorryless.terms";

export const TERMS: { title: string; text: string }[] = [
  {
    title: "What Sorryless is",
    text: "Sorryless is a website that helps you use an open-source program on the Solana blockchain. The program lets anyone launch a token on a bonding curve and trade it. We are not a bank, a broker, an exchange or a custodian, and we don't open or manage any account for you. By using the site you agree to these terms.",
  },
  {
    title: "Who can use it",
    text: "You must be at least 18 years old and legally allowed to use crypto apps where you live. You must not be on any sanctions list, or live in a country or region under comprehensive sanctions. If these rules don't fit you, please don't use the site. You are responsible for knowing and following the laws that apply to you.",
  },
  {
    title: "Your wallet, your keys",
    text: "You connect your own Solana wallet. We never see, hold or control your private keys, seed phrase or funds. Every transaction is created on your device and signed by you in your wallet. Keep your keys safe: if they are lost or stolen, nobody, including us, can recover them.",
  },
  {
    title: "Transactions are final",
    text: "Once a transaction is confirmed on Solana it can't be reversed, cancelled or refunded, by us or anyone else. Check the amounts, the token and the address before you sign. Transactions can also fail or be delayed because of network load, slippage or your wallet; in that case you may still pay network fees.",
  },
  {
    title: "Tokens are made by users",
    text: "Anyone can launch a token on Sorryless without permission. We don't create, review, verify or endorse any token, its name, its image or its creator. A token may copy a known name or brand, or be made only to take people's money. Always do your own research before buying.",
  },
  {
    title: "Not advice",
    text: "Nothing on this site is financial, investment, legal or tax advice, and nothing here is an offer or a recommendation to buy or sell anything. Numbers like price, market cap and progress are shown for information only and may be delayed or wrong. Talk to a qualified professional if you need advice.",
  },
  {
    title: "Prices move fast",
    text: "Token prices can rise, fall sharply or go to zero, sometimes within seconds. Many new tokens lose most or all of their value. Liquidity can be thin, so a large trade can move the price a lot. Only use money you can afford to lose completely.",
  },
  {
    title: "What the proofs cover",
    text: "The program is written in Lean 4, and its math and instructions are checked by Lean's kernel. Proofs only cover what they state. They rely on the Lean compiler, lean-svm, the Solana runtime and the programs it calls (System, Token-2022, Lean AMM) working as expected. Proofs don't protect you from bad tokens, bad prices or mistakes in your own transactions.",
  },
  {
    title: "Other services",
    text: "The site uses services run by others: wallets, RPC providers, Lean AMM, block explorers, price feeds and hosting. We don't control them and aren't responsible for their availability, accuracy or security. Their own terms and privacy policies apply when you use them.",
  },
  {
    title: "Fees and costs",
    text: "Sorryless charges no fee to launch a token, to buy or sell on the curve, or on the pool it migrates to. You still pay Solana network fees and the rent needed to create accounts, such as your token account. These go to the Solana network, not to us, and may change.",
  },
  {
    title: "Your content",
    text: "When you launch a token you are responsible for its name, symbol, description, image and links. Don't upload anything illegal, hateful, misleading, or that you don't have the rights to use. We may hide any token or content from this website at any time, for any reason. On-chain data itself can't be removed by us.",
  },
  {
    title: "Play fair",
    text: "Don't use the site for fraud, scams, phishing, money laundering, market manipulation, wash trading, or anything else illegal or harmful. Don't attack, overload, scrape at scale or try to break the site or its services. We may block access to the website for anyone who breaks these rules.",
  },
  {
    title: "Taxes",
    text: "You are responsible for working out, reporting and paying any taxes on your activity, such as gains from trading. We don't give tax reports or tax advice. Keep your own records of what you buy and sell.",
  },
  {
    title: "Availability and changes to the site",
    text: "The website is provided as it is and may change, pause, show errors or go offline at any time, without notice. Data shown on the site may be incomplete or out of date. Even if the website is down, the program keeps running on Solana and can be used with other tools.",
  },
  {
    title: "No warranty, limited liability",
    text: "Everything is provided \"as is\" and \"as available\", without any warranty. As far as the law allows, we and the people behind Sorryless are not liable for any loss or damage from using the site, the program, or any token, including lost funds, lost profits or bugs. If you disagree with these terms, your only option is to stop using the site.",
  },
  {
    title: "Changes to these terms",
    text: "We may update these terms from time to time. When we make a change, we'll show them again and ask you to accept before you continue. The latest version is always available from the \"Terms of use\" link at the bottom of every page.",
  },
];

function readAccepted(): boolean {
  try {
    const j = JSON.parse(localStorage.getItem(KEY) ?? "null") as { v?: string } | null;
    return j?.v === TERMS_VERSION;
  } catch {
    return false;
  }
}

const Ctx = createContext<{ openTerms: () => void }>({ openTerms: () => {} });
export const useTerms = () => useContext(Ctx);

/** Shows the terms on first visit until accepted; `openTerms()` re-opens them read-only. */
export function TermsGate({ children }: { children: ReactNode }) {
  const [accepted, setAccepted] = useState(readAccepted);
  const [viewing, setViewing] = useState(false);
  const openTerms = useCallback(() => setViewing(true), []);
  const open = !accepted || viewing;
  const page = useRef<HTMLDivElement>(null);

  // the site stays rendered behind the gate but can't be focused or clicked
  useEffect(() => {
    const el = page.current;
    if (!el) return;
    if (accepted) el.removeAttribute("inert");
    else el.setAttribute("inert", "");
  }, [accepted]);

  useEffect(() => {
    if (!open) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = prev;
    };
  }, [open]);

  const accept = () => {
    try {
      localStorage.setItem(KEY, JSON.stringify({ v: TERMS_VERSION, at: Date.now() }));
    } catch {}
    setAccepted(true);
  };

  return (
    <Ctx.Provider value={{ openTerms }}>
      <div ref={page} aria-hidden={!accepted || undefined}>
        {children}
      </div>
      {open && <TermsModal readOnly={accepted} onAccept={accept} onClose={() => setViewing(false)} />}
    </Ctx.Provider>
  );
}

function TermsModal({ readOnly, onAccept, onClose }: { readOnly: boolean; onAccept: () => void; onClose: () => void }) {
  const titleId = useId();
  const scroller = useRef<HTMLDivElement>(null);
  const endMark = useRef<HTMLDivElement>(null);
  const dialog = useRef<HTMLDivElement>(null);
  const [atEnd, setAtEnd] = useState(readOnly);
  const [checked, setChecked] = useState(false);

  const check = useCallback(() => {
    const el = scroller.current;
    // generous threshold: mobile browsers stop a few px short (rounding, bounce, zoom)
    if (el && el.scrollTop + el.clientHeight >= el.scrollHeight - 40) setAtEnd(true);
  }, []);

  useEffect(() => {
    dialog.current?.focus({ preventScroll: true });
    check(); // content that fits counts as read
    window.addEventListener("resize", check);
    // a marker after the last paragraph: once it is on screen, the terms were scrolled through
    let io: IntersectionObserver | undefined;
    if (typeof IntersectionObserver !== "undefined" && endMark.current && scroller.current) {
      io = new IntersectionObserver((es) => es.some((e) => e.isIntersecting) && setAtEnd(true), { root: scroller.current, threshold: 0 });
      io.observe(endMark.current);
    }
    return () => {
      window.removeEventListener("resize", check);
      io?.disconnect();
    };
  }, [check]);

  useEffect(() => {
    if (!readOnly) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [readOnly, onClose]);

  return (
    // phones: a full-screen sheet whose middle scrolls and whose buttons are always on screen
    // (no dvh/vh: older iOS and in-wallet browsers get those wrong); sm+: a small centred card
    <div
      className="fixed inset-0 z-[100] flex items-stretch justify-center overflow-y-auto overscroll-contain bg-deep/70 sm:items-center sm:p-4 sm:backdrop-blur-sm"
      style={{ height: "100%" }}
      onClick={readOnly ? onClose : undefined}
    >
      <div
        ref={dialog}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        onClick={(e) => e.stopPropagation()}
        className="flex h-full w-full flex-col overflow-hidden bg-sheet text-ink outline-none sm:h-auto sm:max-h-[90%] sm:max-w-md sm:rounded-[18px] sm:shadow-[0_0_0_1px_var(--line),0_30px_80px_-20px_rgba(0,1,40,0.6)]"
      >
        <div className="flex shrink-0 items-center gap-3 px-5 pb-4 pt-[max(1.25rem,env(safe-area-inset-top))] sm:px-6 sm:pt-6">
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[10px] bg-brand text-white">
            <svg viewBox={LOGO_VIEWBOX} className="h-6 w-6" shapeRendering="crispEdges" aria-hidden>
              <path fill="currentColor" d={LOGO_PATH} />
            </svg>
          </span>
          <div>
            <h2 id={titleId} className="font-display text-[19px] font-semibold tracking-tight">
              {readOnly ? "Terms of use" : "Before you start"}
            </h2>
            <p className="text-[13px] text-muted">Plain English, no legalese. Please read to the end.</p>
          </div>
        </div>

        <div className="relative flex min-h-0 flex-1 flex-col">
          <div
            ref={scroller}
            onScroll={check}
            onTouchEnd={check}
            className="min-h-0 flex-1 overflow-y-auto overscroll-contain border-y border-line px-5 py-4 [-webkit-overflow-scrolling:touch] sm:h-auto sm:max-h-[min(50vh,440px)] sm:px-6"
          >
            <ol className="space-y-3">
              {TERMS.map((t, i) => (
                <li key={t.title} className="flex gap-3 text-[13.5px] leading-relaxed">
                  <span className="w-5 shrink-0 pt-px text-right font-mono text-[11px] text-muted">{i + 1}.</span>
                  <span>
                    <span className="font-semibold text-ink">{t.title}.</span> <span className="text-ink-2">{t.text}</span>
                  </span>
                </li>
              ))}
            </ol>
            <div className="well mt-5 p-4 text-[13px] leading-relaxed text-ink-2">
              <span className="font-semibold text-ink">Use at your own risk.</span> The Sorryless program has not been audited by a
              third-party security firm. Formal proofs lower the risk but don't remove it: smart contracts, wallets and networks can have
              bugs, and tokens can fail or lose all their value. The program and this website are experimental software. By accepting, you
              confirm you understand these risks and use Sorryless at your own risk.
            </div>
            <div ref={endMark} className="h-px" aria-hidden />
          </div>
          {!atEnd && (
            <div className="pointer-events-none absolute inset-x-0 bottom-0 flex h-16 items-end justify-center bg-gradient-to-t from-sheet to-transparent pb-2">
              <span className="font-pixel text-[10.5px] uppercase tracking-[0.08em] text-muted">Scroll to the end ↓</span>
            </div>
          )}
        </div>

        <div className="shrink-0 space-y-3 px-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] pt-3 sm:px-6 sm:pb-6 sm:pt-4">
          {readOnly ? (
            <button className="btn-primary min-h-12 w-full" onClick={onClose}>
              Close
            </button>
          ) : (
            <>
              {/* a big tap target instead of a tiny native checkbox */}
              <button
                type="button"
                role="checkbox"
                aria-checked={checked}
                disabled={!atEnd}
                onClick={() => setChecked((c) => !c)}
                className={`flex min-h-12 w-full touch-manipulation items-center gap-3 rounded-[12px] px-3 py-2.5 text-left text-sm transition ${
                  atEnd ? "bg-panel text-ink active:bg-panel-2" : "cursor-not-allowed bg-panel/60 text-muted"
                }`}
              >
                <span
                  className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-[6px] transition ${
                    checked ? "bg-brand text-white" : "bg-sheet shadow-[inset_0_0_0_2px_var(--panel-3)]"
                  }`}
                  aria-hidden
                >
                  {checked && (
                    <svg viewBox="0 0 16 16" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                      <path d="M3.5 8.5l3 3 6-7" />
                    </svg>
                  )}
                </span>
                {atEnd ? "I have read and agree to these terms." : "Scroll to the end to continue."}
              </button>
              <button className="btn-primary min-h-12 w-full touch-manipulation" disabled={!atEnd || !checked} onClick={onAccept}>
                Accept and continue
              </button>
              <div className="text-center">
                <a href="https://solana.com" className="inline-block px-3 py-1 text-xs text-muted hover:text-ink">
                  Leave
                </a>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
