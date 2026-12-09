const CATEGORIES = ["Pulver", "Gels", "Snacks"];
const CARBS_PER_GRAM_PRECISION = 1_000_000;
const PRODUCT_TYPES = {
  Pulver: {
    category: "Pulver",
    fields: [
      { name: "weight", label: "Gewicht der Packung (g)" },
      { name: "serving_size", label: "Portionsgröße (g)" },
      { name: "carbs_per_100g", label: "g KH / 100 g" },
    ],
  },
  Gel: {
    category: "Gels",
    fields: [
      { name: "count", label: "Anzahl Gels", whole: true },
      { name: "unit_weight", label: "Gewicht pro Gel (g)" },
      { name: "carbs_per_100g", label: "g KH / 100 g" },
    ],
  },
  Riegel: {
    category: "Snacks",
    fields: [
      { name: "count", label: "Anzahl Riegel", whole: true },
      { name: "unit_weight", label: "Gewicht pro Riegel (g)" },
      { name: "carbs_per_100g", label: "g KH / 100 g" },
    ],
  },
  Gummibaerchen: {
    category: "Snacks",
    fields: [
      { name: "weight", label: "Gewicht der Packung (g)" },
      { name: "serving_size", label: "Portionsgröße (g)" },
      { name: "carbs_per_100g", label: "g KH / 100 g" },
    ],
  },
  Zaehlbares: {
    category: "Snacks",
    fields: [
      { name: "pack_count", label: "Anzahl Packungen", whole: true },
      { name: "pieces_per_pack", label: "Teile pro Packung", whole: true },
      { name: "pack_weight", label: "Packungsgewicht (g)" },
      { name: "carbs_per_100g", label: "g KH / 100 g" },
    ],
  },
};

const $ = (selector) => document.querySelector(selector);
const state = {
  supabase: null,
  user: null,
  products: [],
  settings: { carbs_per_hour: 80, intensity_factors: { Grundlage: 0.4, Intensiv: 1.0 } },
  targetGrams: null,
  targetDescription: "",
  cart: new Map(),
  selectedProductId: null,
  showZeroStock: false,
  scannerControls: null,
  realtime: null,
  toastTimer: null,
};

function numberFromInput(value) {
  const normalized = String(value ?? "").trim().replace(",", ".");
  if (!normalized) return NaN;
  return Number(normalized);
}

function formatNumber(value, maximumFractionDigits = 2) {
  return new Intl.NumberFormat("de-DE", { maximumFractionDigits }).format(Number(value) || 0);
}

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, (char) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  })[char]);
}

function renderProductTypeFields() {
  const form = $("#product-form");
  const type = form.elements.product_type.value;
  const definition = PRODUCT_TYPES[type];
  const container = $("#product-type-fields");
  container.replaceChildren();
  for (const field of definition.fields) {
    const label = document.createElement("label");
    label.textContent = field.label;
    const input = document.createElement("input");
    input.name = field.name;
    input.required = true;
    input.inputMode = field.whole ? "numeric" : "decimal";
    input.autocomplete = "off";
    input.placeholder = field.whole ? "z. B. 6" : "z. B. 25";
    label.append(input);
    container.append(label);
  }
}

function showToast(message, kind = "success") {
  const toast = $("#toast");
  toast.textContent = message;
  toast.classList.toggle("error", kind === "error");
  toast.classList.add("show");
  clearTimeout(state.toastTimer);
  state.toastTimer = setTimeout(() => toast.classList.remove("show"), 4200);
}

function setConnection(text, status = "") {
  const element = $("#connection-state");
  element.className = `connection-state ${status}`;
  element.querySelector("span").textContent = text;
}

function showLogin() {
  state.user = null;
  $("#config-screen").hidden = true;
  $("#app-screen").hidden = true;
  $("#session-tools").hidden = true;
  $("#login-screen").hidden = false;
}

function getBackendConfig() {
  let saved;
  try { saved = JSON.parse(localStorage.getItem("fuel-calculator-backend") || "{}"); } catch { saved = {}; }
  const published = window.FUEL_CONFIG || {};
  return {
    supabaseUrl: saved.supabaseUrl || published.supabaseUrl || "",
    supabasePublishableKey: saved.supabasePublishableKey || published.supabasePublishableKey || "",
    zeroStockAccessCode: published.zeroStockAccessCode || "",
  };
}

