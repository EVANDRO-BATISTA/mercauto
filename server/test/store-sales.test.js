const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const bcrypt = require("bcryptjs");

const temporaryDirectory = fs.mkdtempSync(path.join(os.tmpdir(), "mecauto-store-sales-test-"));
const receiptDirectory = path.join(temporaryDirectory, "receipts");
process.env.DATABASE_PATH = path.join(temporaryDirectory, "test.sqlite");
process.env.SESSION_SECRET = "test-session-secret-with-at-least-32-characters";

const { app, db } = require("../src/app");
let server;
let origin;

test.before(async () => {
  fs.mkdirSync(receiptDirectory);
  db.prepare(`
    UPDATE system_settings
    SET pix_key_type = 'aleatoria', pix_key = ?, pix_receiver_name = 'MECAUTO', pix_city = 'SAO PAULO',
        receipt_directory = ?
    WHERE id = 1
  `).run("123e4567-e89b-12d3-a456-426614174000", receiptDirectory);
  db.prepare(`
    INSERT INTO products (name, price_cents, stock_quantity, minimum_stock)
    VALUES ('Agua', 500, 10, 1)
  `).run();
  db.prepare("INSERT INTO users (username, password_hash) VALUES (?, ?)")
    .run("store-test-admin", bcrypt.hashSync("store-test-admin-password", 4));
  server = app.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  origin = `http://127.0.0.1:${server.address().port}`;
});

test.after(async () => {
  if (server) await new Promise((resolve) => server.close(resolve));
  db.close();
  fs.rmSync(temporaryDirectory, { recursive: true, force: true });
});

test("checkout aceita identificação opcional e rejeita identificações inválidas", async () => {
  const tooLong = await fetch(`${origin}/api/store/sales`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ items: [{ product_id: 1, quantity: 1 }], buyer_name: "a".repeat(121) }),
  });
  assert.equal(tooLong.status, 400);

  const created = await fetch(`${origin}/api/store/sales`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ items: [{ product_id: 1, quantity: 1 }], buyer_name: "  Ana  " }),
  });
  assert.equal(created.status, 201);
  const sale = await created.json();
  assert.equal(sale.buyer_name, "Ana");
  assert.equal(db.prepare("SELECT buyer_name FROM sales WHERE id = ?").get(sale.sale_id).buyer_name, "Ana");

  const receipt = new FormData();
  receipt.append("receipt", new Blob([Buffer.from("%PDF-1.4\n")], { type: "application/pdf" }), "receipt.pdf");
  const completed = await fetch(`${origin}/api/store/sales/${sale.sale_id}/receipt`, {
    method: "POST",
    body: receipt,
  });
  assert.equal(completed.status, 201);

  const login = await fetch(`${origin}/api/admin/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ username: "store-test-admin", password: "store-test-admin-password" }),
  });
  const cookie = login.headers.get("set-cookie").split(";")[0];
  const report = await fetch(`${origin}/api/admin/sales?period=month`, { headers: { Cookie: cookie } });
  assert.equal((await report.json())[0].buyer_name, "Ana");
  const csv = await fetch(`${origin}/api/admin/sales.csv?period=month`, { headers: { Cookie: cookie } });
  const csvText = await csv.text();
  assert.match(csvText, /Comprador/);
  assert.match(csvText, /Ana/);

  const completedAt = new Date(2024, 0, 11, 12).toISOString();
  db.prepare("UPDATE sales SET completed_at = ? WHERE id = ?").run(completedAt, sale.sale_id);
  const secondCompletedAt = new Date(2024, 0, 11, 15).toISOString();
  db.prepare(`
    INSERT INTO sales (status, total_cents, receipt_path, completed_at)
    VALUES ('completed', 700, ?, ?)
  `).run(db.prepare("SELECT receipt_path FROM sales WHERE id = ?").get(sale.sale_id).receipt_path, secondCompletedAt);
  const range = new URLSearchParams({
    start: new Date("2024-01-01T00:00:00").toISOString(),
    end: new Date("2024-01-14T23:59:59.999").toISOString(),
  });
  const reportForRange = await fetch(`${origin}/api/admin/sales?${range}`, {
    headers: { Cookie: cookie },
  });
  const reportSales = await reportForRange.json();
  assert.equal(reportSales.length, 2);
  const dashboard = await fetch(`${origin}/api/admin/dashboard?${range}`, {
    headers: { Cookie: cookie },
  });
  assert.equal(dashboard.status, 200);
  const metrics = await dashboard.json();
  assert.equal(metrics.sales_count, reportSales.length);
  assert.equal(metrics.revenue_cents, reportSales.reduce((total, item) => total + item.total_cents, 0));
  assert.equal(metrics.revenue_cents, 1200);
  assert.equal(metrics.average_ticket_cents, 600);
  assert.ok(metrics.recent_sales.some((item) => item.id === sale.sale_id));

  const outsidePeriodRange = new URLSearchParams({
    start: new Date("2024-01-12T00:00:00").toISOString(),
    end: new Date("2024-01-14T23:59:59.999").toISOString(),
  });
  const outsidePeriod = await fetch(`${origin}/api/admin/dashboard?${outsidePeriodRange}`, {
    headers: { Cookie: cookie },
  });
  assert.equal((await outsidePeriod.json()).sales_count, 0);
  const invalidDateRange = await fetch(`${origin}/api/admin/dashboard?start=2024-01-14&end=2024-01-03`, {
    headers: { Cookie: cookie },
  });
  assert.equal(invalidDateRange.status, 400);

  const anonymous = await fetch(`${origin}/api/store/sales`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ items: [{ product_id: 1, quantity: 1 }] }),
  });
  assert.equal(anonymous.status, 201);
  assert.equal((await anonymous.json()).buyer_name, null);
});

test("raiz e recursos PWA estão disponíveis", async () => {
  const launch = await fetch(origin);
  assert.equal(launch.status, 200);
  assert.match(await launch.text(), /Escolher área de acesso/);

  const manifest = await fetch(`${origin}/manifest.webmanifest`);
  assert.equal(manifest.status, 200);
  assert.equal((await manifest.json()).start_url, "/");

  const serviceWorker = await fetch(`${origin}/service-worker.js`);
  assert.equal(serviceWorker.status, 200);
  assert.equal(serviceWorker.headers.get("service-worker-allowed"), "/");

  const icon = await fetch(`${origin}/assets/pwa-icon-192.png`);
  assert.equal(icon.status, 200);
  assert.equal(icon.headers.get("content-type").split(";")[0], "image/png");
});
