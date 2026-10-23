import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { ADMIN_COOKIE, adminFromSessionToken } from "@/lib/server/auth";
import { demoOrderClock } from "@/lib/server/demo-orders";
import { listDemoOrdersForAdmin } from "@/lib/server/order-bulk";
import { OrdersClient } from "./OrdersClient";
import { demoAdminOrder } from "@/lib/server/admin-demo-data";

export const dynamic = "force-dynamic";

export default async function OrdersPage() {
  const actor = adminFromSessionToken((await cookies()).get(ADMIN_COOKIE)?.value);
  if (!actor) redirect("/admin/login");
  const orders = listDemoOrdersForAdmin().map(order => actor.role === "viewer" ? demoAdminOrder(order) : order);
  return <OrdersClient orders={orders} now={demoOrderClock()} canPay={actor.role === "owner" || actor.role === "admin"} />;
}