function showConfig() {
  $("#config-screen").hidden = false;
  $("#login-screen").hidden = true;
  $("#app-screen").hidden = true;
  $("#session-tools").hidden = true;
}

function initializeBackend(config) {
  if (!config.supabaseUrl || !config.supabasePublishableKey) {
    showConfig();
    return;
  }
  if (!window.supabase?.createClient) {
    showConfig();
    showToast("Supabase konnte nicht geladen werden. Prüfe deine Internetverbindung.", "error");
    return;
  }
  state.supabase = window.supabase.createClient(config.supabaseUrl, config.supabasePublishableKey);
  state.config = config;
  $("#config-screen").hidden = true;
  $("#session-tools").hidden = false;
  setConnection("Anmeldung prüfen …");
  state.supabase.auth.onAuthStateChange((_event, session) => {
    // Defer work so Supabase's auth lock is released before database requests start.
    setTimeout(() => session ? openApp(session.user) : showLogin(), 0);
  });
  state.supabase.auth.getSession().then(({ data, error }) => {
    if (error) {
      showLogin();
      showToast(error.message, "error");
    } else if (data.session) {
      openApp(data.session.user);
    } else {
      showLogin();
    }
  });
}

async function openApp(user) {
  if (!user || state.user?.id === user.id) return;
  state.user = user;
  $("#login-screen").hidden = true;
  $("#config-screen").hidden = true;
  $("#app-screen").hidden = false;
  $("#session-tools").hidden = false;
  $("#user-email").textContent = user.email || "Angemeldet";
  setConnection("Lade gemeinsamen Bestand …");
  await loadSharedData();
  subscribeToSharedChanges();
}

async function loadSharedData() {
  if (!state.supabase || !state.user) return;
  try {
    const [productsResult, settingsResult] = await Promise.all([
      state.supabase.from("products").select("id,name,code,quantity,category,carbohydrates,portion_size").order("name"),
      state.supabase.from("app_settings").select("id,carbs_per_hour,intensity_factors").eq("id", 1).single(),
    ]);
    if (productsResult.error)  productsResult.error;
    if (settingsResult.error) throw settingsResult.error;
    state.products = productsResult.data || [];
    state.settings = settingsResult.data;
    setConnection("Synchronisiert", "connected");
    renderAll();
  } catch (error) {
    setConnection("Datenbankfehler", "error");
    showToast(`Daten konnten nicht geladen werden: ${error.message}`, "error");
  }
}

function subscribeToSharedChanges() {
  if (state.realtime) state.supabase.removeChannel(state.realtime);
  state.realtime = state.supabase.channel("fuel-calculator-shared-data")
    .on("postgres_changes", { event: "*", schema: "public", table: "products" }, () => loadSharedData())
    .on("postgres_changes", { event: "*", schema: "public", table: "app_settings" }, () => loadSharedData())
    .subscribe((status) => {
      if (status === "CHANNEL_ERROR" || status === "TIMED_OUT") setConnection("Live-Sync getrennt", "error");
      if (status === "SUBSCRIBED") setConnection("Live synchronisiert", "connected");
    });
}

function renderAll() {
  renderIntensityChoices();
  renderProductMenus();
  renderCart();
  renderProducts();
  updateStockAdjustmentUnit();
  renderSettingsForm();
  renderFormula();
}

function updateStockAdjustmentUnit() {
  const form = $("#stock-adjustment-form");
  if (!form) return;
  const code = String(form.elements.code.value || "").trim();
  const product = state.products.find((item) => String(item.code) === code);
  const portionSize = Number(product?.portion_size);
  const usesGrams = Number.isFinite(portionSize) && portionSize > 0;
  const label = $("#stock-adjustment-amount-label");
  const amount = form.elements.amount;
  label.firstChild.textContent = usesGrams ? "Menge (g)" : "Menge (Portionen)";
  amount.placeholder = usesGrams ? `z. B. ${formatNumber(portionSize)}` : "z. B. 2";
  amount.dataset.unit = usesGrams ? "grams" : "servings";
}

function renderIntensityChoices() {
  const select = $("#workout-form select[name=intensity]");
  const previous = select.value;
  select.replaceChildren();
  for (const [name, _] of Object.entries(state.settings.intensity_factors || {})) {
    const option = new Option(name, name);
    select.add(option);
    if (name === previous) select.value = previous;
  }
  if (!select.value && select.options.length) select.selectedIndex = 0;
}

