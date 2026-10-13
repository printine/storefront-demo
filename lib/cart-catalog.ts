import type { CartItem } from "@/lib/types";

export type PurchasableProduct = {
  id: string;
  slug: string;
  title: string;
  imageUrl: string | null;
  sourceKind: "manual" | "model" | "design_product";
  customizationMode: "standard" | "full_custom" | "easy_customize" | "ready_to_buy";
  variants: { id: string; title: string; priceCents: number }[];
};

export function cartLines(cart: CartItem[], products: PurchasableProduct[]) {
  return cart.map((item) => {
    const product = products.find((candidate) => candidate.id === item.productId);
    const variant = product?.variants.find((candidate) => candidate.id === item.variantId);
    return { item, product, variant };
  });
}

export function cartSubtotalCents(cart: CartItem[], products: PurchasableProduct[]) {
  return cartLines(cart, products).reduce((sum, line) => sum + (line.variant?.priceCents ?? 0) * line.item.quantity, 0);
}
