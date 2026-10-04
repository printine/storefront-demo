import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { ADMIN_COOKIE, adminFromSessionToken } from "@/lib/server/auth";
import { demoOrderClock } from "@/lib/server/demo-orders";
import { listDemoOrdersForAdmin } from "@/lib/server/order-bulk";
import { OrdersClient } from "./OrdersClient";

export const dynamic = "force-dynamic";

export default async function OrdersPage() {
  if (!adminFromSessionToken((await cookies()).get(ADMIN_COOKIE)?.value)) redirect("/admin/login");
  return <OrdersClient orders={listDemoOrdersForAdmin()} now={demoOrderClock()} />;
}
