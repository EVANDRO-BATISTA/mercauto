const express = require("express");
const multer = require("multer");
const bcrypt = require("bcryptjs");
const crypto = require("node:crypto");
const fs = require("node:fs/promises");
const path = require("node:path");
const { db } = require("./database");
const CLIENT_DIRECTORY = path.resolve(__dirname, "../../client");
const { generatePix, makePixPayload, normalizePixKey, PIX_KEY_TYPES } = require("./pix");
const {
  makeReceiptFilename,
  readStoredFile,
  saveProductImage,
  validateReceipt,
  validateReceiptDirectory,
} = require("./storage");

const app = express();
const MAX_RECEIPT_SIZE = Math.max(1, Number(process.env.MAX_RECEIPT_SIZE_MB) || 10) * 1024 * 1024;
const SESSION_TTL_MS = 12 * 60 * 60 * 1000;
const receiptUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_RECEIPT_SIZE },
});
const photoUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024 },
});
const eventClients = new Set();
const loginAttempts = new Map();

app.disable("x-powered-by");
app.use(express.json({ limit: "1mb" }));
app.use("/assets", express.static(path.join(CLIENT_DIRECTORY, "assets")));
app.get("/", (_req, res) => res.sendFile(path.join(CLIENT_DIRECTORY, "launch.html")));

function sendError(res, status, message) {
  return res.status(status).json({ error: message });
}

function asyncRoute(handler) {
  return (req, res, next) => Promise.resolve(handler(req, res, next)).catch(next);
}

async function removeFile(filePath) {
  try {
    await fs.unlink(filePath);
  } catch (error) {
    if (error.code !== "ENOENT") console.error(`Não foi possível remover o arquivo ${filePath}:`, error);
  }
}

function asInteger(value, label, { min = 0 } = {}) {
  const number = Number(value);
  if (!Number.isSafeInteger(number) || number < min) {
    throw Object.assign(new Error(`${label} deve ser um número inteiro maior ou igual a ${min}.`), { status: 400 });
  }
  return number;
}

function tokenHash(token) {
  return crypto.createHmac("sha256", process.env.SESSION_SECRET).update(token).digest("hex");
}

function getCookie(req, name) {
  const cookies = (req.headers.cookie || "").split(";");
  for (const item of cookies) {
    const [key, ...value] = item.trim().split("=");
    if (key === name) return decodeURIComponent(value.join("="));
  }
  return null;
}

function requireAdmin(req, res, next) {
  const token = getCookie(req, "mecauto_session");
  if (!token) return sendError(res, 401, "Autenticação necessária.");
  const session = db.prepare(`
    SELECT users.id, users.username, sessions.token_hash
    FROM sessions JOIN users ON users.id = sessions.user_id
    WHERE sessions.token_hash = ? AND sessions.expires_at > ?
  `).get(tokenHash(token), new Date().toISOString());
  if (!session) return sendError(res, 401, "Sessão inválida ou expirada.");
  req.admin = { id: session.id, username: session.username };
  req.sessionTokenHash = session.token_hash;
  next();
}

function emit(event, data) {
  const message = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
  for (const client of eventClients) {
    try {
      client.write(message);
    } catch {
      eventClients.delete(client);
    }
  }
}

function productDto(product) {
  return {
    id: product.id,
    name: product.name,
    sku: product.sku,
    price_cents: product.price_cents,
    photo_url: product.photo_path ? `/api/products/${product.id}/photo` : null,
    stock_quantity: product.stock_quantity,
    minimum_stock: product.minimum_stock,
    active: Boolean(product.active),
    low_stock: product.stock_quantity <= product.minimum_stock,
  };
}

function saleDto(sale) {
  return {
    id: sale.id,
    status: sale.status,
    total_cents: sale.total_cents,
    buyer_name: sale.buyer_name || null,
    receipt_available: Boolean(sale.receipt_path),
    created_at: sale.created_at,
    completed_at: sale.completed_at,
    items: sale.items || [],
  };
}

function getSaleItems(saleId) {
  return db.prepare(`
    SELECT product_id, product_name, unit_price_cents, quantity, line_total_cents
    FROM sale_items WHERE sale_id = ? ORDER BY id
  `).all(saleId);
}

function getSale(saleId) {
  const sale = db.prepare("SELECT * FROM sales WHERE id = ?").get(saleId);
  if (sale) sale.items = getSaleItems(saleId);
  return sale;
}