function getCartEntry(productId) {
  return state.cart.get(Number(productId));
}

function getCartCarbs() {
  return [...state.cart.values()].reduce((sum, entry) => sum + entry.carbohydrates, 0);
}

function canSplitProduct(product) {
  if (product.category === "Gels") return false;
  if (product.category === "Snacks" && /\b(riegel|energy\s*bar)\b/i.test(product.name)) return false;
  return product.portion_size != null && Number(product.portion_size) > 0;
}

function suggest(product) {
  if (state.targetGrams == null) throw new Error("Berechne zuerst den Kohlenhydratbedarf oder lege ein manuelles Ziel fest.");
  const productId = Number(product.id);
  const existing = getCartEntry(productId);
  const remaining = state.targetGrams - getCartCarbs();
  if (remaining <= 1e-8) throw new Error("Das Kohlenhydratziel ist bereits erreicht.");
  const available = Number(product.quantity) - (existing?.servings || 0);
  if (available <= 1e-8) throw new Error(`Von ${product.name} ist kein Vorrat mehr verfügbar.`);
  const perServing = Number(product.carbohydrates);
  const canSplit = canSplitProduct(product);
  let servings;
  if (!canSplit && available < 1) {
    // Offer the exact stock remainder as-is; never scale it down to the target gap.
    servings = available;
  } else if (remaining >= perServing) {
    servings = Math.min(1, available);
  } else if (canSplit) {
    servings = Math.floor((remaining / perServing) * CARBS_PER_GRAM_PRECISION) / CARBS_PER_GRAM_PRECISION;
    servings = Math.min(servings, available);
  } else {
    throw new Error("Der Restbedarf ist kleiner als eine Einheit. Dieser Produkttyp kann nicht geteilt werden.");
  }
  if (servings <= 0) throw new Error("Die passende Teilportion ist zu klein.");
  const carbohydrates = servings * perServing;
  if (carbohydrates > remaining + 1e-7) throw new Error("Diese Menge würde das Kohlenhydratziel überschreiten.");
  return {
    servings,
    carbohydrates,
      amount: canSplit ? servings * Number(product.portion_size) : null,
  };
}

function renderProductMenus() {
  const root = $("#category-selectors");
  root.replaceChildren();
  for (const category of CATEGORIES) {
    const card = document.createElement("div");
    card.className = "category-card";
    const heading = document.createElement("h3");
    heading.textContent = category;
    const select = document.createElement("select");
    select.setAttribute("aria-label", `${category} auswählen`);
    const defaultOption = new Option("Produkt wählen …", "");
    select.add(defaultOption);
    const candidates = state.products.filter((product) => product.category === category && Number(product.quantity) - (getCartEntry(product.id)?.servings || 0) > 1e-8);
    const products = candidates.filter((product) => {
      if (state.targetGrams == null) return true;
      try {
        suggest(product);
        return true;
      } catch {
        const available = Number(product.quantity) - (getCartEntry(product.id)?.servings || 0);
        return !canSplitProduct(product) && available > 1e-8 && available < 1;
      }
    });
    for (const product of products) {
      const available = Number(product.quantity) - (getCartEntry(product.id)?.servings || 0);
      const shortWholeStock = !canSplitProduct(product) && available < 1;
      let detail = shortWholeStock
        ? `Restbestand ${formatNumber(available)} Einheit · ${formatNumber(available * Number(product.carbohydrates))} g KH`
        : `1 Portion · ${formatNumber(product.carbohydrates)} g KH`;
      if (!shortWholeStock && product.portion_size != null) detail += ` · ${formatNumber(product.portion_size)} g`;
      try {
        const proposal = suggest(product);
        if (proposal.servings < 1 && proposal.amount != null) {
          detail = `${formatNumber(proposal.amount)} g decken etwa ${formatNumber(proposal.carbohydrates)} g KH`;
        }
      } catch { /* The picker remains usable for another product that fits the remaining target. */ }
      select.add(new Option(`${product.name} — ${detail} · Vorrat ${formatNumber(available)}`, String(product.id)));
    }
    const button = document.createElement("button");
    button.className = "button button-secondary button-small";
    button.type = "button";
    button.textContent = "＋ Hinzufügen";
    button.disabled = state.targetGrams == null || products.length === 0;
    button.addEventListener("click", () => addProductToCart(Number(select.value)));
    card.append(heading, select, button);
    root.append(card);
  }
}

