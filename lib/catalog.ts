import type { StoreProduct, TemplateField } from "./types";

const phoneFields: TemplateField[] = [
  {
    id: "bg",
    key: "background",
    label: "Background color",
    type: "color",
    required: true,
    default: "#ffffff",
    values: [
      { label: "White", value: "#ffffff", hex: "#ffffff" },
      { label: "Blush", value: "#f7d6db", hex: "#f7d6db" },
      { label: "Gold", value: "#ffca16", hex: "#ffca16" },
      { label: "Sky", value: "#7dc4df", hex: "#7dc4df" },
      { label: "Ink", value: "#1e293b", hex: "#1e293b" },
    ],
  },
  { id: "p1", key: "photo1", label: "Photo 1", type: "image", required: true, default: "P1" },
  { id: "p2", key: "photo2", label: "Photo 2", type: "image", required: true, default: "P2" },
  { id: "p3", key: "photo3", label: "Photo 3", type: "image", required: false, default: "P3" },
  { id: "p4", key: "photo4", label: "Photo 4", type: "image", required: false, default: "P4" },
  { id: "text", key: "customText", label: "Custom text", type: "text", required: true, default: "You & Me", maxLength: 24 },
  { id: "mono", key: "initial", label: "Monogram / Initial", type: "text", required: true, default: "M", maxLength: 1 },
];

function variants(
  productId: string,
  price: number,
  compareAt: number | undefined,
  options: { name: string; values: string[] }[],
) {
  const [a, b] = options;
  const rows = b
    ? a.values.flatMap((av) => b.values.map((bv) => ({ title: `${av} / ${bv}`, optionValues: { [a.name]: av, [b.name]: bv } })))
    : a.values.map((av) => ({ title: av, optionValues: { [a.name]: av } }));
  return rows.map((row, i) => ({
    id: `${productId}_var_${i + 1}`,
    sku: `${productId.toUpperCase()}-${i + 1}`,
    price,
    compareAt,
    ...row,
  }));
}

export const CATEGORIES = ["T-Shirts", "Hoodies", "Mugs", "Bags", "Gifts", "Phone Cases"];

