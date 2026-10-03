"use client";

import { useEffect, useState } from "react";
import type { PurchasableProduct } from "@/lib/cart-catalog";

export function usePurchasableProducts() {
  const [products, setProducts] = useState<PurchasableProduct[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  useEffect(() => {
    let active = true;
    fetch("/api/store/cart-products", { cache: "no-store" })
      .then(async (response) => {
        if (!response.ok) throw new Error("Products could not be loaded. Try reloading the page.");
        return response.json() as Promise<{ products: PurchasableProduct[] }>;
      })
      .then((result) => { if (active) setProducts(result.products); })
      .catch((cause) => { if (active) setError(cause instanceof Error ? cause.message : "Products could not be loaded."); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, []);
  return { products, loading, error };
}
