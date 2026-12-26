/**
 * Shared responsive UI primitives for the CU-OS Administrator Redesign.
 *
 * Uses the mobile prototype's calm visual language (dark teal #073b3a chrome,
 * #087f7b primary accent, #f3f6f6 workspace, crisp #ffffff 14px cards,
 * >=44px tap targets) and adapts fluidly to tablet and desktop layouts.
 */

import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { OpsIcon, type OpsIconName } from "./icons";
import { ToastContext } from "./utils";

/* -------------------------------------------------------------------------
 * Toast host
 * ---------------------------------------------------------------------- */

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toast, setToast] = useState<{
    message: string;
    tone: "default" | "danger";
  } | null>(null);
  const timerRef = useRef<number | null>(null);

  const announce = useCallback(
    (message: string, tone: "default" | "danger" = "default") => {
      setToast({ message, tone });
      if (timerRef.current !== null) window.clearTimeout(timerRef.current);
      timerRef.current = window.setTimeout(() => setToast(null), 3200);
    },
    [],
  );

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    };
  }, []);

  return (
    <ToastContext.Provider value={{ announce }}>
      {children}
      {toast && (
        <div
          role={toast.tone === "danger" ? "alert" : "status"}
          aria-live="polite"
          className={`fixed left-1/2 z-50 w-[min(calc(100%-24px),440px)] -translate-x-1/2 rounded-[10px] px-4 py-3 text-sm font-medium text-white shadow-[0_10px_28px_rgba(7,59,58,0.28)] bottom-[calc(76px+env(safe-area-inset-bottom))] md:bottom-6 ${
            toast.tone === "danger" ? "bg-ops-danger" : "bg-ops-brand"
          }`}
        >
          {toast.message}
        </div>
      )}
    </ToastContext.Provider>
  );
}

/* -------------------------------------------------------------------------
 * Semantic badges, buttons, progress bars
 * ---------------------------------------------------------------------- */

export type ChipTone = "neutral" | "red" | "amber" | "green" | "teal";

const CHIP_STYLES: Record<ChipTone, string> = {
  neutral: "bg-[#ecf1f1] text-ops-muted",
  red: "bg-ops-danger-bg text-ops-danger",
  amber: "bg-ops-warn-bg text-ops-warn",
  green: "bg-ops-success-bg text-ops-success",
  teal: "bg-[#dff3f1] text-[#095b58]",
};

export function Chip({
  children,
  tone = "neutral",
  className = "",
}: {
  children: ReactNode;
  tone?: ChipTone;
  className?: string;
}) {
  return (
    <span
      className={`inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full px-2.5 py-1 text-[11px] font-semibold leading-tight ${CHIP_STYLES[tone]} ${className}`}
    >
      {children}
    </span>
  );
}

export type OpsButtonVariant = "primary" | "secondary" | "quiet" | "danger";

export function OpsButton({
  variant = "primary",
  className = "",
  type = "button",
  ...props
}: React.ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: OpsButtonVariant;
}) {
  const styles: Record<OpsButtonVariant, string> = {
    primary:
      "bg-ops-accent text-white hover:bg-[#066d6a] border border-transparent shadow-2xs",
    secondary:
      "border border-ops-line bg-ops-panel text-ops-brand hover:border-ops-accent/60 hover:bg-[#f7fbfa]",
    quiet:
      "border border-transparent bg-transparent text-ops-accent hover:bg-ops-accent-soft/60 px-2.5",
    danger:
      "bg-ops-danger text-white hover:bg-[#961c13] border border-transparent",
  };
  return (
    <button
      type={type}
      className={`inline-flex min-h-[44px] items-center justify-center gap-2 rounded-[10px] px-3.5 py-2 text-sm font-semibold leading-tight transition disabled:cursor-not-allowed disabled:opacity-55 ${styles[variant]} ${className}`}
      {...props}
    />
  );
}

export function ProgressBar({
  percent,
  label,
  tone = "accent",
}: {
  percent: number;
  label?: string;
  tone?: "accent" | "danger" | "success" | "warn";
}) {
  const clamped = Math.max(0, Math.min(100, Math.round(percent)));
  const fill = {
    accent: "bg-ops-accent",
    danger: "bg-ops-danger",
    success: "bg-ops-success",
    warn: "bg-[#c87d00]",
  }[tone];
  return (
    <div
      role="progressbar"
      aria-valuenow={clamped}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-label={label ?? `${clamped}%`}
      className="h-[7px] w-full overflow-hidden rounded-full bg-[#e6ecec]"
    >
      <span
        className={`block h-full rounded-full transition-all duration-200 ${fill}`}
        style={{ width: `${clamped}%` }}
      />
    </div>
  );
}

/* -------------------------------------------------------------------------
 * Layout surfaces & prototype cards
 * ---------------------------------------------------------------------- */

