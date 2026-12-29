/**
 * Public resident-facing shell for Kopinity by Community Unlimited.
 *
 * Used across /passport, /register, and /feedback so community members enjoy
 * one consistent, senior-friendly experience with zero staff chrome.
 */

import type { ReactNode } from "react";
import { Link, useLocation } from "react-router-dom";
import kopinityLogoWhite from "../assets/kopinity-logo-white.png";

const PUBLIC_NAV = [
  { to: "/passport", label: "My Passport" },
  { to: "/register", label: "Event Registration" },
];

export default function PublicShell({ children }: { children: ReactNode }) {
  const { pathname } = useLocation();
  const isFeedbackFlow = pathname.startsWith("/feedback");

  return (
    <div className="min-h-screen bg-cu-sage">
      <a
        href="#public-main"
        className="sr-only focus:not-sr-only focus:absolute focus:left-4 focus:top-4 focus:z-50 focus:rounded-xl focus:bg-cu-teal-ink focus:px-4 focus:py-2 focus:text-white"
      >
        Skip to content
      </a>

      <header className="sticky top-0 z-30 bg-cu-emerald text-white shadow-[0_4px_16px_rgba(5,53,49,0.16)]">
        <div className="mx-auto flex max-w-4xl flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-6">
          {isFeedbackFlow ? (
            <div className="flex flex-none flex-col justify-center">
              <img
                src={kopinityLogoWhite}
                alt="Kopinity"
                className="h-6 w-auto max-w-[132px] object-contain object-left sm:h-7 sm:max-w-[156px]"
              />
              <span className="mt-1 text-[11px] font-medium leading-none text-cu-teal-edge/90">
                by Community Unlimited
              </span>
            </div>
          ) : (
            <Link
              to="/passport"
              className="flex flex-none flex-col justify-center focus-visible:outline-white"
            >
              <img
                src={kopinityLogoWhite}
                alt="Kopinity"
                className="h-6 w-auto max-w-[132px] object-contain object-left sm:h-7 sm:max-w-[156px]"
              />
              <span className="mt-1 text-[11px] font-medium leading-none text-cu-teal-edge/90">
                by Community Unlimited
              </span>
            </Link>
          )}

          {isFeedbackFlow ? (
            <span className="inline-flex shrink-0 items-center gap-2 rounded-full border border-cu-teal-edge/35 bg-white/10 px-3.5 py-1.5 text-xs font-bold uppercase tracking-[0.06em] text-cu-teal-edge">
              <span
                aria-hidden="true"
                className="size-2 rounded-full bg-cu-teal"
              />
              Session Check-In
            </span>
          ) : (
            <nav
              aria-label="Member navigation"
              className="flex items-center gap-1.5 overflow-x-auto"
            >
              {PUBLIC_NAV.map((item) => {
                const active = pathname === item.to;
                return (
                  <Link
                    key={item.to}
                    to={item.to}
                    aria-current={active ? "page" : undefined}
                    className={`tap-target inline-flex shrink-0 items-center rounded-full px-3.5 py-2 text-sm whitespace-nowrap transition ${
                      active
                        ? "bg-white font-bold text-cu-emerald shadow-xs"
                        : "font-medium text-cu-teal-edge hover:bg-white/10 hover:text-white"
                    }`}
                  >
                    {item.label}
                  </Link>
                );
              })}
            </nav>
          )}
        </div>
      </header>

      <main
        id="public-main"
        className="mx-auto max-w-4xl px-4 py-6 pb-16 sm:px-6 sm:py-9"
      >
        {children}
      </main>
    </div>
  );
}
