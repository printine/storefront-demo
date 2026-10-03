"use client";

import type { Address } from "./types";

type AddressInput = Omit<Address, "id">;

async function addressRequest<T>(path: string, options: RequestInit = {}): Promise<T> {
  const response = await fetch(`/api/store/account/addresses${path}`, {
    ...options,
    credentials: "same-origin",
    cache: "no-store",
    headers: {
      ...(options.body ? { "Content-Type": "application/json" } : {}),
      "x-printine-request": "1",
      ...options.headers,
    },
  });
  const data = await response.json() as T & { error?: string };
  if (!response.ok) throw new Error(data.error || `Request failed (${response.status}).`);
  return data;
}

export async function listAddresses(): Promise<Address[]> {
  const result = await addressRequest<{ addresses: Address[] }>("");
  return result.addresses;
}

export async function createAddress(address: AddressInput): Promise<Address> {
  const result = await addressRequest<{ address: Address }>("", { method: "POST", body: JSON.stringify(address) });
  return result.address;
}

export async function updateAddress(id: string, address: Partial<AddressInput>): Promise<Address> {
  const result = await addressRequest<{ address: Address }>(`/${encodeURIComponent(id)}`, { method: "PATCH", body: JSON.stringify(address) });
  return result.address;
}

export async function deleteAddress(id: string): Promise<void> {
  await addressRequest<{ ok: boolean }>(`/${encodeURIComponent(id)}`, { method: "DELETE" });
}
