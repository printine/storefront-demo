
export type ProductStatus = "draft" | "active";

export type PaymentStatus =
  | "pending"
  | "paid"
  | "partially_refunded"
  | "refunded"
  | "failed";

export type PrintineSubmissionStatus =
  | "not_submitted"
  | "submitting"
  | "submitted"
  | "failed";

export type FulfillmentStatus =
  | "unfulfilled"
  | "in_production"
  | "produced"
  | "shipped"
  | "delivered"
  | "exception"
  | "cancelled";

export type DeliveryStatus = "pending" | "in_transit" | "delivered" | "exception";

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

export type Order = {
  id: string;
  orderNo: string;
  date: string;
  customerName: string;
  customerEmail: string;
  customerOrders: number;
  total: number;
  subtotal: number;
  shipping: number;
  payment: PaymentStatus;
  printine: PrintineSubmissionStatus;
  fulfillment: FulfillmentStatus;
  delivery: DeliveryStatus | null;
  printineOrderId?: string;
  tracking?: string;
  error?: string;
  guest: boolean;
  item: {
    title: string;
    variant: string;
    sku: string;
    unitPrice: number;
    qty: number;
    isPod: boolean;
    artworkName: string;
  };
  address: {
    firstName: string;
    lastName: string;
    phone: string;
    country: string;
    address1: string;
    city: string;
    state: string;
    postal: string;
  };
  timeline: { time: string; title: string; detail?: string }[];
};