function validateProductInput(body, existing = null) {
  const name = String(body.name ?? existing?.name ?? "").trim();
  if (!name || name.length > 120) throw Object.assign(new Error("O nome é obrigatório e deve ter até 120 caracteres."), { status: 400 });
  const skuInput = body.sku === undefined ? existing?.sku : String(body.sku).trim();
  const sku = skuInput || null;
  if (sku && sku.length > 80) throw Object.assign(new Error("O SKU deve ter até 80 caracteres."), { status: 400 });
  const price = body.price_cents === undefined ? existing?.price_cents : asInteger(body.price_cents, "Preço", { min: 1 });
  const stock = body.stock_quantity === undefined ? existing?.stock_quantity : asInteger(body.stock_quantity, "Estoque");
  const minimum = body.minimum_stock === undefined ? existing?.minimum_stock : asInteger(body.minimum_stock, "Estoque mínimo");
  return { name, sku, price, stock, minimum };
}

function validateAdminUsername(value) {
  const username = typeof value === "string" ? value.trim() : "";
  if (!/^[a-zA-Z0-9._@-]{3,80}$/.test(username)) {
    throw Object.assign(new Error("O usuário deve ter de 3 a 80 caracteres: letras, números, ponto, hífen, underline ou @."), { status: 400 });
  }
  return username;
}

function validateAdminPassword(value, { optional = false } = {}) {
  if (optional && (value === undefined || value === "")) return null;
  if (typeof value !== "string" || value.length < 12 || Buffer.byteLength(value, "utf8") > 72) {
    throw Object.assign(new Error("A senha deve ter pelo menos 12 caracteres e no máximo 72 bytes."), { status: 400 });
  }
  return value;
}

app.get("/api/health", (_req, res) => res.json({ status: "ok" }));

app.get("/api/store/products", (_req, res) => {
  const products = db.prepare(`
    SELECT * FROM products WHERE active = 1 ORDER BY name COLLATE NOCASE
  `).all();
  res.json(products.map(productDto));
});

app.get("/api/store/theme", (_req, res) => {
  const settings = db.prepare("SELECT primary_color FROM system_settings WHERE id = 1").get();
  res.json({ primary_color: settings?.primary_color || "#153a32" });
});

app.get("/api/store/logo", (req, res, next) => {
  const settings = db.prepare("SELECT logo_path FROM system_settings WHERE id = 1").get();
  if (!settings?.logo_path) return sendError(res, 404, "Logo não configurada.");
  readStoredFile(settings.logo_path)
    .then((absolutePath) => {
      res.setHeader("Cache-Control", "no-store");
      res.sendFile(absolutePath, (error) => error && next(error));
    })
    .catch(next);
});

app.get("/api/products/:id/photo", (req, res, next) => {
  const product = db.prepare("SELECT photo_path FROM products WHERE id = ?").get(Number(req.params.id));
  if (!product?.photo_path) return sendError(res, 404, "Foto não encontrada.");
  readStoredFile(product.photo_path)
    .then((absolutePath) => res.sendFile(absolutePath, (error) => error && next(error)))
    .catch(next);
});

app.post("/api/admin/login", (req, res) => {
  const address = req.ip;
  const now = Date.now();
  const attempt = loginAttempts.get(address);
  if (attempt && attempt.until > now && attempt.count >= 10) {
    return sendError(res, 429, "Muitas tentativas. Aguarde 15 minutos e tente novamente.");
  }

  const username = String(req.body?.username || "");
  const password = String(req.body?.password || "");
  const user = db.prepare("SELECT id, username, password_hash FROM users WHERE username = ?").get(username);
  if (!user || !bcrypt.compareSync(password, user.password_hash)) {
    const nextAttempt = attempt && attempt.until > now
      ? { count: attempt.count + 1, until: attempt.until }
      : { count: 1, until: now + 15 * 60 * 1000 };
    loginAttempts.set(address, nextAttempt);
    return sendError(res, 401, "Usuário ou senha incorretos.");
  }

  loginAttempts.delete(address);
  db.prepare("DELETE FROM sessions WHERE expires_at <= ?").run(new Date(now).toISOString());
  const token = crypto.randomBytes(32).toString("base64url");
  const expiresAt = new Date(now + SESSION_TTL_MS).toISOString();
  db.prepare("INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)")
    .run(tokenHash(token), user.id, expiresAt);
  res.setHeader("Set-Cookie", `mecauto_session=${encodeURIComponent(token)}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${SESSION_TTL_MS / 1000}`);
  res.json({ id: user.id, username: user.username });
});

