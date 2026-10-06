import { randomUUID } from "node:crypto";
import { PRODUCTS } from "../catalog";
import { MENU_LOCATIONS, MENU_PAGES, flattenMenu, validateMenuItems, type MenuItem, type MenuLocation, type MenuResource, type ResolvedMenuItem, type StoreMenu, type StoreNavigation } from "../menus";
import { getDb } from "./db";
import { withTransaction } from "./catalog";
import { pagePath, pageVisibility } from "../pages";

type Row = { id: string; title: string; handle: string; is_default: number; placement: MenuLocation | null; items_json: string; revision: number; updated_at: number };
export class MenuError extends Error { constructor(message: string, public status = 400) { super(message); } }
export function listMenus(db = getDb()): StoreMenu[] {
  return (db.prepare("SELECT * FROM store_menus ORDER BY CASE id WHEN 'menu_main' THEN 0 WHEN 'menu_footer' THEN 1 WHEN 'menu_account' THEN 2 ELSE 3 END, title COLLATE NOCASE").all() as Row[]).map((row) => ({ id: row.id, title: row.title, handle: row.handle, protected: Boolean(row.is_default), placement: row.placement, items: JSON.parse(row.items_json) as MenuItem[], revision: row.revision, updatedAt: row.updated_at }));
}
export function menuResources(db = getDb()): MenuResource[] {
  const products = db.prepare("SELECT id, title, slug, status FROM store_products ORDER BY title").all() as { id: string; title: string; slug: string; status: string }[];
  const resources: MenuResource[] = [
    ...MENU_PAGES.map((page) => ({ ...page, kind: "page" as const, available: true })),
    ...(db.prepare("SELECT id, title, slug, visibility, publish_at AS publishAt FROM store_pages ORDER BY title").all() as { id: string; title: string; slug: string; visibility: "hidden" | "visible"; publishAt: number | null }[]).map((page) => ({ kind: "page" as const, id: page.id, title: page.title, href: pagePath(page.slug), available: pageVisibility(page) === "Visible" })),
    ...PRODUCTS.map((product) => ({ kind: "product" as const, id: product.id, title: product.title, href: `/products/${encodeURIComponent(product.slug)}`, available: true })),
    ...products.map((product) => ({ kind: "product" as const, id: product.id, title: product.title, href: `/products/printine/${encodeURIComponent(product.slug)}`, available: product.status === "published" })),
  ];
  for (const kind of ["category", "collection"] as const) {
    const rows = db.prepare(`SELECT id, name, slug, status FROM catalog_${kind === "category" ? "categories" : "collections"} ORDER BY name`).all() as { id: string; name: string; slug: string; status: string }[];
    resources.push(...rows.map((row) => ({ kind, id: row.id, title: row.name, href: `/shop?${kind}=${encodeURIComponent(row.slug)}`, available: row.status === "active" })));
  }
  return resources;
}

export function storeNavigation(db = getDb()): StoreNavigation {
  const resources = new Map(menuResources(db).map((resource) => [`${resource.kind}:${resource.id}`, resource]));
  const resolve = (items: MenuItem[]): ResolvedMenuItem[] => items.flatMap((item) => {
    const resource = resources.get(`${item.kind}:${item.target}`);
    if (item.kind !== "url" && !resource?.available) return [];
    return [{ id: item.id, label: item.label, href: item.kind === "url" ? item.target : resource!.href, children: resolve(item.children) }];
  });
  const navigation: StoreNavigation = { main: [], footer: [], account: [] };
  for (const menu of listMenus(db)) if (menu.placement) navigation[menu.placement] = resolve(menu.items);
  return navigation;
}

export function saveMenu(body: Record<string, unknown>, id: string | null, db = getDb()): StoreMenu {
  return withTransaction(db, () => {
    const existing = id ? listMenus(db).find((menu) => menu.id === id) : null;
    if (id && !existing) throw new MenuError("Menu not found.", 404);
    if (existing && body.revision !== existing.revision) throw new MenuError("This menu changed in another window. Reload before saving.", 409);
    if (typeof body.title !== "string" || !body.title.trim() || body.title.trim().length > 100) throw new MenuError("Enter a menu title of up to 100 characters.");
    if (typeof body.handle !== "string" || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(body.handle) || body.handle.length > 80) throw new MenuError("Use a unique handle with lowercase letters, numbers, and hyphens.");
    if (existing?.protected && body.handle !== existing.handle) throw new MenuError("Default menu handles cannot be changed.");
    const placement = body.placement;
    if (placement !== null && (typeof placement !== "string" || !Object.hasOwn(MENU_LOCATIONS, placement))) throw new MenuError("Choose where to display this menu.");
    let items: MenuItem[];
    try { items = validateMenuItems(body.items); } catch (cause) { throw new MenuError((cause as Error).message); }
    const resources = new Set(menuResources(db).map((resource) => `${resource.kind}:${resource.id}`));
    for (const { item } of flattenMenu(items)) if (item.kind !== "url" && !resources.has(`${item.kind}:${item.target}`)) throw new MenuError(`The link for “${item.label}” no longer exists. Choose another link.`);
    const menuId = id ?? `menu_${randomUUID()}`;
    if (db.prepare("SELECT 1 FROM store_menus WHERE handle = ? AND id <> ?").get(body.handle, menuId)) throw new MenuError("That menu handle is already in use.", 409);
    const now = Math.floor(Date.now() / 1000);
    if (placement) db.prepare("UPDATE store_menus SET placement = NULL, revision = revision + 1, updated_at = ? WHERE placement = ? AND id <> ?").run(now, placement as string, menuId);
    if (existing) db.prepare("UPDATE store_menus SET title = ?, handle = ?, placement = ?, items_json = ?, revision = revision + 1, updated_at = ? WHERE id = ?")
      .run(body.title.trim(), body.handle, placement as string | null, JSON.stringify(items), now, menuId);
    else {
      if ((db.prepare("SELECT COUNT(*) AS count FROM store_menus").get() as { count: number }).count >= 100) throw new MenuError("You can create up to 100 menus.");
      db.prepare("INSERT INTO store_menus (id, title, handle, placement, items_json, updated_at) VALUES (?, ?, ?, ?, ?, ?)").run(menuId, body.title.trim(), body.handle, placement as string | null, JSON.stringify(items), now);
    }
    return listMenus(db).find((menu) => menu.id === menuId)!;
  });
}

export function deleteMenu(id: string, body: Record<string, unknown>, db = getDb()) {
  return withTransaction(db, () => {
    const menu = listMenus(db).find((item) => item.id === id);
    if (!menu) throw new MenuError("Menu not found.", 404);
    if (menu.protected) throw new MenuError("Default menus cannot be deleted.", 409);
    if (menu.placement) throw new MenuError("Set this menu to Not displayed and save before deleting it.", 409);
    if (body.confirmTitle !== menu.title || body.revision !== menu.revision) throw new MenuError("Menu changed or the confirmation title does not match.", 409);
    db.prepare("DELETE FROM store_menus WHERE id = ?").run(id);
  });
}
