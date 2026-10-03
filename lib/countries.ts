import countries from "i18n-iso-countries";
import english from "i18n-iso-countries/langs/en.json";

countries.registerLocale(english);

const displayNames = new Intl.DisplayNames(["en"], { type: "region" });

export const COUNTRIES = Object.keys(countries.getAlpha2Codes())
  .map((code) => ({ code, name: displayNames.of(code) || code }))
  .sort((left, right) => left.name.localeCompare(right.name));

const validCodes = new Set(COUNTRIES.map((country) => country.code));

export function normalizeCountryCode(value: string): string | null {
  const trimmed = value.trim();
  const code = trimmed.length === 2 ? trimmed.toUpperCase() : countries.getAlpha2Code(trimmed, "en");
  return code && validCodes.has(code) ? code : null;
}

export function countryName(code: string): string {
  return COUNTRIES.find((country) => country.code === code)?.name ?? code;
}