export function SurfaceCard({
  children,
  className = "",
}: {
  children: ReactNode;
  className?: string;
}) {
  return (
    <div
      className={`min-w-0 rounded-[14px] border border-ops-line bg-ops-panel p-4 ${className}`}
    >
      {children}
    </div>
  );
}

export function PageHead({
  title,
  subtitle,
  action,
  backButton,
}: {
  title: string;
  subtitle?: string;
  action?: ReactNode;
  backButton?: ReactNode;
}) {
  return (
    <div className="space-y-1">
      {backButton}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-[22px] font-bold leading-tight tracking-[-0.02em] text-ops-ink sm:text-[24px]">
            {title}
          </h1>
          {subtitle && (
            <p className="mt-0.5 text-[13px] leading-snug text-ops-muted">
              {subtitle}
            </p>
          )}
        </div>
        {action && <div className="shrink-0">{action}</div>}
      </div>
    </div>
  );
}

export function SectionHead({
  title,
  action,
}: {
  title: string;
  action?: ReactNode;
}) {
  return (
    <div className="flex items-center justify-between gap-3">
      <h2 className="text-[17px] font-bold leading-snug tracking-[-0.01em] text-ops-ink sm:text-[18px]">
        {title}
      </h2>
      {action}
    </div>
  );
}

export function MetricTile({
  label,
  value,
  detail,
  danger = false,
  percent,
  onClick,
}: {
  label: string;
  value: string;
  detail: string;
  danger?: boolean;
  percent?: number;
  onClick?: () => void;
}) {
  const content = (
    <>
      <span className="text-[12px] font-medium leading-tight text-ops-muted">
        {label}
      </span>
      <span
        className={`text-[22px] font-bold leading-tight tracking-[-0.04em] tabular-nums sm:text-[26px] ${
          danger ? "text-ops-danger" : "text-ops-ink"
        }`}
      >
        {value}
      </span>
      {percent !== undefined && (
        <ProgressBar
          percent={percent}
          label={label}
          tone={danger ? "danger" : "accent"}
        />
      )}
      <span className="text-[12px] leading-snug text-ops-muted">{detail}</span>
    </>
  );

  const cls =
    "grid min-h-[102px] min-w-0 content-between gap-1.5 rounded-[14px] border border-ops-line bg-ops-panel p-3.5 text-left transition";

  if (onClick) {
    return (
      <button
        type="button"
        onClick={onClick}
        className={`${cls} hover:border-ops-accent hover:shadow-xs`}
      >
        {content}
      </button>
    );
  }
  return <div className={cls}>{content}</div>;
}

export function RowItem({
  icon,
  iconTone = "teal",
  title,
  subtitle,
  right,
  onClick,
}: {
  icon: OpsIconName;
  iconTone?: "teal" | "red" | "amber" | "green";
  title: string;
  subtitle: string;
  right?: ReactNode;
  onClick?: () => void;
}) {
  const iconCls = {
    teal: "bg-[#e7f2f1] text-ops-accent",
    red: "bg-[#fceceb] text-ops-danger",
    amber: "bg-[#fff1df] text-ops-warn",
    green: "bg-ops-success-bg text-ops-success",
  }[iconTone];

  return (
    <div className="flex min-h-[56px] items-center gap-3 border-t border-ops-line py-2.5 first:border-t-0 first:pt-0 last:pb-0">
      <div
        className={`grid size-9 shrink-0 place-items-center rounded-[10px] ${iconCls}`}
      >
        <OpsIcon name={icon} className="size-[19px]" />
      </div>
      <div className="min-w-0 flex-1">
        <h3 className="break-words text-[15px] font-semibold leading-snug text-ops-ink">
          {title}
        </h3>
        <p className="mt-0.5 text-[13px] leading-snug text-ops-muted">
          {subtitle}
        </p>
      </div>
      {right ??
        (onClick ? (
          <button
            type="button"
            onClick={onClick}
            aria-label={`Open ${title}`}
            className="inline-flex min-h-[44px] shrink-0 items-center px-1.5 text-sm font-semibold text-ops-accent hover:underline"
          >
            View ›
          </button>
        ) : null)}
    </div>
  );
}

