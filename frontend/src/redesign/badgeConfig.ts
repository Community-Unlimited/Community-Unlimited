/**
 * Centralized KOPINITY Recognition Cup badge configuration.
 *
 * Default badge: White — Community Cup ("white").
 * Operational progression: White -> Emerald Green -> Gold -> Platinum -> Black.
 * Honorary recognition (outside the operational hierarchy): Royal Purple ("purple").
 *
 * Colours signify responsibility, not superiority.
 * Edit `BADGE_META` below to adjust shades or labels globally.
 */

import type { MemberBadge } from "../api/types";

export const MEMBER_BADGES: readonly MemberBadge[] = [
  "white",
  "green",
  "gold",
  "platinum",
  "black",
  "purple",
] as const;

export const OPERATIONAL_BADGES: readonly MemberBadge[] = [
  "white",
  "green",
  "gold",
  "platinum",
  "black",
] as const;

export const DEFAULT_MEMBER_BADGE: MemberBadge = "white";

export interface BadgeMeta {
  value: MemberBadge;
  label: string;
  shortLabel: string;
  order: number;
  honorary?: boolean;
  description: string;
  /** Rounded square tile background & border matching the Recognition Cup chart */
  tileClass: string;
  /** Stroke colour of the steaming kopi cup SVG inside the tile */
  cupColorClass: string;
  /** Inline pill styling (used in tables, headers, and cards) */
  pillClass: string;
  /** Selected state styling on filter cards & picker */
  activeCardClass: string;
}

export const BADGE_META: Record<MemberBadge, BadgeMeta> = {
  white: {
    value: "white",
    label: "White — Community Cup",
    shortLabel: "White",
    order: 0,
    description: "General participants and guests.",
    tileClass: "bg-white border border-[#dce3e8]",
    cupColorClass: "text-[#6b7680]",
    pillClass: "border border-[#cfd9dc] bg-white text-[#233a3c] shadow-2xs",
    activeCardClass: "border-[#6b878a] bg-[#f7fafa]",
  },
  green: {
    value: "green",
    label: "Emerald Green",
    shortLabel: "Emerald Green",
    order: 1,
    description: "Kopi Corner leadership within a precinct.",
    tileClass: "bg-[#008749] border border-[#00743e]",
    cupColorClass: "text-white",
    pillClass: "border border-[#8fd4b2] bg-[#e6f6ee] text-[#0b663b]",
    activeCardClass: "border-[#008749] bg-[#e9f8f0]",
  },
  gold: {
    value: "gold",
    label: "Gold",
    shortLabel: "Gold",
    order: 2,
    description: "Multiple precincts or zone leadership.",
    tileClass: "bg-[#c89b24] border border-[#b3891b]",
    cupColorClass: "text-white",
    pillClass: "border border-[#e6c45a] bg-[#fef5d8] text-[#835800]",
    activeCardClass: "border-[#c89b24] bg-[#fff8e2]",
  },
  platinum: {
    value: "platinum",
    label: "Platinum",
    shortLabel: "Platinum",
    order: 3,
    description: "Event leadership and multi-zone coordination.",
    tileClass: "bg-[#a9b2bc] border border-[#949fa9]",
    cupColorClass: "text-white",
    pillClass: "border border-[#b8c2cc] bg-[#eef2f6] text-[#3a4854]",
    activeCardClass: "border-[#8b98a6] bg-[#f0f4f7]",
  },
  black: {
    value: "black",
    label: "Black",
    shortLabel: "Black",
    order: 4,
    description: "Master volunteers — constituency-level leadership.",
    tileClass: "bg-[#15171a] border border-[#15171a]",
    cupColorClass: "text-white",
    pillClass: "border border-[#15171a] bg-[#15171a] text-white",
    activeCardClass: "border-[#15171a] bg-[#eceff0]",
  },
  purple: {
    value: "purple",
    label: "Royal Purple",
    shortLabel: "Royal Purple",
    order: 5,
    honorary: true,
    description:
      "VVIPs — honorary recognition, outside the operational hierarchy.",
    tileClass: "bg-[#6a3d9a] border border-[#593184]",
    cupColorClass: "text-white",
    pillClass: "border border-[#c7a9e6] bg-[#f3ebfc] text-[#552c82]",
    activeCardClass: "border-[#6a3d9a] bg-[#f5eefc]",
  },
};

export function normalizeBadge(badge?: string | null): MemberBadge {
  if (
    badge === "white" ||
    badge === "green" ||
    badge === "gold" ||
    badge === "platinum" ||
    badge === "black" ||
    badge === "purple"
  ) {
    return badge;
  }
  return DEFAULT_MEMBER_BADGE;
}

export function getBadgeMeta(badge?: string | null): BadgeMeta {
  return BADGE_META[normalizeBadge(badge)];
}

/**
 * Next badge along the operational responsibility ladder:
 * White -> Emerald Green -> Gold -> Platinum -> Black.
 * Royal Purple is honorary (outside operational progression) so it has no next step.
 */
export function getNextOperationalBadge(
  badge?: string | null,
): MemberBadge | null {
  const normalized = normalizeBadge(badge);
  const idx = OPERATIONAL_BADGES.indexOf(normalized);
  if (idx < 0 || idx >= OPERATIONAL_BADGES.length - 1) return null;
  return OPERATIONAL_BADGES[idx + 1];
}

export function compareBadges(
  a?: string | null,
  b?: string | null,
): number {
  return getBadgeMeta(a).order - getBadgeMeta(b).order;
}
