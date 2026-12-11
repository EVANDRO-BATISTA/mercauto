const test = require("node:test");
const assert = require("node:assert/strict");
const { crc16Ccitt, makePixPayload, normalizePixKey } = require("../src/pix");

test("calcula CRC-16/CCITT-FALSE conforme o vetor conhecido", () => {
  assert.equal(crc16Ccitt("123456789"), "29B1");
});

test("gera BR Code estático com chave, valor e CRC válidos", () => {
  const payload = makePixPayload({
    key: "financeiro@example.com",
    receiverName: "Mercado Mecauto",
    city: "Sao Paulo",
    amountCents: 12345,
    txid: "MECAUTO42",
  });
  const body = payload.slice(0, -4);

  assert.ok(body.startsWith("000201010212"));
  assert.ok(body.includes("br.gov.bcb.pix"));
  assert.ok(body.includes("financeiro@example.com"));
  assert.ok(body.includes("5406123.45"));
  assert.ok(body.endsWith("6304"));
  assert.equal(payload.slice(-4), crc16Ccitt(body));
});

test("normaliza os formatos de chave PIX aceitos e rejeita formato inválido", () => {
  assert.equal(normalizePixKey("cpf", "123.456.789-01"), "12345678901");
  assert.equal(normalizePixKey("telefone", "+55 (11) 99999-1234"), "+5511999991234");
  assert.throws(() => normalizePixKey("aleatoria", "chave-invalida"), /UUID/);
});
