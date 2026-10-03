"use client";

import { useParams } from "next/navigation";
import { StoreProductEditor } from "@/components/admin/StoreProductEditor";

export default function EditProductPage() {
  const { id } = useParams<{ id: string }>();
  return <StoreProductEditor id={id} />;
}
