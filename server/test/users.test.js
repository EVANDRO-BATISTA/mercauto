const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const temporaryDirectory = fs.mkdtempSync(path.join(os.tmpdir(), "mecauto-users-test-"));
process.env.DATABASE_PATH = path.join(temporaryDirectory, "test.sqlite");
process.env.SESSION_SECRET = "test-session-secret-with-at-least-32-characters";

const { app, bcrypt, db } = require("../src/app");
let server;
let origin;

test.before(async () => {
  db.prepare("INSERT INTO users (username, password_hash) VALUES (?, ?)")
    .run("primary-admin", bcrypt.hashSync("primary-admin-password", 4));
  server = app.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  origin = `http://127.0.0.1:${server.address().port}`;
});

test.after(async () => {
  if (server) await new Promise((resolve) => server.close(resolve));
  db.close();
  fs.rmSync(temporaryDirectory, { recursive: true, force: true });
});

async function login(username, password) {
  const response = await fetch(`${origin}/api/admin/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ username, password }),
  });
  return {
    response,
    cookie: response.headers.get("set-cookie")?.split(";")[0],
  };
}

test("admin pode criar, editar e excluir usuários com sessões protegidas", async () => {
  const primary = await login("primary-admin", "primary-admin-password");
  assert.equal(primary.response.status, 200);

  const unauthenticated = await fetch(`${origin}/api/admin/users`);
  assert.equal(unauthenticated.status, 401);

  const created = await fetch(`${origin}/api/admin/users`, {
    method: "POST",
    headers: { Cookie: primary.cookie, "Content-Type": "application/json" },
    body: JSON.stringify({ username: "caixa-2", password: "cashier-secure-password" }),
  });
  assert.equal(created.status, 201);
  const user = await created.json();
  assert.equal(user.username, "caixa-2");
  assert.equal("password_hash" in user, false);

  const duplicate = await fetch(`${origin}/api/admin/users`, {
    method: "POST",
    headers: { Cookie: primary.cookie, "Content-Type": "application/json" },
    body: JSON.stringify({ username: "caixa-2", password: "cashier-secure-password" }),
  });
  assert.equal(duplicate.status, 409);

  const secondary = await login("caixa-2", "cashier-secure-password");
  assert.equal(secondary.response.status, 200);
  const updated = await fetch(`${origin}/api/admin/users/${user.id}`, {
    method: "PUT",
    headers: { Cookie: primary.cookie, "Content-Type": "application/json" },
    body: JSON.stringify({ username: "caixa-principal", password: "new-cashier-secure-password" }),
  });
  assert.equal(updated.status, 200);
  assert.equal((await updated.json()).username, "caixa-principal");

  const revokedSession = await fetch(`${origin}/api/admin/me`, { headers: { Cookie: secondary.cookie } });
  assert.equal(revokedSession.status, 401);
  assert.equal((await login("caixa-2", "cashier-secure-password")).response.status, 401);
  assert.equal((await login("caixa-principal", "new-cashier-secure-password")).response.status, 200);

  const deleteSelf = await fetch(`${origin}/api/admin/users/1`, {
    method: "DELETE",
    headers: { Cookie: primary.cookie },
  });
  assert.equal(deleteSelf.status, 400);

  const deleted = await fetch(`${origin}/api/admin/users/${user.id}`, {
    method: "DELETE",
    headers: { Cookie: primary.cookie },
  });
  assert.equal(deleted.status, 200);
  assert.equal((await fetch(`${origin}/api/admin/users` , { headers: { Cookie: primary.cookie } })).status, 200);
});
