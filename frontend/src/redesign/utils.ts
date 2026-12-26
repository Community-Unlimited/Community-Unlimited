/**
 * Shared pure formatting, date (Singapore time), CSV, and toast context utilities
 * kept separate from JSX component files for Vite Fast Refresh compatibility.
 */

import { createContext, useContext } from "react";

export const opsInputClass =
  "w-full min-h-[44px] rounded-[10px] border border-ops-line bg-ops-panel px-3 py-2 text-[15px] text-ops-ink placeholder:text-ops-muted/80 focus:border-ops-accent focus:outline-none";

export function formatCuId(id: number): string {
  return `CU-${String(id).padStart(4, "0")}`;
}

export function getInitials(name: string | null | undefined): string {
  const parts = (name ?? "").trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "CU";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
}

export function formatSgtDateTime(iso: string | null | undefined): string {
  if (!iso) return "—";
  return new Date(iso).toLocaleString("en-SG", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "Asia/Singapore",
  });
}

export function formatSgtShortDate(iso: string | null | undefined): string {
  if (!iso) return "—";
  return new Date(iso).toLocaleDateString("en-SG", {
    day: "numeric",
    month: "short",
    timeZone: "Asia/Singapore",
  });
}

export function formatSgtTimeRange(startIso: string, endIso: string): string {
  const fmt = (iso: string) =>
    new Date(iso).toLocaleTimeString("en-SG", {
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
      timeZone: "Asia/Singapore",
    });
  return `${fmt(startIso)}–${fmt(endIso)}`;
}

export function toSgtDateKey(iso: string): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Singapore",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date(iso));
  const map = Object.fromEntries(parts.map((p) => [p.type, p.value]));
  return `${map.year}-${map.month}-${map.day}`;
}

export function toSgtInputValue(iso: string): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Singapore",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(new Date(iso));
  const map = Object.fromEntries(parts.map((p) => [p.type, p.value]));
  return `${map.year}-${map.month}-${map.day}T${map.hour}:${map.minute}`;
}

export function csvCell(
  value: string | number | boolean | null | undefined,
): string {
  const str = String(value ?? "");
  const safe = typeof value === "string" && /^(?:[\t\r\n]|\s*[=+\-@])/.test(str)
    ? `'${str}`
    : str;
  return `"${safe.replaceAll('"', '""')}"`;
}

export function triggerCsvDownload(filename: string, lines: string[]): void {
  const blob = new Blob(["\uFEFF", lines.join("\r\n")], {
    type: "text/csv;charset=utf-8;",
  });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export interface ToastContextValue {
  announce: (message: string, tone?: "default" | "danger") => void;
}

export const ToastContext = createContext<ToastContextValue>({
  announce: () => {},
});

export function useToast() {
  return useContext(ToastContext);
}
