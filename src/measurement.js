import { r2 } from "./calc.js";
import { invoiceCsvText, invoiceUnit } from "./invoice.js";

const labelKey = value => String(value ?? "").normalize("NFKC").trim().replace(/^'(?=[=+@-])/, "")
  .toLocaleLowerCase("ru").replaceAll("ё", "е").replace(/\s+/g, " ");

function scanHeader(cells) {
  const headers = cells.map(cell => labelKey(cell).replace(/[.,()]/g, " ").replace(/\s+/g, " ").trim());
  const flavor = headers.findIndex(header => /^(аромат|вкус|товар|наименование|название)$/u.test(header));
  const brand = headers.findIndex(header => /^(бренд|марка|производитель)$/u.test(header));
  const amount = headers.findIndex(header => /^(?:(?:фактический )?остаток|осталось|факт|вес остатка)(?: (?:г|гр|грамм(?:ы|ов)?|кг|g|kg))?$/u.test(header));
  return flavor < 0 || amount < 0 ? null : { flavor, brand, amount, unit: invoiceUnit(headers[amount]) };
}

function measurement(value) {
  const source = String(value ?? "").trim().replace(/\s/g, "").replace(",", ".");
  return /^(?:\d+(?:\.\d*)?|\.\d+)$/.test(source) ? Number(source) : NaN;
}

export function stockMeasurementCsv(rows) {
  return "\uFEFF" + ["Аромат;Бренд;Осталось г", ...rows.map(row =>
    [row.name, row.brand, String(row.endValue ?? "").replace(".", ",")].map(invoiceCsvText).join(";"))].join("\n");
}

export function previewMeasurements(grid, inventory) {
  const headerRow = grid.findIndex(row => scanHeader(row));
  if (headerRow < 0) return { error: "В таблице нужны колонки «Аромат» и «Осталось г». Для одноимённых вкусов добавьте «Бренд»." };
  const { flavor, brand, amount, unit } = scanHeader(grid[headerRow]);
  const scale = unit === "kg" ? 1000 : 1;
  const byName = new Map();
  for (const row of inventory) {
    const key = labelKey(row.name);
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
    const savedBrand = labelKey(cells[brand]);
    const candidates = (byName.get(labelKey(name)) ?? []).filter(row => !savedBrand || labelKey(row.brand) === savedBrand);
    const line = index + 1;
    if (candidates.length !== 1) {
      problems.push({ line, name, reason: candidates.length > 1 ? "brand" : "unknown" });
      continue;
    }
    const [row] = candidates;
    const grams = scale * measurement(raw);
    matched.push({ line, name, row, grams });
    copies.set(row.key, (copies.get(row.key) ?? 0) + 1);
  }

  const changes = [];
  let unchanged = 0;
  for (const { line, name, row, grams } of matched) {
    if (copies.get(row.key) > 1) problems.push({ line, name, reason: "duplicate" });
    else if (!Number.isFinite(grams) || !Number.isFinite(r2(grams))) problems.push({ line, name, reason: "weight" });
    else if (row.startG < 0 || r2(grams) > r2(row.baseG)) problems.push({ line, name, reason: "exceeds" });
    else if (row.counted && r2(row.endG) === r2(grams)) unchanged++;
    else changes.push({ row, quantities: { end: String(r2(grams)) } });
  }
  return { changes, unchanged, problems: problems.sort((left, right) => left.line - right.line) };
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
