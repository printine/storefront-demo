import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";

const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
const PERIOD_MS = 30_000;
const MIN_KEY_BYTES = 20;
const MAX_KEY_BYTES = 64;

export type TotpVerificationOptions = { nowMs?: number; lastStep?: number };

function encodeBase32(bytes: Uint8Array) {
  let value = 0, bits = 0, encoded = "";
  for (const byte of bytes) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      bits -= 5;
      encoded += ALPHABET[(value >>> bits) & 31];
    }
    value &= (1 << bits) - 1;
  }
  if (bits) encoded += ALPHABET[(value << (5 - bits)) & 31];
  return encoded;
}

function decodeBase32(secret: string): Buffer {
  // Only canonical, unpadded Base32 is provisioned. Check bounds before normalization.
  if (typeof secret !== "string" || secret.length < 32 || secret.length > 103 || !/^[A-Z2-7]+$/i.test(secret)) {
    throw new Error("Invalid authenticator secret.");
  }
  const normalized = secret.toUpperCase();
  let value = 0, bits = 0;
  const bytes: number[] = [];
  for (const char of normalized) {
    value = (value << 5) | ALPHABET.indexOf(char);
    bits += 5;
    if (bits >= 8) {
      bits -= 8;
      bytes.push((value >>> bits) & 255);
    }
    value &= (1 << bits) - 1;
  }
  if (bits >= 5 || value !== 0 || bytes.length < MIN_KEY_BYTES || bytes.length > MAX_KEY_BYTES) {
    throw new Error("Invalid authenticator secret.");
  }
  return Buffer.from(bytes);
}

function validTime(timeMs: number) {
  return Number.isSafeInteger(timeMs) && timeMs >= 0;
}

function codeForStep(key: Buffer, step: number, digits: number) {
  const movingFactor = Buffer.alloc(8);
  movingFactor.writeBigUInt64BE(BigInt(step));
  const digest = createHmac("sha1", key).update(movingFactor).digest();
  const offset = digest[digest.length - 1] & 15;
  return String((digest.readUInt32BE(offset) & 0x7fffffff) % 10 ** digits).padStart(digits, "0");
}

export function generateTotpSecret(): string {
  const bytes = randomBytes(MIN_KEY_BYTES);
  try { return encodeBase32(bytes); }
  finally { bytes.fill(0); }
}

// RFC 6238 / RFC 4226: SHA-1 HOTP with an eight-byte, 30-second moving factor.
// https://datatracker.ietf.org/doc/html/rfc6238#section-4
export function totpCode(secret: string, timeMs: number, digits = 6): string {
  if (!validTime(timeMs)) throw new RangeError("Invalid authenticator timestamp.");
  if (digits !== 6 && digits !== 8) throw new RangeError("Authenticator codes use six or eight digits.");
  const key = decodeBase32(secret);
  try { return codeForStep(key, Math.floor(timeMs / PERIOD_MS), digits); }
  finally { key.fill(0); }
}

/** The caller must atomically persist the returned step before authorizing an action. */
export function verifyTotp(secret: string, code: unknown, { nowMs = Date.now(), lastStep = -1 }: TotpVerificationOptions = {}): number | null {
  if (typeof code !== "string" || code.length !== 6 || !/^[0-9]{6}$/.test(code) ||
      !validTime(nowMs) || !Number.isSafeInteger(lastStep) || lastStep < -1) return null;
  let key: Buffer;
  try { key = decodeBase32(secret); }
  catch { return null; }
  const current = Math.floor(nowMs / PERIOD_MS);
  const submitted = Buffer.from(code, "ascii");
  let match: number | null = null;
  let replay = false;
  try {
    // Scan the complete bounded window: do not stop on the first matching value.
    for (let step = Math.max(0, current - 1); step <= current + 1; step++) {
      const expected = Buffer.from(codeForStep(key, step, 6), "ascii");
      const matches = timingSafeEqual(expected, submitted);
      expected.fill(0);
      if (matches && step <= lastStep) replay = true;
      if (matches && step > lastStep) match = step;
    }
    // A numeric collision with a consumed adjacent step must not authorize a replay.
    return replay ? null : match;
  } finally {
    key.fill(0);
    submitted.fill(0);
  }
}