function addProductToCart(productId) {
  const product = state.products.find((item) => Number(item.id) === productId);
  if (!product) {
    showToast("Bitte zuerst ein verfügbares Produkt auswählen.", "error");
    return;
  }
  try {
    const proposal = suggest(product);
    const previous = getCartEntry(productId);
    state.cart.set(productId, {
      productId,
      servings: (previous?.servings || 0) + proposal.servings,
      carbohydrates: (previous?.carbohydrates || 0) + proposal.carbohydrates,
      amount: product.portion_size == null
        ? null
        : ((previous?.servings || 0) + proposal.servings) * Number(product.portion_size),
    });
    renderProductMenus();
    renderCart();
  } catch (error) {
    showToast(error.message, "error");
  }
}

function renderCart() {
  const body = $("#cart-rows");
  const entries = [...state.cart.values()];
  body.replaceChildren();
  if (!entries.length) {
    const row = document.createElement("tr");
    row.innerHTML = '<td class="empty-row" colspan="5">Noch keine Produkte ausgewählt.</td>';
    body.append(row);
  }
  for (const entry of entries) {
    const product = state.products.find((item) => Number(item.id) === entry.productId);
    if (!product) continue;
    const row = document.createElement("tr");
    row.dataset.productId = String(entry.productId);
    row.classList.toggle("selected-row", state.selectedProductId === entry.productId);
    row.setAttribute("aria-selected", String(state.selectedProductId === entry.productId));
    row.innerHTML = `<td>${escapeHtml(product.category)}</td><td>${escapeHtml(product.name)}</td><td>${formatNumber(entry.servings, 6)}</td><td>${entry.amount == null ? "—" : `${formatNumber(entry.amount)} g`}</td><td>${formatNumber(entry.carbohydrates)} g</td>`;
    row.addEventListener("click", () => {
      state.selectedProductId = entry.productId;
      renderCart();
    });
    body.append(row);
  }
  const total = getCartCarbs();
  $("#selection-total").textContent = `${formatNumber(total)} / ${state.targetGrams == null ? "—" : formatNumber(state.targetGrams)} g KH`;
  $("#confirm-selection").disabled = entries.length === 0 || state.targetGrams == null;
  $("#remove-selection").disabled = !state.cart.has(Number(state.selectedProductId));
}

function renderProducts() {
  const body = $("#product-rows");
  const visible = state.products.filter((product) => state.showZeroStock || Number(product.quantity) > 0);
  body.replaceChildren();
  if (!visible.length) {
    const row = document.createElement("tr");
    row.innerHTML = '<td class="empty-row" colspan="6">Keine Produkte im Bestand gefunden.</td>';
    body.append(row);
  }
  for (const product of visible) {
    const row = document.createElement("tr");
    row.dataset.productId = String(product.id);
    row.classList.toggle("selected-row", state.selectedProductId === Number(product.id));
    row.setAttribute("aria-selected", String(state.selectedProductId === Number(product.id)));
    row.innerHTML = `<td>${escapeHtml(product.name)}</td><td>${escapeHtml(product.category)}</td><td>${escapeHtml(product.code)}</td><td>${formatNumber(product.quantity, 3)}</td><td>${formatNumber(product.carbohydrates)} g</td><td>${product.portion_size == null ? "—" : `${formatNumber(product.portion_size)} g`}</td>`;
    row.addEventListener("click", () => {
      state.selectedProductId = Number(product.id);
      renderProducts();
    });
    row.addEventListener("dblclick", () => {
        const form = $("#stock-adjustment-form");
        form.elements.code.value = product.code;
        updateStockAdjustmentUnit();
        form.elements.amount.focus();
    })
    body.append(row);
  }
  $("#inventory-count").textContent = `${visible.length} von ${state.products.length} Produkten`;
  $("#delete-product").disabled = !visible.some((product) => Number(product.id) === Number(state.selectedProductId));
}

function renderSettingsForm() {
  const form = $("#settings-form");
  form.elements.carbs_per_hour.value = formatNumber(state.settings.carbs_per_hour);
  form.elements.foundation_factor.value = formatNumber(state.settings.intensity_factors?.Grundlage ?? 0.4);
  form.elements.intensive_factor.value = formatNumber(state.settings.intensity_factors?.Intensiv ?? 1.0);
}