export const PRODUCTS: StoreProduct[] = [
  {
    id: "prd_case",
    slug: "custom-photo-monogram-phone-case",
    title: "Custom Photo Monogram Phone Case for Couples",
    subtitle: "Personalized · Made to order",
    description: "Four photos, a line of text, and a monogram — printed on a UV snap case.",
    details: "UV-printed snap case. Compatible with MagSafe accessories. Photos are cropped to a 1:1 grid.",
    production: "Printed in 1–3 business days, then shipped. Available delivery methods and prices appear at checkout.",
    returns: "Made-to-order items can be remade if there is a print defect. Contact support with your order number.",
    category: "Phone Cases",
    collection: "Personalized Gifts",
    tags: ["personalized", "gift"],
    fromPrice: 15.54,
    compareAt: 19.99,
    rating: 4.9,
    reviews: 128,
    personalizationModes: ["easy_customize", "full_custom"],
    defaultMode: "easy_customize",
    template: { id: "tpl_case_couples", name: "Couples photo grid", fields: phoneFields },
    options: [
      {
        name: "Phone model",
        values: [{ value: "iPhone 16 Pro Max" }, { value: "iPhone 16 Pro" }, { value: "iPhone 16" }],
      },
    ],
    variants: variants("prd_case", 15.54, 19.99, [{ name: "Phone model", values: ["iPhone 16 Pro Max", "iPhone 16 Pro", "iPhone 16"] }]),
    cardKind: "phone",
    badge: "Easy Customize",
  },
  {
    id: "prd_tee",
    slug: "classic-unisex-t-shirt",
    title: "Classic Unisex T-Shirt",
    subtitle: "Design your own",
    description: "A soft everyday tee with a large front print area. Open Full Custom to place artwork anywhere.",
    details: "100% cotton. Regular fit. DTG print on the front.",
    production: "Printed in 2–4 business days after design approval.",
    returns: "Personalized apparel is remade for print defects only.",
    category: "T-Shirts",
    collection: "Summer Essentials",
    tags: ["pod", "unisex"],
    fromPrice: 19,
    compareAt: 24,
    rating: 4.8,
    reviews: 86,
    personalizationModes: ["full_custom"],
    defaultMode: "full_custom",
    options: [
      {
        name: "Color",
        values: [
          { value: "Black", colorHex: "#111111" },
          { value: "White", colorHex: "#ffffff" },
          { value: "Navy", colorHex: "#1e3a5f" },
        ],
      },
      { name: "Size", values: [{ value: "S" }, { value: "M" }, { value: "L" }, { value: "XL" }] },
    ],
    variants: variants("prd_tee", 19, 24, [
      { name: "Color", values: ["Black", "White", "Navy"] },
      { name: "Size", values: ["S", "M", "L", "XL"] },
    ]),
    cardKind: "shirt",
    badge: "Full Custom",
  },
  {
    id: "prd_hoodie",
    slug: "premium-pullover-hoodie",
    title: "Premium Pullover Hoodie",
    subtitle: "Easy or full custom",
    description: "Start from a name-and-date template, or design the whole chest print yourself.",
    details: "Mid-weight fleece. Kangaroo pocket. DTG chest print.",
    production: "Printed in 3–6 business days.",
    returns: "Personalized apparel is remade for print defects only.",
    category: "Hoodies",
    collection: "Best Sellers",
    tags: ["pod", "gift"],
    fromPrice: 39,
    compareAt: 48,
    rating: 4.7,
    reviews: 54,
    personalizationModes: ["easy_customize", "full_custom"],
    defaultMode: "easy_customize",
    template: {
      id: "tpl_hoodie_name",
      name: "Name date hoodie",
      fields: [
        { id: "name", key: "name", label: "Name", type: "text", required: true, default: "Emma", maxLength: 18 },
        { id: "date", key: "date", label: "Date", type: "date", required: false, default: "2026-09-16" },
        {
          id: "ink",
          key: "ink",
          label: "Print color",
          type: "select",
          required: true,
          default: "cream",
          values: [
            { label: "Cream", value: "cream" },
            { label: "Black", value: "black" },
            { label: "Coral", value: "coral" },
          ],
        },
      ],
    },
    options: [
      {
        name: "Color",
        values: [
          { value: "Black", colorHex: "#111111" },
          { value: "Heather", colorHex: "#9aa0a8" },
        ],
      },
      { name: "Size", values: [{ value: "S" }, { value: "M" }, { value: "L" }] },
    ],
    variants: variants("prd_hoodie", 39, 48, [
      { name: "Color", values: ["Black", "Heather"] },
      { name: "Size", values: ["S", "M", "L"] },
    ]),
    cardKind: "hoodie",
    badge: "Easy + Full",
  },
  {
    id: "prd_mug",
    slug: "classic-ceramic-mug",
    title: "Classic Ceramic Mug",
    subtitle: "Ready to buy",
    description: "A dishwasher-safe 11oz mug with a pre-printed Canvas & Co. mark. No personalization required.",
    details: "Ceramic. 11oz. Sublimation print.",
    production: "Ships in 2–5 business days.",
    returns: "Unused ready-to-buy items can be returned within 14 days.",
    category: "Mugs",
    collection: "Home",
    tags: ["ready"],
    fromPrice: 14,
    rating: 4.6,
    reviews: 41,
    personalizationModes: ["ready_to_buy"],
    defaultMode: "ready_to_buy",
    options: [{ name: "Size", values: [{ value: "11oz" }, { value: "15oz" }] }],
    variants: variants("prd_mug", 14, undefined, [{ name: "Size", values: ["11oz", "15oz"] }]),
    cardKind: "mug",
    badge: "Ready to buy",
  },
  {
    id: "prd_tote",
    slug: "canvas-tote-bag",
    title: "Canvas Tote Bag",
    subtitle: "Ready to buy",
    description: "Heavy canvas tote with a printed Canvas & Co. mark. Add to bag without designing.",
    details: "12oz canvas. One size.",
    production: "Ships in 3–5 business days.",
    returns: "Unused ready-to-buy items can be returned within 14 days.",
    category: "Bags",
    collection: "Everyday",
    tags: ["ready"],
    fromPrice: 16,
    rating: 4.5,
    reviews: 22,
    personalizationModes: ["ready_to_buy"],
    defaultMode: "ready_to_buy",
    options: [
      {
        name: "Color",
        values: [
          { value: "Natural", colorHex: "#e8dcc8" },
          { value: "Black", colorHex: "#111111" },
        ],
      },
    ],
    variants: variants("prd_tote", 16, undefined, [{ name: "Color", values: ["Natural", "Black"] }]),
    cardKind: "bag",
    badge: "Ready to buy",
  },
];

export function productBySlug(slug: string) {
  return PRODUCTS.find((p) => p.slug === slug);
}

export function money(n: number) {
  return n.toLocaleString("en-US", { style: "currency", currency: "USD" });
}
