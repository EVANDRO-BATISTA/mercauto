const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const https = require("node:https");
const dotenv = require("dotenv");
const bcrypt = require("bcryptjs");
const envPath = path.resolve(__dirname, "../.env");

function initializeEnvironment() {
  dotenv.config({ path: envPath });
  const generated = {};
  const username = process.env.ADMIN_USERNAME || "admin";
  const fileConfig = fs.existsSync(envPath)
    ? dotenv.parse(fs.readFileSync(envPath))
    : {};
  const password = process.env.ADMIN_PASSWORD;
  const sessionSecret = process.env.SESSION_SECRET;

  if (!fileConfig.ADMIN_USERNAME) generated.ADMIN_USERNAME = username;
  if (!process.env.ADMIN_USERNAME) process.env.ADMIN_USERNAME = username;
  if (!password || password === "admin" || password === "change-this-before-starting") {
    generated.ADMIN_PASSWORD = crypto.randomBytes(18).toString("base64url");
    process.env.ADMIN_PASSWORD = generated.ADMIN_PASSWORD;
  }
  if (!sessionSecret || sessionSecret.length < 32 || sessionSecret === "replace-with-a-long-random-secret") {
    generated.SESSION_SECRET = crypto.randomBytes(48).toString("base64url");
    process.env.SESSION_SECRET = generated.SESSION_SECRET;
  }

  if (Object.keys(generated).length) {
    if (!fs.existsSync(envPath)) {
      fs.writeFileSync(envPath, "PORT=3000\nHOST=0.0.0.0\nDATABASE_PATH=./data/mecauto.sqlite\nPRODUCT_UPLOAD_DIRECTORY=./uploads/products\nMAX_RECEIPT_SIZE_MB=10\n");
    }
    const additions = Object.entries(generated)
      .map(([key, value]) => `${key}=${value}`)
      .join("\n");
    fs.appendFileSync(envPath, `\n# Gerado automaticamente na primeira inicializacao\n${additions}\n`);
    if (generated.ADMIN_PASSWORD) {
      console.log("\n=== Acesso inicial ao painel MECAUTO ===");
      console.log(`Usuario: ${process.env.ADMIN_USERNAME}`);
      console.log(`Senha:   ${process.env.ADMIN_PASSWORD}`);
      console.log("Guarde a senha. Ela fica salva localmente no arquivo server/.env.\n");
    } else {
      console.log(`Configuracao inicial concluida. Usuario do painel: ${process.env.ADMIN_USERNAME}`);
    }
  }
}

initializeEnvironment();

const { app, db } = require("./app");
const username = process.env.ADMIN_USERNAME;
const password = process.env.ADMIN_PASSWORD;

const existingAdmin = db.prepare("SELECT id FROM users WHERE username = ?").get(username);
if (existingAdmin) {
  const storedAdmin = db.prepare("SELECT password_hash FROM users WHERE id = ?").get(existingAdmin.id);
  if (!bcrypt.compareSync(password, storedAdmin.password_hash)) {
    db.prepare("UPDATE users SET password_hash = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ?")
      .run(bcrypt.hashSync(password, 12), existingAdmin.id);
    db.prepare("DELETE FROM sessions").run();
  }
} else {
  db.prepare("INSERT INTO users (username, password_hash) VALUES (?, ?)")
    .run(username, bcrypt.hashSync(password, 12));
}

const port = Number(process.env.PORT) || 3000;
const host = process.env.HOST || "0.0.0.0";
let tlsOptions = null;
let httpsPort = null;
if (process.env.HTTPS_PORT) {
  httpsPort = Number(process.env.HTTPS_PORT);
  if (!Number.isInteger(httpsPort) || httpsPort < 1 || httpsPort > 65535) {
    throw new Error("HTTPS_PORT deve ser uma porta válida.");
  }
  if (!process.env.HTTPS_PFX_FILE || !process.env.HTTPS_PFX_PASSPHRASE) {
    throw new Error("HTTPS exige HTTPS_PFX_FILE e HTTPS_PFX_PASSPHRASE.");
  }
  tlsOptions = {
    pfx: fs.readFileSync(path.resolve(__dirname, "..", process.env.HTTPS_PFX_FILE)),
    passphrase: process.env.HTTPS_PFX_PASSPHRASE,
  };
}

app.listen(port, host, () => {
  console.log(`MECAUTO backend ouvindo em http://${host}:${port}`);
});
if (tlsOptions) {
  https.createServer(tlsOptions, app).listen(httpsPort, host, () => {
    console.log(`MECAUTO HTTPS ouvindo em https://${host}:${httpsPort}`);
  });
}