function renderFormula() {
  const factors = state.settings.intensity_factors || {};
  const descriptions = Object.entries(factors).map(([name, value]) => `${name} ${formatNumber(value)}`).join(" · ");
  $("#formula-note").textContent = `Planungsannahme: Dauer × ${formatNumber(state.settings.carbs_per_hour)} g KH/Stunde × Intensitätsfaktor (${descriptions}).`;
}

function setTarget(target, description) {
  state.targetGrams = target;
  state.targetDescription = description;
  state.cart.clear();
  state.selectedProductId = null;
  $("#picker-content").hidden = false;
  let picker_toggle = $("#picker-toggle");
  picker_toggle.setAttribute("aria-expanded", "true");
  picker_toggle.textContent = "− Auswahl ausblenden";
  $("#target-caption").textContent = `${description} · Ziel ${formatNumber(target)} g Kohlenhydrate`;
  $("#workout-result").textContent = `${description}: ${formatNumber(target)} g Kohlenhydrate. Wähle Produkte; die Summe darf das Ziel nicht überschreiten.`;
  renderProductMenus();
  renderCart();
}

async function loadOrUpdateStock(code, amount) {
  const { data, error } = await state.supabase.rpc("increase_product_by_code", { p_code: code, p_amount: amount });
  if (error) throw error;
  return data;
}

async function addNewProduct(form) {
  const values = new FormData(form);
  const name = String(values.get("name") || "").trim();
  const code = String(values.get("code") || "").trim();
  const productType = String(values.get("product_type") || "");
  const definition = PRODUCT_TYPES[productType];
  if (!name || !code || !definition) throw new Error("Bitte Name, Kennnummer und eine gültige Produktart angeben.");
  const readPositive = (fieldName, label) => {
    const value = numberFromInput(values.get(fieldName));
    if (!Number.isFinite(value) || value <= 0) throw new Error(`${label} muss eine positive Zahl sein.`);
    return value;
  };
  const readWholePositive = (fieldName, label) => {
    const value = readPositive(fieldName, label);
    if (!Number.isInteger(value)) throw new Error(`${label} muss eine ganze Zahl sein.`);
    return value;
  };
  const carbsPer100g = readPositive("carbs_per_100g", "g KH / 100 g");
  const category = definition.category;
  let quantity;
  let carbohydrates;
  let portionSize;
  const roundToColumnPrecision = (value) => Math.round((value + Number.EPSILON) * 1000) / 1000;

  if (productType === "Pulver" || productType === "Gummibärchen") {
    const weight = readPositive("weight", "Packungsgewicht");
    const servingSize = readPositive("serving_size", "Portionsgröße");
    if (servingSize > weight) throw new Error("Die Portionsgröße darf nicht größer als das Packungsgewicht sein.");
    quantity = Math.round((weight / servingSize + Number.EPSILON) * CARBS_PER_GRAM_PRECISION) / CARBS_PER_GRAM_PRECISION;
    portionSize = roundToColumnPrecision(servingSize);
    carbohydrates = roundToColumnPrecision(servingSize * carbsPer100g / 100);
  } else if (productType === "Gel" || productType === "Riegel") {
    const count = readWholePositive("count", productType === "Gel" ? "Anzahl Gels" : "Anzahl Riegel");
    const unitWeight = readPositive("unit_weight", productType === "Gel" ? "Gewicht pro Gel" : "Gewicht pro Riegel");
    quantity = count;
    portionSize = null;
    carbohydrates = roundToColumnPrecision(unitWeight * carbsPer100g / 100);
  } else {
    const packCount = readWholePositive("pack_count", "Anzahl Packungen");
    const piecesPerPack = readWholePositive("pieces_per_pack", "Teile pro Packung");
    const packWeight = readPositive("pack_weight", "Packungsgewicht");
    const weightPerPiece = packWeight / piecesPerPack;
    quantity = packCount * piecesPerPack;
    portionSize = null;
    carbohydrates = roundToColumnPrecision(weightPerPiece * carbsPer100g / 100);
  }
  if (!Number.isFinite(quantity) || quantity <= 0 || !Number.isFinite(carbohydrates) || carbohydrates <= 0 || (portionSize != null && (!Number.isFinite(portionSize) || portionSize <= 0))) {
    throw new Error("Aus den Angaben ergibt sich kein gültiger Vorrat oder Kohlenhydratwert. Werte prüfen und erneut eingeben.");
  }
  const { data: existingProduct, error: lookupError } = await state.supabase
    .from("products").select("name").eq("code", code).maybeSingle();
  if (lookupError) throw lookupError;
  if (existingProduct) {
    throw new Error(`Die Kennnummer gehört bereits zu „${existingProduct.name}“. Ändere den Bestand über Kennnummer/Barcode und Menge.`);
  }
  const { error } = await state.supabase.from("products").insert({ name, code, category, quantity, carbohydrates, portion_size: portionSize });
  if (error) throw error;
  showToast(`${name} wurde dem gemeinsamen Bestand hinzugefügt.`);
  form.reset();
  renderProductTypeFields();
  await loadSharedData();
}