app.get("/api/admin/me", requireAdmin, (req, res) => res.json(req.admin));

app.get("/api/admin/users", requireAdmin, (_req, res) => {
  const users = db.prepare(`
    SELECT id, username, created_at FROM users ORDER BY username COLLATE NOCASE
  `).all();
  res.json(users);
});

app.post("/api/admin/users", requireAdmin, (req, res) => {
  let username;
  let password;
  try {
    username = validateAdminUsername(req.body?.username);
    password = validateAdminPassword(req.body?.password);
  } catch (error) {
    return sendError(res, error.status || 400, error.message);
  }
  if (db.prepare("SELECT id FROM users WHERE username = ?").get(username)) {
    return sendError(res, 409, "Já existe um usuário com esse nome.");
  }
  const result = db.prepare("INSERT INTO users (username, password_hash) VALUES (?, ?)")
    .run(username, bcrypt.hashSync(password, 12));
  const user = db.prepare("SELECT id, username, created_at FROM users WHERE id = ?").get(result.lastInsertRowid);
  res.status(201).json(user);
});

app.put("/api/admin/users/:id", requireAdmin, (req, res) => {
  let id;
  let username;
  let password;
  try {
    id = asInteger(req.params.id, "ID do usuário", { min: 1 });
    username = validateAdminUsername(req.body?.username);
    password = validateAdminPassword(req.body?.password, { optional: true });
  } catch (error) {
    return sendError(res, error.status || 400, error.message);
  }
  const existing = db.prepare("SELECT id FROM users WHERE id = ?").get(id);
  if (!existing) return sendError(res, 404, "Usuário não encontrado.");
  if (db.prepare("SELECT id FROM users WHERE username = ? AND id != ?").get(username, id)) {
    return sendError(res, 409, "Já existe um usuário com esse nome.");
  }

  if (password) {
    const passwordHash = bcrypt.hashSync(password, 12);
    db.prepare(`
      UPDATE users SET username = ?, password_hash = ?,
      updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ?
    `).run(username, passwordHash, id);
    db.prepare("DELETE FROM sessions WHERE user_id = ? AND token_hash != ?")
      .run(id, req.sessionTokenHash);
  } else {
    db.prepare(`
      UPDATE users SET username = ?,
      updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ?
    `).run(username, id);
  }

  res.json(db.prepare("SELECT id, username, created_at FROM users WHERE id = ?").get(id));
});

app.delete("/api/admin/users/:id", requireAdmin, (req, res) => {
  let id;
  try {
    id = asInteger(req.params.id, "ID do usuário", { min: 1 });
  } catch (error) {
    return sendError(res, 400, error.message);
  }
  if (id === req.admin.id) return sendError(res, 400, "Não é possível excluir o usuário conectado.");
  try {
    db.transaction(() => {
      const user = db.prepare("SELECT id FROM users WHERE id = ?").get(id);
      if (!user) throw Object.assign(new Error("Usuário não encontrado."), { status: 404 });
      const count = db.prepare("SELECT COUNT(*) AS count FROM users").get().count;
      if (count <= 1) throw Object.assign(new Error("Não é possível excluir o último usuário administrador."), { status: 409 });
      db.prepare("DELETE FROM users WHERE id = ?").run(id);
    })();
  } catch (error) {
    return sendError(res, error.status || 500, error.message);
  }
  res.json({ message: "Usuário excluído." });
});

app.post("/api/admin/logout", requireAdmin, (req, res) => {
  db.prepare("DELETE FROM sessions WHERE token_hash = ?").run(req.sessionTokenHash);
  res.setHeader("Set-Cookie", "mecauto_session=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0");
  res.status(204).end();
});

app.get("/api/admin/events", requireAdmin, (req, res) => {
  res.status(200);
  res.setHeader("Content-Type", "text/event-stream");
  res.setHeader("Cache-Control", "no-cache, no-transform");
  res.setHeader("Connection", "keep-alive");
  res.flushHeaders();
  res.write("retry: 5000\n\n");
  eventClients.add(res);
  const heartbeat = setInterval(() => res.write(": heartbeat\n\n"), 25000);
  res.on("close", () => {
    clearInterval(heartbeat);
    eventClients.delete(res);
  });
});

