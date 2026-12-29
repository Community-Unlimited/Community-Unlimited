/**
 * Crisp 24x24 outline SVG icons matching the mobile administrator prototype
 * and shared across desktop sidebar, mobile bottom nav, and page rows.
 */

export type OpsIconName =
  | "home"
  | "tasks"
  | "award"
  | "cup"
  | "members"
  | "academy"
  | "more"
  | "search"
  | "alert"
  | "chat"
  | "chart"
  | "check"
  | "left"
  | "right"
  | "settings"
  | "plus"
  | "clock"
  | "building"
  | "file"
  | "shield"
  | "menu"
  | "close"
  | "phone"
  | "download"
  | "refresh"
  | "sliders"
  | "external"
  | "trash";

export function OpsIcon({
  name,
  className = "size-[21px]",
}: {
  name: OpsIconName;
  className?: string;
}) {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.85}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={`shrink-0 ${className}`}
    >
      {name === "home" && <path d="M3 11 12 3l9 8v9h-6v-6H9v6H3z" />}
      {name === "tasks" && (
        <>
          <rect x="4" y="4" width="16" height="16" rx="2" />
          <path d="m8 12 3 3 6-7" />
        </>
      )}
      {name === "award" && (
        <>
          <circle cx="12" cy="8.5" r="5.5" />
          <path d="M8.5 13.5 7 21l5-2.5L17 21l-1.5-7.5" />
        </>
      )}
      {name === "cup" && (
        <>
          <path d="M8.5 4.5v2.3M11.5 4.5v2.3M14.5 4.5v2.3" />
          <path d="M5.5 9.5h12v5.2a4.8 4.8 0 0 1-4.8 4.8h-2.4a4.8 4.8 0 0 1-4.8-4.8V9.5Z" />
          <path d="M17.5 11h1.7a2.1 2.1 0 0 1 0 4.2h-1.7" />
        </>
      )}
      {name === "members" && (
        <>
          <circle cx="12" cy="8" r="4" />
          <path d="M4 21v-3a8 8 0 0 1 16 0v3" />
        </>
      )}
      {name === "academy" && (
        <>
          <rect x="3" y="5" width="18" height="16" rx="2" />
          <path d="M7 3v4m10-4v4M3 10h18" />
        </>
      )}
      {name === "more" && (
        <>
          <circle cx="5" cy="12" r="1.4" fill="currentColor" stroke="none" />
          <circle cx="12" cy="12" r="1.4" fill="currentColor" stroke="none" />
          <circle cx="19" cy="12" r="1.4" fill="currentColor" stroke="none" />
        </>
      )}
      {name === "search" && (
        <>
          <circle cx="10.5" cy="10.5" r="6.5" />
          <path d="m16 16 5 5" />
        </>
      )}
      {name === "alert" && (
        <>
          <path d="M12 3 2 20h20Z" />
          <path d="M12 9v5" />
          <path d="M12 17h.01" />
        </>
      )}
      {name === "chat" && (
        <path d="M21 11a8 8 0 0 1-8 8H5l-3 2 1-6a8 8 0 0 1-1-4 9 9 0 0 1 19 0Z" />
      )}
      {name === "chart" && <path d="M3 3v18h18M7 15v3m5-7v7m5-12v12" />}
      {name === "check" && <path d="m5 12 4 4L19 6" />}
      {name === "left" && <path d="m15 18-6-6 6-6" />}
      {name === "right" && <path d="m9 6 6 6-6 6" />}
      {name === "settings" && (
        <>
          <circle cx="12" cy="12" r="3" />
          <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33h.08a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v.08a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1Z" />
        </>
      )}
      {name === "plus" && <path d="M12 5v14M5 12h14" />}
      {name === "clock" && (
        <>
          <circle cx="12" cy="12" r="9" />
          <path d="M12 7v5l4 2" />
        </>
      )}
      {name === "building" && (
        <>
          <path d="M3 21h18" />
          <path d="M5 21V7l8-4v18" />
          <path d="M19 21V11l-6-4" />
          <path d="M9 9v.01M9 12v.01M9 15v.01M9 18v.01" />
        </>
      )}
      {name === "file" && (
        <>
          <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8Z" />
          <path d="M14 2v6h6" />
          <path d="M8 13h8M8 17h5" />
        </>
      )}
      {name === "shield" && (
        <>
          <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10Z" />
          <path d="m9 12 2 2 4-4" />
        </>
      )}
      {name === "menu" && <path d="M4 6h16M4 12h16M4 18h16" />}
      {name === "close" && <path d="M18 6 6 18M6 6l12 12" />}
      {name === "phone" && (
        <path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72 12.84 12.84 0 0 0 .7 2.81 2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45 12.84 12.84 0 0 0 2.81.7A2 2 0 0 1 22 16.92Z" />
      )}
      {name === "download" && (
        <>
          <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
          <path d="m7 10 5 5 5-5M12 15V3" />
        </>
      )}
      {name === "refresh" && (
        <>
          <path d="M21 12a9 9 0 1 1-9-9c2.52 0 4.93 1 6.74 2.74L21 8" />
          <path d="M21 3v5h-5" />
        </>
      )}
      {name === "sliders" && (
        <>
          <path d="M4 21v-7M4 10V3M12 21v-9M12 8V3M20 21v-5M20 12V3" />
          <path d="M1 14h6M9 8h6M17 16h6" />
        </>
      )}
      {name === "external" && (
        <>
          <path d="M15 3h6v6" />
          <path d="M10 14 21 3" />
          <path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6" />
        </>
      )}
      {name === "trash" && (
        <>
          <path d="M3 6h18" />
          <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6" />
          <path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />
          <path d="M10 11v6M14 11v6" />
        </>
      )}
    </svg>
  );
}