async function confirmSelection() {
  const entries = [...state.cart.values()];
  if (!entries.length || state.targetGrams == null) return;
  const total = getCartCarbs();
  if (total > state.targetGrams + 1e-7) {
    showToast("Die Auswahl überschreitet das Kohlenhydratziel.", "error");
    return;
  }
  const summary = entries.map((entry) => {
    const product = state.products.find((item) => Number(item.id) === entry.productId);
    return `${formatNumber(entry.servings, 6)} × ${product?.name || "Produkt"}`;
  }).join("\n");
  if (!window.confirm(`Diese Produkte aus dem gemeinsamen Vorrat abbuchen?\n\n${summary}\n\nGesamt: ${formatNumber(total)} von ${formatNumber(state.targetGrams)} g KH`)) return;
  const button = $("#confirm-selection");
  button.disabled = true;
  try {
    const { error } = await state.supabase.rpc("consume_products", {
      p_items: entries.map((entry) => ({ id: entry.productId, servings: Number(entry.servings.toFixed(6)) })),
    });
    if (error) throw error;
    state.cart.clear();
    state.selectedProductId = null;
    state.targetGrams = null;
    state.targetDescription = "";
    $("#picker-content").hidden = true;
    let picker_toggle = $("#picker-toggle");
    picker_toggle.setAttribute("aria-expanded", "false");
    picker_toggle.textContent = "＋ Auswahl öffnen";
    $("#target-caption").textContent = "Nach der Berechnung kannst du Produkte auswählen.";
    $("#workout-result").textContent = `Auswahl gebucht: ${formatNumber(total)} g Kohlenhydrate. Der gemeinsame Vorrat wurde aktualisiert.`;
    await loadSharedData();
    showToast("Vorrat erfolgreich gemeinsam aktualisiert.");
  } catch (error) {
    showToast(error.message || "Der Vorrat konnte nicht abgebucht werden.", "error");
    await loadSharedData();
  } finally {
    button.disabled = state.cart.size === 0 || state.targetGrams == null;
  }
}

async function startBarcodeScanner(target = "product") {
  const dialog = $("#scanner-dialog");
  const video = $("#scanner-video");
  const status = $("#scanner-status");
  dialog.showModal();
  status.textContent = "Verbinde den Barcode-Leser und die Kamera …";
  try {
    const { BrowserMultiFormatReader } = await import("https://cdn.jsdelivr.net/npm/@zxing/browser@0.1.5/+esm");
    const reader = new BrowserMultiFormatReader();
    state.scannerControls = await reader.decodeFromVideoDevice(undefined, video, async (result, _error, controls) => {
      if (!result || !dialog.open) return;
      state.scannerControls = controls || state.scannerControls;
      const code = result.getText().trim();
      stopBarcodeScanner();
      dialog.close();
      if (target === "stock-adjustment") {
        const form = $("#stock-adjustment-form");
        form.elements.code.value = code;
        updateStockAdjustmentUnit();
        form.elements.amount.focus();
        showToast(`Barcode ${code} übernommen. Änderungsmenge und Richtung auswählen.`);
        return;
      }
      $("#product-code").value = code;
      try {
        const productName = await loadOrUpdateStock(code, 1);
        if (productName) {
          await loadSharedData();
          showToast(`Barcode erkannt: Bestand von ${productName} um 1 erhöht.`);
        } else {
          $("#product-form").elements.name.focus();
          showToast(`Unbekannter Barcode ${code} ins Barcodefeld übernommen. Produktdaten ergänzen.`);
        }
      } catch (error) {
        showToast(error.message, "error");
      }
    });
    status.textContent = "Kamera aktiv. Halte den Barcode ruhig ins Bild.";
  } catch (error) {
    status.textContent = "Kamerazugriff oder Barcode-Leser nicht verfügbar. Verwende das Barcodefeld manuell.";
    showToast(error.message || "Kamera konnte nicht gestartet werden. HTTPS und Kamerafreigabe sind erforderlich.", "error");
  }
}

