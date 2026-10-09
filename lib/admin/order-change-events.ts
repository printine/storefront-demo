import type { PrintineChangeEvent } from "../printine-changes";

export const ORDER_CHANGES_UPDATED = "printine:order-changes-updated";
export function notifyOrderChangeEvents(orderId: string, events: PrintineChangeEvent[]) {
  window.dispatchEvent(new CustomEvent(ORDER_CHANGES_UPDATED, { detail: { orderId, events } }));
}
