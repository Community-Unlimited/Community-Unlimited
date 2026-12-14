/**
 * Fitness event workspace — placeholder tab until the Fitness event launches.
 */

import { Link } from "react-router-dom";
import { DumbbellIcon } from "../components/icons";
import { EmeraldBand, PageContent } from "../components/ui";

export default function FitnessEvent() {
  return (
    <>
      <EmeraldBand>
        <div className="flex flex-col gap-3 rounded-2xl border border-white/10 bg-[#032623]/70 p-4 sm:flex-row sm:items-center sm:justify-between sm:p-5">
          <div className="min-w-0">
            <p className="text-[11px] font-bold uppercase tracking-[0.09em] text-cu-teal-edge">
              Fitness · by Community Unlimited
            </p>
            <h1 className="mt-1 text-xl font-bold leading-snug tracking-[-0.015em] text-white sm:text-2xl">
              Fitness Event
            </h1>
          </div>

          <span className="inline-flex shrink-0 self-start items-center gap-1.5 rounded-full border border-amber-300/40 bg-amber-400/15 px-3.5 py-1.5 text-xs font-bold text-amber-200 sm:self-auto">
            <span aria-hidden="true" className="size-2 rounded-full bg-amber-300" />
            Coming soon
          </span>
        </div>
      </EmeraldBand>

      <PageContent>
        <section
          aria-label="Fitness event status"
          className="mx-auto my-4 w-full max-w-xl rounded-2xl border border-cu-border bg-cu-surface px-6 py-12 text-center shadow-[0_1px_3px_rgba(31,42,46,0.06)] sm:my-8 sm:px-10 sm:py-16"
        >
          <div className="mx-auto flex size-16 items-center justify-center rounded-2xl bg-cu-teal-tint text-cu-teal-ink">
            <DumbbellIcon className="size-8" />
          </div>

          <span className="mt-6 inline-flex items-center gap-1.5 rounded-full border border-cu-amber/30 bg-cu-amber-tint px-3.5 py-1 text-cu-caption font-bold text-cu-amber">
            <span aria-hidden="true" className="size-2 rounded-full bg-cu-amber" />
            Coming soon
          </span>

          <h2 className="mt-4 text-cu-h2 font-bold leading-tight tracking-[-0.015em] text-cu-ink">
            Coming soon
          </h2>
          <p className="mt-2 text-cu-body leading-relaxed text-cu-body-text">
            Fitness by Community Unlimited has nothing in it for now. Check back
            once this event opens.
          </p>

          <div className="mt-8 flex flex-wrap items-center justify-center gap-3">
            <Link
              to="/"
              className="tap-target inline-flex items-center justify-center rounded-xl border border-cu-border-strong bg-cu-mist px-5 py-2.5 text-cu-body font-semibold text-cu-teal-ink transition hover:border-cu-teal-edge hover:bg-cu-teal-tint"
            >
              Back to all events
            </Link>
            <Link
              to="/kopinity"
              className="tap-target inline-flex items-center justify-center rounded-xl bg-cu-teal-ink px-5 py-2.5 text-cu-body font-semibold text-white transition hover:brightness-110"
            >
              Open Kopinity
            </Link>
          </div>
        </section>
      </PageContent>
    </>
  );
}
