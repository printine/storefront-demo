export type PersonalizationMode = "ready_to_buy" | "easy_customize" | "full_custom";

export type ArtworkKind = "shirt" | "hoodie" | "mug" | "bag" | "phone" | "notebook" | "cap" | "canvas";

export type FieldType =
  | "image"
  | "text"
  | "textarea"
  | "color"
  | "select"
  | "radio"
  | "date"
  | "number";

export type TemplateField = {
  id: string;
  key: string;
  label: string;
  type: FieldType;
  required?: boolean;
  default?: string;
  maxLength?: number;
  helpText?: string;
  values?: { label: string; value: string; hex?: string }[];
};

export type EasyTemplate = {
  id: string;
  name: string;
  fields: TemplateField[];
};

export type ProductOption = {
  name: string;
  values: { value: string; colorHex?: string }[];
};

export type ProductVariant = {
  id: string;
  title: string;
  sku: string;
  price: number;
  compareAt?: number;
  optionValues: Record<string, string>;
};

export type StoreProduct = {
  id: string;
  slug: string;
  title: string;
  subtitle?: string;
  description: string;
  details: string;
  production: string;
  returns: string;
  category: string;
  collection: string;
  tags: string[];
  fromPrice: number;
  compareAt?: number;
  rating: number;
  reviews: number;
  personalizationModes: PersonalizationMode[];
  defaultMode: PersonalizationMode;
  template?: EasyTemplate;
  options: ProductOption[];
  variants: ProductVariant[];
  cardKind: ArtworkKind;
  badge?: string;
};

export type CartItem = {
  id: string;
  productId: string;
  variantId: string;
  quantity: number;
  designSessionId?: string;
  designReference?: string;
  previewUrl?: string;
  specificationTitle?: string;
  personalizationMode?: Exclude<PersonalizationMode, "ready_to_buy">;
  snapshot?: Record<string, string>;
};

export type Address = {
  id: string;
  firstName: string;
  lastName: string;
  phone: string;
  country: string;
  address1: string;
  address2?: string;
  city: string;
  state: string;
  postal: string;
  isDefault?: boolean;
};

export type ConsumerStatus =
  | "Order confirmed"
  | "In production"
  | "Produced"
  | "Preparing shipment"
  | "Partially shipped"
  | "Shipped"
  | "Delivered"
  | "Needs attention";
export type OrderConsumerStatus = ConsumerStatus | "Cancelled" | "Awaiting payment" | "Payment not completed";
export type OrderPaymentStatus = "not_required" | "pending" | "paid" | "expired";

export type StoreOrder = {
  fulfillmentPending?: boolean;
  orderNo: string;
  email: string;
  shippingMethod?: string;
  date: string;
  items: {
    title: string;
    variant: string;
    quantity: number;
    unitPrice: number;
    previewLabel: string;
    productId?: string;
    variantId?: string;
    imageUrl?: string | null;
    personalizationMode?: "full_custom" | "easy_customize";
    previewUrl?: string;
    snapshot?: Record<string, string>;
  }[];
  subtotal: number;
  shipping: number;
  total: number;
  address: Address;
  status: OrderConsumerStatus;
  paymentStatus: OrderPaymentStatus;
  paidAt?: number;
  tracking?: string;
  fulfillments?: {
    id: string;
    provider: "store" | "printine";
    status: "unfulfilled" | "in_progress" | "on_hold" | "fulfilled" | "delivered" | "cancelled";
    items: { index: number; quantity: number }[];
    tracking: { carrier: string; number: string }[];
    shippingSummary?: import("./printine-shipments").PrintineShippingSummary;
    shipments?: import("./printine-shipments").PrintineShipment[];
    changeSummary?: import("./printine-changes").PrintineChangeSummary;
  }[];
  timeline: { title: string; detail: string }[];
};

export type CustomerProfile = {
  firstName: string;
  lastName: string;
  email: string;
  phone: string;
};
