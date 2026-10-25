import { notifyOrderCountsChanged } from "./order-counts";
import { invalidateSidebarWalletBalance } from "./sidebar-wallet";

export type SessionUser = {
  id: string;
  name: string;
  email: string;
  role: "owner" | "admin" | "staff" | "viewer";
  readOnly?: boolean;
  status: "active" | "disabled";
  createdAt: number;
  lastLoginAt: number | null;
};

let readOnlySession = false;
export function setAdminReadOnlySession(value: boolean) { readOnlySession = value; }

export async function adminRequest<T>(path: string, options: RequestInit = {}): Promise<T> {
  if (readOnlySession && !["GET", "HEAD"].includes((options.method || "GET").toUpperCase()) && !["/auth/logout", "/auth/login", "/auth/demo", "/catalog-products/search"].includes(path)) {
    throw Object.assign(new Error("This demo is read-only. Changes, uploads, payments and synchronization are disabled."), { status: 403 });
  }
  const response = await fetch(`/api/admin${path}`, {
    ...options,
    credentials: "same-origin",
    cache: "no-store",
    headers: {
      ...(options.body ? { "Content-Type": "application/json" } : {}),
      "x-printine-request": "1",
      ...options.headers,
    },
  });
  const data = await response.json() as T & { error?: string };
  if (!response.ok) throw Object.assign(new Error(data.error || `Request failed (${response.status}).`), { status: response.status });
  if (/^\/orders\/[^/]+\/printine(?:\/|$)/.test(path)) notifyOrderCountsChanged();
  return data;
}

export async function getSession(): Promise<SessionUser | null> {
  try {
    const result = await adminRequest<{ user: SessionUser }>("/me");
    setAdminReadOnlySession(result.user.readOnly === true);
    return result.user;
  } catch (error) {
    if (error instanceof Error && error.message === "Sign in required.") return null;
    throw error;
  }
}

export async function login(email: string, password: string, remember: boolean): Promise<SessionUser> {
  const result = await adminRequest<{ user: SessionUser }>("/auth/login", {
    method: "POST",
    body: JSON.stringify({ email, password, remember }),
  });
  invalidateSidebarWalletBalance();
  setAdminReadOnlySession(result.user.readOnly === true);
  return result.user;
}

export async function clearSession() {
  invalidateSidebarWalletBalance();
  await adminRequest<{ ok: boolean }>("/auth/logout", { method: "POST" });
  setAdminReadOnlySession(false);
}
