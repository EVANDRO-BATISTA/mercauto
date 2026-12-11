const formatMoney = (cents) => new Intl.NumberFormat("pt-BR", {
  style: "currency",
  currency: "BRL",
}).format(cents / 100);
const formatDate = (value) => new Intl.DateTimeFormat("pt-BR", {
  dateStyle: "short",
  timeStyle: "short",
}).format(new Date(value));

const loginView = document.querySelector("#login-view");
const adminApp = document.querySelector("#admin-app");
const adminMessage = document.querySelector("#admin-message");
const productDialog = document.querySelector("#product-dialog");
const userDialog = document.querySelector("#user-dialog");
const receiptDialog = document.querySelector("#receipt-dialog");
const receiptFrame = document.querySelector("#receipt-frame");
let currentUser = null;
let eventSource = null;

async function api(url, options = {}) {
  const response = await fetch(url, options);
  const data = response.status === 204 ? null : await response.json().catch(() => null);
  if (!response.ok) throw new Error(data?.error || "Não foi possível concluir a solicitação.");
  return data;
}

function notice(element, message, kind = "error") {
  element.textContent = message;
  element.className = `notice ${kind}`;
  element.hidden = false;
}

function refreshBrandLogos() {
  document.querySelectorAll(".brand-logo").forEach((image) => {
    const fallback = image.parentElement.querySelector(".brand-mark");
    image.hidden = true;
    fallback.hidden = false;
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

function showLogoPreview(url) {
  const preview = document.querySelector("#logo-preview");
  const fallback = document.querySelector(".logo-fallback");
  if (!url) {
    preview.hidden = true;
    fallback.hidden = false;
    preview.removeAttribute("src");
    return;
  }
  preview.onload = () => {
    preview.hidden = false;
    fallback.hidden = true;
  };
  preview.onerror = () => {
    preview.hidden = true;
    fallback.hidden = false;
  };
  preview.src = `${url}?v=${Date.now()}`;
}

function money(cents) {
  return formatMoney(Number(cents || 0));
}

refreshBrandLogos();

function setAuthenticated(user) {
  currentUser = user;
  loginView.hidden = true;
  adminApp.hidden = false;
  document.querySelector("#admin-username").textContent = user.username;
  loadDashboard();
  connectEvents();
}

document.querySelector("#login-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const form = new FormData(event.currentTarget);
  const message = document.querySelector("#login-message");
  message.hidden = true;
  try {
    const user = await api("/api/admin/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username: form.get("username"), password: form.get("password") }),
    });
    setAuthenticated(user);
  } catch (error) {
    notice(message, error.message);
  }
});

document.querySelector("#logout-button").addEventListener("click", async () => {
  try {
    await api("/api/admin/logout", { method: "POST" });
  } finally {
    if (eventSource) eventSource.close();
    adminApp.hidden = true;
    loginView.hidden = false;
    currentUser = null;
  }
});

document.querySelectorAll(".nav-button").forEach((button) => {
  button.addEventListener("click", () => selectPanel(button.dataset.panel));
});

function selectPanel(panel) {
  document.querySelectorAll(".nav-button").forEach((button) => button.classList.toggle("active", button.dataset.panel === panel));
  document.querySelectorAll(".admin-panel").forEach((section) => { section.hidden = section.id !== `panel-${panel}`; });
  const titles = { dashboard: "Visão geral", products: "Produtos e estoque", reports: "Vendas e relatórios", settings: "Configurações", users: "Usuários admin" };
  document.querySelector("#page-title").textContent = titles[panel];
  if (panel === "dashboard") loadDashboard();
  if (panel === "products") loadProducts();
  if (panel === "reports") loadSales();
  if (panel === "settings") loadSettings();
  if (panel === "users") loadUsers();
}

function connectEvents() {
  if (eventSource) eventSource.close();
  eventSource = new EventSource("/api/admin/events");
  eventSource.addEventListener("sale_completed", () => {
    loadDashboard();
    if (!document.querySelector("#panel-reports").hidden) loadSales();
  });
  eventSource.addEventListener("stock_updated", () => {
    loadDashboard();
    if (!document.querySelector("#panel-products").hidden) loadProducts();
  });
  eventSource.addEventListener("product_deleted", () => {
    loadDashboard();
    if (!document.querySelector("#panel-products").hidden) loadProducts();
  });
  eventSource.onerror = () => {
    if (eventSource.readyState === EventSource.CLOSED) {
      adminMessage.textContent = "Conexão em tempo real indisponível. Atualize o painel para reconectar.";
      adminMessage.hidden = false;
    }
  };
}

async function loadDashboard() {
  try {
    const data = await api("/api/admin/dashboard");
    document.querySelector("#metric-revenue").textContent = money(data.revenue_cents);
    document.querySelector("#metric-sales").textContent = data.sales_count;
    document.querySelector("#metric-ticket").textContent = money(data.average_ticket_cents);
    document.querySelector("#metric-low-stock").textContent = data.low_stock.length;
    renderRecentSales(data.recent_sales);
    renderLowStock(data.low_stock);
  } catch (error) {
    notice(adminMessage, error.message);
  }
}

function receiptButton(saleId) {
  const button = document.createElement("button");
  button.className = "table-action";
  button.textContent = "Ver comprovante";
  button.addEventListener("click", () => {
    document.querySelector("#receipt-dialog-title").textContent = `Comprovante da venda #${saleId}`;
    receiptFrame.src = `/api/admin/sales/${saleId}/receipt`;
    receiptDialog.showModal();
  });
  return button;
}

document.querySelector("#close-receipt-dialog").addEventListener("click", () => receiptDialog.close());
receiptDialog.addEventListener("close", () => receiptFrame.removeAttribute("src"));

function renderRecentSales(sales) {
  const root = document.querySelector("#recent-sales");
  if (!sales.length) {
    root.innerHTML = '<p class="empty-state">As vendas concluídas aparecerão aqui.</p>';
    return;
  }
  const table = document.createElement("table");
  table.innerHTML = "<thead><tr><th>Venda</th><th>Comprador</th><th>Data</th><th>Total</th><th></th></tr></thead><tbody></tbody>";
  for (const sale of sales) {
    const row = document.createElement("tr");
    row.innerHTML = `<td>#${sale.id}</td><td></td><td>${formatDate(sale.completed_at)}</td><td>${money(sale.total_cents)}</td><td></td>`;
    row.cells[1].textContent = sale.buyer_name || "—";
    row.lastElementChild.append(receiptButton(sale.id));
    table.querySelector("tbody").append(row);
  }
  root.replaceChildren(table);
}

function renderLowStock(products) {
  const root = document.querySelector("#low-stock-list");
  root.replaceChildren();
  if (!products.length) {
    root.innerHTML = '<p class="empty-state">Nenhum alerta de estoque.</p>';
    return;
  }
  for (const product of products) {
    const row = document.createElement("div");
    row.className = "low-stock-item";
    row.innerHTML = "<div><strong></strong><span></span></div>";
    row.querySelector("strong").textContent = product.name;
    row.querySelector("span").textContent = product.sku || "Sem SKU";
    const badge = document.createElement("span");
    badge.className = "status-badge low";
    badge.textContent = `${product.stock_quantity} / mín. ${product.minimum_stock}`;
    row.append(badge);
    root.append(row);
  }
}

async function loadProducts() {
  try {
    const products = await api("/api/admin/products");
    const root = document.querySelector("#products-table");
    if (!products.length) {
      root.innerHTML = '<p class="empty-state">Cadastre o primeiro produto para começar.</p>';
      return;
    }
    const table = document.createElement("table");
    table.innerHTML = "<thead><tr><th>Produto</th><th>SKU</th><th>Preço</th><th>Estoque</th><th>Status</th><th>Ações</th></tr></thead><tbody></tbody>";
    for (const product of products) {
      const row = document.createElement("tr");
      row.innerHTML = `<td></td><td></td><td>${money(product.price_cents)}</td><td></td><td></td><td></td>`;
      row.cells[0].textContent = product.name;
      row.cells[1].textContent = product.sku || "—";
      row.cells[3].textContent = `${product.stock_quantity} un.`;
      const badge = document.createElement("span");
      badge.className = `status-badge ${product.low_stock ? "low" : ""}`;
      badge.textContent = !product.active ? "Inativo" : product.low_stock ? "Estoque baixo" : "Ativo";
      row.cells[4].append(badge);
      const edit = document.createElement("button");
      edit.className = "table-action";
      edit.textContent = "Editar";
      edit.addEventListener("click", () => openProductDialog(product));
      const stock = document.createElement("button");
      stock.className = "table-action";
      stock.textContent = "Ajustar";
      stock.addEventListener("click", () => adjustStock(product));
      const toggle = document.createElement("button");
      toggle.className = "table-action";
      toggle.textContent = product.active ? "Desativar" : "Ativar";
      toggle.addEventListener("click", () => toggleProduct(product));
      const remove = document.createElement("button");
      remove.className = "table-action table-action-danger";
      remove.textContent = "Excluir";
      remove.addEventListener("click", () => deleteProduct(product));
      row.cells[5].append(edit, stock, toggle, remove);
      table.querySelector("tbody").append(row);
    }
    root.replaceChildren(table);
  } catch (error) {
    notice(adminMessage, error.message);
  }
}

async function loadUsers() {
  try {
    const users = await api("/api/admin/users");
    const root = document.querySelector("#users-table");
    if (!users.length) {
      root.innerHTML = '<p class="empty-state">Nenhum usuário cadastrado.</p>';
      return;
    }
    const table = document.createElement("table");
    table.innerHTML = "<thead><tr><th>Usuário</th><th>Criado em</th><th></th></tr></thead><tbody></tbody>";
    for (const user of users) {
      const row = document.createElement("tr");
      row.innerHTML = "<td></td><td></td><td></td>";
      row.cells[0].textContent = user.id === currentUser.id ? `${user.username} (você)` : user.username;
      row.cells[1].textContent = formatDate(user.created_at);
      const edit = document.createElement("button");
      edit.className = "table-action";
      edit.textContent = "Editar";
      edit.addEventListener("click", () => openUserDialog(user));
      row.cells[2].append(edit);
      if (user.id !== currentUser.id) {
        const remove = document.createElement("button");
        remove.className = "table-action table-action-danger";
        remove.textContent = "Excluir";
        remove.addEventListener("click", () => deleteUser(user));
        row.cells[2].append(remove);
      }
      table.querySelector("tbody").append(row);
    }
    root.replaceChildren(table);
  } catch (error) {
    notice(adminMessage, error.message);
  }
}

function openUserDialog(user = null) {
  const form = document.querySelector("#user-form");
  form.reset();
  form.elements.id.value = user?.id || "";
  form.elements.username.value = user?.username || "";
  form.elements.password.required = !user;
  form.elements.password.placeholder = user ? "Deixe em branco para manter a senha atual" : "";
  document.querySelector("#user-dialog-title").textContent = user ? "Editar usuário" : "Novo usuário";
  document.querySelector("#user-password-hint").textContent = user
    ? "Para trocar a senha, informe uma nova senha com pelo menos 12 caracteres. Deixe em branco para não alterar."
    : "A senha deve ter pelo menos 12 caracteres.";
  document.querySelector("#user-form-message").hidden = true;
  userDialog.showModal();
}

document.querySelector("#add-user").addEventListener("click", () => openUserDialog());
document.querySelector("#close-user-dialog").addEventListener("click", () => userDialog.close());

document.querySelector("#user-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  const id = form.elements.id.value;
  const body = {
    username: form.elements.username.value.trim(),
    password: form.elements.password.value,
  };
  try {
    const updatedUser = await api(id ? `/api/admin/users/${id}` : "/api/admin/users", {
      method: id ? "PUT" : "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    if (updatedUser.id === currentUser.id) {
      currentUser.username = updatedUser.username;
      document.querySelector("#admin-username").textContent = updatedUser.username;
    }
    userDialog.close();
    await loadUsers();
    notice(adminMessage, id ? "Usuário atualizado." : "Usuário criado.", "success");
  } catch (error) {
    notice(document.querySelector("#user-form-message"), error.message);
  }
});

async function deleteUser(user) {
  if (!window.confirm(`Excluir o acesso de "${user.username}"? Esta ação não pode ser desfeita.`)) return;
  try {
    await api(`/api/admin/users/${user.id}`, { method: "DELETE" });
    await loadUsers();
    notice(adminMessage, "Usuário excluído.", "success");
  } catch (error) {
    notice(adminMessage, error.message);
  }
}

function openProductDialog(product = null) {
  const form = document.querySelector("#product-form");
  form.reset();
  form.elements.id.value = product?.id || "";
  document.querySelector("#product-dialog-title").textContent = product ? "Editar produto" : "Novo produto";
  if (product) {
    form.elements.name.value = product.name;
    form.elements.sku.value = product.sku || "";
    form.elements.price.value = (product.price_cents / 100).toFixed(2);
    form.elements.stock_quantity.value = product.stock_quantity;
    form.elements.minimum_stock.value = product.minimum_stock;
    form.elements.active.checked = product.active;
  } else {
    form.elements.stock_quantity.value = 0;
    form.elements.minimum_stock.value = 0;
  }
  document.querySelector("#product-form-message").hidden = true;
  productDialog.showModal();
}

document.querySelector("#add-product").addEventListener("click", () => openProductDialog());
document.querySelector("#close-product-dialog").addEventListener("click", () => productDialog.close());

document.querySelector("#product-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  const id = form.elements.id.value;
  const data = new FormData();
  data.set("name", form.elements.name.value.trim());
  data.set("sku", form.elements.sku.value.trim());
  data.set("price_cents", String(Math.round(Number(form.elements.price.value) * 100)));
  data.set("stock_quantity", form.elements.stock_quantity.value);
  data.set("minimum_stock", form.elements.minimum_stock.value);
  data.set("active", String(form.elements.active.checked));
  if (form.elements.photo.files[0]) data.set("photo", form.elements.photo.files[0]);
  try {
    await api(id ? `/api/admin/products/${id}` : "/api/admin/products", {
      method: id ? "PUT" : "POST",
      body: data,
    });
    productDialog.close();
    await loadProducts();
    loadDashboard();
    notice(adminMessage, "Produto salvo.", "success");
  } catch (error) {
    notice(document.querySelector("#product-form-message"), error.message);
  }
});

