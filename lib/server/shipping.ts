import { createHash, randomUUID } from "node:crypto";
import { COUNTRIES, normalizeCountryCode } from "@/lib/countries";
import { getDb } from "@/lib/server/db";
import { withTransaction } from "@/lib/server/catalog";

export type ShippingOption = {
  id: string; name: string; serviceCode: string; active: boolean; priceCents: number;
  freeOverCents: number | null; minDays: number; maxDays: number;
};
export type ShippingZone = { id: string; name: string; active: boolean; countries: string[]; options: ShippingOption[] };
export type ShippingConfig = { version: number; zones: ShippingZone[] };
export type ShippingCartLine = {
  productId: string; variantId: string; quantity: number;
  personalizationMode?: "full_custom"; designSessionId?: string; designReference?: string;
};
export type StoreCartLine = Omit<ShippingCartLine, "personalizationMode"> & { personalizationMode?: "full_custom" | "easy_customize" };
export type ShippingDestination = { countryCode: string; state: string; postal: string };
export type ShippingQuoteOption = { quoteId: string; id: string; name: string; priceCents: number; currency: "USD"; minDays: number; maxDays: number };

type MetaRow = { version: number };
type ZoneRow = { id: string; name: string; active: number };
type CountryRow = { zone_id: string; country_code: string };
type OptionRow = { id: string; zone_id: string; name: string; service_code: string; active: number; price_cents: number; free_over_cents: number | null; min_days: number; max_days: number };
type QuoteRow = { config_version: number; cart_hash: string; destination_hash: string; option_id: string; subtotal_cents: number; shipping_cents: number; expires_at: number };
const idPattern = /^[a-zA-Z0-9_-]{1,80}$/;
const QUOTE_LIFETIME_SECONDS = 15 * 60;

export function readShippingConfig(db = getDb()): ShippingConfig {
  const meta = db.prepare("SELECT version FROM shipping_meta WHERE id = 1").get() as MetaRow;
  const zones = db.prepare("SELECT id, name, active FROM shipping_zones ORDER BY sort_order, name").all() as ZoneRow[];
  const countries = db.prepare("SELECT zone_id, country_code FROM shipping_zone_countries ORDER BY country_code").all() as CountryRow[];
  const options = db.prepare("SELECT id, zone_id, name, service_code, active, price_cents, free_over_cents, min_days, max_days FROM shipping_options ORDER BY sort_order, name").all() as OptionRow[];
  return { version: meta.version, zones: zones.map((zone) => ({
    id: zone.id, name: zone.name, active: Boolean(zone.active),
    countries: countries.filter((item) => item.zone_id === zone.id).map((item) => item.country_code),
    options: options.filter((item) => item.zone_id === zone.id).map((item) => ({
      id: item.id, name: item.name, serviceCode: item.service_code, active: Boolean(item.active),
      priceCents: item.price_cents, freeOverCents: item.free_over_cents, minDays: item.min_days, maxDays: item.max_days,
    })),
  })) };
}

function validMoney(value: unknown): value is number {
  return Number.isInteger(value) && Number(value) >= 0 && Number(value) <= 100_000_000;
}

export function parseShippingConfig(value: unknown): ShippingConfig | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const body = value as Record<string, unknown>;
  if (!Number.isInteger(body.version) || !Array.isArray(body.zones) || body.zones.length > 30) return null;
  const zoneIds = new Set<string>();
  const optionIds = new Set<string>();
  const countryCodes = new Set<string>();
  const zones: ShippingZone[] = [];
  for (const raw of body.zones) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
    const zone = raw as Record<string, unknown>;
    if (typeof zone.id !== "string" || !idPattern.test(zone.id) || zoneIds.has(zone.id) ||
        typeof zone.name !== "string" || !zone.name.trim() || zone.name.trim().length > 80 ||
        typeof zone.active !== "boolean" || !Array.isArray(zone.countries) || zone.countries.length > COUNTRIES.length ||
        !Array.isArray(zone.options) || zone.options.length > 12) return null;
    zoneIds.add(zone.id);
    const countries: string[] = [];
    for (const code of zone.countries) {
      if (typeof code !== "string" || normalizeCountryCode(code) !== code || countryCodes.has(code)) return null;
      countryCodes.add(code); countries.push(code);
    }
    if (zone.active && countries.length === 0) return null;
    const options: ShippingOption[] = [];
    const names = new Set<string>();
    for (const rawOption of zone.options) {
      if (!rawOption || typeof rawOption !== "object" || Array.isArray(rawOption)) return null;
      const option = rawOption as Record<string, unknown>;
      if (typeof option.id !== "string" || !idPattern.test(option.id) || optionIds.has(option.id) ||
          typeof option.name !== "string" || !option.name.trim() || option.name.trim().length > 80 ||
          names.has(option.name.trim().toLowerCase()) || typeof option.serviceCode !== "string" ||
          !/^[a-zA-Z0-9_.:-]{1,80}$/.test(option.serviceCode) || typeof option.active !== "boolean" ||
          !validMoney(option.priceCents) ||
          (option.freeOverCents !== null && !validMoney(option.freeOverCents)) ||
          !Number.isInteger(option.minDays) || Number(option.minDays) < 1 || Number(option.minDays) > 365 ||
          !Number.isInteger(option.maxDays) || Number(option.maxDays) < Number(option.minDays) || Number(option.maxDays) > 365) return null;
      optionIds.add(option.id); names.add(option.name.trim().toLowerCase());
      options.push({ id: option.id, name: option.name.trim(), serviceCode: option.serviceCode, active: option.active,
        priceCents: option.priceCents, freeOverCents: option.freeOverCents, minDays: option.minDays as number, maxDays: option.maxDays as number });
    }
    if (zone.active && !options.some((option) => option.active)) return null;
    zones.push({ id: zone.id, name: zone.name.trim(), active: zone.active, countries, options });
  }
  return { version: body.version as number, zones };
}