function stopBarcodeScanner() {
  try { state.scannerControls?.stop?.(); } catch { /* Camera is already closed. */ }
  state.scannerControls = null;
  const video = $("#scanner-video");
  video.srcObject?.getTracks().forEach((track) => track.stop());
  video.srcObject = null;
}

function setupEvents() {
  $("#product-type").addEventListener("change", renderProductTypeFields);
  $("#config-form").addEventListener("submit", (event) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const config = {
      supabaseUrl: String(form.get("url")).trim().replace(/\/$/, ""),
      supabasePublishableKey: String(form.get("key")).trim(),
    };
    try { new URL(config.supabaseUrl); } catch {
      showToast("Bitte eine gültige Supabase-Projekt-URL eingeben.", "error");
      return;
    }
    localStorage.setItem("fuel-calculator-backend", JSON.stringify(config));
    initializeBackend(getBackendConfig());
  });
  $("#login-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const button = event.currentTarget.querySelector("button[type=submit]");
    button.disabled = true;
    const data = new FormData(event.currentTarget);
    const { error } = await state.supabase.auth.signInWithPassword({ email: data.get("email"), password: data.get("password") });
    button.disabled = false;
    if (error) showToast(error.message, "error");
  });
  $("#change-config").addEventListener("click", () => showConfig());
  $("#signout-button").addEventListener("click", async () => {
    const { error } = await state.supabase.auth.signOut();
    if (error) showToast(error.message, "error");
  });
  document.querySelectorAll(".nav-tab").forEach((button) => button.addEventListener("click", () => {
    document.querySelectorAll(".nav-tab").forEach((tab) => tab.classList.toggle("active", tab === button));
    document.querySelectorAll(".view-panel").forEach((panel) => { panel.hidden = panel.id !== `view-${button.dataset.view}`; });
    if (button.dataset.view === "inventory") renderProducts();
  }));
  $("#workout-form").addEventListener("submit", (event) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const hours = numberFromInput(form.get("duration"));
    const intensity = String(form.get("intensity"));
    const factor = Number(state.settings.intensity_factors?.[intensity]);
    if (!Number.isFinite(hours) || hours <= 0 || !Number.isFinite(factor) || factor <= 0) {
      showToast("Bitte eine positive Dauer und eine gültige Intensität eingeben.", "error");
      return;
    }
    const grams = hours * Number(state.settings.carbs_per_hour) * factor;
    setTarget(grams, "Geschätzter Kohlenhydratbedarf");
  });
  $("#manual-form").addEventListener("submit", (event) => {
    event.preventDefault();
    const grams = numberFromInput(new FormData(event.currentTarget).get("carbs"));
    if (!Number.isFinite(grams) || grams <= 0) {
      showToast("Bitte eine positive Kohlenhydratmenge in Gramm eingeben.", "error");
      return;
    }
    setTarget(grams, "Manuelles Kohlenhydratziel");
  });
  let picker_toggle = $("#picker-toggle");
  picker_toggle.addEventListener("click", () => {
    if (state.targetGrams == null) return;
    const content = $("#picker-content");
    content.hidden = !content.hidden;
    const expanded = !content.hidden;
    picker_toggle.setAttribute("aria-expanded", String(expanded));
    picker_toggle.textContent = expanded ? "− Auswahl ausblenden" : "＋ Auswahl öffnen";
  });
  $("#remove-selection").addEventListener("click", () => {
    if (!state.cart.has(Number(state.selectedProductId))) return;
    state.cart.delete(Number(state.selectedProductId));
    state.selectedProductId = null;
    renderProductMenus();
    renderCart();
  });
  $("#confirm-selection").addEventListener("click", confirmSelection);
  $("#product-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    try { await addNewProduct(event.currentTarget); } catch (error) { showToast(error.message || "Produkt konnte nicht gespeichert werden.", "error"); }
  });
  $("#refresh-products").addEventListener("click", loadSharedData);
  $("#stock-adjustment-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    const values = new FormData(form);
    const code = String(values.get("code") || "").trim();
    const amount = numberFromInput(values.get("amount"));
    const direction = event.submitter?.value;
    if (!code || !Number.isFinite(amount) || amount <= 0 || !["increase", "decrease"].includes(direction)) {
      showToast("Bitte Kennnummer/Barcode und eine positive Menge eingeben.", "error");
      return;
    }
    const product = state.products.find((item) => String(item.code) === code);
    const portionSize = Number(product?.portion_size);
    const amountInServings = Number.isFinite(portionSize) && portionSize > 0
      ? amount / portionSize
      : amount;
    const signedAmount = direction === "increase" ? amountInServings : -amountInServings;
    const { data, error } = await state.supabase.rpc("adjust_product_stock_by_code", {
      p_code: code,
      p_amount: signedAmount,
    });
    if (error) {
      showToast(error.message || "Bestand konnte nicht angepasst werden.", "error");
      return;
    }
    await loadSharedData();
    const updatedProduct = state.products.find((item) => String(item.code) === code) || product;
    const updatedPortionSize = Number(updatedProduct?.portion_size);
    const hasGramPortion = Number.isFinite(updatedPortionSize) && updatedPortionSize > 0;
    const newQuantity = hasGramPortion ? Number(data) * updatedPortionSize : Number(data);
    const unit = hasGramPortion ? "g" : "Portionen";
    showToast(`Bestand für ${code} angepasst. Neuer Bestand: ${formatNumber(newQuantity, 3)} ${unit}.`);
    form.elements.amount.value = "";
  });
  $("#stock-adjustment-form").elements.code.addEventListener("input", updateStockAdjustmentUnit);
  $("#open-stock-adjustment-scanner").addEventListener("click", () => startBarcodeScanner("stock-adjustment"));
  $("#delete-product").addEventListener("click", async () => {
    const product = state.products.find((item) => Number(item.id) === Number(state.selectedProductId));
    if (!product || !window.confirm(`„${product.name}“ wirklich aus dem gemeinsamen Bestand löschen?`)) return;
    const { error } = await state.supabase.from("products").delete().eq("id", product.id);
    if (error) showToast(error.message, "error");
    else {
      state.cart.delete(Number(product.id));
      state.selectedProductId = null;
      await loadSharedData();
      showToast("Produkt wurde gelöscht.");
    }
  });
  $("#zero-stock-toggle").addEventListener("change", (event) => {
    if (!event.currentTarget.checked) {
      state.showZeroStock = false;
      renderProducts();
      return;
    }
    const expected = state.config?.zeroStockAccessCode || "";
    if (!expected) {
      event.currentTarget.checked = false;
      showToast("Der Bestands-Code ist in config.js noch nicht eingerichtet.", "error");
      return;
    }
    const entered = window.prompt("Code eingeben, um Produkte mit Bestand 0 einzublenden:");
    if (entered !== expected) {
      event.currentTarget.checked = false;
      showToast("Der Code ist falsch.", "error");
      return;
    }
    state.showZeroStock = true;
    renderProducts();
  });
  $("#settings-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const carbs = numberFromInput(data.get("carbs_per_hour"));
    const foundation = numberFromInput(data.get("foundation_factor"));
    const intensive = numberFromInput(data.get("intensive_factor"));
    if ([carbs, foundation, intensive].some((value) => !Number.isFinite(value) || value <= 0)) {
      showToast("Alle Einstellungswerte müssen positive Zahlen sein.", "error");
      return;
    }
    const updated = { id: 1, carbs_per_hour: carbs, intensity_factors: { Grundlage: foundation, Intensiv: intensive }, updated_at: new Date().toISOString() };
    const { error } = await state.supabase.from("app_settings").upsert(updated, { onConflict: "id" });
    if (error) showToast(error.message, "error");
    else {
      state.settings = updated;
      renderAll();
      $("#settings-status").textContent = "Gespeichert. Die neuen Werte gelten ab der nächsten Berechnung für alle Nutzer.";
      showToast("Gemeinsame Einstellungen gespeichert.");
    }
  });
  $("#open-scanner").addEventListener("click", () => startBarcodeScanner("product"));
  $("#close-scanner").addEventListener("click", () => { stopBarcodeScanner(); $("#scanner-dialog").close(); });
  $("#scanner-dialog").addEventListener("close", stopBarcodeScanner);
  document.addEventListener("visibilitychange", () => { if (!document.hidden && state.user) loadSharedData(); });
}

setupEvents();
renderProductTypeFields();
initializeBackend(getBackendConfig());