app.get("/api/admin/products", requireAdmin, (_req, res) => {
  const products = db.prepare("SELECT * FROM products ORDER BY active DESC, name COLLATE NOCASE").all();
  res.json(products.map(productDto));
});

app.post("/api/admin/products", requireAdmin, photoUpload.single("photo"), asyncRoute(async (req, res) => {
  const input = validateProductInput(req.body);
  const photoPath = req.file ? await saveProductImage(req.file) : null;
  try {
    const result = db.prepare(`
      INSERT INTO products (name, sku, price_cents, photo_path, stock_quantity, minimum_stock)
      VALUES (@name, @sku, @price, @photoPath, @stock, @minimum)
    `).run({ ...input, photoPath });
    const product = db.prepare("SELECT * FROM products WHERE id = ?").get(result.lastInsertRowid);
    res.status(201).json(productDto(product));
  } catch (error) {
    if (photoPath) await removeFile(path.resolve(process.cwd(), photoPath));
    if (error.code === "SQLITE_CONSTRAINT_UNIQUE") return sendError(res, 409, "Já existe um produto com esse SKU.");
    throw error;
  }
}));

app.put("/api/admin/products/:id", requireAdmin, photoUpload.single("photo"), asyncRoute(async (req, res) => {
  const id = asInteger(req.params.id, "ID do produto", { min: 1 });
  const existing = db.prepare("SELECT * FROM products WHERE id = ?").get(id);
  if (!existing) return sendError(res, 404, "Produto não encontrado.");
  const input = validateProductInput(req.body, existing);
  const active = req.body.active === undefined ? existing.active : req.body.active === "true" || req.body.active === true ? 1 : 0;
  const photoPath = req.file ? await saveProductImage(req.file) : existing.photo_path;
  try {
    db.transaction(() => {
      db.prepare(`
        UPDATE products
        SET name = @name, sku = @sku, price_cents = @price, stock_quantity = @stock,
            minimum_stock = @minimum, active = @active, photo_path = @photoPath,
            updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
        WHERE id = @id
      `).run({ ...input, active, photoPath, id });
      const stockDelta = input.stock - existing.stock_quantity;
      if (stockDelta !== 0) {
        db.prepare(`
          INSERT INTO stock_movements (product_id, quantity_delta, reason)
          VALUES (?, ?, 'adjustment')
        `).run(id, stockDelta);
      }
    })();
  } catch (error) {
    if (req.file && photoPath) await removeFile(path.resolve(process.cwd(), photoPath));
    if (error.code === "SQLITE_CONSTRAINT_UNIQUE") return sendError(res, 409, "Já existe um produto com esse SKU.");
    throw error;
  }
  if (req.file && existing.photo_path) {
    try {
      await removeFile(await readStoredFile(existing.photo_path));
    } catch (error) {
      console.error("Não foi possível localizar a foto anterior do produto:", error);
    }
  }
  res.json(productDto(db.prepare("SELECT * FROM products WHERE id = ?").get(id)));
}));

app.delete("/api/admin/products/:id", requireAdmin, asyncRoute(async (req, res) => {
  let id;
  try {
    id = asInteger(req.params.id, "ID do produto", { min: 1 });
  } catch (error) {
    return sendError(res, 400, error.message);
  }
  let product;
  try {
    product = db.transaction(() => {
      const current = db.prepare("SELECT id, photo_path FROM products WHERE id = ?").get(id);
      if (!current) throw Object.assign(new Error("Produto não encontrado."), { status: 404 });
      const history = db.prepare(`
        SELECT EXISTS(SELECT 1 FROM sale_items WHERE product_id = ?)
          OR EXISTS(SELECT 1 FROM stock_movements WHERE product_id = ?) AS has_history
      `).get(id, id);
      if (history.has_history) {
        throw Object.assign(new Error("Este produto possui vendas ou movimentações de estoque e não pode ser excluído. Desative-o para preservar o histórico."), { status: 409 });
      }
      db.prepare("DELETE FROM products WHERE id = ?").run(id);
      return current;
    })();
  } catch (error) {
    return sendError(res, error.status || 500, error.message);
  }
  if (product.photo_path) {
    try {
      await removeFile(await readStoredFile(product.photo_path));
    } catch (error) {
      console.error("Não foi possível remover a foto do produto excluído:", error);
    }
  }
  emit("product_deleted", { id });
  res.json({ message: "Produto excluído." });
}));