export function saveShippingConfig(input: ShippingConfig, db = getDb()): ShippingConfig | null {
  const saved = withTransaction(db, () => {
    const current = db.prepare("SELECT version FROM shipping_meta WHERE id = 1").get() as MetaRow;
    if (current.version !== input.version) return false;
    db.prepare("DELETE FROM shipping_options").run();
    db.prepare("DELETE FROM shipping_zone_countries").run();
    db.prepare("DELETE FROM shipping_zones").run();
    const insertZone = db.prepare("INSERT INTO shipping_zones (id, name, active, sort_order) VALUES (?, ?, ?, ?)");
    const insertCountry = db.prepare("INSERT INTO shipping_zone_countries (zone_id, country_code) VALUES (?, ?)");
    const insertOption = db.prepare("INSERT INTO shipping_options (id, zone_id, name, service_code, active, price_cents, free_over_cents, min_days, max_days, sort_order) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)");
    input.zones.forEach((zone, zoneIndex) => {
      insertZone.run(zone.id, zone.name, zone.active ? 1 : 0, zoneIndex);
      zone.countries.forEach((code) => insertCountry.run(zone.id, code));
      zone.options.forEach((option, optionIndex) => insertOption.run(option.id, zone.id, option.name, option.serviceCode, option.active ? 1 : 0,
        option.priceCents, option.freeOverCents, option.minDays, option.maxDays, optionIndex));
    });
    db.prepare("UPDATE shipping_meta SET version = version + 1, updated_at = ? WHERE id = 1").run(Math.floor(Date.now() / 1000));
    return true;
  });
  return saved ? readShippingConfig(db) : null;
}

export function availableCountries(db = getDb()) {
  const active = new Set(readShippingConfig(db).zones.filter((zone) => zone.active && zone.options.some((option) => option.active)).flatMap((zone) => zone.countries));
  return COUNTRIES.filter((country) => active.has(country.code));
}

export function parseCart(value: unknown, db?: ReturnType<typeof getDb>, allowEasy?: false): ShippingCartLine[] | null;
export function parseCart(value: unknown, db: ReturnType<typeof getDb>, allowEasy: true): StoreCartLine[] | null;
export function parseCart(value: unknown, db = getDb(), allowEasy = false): StoreCartLine[] | null {
  if (!Array.isArray(value) || value.length < 1 || value.length > 50) return null;
  const lines: StoreCartLine[] = [];
  const seen = new Set<string>();
  const purchasable = db.prepare(`SELECT p.source_kind, p.customization_mode FROM store_products p JOIN store_product_variants v ON v.product_id = p.id
    WHERE p.id = ? AND v.id = ? AND p.source_kind IN ('manual', 'model', 'design_product') AND p.status = 'published'
      AND v.status = 'active' AND v.price_cents IS NOT NULL`);
  for (const raw of value) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
    const line = raw as Record<string, unknown>;
    if (typeof line.productId !== "string" || typeof line.variantId !== "string" ||
        !idPattern.test(line.productId) || !idPattern.test(line.variantId) ||
        !Number.isInteger(line.quantity) || Number(line.quantity) < 1 || Number(line.quantity) > 99) return null;
    const product = purchasable.get(line.productId, line.variantId) as { source_kind: "manual" | "model" | "design_product"; customization_mode: string } | undefined;
    if (!product) return null;
    if (product.source_kind === "design_product") {
      if (product.customization_mode === "ready_to_buy") {
        if (line.personalizationMode !== undefined || line.designSessionId !== undefined || line.designReference !== undefined || seen.has(line.variantId)) return null;
        seen.add(line.variantId);
        lines.push({ productId: line.productId, variantId: line.variantId, quantity: line.quantity as number });
      } else {
        if (!allowEasy || product.customization_mode !== "easy_customize" || line.personalizationMode !== "easy_customize" ||
          typeof line.designSessionId !== "string" || !/^ec_[a-f0-9-]{36}$/.test(line.designSessionId) || line.designReference !== "1" || seen.has(line.designSessionId)) return null;
        seen.add(line.designSessionId);
        lines.push({ productId: line.productId, variantId: line.variantId, quantity: line.quantity as number,
          personalizationMode: "easy_customize", designSessionId: line.designSessionId, designReference: "1" });
      }
    } else if (product.source_kind === "model") {
      if (product.customization_mode !== "full_custom" || line.personalizationMode !== "full_custom" ||
          typeof line.designSessionId !== "string" || !/^cd_[a-f0-9-]{36}$/.test(line.designSessionId) ||
          typeof line.designReference !== "string" || !/^[1-9]\d{0,8}$/.test(line.designReference) ||
          Number(line.designReference) < 2 || seen.has(line.designSessionId)) return null;
      seen.add(line.designSessionId);
      lines.push({ productId: line.productId, variantId: line.variantId, quantity: line.quantity as number,
        personalizationMode: "full_custom", designSessionId: line.designSessionId, designReference: line.designReference });
    } else {
      if (line.personalizationMode !== undefined || line.designSessionId !== undefined || line.designReference !== undefined || seen.has(line.variantId)) return null;
      seen.add(line.variantId);
      lines.push({ productId: line.productId, variantId: line.variantId, quantity: line.quantity as number });
    }
  }
  return lines;
}

