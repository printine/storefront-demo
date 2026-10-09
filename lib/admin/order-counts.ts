export const ORDER_COUNTS_UPDATED = "printine:order-counts-updated";

export function notifyOrderCountsChanged() {
  if (typeof window !== "undefined") window.dispatchEvent(new Event(ORDER_COUNTS_UPDATED));
}
