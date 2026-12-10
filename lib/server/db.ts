import { databaseTransaction } from "./database-transaction";
import { mkdirSync, readFileSync, chmodSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { CATEGORIES, PRODUCTS } from "../catalog";
import { seedStoreMenus } from "./menu-defaults";
import { databaseContext } from "./database-context";
import { backfillOrderItemsMetadata, frozenOrderItemsMetadata } from "./frozen-order-documents";

const globalDb = globalThis as typeof globalThis & { __printineDb?: DatabaseSync; __printineSchemaVersion?: number };
const initializedDurableDatabases = new WeakSet<DatabaseSync>();

export function databasePath() {
  const configured = process.env.PRINTINE_DB_PATH || "data/printine.sqlite";
  return isAbsolute(configured) ? configured : resolve(/*turbopackIgnore: true*/ process.cwd(), configured);
}

export function getDb(): DatabaseSync {
  const durable = databaseContext.getStore();
  if (durable) {
    if (!initializedDurableDatabases.has(durable.db)) {
      databaseTransaction(durable.db, () => initialize(durable.db));
      initializedDurableDatabases.add(durable.db);
    }
    return durable.db;
  }
  if (globalDb.__printineDb) {
    if (globalDb.__printineSchemaVersion !== 55 || !demoOrderSchemaReady(globalDb.__printineDb)) initialize(globalDb.__printineDb);
    return globalDb.__printineDb;
  }

  const path = databasePath();
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  const db = new DatabaseSync(path, { timeout: 5000 });
  chmodSync(path, 0o600);
  db.exec("PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;");
  initialize(db);
  globalDb.__printineDb = db;
  return db;
}

function initialize(db: DatabaseSync) {
  db.exec(databaseContext.getStore()?.schema ?? readFileSync(join(process.cwd(), "db/schema.sql"), "utf8"));
  const easySnapshotColumns = db.prepare("PRAGMA table_info(easy_customization_snapshots)").all() as { name: string }[];
  for (const column of ["model_variant_id", "specification_title"]) if (!easySnapshotColumns.some(item => item.name === column)) {
    db.exec(`ALTER TABLE easy_customization_snapshots ADD COLUMN ${column} TEXT`);
  }
  if (!(db.prepare("PRAGMA table_info(customization_drafts)").all() as { name: string }[]).some(column => column.name === "order_artwork_manifest_json")) db.exec("ALTER TABLE customization_drafts ADD COLUMN order_artwork_manifest_json TEXT");
  if (!(db.prepare("PRAGMA table_info(printine_payment_intents)").all() as { name: string }[]).some(column => column.name === "quote_json")) db.exec("ALTER TABLE printine_payment_intents ADD COLUMN quote_json TEXT NOT NULL DEFAULT '{}'");
  // The first local draft schema indexed the Model version but omitted its ID.
  db.exec(`DROP INDEX IF EXISTS customization_drafts_owner_variant;
    CREATE UNIQUE INDEX customization_drafts_owner_variant ON customization_drafts
    (owner_kind, owner_id, product_id, variant_id, model_id, model_version, app_id, environment)
    WHERE owner_kind = 'guest';`);
  for (const table of ["catalog_categories", "catalog_collections"] as const) {
    const columns = db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[];
    if (!columns.some((column) => column.name === "image_id")) {
      db.exec(`ALTER TABLE ${table} ADD COLUMN image_id TEXT REFERENCES catalog_images(id) ON DELETE SET NULL`);
    }
  }
  seedCatalog(db);
  seedStoreMenus(db);
  seedShipping(db);
  migrateConnectedProducts(db);
  migrateProductEditor(db);
  // Files is a persistent merchant library, including uploads from product editors.
  if (!db.prepare("SELECT 1 FROM catalog_meta WHERE key = 'content_files_v1'").get()) {
    db.exec("UPDATE catalog_images SET retained = 1; INSERT INTO catalog_meta (key, value) VALUES ('content_files_v1', '1')");
  }
  migrateDemoOrderAccounts(db);
  migrateDemoOrderAdminNote(db);
  migrateDemoOrderFulfillment(db);
  migrateDemoOrderRequestFingerprints(db);
  if (!db.prepare("SELECT 1 FROM catalog_meta WHERE key='order_metadata_v1'").get()) {
    backfillOrderItemsMetadata(db);
    db.prepare("INSERT INTO catalog_meta(key,value) VALUES('order_metadata_v1','1')").run();
  }
  migrateOrderPreviews(db);
  migrateFulfillmentOrders(db);
  db.exec("CREATE INDEX IF NOT EXISTS printine_order_requests_fulfillment ON printine_order_requests(fulfillment_order_id)");
  const orderColumns = new Set((db.prepare("PRAGMA table_info(demo_orders)").all() as { name: string }[]).map(column => column.name));
  for (const [column, type] of [["payment_status", "TEXT NOT NULL DEFAULT 'not_required'"], ["payment_provider", "TEXT"], ["stripe_session_id", "TEXT"], ["stripe_payment_intent_id", "TEXT"], ["paid_at", "INTEGER"]]) {
    if (!orderColumns.has(column)) db.exec(`ALTER TABLE demo_orders ADD COLUMN ${column} ${type}`);
  }
  db.exec("CREATE INDEX IF NOT EXISTS demo_orders_stripe_session ON demo_orders(stripe_session_id)");
  if (!(db.prepare("PRAGMA table_info(printine_change_intents)").all() as { name: string }[]).some(column => column.name === "actor_name")) {
    db.exec("ALTER TABLE printine_change_intents ADD COLUMN actor_name TEXT");
  }
  // Populate the gallery once from existing cover images; later edits use ordered gallery rows.
  db.exec("INSERT OR IGNORE INTO store_product_images (product_id, image_id, sort_order) SELECT id, image_id, 0 FROM store_products WHERE image_id IS NOT NULL");
  db.exec(`UPDATE catalog_images SET retained = 1 WHERE retained = 0 AND id IN (
    SELECT image_id FROM store_product_images
    UNION SELECT image_id FROM store_products WHERE image_id IS NOT NULL
    UNION SELECT image_id FROM catalog_categories WHERE image_id IS NOT NULL
    UNION SELECT image_id FROM catalog_collections WHERE image_id IS NOT NULL
  )`);
  globalDb.__printineSchemaVersion = 55;
  // Resume durable mail/reconciliation work after a local Node process restart.
  // Cloudflare uses its existing Durable Object alarm instead of Node timers.
  if (!databaseContext.getStore() && process.env.NODE_ENV !== "test") {
    const wake = setTimeout(() => { void import("./email-outbox").then(module => module.nudgeLocalNotifications()).catch(() => {}); }, 100);
    wake.unref?.();
  }
}

function demoOrderSchemaReady(db: DatabaseSync): boolean {
  const tracking = db.prepare("SELECT 1 FROM pragma_table_info('demo_order_tracking') WHERE name = 'voided_at'").get();
  const delivered = db.prepare("SELECT 1 FROM pragma_table_info('demo_orders') WHERE name = 'delivered_at'").get();
  const event = db.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'demo_order_fulfillment_events'").get() as { sql: string } | undefined;
  const groups = db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'demo_fulfillment_orders'").get();
  const requestGroup = db.prepare("SELECT 1 FROM pragma_table_info('printine_order_requests') WHERE name = 'fulfillment_order_id'").get();
  return Boolean(tracking && delivered && event?.sql.includes("'delivered'") && groups && requestGroup);
}

type RoutedItem = { quantity: number; designSnapshot?: { appId?: string; environment?: string } };

export function allocateFulfillmentOrders(db: DatabaseSync, orderId: string, legacy = false, preparedExternalOrderId?: string) {
  const order = db.prepare(`SELECT order_no, created_at, fulfillment_status,
    fulfillment_resume_status, delivered_at FROM demo_orders WHERE id = ?`).get(orderId) as {
    order_no: string; created_at: number; fulfillment_status: string;
    fulfillment_resume_status: string | null; delivered_at: number | null;
  } | undefined;
  if (!order) throw new Error("Order not found for fulfillment routing.");
  if (db.prepare("SELECT 1 FROM demo_fulfillment_orders WHERE order_id = ? LIMIT 1").get(orderId)) return;
  const items = frozenOrderItemsMetadata(orderId, db) as RoutedItem[];
  if (!Array.isArray(items) || !items.length) throw new Error("Order has no routable items.");
  const groups = new Map<string, { provider: "store" | "printine"; appId: string | null; environment: string | null; indices: number[] }>();
  items.forEach((item, index) => {
    if (!Number.isSafeInteger(item.quantity) || item.quantity < 1) throw new Error("Order contains an invalid fulfillment quantity.");
    const appId = item.designSnapshot?.appId ?? null;
    const environment = item.designSnapshot?.environment ?? null;
    const provider = item.designSnapshot ? "printine" : "store";
    const key = provider === "store" ? "store:default" : `printine:${appId}:${environment}:default`;
    const group = groups.get(key) ?? { provider, appId, environment, indices: [] };
    group.indices.push(index);
    groups.set(key, group);
  });
  const mixed = groups.size > 1;
  const insertOrder = db.prepare(`INSERT INTO demo_fulfillment_orders
    (id, order_id, routing_key, provider, app_id, environment, external_order_id, fulfillment_status,
     fulfillment_resume_status, delivered_at, review_required, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
  const insertLine = db.prepare("INSERT INTO demo_fulfillment_order_lines (fulfillment_order_id, item_index, quantity) VALUES (?, ?, ?)");
  let printineIndex = 0;
  for (const [key, group] of groups) {
    const id = `fo_${randomUUID()}`;
    const request = group.provider === "printine" && legacy ? db.prepare(`SELECT id, payload_json FROM printine_order_requests
      WHERE order_id = ? AND app_id = ? AND environment = ?`).get(orderId, group.appId, group.environment) as { id: string; payload_json: string } | undefined : undefined;
    let externalId: string | null = null;
    if (group.provider === "printine") {
      printineIndex += 1;
      externalId = request ? (JSON.parse(request.payload_json) as { external_order_id: string }).external_order_id : preparedExternalOrderId ?? `${order.order_no}-P${printineIndex}`;
    }
    const review = legacy && mixed && group.provider === "store" &&
      (order.fulfillment_status === "fulfilled" || order.delivered_at !== null);
    insertOrder.run(id, orderId, key, group.provider, group.appId, group.environment, externalId,
      group.provider === "store" && !review ? order.fulfillment_status : "unfulfilled",
      group.provider === "store" && !review ? order.fulfillment_resume_status : null,
      group.provider === "store" && !review ? order.delivered_at : null, review ? 1 : 0, order.created_at);
    for (const index of group.indices) insertLine.run(id, index, items[index].quantity);
    if (request) db.prepare("UPDATE printine_order_requests SET fulfillment_order_id = ?, external_order_id = ? WHERE id = ?")
      .run(id, externalId, request.id);
    if (group.provider === "store" && legacy) {
      for (const table of ["demo_order_fulfillment_holds", "demo_order_tracking", "demo_order_fulfillment_events"])
        db.prepare(`UPDATE ${table} SET fulfillment_order_id = ? WHERE order_id = ? AND fulfillment_order_id IS NULL`).run(id, orderId);
    }
  }
}

function migrateFulfillmentOrders(db: DatabaseSync) {
  const requestColumns = new Set((db.prepare("PRAGMA table_info(printine_order_requests)").all() as { name: string }[]).map(column => column.name));
  if (!requestColumns.has("artwork_archived_at")) db.exec("ALTER TABLE printine_order_requests ADD COLUMN artwork_archived_at INTEGER");
  for (const table of ["demo_order_fulfillment_holds", "demo_order_tracking", "demo_order_fulfillment_events", "printine_order_requests"]) {
    const columns = new Set((db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[]).map((column) => column.name));
    if (!columns.has("fulfillment_order_id")) db.exec(`ALTER TABLE ${table} ADD COLUMN fulfillment_order_id TEXT REFERENCES demo_fulfillment_orders(id)`);
    if (table === "printine_order_requests" && !columns.has("external_order_id"))
      db.exec("ALTER TABLE printine_order_requests ADD COLUMN external_order_id TEXT");
  }
  const groupColumns = new Set((db.prepare("PRAGMA table_info(demo_fulfillment_orders)").all() as { name: string }[]).map((column) => column.name));
  if (!groupColumns.has("review_required")) db.exec("ALTER TABLE demo_fulfillment_orders ADD COLUMN review_required INTEGER NOT NULL DEFAULT 0");
  const orders = db.prepare("SELECT id FROM demo_orders WHERE NOT EXISTS (SELECT 1 FROM demo_fulfillment_orders WHERE order_id = demo_orders.id)").all() as { id: string }[];
  for (const order of orders) {
    databaseTransaction(db, () => allocateFulfillmentOrders(db, order.id, true));
  }
}

function migrateDemoOrderFulfillment(db: DatabaseSync) {
  const columns = new Set((db.prepare("PRAGMA table_info(demo_orders)").all() as { name: string }[]).map((column) => column.name));
  if (!columns.has("fulfillment_status")) db.exec("ALTER TABLE demo_orders ADD COLUMN fulfillment_status TEXT NOT NULL DEFAULT 'unfulfilled'");
  if (!columns.has("fulfillment_resume_status")) db.exec("ALTER TABLE demo_orders ADD COLUMN fulfillment_resume_status TEXT");
  if (!columns.has("delivered_at")) db.exec("ALTER TABLE demo_orders ADD COLUMN delivered_at INTEGER");
  const trackingColumns = new Set((db.prepare("PRAGMA table_info(demo_order_tracking)").all() as { name: string }[]).map((column) => column.name));
  if (!trackingColumns.has("voided_at")) db.exec("ALTER TABLE demo_order_tracking ADD COLUMN voided_at INTEGER");
  const eventSql = (db.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'demo_order_fulfillment_events'").get() as { sql: string }).sql;
  if (!eventSql.includes("'delivered'")) {
    databaseTransaction(db, () => db.exec(`
      CREATE TABLE demo_order_fulfillment_events_v2 (
        id TEXT PRIMARY KEY,
        order_id TEXT NOT NULL REFERENCES demo_orders(id) ON DELETE CASCADE,
        actor_name TEXT NOT NULL,
        kind TEXT NOT NULL CHECK (kind IN ('unfulfilled', 'in_progress', 'hold_added', 'hold_released', 'fulfilled', 'delivered')),
        title TEXT NOT NULL,
        detail TEXT NOT NULL DEFAULT '',
        created_at INTEGER NOT NULL
      );
      INSERT INTO demo_order_fulfillment_events_v2 SELECT id, order_id, actor_name, kind, title, detail, created_at FROM demo_order_fulfillment_events;
      DROP TABLE demo_order_fulfillment_events;
      ALTER TABLE demo_order_fulfillment_events_v2 RENAME TO demo_order_fulfillment_events;
      CREATE INDEX demo_order_fulfillment_events_order ON demo_order_fulfillment_events(order_id, created_at DESC, id DESC);
    `));
  }
}

function migrateDemoOrderAdminNote(db: DatabaseSync) {
  const columns = new Set((db.prepare("PRAGMA table_info(demo_orders)").all() as { name: string }[]).map((column) => column.name));
  if (!columns.has("admin_note")) db.exec("ALTER TABLE demo_orders ADD COLUMN admin_note TEXT NOT NULL DEFAULT ''");
  if (!columns.has("admin_note_updated_at")) db.exec("ALTER TABLE demo_orders ADD COLUMN admin_note_updated_at INTEGER");
}

function migrateDemoOrderRequestFingerprints(db: DatabaseSync) {
  const columns = db.prepare("PRAGMA table_info(demo_orders)").all() as { name: string }[];
  if (!columns.some((column) => column.name === "request_fingerprint")) {
    db.exec("ALTER TABLE demo_orders ADD COLUMN request_fingerprint TEXT");
  }
}

function migrateOrderPreviews(db: DatabaseSync) {
  if (db.prepare("SELECT 1 FROM catalog_meta WHERE key='order_previews_v1'").get()) return;
  const orders = db.prepare("SELECT id FROM demo_orders").all() as { id: string }[];
  const findPreview = db.prepare("SELECT mime_type, bytes FROM customization_previews WHERE draft_id = ? AND revision = ?");
  const hasPreview = db.prepare("SELECT 1 FROM demo_order_item_previews WHERE order_id=? AND item_index=?");
  const insert = db.prepare("INSERT OR IGNORE INTO demo_order_item_previews (order_id, item_index, mime_type, bytes) VALUES (?, ?, ?, ?)");
  for (const order of orders) {
    let items: { designSnapshot?: { draftId?: string; revision?: number } }[];
    // Old frozen documents can exceed a Worker's memory budget when parsed as
    // a complete array. Build their bounded metadata projection one at a time.
    try { items = frozenOrderItemsMetadata(order.id, db) as typeof items; }
    catch { continue; }
    if (!Array.isArray(items)) continue;
    items.forEach((item, index) => {
      const snapshot = item?.designSnapshot;
      const revision = snapshot?.revision;
      if (!snapshot || typeof snapshot.draftId !== "string" || typeof revision !== "number" || !Number.isSafeInteger(revision)) return;
      if (hasPreview.get(order.id, index)) return;
      const preview = findPreview.get(snapshot.draftId, revision) as { mime_type: string; bytes: Uint8Array } | undefined;
      if (preview) insert.run(order.id, index, preview.mime_type, preview.bytes);
    });
  }
  db.prepare("INSERT INTO catalog_meta(key,value) VALUES('order_previews_v1','1')").run();
}

function migrateDemoOrderAccounts(db: DatabaseSync) {
  const columns = db.prepare("PRAGMA table_info(demo_orders)").all() as { name: string }[];
  if (!columns.some((column) => column.name === "customer_id")) {
    db.exec("ALTER TABLE demo_orders ADD COLUMN customer_id TEXT REFERENCES customers(id) ON DELETE SET NULL");
  }
  if (!columns.some((column) => column.name === "address_updated_at")) {
    db.exec("ALTER TABLE demo_orders ADD COLUMN address_updated_at INTEGER");
  }
  db.exec("CREATE INDEX IF NOT EXISTS demo_orders_customer_created ON demo_orders(customer_id, created_at DESC)");
}

function migrateProductEditor(db: DatabaseSync) {
  const addColumns = (table: string, columns: Record<string, string>) => {
    const existing = new Set((db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[]).map((column) => column.name));
    for (const [name, definition] of Object.entries(columns)) if (!existing.has(name)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${name} ${definition}`);
  };
  const hadProductAttributes = (db.prepare("PRAGMA table_info(store_products)").all() as { name: string }[]).some((column) => column.name === "product_attributes_json");
  addColumns("catalog_images", { file_name: "TEXT", retained: "INTEGER NOT NULL DEFAULT 0 CHECK (retained IN (0, 1))", alt_text: "TEXT NOT NULL DEFAULT ''", revision: "INTEGER NOT NULL DEFAULT 1", updated_at: "INTEGER" });
  addColumns("store_products", {
    image_id: "TEXT REFERENCES catalog_images(id) ON DELETE SET NULL",
    source_image_hidden: "INTEGER NOT NULL DEFAULT 0 CHECK (source_image_hidden IN (0, 1))",
    description_html: "TEXT",
    seo_title: "TEXT NOT NULL DEFAULT ''",
    seo_description: "TEXT NOT NULL DEFAULT ''",
    tags_json: "TEXT NOT NULL DEFAULT '[]'",
    options_json: "TEXT NOT NULL DEFAULT '[]'",
    model_presentation_json: "TEXT",
    product_attributes_json: "TEXT",
  });
  // Keep structured merchant edits made before the unified attribute field existed.
  // Obsolete free-text columns are intentionally not imported into the new workflow.
  if (!hadProductAttributes) db.exec("UPDATE store_products SET product_attributes_json = json_extract(model_presentation_json, '$.attributes') WHERE model_presentation_json IS NOT NULL AND json_valid(model_presentation_json) AND json_type(model_presentation_json, '$.attributes') = 'array'");
  addColumns("store_product_variants", {
    compare_at_cents: "INTEGER CHECK (compare_at_cents IS NULL OR compare_at_cents >= 0)",
    status: "TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'draft'))",
  });
  if (db.prepare("SELECT 1 FROM catalog_meta WHERE key = 'product_editor_v2'").get()) return;
  const missing = db.prepare(`SELECT p.id, p.source_id FROM store_products p
    WHERE p.source_kind = 'model' AND NOT EXISTS (SELECT 1 FROM store_product_variants v WHERE v.product_id = p.id)`).all() as { id: string; source_id: string }[];
  databaseTransaction(db, () => {
    const insert = db.prepare("INSERT INTO store_product_variants (id, product_id, title, sku, price_cents, sort_order) VALUES (?, ?, 'Default', ?, NULL, 0)");
    for (const product of missing) {
      const token = product.id.replace(/[^a-zA-Z0-9]/g, "").slice(-16).toUpperCase();
      insert.run(`var_${product.id}`, product.id, `POD-${token}`);
    }
    db.prepare("INSERT INTO catalog_meta (key, value) VALUES ('product_editor_v2', '1')").run();
  });
}

