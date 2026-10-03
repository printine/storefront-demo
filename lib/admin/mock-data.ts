import type {
  PrintineModel,
  Product,
} from "./types";

export const MODELS: PrintineModel[] = [
  {
    id: "PM-101",
    name: "Classic Unisex T-Shirt",
    category: "Apparel",
    method: "DTG",
    fromPrice: 6.8,
    colors: 12,
    sizes: 6,
    imageLabel: "Classic Tee",
    tags: ["Bestseller", "DTG"],
    handling: "2–4 days",
    description: "A production-ready unisex tee with front and back print areas.",
    colorNames: ["Black", "White", "Navy", "Gray", "Red", "Forest"],
    sizeNames: ["S", "M", "L", "XL", "2XL", "3XL"],
  },
  {
    id: "PM-118",
    name: "Premium Oversized T-Shirt",
    category: "Apparel",
    method: "DTG",
    fromPrice: 8.2,
    colors: 8,
    sizes: 5,
    imageLabel: "Oversized Tee",
    tags: ["New", "DTG"],
    handling: "2–4 days",
    description: "Relaxed oversized blank with a large front print area.",
    colorNames: ["Black", "White", "Sand", "Olive"],
    sizeNames: ["S", "M", "L", "XL", "2XL"],
  },
  {
    id: "PM-240",
    name: "iPhone 16 Pro Case",
    category: "Phone Cases",
    method: "UV",
    fromPrice: 4.9,
    colors: 1,
    sizes: 6,
    imageLabel: "Phone Case",
    tags: ["New"],
    handling: "1–3 days",
    description: "UV-printed snap case for iPhone 16 Pro.",
    colorNames: ["Clear"],
    sizeNames: ["iPhone 16 Pro"],
  },
  {
    id: "PM-330",
    name: "Classic Ceramic Mug",
    category: "Mugs",
    method: "Sublimation",
    fromPrice: 3.6,
    colors: 1,
    sizes: 3,
    imageLabel: "Ceramic Mug",
    tags: ["Sublimation", "Bestseller"],
    handling: "2–5 days",
    description: "Dishwasher-safe ceramic mug for wrap-around sublimation.",
    colorNames: ["White"],
    sizeNames: ["11oz", "15oz", "20oz"],
  },
  {
    id: "PM-410",
    name: "Canvas Tote Bag",
    category: "Bags",
    method: "DTG",
    fromPrice: 5.1,
    colors: 4,
    sizes: 1,
    imageLabel: "Tote Bag",
    tags: ["DTG"],
    handling: "3–5 days",
    description: "Heavy canvas tote with a large front print area.",
    colorNames: ["Natural", "Black", "Navy", "Red"],
    sizeNames: ["One size"],
  },
  {
    id: "PM-520",
    name: "Premium Pullover Hoodie",
    category: "Apparel",
    method: "DTG",
    fromPrice: 13.4,
    colors: 10,
    sizes: 6,
    imageLabel: "Hoodie",
    tags: ["DTG", "Bestseller"],
    handling: "3–6 days",
    description: "Mid-weight pullover hoodie with front and back print zones.",
    colorNames: ["Black", "Heather", "Navy", "Burgundy"],
    sizeNames: ["S", "M", "L", "XL", "2XL", "3XL"],
  },
];

