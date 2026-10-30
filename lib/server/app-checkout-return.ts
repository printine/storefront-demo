export const APP_CHECKOUT_RETURN_PATH = "/api/store/checkout/app-return";
export type AppCheckoutReturn = { version: 1; state: string };
export const validAppReturnState = (value: unknown): value is string => typeof value === "string" &&
  /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(value);

export function parseAppCheckoutReturn(value: unknown): AppCheckoutReturn | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const input = value as Record<string, unknown>;
  return input.version === 1 && validAppReturnState(input.state) &&
    Object.keys(input).every(key => key === "version" || key === "state")
    ? { version: 1, state: input.state } : null;
}

export function appCheckoutUrls(origin: string, orderNo: string, input: AppCheckoutReturn) {
  const base = `${origin}${APP_CHECKOUT_RETURN_PATH}?order=${encodeURIComponent(orderNo)}&state=${encodeURIComponent(input.state)}`;
  return { success: `${base}&result=success&session_id={CHECKOUT_SESSION_ID}`, cancel: `${base}&result=cancel` };
}

/** An untrusted navigation hint. This route never confirms or changes an order. */
export function appCheckoutCallback(url: URL): string | null {
  const params = url.searchParams;
  if (url.hash || [...params.keys()].some(key => !["order", "state", "result", "session_id"].includes(key) || params.getAll(key).length !== 1)) return null;
  const orderNo = params.get("order"), state = params.get("state"), result = params.get("result"), sessionId = params.get("session_id");
  if (!orderNo || !/^P[A-Z0-9]{6,24}$/.test(orderNo) || !validAppReturnState(state) ||
      result !== "success" && result !== "cancel" ||
      result === "success" && !sessionId || sessionId !== null && !/^cs_test_[A-Za-z0-9]{10,200}$/.test(sessionId)) return null;
  const query = new URLSearchParams({ order: orderNo, state });
  if (sessionId) query.set("session_id", sessionId);
  return `com.printine.index://checkout/${result}?${query}`;
}