app.post("/api/admin/products/:id/stock", requireAdmin, (req, res) => {
  try {
    const id = asInteger(req.params.id, "ID do produto", { min: 1 });
    const delta = Number(req.body?.quantity_delta);
    if (!Number.isSafeInteger(delta) || delta === 0) throw new Error("A quantidade de ajuste deve ser um inteiro diferente de zero.");
    const reason = req.body?.reason || (delta > 0 ? "restock" : "adjustment");
    if (!["restock", "adjustment"].includes(reason)) throw new Error("Motivo de movimentação inválido.");
    const movement = db.transaction(() => {
      const product = db.prepare("SELECT * FROM products WHERE id = ?").get(id);
      if (!product) throw Object.assign(new Error("Produto não encontrado."), { status: 404 });
      if (product.stock_quantity + delta < 0) throw Object.assign(new Error("O ajuste não pode deixar o estoque negativo."), { status: 409 });
      db.prepare(`
        UPDATE products SET stock_quantity = stock_quantity + ?,
        updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ?
      `).run(delta, id);
      db.prepare("INSERT INTO stock_movements (product_id, quantity_delta, reason) VALUES (?, ?, ?)")
        .run(id, delta, reason);
      return db.prepare("SELECT * FROM products WHERE id = ?").get(id);
    })();
    emit("stock_updated", productDto(movement));
    res.json(productDto(movement));
  } catch (error) {
    sendError(res, error.status || 400, error.message);
  }
});

app.post("/api/store/sales", asyncRoute(async (req, res) => {
  const settings = db.prepare("SELECT * FROM system_settings WHERE id = 1").get();
  if (!settings.pix_key || !settings.pix_receiver_name || !settings.pix_city) {
    return sendError(res, 503, "O PIX ainda não foi configurado pelo fornecedor.");
  }
  const items = req.body?.items;
  if (!Array.isArray(items) || items.length === 0 || items.length > 100) {
    return sendError(res, 400, "Informe os produtos da compra.");
  }
  const buyerNameInput = req.body?.buyer_name;
  if (buyerNameInput !== undefined && buyerNameInput !== null && typeof buyerNameInput !== "string") {
    return sendError(res, 400, "A identificação do comprador deve ser um texto.");
  }
  const buyerName = typeof buyerNameInput === "string" ? buyerNameInput.trim() : "";
  if (buyerName.length > 120) {
    return sendError(res, 400, "A identificação do comprador deve ter até 120 caracteres.");
  }
  const quantities = new Map();
  try {
    for (const item of items) {
      const id = asInteger(item.product_id, "ID do produto", { min: 1 });
      const quantity = asInteger(item.quantity, "Quantidade", { min: 1 });
      quantities.set(id, (quantities.get(id) || 0) + quantity);
    }
  } catch (error) {
    return sendError(res, 400, error.message);
  }

  const createSale = db.transaction(() => {
    const selected = [];
    for (const [productId, quantity] of quantities) {
      const product = db.prepare("SELECT * FROM products WHERE id = ? AND active = 1").get(productId);
      if (!product) throw Object.assign(new Error("Um dos produtos não está mais disponível."), { status: 409 });
      if (quantity > product.stock_quantity) {
        throw Object.assign(new Error(`Estoque insuficiente para ${product.name}.`), { status: 409 });
      }
      selected.push({ product, quantity });
    }
    const total = selected.reduce((sum, item) => sum + item.product.price_cents * item.quantity, 0);
    if (!Number.isSafeInteger(total) || total <= 0) throw new Error("Valor total da compra inválido.");
    const saleResult = db.prepare("INSERT INTO sales (status, total_cents, buyer_name) VALUES ('pending_receipt', ?, ?)")
      .run(total, buyerName || null);
    const saleId = Number(saleResult.lastInsertRowid);
    const addItem = db.prepare(`
      INSERT INTO sale_items (sale_id, product_id, product_name, unit_price_cents, quantity, line_total_cents)
      VALUES (?, ?, ?, ?, ?, ?)
    `);
    for (const { product, quantity } of selected) {
      addItem.run(saleId, product.id, product.name, product.price_cents, quantity, product.price_cents * quantity);
    }
    return { saleId, total };
  });

  let sale;
  try {
    sale = createSale();
  } catch (error) {
    return sendError(res, error.status || 400, error.message);
  }
  const payload = makePixPayload({
    key: settings.pix_key,
    receiverName: settings.pix_receiver_name,
    city: settings.pix_city,
    amountCents: sale.total,
    txid: `MECAUTO${sale.saleId}`,
  });
  const qrCodeDataUrl = await generatePix(payload);
  res.status(201).json({
    sale_id: sale.saleId,
    total_cents: sale.total,
    buyer_name: buyerName || null,
    pix_payload: payload,
    pix_qr_code: qrCodeDataUrl,
    items: getSaleItems(sale.saleId),
  });
}));