function migrateConnectedProducts(db: DatabaseSync) {
  if (db.prepare("SELECT 1 FROM catalog_meta WHERE key = 'unified_products_v1'").get()) return;
  type Legacy = { id: string; source_type: "model" | "design_product"; source_id: string; title: string; description: string; source_version: number; created_at: number; updated_at: number };
  const rows = db.prepare("SELECT id, source_type, source_id, title, description, source_version, created_at, updated_at FROM printine_products").all() as Legacy[];
  const connection = db.prepare("SELECT app_id, environment FROM printine_connection WHERE id = 1").get() as { app_id: string; environment: string } | undefined;
  databaseTransaction(db, () => {
    const insert = db.prepare("INSERT OR IGNORE INTO store_products (id, source_kind, customization_mode, source_id, source_version, source_app_id, source_environment, title, description, slug, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'draft', ?, ?)");
    for (const row of rows) {
      insert.run(row.id, row.source_type, row.source_type === "model" ? "full_custom" : "ready_to_buy", row.source_id, row.source_version, connection?.app_id ?? null, connection?.environment ?? null, row.title, row.description, `imported-${row.id}`, row.created_at, row.updated_at);
    }
    db.prepare("INSERT INTO catalog_meta (key, value) VALUES ('unified_products_v1', '1')").run();
  });
}

