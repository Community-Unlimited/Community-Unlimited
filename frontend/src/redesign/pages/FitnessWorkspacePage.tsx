/**
 * Fitness workspace (/fitness) — isolated placeholder until activated.
 */

import { useNavigate } from "react-router-dom";
import { OpsIcon } from "../icons";
import { Chip, OpsButton, PageHead, SurfaceCard } from "../primitives";

export function FitnessWorkspacePage() {
  const navigate = useNavigate();
  return (
    <div className="grid gap-5">
      <PageHead
        title="Fitness"
        subtitle="Community Unlimited · Upcoming programme workspace"
        action={<Chip tone="amber">Coming soon</Chip>}
      />

      <SurfaceCard className="mx-auto grid max-w-lg justify-items-center gap-3 py-10 text-center">
        <div className="grid size-14 place-items-center rounded-2xl bg-ops-accent-soft text-ops-accent">
          <OpsIcon name="building" className="size-7" />
        </div>
        <h2 className="text-lg font-bold text-ops-ink">
          Fitness workspace is not yet active
        </h2>
        <p className="text-sm text-ops-muted">
          This workspace is isolated from Kopinity records and will open once
          programme pathways and session rules are configured.
        </p>
        <div className="mt-2 flex flex-wrap justify-center gap-2">
          <OpsButton variant="secondary" onClick={() => navigate("/")}>
            All Workspaces
          </OpsButton>
          <OpsButton variant="primary" onClick={() => navigate("/kopinity")}>
            Open Kopinity
          </OpsButton>
        </div>
      </SurfaceCard>
    </div>
  );
}
