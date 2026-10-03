import test from "node:test";
import assert from "node:assert/strict";
import { checkoutRequestFingerprint } from "../lib/server/order-idempotency.ts";

const request = () => ({
  cart: [{ productId: "prod_1", variantId: "var_1", quantity: 1, personalizationMode: "full_custom", designSessionId: "cd_1", designReference: "2" }],
  quoteId: "shipq_1",
  email: "customer@example.com",
  address: { firstName: "Ada", lastName: "Lovelace", address1: "12 Example St", city: "London", country: "GB", postal: "SW1A 1AA" },
});

test("checkout fingerprint is independent of JSON object property order", () => {
  const first = request();
  const reordered = {
    address: { postal: "SW1A 1AA", country: "GB", city: "London", address1: "12 Example St", lastName: "Lovelace", firstName: "Ada" },
    email: first.email,
    quoteId: first.quoteId,
    cart: [{ designReference: "2", designSessionId: "cd_1", personalizationMode: "full_custom", quantity: 1, variantId: "var_1", productId: "prod_1" }],
  };
  assert.equal(checkoutRequestFingerprint(first), checkoutRequestFingerprint(reordered));
});

test("checkout fingerprint changes with the design, quote, or delivery details", () => {
  const original = request();
  const fingerprint = checkoutRequestFingerprint(original);
  assert.notEqual(fingerprint, checkoutRequestFingerprint({ ...original, cart: [{ ...original.cart[0], designReference: "3" }] }));
  assert.notEqual(fingerprint, checkoutRequestFingerprint({ ...original, quoteId: "shipq_2" }));
  assert.notEqual(fingerprint, checkoutRequestFingerprint({ ...original, address: { ...original.address, address1: "14 Example St" } }));
});