function seedShipping(db: DatabaseSync) {
  if (db.prepare("SELECT 1 FROM shipping_meta WHERE id = 1").get()) return;
  const now = Math.floor(Date.now() / 1000);
  databaseTransaction(db, () => {
    db.prepare("INSERT INTO shipping_meta (id, version, updated_at) VALUES (1, 1, ?)").run(now);
    const zone = db.prepare("INSERT INTO shipping_zones (id, name, active, sort_order) VALUES (?, ?, 1, ?)");
    const country = db.prepare("INSERT INTO shipping_zone_countries (zone_id, country_code) VALUES (?, ?)");
    const option = db.prepare("INSERT INTO shipping_options (id, zone_id, name, service_code, active, price_cents, free_over_cents, min_days, max_days, sort_order) VALUES (?, ?, ?, ?, 1, ?, ?, ?, ?, ?)");
    zone.run("ship_zone_us", "United States", 0);
    country.run("ship_zone_us", "US");
    option.run("ship_option_us_standard", "ship_zone_us", "Standard", "demo-standard", 600, 5000, 5, 9, 0);
    option.run("ship_option_us_express", "ship_zone_us", "Express", "demo-express", 1400, null, 2, 4, 1);
    zone.run("ship_zone_ca", "Canada", 1);
    country.run("ship_zone_ca", "CA");
    option.run("ship_option_ca_standard", "ship_zone_ca", "Standard", "demo-standard", 1200, null, 7, 14, 0);
    option.run("ship_option_ca_express", "ship_zone_ca", "Express", "demo-express", 2400, null, 3, 7, 1);
  });
}