export function parseDestination(value: unknown): ShippingDestination | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const destination = value as Record<string, unknown>;
  const countryCode = typeof destination.countryCode === "string" ? normalizeCountryCode(destination.countryCode) : null;
  if (!countryCode || typeof destination.state !== "string" || destination.state.length > 100 ||
      typeof destination.postal !== "string" || destination.postal.length > 30) return null;
  return { countryCode, state: destination.state.trim(), postal: destination.postal.trim() };
}

function subtotalCents(cart: ShippingCartLine[], db = getDb()) {
  const price = db.prepare("SELECT price_cents FROM store_product_variants WHERE product_id = ? AND id = ?");
  return cart.reduce((sum, line) => {
    const variant = price.get(line.productId, line.variantId) as { price_cents: number } | undefined;
    if (!variant || variant.price_cents === null) throw new Error("Cart product is unavailable.");
    return sum + variant.price_cents * line.quantity;
  }, 0);
}

function digest(value: unknown) {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex");
}

function cartHash(cart: ShippingCartLine[]) {
  return digest([...cart].sort((a, b) => `${a.productId}:${a.variantId}:${a.designSessionId ?? ""}`.localeCompare(`${b.productId}:${b.variantId}:${b.designSessionId ?? ""}`)));
}

function destinationHash(destination: ShippingDestination) {
  return digest([destination.countryCode, destination.state.toUpperCase(), destination.postal.toUpperCase()]);
}

function eligibleOptions(config: ShippingConfig, destination: ShippingDestination, subtotal: number) {
  const zone = config.zones.find((item) => item.active && item.countries.includes(destination.countryCode));
  return zone?.options.filter((option) => option.active).map((option) => ({
    option, priceCents: option.freeOverCents !== null && subtotal >= option.freeOverCents ? 0 : option.priceCents,
  })) ?? [];
}

export function createShippingQuotes(cart: ShippingCartLine[], destination: ShippingDestination, db = getDb()) {
  const config = readShippingConfig(db);
  const subtotal = subtotalCents(cart, db);
  const eligible = eligibleOptions(config, destination, subtotal);
  const now = Math.floor(Date.now() / 1000);
  db.prepare("DELETE FROM shipping_quotes WHERE expires_at < ?").run(now);
  const insert = db.prepare("INSERT INTO shipping_quotes (id, config_version, cart_hash, destination_hash, option_id, subtotal_cents, shipping_cents, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)");
  const options: ShippingQuoteOption[] = eligible.map(({ option, priceCents }) => {
    const quoteId = `shipq_${randomUUID()}`;
    insert.run(quoteId, config.version, cartHash(cart), destinationHash(destination), option.id, subtotal, priceCents, now + QUOTE_LIFETIME_SECONDS);
    return { quoteId, id: option.id, name: option.name, priceCents, currency: "USD", minDays: option.minDays, maxDays: option.maxDays };
  });
  options.sort((a, b) => a.priceCents - b.priceCents);
  return { options, subtotalCents: subtotal, currency: "USD" as const };
}

export function validateShippingQuote(quoteId: string, cart: ShippingCartLine[], destination: ShippingDestination, db = getDb()) {
  const quote = db.prepare("SELECT config_version, cart_hash, destination_hash, option_id, subtotal_cents, shipping_cents, expires_at FROM shipping_quotes WHERE id = ?").get(quoteId) as QuoteRow | undefined;
  if (!quote || quote.expires_at <= Math.floor(Date.now() / 1000) || quote.cart_hash !== cartHash(cart) ||
      quote.destination_hash !== destinationHash(destination)) return null;
  const config = readShippingConfig(db);
  if (config.version !== quote.config_version) return null;
  const subtotal = subtotalCents(cart, db);
  const match = eligibleOptions(config, destination, subtotal).find(({ option }) => option.id === quote.option_id);
  if (!match || subtotal !== quote.subtotal_cents || match.priceCents !== quote.shipping_cents) return null;
  return { optionId: match.option.id, name: match.option.name, subtotalCents: subtotal, shippingCents: match.priceCents,
    totalCents: subtotal + match.priceCents, currency: "USD" as const, minDays: match.option.minDays, maxDays: match.option.maxDays };
}
