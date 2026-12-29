/**
 * Reusable Member Rank badge & ladder picker components.
 * Colors and labels are configured in `./rankConfig.ts`.
 */

import type { MemberRank } from "../api/types";
import { getRankMeta, MEMBER_RANKS, RANK_META } from "./rankConfig";

export function RankBadge({
  rank,
  size = "sm",
  className = "",
}: {
  rank?: string | null;
  size?: "sm" | "md";
  className?: string;
}) {
  const meta = getRankMeta(rank);
  const sizeCls =
    size === "md"
      ? "px-3 py-1 text-xs gap-1.5"
      : "px-2.5 py-0.5 text-[11px] gap-1.5";
  const dotSize = size === "md" ? "size-2.5" : "size-2";

  return (
    <span
      className={`inline-flex shrink-0 items-center whitespace-nowrap rounded-full font-semibold leading-tight ${sizeCls} ${meta.badgeClass} ${className}`}
    >
      <span
        aria-hidden="true"
        className={`shrink-0 rounded-full ${dotSize} ${meta.dotClass}`}
      />
      <span>{meta.label}</span>
    </span>
  );
}

export function RankLadderPicker({
  value,
  onChange,
  disabled = false,
}: {
  value: MemberRank;
  onChange?: (next: MemberRank) => void;
  disabled?: boolean;
}) {
  return (
    <div
      role="radiogroup"
      aria-label="Member rank ladder"
      className="grid grid-cols-5 gap-1.5"
    >
      {MEMBER_RANKS.map((r) => {
        const meta = RANK_META[r];
        const selected = value === r;
        const interactive = Boolean(onChange) && !disabled;
        return (
          <button
            key={r}
            type="button"
            role="radio"
            aria-checked={selected}
            disabled={!interactive}
            onClick={() => interactive && onChange?.(r)}
            className={`grid min-h-[58px] content-center justify-items-center gap-1 rounded-[10px] border p-2 text-center transition ${
              selected
                ? `${meta.activeCardClass} ring-2 ring-ops-accent/40`
                : "border-ops-line bg-ops-panel hover:border-ops-accent/50"
            } ${!interactive ? "cursor-default opacity-80" : ""}`}
          >
            <span
              aria-hidden="true"
              className={`size-3 rounded-full ${meta.dotClass}`}
            />
            <span className="text-[11px] font-bold leading-tight text-ops-ink">
              {meta.label}
            </span>
          </button>
        );
      })}
    </div>
  );
}
