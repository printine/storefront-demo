"use client";

import { useSyncExternalStore } from "react";
import type { CartItem, CustomerProfile } from "./types";

const CART_KEY = "canvas-cart";
const MERGE_KEY = "canvas-cart-merge-id";
const AUTH_KEY = "canvas-auth";

type AuthState = (CustomerProfile & { id: string; hasPassword?: boolean; googleLinked?: boolean }) | null;
type CustomerResponse = { customer: NonNullable<AuthState> };
type CartResponse = { cart: CartItem[] };

let cart: CartItem[] = [];
let auth: AuthState = null;
let authReady = false;
let cartSyncError = "";
let hydrateTask: Promise<void> | null = null;
let pendingGuestMerge = false;
let mutationQueue: Promise<void> = Promise.resolve();
const listeners = new Set<() => void>();

let snapshot: { cart: CartItem[]; auth: AuthState; authReady: boolean; cartSyncError: string } = { cart, auth, authReady, cartSyncError };
const empty = { cart: [] as CartItem[], auth: null as AuthState, authReady: false, cartSyncError: "" };

function emit() {
  snapshot = { cart, auth, authReady, cartSyncError };
  listeners.forEach((listener) => listener());
}

function read<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) as T : fallback;
  } catch { return fallback; }
}

function loadGuestCart() {
  if (typeof window === "undefined") return;
  const saved = read<unknown>(CART_KEY, []);
  cart = Array.isArray(saved) ? saved.filter((item): item is CartItem => Boolean(item) && typeof item === "object" &&
    typeof item.id === "string" && typeof item.productId === "string" && typeof item.variantId === "string" &&
    Number.isInteger(item.quantity) && item.quantity >= 1 && item.quantity <= 99).slice(0, 50) : [];
  localStorage.removeItem(AUTH_KEY);
  localStorage.removeItem("canvas-orders");
}

function persistGuestCart() {
  if (typeof window === "undefined") return;
  localStorage.setItem(CART_KEY, JSON.stringify(cart));
  localStorage.removeItem(MERGE_KEY);
}

async function request<T>(path: string, options: RequestInit = {}): Promise<T> {
  const response = await fetch(`/api/store/account${path}`, {
    ...options, credentials: "same-origin", cache: "no-store",
    headers: { ...(options.body ? { "Content-Type": "application/json" } : {}), "x-printine-request": "1", ...options.headers },
  });
  const body = await response.json().catch(() => ({})) as T & { error?: string };
  if (!response.ok) throw new Error(body.error || `Request failed (${response.status}).`);
  return body;
}

function mutationId() { return `cm_${crypto.randomUUID()}`; }

async function mergeGuestCart(): Promise<void> {
  if (!auth || !pendingGuestMerge) return;
  const accountId = auth.id;
  let id = localStorage.getItem(MERGE_KEY);
  if (!id || !/^cm_[a-f0-9-]{36}$/.test(id)) {
    id = mutationId();
    localStorage.setItem(MERGE_KEY, id);
  }
  const result = await request<CartResponse>("/cart", { method: "POST", body: JSON.stringify({ action: "merge", mutationId: id, lines: cart }) });
  if (auth?.id !== accountId) return;
  cart = result.cart;
  localStorage.removeItem(CART_KEY);
  localStorage.removeItem(MERGE_KEY);
  pendingGuestMerge = false;
  cartSyncError = "";
  emit();
}

async function loadAccountCart(): Promise<void> {
  if (!auth) return;
  if (pendingGuestMerge) await mergeGuestCart();
  if (!auth) return;
  const accountId = auth.id;
  const result = await request<CartResponse>("/cart");
  if (auth?.id !== accountId) return;
  cart = result.cart;
  cartSyncError = "";
  emit();
}

export function hydrateStore(): Promise<void> {
  if (hydrateTask) return hydrateTask;
  loadGuestCart();
  pendingGuestMerge = true;
  emit();
  hydrateTask = (async () => {
    try {
      const result = await request<CustomerResponse>("/me");
      auth = result.customer;
      await loadAccountCart();
    } catch (cause) {
      if (auth) cartSyncError = cause instanceof Error ? cause.message : "Could not sync your bag.";
      else auth = null;
    } finally {
      authReady = true;
      emit();
    }
  })();
  return hydrateTask;
}

export function subscribe(listener: () => void) { listeners.add(listener); return () => listeners.delete(listener); }
export function getSnapshot() { return snapshot; }
export function useStore() { return useSyncExternalStore(subscribe, getSnapshot, () => empty); }

