export const CARBS_PER_GRAM_PRECISION = 1_000_000;

export const PRODUCT_TYPES = {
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
  Gummibärchen: {
    category: "Snacks",
    fields: [
      { name: "weight", label: "Gewicht der Packung (g)" },
      { name: "serving_size", label: "Portionsgröße (g)" },
      { name: "carbs_per_100g", label: "g KH / 100 g" },
    ],
  },
  Zählbares: {
    category: "Snacks",
    fields: [
      { name: "pack_count", label: "Anzahl Packungen", whole: true },
      { name: "pieces_per_pack", label: "Teile pro Packung", whole: true },
      { name: "pack_weight", label: "Packungsgewicht (g)" },
      { name: "carbs_per_100g", label: "g KH / 100 g" },
    ],
  },
};

export function numberFromInput(value) {
  const normalized = String(value ?? "").trim().replace(",", ".");
  return normalized ? Number(normalized) : NaN;
}

export function canSplitProduct(product) {
  return Number(product.portion_size) > 0;
}

export function availableProductStock(product, selectedServings = 0) {
  return Number(product.quantity) - selectedServings;
}

export function suggestProduct(product, remainingGrams, selectedServings = 0) {
  if (remainingGrams == null) {
    throw new Error("Berechne zuerst den Kohlenhydratbedarf oder lege ein manuelles Ziel fest.");
  }
  if (remainingGrams <= 1e-8) throw new Error("Das Kohlenhydratziel ist bereits erreicht.");

  const available = availableProductStock(product, selectedServings);
  if (available <= 1e-8) throw new Error(`Von ${product.name} ist kein Vorrat mehr verfügbar.`);

  const carbohydratesPerServing = Number(product.carbohydrates);
  const canSplit = canSplitProduct(product);
  let servings;

  if (!canSplit && available < 1) {
    servings = available;
  } else if (remainingGrams >= carbohydratesPerServing) {
    servings = Math.min(1, available);
  } else if (canSplit) {
    servings = Math.min(
      Math.floor((remainingGrams / carbohydratesPerServing) * CARBS_PER_GRAM_PRECISION) / CARBS_PER_GRAM_PRECISION,
      available,
    );
  } else {
    throw new Error("Der Restbedarf ist kleiner als eine Einheit. Dieser Produkttyp kann nicht geteilt werden.");
  }

  if (servings <= 0) throw new Error("Die passende Teilportion ist zu klein.");
  const carbohydrates = servings * carbohydratesPerServing;
  if (carbohydrates > remainingGrams + 1e-7) {
    throw new Error("Diese Menge würde das Kohlenhydratziel überschreiten.");
  }

  return {
    servings,
    carbohydrates,
    amount: canSplit ? servings * Number(product.portion_size) : null,
  };
}

function parsePositive(values, fieldName, label) {
  const value = numberFromInput(values.get(fieldName));
  if (!Number.isFinite(value) || value <= 0) throw new Error(`${label} muss eine positive Zahl sein.`);
  return value;
}

function parseWholePositive(values, fieldName, label) {
  const value = parsePositive(values, fieldName, label);
  if (!Number.isInteger(value)) throw new Error(`${label} muss eine ganze Zahl sein.`);
  return value;
}

function roundToStoragePrecision(value) {
  return Math.round((value + Number.EPSILON) * 1000) / 1000;
}

export function productFromForm(values) {
  const name = String(values.get("name") || "").trim();
  const code = String(values.get("code") || "").trim();
  const type = String(values.get("product_type") || "");
  const definition = PRODUCT_TYPES[type];
  if (!name || !code || !definition) {
    throw new Error("Bitte Name, Kennnummer und eine gültige Produktart angeben.");
  }

  const carbsPer100g = parsePositive(values, "carbs_per_100g", "g KH / 100 g");
  let quantity;
  let carbohydrates;
  let portionSize;

  if (type === "Pulver" || type === "Gummibärchen") {
    const weight = parsePositive(values, "weight", "Packungsgewicht");
    const servingSize = parsePositive(values, "serving_size", "Portionsgröße");
    if (servingSize > weight) throw new Error("Die Portionsgröße darf nicht größer als das Packungsgewicht sein.");
    quantity = Math.round((weight / servingSize + Number.EPSILON) * CARBS_PER_GRAM_PRECISION) / CARBS_PER_GRAM_PRECISION;
    portionSize = roundToStoragePrecision(servingSize);
    carbohydrates = roundToStoragePrecision(servingSize * carbsPer100g / 100);
  } else if (type === "Gel" || type === "Riegel") {
    const label = type === "Gel" ? "Gel" : "Riegel";
    quantity = parseWholePositive(values, "count", `Anzahl ${label}`);
    const unitWeight = parsePositive(values, "unit_weight", `Gewicht pro ${label}`);
    portionSize = null;
    carbohydrates = roundToStoragePrecision(unitWeight * carbsPer100g / 100);
  } else {
    const packCount = parseWholePositive(values, "pack_count", "Anzahl Packungen");
    const piecesPerPack = parseWholePositive(values, "pieces_per_pack", "Teile pro Packung");
    const packWeight = parsePositive(values, "pack_weight", "Packungsgewicht");
    quantity = packCount * piecesPerPack;
    portionSize = null;
    carbohydrates = roundToStoragePrecision((packWeight / piecesPerPack) * carbsPer100g / 100);
  }

  if (!Number.isFinite(quantity) || quantity <= 0 || !Number.isFinite(carbohydrates) || carbohydrates <= 0) {
    throw new Error("Aus den Angaben ergibt sich kein gültiger Vorrat oder Kohlenhydratwert. Werte prüfen und erneut eingeben.");
  }

  return { name, code, category: definition.category, quantity, carbohydrates, portion_size: portionSize };
}

export function stockChangeInServings(amount, product) {
  const portionSize = Number(product?.portion_size);
  return Number.isFinite(portionSize) && portionSize > 0 ? amount / portionSize : amount;
}
