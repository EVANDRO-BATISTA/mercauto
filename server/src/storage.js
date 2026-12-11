const fs = require("node:fs/promises");
const { constants } = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");

const PRODUCT_DIRECTORY = path.resolve(
  process.cwd(),
  process.env.PRODUCT_UPLOAD_DIRECTORY || "./uploads/products",
);

async function validateReceiptDirectory(directory) {
  if (typeof directory !== "string" || !directory.trim() || !path.isAbsolute(directory)) {
    throw new Error("Informe um caminho absoluto para a pasta de comprovantes.");
  }
  let stats;
  try {
    stats = await fs.stat(directory);
  } catch (error) {
    if (error.code === "ENOENT") {
      throw new Error("A pasta informada não existe.");
    }
    throw new Error(`Não foi possível acessar a pasta: ${error.message}`);
  }
  if (!stats.isDirectory()) {
    throw new Error("O caminho informado não é uma pasta.");
  }
  try {
    await fs.access(directory, constants.R_OK | constants.W_OK);
  } catch (error) {
    throw new Error(`O processo do MECAUTO não tem permissão de leitura e escrita na pasta: ${error.message}`);
  }

  const probePath = path.join(directory, `.mecauto-check-${crypto.randomUUID()}`);
  let probeError;
  try {
    await fs.writeFile(probePath, "mecauto", { flag: "wx" });
    const contents = await fs.readFile(probePath, "utf8");
    if (contents !== "mecauto") throw new Error("O conteúdo de teste não pôde ser lido corretamente.");
  } catch (error) {
    probeError = error;
  }
  try {
    await fs.unlink(probePath);
  } catch (error) {
    if (error.code !== "ENOENT") {
      throw new Error(`Não foi possível remover o arquivo de teste da pasta: ${error.message}`);
    }
  }
  if (probeError) throw new Error(`Falha no teste de leitura e escrita da pasta: ${probeError.message}`);
}

function validateImage(file) {
  if (!file) return;
  const signatures = [
    { mime: "image/jpeg", ext: ".jpg", valid: file.buffer[0] === 0xff && file.buffer[1] === 0xd8 },
    { mime: "image/png", ext: ".png", valid: file.buffer.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])) },
    { mime: "image/webp", ext: ".webp", valid: file.buffer.toString("ascii", 0, 4) === "RIFF" && file.buffer.toString("ascii", 8, 12) === "WEBP" },
  ];
  if (!signatures.some((item) => item.mime === file.mimetype && item.valid)) {
    throw Object.assign(new Error("Arquivo de imagem inválido. Use JPG, PNG ou WEBP."), { status: 400 });
  }
}

function validateReceipt(file) {
  const ext = path.extname(file.originalname).toLowerCase();
  const valid =
    (ext === ".jpg" || ext === ".jpeg") &&
    file.mimetype === "image/jpeg" &&
    file.buffer[0] === 0xff &&
    file.buffer[1] === 0xd8;
  const isPng =
    ext === ".png" &&
    file.mimetype === "image/png" &&
    file.buffer.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
  const isWebp =
    ext === ".webp" &&
    file.mimetype === "image/webp" &&
    file.buffer.toString("ascii", 0, 4) === "RIFF" &&
    file.buffer.toString("ascii", 8, 12) === "WEBP";
  const isPdf =
    ext === ".pdf" &&
    file.mimetype === "application/pdf" &&
    file.buffer.subarray(0, 5).toString("ascii") === "%PDF-";
  if (!(valid || isPng || isWebp || isPdf)) {
    throw new Error("Comprovante inválido. Envie JPG, PNG, WEBP ou PDF.");
  }
  return ext === ".jpeg" ? ".jpg" : ext;
}

function makeReceiptFilename(saleId, amountCents, extension) {
  const date = new Date();
  const pad = (number) => String(number).padStart(2, "0");
  const timestamp = [
    date.getFullYear(),
    "-",
    pad(date.getMonth() + 1),
    "-",
    pad(date.getDate()),
    "_",
    pad(date.getHours()),
    "-",
    pad(date.getMinutes()),
    "-",
    pad(date.getSeconds()),
  ].join("");
  return `${timestamp}_ID-${saleId}_${(amountCents / 100).toFixed(2)}${extension}`;
}

async function saveProductImage(file) {
  validateImage(file);
  await fs.mkdir(PRODUCT_DIRECTORY, { recursive: true });
  const extension = file.mimetype === "image/jpeg" ? ".jpg" : file.mimetype === "image/png" ? ".png" : ".webp";
  const filename = `${crypto.randomUUID()}${extension}`;
  const absolutePath = path.join(PRODUCT_DIRECTORY, filename);
  await fs.writeFile(absolutePath, file.buffer, { flag: "wx" });
  return path.relative(process.cwd(), absolutePath);
}

async function readStoredFile(relativePath) {
  const absolutePath = path.resolve(process.cwd(), relativePath);
  const root = path.resolve(PRODUCT_DIRECTORY) + path.sep;
  if (!absolutePath.startsWith(root)) {
    throw new Error("Caminho de imagem inválido.");
  }
  return absolutePath;
}

module.exports = {
  PRODUCT_DIRECTORY,
  makeReceiptFilename,
  readStoredFile,
  saveProductImage,
  validateReceipt,
  validateReceiptDirectory,
};
