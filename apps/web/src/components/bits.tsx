import { Link } from "react-router-dom";
import type { TokenRow } from "../api";
import { fmtNum, fmtUsd, timeAgo, useSolUsd } from "../hooks";

export function ProgressBar({ value, label = true }: { value: number; label?: boolean }) {
  const pct = Math.max(0, Math.min(1, value)) * 100;
  return (
    <div>
      <div className="pixel-bar h-2.5 w-full text-panel-3">
        <div className="pixel-bar h-full text-accent transition-all" style={{ width: `${pct}%` }} />
      </div>
      {label && (
        <div className="mt-1.5 flex justify-between font-pixel text-[10px] uppercase text-muted">
          <span>{pct.toFixed(1)}% to 85 SOL</span>
        </div>
      )}
    </div>
  );
}

export function TokenImage({ src, alt, className = "" }: { src: string | null | undefined; alt: string; className?: string }) {
  if (!src) {
    return (
      <div className={`flex items-center justify-center bg-panel-3 font-pixel text-ink-2 ${className}`}>
        {alt.slice(0, 2).toUpperCase()}
      </div>
    );
  }
  return <img src={src} alt={alt} loading="lazy" className={`object-cover ${className}`} />;
}

export function StatusBadge({ status }: { status: TokenRow["status"] }) {
  const styles: Record<string, string> = {
    trading: "text-ok before:bg-ok bg-ok/10",
    complete: "text-warn before:bg-warn bg-warn/10",
    migrated: "text-accent before:bg-accent bg-accent/10",
  };
  const text: Record<string, string> = { trading: "Bonding", complete: "Ready to migrate", migrated: "On Lean AMM" };
  return <span className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 py-1 text-xs font-medium before:inline-block before:h-1.5 before:w-1.5 before:rounded-full ${styles[status]}`}>{text[status]}</span>;
}

export function TokenCard({ t, flash }: { t: TokenRow; flash?: boolean }) {
  const solUsd = useSolUsd();
  return (
    <Link
      to={`/t/${t.mint}`}
      className={`group flex gap-4 rounded-[var(--radius-lg)] bg-sheet p-4 shadow-(--card-shadow) transition duration-200 hover:-translate-y-0.5 hover:shadow-[0_0_0_1px_var(--accent),0_12px_28px_-16px_rgba(0,2,253,0.35)] ${flash ? "bg-panel-2" : ""}`}
    >
      <TokenImage src={t.image} alt={t.symbol || t.name || "?"} className="h-20 w-20 shrink-0 rounded-[var(--radius-md)] transition group-hover:scale-[1.03]" />
      <div className="min-w-0 flex-1">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <div className="truncate font-display text-[17px] font-semibold">{t.name || "Unnamed"}</div>
            <div className="font-mono text-xs text-muted">${t.symbol || "???"}</div>
          </div>
          <StatusBadge status={t.status} />
        </div>
        {t.description && <p className="mt-1 line-clamp-2 text-xs text-muted">{t.description}</p>}
        <div className="mt-2 flex items-center justify-between text-xs">
          <span>
            <span className="text-muted">mcap </span>
            <span className="font-mono text-ink">{solUsd ? fmtUsd(t.mcap_sol * solUsd) : `${fmtNum(t.mcap_sol)} SOL`}</span>
          </span>
          <span className="text-muted">{timeAgo(t.created_at)}</span>
        </div>
        <div className="mt-2">
          <ProgressBar value={t.progress} label={false} />
        </div>
      </div>
    </Link>
  );
}

export function Spinner() {
  return <span className="inline-block h-4 w-4 animate-spin rounded-full border-2 border-current border-r-transparent" />;
}