export const PRODUCTS: Product[] = [
  {
    id: "prd_tee",
    title: "Classic Unisex T-Shirt",
    description: "A soft everyday T-shirt ready for custom designs.",
    slug: "classic-unisex-t-shirt",
    status: "active",
    isPod: true,
    printineModelId: "PM-101",
    categories: ["T-Shirts", "Gifts"],
    collections: ["Summer Essentials", "Best Sellers"],
    tags: ["pod", "unisex", "gift"],
    attributes: "Material: Cotton",
    nonSellingAttributes: "Fit: Regular",
    seoTitle: "Custom Classic T-Shirt",
    seoDescription: "Create your custom printed T-shirt.",
    options: [
      {
        name: "Color",
        values: [
          { value: "Black", colorHex: "#111111" },
          { value: "White", colorHex: "#FFFFFF" },
          { value: "Red", colorHex: "#C81E1E" },
        ],
      },
      {
        name: "Size",
        values: [{ value: "S" }, { value: "M" }, { value: "L" }, { value: "XL" }],
      },
    ],
    variants: [
      { title: "Black / S", sku: "TS-BLK-S", price: 19, compareAt: 24, status: "active", printineVariantId: "PV-101-BLK-S" },
      { title: "Black / M", sku: "TS-BLK-M", price: 19, compareAt: 24, status: "active", printineVariantId: "PV-101-BLK-M" },
      { title: "White / S", sku: "TS-WHT-S", price: 19, compareAt: 24, status: "active", printineVariantId: "PV-101-WHT-S" },
    ],
  },
  {
    id: "prd_mug",
    title: "Ceramic Mug",
    description: "Classic ceramic mug for custom wrap prints.",
    slug: "ceramic-mug",
    status: "active",
    isPod: true,
    printineModelId: "PM-330",
    categories: ["Mugs"],
    collections: ["Christmas Gifts"],
    tags: ["pod", "home"],
    attributes: "Material: Ceramic",
    nonSellingAttributes: "Dishwasher: Yes",
    seoTitle: "Custom Ceramic Mug",
    seoDescription: "Print a custom ceramic mug.",
    options: [
      { name: "Size", values: [{ value: "11oz" }, { value: "15oz" }, { value: "20oz" }] },
    ],
    variants: [
      { title: "11oz", sku: "MG-11", price: 14, status: "active", printineVariantId: "PV-330-11" },
      { title: "15oz", sku: "MG-15", price: 16, status: "active", printineVariantId: "PV-330-15" },
      { title: "20oz", sku: "MG-20", price: 18, status: "active", printineVariantId: "PV-330-20" },
    ],
  },
];

export function money(n: number) {
  return `$${n.toFixed(2)}`;
}

export function labelStatus(value: string) {
  return value.replaceAll("_", " ").replace(/\b\w/g, (c) => c.toUpperCase());
}

export function productFromModel(model: PrintineModel): Product {
  const colorOption = {
    name: "Color",
    values: model.colorNames.map((value, i) => ({
      value,
      colorHex: ["#111111", "#FFFFFF", "#1E3A8A", "#6B7280", "#C81E1E", "#166534"][i] ?? "#888888",
    })),
  };
  const sizeOption = {
    name: "Size",
    values: model.sizeNames.map((value) => ({ value })),
  };
  const options = model.colorNames.length > 1 ? [colorOption, sizeOption] : model.sizeNames.length > 1 ? [sizeOption] : [];
  const variants =
    options.length === 2
      ? colorOption.values.flatMap((color) =>
          sizeOption.values.slice(0, 2).map((size) => ({
            title: `${color.value} / ${size.value}`,
            sku: `${model.id}-${color.value.slice(0, 3).toUpperCase()}-${size.value}`,
            price: Math.round(model.fromPrice * 2.8 * 100) / 100,
            compareAt: Math.round(model.fromPrice * 3.5 * 100) / 100,
            status: "active" as const,
            printineVariantId: `${model.id}-${color.value}-${size.value}`,
          })),
        )
      : sizeOption.values.map((size) => ({
          title: size.value,
          sku: `${model.id}-${size.value}`,
          price: Math.round(model.fromPrice * 3.8 * 100) / 100,
          status: "active" as const,
          printineVariantId: `${model.id}-${size.value}`,
        }));

  return {
    id: `prd_${model.id.toLowerCase()}`,
    title: model.name,
    description: model.description,
    slug: model.name.toLowerCase().replace(/[^a-z0-9]+/g, "-"),
    status: "draft",
    isPod: true,
    printineModelId: model.id,
    categories: [model.category],
    collections: [],
    tags: ["pod", ...model.tags.map((t) => t.toLowerCase())],
    attributes: `Production: ${model.method}`,
    nonSellingAttributes: `Handling: ${model.handling}`,
    seoTitle: model.name,
    seoDescription: model.description,
    options,
    variants,
  };
}

export function emptyProduct(): Product {
  return {
    id: "prd_new",
    title: "",
    description: "",
    slug: "",
    status: "draft",
    isPod: false,
    categories: [],
    collections: [],
    tags: [],
    attributes: "",
    nonSellingAttributes: "",
    seoTitle: "",
    seoDescription: "",
    options: [],
    variants: [],
  };
}
