import { readFileSync } from "node:fs";
// Committed DC public FC fixtures, copied without changing quotes/hashes/timestamps.
export const publicFixtures = JSON.parse(readFileSync(new URL("../fixtures/fulfillment-quote-fc-p02.json", import.meta.url), "utf8"));
export const fixtureNow = Date.parse("2026-12-03T12:03:00Z");
export function fcResponse(id = "case-02") { return structuredClone(publicFixtures.scenarios.find(s => s.id === id).fc); }
export function unifiedQuote() { return fcResponse().data.quote; }
export function includedQuote() { return fcResponse("case-05").data.quote; }