function seedCatalog(db: DatabaseSync) {
  if (db.prepare("SELECT 1 FROM catalog_meta WHERE key = 'demo_catalog_v1'").get()) return;
  const now = Math.floor(Date.now() / 1000);
  const slug = (name: string) => name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  const categoryNames = ["Apparel", ...CATEGORIES];
  const collectionNames = [...new Set(PRODUCTS.map((product) => product.collection))];
  databaseTransaction(db, () => {
    const insertCategory = db.prepare("INSERT INTO catalog_categories (id, name, slug, parent_id, sort_order, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)");
    categoryNames.forEach((name, index) => insertCategory.run(`cat_${slug(name)}`, name, slug(name), ["T-Shirts", "Hoodies"].includes(name) ? "cat_apparel" : null, index, now, now));
    const insertCollection = db.prepare("INSERT INTO catalog_collections (id, name, slug, sort_order, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)");
    collectionNames.forEach((name, index) => insertCollection.run(`col_${slug(name)}`, name, slug(name), index, now, now));
    const categoryLink = db.prepare("INSERT INTO catalog_category_products (category_id, product_id) VALUES (?, ?)");
    const collectionLink = db.prepare("INSERT INTO catalog_collection_products (collection_id, product_id) VALUES (?, ?)");
    for (const product of PRODUCTS) {
      categoryLink.run(`cat_${slug(product.category)}`, product.id);
      if (product.tags.includes("gift")) categoryLink.run("cat_gifts", product.id);
      collectionLink.run(`col_${slug(product.collection)}`, product.id);
    }
    db.prepare("INSERT INTO catalog_meta (key, value) VALUES ('demo_catalog_v1', '1')").run();
  });
}
