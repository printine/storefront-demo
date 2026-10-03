import { cleanText } from "./http";
import { normalizeCountryCode } from "@/lib/countries";

export type AddressRow = {
  id: string;
  customer_id: string;
  first_name: string;
  last_name: string;
  phone: string;
  country: string;
  address1: string;
  address2: string;
  city: string;
  state: string;
  postal: string;
  is_default: number;
  created_at: number;
  updated_at: number;
};

export const ADDRESS_COLUMNS = "id, customer_id, first_name, last_name, phone, country, address1, address2, city, state, postal, is_default, created_at, updated_at";

export function publicAddress(row: AddressRow) {
  return {
    id: row.id,
    firstName: row.first_name,
    lastName: row.last_name,
    phone: row.phone,
    country: row.country,
    address1: row.address1,
    address2: row.address2,
    city: row.city,
    state: row.state,
    postal: row.postal,
    isDefault: row.is_default === 1,
  };
}

function optionalText(value: unknown, max: number): string | null {
  return typeof value === "string" && value.trim().length <= max ? value.trim() : null;
}

export function parseAddress(value: Record<string, unknown> | null) {
  if (!value) return null;
  const firstName = cleanText(value.firstName, 100);
  const lastName = cleanText(value.lastName, 100);
  const country = normalizeCountryCode(cleanText(value.country, 100) ?? "");
  const address1 = cleanText(value.address1, 180);
  const city = cleanText(value.city, 100);
  const postal = cleanText(value.postal, 30);
  const phone = optionalText(value.phone, 50);
  const address2 = optionalText(value.address2, 180);
  const state = optionalText(value.state, 100);
  if (!firstName || !lastName || !country || !address1 || !city || !postal || phone === null || address2 === null || state === null) return null;
  return { firstName, lastName, phone, country, address1, address2, city, state, postal };
}
