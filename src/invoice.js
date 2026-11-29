import { r2 } from "./calc.js";

export const MAX_INVOICE_ITEMS = 1000;

export async function invoiceFingerprint(buffer) {
  try {
    const digest = await globalThis.crypto?.subtle?.digest("SHA-256", buffer);
    return digest ? Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("") : "";
  } catch {
    return "";
  }
}

export function invoiceCsvText(value) {
  const text = String(value ?? "");
  const cell = /^[ \t\r\n]*[=+@-]|^[\t\r\n]/.test(text) ? "'" + text : text;
  return /[;"\r\n]/.test(cell) ? `"${cell.replace(/"/g, '""')}"` : cell;
}

export function decodeInvoiceCsv(buffer) {
  const bytes = new Uint8Array(buffer);
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder("utf-16le").decode(bytes);
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder("utf-16be").decode(bytes);
  try { return new TextDecoder("utf-8", { fatal: true }).decode(bytes); }
  catch { return new TextDecoder("windows-1251").decode(bytes); }
}

export async function readSpreadsheet(buffer, name) {
  const XLSX = await import("xlsx");
  const workbook = /\.csv$/i.test(name)
    ? XLSX.read(decodeInvoiceCsv(buffer), { type: "string", raw: true })
    : XLSX.read(buffer, { type: "array" });
  const sheet = workbook.Sheets[workbook.SheetNames[0]];
  return sheet ? XLSX.utils.sheet_to_json(sheet, { header: 1, blankrows: false, defval: "" }) : [];
}

const plain = value => String(value ?? "").trim().toLowerCase().replace(/ё/g, "е");

const isSummary = value => /^(?:итого|всего|ндс|в том числе ндс|доставка)(?:$|[:\s])/i.test(value);

const isKg = value => /(?:^|[^а-яa-z])(?:кг|kg)(?:[^а-яa-z]|$)/i.test(value);
const isPacks = value => /(?:^|[^а-яa-z])(?:шт|pcs|упак)(?:[^а-яa-z]|$)|пачк|упаковк/i.test(value);
const hasExplicitMass = value => isKg(value) || /(?:^|[^а-яa-z])(?:г|гр|g)(?:[^а-яa-z]|$)|грамм/i.test(value);

function findColumn(headers, patterns) {
  for (const pattern of patterns) {
    const index = headers.findIndex(value => pattern.test(plain(value)));
    if (index >= 0) return String(index);
  }
  return "";
}

export function invoiceUnit(header) {
  if (isKg(plain(header))) return "kg";
  if (isPacks(plain(header))) return "pcs";
  return "g";
}

export function invoicePriceMode(header) {
  return /цена|unit price|price per/i.test(plain(header)) ? "unit" : "total";
}

export function inferInvoiceColumns(headers, samples = []) {
  const colName = findColumn(headers, [/наименован|названи|аромат|^name$/, /^товар$|^продукци|^product/]);
  const colQty = findColumn(headers, [/^вес|^масса|нетто/, /кол-во|количеств|qty|^кол[.\s]/]);
  const colBrand = findColumn(headers, [/бренд|производител|^brand$|^марка$/]);
  const colTotal = findColumn(headers, [/^(?:сумма|итого|стоимость)(?!\s+ндс)|line total|^total(?:\s|$)/]);
  const colSum = colTotal || findColumn(headers, [/цена|unit price|^price$/]);
  const qtyHeader = plain(headers[colQty]);
  let unit = invoiceUnit(qtyHeader);
  if (unit === "g" && !hasExplicitMass(qtyHeader) && /кол-во|количеств|qty/i.test(qtyHeader) && colName && colQty) {
    const rows = samples.slice(0, 25).filter(row => numeric(row[colQty]) > 0);
    if (rows.length && rows.every(row => {
      const qty = numeric(row[colQty]);
      const grams = packWeight(String(row[colName] || ""));
      return Number.isInteger(qty) && qty <= 60 && qty < grams;
    })) unit = "pcs";
  }
  return { colName, colQty, colBrand, colSum,
    unit, priceMode: colTotal ? "total" : invoicePriceMode(headers[colSum]), packG: "" };
}

function numeric(value) {
  if (Number.isFinite(value)) return value;
  const raw = String(value ?? "").replace(/\s/g, "").replace(/(?:₽|руб\.?)$/i, "").replace(",", ".");
  return /^(?:\d+(?:\.\d*)?|\.\d+)$/.test(raw) ? Number(raw) : NaN;
}

function packWeight(name) {
  const parts = [...name.matchAll(/(?:^|[^\p{L}\p{N}])(\d+(?:[.,]\d+)?)\s*(кг|kg|грамм(?:ов|а)?|гр?\.?|g)(?![\p{L}\p{N}])/giu)];
  const match = parts[parts.length - 1];
  return match ? numeric(match[1]) * (isKg(match[2]) ? 1000 : 1) : 0;
}

export function previewInvoice(mapping, makeId) {
  const { grid, headerRow, colName, colQty, colSum, colBrand, unit, packG, priceMode } = mapping;
  const selected = [colName, colQty, colSum, ...(colBrand ? [colBrand] : [])];
  if (!selected.every(column => /^\d+$/.test(column)) || new Set(selected).size !== selected.length) {
    return { error: "Выберите разные колонки для названия, количества, суммы и бренда." };
  }
  const items = [];
  let skipped = 0;
  let missingPackWeight = 0;
  for (const row of grid.slice(headerRow + 1)) {
    const name = String(row[colName] ?? "").trim();
    if (!name || isSummary(name)) continue;
    const qty = numeric(row[colQty]);
    const linePrice = numeric(row[colSum]);
    if (!(qty > 0 && linePrice > 0)) { skipped++; continue; }
    const pack = unit === "pcs" ? packWeight(name) || numeric(packG) : null;
    const grams = unit === "kg" ? qty * 1000 : unit === "pcs" ? qty * pack : qty;
    const sum = priceMode === "unit" ? linePrice * qty : linePrice;
    if (!(r2(grams) > 0)) {
      skipped++;
      if (unit === "pcs" && !Number.isFinite(grams)) missingPackWeight++;
      continue;
    }
    if (!(r2(sum) > 0)) { skipped++; continue; }
    const brand = colBrand ? String(row[colBrand] ?? "").trim() : "";
    items.push({ id: makeId(), name, brand, grams: String(r2(grams)), price: String(r2(sum)),
      ...(pack > 0 ? { packG: String(pack) } : {}) });
    if (items.length > MAX_INVOICE_ITEMS) return { error: `В одной накладной поддерживается до ${MAX_INVOICE_ITEMS} позиций. Разделите таблицу на части.` };
  }
  return { items, skipped, missingPackWeight };
}
