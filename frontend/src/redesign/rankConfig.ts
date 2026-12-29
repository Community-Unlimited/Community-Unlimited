/**
 * Centralized Member Rank ladder & theme styling.
 *
 * Progression (low -> high): Nothing -> Green -> White -> Gold -> Black.
 * Everyone starts at Green on registration; promotions are admin-only.
 *
 * To change the rank color scheme or labels later, edit `RANK_META` below —
 * every badge, filter chip, ladder card, and stepper reads from this table.
 */

import type { MemberRank } from "../api/types";

export const MEMBER_RANKS: readonly MemberRank[] = [
  "none",
  "green",
  "white",
  "gold",
  "black",
] as const;

export const DEFAULT_MEMBER_RANK: MemberRank = "green";

export interface RankMeta {
  value: MemberRank;
  label: string;
  order: number;
  subtitle: string;
  badgeClass: string;
  dotClass: string;
  activeCardClass: string;
}

export const RANK_META: Record<MemberRank, RankMeta> = {
  none: {
    value: "none",
    label: "Nothing",
    order: 0,
    subtitle: "Unranked",
    badgeClass:
      "border border-dashed border-[#b9c8c9] bg-[#f1f4f4] text-[#5c7273]",
    dotClass: "border border-[#90a4a6] bg-transparent",
    activeCardClass: "border-[#7d9799] bg-[#eef3f3]",
  },
  green: {
    value: "green",
    label: "Green",
    order: 1,
    subtitle: "Starting rank",
    badgeClass: "border border-[#9fd8bc] bg-[#e6f6ee] text-[#116b41]",
    dotClass: "bg-[#17804f]",
    activeCardClass: "border-[#54b888] bg-[#e9f8f0]",
  },
  white: {
    value: "white",
    label: "White",
    order: 2,
    subtitle: "Tier 2",
    badgeClass: "border border-[#b7c7c8] bg-white text-[#233a3c] shadow-2xs",
    dotClass: "border border-[#8ca1a3] bg-[#f8fafa]",
    activeCardClass: "border-[#6b878a] bg-[#f7fafa]",
  },
  gold: {
    value: "gold",
    label: "Gold",
    order: 3,
    subtitle: "Tier 3",
    badgeClass: "border border-[#e6bf52] bg-[#fef4d6] text-[#855a00]",
    dotClass: "bg-[#d49b00]",
    activeCardClass: "border-[#d49b00] bg-[#fff8e3]",
  },
  black: {
    value: "black",
    label: "Black",
    order: 4,
    subtitle: "Top rank",
    badgeClass: "border border-[#162021] bg-[#162021] text-white",
    dotClass: "border border-white/60 bg-white",
    activeCardClass: "border-[#162021] bg-[#edf2f2]",
  },
};

export function normalizeRank(rank?: string | null): MemberRank {
  if (
    rank === "none" ||
    rank === "green" ||
    rank === "white" ||
    rank === "gold" ||
    rank === "black"
  ) {
    return rank;
  }
  return DEFAULT_MEMBER_RANK;
}

export function getRankMeta(rank?: string | null): RankMeta {
  return RANK_META[normalizeRank(rank)];
}

export function getNextRank(rank?: string | null): MemberRank | null {
  const idx = MEMBER_RANKS.indexOf(normalizeRank(rank));
  if (idx < 0 || idx >= MEMBER_RANKS.length - 1) return null;
  return MEMBER_RANKS[idx + 1];
}

export function compareRanks(
  a?: string | null,
  b?: string | null,
): number {
  return getRankMeta(a).order - getRankMeta(b).order;
}
