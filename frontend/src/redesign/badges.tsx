/**
 * Reusable KOPINITY Recognition Cup badge components.
 * Colours and labels are configured in `./badgeConfig.ts`.
 */

import type { MemberBadge } from "../api/types";
import { BADGE_META, getBadgeMeta, MEMBER_BADGES } from "./badgeConfig";

/** Steaming kopi cup emblem matching the KOPINITY Recognition Cup icon. */
export function RecognitionCupIcon({
  className = "size-4",
}: {
  className?: string;
}) {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.9}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={`shrink-0 ${className}`}
    >
      <path d="M8.5 4.5v2.3M11.5 4.5v2.3M14.5 4.5v2.3" />
      <path d="M5.5 9.5h12v5.2a4.8 4.8 0 0 1-4.8 4.8h-2.4a4.8 4.8 0 0 1-4.8-4.8V9.5Z" />
      <path d="M17.5 11h1.7a2.1 2.1 0 0 1 0 4.2h-1.7" />
    </svg>
  );
}

/** Rounded coloured square tile with the Recognition Cup logo inside. */
export function CupBadgeTile({
  badge,
  size = "md",
  className = "",
}: {
  badge?: string | null;
  size?: "xs" | "sm" | "md" | "lg";
  className?: string;
}) {
  const meta = getBadgeMeta(badge);
  const boxCls = {
    xs: "size-5 rounded-[5px]",
    sm: "size-7 rounded-[8px]",
    md: "size-10 rounded-[11px]",
    lg: "size-12 rounded-[12px]",
  }[size];
  const iconCls = {
    xs: "size-3.5",
    sm: "size-4",
    md: "size-[22px]",
    lg: "size-[26px]",
  }[size];

  return (
    <span
      className={`inline-grid shrink-0 place-items-center ${boxCls} ${meta.tileClass} ${className}`}
    >
      <RecognitionCupIcon className={`${iconCls} ${meta.cupColorClass}`} />
    </span>
  );
}

/** Compact inline badge pill displaying the Recognition Cup tile + badge name. */
export function MemberBadgePill({
  badge,
  size = "sm",
  showFullLabel = false,
  className = "",
}: {
  badge?: string | null;
  size?: "sm" | "md";
  showFullLabel?: boolean;
  className?: string;
}) {
  const meta = getBadgeMeta(badge);
  const sizeCls =
    size === "md"
      ? "py-1 pl-1 pr-3 text-xs gap-2"
      : "py-0.5 pl-0.5 pr-2.5 text-[11px] gap-1.5";

  return (
    <span
      className={`inline-flex shrink-0 items-center whitespace-nowrap rounded-full font-semibold leading-tight ${sizeCls} ${meta.pillClass} ${className}`}
    >
      <CupBadgeTile badge={meta.value} size="xs" className="rounded-full" />
      <span>{showFullLabel ? meta.label : meta.shortLabel}</span>
    </span>
  );
}

/** Interactive 6-badge Recognition Cup selector. */
export function BadgeLadderPicker({
  value,
  onChange,
  disabled = false,
}: {
  value: MemberBadge;
  onChange?: (next: MemberBadge) => void;
  disabled?: boolean;
}) {
  return (
    <div
      role="radiogroup"
      aria-label="KOPINITY Recognition Cup badges"
      className="grid grid-cols-2 gap-2 sm:grid-cols-3"
    >
      {MEMBER_BADGES.map((b) => {
        const meta = BADGE_META[b];
        const selected = value === b;
        const interactive = Boolean(onChange) && !disabled;
        return (
          <button
            key={b}
            type="button"
            role="radio"
            aria-checked={selected}
            disabled={!interactive}
            onClick={() => interactive && onChange?.(b)}
            className={`flex min-h-[64px] items-center gap-2.5 rounded-[12px] border p-2.5 text-left transition ${
              selected
                ? `${meta.activeCardClass} ring-2 ring-ops-accent/40`
                : "border-ops-line bg-ops-panel hover:border-ops-accent/50"
            } ${!interactive ? "cursor-default opacity-80" : ""}`}
          >
            <CupBadgeTile badge={b} size="sm" />
            <div className="min-w-0 flex-1">
              <p className="truncate text-xs font-bold leading-tight text-ops-ink">
                {meta.shortLabel}
              </p>
              <p className="mt-0.5 line-clamp-2 text-[10px] leading-snug text-ops-muted">
                {meta.honorary
                  ? "VVIP · Honorary"
                  : b === "white"
                    ? "Community Cup (Default)"
                    : meta.description}
              </p>
            </div>
          </button>
        );
      })}
    </div>
  );
}