async function adjustStock(product) {
  const input = window.prompt(`Ajuste de estoque para ${product.name}.\nInforme uma quantidade positiva para entrada ou negativa para saída:`);
  if (input === null) return;
  const delta = Number(input);
  if (!Number.isSafeInteger(delta) || delta === 0) return notice(adminMessage, "Informe um número inteiro diferente de zero.");
  try {
    await api(`/api/admin/products/${product.id}/stock`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ quantity_delta: delta, reason: delta > 0 ? "restock" : "adjustment" }),
    });
    await loadProducts();
    loadDashboard();
    notice(adminMessage, "Estoque atualizado.", "success");
  } catch (error) {
    notice(adminMessage, error.message);
  }
}

async function toggleProduct(product) {
  const action = product.active ? "desativar" : "ativar";
  if (!window.confirm(`Deseja ${action} o produto "${product.name}"?`)) return;
  try {
    await api(`/api/admin/products/${product.id}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ active: !product.active }),
    });
    await loadProducts();
    loadDashboard();
  } catch (error) {
    notice(adminMessage, error.message);
  }
}

async function deleteProduct(product) {
  if (!window.confirm(`Excluir permanentemente "${product.name}"? Produtos com vendas ou movimentações de estoque não podem ser excluídos para preservar o histórico.`)) return;
  try {
    await api(`/api/admin/products/${product.id}`, { method: "DELETE" });
    await loadProducts();
    await loadDashboard();
    notice(adminMessage, "Produto excluído.", "success");
  } catch (error) {
    notice(adminMessage, error.message);
  }
}

async function loadSales() {
  const period = document.querySelector("#report-period").value;
  const params = new URLSearchParams();
  if (period === "custom") {
    const start = document.querySelector("#report-start").value;
    const end = document.querySelector("#report-end").value;
    if (!start || !end) return;
    params.set("start", new Date(`${start}T00:00:00`).toISOString());
    params.set("end", new Date(`${end}T23:59:59.999`).toISOString());
  } else {
    params.set("period", period);
  }
  try {
    const sales = await api(`/api/admin/sales?${params}`);
    renderSales(sales);
    document.querySelector("#export-sales").dataset.query = params.toString();
  } catch (error) {
    notice(adminMessage, error.message);
  }
}

function renderSales(sales) {
  const root = document.querySelector("#sales-table");
  if (!sales.length) {
    root.innerHTML = '<p class="empty-state">Nenhuma venda encontrada nesse período.</p>';
    return;
  }
  const table = document.createElement("table");
  table.innerHTML = "<thead><tr><th>Venda</th><th>Comprador</th><th>Data e hora</th><th>Itens</th><th>Total</th><th>Comprovante</th></tr></thead><tbody></tbody>";
  for (const sale of sales) {
    const row = document.createElement("tr");
    row.innerHTML = `<td>#${sale.id}</td><td></td><td>${formatDate(sale.completed_at)}</td><td></td><td>${money(sale.total_cents)}</td><td></td>`;
    row.cells[1].textContent = sale.buyer_name || "—";
    row.cells[3].textContent = sale.items.map((item) => `${item.quantity}× ${item.product_name}`).join(", ");
    row.cells[5].append(receiptButton(sale.id));
    table.querySelector("tbody").append(row);
  }
  root.replaceChildren(table);
}

document.querySelector("#report-period").addEventListener("change", (event) => {
  const custom = event.target.value === "custom";
  document.querySelectorAll(".date-field").forEach((field) => { field.hidden = !custom; });
  if (!custom) loadSales();
});
document.querySelector("#filter-sales").addEventListener("click", loadSales);
document.querySelector("#export-sales").addEventListener("click", () => {
  const query = document.querySelector("#export-sales").dataset.query || "period=today";
  window.location.href = `/api/admin/sales.csv?${query}`;
});

async function loadSettings() {
  try {
    const settings = await api("/api/admin/settings");
    const form = document.querySelector("#settings-form");
    for (const [key, value] of Object.entries(settings)) {
      if (form.elements[key]) form.elements[key].value = value || "";
    }
    showLogoPreview(settings.logo_url);
    window.mecautoApplyTheme?.(settings.primary_color);
  } catch (error) {
    notice(adminMessage, error.message);
  }
}

document.querySelector("#settings-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const form = new FormData(event.currentTarget);
  const settings = Object.fromEntries(form.entries());
  try {
    await api("/api/admin/settings", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(settings),
    });
    window.mecautoApplyTheme?.(settings.primary_color);
    notice(document.querySelector("#settings-message"), "Configurações salvas. Cor aplicada; pasta validada para leitura e escrita.", "success");
  } catch (error) {
    notice(document.querySelector("#settings-message"), error.message);
  }
});

