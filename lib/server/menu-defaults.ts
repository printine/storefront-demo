import type { DatabaseSync } from "node:sqlite";
import type { MenuItem, MenuLocation } from "../menus";

export function seedStoreMenus(db: DatabaseSync) {
  if (db.prepare("SELECT 1 FROM catalog_meta WHERE key = 'store_menus_v1'").get()) return;
  let index = 0;
  const item = (label: string, target: string, kind: MenuItem["kind"] = "page", children: MenuItem[] = []): MenuItem => ({ id: `nav_${++index}`, label, target, kind, children });
  const categories = db.prepare("SELECT id, name, slug FROM catalog_categories WHERE status = 'active' AND parent_id IS NULL ORDER BY sort_order, name").all() as { id: string; name: string; slug: string }[];
  const preferred = ["apparel", "gifts", "phone-cases"];
  const featured = [...categories].sort((a, b) => (preferred.includes(a.slug) ? preferred.indexOf(a.slug) : 99) - (preferred.includes(b.slug) ? preferred.indexOf(b.slug) : 99)).slice(0, 3);
  const gifts = categories.find((row) => row.slug === "gifts");
  const menus: { title: string; handle: string; placement: MenuLocation; items: MenuItem[] }[] = [
    { title: "Main menu", handle: "main-menu", placement: "main", items: [item("Shop all", "shop"), ...featured.map((row) => item(row.name, row.id, "category"))] },
    { title: "Footer menu", handle: "footer-menu", placement: "footer", items: [
      item("Shop", "#", "url", [item("Shop all", "shop"), ...(gifts ? [item("Gifts", gifts.id, "category")] : []), item("Bag", "cart")]),
      item("Help", "#", "url", [item("Track your order", "track"), item("FAQ", "faq"), item("Contact us", "contact")]),
      item("Company", "#", "url", [item("About us", "about"), item("Account", "account"), item("Admin demo", "/admin", "url")]),
      item("Policies", "#", "url", [item("Terms of Service", "terms"), item("Shopping Policy", "shopping"), item("Privacy Policy", "privacy"), item("Result Policy", "result")]),
    ] },
    { title: "Customer account main menu", handle: "customer-account-main-menu", placement: "account", items: [item("Overview", "account"), item("Orders", "orders"), item("Addresses", "addresses"), item("Account settings", "profile")] },
  ];
  db.exec("BEGIN IMMEDIATE");
  try {
    // Recheck inside the write transaction for concurrent first requests.
    if (!db.prepare("SELECT 1 FROM catalog_meta WHERE key = 'store_menus_v1'").get()) {
      const insert = db.prepare("INSERT INTO store_menus (id, title, handle, is_default, placement, items_json, revision, updated_at) VALUES (?, ?, ?, 1, ?, ?, 1, ?)");
      for (const menu of menus) insert.run(`menu_${menu.placement}`, menu.title, menu.handle, menu.placement, JSON.stringify(menu.items), Math.floor(Date.now() / 1000));
      db.prepare("INSERT INTO catalog_meta (key, value) VALUES ('store_menus_v1', '1')").run();
    }
    db.exec("COMMIT");
  } catch (cause) { db.exec("ROLLBACK"); throw cause; }
}
