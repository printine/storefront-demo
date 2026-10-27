import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { ADMIN_COOKIE, adminFromSessionToken } from "@/lib/server/auth";
import { demoOrderClock } from "@/lib/server/demo-orders";
import { listDemoOrdersForAdmin } from "@/lib/server/order-bulk";
import { OrdersClient } from "./OrdersClient";
import { demoAdminOrder } from "@/lib/server/admin-demo-data";

export const dynamic = "force-dynamic";

export default async function OrdersPage({searchParams=Promise.resolve({})}: {searchParams?:Promise<{attention?:string}>} = {}) {
  const actor = adminFromSessionToken((await cookies()).get(ADMIN_COOKIE)?.value);
  if (!actor) redirect("/admin/login");
  let orders = listDemoOrdersForAdmin().map(order => actor.role === "viewer" ? demoAdminOrder(order) : order);
  const requested=(await searchParams).attention;
  let attentionLabel: string | undefined;
  if (actor.role !== "viewer" && requested && ["fulfillment_failed","payment_uncertain","printine_payment","paid_unfulfilled"].includes(requested)) {
    const {attentionOrderGroups}=await import("@/lib/server/attention");
    const groups=attentionOrderGroups(), ids=groups[requested as keyof typeof groups];
    orders=orders.filter(order=>ids.has(order.id));
    attentionLabel={fulfillment_failed:"Fulfillment or payment failures",payment_uncertain:"Payment outcomes need reconciliation",printine_payment:"Awaiting Printine payment",paid_unfulfilled:"Paid orders awaiting fulfillment"}[requested];
  }
  return <OrdersClient attentionLabel={attentionLabel} orders={orders} now={demoOrderClock()} canPay={actor.role === "owner" || actor.role === "admin"} />;
}