app.post("/api/store/sales/:id/receipt", receiptUpload.single("receipt"), asyncRoute(async (req, res) => {
  const saleId = Number(req.params.id);
  if (!Number.isSafeInteger(saleId) || saleId < 1) return sendError(res, 400, "ID da venda inválido.");
  if (!req.file) return sendError(res, 400, "O comprovante é obrigatório.");
  let extension;
  try {
    extension = validateReceipt(req.file);
  } catch (error) {
    return sendError(res, 400, error.message);
  }
  const sale = db.prepare("SELECT * FROM sales WHERE id = ?").get(saleId);
  if (!sale) return sendError(res, 404, "Venda não encontrada.");
  if (sale.status !== "pending_receipt") return sendError(res, 409, "Esta venda já foi finalizada.");
  const settings = db.prepare("SELECT receipt_directory FROM system_settings WHERE id = 1").get();
  try {
    await validateReceiptDirectory(settings.receipt_directory);
  } catch (error) {
    return sendError(res, 503, error.message);
  }

  const items = getSaleItems(saleId);
  const filename = makeReceiptFilename(saleId, sale.total_cents, extension);
  const absolutePath = path.join(settings.receipt_directory, filename);
  try {
    await fs.writeFile(absolutePath, req.file.buffer, { flag: "wx" });
  } catch (error) {
    return sendError(res, 500, `Não foi possível salvar o comprovante: ${error.message}`);
  }

  try {
    db.transaction(() => {
      const currentSale = db.prepare("SELECT status FROM sales WHERE id = ?").get(saleId);
      if (!currentSale || currentSale.status !== "pending_receipt") {
        throw Object.assign(new Error("A venda já foi finalizada."), { status: 409 });
      }
      const saleItems = db.prepare("SELECT * FROM sale_items WHERE sale_id = ?").all(saleId);
      for (const item of saleItems) {
        const update = db.prepare(`
          UPDATE products SET stock_quantity = stock_quantity - ?,
          updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
          WHERE id = ? AND stock_quantity >= ?
        `).run(item.quantity, item.product_id, item.quantity);
        if (!update.changes) {
          throw Object.assign(new Error(`Estoque insuficiente para concluir a venda do produto ${item.product_name}.`), { status: 409 });
        }
        db.prepare(`
          INSERT INTO stock_movements (product_id, quantity_delta, reason, sale_id)
          VALUES (?, ?, 'sale', ?)
        `).run(item.product_id, -item.quantity, saleId);
      }
      db.prepare(`
        UPDATE sales SET status = 'completed', receipt_path = ?,
        completed_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
        WHERE id = ?
      `).run(absolutePath, saleId);
    })();
  } catch (error) {
    await removeFile(absolutePath);
    return sendError(res, error.status || 500, error.message);
  }

  const completedSale = getSale(saleId);
  emit("sale_completed", saleDto(completedSale));
  emit("stock_updated", { sale_id: saleId, items });
  res.status(201).json({ sale: saleDto(completedSale), message: "Compra finalizada com sucesso." });
}));

app.get("/api/admin/dashboard", requireAdmin, (req, res) => {
  let range;
  try {
    range = getReportRange(req.query);
  } catch (error) {
    return sendError(res, 400, error.message);
  }
  const summary = db.prepare(`
    SELECT COUNT(*) AS sales_count, COALESCE(SUM(total_cents), 0) AS revenue_cents,
           COALESCE(ROUND(AVG(total_cents)), 0) AS average_ticket_cents
    FROM sales WHERE status = 'completed' AND completed_at >= ? AND completed_at < ?
  `).get(range.start, range.end);
  const lowStock = db.prepare(`
    SELECT id, name, sku, stock_quantity, minimum_stock
    FROM products WHERE active = 1 AND stock_quantity <= minimum_stock
    ORDER BY stock_quantity ASC, name COLLATE NOCASE
  `).all();
  const recentSales = listSales(range.start, range.end).slice(0, 20);
  res.json({ ...summary, low_stock: lowStock, recent_sales: recentSales });
});

