import { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Keypair } from "@solana/web3.js";
import { useConnection, useWallet } from "@solana/wallet-adapter-react";
import { useWalletModal } from "@solana/wallet-adapter-react-ui";
import { NAME_MAX, SYMBOL_MAX, createTokenTx, formatTokens, parseUnits, quoteBuy, TARGET } from "@sorryless/sdk";
import { api } from "../api";
import { Container, Sheet } from "../components/Layout";
import { useConfig } from "../config";
import { sendAndConfirm, explorerTx } from "../solana";
import { Spinner } from "../components/bits";

const MAX_IMAGE = 1024 * 1024;

export function Create() {
  const cfg = useConfig();
  const { connection } = useConnection();
  const wallet = useWallet();
  const { setVisible } = useWalletModal();
  const navigate = useNavigate();

  const [name, setName] = useState("");
  const [symbol, setSymbol] = useState("");
  const [description, setDescription] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [website, setWebsite] = useState("");
  const [twitter, setTwitter] = useState("");
  const [telegram, setTelegram] = useState("");
  const [initialBuy, setInitialBuy] = useState("");
  const [busy, setBusy] = useState(false);
  const [dragging, setDragging] = useState(false);
  const dragDepth = useRef(0);
  const fileInput = useRef<HTMLInputElement>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [sig, setSig] = useState<string | null>(null);

  const enc = new TextEncoder();
  const buyQuote = useMemo(() => {
    if (!initialBuy.trim()) return null;
    try {
      const l = parseUnits(initialBuy, 9);
      if (l <= 0n) return null;
      return quoteBuy(0n, 0n, l, 100);
    } catch {
      return "invalid" as const;
    }
  }, [initialBuy]);

  const onFile = (f: File | null) => {
    setError(null);
    if (!f) return;
    if (!["image/png", "image/jpeg", "image/gif", "image/webp"].includes(f.type)) return setError("Image must be PNG, JPEG, GIF or WebP.");
    if (f.size > MAX_IMAGE) return setError("Image must be at most 1 MB.");
    setFile(f);
    setPreview((old) => {
      if (old) URL.revokeObjectURL(old);
      return URL.createObjectURL(f);
    });
  };
  const clearFile = () => {
    setFile(null);
    setPreview((old) => {
      if (old) URL.revokeObjectURL(old);
      return null;
    });
    if (fileInput.current) fileInput.current.value = "";
  };

  // paste an image anywhere on the page
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      const f = Array.from(e.clipboardData?.files ?? []).find((x) => x.type.startsWith("image/"));
      if (f) {
        e.preventDefault();
        onFile(f);
      }
    };
    window.addEventListener("paste", onPaste);
    return () => window.removeEventListener("paste", onPaste);
  }, []);

  const dropProps = {
    onDragEnter: (e: React.DragEvent) => {
      if (!e.dataTransfer.types.includes("Files")) return;
      e.preventDefault();
      dragDepth.current++;
      setDragging(true);
    },
    onDragOver: (e: React.DragEvent) => {
      if (!e.dataTransfer.types.includes("Files")) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = "copy";
    },
    onDragLeave: () => {
      dragDepth.current = Math.max(0, dragDepth.current - 1);
      if (dragDepth.current === 0) setDragging(false);
    },
    onDrop: (e: React.DragEvent) => {
      e.preventDefault();
      dragDepth.current = 0;
      setDragging(false);
      onFile(e.dataTransfer.files?.[0] ?? null);
    },
  };

  const valid =
    name.trim().length > 0 &&
    enc.encode(name.trim()).length <= NAME_MAX &&
    symbol.trim().length > 0 &&
    enc.encode(symbol.trim()).length <= SYMBOL_MAX &&
    buyQuote !== "invalid";

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSig(null);
    if (!wallet.publicKey) return setVisible(true);
    if (!cfg.programPk) return setError("PROGRAM_ID is not configured.");
    setBusy(true);
    try {
      let image: string | undefined;
      if (file) {
        setStatus("Uploading image…");
        image = (await api.upload(file)).url;
      }
      setStatus("Storing metadata…");
      const socials: Record<string, string> = {};
      if (website) socials.website = website;
      if (twitter) socials.twitter = twitter;
      if (telegram) socials.telegram = telegram;
      const { uri } = await api.meta({ name: name.trim(), symbol: symbol.trim(), description, image, socials });
      const mint = Keypair.generate();
      const { tx, signers } = await createTokenTx({
        connection,
        programId: cfg.programPk,
        creator: wallet.publicKey,
        mint,
        name: name.trim(),
        symbol: symbol.trim(),
        uri,
        initialBuyLamports: buyQuote && buyQuote !== "invalid" ? buyQuote.eff : undefined,
        slippageBps: 100,
      });
      const s = await sendAndConfirm(connection, wallet, tx, signers, setStatus);
      setSig(s);
      setStatus("Created!");
      setTimeout(() => navigate(`/t/${mint.publicKey.toBase58()}`), 800);
    } catch (err) {
      setError((err as Error).message);
      setStatus(null);
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
    <Container className="grid gap-8 pb-14 pt-14 lg:grid-cols-[1.2fr_1fr]">
      <div>
        <div className="eyebrow-on">▸ Launch</div>
        <h1 className="display mt-6 text-[50px] text-on sm:text-[72px]">
          Launch a token. <span className="text-hl">Pay nothing.</span>
        </h1>
      </div>
      <p className="self-end text-[18px] leading-relaxed text-on-2">
        One transaction makes a Token-2022 mint with its metadata on the mint, hands the mint authority to a proven curve, and opens
        trading. No creation fee, no trading fee, no admin instruction.
      </p>
    </Container>
    <Sheet>
    <div className="grid gap-12 lg:grid-cols-[1fr_340px]">
      <form onSubmit={submit} className="card space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-display text-xl font-semibold">Your token</h2>
          <span className="inline-flex items-center gap-1.5 text-xs font-medium text-ok before:inline-block before:h-1.5 before:w-1.5 before:rounded-full before:bg-ok">0% fee · no creation fee</span>
        </div>

        <div className="grid gap-4 sm:grid-cols-[1fr_160px]">
          <div>
            <label className="label" htmlFor="name">
              Name
            </label>
            <input id="name" className="input" value={name} maxLength={NAME_MAX} onChange={(e) => setName(e.target.value)} placeholder="Lean Coin" />
          </div>
          <div>
            <label className="label" htmlFor="symbol">
              Symbol
            </label>
            <input
              id="symbol"
              className="input uppercase"
              value={symbol}
              maxLength={SYMBOL_MAX}
              onChange={(e) => setSymbol(e.target.value.toUpperCase())}
              placeholder="LEAN"
            />
          </div>
        </div>

        <div>
          <label className="label" htmlFor="desc">
            Description
          </label>
          <textarea
            id="desc"
            className="input min-h-24"
            value={description}
            maxLength={1000}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="What is it?"
          />
        </div>

        <div>
          <span className="label">Image</span>
          <div
            {...dropProps}
            role="button"
            tabIndex={0}
            onClick={() => fileInput.current?.click()}
            onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && (e.preventDefault(), fileInput.current?.click())}
            className={`relative flex cursor-pointer items-center gap-5 rounded-[14px] border-2 border-dashed p-4 outline-none transition focus-visible:border-accent ${
              dragging ? "border-accent bg-panel-2" : "border-panel-3 bg-panel hover:border-accent/60 hover:bg-panel-2"
            }`}
          >
            {preview ? (
              <img src={preview} alt="" className="h-20 w-20 shrink-0 rounded-[12px] object-cover" />
            ) : (
              <div className={`flex h-20 w-20 shrink-0 items-center justify-center rounded-[12px] bg-sheet transition ${dragging ? "text-accent" : "text-muted"}`}>
                <svg viewBox="0 0 24 24" className="h-8 w-8" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                  <path d="M12 16V4m0 0-4 4m4-4 4 4" />
                  <path d="M4 15v3a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-3" />
                </svg>
              </div>
            )}
            <div className="min-w-0 flex-1">
              {file ? (
                <>
                  <div className="truncate text-sm font-medium text-ink">{file.name}</div>
                  <div className="mt-0.5 font-mono text-xs text-muted">
                    {(file.size / 1024).toFixed(0)} KB · click or drop to replace
                  </div>
                </>
              ) : (
                <>
                  <div className="text-sm font-medium text-ink">{dragging ? "Drop it here" : "Drag & drop an image, or click to browse"}</div>
                  <div className="mt-0.5 text-xs text-muted">PNG, JPEG, GIF or WebP · up to 1 MB · you can also paste it</div>
                </>
              )}
            </div>
            {file && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  clearFile();
                }}
                className="shrink-0 rounded-full px-3 py-1.5 text-xs text-muted transition hover:bg-sheet hover:text-danger"
                aria-label="Remove image"
              >
                Remove
              </button>
            )}
            <input
              ref={fileInput}
              type="file"
              accept="image/png,image/jpeg,image/gif,image/webp"
              className="hidden"
              onChange={(e) => onFile(e.target.files?.[0] ?? null)}
            />
          </div>
        </div>

        <details className="border-t border-line pt-4">
          <summary className="cursor-pointer text-sm text-muted">Socials (optional)</summary>
          <div className="mt-3 grid gap-3 sm:grid-cols-3">
            <input className="input" placeholder="https://website" value={website} onChange={(e) => setWebsite(e.target.value)} />
            <input className="input" placeholder="https://x.com/…" value={twitter} onChange={(e) => setTwitter(e.target.value)} />
            <input className="input" placeholder="https://t.me/…" value={telegram} onChange={(e) => setTelegram(e.target.value)} />
          </div>
        </details>

        <div>
          <label className="label" htmlFor="buy">
            Initial buy (optional, SOL)
          </label>
          <input id="buy" className="input" inputMode="decimal" placeholder="0.0" value={initialBuy} onChange={(e) => setInitialBuy(e.target.value)} />
          <p className="mt-1.5 text-xs text-muted">
            {buyQuote === "invalid"
              ? "Invalid amount."
              : buyQuote
                ? `You'd receive ~${formatTokens(buyQuote.out, 0)} tokens (min ${formatTokens(buyQuote.minOut, 0)} at 1% slippage)${buyQuote.clamped ? ` — capped at ${Number(TARGET) / 1e9} SOL` : ""}.`
                : "Be the first buyer in the same transaction, so nobody can front-run you."}
          </p>
        </div>

        <ul className="space-y-1 border-l-2 border-line pl-3 text-xs text-muted">
          <li>• Token-2022 mint, 6 decimals, metadata on the mint, made immutable.</li>
          <li>• The curve becomes the only mint authority; no freeze authority.</li>
          <li>• At 85 SOL anyone can migrate it to a 0%-fee Lean AMM pool; the LP is burned.</li>
        </ul>

        {error && <div className="border-l-2 border-danger pl-3 text-sm text-danger">{error}</div>}
        {sig && (
          <a className="block text-sm text-accent hover:underline" href={explorerTx(sig, cfg.cluster)} target="_blank" rel="noreferrer">
            View transaction ↗
          </a>
        )}

        <button type="submit" className="btn-primary w-full py-3 text-base" disabled={busy || !valid}>
          {busy ? (
            <>
              <Spinner /> {status}
            </>
          ) : wallet.publicKey ? (
            "Create token"
          ) : (
            "Connect wallet"
          )}
        </button>
      </form>

      <aside className="card h-fit lg:sticky lg:top-24">
        <div className="label">Preview</div>
        <div className="mt-2 flex items-center gap-3">
          {preview ? (
            <img src={preview} alt="" className="h-16 w-16 rounded-[12px] object-cover" />
          ) : (
            <div className="h-16 w-16 rounded-[12px] bg-panel" />
          )}
          <div className="min-w-0">
            <div className="truncate font-semibold">{name || "Token name"}</div>
            <div className="text-xs text-muted">${symbol || "SYMBOL"}</div>
          </div>
        </div>
        <p className="mt-3 line-clamp-4 text-sm text-muted">{description || "Description"}</p>
        <div className="mt-4 space-y-1 text-xs text-muted">
          <div className="flex justify-between">
            <span>Creation fee</span>
            <span className="text-accent">0 SOL</span>
          </div>
          <div className="flex justify-between">
            <span>Trading fee</span>
            <span className="text-accent">0%</span>
          </div>
          <div className="flex justify-between">
            <span>Network rent (mint + curve)</span>
            <span>~0.005 SOL</span>
          </div>
        </div>
      </aside>
    </div>
    </Sheet>
    </>
  );
}