document.querySelector("#primary-color").addEventListener("input", (event) => {
  window.mecautoApplyTheme?.(event.currentTarget.value);
});

document.querySelector("#logo-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const file = document.querySelector("#logo-file").files[0];
  const message = document.querySelector("#logo-message");
  if (!file) return notice(message, "Escolha uma imagem antes de salvar.");
  const button = event.currentTarget.querySelector('button[type="submit"]');
  button.disabled = true;
  try {
    const data = new FormData();
    data.append("logo", file);
    const result = await api("/api/admin/settings/logo", { method: "POST", body: data });
    document.querySelector("#logo-file").value = "";
    showLogoPreview(result.logo_url);
    refreshBrandLogos();
    notice(message, result.message, "success");
  } catch (error) {
    notice(message, error.message);
  } finally {
    button.disabled = false;
  }
});

document.querySelector("#remove-logo").addEventListener("click", async () => {
  const message = document.querySelector("#logo-message");
  if (!window.confirm("Remover a logo personalizada e voltar ao símbolo MECAUTO?")) return;
  try {
    const result = await api("/api/admin/settings/logo", { method: "DELETE" });
    document.querySelector("#logo-file").value = "";
    showLogoPreview(null);
    refreshBrandLogos();
    notice(message, result.message, "success");
  } catch (error) {
    notice(message, error.message);
  }
});

async function initialize() {
  try {
    const user = await api("/api/admin/me");
    setAuthenticated(user);
  } catch {
    loginView.hidden = false;
    adminApp.hidden = true;
  }
}

initialize();
