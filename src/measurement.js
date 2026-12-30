import { nonnegativeDecimal, r2 } from "./calc.js";
import { hasExplicitMass, invoiceCsvText, invoiceUnit, invoiceUnitHeader, rowUnit } from "./invoice.js";

export const inventoryLabelKey = value => String(value ?? "").normalize("NFKC").trim().replace(/^'(?=[=+@-])/, "")
  .toLocaleLowerCase("ru").replaceAll("ё", "е").replace(/\s+/g, " ");

export const inventoryHeaderKey = cell => inventoryLabelKey(cell).replace(/[.,()]/g, " ").replace(/\s+/g, " ").trim();

// A named mass column has its own unit. Bare stock headers use the row's unit
// when supplied, or grams for legacy files without a unit column.
export function stockMassColumns(headers, amount) {
  const units = hasExplicitMass(headers[amount]) ? []
    : headers.flatMap((header, i) => invoiceUnitHeader.test(header) ? [i] : []);
  if (units.length > 1) return { error: "В таблице несколько колонок единиц. Оставьте одну или укажите г или кг в заголовке веса." };
  return { unit: invoiceUnit(headers[amount]), unitColumn: units[0] ?? -1 };
}

export function stockGrams(cells, columns) {
  const unit = columns.unitColumn < 0 ? columns.unit : rowUnit(cells[columns.unitColumn]);
  if (unit !== "g" && unit !== "kg") return null;
  const grams = (nonnegativeDecimal(cells[columns.amount]) ?? NaN) * (unit === "kg" ? 1000 : 1);
  return Number.isFinite(grams) ? r2(grams) : NaN;
}

function scanHeader(cells) {
  const headers = cells.map(inventoryHeaderKey);
  const flavor = headers.findIndex(header => /^(аромат|вкус|товар|наименование|название)$/u.test(header));
  const brand = headers.findIndex(header => /^(бренд|марка|производитель)$/u.test(header));
  const isAmount = header => /^(?:(?:фактический )?остаток|осталось|факт|вес остатка)(?: (?:г|гр|грамм(?:ы|ов)?|кг|g|kg))?$/u.test(header);
  const amount = headers.findIndex(isAmount);
  if (flavor < 0 || amount < 0) return null;
  if (headers.some((header, index) => index > amount && isAmount(header))) {
    return { error: "В таблице несколько замеров. Оставьте один столбец фактического остатка, например «Осталось г»." };
  }
  return { flavor, brand, amount, ...stockMassColumns(headers, amount) };
}

export function stockMeasurementCsv(rows) {
  return "\uFEFF" + ["Аромат;Бренд;Осталось г", ...rows.map(row => {
    const value = row.counted && !row.invalidEnd ? row.endG : row.endValue;
    return [row.name, row.brand, String(value ?? "").replace(".", ",")].map(invoiceCsvText).join(";");
  })].join("\n");
}

export function previewMeasurements(grid, inventory, edited) {
  const headerRow = grid.findIndex(row => scanHeader(row));
  if (headerRow < 0) return { error: "В таблице нужны колонки «Аромат» и «Осталось г». Для одноимённых вкусов добавьте «Бренд»." };
  const header = scanHeader(grid[headerRow]);
  if (header.error) return header;
  const { flavor, brand, amount } = header;
  const byName = new Map();
  for (const row of inventory) {
    const key = inventoryLabelKey(row.name);
    const matches = byName.get(key) ?? [];
    matches.push(row);
    byName.set(key, matches);
  }
  const matched = [];
  const copies = new Map();
  const problems = [];
  for (let index = headerRow + 1; index < grid.length; index++) {
    const cells = grid[index];
    const name = String(cells[flavor] ?? "").trim();
    const raw = cells[amount];
    if (!name || String(raw ?? "").trim() === "") continue;
    const savedBrand = inventoryLabelKey(cells[brand]);
    const candidates = (byName.get(inventoryLabelKey(name)) ?? []).filter(row => !savedBrand || inventoryLabelKey(row.brand) === savedBrand);
    const line = index + 1;
    if (candidates.length !== 1) {
      problems.push({ line, name, reason: candidates.length > 1 ? "brand" : "unknown" });
      continue;
    }
    const [row] = candidates;
    const grams = stockGrams(cells, header);
    matched.push({ line, name, row, grams });
    copies.set(row.key, (copies.get(row.key) ?? 0) + 1);
  }

  const changes = [];
  const kept = [];
  let unchanged = 0;
  for (const { line, name, row, grams } of matched) {
    if (copies.get(row.key) > 1) problems.push({ line, name, reason: "duplicate" });
    else if (grams === null) problems.push({ line, name, reason: "unit" });
    else if (!Number.isFinite(grams)) problems.push({ line, name, reason: "weight" });
    else if (row.invalidStart || row.startG < 0) problems.push({ line, name, reason: "start" });
    else if (grams > r2(row.baseG)) problems.push({ line, name, reason: "exceeds" });
    else if (row.counted && !row.invalidEnd && r2(row.endG) === grams) unchanged++;
    else if (edited?.has(row.key)) kept.push(row.label);
    // Manual opening weights may have more precision than the import format.
    else if (grams > row.baseG) problems.push({ line, name, reason: "precision" });
    else changes.push({ row, quantities: { end: String(grams) } });
  }
  return { changes, unchanged, problems: problems.sort((left, right) => left.line - right.line),
    ...(kept.length ? { kept } : {}),
    ...(header.unitColumn >= 0 ? { byUnit: true } : {}) };
}

export function updateMeasurements(state, changes) {
  const inventory = new Map(Object.entries(state.inv));
  const prices = new Map(Object.entries(state.prices));
  for (const { row, quantities, openingPrice } of changes) {
    inventory.set(row.key, { ...inventory.get(row.inventoryKey), ...inventory.get(row.key), ...quantities });
    const price = openingPrice ?? prices.get(row.key) ?? prices.get(row.inventoryKey);
    if (price !== undefined) prices.set(row.key, price);
    if (row.key !== row.inventoryKey) {
      inventory.delete(row.inventoryKey);
      prices.delete(row.inventoryKey);
    }
  }
  return { ...state, inv: Object.fromEntries(inventory), prices: Object.fromEntries(prices) };
}