export function FilterChipBar<T extends string>({
  options,
  value,
  onChange,
  ariaLabel = "Filter",
}: {
  options: { value: T; label: string; count?: number }[];
  value: T;
  onChange: (next: T) => void;
  ariaLabel?: string;
}) {
  return (
    <div
      role="group"
      aria-label={ariaLabel}
      className="flex flex-wrap gap-1.5"
    >
      {options.map((opt) => {
        const selected = opt.value === value;
        return (
          <button
            key={opt.value}
            type="button"
            aria-pressed={selected}
            onClick={() => onChange(opt.value)}
            className={`inline-flex min-h-[40px] items-center gap-1.5 rounded-full border px-3.5 py-1.5 text-[13px] font-semibold transition ${
              selected
                ? "border-[#89c8c3] bg-ops-accent-soft text-[#075f5d]"
                : "border-ops-line bg-ops-panel text-ops-ink hover:border-ops-accent/50"
            }`}
          >
            <span>{opt.label}</span>
            {opt.count !== undefined && (
              <span
                className={`rounded-full px-1.5 py-0.5 text-[11px] tabular-nums ${
                  selected
                    ? "bg-white/80 text-[#075f5d]"
                    : "bg-[#ecf1f1] text-ops-muted"
                }`}
              >
                {opt.count}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}

export function LabelPair({
  label,
  value,
}: {
  label: string;
  value: ReactNode;
}) {
  return (
    <div className="flex items-start justify-between gap-3 border-t border-ops-line py-2 text-[13px] first:border-t-0 first:pt-0 last:pb-0">
      <span className="text-ops-muted">{label}</span>
      <span className="text-right font-semibold text-ops-ink">{value}</span>
    </div>
  );
}

/* -------------------------------------------------------------------------
 * States (Loading, Empty, Error)
 * ---------------------------------------------------------------------- */

export function LoadingSkeleton({ rows = 3 }: { rows?: number }) {
  return (
    <div role="status" aria-label="Loading" className="grid gap-3">
      <div className="grid grid-cols-2 gap-2.5 lg:grid-cols-4">
        {Array.from({ length: 4 }, (_, i) => (
          <div
            key={i}
            className="h-[102px] animate-pulse rounded-[14px] border border-ops-line bg-ops-panel/70"
          />
        ))}
      </div>
      {Array.from({ length: rows }, (_, i) => (
        <div
          key={i}
          className="h-24 animate-pulse rounded-[14px] border border-ops-line bg-ops-panel/70"
        />
      ))}
    </div>
  );
}

export function EmptyState({
  title,
  detail,
  action,
}: {
  title: string;
  detail?: string;
  action?: ReactNode;
}) {
  return (
    <SurfaceCard className="py-8 text-center">
      <p className="text-[15px] font-semibold text-ops-ink">{title}</p>
      {detail && (
        <p className="mx-auto mt-1 max-w-md text-[13px] text-ops-muted">
          {detail}
        </p>
      )}
      {action && <div className="mt-4 flex justify-center">{action}</div>}
    </SurfaceCard>
  );
}

export function ErrorState({
  message,
  onRetry,
}: {
  message: string;
  onRetry?: () => void;
}) {
  return (
    <div
      role="alert"
      className="flex flex-wrap items-center justify-between gap-3 rounded-[14px] border border-ops-danger/30 bg-ops-danger-bg px-4 py-3 text-sm text-ops-danger"
    >
      <p className="font-medium">{message}</p>
      {onRetry && (
        <OpsButton variant="secondary" onClick={onRetry}>
          Retry
        </OpsButton>
      )}
    </div>
  );
}

/* -------------------------------------------------------------------------
 * ResponsiveSheet: Bottom Sheet on mobile (<768px), Side Drawer on desktop
 * ---------------------------------------------------------------------- */

export function ResponsiveSheet({
  open,
  onClose,
  title,
  subtitle,
  children,
  width = "md",
  fullScreenMobile = false,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  children: ReactNode;
  width?: "md" | "lg";
  fullScreenMobile?: boolean;
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const titleId = useId();

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!open || !dialog) return;
    dialog.showModal();
    return () => dialog.close();
  }, [open]);

  const maxW = width === "lg" ? "md:max-w-[600px]" : "md:max-w-[480px]";
  const mobileSize = fullScreenMobile ? "h-dvh" : "max-h-[88dvh] rounded-t-[18px]";

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      className="ops-sheet fixed inset-0 m-0 h-full max-h-none w-full max-w-none bg-transparent p-0 open:flex open:items-end open:justify-center backdrop:bg-[#102f32]/65 backdrop:backdrop-blur-[1px] md:open:items-stretch md:open:justify-end"
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      {open && (
      <div
        className={`flex w-full flex-col overflow-hidden bg-ops-panel shadow-[0_-12px_40px_rgba(16,47,50,0.35)] md:h-full md:max-h-none md:rounded-l-[18px] md:rounded-tr-none ${mobileSize} ${maxW}`}
      >
        <div className="flex items-start justify-between gap-3 border-b border-ops-line px-4 py-3.5 sm:px-5">
          <div className="min-w-0">
            <h2
              id={titleId}
              className="text-[18px] font-bold leading-snug text-ops-ink"
            >
              {title}
            </h2>
            {subtitle && (
              <p className="mt-0.5 text-[13px] text-ops-muted">{subtitle}</p>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close dialog"
            className="grid size-11 shrink-0 place-items-center rounded-full bg-[#eff3f3] text-ops-muted transition hover:bg-[#e1e9e9] hover:text-ops-ink"
          >
            <OpsIcon name="close" className="size-5" />
          </button>
        </div>
        <div className="flex-1 overflow-y-auto px-4 py-4 pb-[calc(20px+env(safe-area-inset-bottom))] sm:px-5">
          {children}
        </div>
      </div>
      )}
    </dialog>
  );
}
