
export type ProductStatus = "draft" | "active";

export type ProductOption = {
  name: string;
  values: { value: string; colorHex?: string }[];
};
export type ProductVariant = {
  title: string;
  sku: string;
  price: number;
  compareAt?: number;
  status: ProductStatus;
  printineVariantId?: string;
};

export type Product = {
  id: string;
  title: string;
  description: string;
  slug: string;
  status: ProductStatus;
  isPod: boolean;
  printineModelId?: string;
  categories: string[];
  collections: string[];
  tags: string[];
  attributes: string;
  nonSellingAttributes: string;
  seoTitle: string;
  seoDescription: string;
  options: ProductOption[];
  variants: ProductVariant[];
};

export type PrintineModel = {
  id: string;
  name: string;
  category: string;
  method: string;
  fromPrice: number;
  colors: number;
  sizes: number;
  imageLabel: string;
  tags: string[];
  handling: string;
  description: string;
  colorNames: string[];
  sizeNames: string[];
};
