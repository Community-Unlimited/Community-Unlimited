/**
 * Post-login Event Hub — entry point for selecting a Community Unlimited event workspace.
 *
 * Shows active events (Kopinity by Community Unlimited) alongside upcoming
 * event workspaces (Fitness — coming soon).
 */

import { Link } from "react-router-dom";
import kopinityLogo from "../assets/kopinity-logo.png";
import { ArrowRightIcon, DumbbellIcon } from "../components/icons";
import { EmeraldBand, PageContent, RosterHeader } from "../components/ui";

export default function EventHub() {
  return (
    <>
      <EmeraldBand>
        <div className="flex flex-col gap-3 rounded-2xl border border-white/10 bg-[#032623]/70 p-4 sm:flex-row sm:items-center sm:justify-between sm:gap-4 sm:p-5">
          <div className="min-w-0 flex-1">
            <p className="text-[11px] font-bold uppercase tracking-[0.09em] text-cu-teal-edge">
              Community Unlimited · Event Workspaces
            </p>
            <h1 className="mt-1 text-xl font-bold leading-snug tracking-[-0.015em] text-white sm:text-2xl">
              Select an Event
            </h1>
            <p className="mt-1 text-sm leading-relaxed text-cu-teal-edge/85 sm:text-cu-body">
              Choose an event below to open its administration console.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-400/35 bg-emerald-500/15 px-3 py-1 text-xs font-bold text-emerald-200">
              <span aria-hidden="true" className="size-2 rounded-full bg-emerald-400" />
              1 active
            </span>
            <span className="inline-flex items-center gap-1.5 rounded-full border border-amber-300/35 bg-amber-400/15 px-3 py-1 text-xs font-bold text-amber-200">
              <span aria-hidden="true" className="size-2 rounded-full bg-amber-300" />
              1 coming soon
            </span>
          </div>
        </div>
      </EmeraldBand>

      <PageContent>
        <RosterHeader title="Events" countLabel="2 workspaces" />

        <section
          aria-label="Community Unlimited events"
          className="grid gap-5 md:grid-cols-2"
        >
          {/* Kopinity — Active Administration Workspace */}
          <Link
            to="/kopinity"
            className="group flex flex-col justify-between rounded-2xl border border-cu-border bg-cu-surface p-6 shadow-[0_2px_8px_rgba(5,53,49,0.06)] transition duration-150 hover:-translate-y-0.5 hover:border-cu-teal-ink hover:shadow-[0_14px_32px_rgba(5,53,49,0.12)] sm:p-7"
          >
            <div>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 rounded-full border border-cu-green/30 bg-cu-green-tint px-3 py-1 text-cu-caption font-bold text-cu-green">
                  <span aria-hidden="true" className="size-2 rounded-full bg-cu-green" />
                  Active
                </span>
                <span className="text-cu-caption font-semibold text-cu-body-text">
                  Administration Console
                </span>
              </div>

              <div className="mt-5 flex min-h-[132px] items-center justify-center rounded-xl border border-cu-line-soft bg-white px-6 py-7 shadow-[inset_0_1px_2px_rgba(5,53,49,0.03)] sm:min-h-[148px]">
                <img
                  src={kopinityLogo}
                  alt="Kopinity by Community Unlimited logo"
                  className="max-h-[72px] w-auto max-w-full object-contain transition duration-150 group-hover:scale-[1.02] sm:max-h-[84px]"
                />
              </div>

              <h2 className="mt-5 text-cu-h2 font-bold leading-tight tracking-[-0.015em] text-cu-ink">
                Kopinity
              </h2>
              <p className="mt-1 text-cu-body font-semibold text-cu-teal-ink">
                by Community Unlimited
              </p>
              <p className="mt-2.5 text-cu-body leading-relaxed text-cu-body-text">
                Manage Launch Control, sign-ups, volunteer tiers, academy sessions,
                and WhatsApp outreach.
              </p>
            </div>

            <div className="mt-6 flex items-center justify-between border-t border-cu-line-soft pt-4">
              <span className="text-cu-body font-bold text-cu-teal-ink transition group-hover:text-cu-emerald">
                Open Kopinity administration
              </span>
              <span className="tap-target flex size-11 items-center justify-center rounded-full bg-cu-teal-tint text-cu-teal-ink transition group-hover:bg-cu-teal-ink group-hover:text-white">
                <ArrowRightIcon className="size-4 transition-transform group-hover:translate-x-0.5" />
              </span>
            </div>
          </Link>

          {/* Fitness — Coming Soon Workspace */}
          <Link
            to="/fitness"
            className="group flex flex-col justify-between rounded-2xl border border-cu-border bg-cu-surface p-6 shadow-[0_2px_8px_rgba(5,53,49,0.06)] transition duration-150 hover:-translate-y-0.5 hover:border-cu-teal-mid hover:shadow-[0_12px_28px_rgba(5,53,49,0.10)] sm:p-7"
          >
            <div>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 rounded-full border border-cu-amber/30 bg-cu-amber-tint px-3 py-1 text-cu-caption font-bold text-cu-amber">
                  <span aria-hidden="true" className="size-2 rounded-full bg-cu-amber" />
                  Coming soon
                </span>
                <span className="text-cu-caption font-semibold text-cu-body-text">
                  Upcoming Event
                </span>
              </div>

              <div className="mt-5 flex min-h-[132px] flex-col items-center justify-center gap-3 rounded-xl border border-dashed border-cu-border-strong bg-cu-panel/75 px-6 py-7 sm:min-h-[148px]">
                <span className="flex size-14 items-center justify-center rounded-2xl bg-cu-teal-tint text-cu-teal-ink shadow-xs">
                  <DumbbellIcon className="size-7" />
                </span>
                <span className="text-sm font-bold tracking-[0.06em] uppercase text-cu-body-text">
                  Coming soon
                </span>
              </div>

              <h2 className="mt-5 text-cu-h2 font-bold leading-tight tracking-[-0.015em] text-cu-ink">
                Fitness
              </h2>
              <p className="mt-1 text-cu-body font-semibold text-cu-teal-ink">
                by Community Unlimited
              </p>
              <p className="mt-2.5 text-cu-body leading-relaxed text-cu-body-text">
                Coming soon.
              </p>
            </div>

            <div className="mt-6 flex items-center justify-between border-t border-cu-line-soft pt-4">
              <span className="text-cu-body font-semibold text-cu-body-text transition group-hover:text-cu-teal-ink">
                Open Fitness tab
              </span>
              <span className="tap-target flex size-11 items-center justify-center rounded-full bg-cu-panel text-cu-body-text transition group-hover:bg-cu-teal-tint group-hover:text-cu-teal-ink">
                <ArrowRightIcon className="size-4 transition-transform group-hover:translate-x-0.5" />
              </span>
            </div>
          </Link>
        </section>
      </PageContent>
    </>
  );
}
