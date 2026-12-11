const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const temporaryDirectory = fs.mkdtempSync(path.join(os.tmpdir(), "mecauto-logo-test-"));
process.env.DATABASE_PATH = path.join(temporaryDirectory, "test.sqlite");
process.env.PRODUCT_UPLOAD_DIRECTORY = path.join(temporaryDirectory, "uploads");
process.env.SESSION_SECRET = "test-session-secret-with-at-least-32-characters";

const { app, bcrypt, db } = require("../src/app");
let server;
let origin;

test.before(async () => {
  db.prepare("INSERT INTO users (username, password_hash) VALUES (?, ?)")
    .run("logo-test", bcrypt.hashSync("logo-test-password", 4));
  server = app.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  origin = `http://127.0.0.1:${server.address().port}`;
});

test.after(async () => {
  if (server) await new Promise((resolve) => server.close(resolve));
  db.close();
  fs.rmSync(temporaryDirectory, { recursive: true, force: true });
});

test("logo pode ser atualizada, exibida publicamente e removida", async () => {
  const unauthenticated = await fetch(`${origin}/api/admin/settings/logo`, { method: "POST" });
  assert.equal(unauthenticated.status, 401);

  const login = await fetch(`${origin}/api/admin/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ username: "logo-test", password: "logo-test-password" }),
  });
  assert.equal(login.status, 200);
  const cookie = login.headers.get("set-cookie").split(";")[0];

  const logoBytes = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const upload = new FormData();
  upload.append("logo", new Blob([logoBytes], { type: "image/png" }), "logo.png");
  const saved = await fetch(`${origin}/api/admin/settings/logo`, {
    method: "POST",
    headers: { Cookie: cookie },
    body: upload,
  });
  assert.equal(saved.status, 200);
  assert.equal((await saved.json()).logo_url, "/api/store/logo");

  const publicLogo = await fetch(`${origin}/api/store/logo`);
  assert.equal(publicLogo.status, 200);
  assert.deepEqual(Buffer.from(await publicLogo.arrayBuffer()), logoBytes);

  const settings = await fetch(`${origin}/api/admin/settings`, { headers: { Cookie: cookie } });
  assert.equal((await settings.json()).logo_url, "/api/store/logo");

  const removed = await fetch(`${origin}/api/admin/settings/logo`, {
    method: "DELETE",
    headers: { Cookie: cookie },
  });
  assert.equal(removed.status, 200);
  assert.equal((await fetch(`${origin}/api/store/logo`)).status, 404);
});
