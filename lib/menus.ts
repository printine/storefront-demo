export const MENU_LOCATIONS = { main: "Main navigation", footer: "Footer", account: "Customer account" } as const;
export type MenuLocation = keyof typeof MENU_LOCATIONS;
export type MenuLinkKind = "page" | "product" | "category" | "collection" | "url";
export type MenuItem = { id: string; label: string; kind: MenuLinkKind; target: string; children: MenuItem[] };
export type StoreMenu = { id: string; title: string; handle: string; protected: boolean; placement: MenuLocation | null; items: MenuItem[]; revision: number; updatedAt: number };
export type MenuResource = { kind: Exclude<MenuLinkKind, "url">; id: string; title: string; href: string; available: boolean };
export type ResolvedMenuItem = { id: string; label: string; href: string; children: ResolvedMenuItem[] };
export type StoreNavigation = Record<MenuLocation, ResolvedMenuItem[]>;
export const MENU_PAGES = [
  { id: "home", title: "Home", href: "/" }, { id: "shop", title: "All products", href: "/shop" },
  { id: "cart", title: "Bag", href: "/cart" }, { id: "track", title: "Track order", href: "/track-order" },
  { id: "faq", title: "FAQ", href: "/faq" }, { id: "about", title: "About us", href: "/about" },
  { id: "contact", title: "Contact us", href: "/contact" }, { id: "account", title: "Account overview", href: "/account" },
  { id: "orders", title: "Account orders", href: "/account?section=orders" },
  { id: "addresses", title: "Account addresses", href: "/account?section=addresses" },
  { id: "profile", title: "Account settings", href: "/account?section=profile" },
  { id: "terms", title: "Terms of Service", href: "/terms-of-service" },
  { id: "shopping", title: "Shopping Policy", href: "/shopping-policy" },
  { id: "privacy", title: "Privacy Policy", href: "/privacy-policy" },
  { id: "result", title: "Result Policy", href: "/result-policy" },
] as const;

export function safeMenuUrl(value: string): boolean {
  if (!value || value.length > 2048 || /[\s\\\u0000-\u001f\u007f]/.test(value)) return false;
  // Disallow encoded controls/backslashes too: browsers normalize these differently.
  let decoded: string;
  try { decoded = decodeURIComponent(value); } catch { return false; }
  if (/[\\\u0000-\u001f\u007f]/.test(decoded)) return false;
  if (value === "#") return true;
  if (value.startsWith("/")) return !decoded.startsWith("//");
  if (/^mailto:[^?\s@]+@[^?\s@]+\.[^?\s@]+$/.test(value)) return true;
  try {
    const url = new URL(value);
    return ["https:", "http:"].includes(url.protocol) && Boolean(url.hostname) && !url.username && !url.password;
  } catch { return false; }
}

export function validateMenuItems(value: unknown): MenuItem[] {
  const ids = new Set<string>();
  let count = 0;
  function walk(list: unknown, depth: number): MenuItem[] {
    if (!Array.isArray(list) || (depth > 3 && list.length)) throw new Error("Menus support up to three levels.");
    return list.map((raw: unknown) => {
      if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new Error("Invalid menu item.");
      const item = raw as Record<string, unknown>;
      if (++count > 100) throw new Error("A menu can contain up to 100 items.");
      if (typeof item.id !== "string" || !/^[a-zA-Z0-9_-]{1,80}$/.test(item.id) || ids.has(item.id)) throw new Error("Menu item IDs must be unique.");
      ids.add(item.id);
      if (typeof item.label !== "string" || !item.label.trim() || item.label.trim().length > 100) throw new Error("Enter an item name of up to 100 characters.");
      if (typeof item.kind !== "string" || !["page", "product", "category", "collection", "url"].includes(item.kind) || typeof item.target !== "string" || !item.target || item.target.length > 2048) throw new Error("Choose a link for every menu item.");
      if (item.kind === "url" && !safeMenuUrl(item.target)) throw new Error("Use a site path, http(s) link, email link, or #.");
      return { id: item.id, label: item.label.trim(), kind: item.kind as MenuLinkKind, target: item.target, children: walk(item.children, depth + 1) };
    });
  }
  return walk(value, 1);
}

export function flattenMenu(items: MenuItem[], depth = 0, parentId: string | null = null): { item: MenuItem; depth: number; parentId: string | null }[] {
  return items.flatMap((item) => [{ item, depth, parentId }, ...flattenMenu(item.children, depth + 1, item.id)]);
}
