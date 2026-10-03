import { chmodSync, mkdirSync, readFileSync } from "node:fs";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";

// Local demo data only. An explicit --db path is required for any other database.
const localPath = resolve("data/printine.sqlite");
const argument = process.argv.find((value) => value.startsWith("--db="));
const configured = argument?.slice(5) ?? localPath;
const path = isAbsolute(configured) ? configured : resolve(configured);
if (path !== localPath && !argument) throw new Error("Pass --db=... for a non-default database.");
mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
const db = new DatabaseSync(path, { timeout: 5000 });
chmodSync(path, 0o600);
db.exec("PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;");
db.exec(readFileSync(join(process.cwd(), "db/schema.sql"), "utf8"));

const products = [
  {
    id: "prd_demo_manual_tote", slug: "everyday-canvas-tote", title: "Everyday Canvas Tote",
    description: "A simple reusable canvas tote for books, groceries, and everyday errands.",
    category: "bags", collection: "everyday", tags: ["tote", "everyday"],
    variants: [
      { id: "var_demo_tote_natural", title: "Natural", sku: "DEMO-TOTE-NAT", cents: 1800 },
      { id: "var_demo_tote_black", title: "Black", sku: "DEMO-TOTE-BLK", cents: 2000 },
    ],
    options: [{ name: "Color", values: [{ value: "Natural" }, { value: "Black" }] }],
  },
  {
    id: "prd_demo_manual_mug", slug: "stoneware-coffee-mug", title: "Stoneware Coffee Mug",
    description: "An everyday ceramic mug with a comfortable handle and a clean, timeless shape.",
    category: "mugs", collection: "home", tags: ["ceramic", "home"],
    variants: [
      { id: "var_demo_mug_12oz", title: "12 oz", sku: "DEMO-MUG-12", cents: 1400 },
      { id: "var_demo_mug_16oz", title: "16 oz", sku: "DEMO-MUG-16", cents: 1700 },
    ],
    options: [{ name: "Size", values: [{ value: "12 oz" }, { value: "16 oz" }] }],
  },
  {
    id: "prd_demo_manual_notebook", slug: "daily-notebook", title: "Daily Notebook",
    description: "A compact lined notebook for plans, sketches, and ideas on the move.",
    category: "gifts", collection: "everyday", tags: ["stationery", "gift"],
    variants: [{ id: "var_demo_notebook", title: "Default", sku: "DEMO-NOTE-A5", cents: 1200 }],
    options: [],
  },
];

const now = Math.floor(Date.now() / 1000);
let inserted = 0;
db.exec("BEGIN IMMEDIATE");
try {
  // A fresh database needs the taxonomy too; an initialized shop keeps its own edits.
  if (!db.prepare("SELECT 1 FROM catalog_meta WHERE key = 'demo_catalog_v1'").get()) {
    const categories = [
      ["cat_apparel", "Apparel", "apparel", null],
      ["cat_t-shirts", "T-Shirts", "t-shirts", "cat_apparel"],
      ["cat_hoodies", "Hoodies", "hoodies", "cat_apparel"],
      ["cat_mugs", "Mugs", "mugs", null],
      ["cat_bags", "Bags", "bags", null],
      ["cat_gifts", "Gifts", "gifts", null],
      ["cat_phone-cases", "Phone Cases", "phone-cases", null],
    ];
    const insertCategory = db.prepare("INSERT OR IGNORE INTO catalog_categories (id, name, slug, parent_id, sort_order, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)");
    categories.forEach(([id, name, slug, parent], index) => insertCategory.run(id, name, slug, parent, index, now, now));
    const collections = [
      ["col_personalized-gifts", "Personalized Gifts", "personalized-gifts"],
      ["col_summer-essentials", "Summer Essentials", "summer-essentials"],
      ["col_best-sellers", "Best Sellers", "best-sellers"],
      ["col_home", "Home", "home"],
      ["col_everyday", "Everyday", "everyday"],
    ];
    const insertCollection = db.prepare("INSERT OR IGNORE INTO catalog_collections (id, name, slug, sort_order, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)");
    collections.forEach(([id, name, slug], index) => insertCollection.run(id, name, slug, index, now, now));
    db.prepare("INSERT INTO catalog_meta (key, value) VALUES ('demo_catalog_v1', '1')").run();
  }
  const insertProduct = db.prepare(`INSERT INTO store_products
    (id, source_kind, customization_mode, title, description, tags_json, options_json, slug, status, created_at, updated_at)
    VALUES (?, 'manual', 'standard', ?, ?, ?, ?, ?, 'published', ?, ?)`);
  const insertVariant = db.prepare(`INSERT INTO store_product_variants
    (id, product_id, title, option_values_json, sku, price_cents, status, sort_order)
    VALUES (?, ?, ?, ?, ?, ?, 'active', ?)`);
  const category = db.prepare("SELECT id FROM catalog_categories WHERE slug = ?");
  const collection = db.prepare("SELECT id FROM catalog_collections WHERE slug = ?");
  for (const product of products) {
    if (db.prepare("SELECT 1 FROM store_products WHERE id = ? OR slug = ?").get(product.id, product.slug)) continue;
    insertProduct.run(product.id, product.title, product.description, JSON.stringify(product.tags), JSON.stringify(product.options), product.slug, now, now);
    product.variants.forEach((variant, index) => insertVariant.run(
      variant.id, product.id, variant.title,
      JSON.stringify(product.options.length ? { [product.options[0].name]: variant.title } : {}),
      variant.sku, variant.cents, index,
    ));
    const cat = category.get(product.category);
    if (cat) db.prepare("INSERT INTO catalog_category_products (category_id, product_id) VALUES (?, ?)").run(cat.id, product.id);
    const col = collection.get(product.collection);
    if (col) db.prepare("INSERT INTO catalog_collection_products (collection_id, product_id) VALUES (?, ?)").run(col.id, product.id);
    inserted++;
  }
  db.exec("COMMIT");
} catch (cause) {
  db.exec("ROLLBACK");
  throw cause;
} finally {
  db.close();
}
console.log(`Manual demo products: ${inserted} inserted, ${products.length - inserted} already present in ${path}`);
