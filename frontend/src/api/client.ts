/**
 * Single fetch helper. Every request in the app goes through here so auth,
 * error shape and JSON handling are defined once.
 */

const TOKEN_KEY = "cuos.token";
const PASSPORT_TOKEN_KEY = "cuos.passport_token";

/**
 * Where the API lives.
 *
 * Empty in development: Vite proxies /api to :8010, so the browser stays on
 * one origin and CORS never enters the picture. In a deployed build set
 * VITE_API_BASE_URL to the API's origin (no trailing slash) — the frontend is
 * static and has no backend of its own.
 */
const API_BASE = (import.meta.env.VITE_API_BASE_URL ?? "").replace(/\/$/, "");

export function apiBase(): string {
  return API_BASE;
}

export function getToken(): string | null {
  return localStorage.getItem(TOKEN_KEY);
}

export function setToken(token: string | null): void {
  if (token) localStorage.setItem(TOKEN_KEY, token);
  else localStorage.removeItem(TOKEN_KEY);
}

export function getPassportToken(): string | null {
  return localStorage.getItem(PASSPORT_TOKEN_KEY);
}

export function setPassportToken(token: string | null): void {
  if (token) localStorage.setItem(PASSPORT_TOKEN_KEY, token);
  else localStorage.removeItem(PASSPORT_TOKEN_KEY);
}

export class ApiError extends Error {
  // Declared explicitly rather than as a constructor parameter property:
  // TypeScript's erasableSyntaxOnly disallows the shorthand.
  status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = "ApiError";
    this.status = status;
  }
}

/** FastAPI returns `detail` as a string, or as a list for validation errors. */
function readDetail(body: unknown, fallback: string): string {
  if (typeof body !== "object" || body === null) return fallback;
  const detail = (body as { detail?: unknown }).detail;
  if (typeof detail === "string") return detail;
  if (Array.isArray(detail)) {
    const messages = detail
      .map((item) =>
        typeof item === "object" && item !== null && "msg" in item
          ? String((item as { msg: unknown }).msg)
          : null,
      )
      .filter(Boolean);
    if (messages.length) return messages.join("; ");
  }
  return fallback;
}

export async function api<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  if (init.body && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }
  const token = getToken();
  if (token) headers.set("Authorization", `Bearer ${token}`);

  const response = await fetch(`${API_BASE}${path}`, { ...init, headers });

  if (response.status === 401) {
    setToken(null);
    throw new ApiError(401, "Your session has expired. Please sign in again.");
  }

  if (!response.ok) {
    let body: unknown = null;
    try {
      body = await response.json();
    } catch {
      /* non-JSON error body */
    }
    throw new ApiError(
      response.status,
      readDetail(body, `Request failed (${response.status})`),
    );
  }

  if (response.status === 204) return undefined as T;
  return (await response.json()) as T;
}

export const get = <T,>(path: string) => api<T>(path);
export const post = <T,>(path: string, body?: unknown) =>
  api<T>(path, { method: "POST", body: body ? JSON.stringify(body) : undefined });
export const patch = <T,>(path: string, body?: unknown) =>
  api<T>(path, { method: "PATCH", body: body ? JSON.stringify(body) : undefined });
export const del = <T,>(path: string) => api<T>(path, { method: "DELETE" });

/**
 * Unauthenticated helper for public endpoints (such as /api/register) so
 * submitting a public form never attaches or clears a staff session token.
 */
export async function publicPost<T>(path: string, body?: unknown): Promise<T> {
  const response = await fetch(`${API_BASE}${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!response.ok) {
    let parsed: unknown = null;
    try {
      parsed = await response.json();
    } catch {
      /* non-JSON error body */
    }
    throw new ApiError(
      response.status,
      readDetail(parsed, `Request failed (${response.status})`),
    );
  }
  if (response.status === 204) return undefined as T;
  return (await response.json()) as T;
}

/**
 * Separate fetch helper for resident-facing Passport & Feedback endpoints.
 * Uses only the scoped member passport token so staff sessions are never
 * mixed with or cleared by resident flows.
 */
export async function passportApi<T>(
  path: string,
  init: RequestInit = {},
): Promise<T> {
  const headers = new Headers(init.headers);
  if (init.body && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }
  const token = getPassportToken();
  if (token) headers.set("Authorization", `Bearer ${token}`);

  const response = await fetch(`${API_BASE}${path}`, { ...init, headers });

  if (response.status === 401) {
    let body: unknown = null;
    try {
      body = await response.json();
    } catch {
      /* non-JSON */
    }
    if (token) {
      setPassportToken(null);
    }
    throw new ApiError(
      401,
      readDetail(body, "Please unlock your Kopinity Passport to continue."),
    );
  }

  if (!response.ok) {
    let body: unknown = null;
    try {
      body = await response.json();
    } catch {
      /* non-JSON */
    }
    throw new ApiError(
      response.status,
      readDetail(body, `Request failed (${response.status})`),
    );
  }

  if (response.status === 204) return undefined as T;
  return (await response.json()) as T;
}

export const passportGet = <T,>(path: string) => passportApi<T>(path);
export const passportPost = <T,>(path: string, body?: unknown) =>
  passportApi<T>(path, {
    method: "POST",
    body: body ? JSON.stringify(body) : undefined,
  });
export const passportPatch = <T,>(path: string, body?: unknown) =>
  passportApi<T>(path, {
    method: "PATCH",
    body: body ? JSON.stringify(body) : undefined,
  });
