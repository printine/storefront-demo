"use client";

import { useSyncExternalStore } from "react";
import type { Address, CartItem, CustomerProfile, StoreOrder } from "./types";

const CART_KEY = "canvas-cart";
const AUTH_KEY = "canvas-auth";
const ORDER_KEY = "canvas-orders";

type AuthState = CustomerProfile | null;

let cart: CartItem[] = [];
let auth: AuthState = null;
let orders: StoreOrder[] = [];
let authReady = false;
const listeners = new Set<() => void>();

let snapshot: {
  cart: CartItem[];
  auth: AuthState;
  orders: StoreOrder[];
  authReady: boolean;
} = { cart, auth, orders, authReady };

function refreshSnapshot() {
  snapshot = { cart, auth, orders, authReady };
}

function emit() {
  refreshSnapshot();
  listeners.forEach((l) => l());
}

function load() {
  if (typeof window === "undefined") return;
  cart = read(CART_KEY, cart);
  localStorage.removeItem(AUTH_KEY);
  orders = read(ORDER_KEY, orders);
}

function persist() {
  if (typeof window === "undefined") return;
  localStorage.setItem(CART_KEY, JSON.stringify(cart));
  localStorage.setItem(ORDER_KEY, JSON.stringify(orders));
}

function read<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

function seedOrders(): StoreOrder[] {
  return [
    {
      orderNo: "P100129",
      accessToken: "gst_demo_p100129",
      email: "emma@example.com",
      date: "Sep 16, 2026",
      items: [
        {
          title: "Custom Photo Monogram Phone Case for Couples",
          variant: "iPhone 16 Pro Max",
          quantity: 1,
          unitPrice: 15.54,
          previewLabel: "You & Me",
        },
      ],
      subtotal: 19,
      shipping: 6,
      total: 25,
      address: seedAddresses()[0],
      status: "In production",
      timeline: [
        { title: "Demo order created", detail: "Checkout completed without a payment." },
        { title: "Production queued", detail: "Simulated Printine fulfillment event." },
        { title: "In production", detail: "Sample status: your custom product is printing." },
      ],
    },
    {
      orderNo: "P100102",
      accessToken: "gst_demo_p100102",
      email: "emma@example.com",
      date: "Aug 28, 2026",
      items: [{ title: "Classic Ceramic Mug", variant: "11oz", quantity: 2, unitPrice: 14, previewLabel: "Ready to buy" }],
      subtotal: 28,
      shipping: 20,
      total: 48,
      address: seedAddresses()[0],
      status: "Delivered",
      tracking: "UPS 1Z999AA10123456784",
      timeline: [
        { title: "Demo order created", detail: "Checkout completed without a payment." },
        { title: "Produced", detail: "Sample production complete." },
        { title: "Shipped", detail: "Sample tracking: UPS 1Z999AA10123456784" },
        { title: "Delivered", detail: "Sample delivery event." },
      ],
    },
  ];
}

function seedAddresses(): Address[] {
  return [
    {
      id: "addr_home",
      firstName: "Emma",
      lastName: "Wilson",
      phone: "+1 555 010 2026",
      country: "United States",
      address1: "123 Demo Street",
      city: "Los Angeles",
      state: "CA",
      postal: "90001",
      isDefault: true,
    },
  ];
}

const empty = {
  cart: [] as CartItem[],
  auth: null as AuthState,
  orders: [] as StoreOrder[],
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
  cart = [...cart, { ...item, id: `li_${crypto.randomUUID()}` }];
  persist();
  emit();
}

export function updateQty(id: string, quantity: number) {
  cart = cart.map((i) => (i.id === id ? { ...i, quantity: Math.max(1, quantity) } : i));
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

export function placeOrder(order: StoreOrder) {
  orders = [order, ...orders];
  cart = [];
  persist();
  emit();
}

export function findGuestOrder(orderNo: string, accessToken: string) {
  return [...orders, ...seedOrders()].find((o) => o.orderNo === orderNo && o.accessToken === accessToken) ?? null;
}

export function newDesignSession() {
  return `ds_${crypto.randomUUID()}`;
}
