const formatMoney = (cents) => new Intl.NumberFormat("pt-BR", {
  style: "currency",
  currency: "BRL",
}).format(cents / 100);

const elements = {
  storeView: document.querySelector("#store-view"),
  paymentView: document.querySelector("#payment-view"),
  successView: document.querySelector("#success-view"),
  products: document.querySelector("#product-grid"),
  cartItems: document.querySelector("#cart-items"),
  cartTotal: document.querySelector("#cart-total"),
  cartCount: document.querySelector("#cart-count"),
  productCount: document.querySelector("#product-count"),
  checkout: document.querySelector("#checkout-button"),
  storeMessage: document.querySelector("#store-message"),
  paymentMessage: document.querySelector("#payment-message"),
  receiptForm: document.querySelector("#receipt-form"),
  submitReceipt: document.querySelector("#submit-receipt"),
};
let products = [];
let cart = new Map();
let activeSaleId = null;
let pixPayload = "";

function refreshBrandLogos() {
  document.querySelectorAll(".brand-logo").forEach((image) => {
    const fallback = image.parentElement.querySelector(".brand-mark");
    image.onload = () => {
      image.hidden = false;
      fallback.hidden = true;
    };
    image.onerror = () => {
      image.hidden = true;
      fallback.hidden = false;
    };
    image.src = `/api/store/logo?v=${Date.now()}`;
  });
}

function showNotice(element, message, type = "error") {
  element.textContent = message;
  element.className = `notice ${type}`;
  element.hidden = false;
}

function money(cents) {
  return formatMoney(cents);
}

function renderProducts() {
  elements.productCount.textContent = `${products.length} ${products.length === 1 ? "produto" : "produtos"}`;
  elements.products.replaceChildren();
  if (!products.length) {
    elements.products.innerHTML = '<p class="empty-state">Nenhum produto disponível no momento.</p>';
    return;
  }
  for (const product of products) {
    const card = document.createElement("article");
    card.className = "product-card";
    const photo = product.photo_url ? document.createElement("img") : document.createElement("div");
    photo.className = `product-photo${product.photo_url ? "" : " product-placeholder"}`;
    if (product.photo_url) {
      photo.src = product.photo_url;
      photo.alt = "";
      photo.loading = "lazy";
    } else {
      photo.setAttribute("aria-hidden", "true");
      photo.textContent = product.name.slice(0, 1).toUpperCase();
    }
    const info = document.createElement("div");
    info.className = "product-info";
    info.innerHTML = `<h3></h3><span class="product-stock">${product.stock_quantity} disponíveis</span>
        <strong class="product-price">${money(product.price_cents)}</strong>
        <button class="add-product" type="button" ${product.stock_quantity < 1 ? "disabled" : ""}>Adicionar</button>`;
    info.querySelector("h3").textContent = product.name;
    info.querySelector("button").addEventListener("click", () => updateQuantity(product.id, 1));
    card.append(photo, info);
    elements.products.append(card);
  }
}

function renderCart() {
  const entries = [...cart.entries()];
  elements.cartItems.replaceChildren();
  let total = 0;
  let count = 0;
  if (!entries.length) {
    elements.cartItems.innerHTML = '<p class="empty-state">Seu carrinho está vazio.</p>';
  }
  for (const [productId, quantity] of entries) {
    const product = products.find((item) => item.id === productId);
    if (!product) continue;
    const lineTotal = product.price_cents * quantity;
    total += lineTotal;
    count += quantity;
    const row = document.createElement("div");
    row.className = "cart-row";
    row.innerHTML = `<div><div class="cart-row-name"></div><div class="cart-row-price">${money(lineTotal)}</div></div>
      <div class="quantity-control">
        <button type="button" aria-label="Diminuir quantidade">−</button>
        <span>${quantity}</span>
        <button type="button" aria-label="Aumentar quantidade">+</button>
      </div>`;
    row.querySelector(".cart-row-name").textContent = product.name;
    const buttons = row.querySelectorAll("button");
    buttons[0].addEventListener("click", () => updateQuantity(productId, -1));
    buttons[1].addEventListener("click", () => updateQuantity(productId, 1));
    elements.cartItems.append(row);
  }
  elements.cartTotal.textContent = money(total);
  elements.cartCount.textContent = `${count} ${count === 1 ? "item" : "itens"}`;
  elements.checkout.disabled = count === 0;
}

