PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS admin_users (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('owner', 'admin', 'staff')),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'disabled')),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  last_login_at INTEGER
);

CREATE TABLE IF NOT EXISTS admin_sessions (
  token_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES admin_users(id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS admin_sessions_user ON admin_sessions(user_id);
CREATE INDEX IF NOT EXISTS admin_sessions_expiry ON admin_sessions(expires_at);

CREATE TABLE IF NOT EXISTS admin_login_attempts (
  email TEXT PRIMARY KEY,
  failures INTEGER NOT NULL DEFAULT 0,
  locked_until INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS customers (
  id TEXT PRIMARY KEY,
  first_name TEXT NOT NULL,
  last_name TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE,
  phone TEXT NOT NULL DEFAULT '',
  location TEXT NOT NULL DEFAULT '',
  password_hash TEXT,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'disabled')),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  last_login_at INTEGER
);

CREATE TABLE IF NOT EXISTS customer_sessions (
  token_hash TEXT PRIMARY KEY,
  customer_id TEXT NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS customer_sessions_customer ON customer_sessions(customer_id);
CREATE INDEX IF NOT EXISTS customer_sessions_expiry ON customer_sessions(expires_at);

-- Native-app credentials use separate token families; browser cookies remain unchanged.
CREATE TABLE IF NOT EXISTS customer_app_sessions (
  id TEXT PRIMARY KEY,
  customer_id TEXT NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  revoked_at INTEGER
);
CREATE INDEX IF NOT EXISTS customer_app_sessions_customer ON customer_app_sessions(customer_id);
CREATE INDEX IF NOT EXISTS customer_app_sessions_expiry ON customer_app_sessions(expires_at);

-- Consumed refresh hashes stay until the family expires, allowing reuse detection.
-- Only SHA-256 hashes are stored; plaintext credentials exist only in responses.
CREATE TABLE IF NOT EXISTS customer_app_tokens (
  access_token_hash TEXT PRIMARY KEY,
  refresh_token_hash TEXT NOT NULL UNIQUE,
  session_id TEXT NOT NULL REFERENCES customer_app_sessions(id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL,
  access_expires_at INTEGER NOT NULL,
  refresh_expires_at INTEGER NOT NULL,
  used_at INTEGER
);
CREATE INDEX IF NOT EXISTS customer_app_tokens_session ON customer_app_tokens(session_id);

CREATE TABLE IF NOT EXISTS customer_cart_items (
  id TEXT PRIMARY KEY,
  customer_id TEXT NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
  line_key TEXT NOT NULL,
  product_id TEXT NOT NULL,
  variant_id TEXT NOT NULL,
  quantity INTEGER NOT NULL CHECK (quantity BETWEEN 1 AND 99),
  design_session_id TEXT,
  design_reference TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  UNIQUE (customer_id, line_key)
);
CREATE INDEX IF NOT EXISTS customer_cart_items_customer ON customer_cart_items(customer_id, created_at);

CREATE TABLE IF NOT EXISTS customer_cart_mutations (
  customer_id TEXT NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
  mutation_id TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (customer_id, mutation_id)
);
CREATE INDEX IF NOT EXISTS customer_cart_mutations_created ON customer_cart_mutations(created_at);

CREATE TABLE IF NOT EXISTS customer_login_attempts (
  email TEXT PRIMARY KEY,
  failures INTEGER NOT NULL DEFAULT 0,
  locked_until INTEGER NOT NULL DEFAULT 0
);

-- External sign-in identities. The provider subject is stable even if the email changes.
CREATE TABLE IF NOT EXISTS customer_identities (
  provider TEXT NOT NULL CHECK (provider IN ('google')),
  subject TEXT NOT NULL,
  customer_id TEXT NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
  email TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  last_login_at INTEGER NOT NULL,
  PRIMARY KEY (provider, subject)
);
CREATE INDEX IF NOT EXISTS customer_identities_customer ON customer_identities(customer_id);

-- Customer-owned and anonymous browser-owned Full Custom drafts stay in this
-- shop until an artwork storage and Printine handoff contract is available.
CREATE TABLE IF NOT EXISTS customization_drafts (
  id TEXT PRIMARY KEY,
  owner_kind TEXT NOT NULL CHECK (owner_kind IN ('customer', 'guest')),
  owner_id TEXT NOT NULL,
  product_id TEXT NOT NULL REFERENCES store_products(id) ON DELETE CASCADE,
  variant_id TEXT NOT NULL REFERENCES store_product_variants(id) ON DELETE CASCADE,
  model_id TEXT NOT NULL,
  model_version INTEGER NOT NULL,
  app_id TEXT NOT NULL,
  environment TEXT NOT NULL,
  placement_ids_json TEXT NOT NULL,
  design_reference_json TEXT NOT NULL DEFAULT '{}',
  order_artwork_manifest_json TEXT,
  revision INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS customization_drafts_owner_variant
  ON customization_drafts(owner_kind, owner_id, product_id, variant_id, model_id, model_version, app_id, environment)
  WHERE owner_kind = 'guest';
CREATE INDEX IF NOT EXISTS customization_drafts_updated ON customization_drafts(updated_at);

-- Immutable Easy Customize cart snapshots; later detail-page edits never overwrite a bag item.
CREATE TABLE IF NOT EXISTS easy_customization_snapshots (
  id TEXT PRIMARY KEY,
  owner_kind TEXT NOT NULL CHECK (owner_kind IN ('customer', 'guest')),
  owner_id TEXT NOT NULL,
  product_id TEXT NOT NULL REFERENCES store_products(id) ON DELETE CASCADE,
  variant_id TEXT NOT NULL REFERENCES store_product_variants(id) ON DELETE CASCADE,
  work_id TEXT NOT NULL,
  work_revision INTEGER NOT NULL,
  model_id TEXT NOT NULL,
  model_version INTEGER NOT NULL,
  model_variant_id TEXT,
  specification_title TEXT,
  app_id TEXT NOT NULL,
  environment TEXT NOT NULL,
  design_digest TEXT NOT NULL,
  design_reference_json TEXT NOT NULL,
  view_id TEXT NOT NULL,
  mime_type TEXT,
  bytes BLOB,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS easy_snapshots_owner_design ON easy_customization_snapshots
  (owner_kind, owner_id, product_id, variant_id, work_id, work_revision, design_digest);

-- Browser-composited previews are kept by draft revision so an order retains
-- the exact image the buyer approved even after later edits to the draft.
CREATE TABLE IF NOT EXISTS customization_previews (
  draft_id TEXT NOT NULL,
  revision INTEGER NOT NULL,
  owner_kind TEXT NOT NULL CHECK (owner_kind IN ('customer', 'guest')),
  owner_id TEXT NOT NULL,
  product_id TEXT NOT NULL,
  variant_id TEXT NOT NULL,
  mime_type TEXT NOT NULL CHECK (mime_type IN ('image/png', 'image/webp')),
  bytes BLOB NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (draft_id, revision)
);
CREATE INDEX IF NOT EXISTS customization_previews_owner ON customization_previews(owner_kind, owner_id, draft_id, revision);

-- Additional angles of the same saved design. The original primary preview
-- remains immutable for carts and historical order snapshots.
CREATE TABLE IF NOT EXISTS customization_preview_views (
  draft_id TEXT NOT NULL,
  revision INTEGER NOT NULL,
  view_id TEXT NOT NULL,
  owner_kind TEXT NOT NULL CHECK (owner_kind IN ('customer', 'guest')),
  owner_id TEXT NOT NULL,
  mime_type TEXT NOT NULL CHECK (mime_type IN ('image/png', 'image/webp')),
  bytes BLOB NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (draft_id, revision, view_id)
);

-- Renderer upgrades regenerate derived angles without replacing legacy images,
-- the approved primary preview, or any editable/checkout design documents.
CREATE TABLE IF NOT EXISTS customization_preview_view_versions (
  draft_id TEXT NOT NULL,
  revision INTEGER NOT NULL,
  view_id TEXT NOT NULL,
  renderer_version TEXT NOT NULL,
  owner_kind TEXT NOT NULL CHECK (owner_kind IN ('customer', 'guest')),
  owner_id TEXT NOT NULL,
  mime_type TEXT NOT NULL CHECK (mime_type IN ('image/png', 'image/webp')),
  bytes BLOB NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (draft_id, revision, view_id, renderer_version)
);

CREATE TABLE IF NOT EXISTS customization_images (
  id TEXT PRIMARY KEY,
  owner_kind TEXT NOT NULL CHECK (owner_kind IN ('customer', 'guest')),
  owner_id TEXT NOT NULL,
  mime_type TEXT NOT NULL CHECK (mime_type IN ('image/jpeg', 'image/png', 'image/webp')),
  file_name TEXT NOT NULL,
  bytes BLOB NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS customization_images_owner ON customization_images(owner_kind, owner_id, created_at DESC);
CREATE TABLE IF NOT EXISTS customization_clipart_imports (
  image_id TEXT PRIMARY KEY REFERENCES customization_images(id) ON DELETE CASCADE,
  source_url TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS customization_clipart_imports_source ON customization_clipart_imports(source_url);

CREATE TABLE IF NOT EXISTS customer_addresses (
  id TEXT PRIMARY KEY,
  customer_id TEXT NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
  first_name TEXT NOT NULL,
  last_name TEXT NOT NULL,
  phone TEXT NOT NULL DEFAULT '',
  country TEXT NOT NULL,
  address1 TEXT NOT NULL,
  address2 TEXT NOT NULL DEFAULT '',
  city TEXT NOT NULL,
  state TEXT NOT NULL DEFAULT '',
  postal TEXT NOT NULL,
  is_default INTEGER NOT NULL DEFAULT 0 CHECK (is_default IN (0, 1)),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS customer_addresses_customer ON customer_addresses(customer_id);
CREATE UNIQUE INDEX IF NOT EXISTS customer_addresses_one_default
  ON customer_addresses(customer_id) WHERE is_default = 1;

CREATE TABLE IF NOT EXISTS catalog_meta (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS store_pages (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  slug TEXT NOT NULL UNIQUE,
  content_html TEXT NOT NULL DEFAULT '',
  content_text TEXT NOT NULL DEFAULT '',
  visibility TEXT NOT NULL DEFAULT 'hidden' CHECK (visibility IN ('visible', 'hidden')),
  publish_at INTEGER,
  seo_title TEXT NOT NULL DEFAULT '',
  seo_description TEXT NOT NULL DEFAULT '',
  revision INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS store_menus (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  handle TEXT NOT NULL UNIQUE,
  is_default INTEGER NOT NULL DEFAULT 0 CHECK (is_default IN (0, 1)),
  placement TEXT UNIQUE CHECK (placement IN ('main', 'footer', 'account')),
  items_json TEXT NOT NULL DEFAULT '[]',
  revision INTEGER NOT NULL DEFAULT 1,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS catalog_images (
  id TEXT PRIMARY KEY,
  mime_type TEXT NOT NULL CHECK (mime_type IN ('image/jpeg', 'image/png', 'image/webp')),
  file_name TEXT,
  alt_text TEXT NOT NULL DEFAULT '',
  revision INTEGER NOT NULL DEFAULT 1,
  updated_at INTEGER,
  retained INTEGER NOT NULL DEFAULT 0 CHECK (retained IN (0, 1)),
  bytes BLOB NOT NULL,
  created_at INTEGER NOT NULL
);

-- Public merchant downloads and videos; customer artwork is stored separately.
CREATE TABLE IF NOT EXISTS content_files (
  id TEXT PRIMARY KEY,
  file_name TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('video', 'file')),
  bytes BLOB NOT NULL,
  revision INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS catalog_categories (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  slug TEXT NOT NULL UNIQUE,
  image_id TEXT REFERENCES catalog_images(id) ON DELETE SET NULL,
  parent_id TEXT REFERENCES catalog_categories(id) ON DELETE RESTRICT,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'hidden')),
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS catalog_categories_parent ON catalog_categories(parent_id);

CREATE TABLE IF NOT EXISTS catalog_collections (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  slug TEXT NOT NULL UNIQUE,
  image_id TEXT REFERENCES catalog_images(id) ON DELETE SET NULL,
  description TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'hidden')),
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS catalog_category_products (
  category_id TEXT NOT NULL REFERENCES catalog_categories(id) ON DELETE CASCADE,
  product_id TEXT NOT NULL,
  PRIMARY KEY (category_id, product_id)
);
CREATE INDEX IF NOT EXISTS catalog_category_products_product ON catalog_category_products(product_id);

CREATE TABLE IF NOT EXISTS catalog_collection_products (
  collection_id TEXT NOT NULL REFERENCES catalog_collections(id) ON DELETE CASCADE,
  product_id TEXT NOT NULL,
  PRIMARY KEY (collection_id, product_id)
);
CREATE INDEX IF NOT EXISTS catalog_collection_products_product ON catalog_collection_products(product_id);

CREATE TABLE IF NOT EXISTS shipping_meta (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  version INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS shipping_zones (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  active INTEGER NOT NULL CHECK (active IN (0, 1)),
  sort_order INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS shipping_zone_countries (
  zone_id TEXT NOT NULL REFERENCES shipping_zones(id) ON DELETE CASCADE,
  country_code TEXT NOT NULL UNIQUE,
  PRIMARY KEY (zone_id, country_code)
);

CREATE TABLE IF NOT EXISTS shipping_options (
  id TEXT PRIMARY KEY,
  zone_id TEXT NOT NULL REFERENCES shipping_zones(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  service_code TEXT NOT NULL,
  active INTEGER NOT NULL CHECK (active IN (0, 1)),
  price_cents INTEGER NOT NULL CHECK (price_cents >= 0),
  free_over_cents INTEGER CHECK (free_over_cents IS NULL OR free_over_cents >= 0),
  min_days INTEGER NOT NULL CHECK (min_days >= 1),
  max_days INTEGER NOT NULL CHECK (max_days >= min_days),
  sort_order INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS shipping_options_zone ON shipping_options(zone_id);

CREATE TABLE IF NOT EXISTS shipping_quotes (
  id TEXT PRIMARY KEY,
  config_version INTEGER NOT NULL,
  cart_hash TEXT NOT NULL,
  destination_hash TEXT NOT NULL,
  option_id TEXT NOT NULL,
  subtotal_cents INTEGER NOT NULL,
  shipping_cents INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS shipping_quotes_expiry ON shipping_quotes(expires_at);

-- Demo checkout orders are snapshots. No card data or payment credentials are stored.
CREATE TABLE IF NOT EXISTS demo_orders (
  id TEXT PRIMARY KEY,
  order_no TEXT NOT NULL UNIQUE,
  access_token_hash TEXT NOT NULL,
  idempotency_key TEXT NOT NULL UNIQUE,
  request_fingerprint TEXT,
  customer_id TEXT REFERENCES customers(id) ON DELETE SET NULL,
  email TEXT NOT NULL,
  address_json TEXT NOT NULL,
  items_json TEXT NOT NULL,
  subtotal_cents INTEGER NOT NULL CHECK (subtotal_cents >= 0),
  shipping_cents INTEGER NOT NULL CHECK (shipping_cents >= 0),
  total_cents INTEGER NOT NULL CHECK (total_cents >= 0),
  shipping_method TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'order_confirmed',
  created_at INTEGER NOT NULL,
  address_updated_at INTEGER,
  admin_note TEXT NOT NULL DEFAULT '',
  admin_note_updated_at INTEGER,
  fulfillment_status TEXT NOT NULL DEFAULT 'unfulfilled' CHECK (fulfillment_status IN ('unfulfilled', 'in_progress', 'on_hold', 'fulfilled')),
  fulfillment_resume_status TEXT CHECK (fulfillment_resume_status IN ('unfulfilled', 'in_progress')),
  delivered_at INTEGER,
  -- not_required: demo checkout without a payment step. Fulfillment is queued only once this is not_required or paid.
  payment_status TEXT NOT NULL DEFAULT 'not_required',
  payment_provider TEXT,
  stripe_session_id TEXT,
  stripe_payment_intent_id TEXT,
  paid_at INTEGER
);
CREATE INDEX IF NOT EXISTS demo_orders_created_at ON demo_orders(created_at DESC);

-- A bounded projection of immutable line metadata. Private vector documents
-- remain in demo_orders.items_json and are only opened for fulfillment.
CREATE TABLE IF NOT EXISTS demo_order_items_metadata (
  order_id TEXT PRIMARY KEY REFERENCES demo_orders(id) ON DELETE CASCADE,
  metadata_json TEXT NOT NULL
);

-- A checkout remains one commercial order. Each fulfillment order owns an
-- immutable allocation of purchased item indices and quantities.
CREATE TABLE IF NOT EXISTS demo_fulfillment_orders (
  id TEXT PRIMARY KEY,
  order_id TEXT NOT NULL REFERENCES demo_orders(id) ON DELETE CASCADE,
  routing_key TEXT NOT NULL,
  provider TEXT NOT NULL CHECK (provider IN ('store', 'printine')),
  app_id TEXT,
  environment TEXT,
  external_order_id TEXT,
  fulfillment_status TEXT NOT NULL DEFAULT 'unfulfilled' CHECK (fulfillment_status IN ('unfulfilled', 'in_progress', 'on_hold', 'fulfilled')),
  fulfillment_resume_status TEXT CHECK (fulfillment_resume_status IN ('unfulfilled', 'in_progress')),
  delivered_at INTEGER,
  review_required INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  UNIQUE(order_id, routing_key),
  UNIQUE(app_id, environment, external_order_id)
);
CREATE INDEX IF NOT EXISTS demo_fulfillment_orders_parent ON demo_fulfillment_orders(order_id, created_at, id);
CREATE TABLE IF NOT EXISTS demo_fulfillment_order_lines (
  fulfillment_order_id TEXT NOT NULL REFERENCES demo_fulfillment_orders(id) ON DELETE CASCADE,
  item_index INTEGER NOT NULL CHECK (item_index >= 0),
  quantity INTEGER NOT NULL CHECK (quantity > 0),
  PRIMARY KEY (fulfillment_order_id, item_index)
);

CREATE TABLE IF NOT EXISTS demo_order_tags (
  order_id TEXT NOT NULL REFERENCES demo_orders(id) ON DELETE CASCADE,
  tag TEXT NOT NULL COLLATE NOCASE CHECK (length(tag) BETWEEN 1 AND 40),
  created_at INTEGER NOT NULL,
  PRIMARY KEY (order_id, tag)
);
CREATE INDEX IF NOT EXISTS demo_order_tags_tag ON demo_order_tags(tag);

-- Manual shop fulfillment is distinct from Printine production submission.
CREATE TABLE IF NOT EXISTS demo_order_fulfillment_holds (
  id TEXT PRIMARY KEY,
  order_id TEXT NOT NULL REFERENCES demo_orders(id) ON DELETE CASCADE,
  fulfillment_order_id TEXT REFERENCES demo_fulfillment_orders(id),
  reason TEXT NOT NULL,
  detail TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL,
  released_at INTEGER
);
CREATE INDEX IF NOT EXISTS demo_order_fulfillment_holds_active ON demo_order_fulfillment_holds(order_id, released_at);

CREATE TABLE IF NOT EXISTS demo_order_tracking (
  id TEXT PRIMARY KEY,
  order_id TEXT NOT NULL REFERENCES demo_orders(id) ON DELETE CASCADE,
  fulfillment_order_id TEXT REFERENCES demo_fulfillment_orders(id),
  tracking_number TEXT NOT NULL,
  carrier TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  voided_at INTEGER
);
CREATE INDEX IF NOT EXISTS demo_order_tracking_order ON demo_order_tracking(order_id, created_at, id);

CREATE TABLE IF NOT EXISTS demo_order_fulfillment_events (
  id TEXT PRIMARY KEY,
  order_id TEXT NOT NULL REFERENCES demo_orders(id) ON DELETE CASCADE,
  fulfillment_order_id TEXT REFERENCES demo_fulfillment_orders(id),
  actor_name TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('unfulfilled', 'in_progress', 'hold_added', 'hold_released', 'fulfilled', 'delivered')),
  title TEXT NOT NULL,
  detail TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS demo_order_fulfillment_events_order ON demo_order_fulfillment_events(order_id, created_at DESC, id DESC);

-- Staff comments stay in the admin order timeline and are never part of the customer order response.
CREATE TABLE IF NOT EXISTS demo_order_comments (
  id TEXT PRIMARY KEY,
  order_id TEXT NOT NULL REFERENCES demo_orders(id) ON DELETE CASCADE,
  author_id TEXT REFERENCES admin_users(id) ON DELETE SET NULL,
  author_name TEXT NOT NULL,
  body TEXT NOT NULL CHECK (length(body) BETWEEN 1 AND 2000),
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS demo_order_comments_order_created ON demo_order_comments(order_id, created_at DESC, id DESC);

-- Accepted orders own their approved effect images. Catalog, variant, or draft
-- deletion must not remove a customer's order preview.
CREATE TABLE IF NOT EXISTS demo_order_item_previews (
  order_id TEXT NOT NULL REFERENCES demo_orders(id) ON DELETE CASCADE,
  item_index INTEGER NOT NULL CHECK (item_index >= 0),
  mime_type TEXT NOT NULL CHECK (mime_type IN ('image/png', 'image/webp')),
  bytes BLOB NOT NULL,
  PRIMARY KEY (order_id, item_index)
);

-- Original customer files survive guest-image retention and later draft edits.
CREATE TABLE IF NOT EXISTS demo_order_item_artwork_manifests (
  order_id TEXT NOT NULL REFERENCES demo_orders(id),
  item_index INTEGER NOT NULL,
  manifest_json TEXT NOT NULL,
  PRIMARY KEY(order_id,item_index)
);
CREATE TABLE IF NOT EXISTS demo_order_item_artworks (
  order_id TEXT NOT NULL REFERENCES demo_orders(id),
  item_index INTEGER NOT NULL,
  sha256 TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  bytes BLOB NOT NULL,
  PRIMARY KEY(order_id,item_index,sha256)
);

CREATE TABLE IF NOT EXISTS printine_connection (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  encrypted_key TEXT NOT NULL,
  key_suffix TEXT NOT NULL,
  app_id TEXT NOT NULL,
  workspace_id TEXT NOT NULL,
  environment TEXT NOT NULL,
  scopes_json TEXT NOT NULL,
  verified_at INTEGER NOT NULL
);

-- Third-party integrations configured in admin. Secrets are an AES-256-GCM JSON envelope.
CREATE TABLE IF NOT EXISTS integration_settings (
  provider TEXT PRIMARY KEY CHECK (provider IN ('google', 'stripe')),
  enabled INTEGER NOT NULL DEFAULT 0 CHECK (enabled IN (0, 1)),
  config_json TEXT NOT NULL DEFAULT '{}',
  secrets_encrypted TEXT,
  updated_at INTEGER NOT NULL,
  updated_by TEXT
);

CREATE TABLE IF NOT EXISTS printine_products (
  id TEXT PRIMARY KEY,
  source_type TEXT NOT NULL CHECK (source_type IN ('model', 'design_product')),
  source_id TEXT NOT NULL,
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  source_version INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'published')),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  UNIQUE(source_type, source_id)
);
CREATE INDEX IF NOT EXISTS printine_products_status ON printine_products(status, updated_at);

-- One catalog for every merchant product. The source kind is immutable after creation.
CREATE TABLE IF NOT EXISTS store_products (
  id TEXT PRIMARY KEY,
  source_kind TEXT NOT NULL CHECK (source_kind IN ('model', 'design_product', 'manual')),
  customization_mode TEXT NOT NULL CHECK (
    (source_kind = 'model' AND customization_mode = 'full_custom') OR
    (source_kind = 'design_product' AND customization_mode IN ('easy_customize', 'ready_to_buy')) OR
    (source_kind = 'manual' AND customization_mode = 'standard')
  ),
  source_id TEXT,
  source_version INTEGER,
  source_model_id TEXT,
  source_app_id TEXT,
  source_environment TEXT,
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  description_html TEXT,
  image_id TEXT REFERENCES catalog_images(id) ON DELETE SET NULL,
  source_image_hidden INTEGER NOT NULL DEFAULT 0 CHECK (source_image_hidden IN (0, 1)),
  seo_title TEXT NOT NULL DEFAULT '',
  seo_description TEXT NOT NULL DEFAULT '',
  tags_json TEXT NOT NULL DEFAULT '[]',
  options_json TEXT NOT NULL DEFAULT '[]',
  model_presentation_json TEXT,
  product_attributes_json TEXT,
  slug TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'published')),
  currency TEXT NOT NULL DEFAULT 'USD' CHECK (currency = 'USD'),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  CHECK ((source_kind = 'manual' AND source_id IS NULL AND source_version IS NULL) OR
         (source_kind <> 'manual' AND source_id IS NOT NULL AND source_version IS NOT NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS store_products_source ON store_products(source_kind, source_app_id, source_environment, source_id) WHERE source_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS store_products_status ON store_products(status, updated_at);
CREATE TRIGGER IF NOT EXISTS store_products_source_kind_immutable
  BEFORE UPDATE OF source_kind ON store_products
  WHEN OLD.source_kind <> NEW.source_kind
  BEGIN SELECT RAISE(ABORT, 'Product source kind cannot change'); END;

CREATE TABLE IF NOT EXISTS store_design_sync (
  product_id TEXT PRIMARY KEY REFERENCES store_products(id) ON DELETE CASCADE,
  ticket TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS store_product_media_preferences (
  product_id TEXT PRIMARY KEY REFERENCES store_products(id) ON DELETE CASCADE,
  settings_json TEXT NOT NULL DEFAULT '{"order":[],"hidden":[]}'
);

CREATE TABLE IF NOT EXISTS store_product_images (
  product_id TEXT NOT NULL REFERENCES store_products(id) ON DELETE CASCADE,
  image_id TEXT NOT NULL REFERENCES catalog_images(id) ON DELETE CASCADE,
  sort_order INTEGER NOT NULL,
  PRIMARY KEY (product_id, image_id),
  UNIQUE (product_id, sort_order)
);
CREATE INDEX IF NOT EXISTS store_product_images_image ON store_product_images(image_id);

CREATE TABLE IF NOT EXISTS store_product_variants (
  id TEXT PRIMARY KEY,
  product_id TEXT NOT NULL REFERENCES store_products(id) ON DELETE CASCADE,
  source_variant_id TEXT,
  title TEXT NOT NULL,
  option_values_json TEXT NOT NULL DEFAULT '{}',
  sku TEXT NOT NULL UNIQUE,
  price_cents INTEGER CHECK (price_cents IS NULL OR price_cents >= 0),
  compare_at_cents INTEGER CHECK (compare_at_cents IS NULL OR compare_at_cents >= 0),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'draft')),
  sort_order INTEGER NOT NULL DEFAULT 0,
  UNIQUE(product_id, source_variant_id)
);
CREATE INDEX IF NOT EXISTS store_product_variants_product ON store_product_variants(product_id, sort_order);

CREATE TABLE IF NOT EXISTS printine_order_requests (
 id TEXT PRIMARY KEY, order_id TEXT NOT NULL REFERENCES demo_orders(id), fulfillment_order_id TEXT REFERENCES demo_fulfillment_orders(id),
 external_order_id TEXT, app_id TEXT NOT NULL, environment TEXT NOT NULL,
 idempotency_key TEXT NOT NULL, payload_json TEXT NOT NULL, state TEXT NOT NULL DEFAULT 'pending',
 printine_order_id TEXT, remote_status TEXT, remote_version INTEGER NOT NULL DEFAULT 0, receipt_json TEXT,
 last_error TEXT, artwork_archived_at INTEGER, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
 UNIQUE(order_id,app_id,environment), UNIQUE(printine_order_id)
);
CREATE TABLE IF NOT EXISTS printine_webhook_settings (
 id INTEGER PRIMARY KEY CHECK(id=1), app_id TEXT NOT NULL, environment TEXT NOT NULL,
 secret_encrypted TEXT NOT NULL, updated_at INTEGER NOT NULL
);

-- Immutable merchant-reviewed payment requests; retries reuse the original upstream key.
CREATE TABLE IF NOT EXISTS printine_payment_intents (
 id TEXT PRIMARY KEY, request_id TEXT NOT NULL REFERENCES printine_order_requests(id),
 quote_id TEXT NOT NULL, quote_version INTEGER NOT NULL, order_version INTEGER NOT NULL,
 currency TEXT NOT NULL, amount_minor INTEGER NOT NULL CHECK(amount_minor>=0),
 request_key TEXT NOT NULL UNIQUE, payload_json TEXT NOT NULL, quote_json TEXT NOT NULL DEFAULT '{}',
 actor_id TEXT NOT NULL, actor_name TEXT NOT NULL,
 state TEXT NOT NULL DEFAULT 'prepared' CHECK(state IN ('prepared','pending','succeeded','failed','unknown')),
 response_json TEXT, last_error TEXT, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
 UNIQUE(request_id,quote_id,quote_version,order_version)
);

-- Private checkout outbox attachments; never returned by Orders APIs.
-- Remove only after Printine acknowledges the same frozen archive and order.
CREATE TABLE IF NOT EXISTS demo_order_item_designs (
 order_id TEXT NOT NULL REFERENCES demo_orders(id) ON DELETE CASCADE, item_index INTEGER NOT NULL CHECK(item_index>=0),
 identity_json TEXT NOT NULL, design_reference_json TEXT NOT NULL,
 prepared_reference_json TEXT, manifest_json TEXT, archive_reference_json TEXT,
 created_at INTEGER NOT NULL, PRIMARY KEY(order_id,item_index)
);
CREATE TABLE IF NOT EXISTS demo_order_item_checkout_images (
 order_id TEXT NOT NULL REFERENCES demo_orders(id) ON DELETE CASCADE, item_index INTEGER NOT NULL CHECK(item_index>=0),
 source_id TEXT NOT NULL, owner_kind TEXT NOT NULL, owner_id TEXT NOT NULL,
 file_name TEXT NOT NULL, mime_type TEXT NOT NULL, bytes BLOB NOT NULL,
 PRIMARY KEY(order_id,item_index,source_id)
);

-- New confirmed checkouts only; stable Printine request keys remain the authoritative idempotency keys.
CREATE TABLE IF NOT EXISTS checkout_fulfillment_jobs (
 request_id TEXT PRIMARY KEY REFERENCES printine_order_requests(id),
 state TEXT NOT NULL DEFAULT 'pending' CHECK(state IN ('pending','running','done','failed')),
 attempts INTEGER NOT NULL DEFAULT 0, next_attempt_at INTEGER NOT NULL,
 lease_until INTEGER, lease_token TEXT, updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS checkout_fulfillment_jobs_due ON checkout_fulfillment_jobs(state,next_attempt_at);
CREATE TABLE IF NOT EXISTS printine_change_intents (
 id TEXT PRIMARY KEY, request_id TEXT NOT NULL REFERENCES printine_order_requests(id),
 request_key TEXT NOT NULL, endpoint TEXT NOT NULL, payload_json TEXT NOT NULL, payload_hash TEXT NOT NULL,
 response_json TEXT, last_error TEXT, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
 actor_name TEXT,
 UNIQUE(request_id,request_key)
);
-- Merchant-only history: one entry per change revision, shared by responses and webhooks.
CREATE TABLE IF NOT EXISTS printine_change_events (
 id TEXT PRIMARY KEY, request_id TEXT NOT NULL REFERENCES printine_order_requests(id),
 change_id TEXT NOT NULL, request_version INTEGER NOT NULL CHECK(request_version > 0),
 type TEXT NOT NULL CHECK(type IN ('cancel_items','change_recipient')),
 status TEXT NOT NULL, action TEXT NOT NULL DEFAULT 'status', actor_name TEXT,
 request_reason TEXT, result_reason TEXT, detail_json TEXT NOT NULL DEFAULT '{}',
 created_at REAL NOT NULL, UNIQUE(request_id,change_id,request_version)
);
CREATE INDEX IF NOT EXISTS printine_change_events_request ON printine_change_events(request_id,created_at DESC);
CREATE TABLE IF NOT EXISTS printine_received_events (
 event_id TEXT PRIMARY KEY, request_id TEXT NOT NULL REFERENCES printine_order_requests(id),
 order_version INTEGER NOT NULL, payload_hash TEXT NOT NULL, payload_json TEXT NOT NULL,
 applied INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL
);

-- Receiver delivery history; keep independently from deduplication records and order events.
CREATE TABLE IF NOT EXISTS printine_webhook_logs (
 id TEXT PRIMARY KEY, received_at INTEGER NOT NULL, duration_ms INTEGER NOT NULL,
 http_status INTEGER NOT NULL, outcome TEXT NOT NULL, signature TEXT NOT NULL,
 code TEXT NOT NULL, message TEXT NOT NULL, app_id TEXT, environment TEXT,
 event_id TEXT, event_type TEXT, is_test INTEGER NOT NULL DEFAULT 0,
 order_id TEXT, external_order_id TEXT, printine_order_id TEXT, order_version INTEGER
);
CREATE INDEX IF NOT EXISTS printine_webhook_logs_received ON printine_webhook_logs(received_at DESC);
CREATE INDEX IF NOT EXISTS printine_webhook_logs_app_test ON printine_webhook_logs(app_id,environment,is_test,received_at DESC);

-- Admin-only version metadata. Storefront, drafts and frozen orders never read it.
CREATE TABLE IF NOT EXISTS admin_model_update_checks (
  model_id TEXT NOT NULL, app_id TEXT NOT NULL, environment TEXT NOT NULL,
  latest_version INTEGER, checked_at INTEGER, attempted_at INTEGER NOT NULL,
  error TEXT,
  PRIMARY KEY (model_id, app_id, environment)
);

-- Immutable display thumbnails only; original previews and artwork remain unchanged.
CREATE TABLE IF NOT EXISTS customization_order_previews (
  design_id TEXT NOT NULL, revision INTEGER NOT NULL, source_sha256 TEXT NOT NULL,
  mime_type TEXT NOT NULL CHECK(mime_type IN ('image/png','image/webp')),
  bytes BLOB NOT NULL, created_at INTEGER NOT NULL,
  PRIMARY KEY(design_id, revision),
  FOREIGN KEY (design_id, revision) REFERENCES customization_previews(draft_id, revision) ON DELETE CASCADE
);

-- Immutable display thumbnails only; original previews and artwork remain unchanged.
CREATE TABLE IF NOT EXISTS easy_cart_order_previews (
  design_id TEXT NOT NULL, revision INTEGER NOT NULL, source_sha256 TEXT NOT NULL,
  mime_type TEXT NOT NULL CHECK(mime_type IN ('image/png','image/webp')),
  bytes BLOB NOT NULL, created_at INTEGER NOT NULL,
  PRIMARY KEY(design_id, revision),
  FOREIGN KEY (design_id) REFERENCES easy_customization_snapshots(id) ON DELETE CASCADE
);


-- Merchant settings and per-admin factors. No plaintext authentication secrets.
CREATE TABLE IF NOT EXISTS store_pricing_settings (
 id INTEGER PRIMARY KEY CHECK(id=1), config_json TEXT NOT NULL,
 version INTEGER NOT NULL DEFAULT 1, updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS store_payment_security_policy (
 id INTEGER PRIMARY KEY CHECK(id=1), require_2fa INTEGER NOT NULL DEFAULT 0 CHECK(require_2fa IN (0,1)),
 version INTEGER NOT NULL DEFAULT 1, updated_at INTEGER NOT NULL, updated_by TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS admin_payment_security (
 user_id TEXT PRIMARY KEY REFERENCES admin_users(id) ON DELETE CASCADE,
 encrypted_secret TEXT, last_step INTEGER NOT NULL DEFAULT -1, credential_version INTEGER NOT NULL DEFAULT 1,
 recovery_hashes_json TEXT NOT NULL DEFAULT '[]', pending_encrypted_secret TEXT,
 pending_expires_at INTEGER, pending_session_hash TEXT, updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS admin_security_attempts (
 user_id TEXT PRIMARY KEY REFERENCES admin_users(id) ON DELETE CASCADE,
 window_start INTEGER NOT NULL, failures INTEGER NOT NULL DEFAULT 0, blocked_until INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS admin_payment_authorizations (
 token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES admin_users(id) ON DELETE CASCADE,
 session_hash TEXT NOT NULL REFERENCES admin_sessions(token_hash) ON DELETE CASCADE,
 intent_id TEXT NOT NULL REFERENCES printine_payment_intents(id),
 binding_hash TEXT NOT NULL, order_id TEXT NOT NULL, fulfillment_order_id TEXT NOT NULL,
 amount_minor INTEGER NOT NULL CHECK(amount_minor>=0), currency TEXT NOT NULL CHECK(length(currency)=3),
 action TEXT NOT NULL CHECK(action='manual_fulfillment_payment'),
 policy_version INTEGER NOT NULL, credential_version INTEGER NOT NULL,
 expires_at INTEGER NOT NULL, consumed_at INTEGER, created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS admin_payment_authorizations_expiry ON admin_payment_authorizations(expires_at);
CREATE TABLE IF NOT EXISTS admin_security_events (
 id TEXT PRIMARY KEY, user_id TEXT NOT NULL, action TEXT NOT NULL, created_at INTEGER NOT NULL
);

-- Phase 3: factual reconciliation and private, durable notification outbox.
CREATE TABLE IF NOT EXISTS order_payment_financials (
 order_id TEXT PRIMARY KEY REFERENCES demo_orders(id), payment_intent_id TEXT NOT NULL UNIQUE,
 currency TEXT NOT NULL, captured_minor INTEGER NOT NULL CHECK(captured_minor>=0),
 refunded_minor INTEGER, fee_minor INTEGER, fee_currency TEXT,
 refunds_pending INTEGER NOT NULL DEFAULT 0, disputed INTEGER NOT NULL DEFAULT 0,
 refunds_json TEXT NOT NULL DEFAULT '[]', source_reference TEXT NOT NULL,
 reconciled_at INTEGER, updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS financial_sync_jobs (
 order_id TEXT PRIMARY KEY REFERENCES demo_orders(id), state TEXT NOT NULL DEFAULT 'pending',
 generation INTEGER NOT NULL DEFAULT 1, attempts INTEGER NOT NULL DEFAULT 0,
 next_attempt_at INTEGER NOT NULL, lease_until INTEGER, lease_token TEXT, last_error TEXT
);
CREATE INDEX IF NOT EXISTS financial_jobs_due ON financial_sync_jobs(state,next_attempt_at);
-- Only actual externally evidenced direct costs belong here; no automatic estimates.
CREATE TABLE IF NOT EXISTS order_direct_costs (
 id TEXT PRIMARY KEY, order_id TEXT NOT NULL REFERENCES demo_orders(id),
 category TEXT NOT NULL CHECK(category IN ('store_goods','shipping','handling','other')),
 currency TEXT NOT NULL, amount_minor INTEGER NOT NULL CHECK(amount_minor>=0),
 source_reference TEXT NOT NULL UNIQUE, recorded_at INTEGER NOT NULL,
 fulfillment_order_id TEXT REFERENCES demo_fulfillment_orders(id), is_final INTEGER NOT NULL DEFAULT 0
);
-- Accounting conversion evidence is separate from retail pricing exchange-rate estimates.
CREATE TABLE IF NOT EXISTS financial_conversions (
 source_reference TEXT NOT NULL, from_currency TEXT NOT NULL, to_currency TEXT NOT NULL,
 from_minor INTEGER NOT NULL CHECK(from_minor>=0), to_minor INTEGER NOT NULL CHECK(to_minor>=0),
 conversion_reference TEXT NOT NULL, recorded_at INTEGER NOT NULL,
 PRIMARY KEY(source_reference,from_currency,to_currency)
);
CREATE TABLE IF NOT EXISTS printine_wallet_snapshots (
 app_id TEXT NOT NULL, workspace_id TEXT NOT NULL, environment TEXT NOT NULL,
 account_id TEXT NOT NULL, currency TEXT NOT NULL, available_minor INTEGER,
 refreshed_at INTEGER NOT NULL, PRIMARY KEY(app_id,workspace_id,environment)
);
CREATE TABLE IF NOT EXISTS store_email_settings (
 id INTEGER PRIMARY KEY CHECK(id=1), enabled INTEGER NOT NULL DEFAULT 0,
 config_json TEXT NOT NULL, secrets_encrypted TEXT, version INTEGER NOT NULL,
 updated_at INTEGER NOT NULL, updated_by TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS email_deliveries (
 id TEXT PRIMARY KEY, event_key TEXT NOT NULL UNIQUE, template TEXT NOT NULL,
 order_id TEXT REFERENCES demo_orders(id), recipient TEXT NOT NULL, subject TEXT NOT NULL,
 message_json TEXT NOT NULL, provider TEXT NOT NULL, config_version INTEGER NOT NULL,
 is_test INTEGER NOT NULL DEFAULT 0, state TEXT NOT NULL DEFAULT 'pending',
 attempts INTEGER NOT NULL DEFAULT 0, next_attempt_at INTEGER NOT NULL,
 lease_until INTEGER, lease_token TEXT, first_attempt_at INTEGER,
 provider_message_id TEXT, last_error TEXT, created_at INTEGER NOT NULL, sent_at INTEGER
);
CREATE INDEX IF NOT EXISTS email_deliveries_due ON email_deliveries(state,next_attempt_at);
CREATE INDEX IF NOT EXISTS email_deliveries_created ON email_deliveries(created_at DESC);
CREATE TABLE IF NOT EXISTS notification_alert_states (
 key TEXT PRIMARY KEY, active INTEGER NOT NULL, generation INTEGER NOT NULL DEFAULT 1, checked_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS printine_payment_intents_latest ON printine_payment_intents(request_id,updated_at DESC);
CREATE INDEX IF NOT EXISTS webhook_event_resolution ON printine_webhook_logs(event_id,received_at DESC);

-- Defaults live in code; only merchant customizations and their current versions are stored.
CREATE TABLE IF NOT EXISTS email_template_customizations (
 event_type TEXT PRIMARY KEY, content_json TEXT, version INTEGER NOT NULL,
 updated_at INTEGER NOT NULL, updated_by TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS email_branding (
 id INTEGER PRIMARY KEY CHECK(id=1), content_json TEXT NOT NULL, version INTEGER NOT NULL,
 updated_at INTEGER NOT NULL, updated_by TEXT NOT NULL
);

-- Session-bound, short-lived, single-use step-up grants; no raw token or password is stored.
CREATE TABLE IF NOT EXISTS admin_credential_authorizations (
 token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES admin_users(id) ON DELETE CASCADE,
 session_hash TEXT NOT NULL REFERENCES admin_sessions(token_hash) ON DELETE CASCADE,
 scope TEXT NOT NULL, expires_at INTEGER NOT NULL, created_at INTEGER NOT NULL, consumed_at INTEGER
);
CREATE INDEX IF NOT EXISTS credential_authorizations_expiry ON admin_credential_authorizations(expires_at);
-- Portable credential envelope storage for D1-based integrations; unused by the current business SQLite adapter.
CREATE TABLE IF NOT EXISTS secure_credentials (
 id TEXT PRIMARY KEY, envelope TEXT NOT NULL, version INTEGER NOT NULL,
 metadata_json TEXT NOT NULL DEFAULT '{}', updated_at INTEGER NOT NULL
);

-- Recovery tokens are random bearer credentials: persist hashes only, never raw links.
CREATE TABLE IF NOT EXISTS customer_password_resets (
 id TEXT PRIMARY KEY, token_hash TEXT NOT NULL UNIQUE,
 customer_id TEXT NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
 email_hash TEXT NOT NULL, password_fingerprint TEXT NOT NULL,
 created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL, consumed_at INTEGER
);
CREATE INDEX IF NOT EXISTS customer_password_resets_customer ON customer_password_resets(customer_id);
CREATE INDEX IF NOT EXISTS customer_password_resets_expiry ON customer_password_resets(expires_at);
CREATE TABLE IF NOT EXISTS customer_recovery_limits (
 key TEXT PRIMARY KEY, attempts INTEGER NOT NULL, expires_at INTEGER NOT NULL, last_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS customer_recovery_limits_expiry ON customer_recovery_limits(expires_at);

CREATE TABLE IF NOT EXISTS turnstile_settings (
 environment TEXT PRIMARY KEY CHECK(environment IN ('development','production')),
 enabled INTEGER NOT NULL, config_json TEXT NOT NULL, secret_encrypted TEXT,
 version INTEGER NOT NULL, validated_fingerprint TEXT, validated_at INTEGER,
 updated_at INTEGER NOT NULL, updated_by TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS turnstile_validations (
 token_hash TEXT PRIMARY KEY, environment TEXT NOT NULL, fingerprint TEXT NOT NULL,
 user_id TEXT NOT NULL REFERENCES admin_users(id) ON DELETE CASCADE, session_hash TEXT NOT NULL,
 settings_version INTEGER NOT NULL, expires_at INTEGER NOT NULL, consumed_at INTEGER
);
CREATE INDEX IF NOT EXISTS turnstile_validations_expiry ON turnstile_validations(expires_at);
CREATE TABLE IF NOT EXISTS turnstile_used_tokens (
 token_hash TEXT PRIMARY KEY, environment TEXT NOT NULL, action TEXT NOT NULL, expires_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS turnstile_used_tokens_expiry ON turnstile_used_tokens(expires_at);
CREATE TABLE IF NOT EXISTS turnstile_rate_limits (
 key TEXT PRIMARY KEY, attempts INTEGER NOT NULL, expires_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS turnstile_limits_expiry ON turnstile_rate_limits(expires_at);
CREATE TABLE IF NOT EXISTS turnstile_recovery_consumptions (
 environment TEXT NOT NULL, key_hash TEXT NOT NULL, used_at INTEGER NOT NULL,
 PRIMARY KEY(environment,key_hash)
);