function queue<T>(task: () => Promise<T>): Promise<T> {
  const next = mutationQueue.then(task);
  mutationQueue = next.then(() => undefined, () => undefined);
  return next;
}

async function mutateAccountCart(input: Record<string, unknown>): Promise<void> {
  await queue(async () => {
    if (pendingGuestMerge) await mergeGuestCart();
    const result = await request<CartResponse>("/cart", { method: "POST", body: JSON.stringify({ ...input, mutationId: mutationId() }) });
    cart = result.cart;
    cartSyncError = "";
    emit();
  }).catch((cause) => {
    cartSyncError = cause instanceof Error ? cause.message : "Could not update your bag.";
    emit();
    throw cause;
  });
}

export async function addToCart(item: Omit<CartItem, "id">, incrementExisting = false): Promise<void> {
  if (hydrateTask) await hydrateTask;
  if (auth) return mutateAccountCart({ action: "add", line: item, incrementExisting });
  const existing = cart.find((line) => line.productId === item.productId && line.variantId === item.variantId &&
    (item.personalizationMode
      ? line.personalizationMode === item.personalizationMode && line.designSessionId === item.designSessionId
      : !item.personalizationMode && !line.personalizationMode));
  cart = existing
    ? cart.map((line) => line.id === existing.id ? (item.personalizationMode
      ? { ...line, ...item, quantity: incrementExisting ? Math.min(99, line.quantity + item.quantity) : line.quantity }
      : { ...line, quantity: Math.min(99, line.quantity + item.quantity) }) : line)
    : [...cart, { ...item, quantity: Math.min(99, item.quantity), id: `li_${crypto.randomUUID()}` }];
  persistGuestCart(); emit();
}

export async function updateQty(id: string, quantity: number): Promise<void> {
  if (hydrateTask) await hydrateTask;
  if (auth && !(pendingGuestMerge && cartSyncError)) return mutateAccountCart({ action: "set", itemId: id, quantity });
  cart = cart.map((item) => item.id === id ? { ...item, quantity: Math.min(99, Math.max(1, quantity)) } : item);
  persistGuestCart(); emit();
}

export async function removeItem(id: string): Promise<void> {
  if (hydrateTask) await hydrateTask;
  if (auth && !(pendingGuestMerge && cartSyncError)) return mutateAccountCart({ action: "remove", itemId: id });
  cart = cart.filter((item) => item.id !== id);
  persistGuestCart(); emit();
}

export async function clearCart(): Promise<void> {
  if (hydrateTask) await hydrateTask;
  if (auth) return mutateAccountCart({ action: "clear" });
  cart = []; persistGuestCart(); emit();
}

async function signedIn(customer: NonNullable<AuthState>) {
  if (hydrateTask) await hydrateTask;
  if (!pendingGuestMerge) { loadGuestCart(); pendingGuestMerge = true; }
  auth = customer;
  authReady = false;
  emit();
  try { await loadAccountCart(); }
  catch (cause) { cartSyncError = cause instanceof Error ? cause.message : "Could not sync your bag."; emit(); }
  finally { authReady = true; emit(); }
}

export async function signIn(email: string, password: string,turnstileToken?:string) {
  const result = await request<CustomerResponse>("/login", { method: "POST", body: JSON.stringify({ email, password,...(turnstileToken?{turnstileToken}:{}) }) });
  await signedIn(result.customer);
}

export async function register(profile: CustomerProfile, password: string,turnstileToken?:string) {
  const result = await request<CustomerResponse>("/register", { method: "POST", body: JSON.stringify({ ...profile, password,...(turnstileToken?{turnstileToken}:{}) }) });
  await signedIn(result.customer);
}

export async function signOut() {
  await mutationQueue;
  await request("/logout", { method: "POST" });
  auth = null;
  cartSyncError = "";
  pendingGuestMerge = false;
  loadGuestCart();
  emit();
}

export async function saveProfile(profile: CustomerProfile) {
  const result = await request<CustomerResponse>("/me", { method: "PATCH", body: JSON.stringify(profile) });
  auth = result.customer; emit();
}

export async function changeCustomerPassword(currentPassword: string | null, newPassword: string) {
  await request("/password", { method: "POST", body: JSON.stringify({ currentPassword, newPassword }) });
  auth = null; cart = []; emit();
}

export async function retryCartSync() {
  if (!auth) return;
  try { await loadAccountCart(); }
  catch (cause) { cartSyncError = cause instanceof Error ? cause.message : "Could not sync your bag."; emit(); throw cause; }
}

export async function refreshAccountCart() {
  if (auth) await queue(loadAccountCart);
}

export function newDesignSession() { return `ds_${crypto.randomUUID()}`; }
