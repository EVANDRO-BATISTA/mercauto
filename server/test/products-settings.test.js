const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const bcrypt = require("bcryptjs");

const temporaryDirectory = fs.mkdtempSync(path.join(os.tmpdir(), "mecauto-products-settings-test-"));
const receiptDirectory = path.join(temporaryDirectory, "receipts");
process.env.DATABASE_PATH = path.join(temporaryDirectory, "test.sqlite");
process.env.SESSION_SECRET = "test-session-secret-with-at-least-32-characters";

const { app, db } = require("../src/app");
let server;
let origin;
let adminCookie;

test.before(async () => {
  fs.mkdirSync(receiptDirectory);
  db.prepare("INSERT INTO users (username, password_hash) VALUES (?, ?)")
    .run("product-test-admin", bcrypt.hashSync("product-test-password", 4));
  db.prepare(`
    UPDATE system_settings
    SET pix_key_type = 'aleatoria', pix_key = ?, pix_receiver_name = 'MECAUTO',
        pix_city = 'SAO PAULO', receipt_directory = ?
    WHERE id = 1
  `).run("123e4567-e89b-12d3-a456-426614174000", receiptDirectory);

  const removable = db.prepare(`
    INSERT INTO products (name, price_cents, stock_quantity, minimum_stock)
    VALUES ('Produto removível', 100, 0, 0)
  `).run();
  const sold = db.prepare(`
    INSERT INTO products (name, price_cents, stock_quantity, minimum_stock)
    VALUES ('Produto vendido', 200, 1, 0)
  `).run();
  const sale = db.prepare("INSERT INTO sales (status, total_cents) VALUES ('pending_receipt', 200)").run();
  db.prepare(`
    INSERT INTO sale_items (sale_id, product_id, product_name, unit_price_cents, quantity, line_total_cents)
    VALUES (?, ?, 'Produto vendido', 200, 1, 200)
  `).run(sale.lastInsertRowid, sold.lastInsertRowid);
  const adjusted = db.prepare(`
    INSERT INTO products (name, price_cents, stock_quantity, minimum_stock)
    VALUES ('Produto ajustado', 300, 1, 0)
  `).run();
  db.prepare("INSERT INTO stock_movements (product_id, quantity_delta, reason) VALUES (?, 1, 'restock')")
    .run(adjusted.lastInsertRowid);

  server = app.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  origin = `http://127.0.0.1:${server.address().port}`;
  const login = await fetch(`${origin}/api/admin/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ username: "product-test-admin", password: "product-test-password" }),
  });
  assert.equal(login.status, 200);
  adminCookie = login.headers.get("set-cookie").split(";")[0];

  globalThis.testProducts = {
    removableId: Number(removable.lastInsertRowid),
    soldId: Number(sold.lastInsertRowid),
    adjustedId: Number(adjusted.lastInsertRowid),
  };
});

test.after(async () => {
  if (server) await new Promise((resolve) => server.close(resolve));
  db.close();
  fs.rmSync(temporaryDirectory, { recursive: true, force: true });
});

test("exclui produtos sem histórico e protege vendas e movimentações", async () => {
  const removable = await fetch(`${origin}/api/admin/products/${globalThis.testProducts.removableId}`, {
    method: "DELETE",
    headers: { Cookie: adminCookie },
  });
  assert.equal(removable.status, 200);
  assert.equal((await removable.json()).message, "Produto excluído.");
  assert.equal(db.prepare("SELECT id FROM products WHERE id = ?").get(globalThis.testProducts.removableId), undefined);

  for (const id of [globalThis.testProducts.soldId, globalThis.testProducts.adjustedId]) {
    const response = await fetch(`${origin}/api/admin/products/${id}`, {
      method: "DELETE",
      headers: { Cookie: adminCookie },
    });
    assert.equal(response.status, 409);
    assert.equal(db.prepare("SELECT id FROM products WHERE id = ?").get(id).id, id);
  }
});

test("salva e publica uma cor principal hexadecimal válida", async () => {
  const invalid = await fetch(`${origin}/api/admin/settings`, {
    method: "PUT",
    headers: { Cookie: adminCookie, "Content-Type": "application/json" },
    body: JSON.stringify({
      pix_key_type: "aleatoria",
      pix_key: "123e4567-e89b-12d3-a456-426614174000",
      pix_receiver_name: "MECAUTO",
      pix_city: "SAO PAULO",
      receipt_directory: receiptDirectory,
      primary_color: "blue",
    }),
  });
  assert.equal(invalid.status, 400);

  const saved = await fetch(`${origin}/api/admin/settings`, {
    method: "PUT",
    headers: { Cookie: adminCookie, "Content-Type": "application/json" },
    body: JSON.stringify({
      pix_key_type: "aleatoria",
      pix_key: "123e4567-e89b-12d3-a456-426614174000",
      pix_receiver_name: "MECAUTO",
      pix_city: "SAO PAULO",
      receipt_directory: receiptDirectory,
      primary_color: "#FF5733",
    }),
  });
  assert.equal(saved.status, 200);
  assert.equal((await (await fetch(`${origin}/api/store/theme`)).json()).primary_color, "#ff5733");
});
