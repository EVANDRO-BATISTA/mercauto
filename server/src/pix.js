const QRCode = require("qrcode");

const PIX_KEY_TYPES = new Set(["cpf", "cnpj", "email", "telefone", "aleatoria"]);

function normalizePixKey(type, value) {
  const key = String(value || "").trim();
  if (type === "cpf" || type === "cnpj") {
    const digits = key.replace(/\D/g, "");
    const expectedLength = type === "cpf" ? 11 : 14;
    if (digits.length !== expectedLength) {
      throw new Error(`A chave ${type.toUpperCase()} deve conter ${expectedLength} dígitos.`);
    }
    return digits;
  }
  if (type === "email") {
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(key)) {
      throw new Error("Informe um endereço de e-mail válido como chave PIX.");
    }
    return key;
  }
  if (type === "telefone") {
    const phone = key.replace(/^\+/, "").replace(/[\s().-]/g, "");
    const digits = phone.replace(/\D/g, "");
    const validLength = digits.length === 10 || digits.length === 11 || digits.length === 12 || digits.length === 13;
    if (!validLength || !/^\d+$/.test(phone)) {
      throw new Error("Informe um telefone com DDD e, opcionalmente, código do país.");
    }
    return `${key.startsWith("+") ? "+" : ""}${digits}`;
  }
  if (type === "aleatoria") {
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(key)) {
      throw new Error("A chave aleatória deve estar no formato UUID.");
    }
    return key;
  }
  throw new Error("Tipo de chave PIX inválido.");
}

function emvField(id, value) {
  const text = String(value);
  const length = Buffer.byteLength(text, "utf8");
  if (length > 99) {
    throw new Error(`Campo PIX ${id} excede o limite do padrão BR Code.`);
  }
  return `${id}${String(length).padStart(2, "0")}${text}`;
}

function crc16Ccitt(value) {
  let crc = 0xffff;
  for (const byte of Buffer.from(value, "utf8")) {
    crc ^= byte << 8;
    for (let bit = 0; bit < 8; bit += 1) {
      crc = crc & 0x8000 ? (crc << 1) ^ 0x1021 : crc << 1;
      crc &= 0xffff;
    }
  }
  return crc.toString(16).toUpperCase().padStart(4, "0");
}

function normalizeText(value, maxLength) {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-zA-Z0-9 $%*+\-./:]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, maxLength);
}

function makePixPayload({ key, receiverName, city, amountCents, txid }) {
  if (!key || !receiverName || !city || !Number.isSafeInteger(amountCents) || amountCents <= 0) {
    throw new Error("Dados insuficientes para gerar o PIX.");
  }

  const accountInfo =
    emvField("00", "br.gov.bcb.pix") +
    emvField("01", key.trim());
  const additionalData = emvField("05", txid.slice(0, 25));
  const merchantName = normalizeText(receiverName, 25);
  const merchantCity = normalizeText(city, 15);
  if (!merchantName || !merchantCity) {
    throw new Error("Nome do recebedor e cidade precisam conter caracteres válidos para o BR Code.");
  }
  const payload =
    emvField("00", "01") +
    emvField("01", "12") +
    emvField("26", accountInfo) +
    emvField("52", "0000") +
    emvField("53", "986") +
    emvField("54", (amountCents / 100).toFixed(2)) +
    emvField("58", "BR") +
    emvField("59", merchantName) +
    emvField("60", merchantCity) +
    emvField("62", additionalData) +
    "6304";

  return `${payload}${crc16Ccitt(payload)}`;
}

async function generatePix(payload) {
  return QRCode.toDataURL(payload, {
    errorCorrectionLevel: "M",
    margin: 2,
    width: 320,
  });
}

module.exports = { PIX_KEY_TYPES, crc16Ccitt, makePixPayload, generatePix, normalizePixKey };