function getReportRange(query) {
  const now = new Date();
  const end = query.end ? new Date(query.end) : now;
  let start;
  if (query.start) {
    start = new Date(query.start);
  } else {
    const period = query.period || "today";
    start = new Date(now);
    if (period === "today") start.setHours(0, 0, 0, 0);
    else if (period === "week") start.setDate(start.getDate() - 7);
    else if (period === "month") start.setDate(start.getDate() - 30);
    else throw new Error("Período inválido. Use today, week, month ou informe start/end.");
  }
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || start > end) {
    throw new Error("Intervalo de datas inválido.");
  }
  return { start: start.toISOString(), end: new Date(end.getTime() + 1).toISOString() };
}

function listSales(start, end) {
  return db.prepare(`
    SELECT * FROM sales
    WHERE status = 'completed' AND completed_at >= ? AND completed_at < ?
    ORDER BY completed_at DESC
  `).all(start, end).map((sale) => saleDto({ ...sale, items: getSaleItems(sale.id) }));
}

app.get("/api/admin/sales", requireAdmin, (req, res) => {
  try {
    const range = getReportRange(req.query);
    res.json(listSales(range.start, range.end));
  } catch (error) {
    sendError(res, 400, error.message);
  }
});

function csvEscape(value) {
  return `"${String(value ?? "").replace(/"/g, '""')}"`;
}

app.get("/api/admin/sales.csv", requireAdmin, (req, res) => {
  try {
    const range = getReportRange(req.query);
    const sales = listSales(range.start, range.end);
    const rows = [["ID", "Data/Hora", "Comprador", "Itens", "Total (centavos)"]];
    for (const sale of sales) {
      const items = sale.items.map((item) => `${item.quantity}x ${item.product_name}`).join("; ");
      rows.push([sale.id, sale.completed_at, sale.buyer_name || "", items, sale.total_cents]);
    }
    const csv = `\uFEFF${rows.map((row) => row.map(csvEscape).join(",")).join("\r\n")}`;
    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.setHeader("Content-Disposition", 'attachment; filename="mecauto-vendas.csv"');
    res.send(csv);
  } catch (error) {
    sendError(res, 400, error.message);
  }
});

app.get("/api/admin/sales/:id/receipt", requireAdmin, asyncRoute(async (req, res) => {
  const saleId = asInteger(req.params.id, "ID da venda", { min: 1 });
  const sale = db.prepare("SELECT receipt_path FROM sales WHERE id = ? AND status = 'completed'").get(saleId);
  if (!sale?.receipt_path) return sendError(res, 404, "Comprovante não encontrado.");
  try {
    await fs.access(sale.receipt_path);
  } catch {
    return sendError(res, 404, "O arquivo do comprovante não está disponível no diretório configurado.");
  }
  res.sendFile(sale.receipt_path);
}));

app.get("/api/admin/settings", requireAdmin, (_req, res) => {
  const settings = db.prepare("SELECT * FROM system_settings WHERE id = 1").get();
  res.json({
    pix_key_type: settings.pix_key_type,
    pix_key: settings.pix_key,
    pix_receiver_name: settings.pix_receiver_name,
    pix_city: settings.pix_city,
    receipt_directory: settings.receipt_directory,
    logo_url: settings.logo_path ? "/api/store/logo" : null,
    primary_color: settings.primary_color || "#153a32",
  });
});

app.post("/api/admin/settings/logo", requireAdmin, photoUpload.single("logo"), asyncRoute(async (req, res) => {
  if (!req.file) return sendError(res, 400, "Selecione uma imagem para a logo.");
  const settings = db.prepare("SELECT logo_path FROM system_settings WHERE id = 1").get();
  const logoPath = await saveProductImage(req.file);
  try {
    db.prepare(`
      UPDATE system_settings
      SET logo_path = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
      WHERE id = 1
    `).run(logoPath);
  } catch (error) {
    await removeFile(path.resolve(process.cwd(), logoPath));
    throw error;
  }
  if (settings.logo_path) {
    try {
      await removeFile(await readStoredFile(settings.logo_path));
    } catch (error) {
      console.error("Não foi possível localizar a logo anterior:", error);
    }
  }
  res.json({ message: "Logo atualizada.", logo_url: "/api/store/logo" });
}));