function updateQuantity(productId, delta) {
  const product = products.find((item) => item.id === productId);
  if (!product) return;
  const next = (cart.get(productId) || 0) + delta;
  if (next > product.stock_quantity) {
    showNotice(elements.storeMessage, `Estoque disponível de ${product.name}: ${product.stock_quantity}.`);
    return;
  }
  elements.storeMessage.hidden = true;
  if (next <= 0) cart.delete(productId);
  else cart.set(productId, next);
  renderCart();
}

async function request(path, options = {}) {
  const response = await fetch(path, options);
  const data = response.status === 204 ? null : await response.json().catch(() => null);
  if (!response.ok) throw new Error(data?.error || "Não foi possível concluir a solicitação.");
  return data;
}

elements.checkout.addEventListener("click", async () => {
  elements.checkout.disabled = true;
  try {
    const sale = await request("/api/store/sales", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        items: [...cart.entries()].map(([product_id, quantity]) => ({ product_id, quantity })),
        buyer_name: document.querySelector("#buyer-name").value.trim(),
      }),
    });
    activeSaleId = sale.sale_id;
    pixPayload = sale.pix_payload;
    document.querySelector("#payment-total").textContent = money(sale.total_cents);
    document.querySelector("#pix-qr").src = sale.pix_qr_code;
    elements.storeView.hidden = true;
    elements.paymentView.hidden = false;
    elements.paymentMessage.hidden = true;
    window.scrollTo({ top: 0, behavior: "smooth" });
  } catch (error) {
    showNotice(elements.storeMessage, error.message);
  } finally {
    elements.checkout.disabled = cart.size === 0;
  }
});

document.querySelector("#copy-pix").addEventListener("click", async () => {
  const status = document.querySelector("#copy-status");
  if (!pixPayload) {
    status.textContent = "Código PIX indisponível. Volte ao carrinho e tente novamente.";
    return;
  }
  try {
    if (!navigator.clipboard?.writeText) throw new Error("Clipboard API indisponível.");
    await navigator.clipboard.writeText(pixPayload);
    document.querySelector("#pix-copy-fallback")?.remove();
    status.textContent = "Código PIX copiado.";
  } catch {
    document.querySelector("#pix-copy-fallback")?.remove();
    const code = document.createElement("textarea");
    code.id = "pix-copy-fallback";
    code.className = "pix-copy-fallback";
    code.value = pixPayload;
    code.readOnly = true;
    code.setAttribute("aria-label", "Código PIX Copia e Cola");
    document.querySelector(".payment-card").append(code);
    code.focus();
    code.select();
    code.setSelectionRange(0, code.value.length);
    let copied = false;
    try {
      copied = document.execCommand("copy");
    } catch {
      copied = false;
    }
    if (copied) {
      code.remove();
      status.textContent = "Código PIX copiado.";
    } else {
      status.textContent = "Não foi possível copiar automaticamente. O código está selecionado; toque em Copiar.";
    }
  }
});

elements.receiptForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const file = document.querySelector("#receipt-file").files[0];
  if (!file) return showNotice(elements.paymentMessage, "Anexe o comprovante para continuar.");
  elements.submitReceipt.disabled = true;
  elements.submitReceipt.textContent = "Enviando…";
  const formData = new FormData();
  formData.append("receipt", file);
  try {
    await request(`/api/store/sales/${activeSaleId}/receipt`, { method: "POST", body: formData });
    elements.paymentView.hidden = true;
    elements.successView.hidden = false;
    window.scrollTo({ top: 0, behavior: "smooth" });
  } catch (error) {
    showNotice(elements.paymentMessage, error.message);
  } finally {
    elements.submitReceipt.disabled = false;
    elements.submitReceipt.textContent = "Enviar comprovante e concluir";
  }
});

document.querySelector("#back-to-cart").addEventListener("click", () => {
  elements.paymentView.hidden = true;
  elements.storeView.hidden = false;
});

document.querySelector("#new-purchase").addEventListener("click", async () => {
  cart.clear();
  activeSaleId = null;
  pixPayload = "";
  elements.receiptForm.reset();
  document.querySelector("#buyer-name").value = "";
  elements.successView.hidden = true;
  elements.storeView.hidden = false;
  renderCart();
  await loadProducts();
  window.scrollTo({ top: 0, behavior: "smooth" });
});

async function loadProducts() {
  try {
    products = await request("/api/store/products");
    renderProducts();
    renderCart();
  } catch (error) {
    showNotice(elements.storeMessage, error.message);
    elements.products.innerHTML = '<p class="empty-state">Não foi possível carregar os produtos. Tente novamente.</p>';
  }
}

refreshBrandLogos();
loadProducts();
