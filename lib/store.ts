"use client";

import { useSyncExternalStore } from "react";
import type { CartItem, CustomerProfile } from "./types";

const CART_KEY = "canvas-cart";
const AUTH_KEY = "canvas-auth";

type AuthState = CustomerProfile | null;

let cart: CartItem[] = [];
let auth: AuthState = null;
let authReady = false;
const listeners = new Set<() => void>();

let snapshot: {
  cart: CartItem[];
  auth: AuthState;
  authReady: boolean;
} = { cart, auth, authReady };

function refreshSnapshot() {
  snapshot = { cart, auth, authReady };
}

function emit() {
  refreshSnapshot();
  listeners.forEach((l) => l());
}

function load() {
  if (typeof window === "undefined") return;
  cart = read(CART_KEY, cart);
  localStorage.removeItem(AUTH_KEY);
  localStorage.removeItem("canvas-orders");
}

function persist() {
  if (typeof window === "undefined") return;
  localStorage.setItem(CART_KEY, JSON.stringify(cart));
}

function read<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

const empty = {
  cart: [] as CartItem[],
  auth: null as AuthState,
  authReady: false,
};

type CustomerResponse = { customer: { firstName: string; lastName: string; email: string; phone: string } };

async function accountRequest(path: string, options: RequestInit = {}) {
  const response = await fetch(`/api/store/account${path}`, {
    ...options, credentials: "same-origin", cache: "no-store",
    headers: { ...(options.body ? { "Content-Type": "application/json" } : {}), "x-printine-request": "1", ...options.headers },
  });
  const body = await response.json() as CustomerResponse & { error?: string };
  if (!response.ok) throw new Error(body.error || `Request failed (${response.status}).`);
  return body;
}

export async function hydrateStore() {
  load();
  emit();
  try {
    const result = await accountRequest("/me");
    auth = result.customer;
  } catch {
    auth = null;
  } finally {
    authReady = true;
    emit();
  }
}

export function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function getSnapshot() {
  return snapshot;
}

export function useStore() {
  return useSyncExternalStore(subscribe, getSnapshot, () => empty);
}

export function addToCart(item: Omit<CartItem, "id">) {
  const existing = cart.find((line) => line.productId === item.productId && line.variantId === item.variantId &&
    (item.personalizationMode === "full_custom"
      ? line.personalizationMode === "full_custom" && line.designSessionId === item.designSessionId
      : !item.personalizationMode && !line.personalizationMode));
  cart = existing
    ? cart.map((line) => line.id === existing.id ? (item.personalizationMode === "full_custom"
      ? { ...line, ...item, quantity: line.quantity }
      : { ...line, quantity: Math.min(99, line.quantity + item.quantity) }) : line)
    : [...cart, { ...item, quantity: Math.min(99, item.quantity), id: `li_${crypto.randomUUID()}` }];
  persist();
  emit();
}

export function updateQty(id: string, quantity: number) {
  cart = cart.map((i) => (i.id === id ? { ...i, quantity: Math.min(99, Math.max(1, quantity)) } : i));
  persist();
  emit();
}

export function removeItem(id: string) {
  cart = cart.filter((i) => i.id !== id);
  persist();
  emit();
}

export function clearCart() {
  cart = [];
  persist();
  emit();
}

export async function signIn(email: string, password: string) {
  const result = await accountRequest("/login", { method: "POST", body: JSON.stringify({ email, password }) });
  auth = result.customer;
  emit();
}

export async function register(profile: CustomerProfile, password: string) {
  const result = await accountRequest("/register", { method: "POST", body: JSON.stringify({ ...profile, password }) });
  auth = result.customer;
  emit();
}

export async function signOut() {
  await accountRequest("/logout", { method: "POST" });
  auth = null;
  emit();
}

export async function saveProfile(profile: CustomerProfile) {
  const result = await accountRequest("/me", { method: "PATCH", body: JSON.stringify(profile) });
  auth = result.customer;
  emit();
}

export async function changeCustomerPassword(currentPassword: string, newPassword: string) {
  await accountRequest("/password", { method: "POST", body: JSON.stringify({ currentPassword, newPassword }) });
  auth = null;
  emit();
}

export function newDesignSession() {
  return `ds_${crypto.randomUUID()}`;
}