app.delete("/api/admin/settings/logo", requireAdmin, asyncRoute(async (_req, res) => {
  const settings = db.prepare("SELECT logo_path FROM system_settings WHERE id = 1").get();
  db.prepare(`
    UPDATE system_settings
    SET logo_path = NULL, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
    WHERE id = 1
  `).run();
  if (settings.logo_path) {
    try {
      await removeFile(await readStoredFile(settings.logo_path));
    } catch (error) {
      console.error("Não foi possível localizar a logo removida:", error);
    }
  }
  res.json({ message: "Logo removida." });
}));

app.get("/loja", (_req, res) => res.sendFile(path.join(CLIENT_DIRECTORY, "index.html")));
app.get("/admin", (_req, res) => res.sendFile(path.join(CLIENT_DIRECTORY, "admin.html")));
app.get("/manifest.webmanifest", (_req, res) => {
  res.type("application/manifest+json").sendFile(path.join(CLIENT_DIRECTORY, "manifest.webmanifest"));
});
app.get("/service-worker.js", (_req, res) => {
  res.setHeader("Service-Worker-Allowed", "/");
  res.setHeader("Cache-Control", "no-cache");
  res.type("application/javascript").sendFile(path.join(CLIENT_DIRECTORY, "service-worker.js"));
});

app.put("/api/admin/settings", requireAdmin, asyncRoute(async (req, res) => {
  const { pix_key_type, pix_key, pix_receiver_name, pix_city, receipt_directory, primary_color } = req.body || {};
  if (primary_color !== undefined && (typeof primary_color !== "string" || !/^#[0-9a-fA-F]{6}$/.test(primary_color))) {
    return sendError(res, 400, "A cor principal deve estar no formato hexadecimal #RRGGBB.");
  }
  if (!PIX_KEY_TYPES.has(pix_key_type)) return sendError(res, 400, "Tipo de chave PIX inválido.");
  if (typeof pix_key !== "string" || !pix_key.trim()) {
    return sendError(res, 400, "Informe uma chave PIX.");
  }
  let normalizedKey;
  try {
    normalizedKey = normalizePixKey(pix_key_type, pix_key);
  } catch (error) {
    return sendError(res, 400, error.message);
  }
  if (Buffer.byteLength(normalizedKey, "utf8") > 78) return sendError(res, 400, "A chave PIX é longa demais para o QR Code BR Code.");
  if (typeof pix_receiver_name !== "string" || !pix_receiver_name.trim() || pix_receiver_name.trim().length > 25) {
    return sendError(res, 400, "O nome do recebedor é obrigatório e deve ter até 25 caracteres.");
  }
  if (typeof pix_city !== "string" || !pix_city.trim() || pix_city.trim().length > 15) {
    return sendError(res, 400, "A cidade é obrigatória e deve ter até 15 caracteres.");
  }
  try {
    await validateReceiptDirectory(receipt_directory);
  } catch (error) {
    return sendError(res, 400, error.message);
  }
  db.prepare(`
    UPDATE system_settings
    SET pix_key_type = ?, pix_key = ?, pix_receiver_name = ?, pix_city = ?,
        receipt_directory = ?, primary_color = COALESCE(?, primary_color),
        updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
    WHERE id = 1
  `).run(
    pix_key_type,
    normalizedKey,
    pix_receiver_name.trim(),
    pix_city.trim(),
    receipt_directory,
    primary_color?.toLowerCase() || null,
  );
  res.json({ message: "Configurações salvas e diretório validado." });
}));

app.use((error, _req, res, _next) => {
  if (res.headersSent) return;
  if (error instanceof multer.MulterError) {
    const message = error.code === "LIMIT_FILE_SIZE"
      ? "Arquivo excede o limite permitido."
      : "Falha ao receber o arquivo.";
    return sendError(res, 400, message);
  }
  console.error(error);
  sendError(res, error.status || 500, error.status ? error.message : "Erro interno do servidor.");
});

module.exports = { app, bcrypt, db };
