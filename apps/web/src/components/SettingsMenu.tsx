import { useEffect, useRef, useState } from "react";
import { useConfig } from "../config";
import { MAX_PRIORITY, checkRpc, saveSettings, useSettings } from "../settings";
import { Spinner } from "./bits";

const PRESETS = [
  { label: "None", v: 0 },
  { label: "Fast", v: 50_000 },
  { label: "Turbo", v: 500_000 },
];
/** A typical buy uses well under 100k compute units; the fee estimate below is for that. */
const TYPICAL_CU = 100_000;

/** Gear in the top bar: custom RPC + priority fee, saved per browser. */
export function SettingsMenu() {
  const cfg = useConfig();
  const settings = useSettings();
  const [open, setOpen] = useState(false);
  const [rpc, setRpc] = useState(settings.rpc);
  const [prio, setPrio] = useState(String(settings.priorityMicroLamports || ""));
  const [checking, setChecking] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const box = useRef<HTMLDivElement>(null);

  // reset the form to the saved values whenever it opens
  useEffect(() => {
    if (!open) return;
    setRpc(settings.rpc);
    setPrio(String(settings.priorityMicroLamports || ""));
    setMsg(null);
    const onDown = (e: MouseEvent) => box.current && !box.current.contains(e.target as Node) && setOpen(false);
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const prioNum = prio.trim() === "" ? 0 : Number(prio);
  const prioBad = !Number.isInteger(prioNum) || prioNum < 0 || prioNum > MAX_PRIORITY;
  const feeSol = prioBad ? null : (prioNum * TYPICAL_CU) / 1e6 / 1e9;
  const custom = !!settings.rpc;
  const active = custom || settings.priorityMicroLamports > 0;

  const save = async () => {
    setMsg(null);
    if (prioBad) return setMsg({ ok: false, text: `Priority fee must be a whole number from 0 to ${MAX_PRIORITY.toLocaleString()}.` });
    const url = rpc.trim();
    if (url && url !== settings.rpc) {
      setChecking(true);
      const r = await checkRpc(url, cfg.cluster);
      setChecking(false);
      if (!r.ok) return setMsg({ ok: false, text: r.error });
      saveSettings({ rpc: url, priorityMicroLamports: prioNum });
      return setMsg({ ok: true, text: `Saved. RPC answered in ${r.ms} ms.` });
    }
    saveSettings({ rpc: url, priorityMicroLamports: prioNum });
    setMsg({ ok: true, text: "Saved." });
  };

  const reset = () => {
    saveSettings({ rpc: "", priorityMicroLamports: 0 });
    setRpc("");
    setPrio("");
    setMsg({ ok: true, text: "Back to defaults: Sorryless RPC, no priority fee." });
  };

  return (
    <div ref={box} className="relative">
      <button
        onClick={() => setOpen((o) => !o)}
        className={`relative flex h-[42px] w-[42px] items-center justify-center rounded-[8px] text-on shadow-[inset_0_0_0_1px_var(--on-line)] transition hover:bg-white/10 ${open ? "bg-white/10" : ""}`}
        aria-label="RPC and priority fee settings"
        aria-expanded={open}
        title="RPC and priority fee"
      >
        <svg viewBox="0 0 24 24" className="h-[18px] w-[18px]" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
          <path d="M4 6h10M18 6h2M4 12h4M12 12h8M4 18h12M20 18h0" />
          <circle cx="16" cy="6" r="2" />
          <circle cx="10" cy="12" r="2" />
          <circle cx="18" cy="18" r="2" />
        </svg>
        {active && <span className="absolute right-1.5 top-1.5 h-2 w-2 rounded-full bg-hl ring-2 ring-page" />}
      </button>

      {open && (
        <div
          role="dialog"
          aria-label="Settings"
          className="fixed inset-x-3 top-[68px] z-40 rounded-[16px] bg-sheet p-5 text-ink shadow-[0_0_0_1px_var(--line),0_24px_60px_-16px_rgba(0,1,40,0.55)] sm:absolute sm:inset-x-auto sm:right-0 sm:top-[52px] sm:w-[360px]"
        >
          <div className="flex items-center justify-between">
            <div className="font-display text-[17px] font-semibold tracking-tight">Settings</div>
            <span className="font-pixel text-[10px] uppercase tracking-[0.08em] text-muted">saved in this browser</span>
          </div>

          <div className="mt-5">
            <label className="label" htmlFor="rpc">
              Custom RPC
            </label>
            <input
              id="rpc"
              className="input font-mono text-[13px]"
              placeholder="Default: Sorryless RPC"
              value={rpc}
              onChange={(e) => setRpc(e.target.value)}
              spellCheck={false}
              autoComplete="off"
            />
            <p className="mt-1.5 text-xs text-muted">
              {custom ? (
                <>
                  <span className="text-ok">●</span> Using your RPC. Clear the field to go back to ours.
                </>
              ) : (
                <>Leave empty to use ours. Your endpoint must be on {cfg.cluster === "mainnet-beta" ? "mainnet" : cfg.cluster} and allow browser requests.</>
              )}
            </p>
          </div>

          <div className="mt-5">
            <label className="label" htmlFor="prio">
              Priority fee · µ-lamports per CU
            </label>
            <div className="flex gap-1.5">
              {PRESETS.map((p) => (
                <button
                  key={p.label}
                  type="button"
                  onClick={() => setPrio(p.v ? String(p.v) : "")}
                  className={`flex-1 rounded-[8px] px-2 py-2 text-xs font-medium transition ${
                    prioNum === p.v && !prioBad ? "bg-ink text-sheet" : "bg-panel text-ink-2 hover:bg-panel-2 hover:text-ink"
                  }`}
                >
                  {p.label}
                  <span className="block font-mono text-[10px] opacity-70">{p.v ? p.v.toLocaleString() : "0"}</span>
                </button>
              ))}
            </div>
            <input
              id="prio"
              className="input mt-2 font-mono text-[13px]"
              inputMode="numeric"
              placeholder="0"
              value={prio}
              onChange={(e) => setPrio(e.target.value.replace(/[^\d]/g, ""))}
            />
            <p className="mt-1.5 text-xs text-muted">
              {prioBad
                ? `Whole number, at most ${MAX_PRIORITY.toLocaleString()}.`
                : prioNum === 0
                  ? "No priority fee: only the 0.000005 SOL base fee per signature."
                  : `≈ ${feeSol!.toFixed(6)} SOL extra on a typical trade. Goes to validators, not to us.`}
            </p>
          </div>

          {msg && <div className={`mt-4 text-xs ${msg.ok ? "text-ok" : "text-danger"}`}>{msg.text}</div>}

          <div className="mt-5 flex gap-2">
            <button className="btn-ghost flex-1 py-2.5" type="button" onClick={reset}>
              Reset
            </button>
            <button className="btn-primary flex-1 py-2.5" type="button" onClick={save} disabled={checking}>
              {checking ? (
                <>
                  <Spinner /> Checking…
                </>
              ) : (
                "Save"
              )}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
