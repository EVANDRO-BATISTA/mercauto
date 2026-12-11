const fs = require("node:fs");
const path = require("node:path");
const { DatabaseSync } = require("node:sqlite");

function resolveConfiguredPath(value) {
  return path.isAbsolute(value) ? value : path.resolve(process.cwd(), value);
}

const databasePath = resolveConfiguredPath(
  process.env.DATABASE_PATH || "./data/mecauto.sqlite",
);
fs.mkdirSync(path.dirname(databasePath), { recursive: true });

const sqlite = new DatabaseSync(databasePath);
const db = {
  exec: (sql) => sqlite.exec(sql),
  prepare: (sql) => sqlite.prepare(sql),
  pragma: (sql) => sqlite.exec(`PRAGMA ${sql}`),
  close: () => sqlite.close(),
  transaction: (callback) => (...args) => {
    sqlite.exec("BEGIN IMMEDIATE");
    try {
      const result = callback(...args);
      sqlite.exec("COMMIT");
      return result;
    } catch (error) {
      sqlite.exec("ROLLBACK");
      throw error;
    }
  },
};

db.pragma("journal_mode = WAL");
db.pragma("foreign_keys = ON");

db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY,
    username TEXT NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
  );

  CREATE TABLE IF NOT EXISTS products (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    sku TEXT UNIQUE,
    price_cents INTEGER NOT NULL CHECK (price_cents > 0),
    photo_path TEXT,
    stock_quantity INTEGER NOT NULL DEFAULT 0 CHECK (stock_quantity >= 0),
    minimum_stock INTEGER NOT NULL DEFAULT 0 CHECK (minimum_stock >= 0),
    active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
  );

  CREATE TABLE IF NOT EXISTS sales (
    id INTEGER PRIMARY KEY,
    status TEXT NOT NULL CHECK (status IN ('pending_receipt', 'completed')),
    total_cents INTEGER NOT NULL CHECK (total_cents >= 0),
    receipt_path TEXT,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    completed_at TEXT,
    CHECK (
      (status = 'pending_receipt' AND completed_at IS NULL)
      OR (status = 'completed' AND completed_at IS NOT NULL AND receipt_path IS NOT NULL)
    )
  );

  CREATE TABLE IF NOT EXISTS sale_items (
    id INTEGER PRIMARY KEY,
    sale_id INTEGER NOT NULL REFERENCES sales(id),
    product_id INTEGER NOT NULL REFERENCES products(id),
    product_name TEXT NOT NULL,
    unit_price_cents INTEGER NOT NULL CHECK (unit_price_cents >= 0),
    quantity INTEGER NOT NULL CHECK (quantity > 0),
    line_total_cents INTEGER NOT NULL CHECK (line_total_cents >= 0)
  );

  CREATE TABLE IF NOT EXISTS stock_movements (
    id INTEGER PRIMARY KEY,
    product_id INTEGER NOT NULL REFERENCES products(id),
    quantity_delta INTEGER NOT NULL CHECK (quantity_delta != 0),
    reason TEXT NOT NULL CHECK (reason IN ('sale', 'restock', 'adjustment')),
    sale_id INTEGER REFERENCES sales(id),
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
  );

  CREATE TABLE IF NOT EXISTS system_settings (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    pix_key_type TEXT,
    pix_key TEXT,
    pix_receiver_name TEXT,
    pix_city TEXT,
    receipt_directory TEXT,
    logo_path TEXT,
    primary_color TEXT NOT NULL DEFAULT '#153a32',
    updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
  );

  CREATE TABLE IF NOT EXISTS sessions (
    token_hash TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    expires_at TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
  );

  CREATE INDEX IF NOT EXISTS idx_products_active ON products(active);
  CREATE INDEX IF NOT EXISTS idx_sales_created_at ON sales(created_at);
  CREATE INDEX IF NOT EXISTS idx_sales_status ON sales(status);
  CREATE INDEX IF NOT EXISTS idx_sale_items_sale_id ON sale_items(sale_id);
  CREATE INDEX IF NOT EXISTS idx_stock_movements_product_id ON stock_movements(product_id);
  CREATE INDEX IF NOT EXISTS idx_sessions_expiry ON sessions(expires_at);

  INSERT OR IGNORE INTO system_settings (id) VALUES (1);
`);

const settingsColumns = db.prepare("PRAGMA table_info(system_settings)").all();
if (!settingsColumns.some((column) => column.name === "logo_path")) {
  db.exec("ALTER TABLE system_settings ADD COLUMN logo_path TEXT");
}
if (!settingsColumns.some((column) => column.name === "primary_color")) {
  db.exec("ALTER TABLE system_settings ADD COLUMN primary_color TEXT NOT NULL DEFAULT '#153a32'");
}

const salesColumns = db.prepare("PRAGMA table_info(sales)").all();
if (!salesColumns.some((column) => column.name === "buyer_name")) {
  db.exec("ALTER TABLE sales ADD COLUMN buyer_name TEXT");
}

module.exports = { db, resolveConfiguredPath };
