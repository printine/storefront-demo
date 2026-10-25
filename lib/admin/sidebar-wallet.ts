export type SidebarWalletSession = { id: string; role: string; status: string; readOnly?: boolean };
export type SidebarWalletConnection = { connected: boolean; appId?: string; workspaceId?: string; environment?: string; keySuffix?: string };
export type SidebarWalletSnapshot = {
  ownerId: string; appId: string; workspaceId: string; environment: "development"; keySuffix: string;
  accountId: string; availableMinor: number | null; currency: string; refreshedAt: string;
};
export type SidebarWalletView = {
  state: "loading" | "ready" | "stale" | "disconnected" | "unsupported" | "unavailable";
  environment?: string; snapshot: SidebarWalletSnapshot | null;
};
export type SidebarWalletRequest = (path: string, options?: RequestInit) => Promise<unknown>;
type Notification = "clear" | "refresh";
const listeners = new Set<(kind: Notification) => void>();
let cached: SidebarWalletSnapshot | null = null;
let generation = 0;
let channel: BroadcastChannel | null = null;

export function canReadSidebarWallet(session: SidebarWalletSession | null | undefined) {
  return Boolean(session?.id && session.status === "active" && !session.readOnly && ["owner", "admin"].includes(session.role));
}
function notify(kind: Notification) { for (const listener of listeners) { try { listener(kind); } catch { /* A footer observer must never block authentication. */ } } }
function ensureChannel() {
  if (!channel && typeof window !== "undefined" && "BroadcastChannel" in window) {
    try {
      channel = new window.BroadcastChannel("printine-wallet-status");
      channel.onmessage = event => {
        if (event.data !== "clear" && event.data !== "refresh") return;
        if (event.data === "clear") { generation++; cached = null; }
        notify(event.data);
      };
    } catch { /* Some browser contexts disable cross-tab channels. Focus still revalidates. */ }
  }
  return channel;
}
/** Signals contain no balance, account identifiers, credentials or transaction data. */
function broadcast(kind: Notification) { try { ensureChannel()?.postMessage(kind); } catch { /* Cross-tab delivery is optional. */ } }
export function invalidateSidebarWalletBalance() {
  generation++; cached = null; notify("clear"); broadcast("clear");
}
export function refreshSidebarWalletBalance() { notify("refresh"); broadcast("refresh"); }
export function subscribeSidebarWallet(listener: (kind: Notification) => void) {
  ensureChannel(); listeners.add(listener);
  return () => { listeners.delete(listener); };
}
export function sidebarWalletCache(ownerId: string) { return cached?.ownerId === ownerId ? cached : null; }
export function clearSidebarWalletForSession(session: SidebarWalletSession | null | undefined) {
  if (cached && (!canReadSidebarWallet(session) || cached.ownerId !== session?.id)) invalidateSidebarWalletBalance();
}
function identity(connection: SidebarWalletConnection) {
  return JSON.stringify([connection.appId, connection.workspaceId, connection.environment, connection.keySuffix ?? ""]);
}
function snapshotIdentity(snapshot: SidebarWalletSnapshot) {
  return identity({ connected: true, appId: snapshot.appId, workspaceId: snapshot.workspaceId, environment: snapshot.environment, keySuffix: snapshot.keySuffix });
}
function record(value: unknown): value is Record<string, unknown> { return Boolean(value) && typeof value === "object" && !Array.isArray(value); }
function authorizedFailure(cause: unknown) {
  const status = record(cause) ? Number(cause.status) : 0;
  return status >= 400 && status < 500 && status !== 429;
}
function disconnected(environment?: string): SidebarWalletView { return { state: "disconnected", environment, snapshot: null }; }

/** Revalidate session and connection before trusting a remembered amount. No storage-backed cache. */
export async function loadSidebarWalletBalance(
  session: SidebarWalletSession | null | undefined,
  request: SidebarWalletRequest,
  onIdentity?: (environment: string | undefined, retained: SidebarWalletSnapshot | null) => void,
  signal?: AbortSignal,
): Promise<SidebarWalletView | null> {
  if (!canReadSidebarWallet(session)) return null;
  const ownerId = session!.id, revision = generation;
  let previous = sidebarWalletCache(ownerId);
  let environment: string | undefined = previous?.environment;
  try {
    const actorResponse = await request("/me", { signal });
    if (signal?.aborted || generation !== revision) return null;
    const actor = record(actorResponse) && record(actorResponse.user) ? actorResponse.user : null;
    if (!actor || actor.id !== ownerId || !canReadSidebarWallet(actor as SidebarWalletSession)) {
      cached = null; onIdentity?.(undefined, null);
      return { state: "unavailable", snapshot: null };
    }
    const value = await request("/printine/connection", { signal });
    if (signal?.aborted || generation !== revision) return null;
    if (!record(value) || typeof value.connected !== "boolean") { cached = null; onIdentity?.(undefined, null); return { state: "unavailable", snapshot: null }; }
    const connection = value as SidebarWalletConnection;
    environment = connection.environment;
    if (!connection.connected) { cached = null; onIdentity?.(undefined, null); return disconnected(); }
    if (!connection.appId || !connection.workspaceId || !connection.environment) {
      cached = null; onIdentity?.(undefined, null);
      return { state: "unavailable", snapshot: null };
    }
    if (previous && snapshotIdentity(previous) !== identity(connection)) { cached = null; previous = null; }
    onIdentity?.(environment, previous);
    if (connection.environment !== "development") {
      cached = null;
      return { state: "unsupported", environment, snapshot: null };
    }
    const response = await request("/printine/fulfillment?balanceOnly=1", { signal });
    if (signal?.aborted || generation !== revision) return null;
    if (!record(response) || !record(response.balance) || !record(response.identity) || typeof response.refreshedAt !== "string" || !Number.isFinite(Date.parse(response.refreshedAt))) {
      cached = null; onIdentity?.(environment, null);
      return { state: "unavailable", environment, snapshot: null };
    }
    const balance = response.balance, account = response.identity;
    if (account.appId !== connection.appId || account.workspaceId !== connection.workspaceId || account.environment !== connection.environment || balance.environment !== connection.environment ||
      typeof balance.account_id !== "string" || !balance.account_id || typeof balance.currency !== "string" || !/^[A-Z]{3}$/.test(balance.currency) ||
      !Number.isSafeInteger(balance.balance_minor) || Number(balance.balance_minor) < 0 ||
      (balance.available_minor !== null || balance.reserved_minor !== null) && (!Number.isSafeInteger(balance.available_minor) || Number(balance.available_minor) < 0 || !Number.isSafeInteger(balance.reserved_minor) || Number(balance.reserved_minor) < 0 || Number(balance.balance_minor) - Number(balance.reserved_minor) !== balance.available_minor)) {
      cached = null; onIdentity?.(environment, null);
      return { state: "unavailable", environment, snapshot: null };
    }
    const next: SidebarWalletSnapshot = Object.freeze({ ownerId, appId: connection.appId, workspaceId: connection.workspaceId, environment: "development", keySuffix: connection.keySuffix ?? "", accountId: balance.account_id, availableMinor: balance.available_minor as number | null, currency: balance.currency, refreshedAt: response.refreshedAt });
    cached = next;
    return { state: "ready", environment, snapshot: next };
  } catch (cause) {
    if (signal?.aborted || generation !== revision) return null;
    if (authorizedFailure(cause)) { cached = null; onIdentity?.(environment, null); return { state: "unavailable", environment, snapshot: null }; }
    return previous ? { state: "stale", environment: previous.environment, snapshot: previous } : { state: "unavailable", environment, snapshot: null };
  }
}
