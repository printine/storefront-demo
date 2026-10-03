import { PrintineProductManager } from "@/components/admin/PrintineProductManager";
import { Suspense } from "react";

export default function ImportProductsPage() { return <Suspense fallback={<div className="content">Loading Printine catalog…</div>}><PrintineProductManager /></Suspense>; }
