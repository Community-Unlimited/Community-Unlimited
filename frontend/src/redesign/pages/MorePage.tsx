/**
 * Mobile "More" navigation hub (/kopinity/more) matching the HTML prototype.
 */

import { useNavigate } from "react-router-dom";
import { OpsIcon, type OpsIconName } from "../icons";
import { PageHead, SurfaceCard } from "../primitives";

const MORE_ITEMS: {
  path: string;
  label: string;
  subtitle: string;
  icon: OpsIconName;
}[] = [
  {
    path: "/kopinity/feedback",
    label: "Feedback & Analytics",
    subtitle: "Survey summaries, responses, and shareable QR links",
    icon: "chart",
  },
  {
    path: "/kopinity/whatsapp",
    label: "Communications",
    subtitle: "WhatsApp bridge, recipient review, and contact logs",
    icon: "chat",
  },
  {
    path: "/kopinity/deployment",
    label: "Deployment & Assets",
    subtitle: "Site readiness, volunteer coverage, and blockers",
    icon: "building",
  },
  {
    path: "/kopinity/reports",
    label: "Reports",
    subtitle: "Authorized CSV exports with privacy defaults",
    icon: "file",
  },
  {
    path: "/kopinity/admin/users",
    label: "Users & Permissions",
    subtitle: "Staff accounts and server-enforced roles",
    icon: "shield",
  },
  {
    path: "/kopinity/admin/audit",
    label: "Audit Logs",
    subtitle: "Immutable history of approvals and edits",
    icon: "clock",
  },
  {
    path: "/kopinity/admin/settings",
    label: "Administration & Settings",
    subtitle: "Programme rules, public links, and UI version",
    icon: "settings",
  },
];

export function MorePage({ onUseClassic }: { onUseClassic: () => void }) {
  const navigate = useNavigate();

  return (
    <div className="grid gap-4">
      <PageHead title="More" subtitle="Kopinity workspace modules" />

      <SurfaceCard className="!py-1">
        {MORE_ITEMS.map((item) => (
          <button
            key={item.path}
            type="button"
            onClick={() => navigate(item.path)}
            className="flex min-h-[60px] w-full items-center gap-3 border-t border-ops-line py-2.5 text-left transition first:border-t-0 hover:bg-ops-page/60"
          >
            <span className="grid size-9 shrink-0 place-items-center rounded-[10px] bg-[#e7f2f1] text-ops-accent">
              <OpsIcon name={item.icon} className="size-[19px]" />
            </span>
            <span className="min-w-0 flex-1">
              <strong className="block text-[15px] font-semibold text-ops-ink">
                {item.label}
              </strong>
              <span className="block text-xs text-ops-muted">
                {item.subtitle}
              </span>
            </span>
            <span
              aria-hidden="true"
              className="text-xl leading-none text-ops-muted"
            >
              ›
            </span>
          </button>
        ))}
      </SurfaceCard>

      <SurfaceCard>
        <button
          type="button"
          onClick={onUseClassic}
          className="flex min-h-[48px] w-full items-center justify-between gap-3 text-left"
        >
          <div>
            <p className="text-sm font-semibold text-ops-ink">
              Switch to Classic CU-OS UI
            </p>
            <p className="text-xs text-ops-muted">
              Revert immediately to the previous admin layout
            </p>
          </div>
          <span className="text-base font-bold text-ops-accent">↺</span>
        </button>
      </SurfaceCard>
    </div>
  );
}
