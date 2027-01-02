import { groupedDecimal, n, r2, readWholeCount } from "./calc.js";
import { readSimpleCsv } from "./invoice-csv.js";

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

export async function readSpreadsheet(buffer, name, options) {
  const csv = /\.csv$/i.test(name) ? decodeInvoiceCsv(buffer) : null;
  if (csv !== null) {
    const table = readSimpleCsv(csv, options);
    if (table) return table;
  }
  const XLSX = await import("xlsx");
  const workbook = csv !== null
    ? XLSX.read(csv, { type: "string", raw: true })
    : XLSX.read(buffer, { type: "array" });
  const visible = workbook.SheetNames.filter((title, index) =>
    !workbook.Workbook?.Sheets?.[index]?.Hidden && Object.hasOwn(workbook.Sheets, title));
  const menuSales = options?.menuSales && csv === null;
  // Keep the original file fingerprint for duplicate checks. Only the visible
  // sheets are offered, and only the selected sheet is expanded into rows.
  if (options?.pickSheet && csv === null && (workbook.SheetNames.length > 1 || !visible.length)) {
    return { sheets: visible.map(title => sheetChoice(XLSX, title, workbook.Sheets[title], menuSales)) };
  }
  return visible.length ? sheetRows(XLSX, workbook.Sheets[visible[0]], menuSales) : [];
}

function sheetChoice(XLSX, name, sheet, menuSales) {
  return { name, read: () => sheetRows(XLSX, sheet, menuSales) };
}

function sheetRows(XLSX, sheet, menuSales) {
  // Keep a displayed 001 distinct from 1 without using formatted (possibly
  // rounded) quantities. Work only on our local, transient sales workbook.
  if (sheet && menuSales) {
    for (const cell of Object.values(sheet)) {
      if (cell?.t === "n" && /^0\d+$/.test(cell.w) && Number.isSafeInteger(cell.v) && Number(cell.w) === cell.v) cell.v = cell.w;
    }
  }
  return sheet ? XLSX.utils.sheet_to_json(sheet, { header: 1, blankrows: false, defval: "" }) : [];
}

const plain = value => String(value ?? "").trim().toLowerCase().replace(/ё/g, "е");

const isSummary = value => /^(?:итого|всего|ндс|в том числе ндс|доставка)(?:$|[:\s])/i.test(value);

const isKg = value => /(?:^|[^а-яa-z])(?:кг|kg)(?:[^а-яa-z]|$)/i.test(value);
const isPacks = value => /(?:^|[^а-яa-z])(?:шт|pcs|упак)(?:[^а-яa-z]|$)|пачк|упаковк/i.test(value);
export const hasExplicitMass = value => isKg(value) || /(?:^|[^а-яa-z])(?:г|гр|g)(?:[^а-яa-z]|$)|грамм/i.test(value);
const countHeader = /кол-во|количеств|qty|^кол[.\s]/;
const massHeader = /^вес|^масса|нетто/;

// A supplier may print both the mass of one pack and the total mass delivered.
// Only identify per-pack columns by explicit labels; keep plain scales as totals.
function isPackMass(header) {
  const label = plain(header).replace(/[.,()\s]+/g, " ").trim();
  return /^(?:фасовка|(?:вес|масса)(?: нетто)? (?:1 ?|одной )?(?:пачки|ед|единицы|уп|упак|упаковки|шт|штуки))(?: (?:кг|kg|г|гр|грамм|g))?$/u.test(label)
    || /^(?:(?:вес|масса) )?(?:кг|kg|г|гр|g)\s*\/\s*(?:уп|упак|шт|пачку|pcs)$/u.test(label);
}

export const invoicePackUnit = header => isKg(plain(header)) ? "kg" : "g";

function findColumn(headers, patterns) {
  for (const pattern of patterns) {
    const index = headers.findIndex(value => pattern.test(plain(value)));
    if (index >= 0) return String(index);
  }
  return "";
}

export function invoiceUnit(header, hasPacks = false, colUnit = "") {
  const label = plain(header);
  if (isKg(label)) return "kg";
  if (isPacks(label)) return "pcs";
  if (countHeader.test(label) && !hasExplicitMass(label)) {
    if (colUnit) return "row";
    if (hasPacks) return "pcs";
  }
  return "g";
}

export const invoiceUnitHeader = /^(?:(?:ед\.?|единиц[аы])(?:\s*изм(?:ерения)?\.?)?|unit|uom)$/;

// A supplier can mix loose stock and packaged goods in the same quantity column.
export function rowUnit(cell, allowPortions = false) {
  const label = plain(cell).replace(/\.$/, "");
  if (allowPortions && /^(?:порц|порци[яий]|portions?)$/u.test(label)) return "portion";
  if (/^(?:кг|kg|килограмм(?:а|ов)?)$/.test(label)) return "kg";
  if (/^(?:гр?|g|грамм(?:а|ов)?)$/.test(label)) return "g";
  if (/^(?:шт|штук[аи]?|pcs?|уп|упак|упаковк[аи]|пачк[аи])$/.test(label)) return "pcs";
  return null;
}

export function invoiceUsesPacks(mapping) {
  return mapping.unit === "pcs" || (mapping.unit === "row" &&
    mapping.grid.some((row, i) => i > mapping.headerRow && rowUnit(row[mapping.colUnit]) === "pcs"));
}

export function invoiceUsesPortions(mapping) {
  return !!mapping.table && (mapping.unit === "portion" || (mapping.unit === "row" &&
    mapping.grid.some((row, i) => i > mapping.headerRow && rowUnit(row[mapping.colUnit], true) === "portion")));
}

const priceHeader = /цена|unit price|^price(?:$|[\s,/])|^(?:₽|руб\.?) *(?:\/|за )/;
const totalHeader = /^(?:сумма|итого|стоимость)(?!\s+ндс)|line total|^total(?:\s|$)/;
const payableHeader = /^(?:(?:сумма|итого|стоимость|всего)\s+)?к оплате(?:$|[\s,./])/;
const discountHeader = /(?:^|[^а-я])скид(?:к|ок)/;
const netHeader = /(?:^|[^а-я])(?:со|после|с уч(?:етом|\.)|за вычетом)\s+скид(?:к|ок)/;
const discountAmount = /^(?:(?:сумма|размер|итого|всего|стоимость|процент|%)\s+)?(?:(?:ручн|автоматическ|дополнительн)[а-я]*\s+)?скид(?:к|ок)/;

export function invoicePriceBasis(header) {
  const label = plain(header).replace(/\s+/g, " ");
  const cost = /^стоимость(?:$|[\s,./(])/.test(label);
  if (!cost && (!priceHeader.test(label) || totalHeader.test(label))) return { mode: "total" };
  // The quoted quantity (e.g. ₽/50 г) is independent of pack size. Read
  // the entire number so a range or malformed group never becomes a rate.
  const rates = label.matchAll(/(?:\/|(?:^|[^\p{L}\d])(?:за|per|или) )([\d., +−–—хx×*-]*)(кг|kg|килограмм(?:а|ов)?|гр?|грамм(?:ов|а)?|g|шт|штук[уи]?|pcs?|упак(?:овку|овки|овок)?|пачку|пачки|пачек)(?![\p{L}\d])/gu);
  let basis;
  for (const match of rates) {
    const [rate, value, unit] = match;
    // A slash between numbers (50/100 г) is not a standalone quote.
    if (rate.startsWith("/") && /\d ?$/.test(label.slice(Math.max(0, match.index - 2), match.index))) return { mode: "check" };
    const raw = value.trim() || "1";
    const mass = /^[кkгg]/.test(unit);
    const quantity = mass ? packGrams(raw, /^[кk]/.test(unit) ? "kg" : "g") : readWholeCount(raw);
    if (!Number.isFinite(quantity) || quantity <= 0) return { mode: "check" };
    const mode = mass ? ({ 1: "g", 100: "100g", 1000: "kg" }[quantity] || "mass")
      : quantity === 1 ? "pcs" : "batch";
    if (basis && (basis.mode !== mode || basis.quantity !== quantity)) return { mode: "check" };
    basis = { mode, quantity };
  }
  if (basis) return basis;
  // «Стоимость» is a line amount unless the supplier explicitly names a unit.
  if (cost && !/ (?:за )?(?:1 )?(?:ед|единицы|единицу)(?=$|[\s,./(])/.test(label)) return { mode: "total" };
  return { mode: "unit" };
}

export const invoicePriceMode = header => invoicePriceBasis(header).mode;
const pricedByPack = mode => mode === "pcs" || mode === "batch";

export function inferInvoiceColumns(headers, samples = [], selectedAmount) {
  const colName = findColumn(headers, [/наименован|названи|аромат|^name$/, /^товар$|^продукци|^product/]);
  const packs = [];
  const quantities = headers.map((header, i) => {
    if (!isPackMass(header)) return header;
    packs.push(String(i));
    return "";
  });
  // Empty selects name/manual fallback. Two possible columns require an explicit choice.
  const colPack = packs.length > 1 ? null : packs[0] ?? "";
  const colBrand = findColumn(headers, [/бренд|производител|^brand$|^марка$/]);
  // Keep the supplier's line total to the cent. Never subtract a discount again
  // or infer a net unit price from a gross price and an adjustment column.
  const labels = headers.map(header => plain(header).replace(/\s+/g, " "));
  const hasDiscount = labels.some(label => discountHeader.test(label));
  const modes = labels.map(invoicePriceMode);
  const net = labels.map((label, i) => modes[i] === "total" && netHeader.test(label) ? label : "");
  const regular = labels.map((label, i) => modes[i] === "total" && !discountHeader.test(label) ? label : "");
  const colTotal = findColumn(regular, [payableHeader])
    || findColumn(net, [payableHeader, totalHeader]) || findColumn(regular, [totalHeader]);
  const price = modes.findIndex((mode, i) => mode !== "total" && (!hasDiscount || netHeader.test(labels[i])));
  const colSum = selectedAmount ?? (colTotal || (price < 0 ? "" : String(price)));
  const priceMode = modes[colSum] ?? "total";
  const colUnit = findColumn(headers, [invoiceUnitHeader]);
  // A generic unit price follows the sales quantity (e.g. 0.125 kg or 2 packs).
  // The separate total mass in grams is not a multiplier for that price.
  const count = findColumn(quantities, [countHeader]);
  const mass = findColumn(quantities, [massHeader]);
  const countHasUnit = colUnit || packs.length || isPacks(headers[count]) || hasExplicitMass(headers[count]);
  const colQty = pricedByPack(priceMode) || (priceMode === "unit" && countHasUnit) ? count || mass : mass || count;
  const qtyHeader = plain(headers[colQty]);
  let unit = invoiceUnit(qtyHeader, packs.length > 0 || pricedByPack(priceMode), colUnit);
  if (unit === "g" && !hasExplicitMass(qtyHeader) && /кол-во|количеств|qty/i.test(qtyHeader) && colName && colQty) {
    const rows = samples.slice(0, 25).filter(row => numeric(row[colQty]) > 0);
    if (rows.length && rows.every(row => {
      const qty = numeric(row[colQty]);
      const grams = packWeight(String(row[colName] || ""));
      return Number.isInteger(qty) && qty <= 60 && qty < grams;
    })) unit = "pcs";
  }
  return { colName, colQty, colBrand, colSum, colUnit, hasDiscount,
    unit, priceMode, packG: "",
    colPack, packUnit: invoicePackUnit(headers[colPack]) };
}

function numeric(value) {
  if (Number.isFinite(value)) return value;
  const raw = String(value ?? "").replace(/\s/g, "").replace(/(?:₽|руб\.?)$/i, "").replace(",", ".");
  return /^(?:\d+(?:\.\d*)?|\.\d+)$/.test(raw) ? Number(raw) : NaN;
}

// Numeric XLSX cells keep their sign. CSV also uses a trailing minus or
// accounting parentheses. Detect these before a row can be skipped.
function negativeValue(value) {
  if (typeof value === "number") return value < 0;
  const text = String(value ?? "");
  if (!/[-−–(]/.test(text)) return false;
  const raw = text.replace(/\s/g, "").replace(/(?:₽|руб\.?|кг|гр?\.?|шт\.?|kg|g|pcs)(?=\)?$)/i, "");
  const unsigned = raw.replace(/^[-−–]|[-−–]$/, "");
  if (raw !== unsigned) return numeric(unsigned) > 0;
  return raw.startsWith("(") && raw.endsWith(")") && numeric(raw.slice(1, -1)) > 0;
}

const returnColumn = /^(?:(?:вес|масса|количество|кол-во|сумма|стоимость|цена) )?(?:возврат(?:а|ы|ов)?|сторно)(?:$|[\s,./(])/;
const operationHeader = /^(?:(?:(?:хоз\.?|хозяйственная) )?операция|документ|(?:тип|вид) (?:операции|документа|движения)|operation|transaction type)$/;
const returnOperation = /^(?:возврат|возвратная накладная|сторно|сторнирование|return|refund|reversal)(?:$|[^\p{L}])/u;
const returnFlag = /^(?:возврат|признак возврата|сторно)$/;

function packWeight(name) {
  const parts = [...name.matchAll(/(?:^|[^\p{L}\p{N}])(\d+(?:[.,]\d+)?)\s*(кг|kg|грамм(?:ов|а)?|гр?\.?|g)(?![\p{L}\p{N}])/giu)];
  const match = parts[parts.length - 1];
  return match ? packGrams(match[1] + match[2]) : 0;
}

function packGrams(cell, unit) {
  const match = /^((?:\d+|\d{1,3}(?:[ \u00a0\u202f]\d{3})+)(?:[.,]\d+)?|[.,]\d+)\s*(кг|kg|грамм(?:ов|а)?|гр?\.?|g)?$/iu.exec(String(cell ?? "").trim());
  if (!match) return NaN;
  const kg = match[2] ? isKg(match[2]) : unit === "kg";
  return Number(match[1].replace(/\s/g, "").replace(",", ".") + (kg ? "e3" : ""));
}

export function previewInvoice(mapping, makeId, inspectLine) {
  const { grid, headerRow, colName, colQty, colSum, colBrand, colUnit, packG, priceMode } = mapping;
  const perRow = mapping.unit === "row";
  const needsPacks = invoiceUsesPacks(mapping);
  const needsPortions = invoiceUsesPortions(mapping);
  if (needsPacks && mapping.colPack === null) return { error: "Выберите колонку с фасовкой или вес из названия." };
  const labels = (mapping.headers || grid[headerRow] || []).map(header => plain(header).replace(/\s+/g, " "));
  if ((mapping.hasDiscount && !colSum) || discountAmount.test(labels[colSum])) {
    return { error: "Выберите сумму или цену после скидки. Размер скидки нельзя использовать как стоимость товара." };
  }
  if (returnColumn.test(labels[colQty]) || returnColumn.test(labels[colSum])) {
    return { error: "Выбрана колонка возврата. Укажите количество и стоимость поставки." };
  }
  const selected = [colName, colQty, colSum, ...(colBrand ? [colBrand] : []), ...(perRow ? [colUnit] : []),
    ...(needsPortions && mapping.colPortion ? [mapping.colPortion] : []),
    ...(needsPacks && mapping.colPack ? [mapping.colPack] : [])];
  if (!selected.every(column => /^\d+$/.test(column)) || new Set(selected).size !== selected.length) {
    return { error: "Выберите разные колонки для названия, количества, единиц, суммы, бренда и фасовки." };
  }
  const basis = invoicePriceBasis(labels[colSum]);
  if (priceMode === "check" || ((priceMode === "mass" || priceMode === "batch") && basis.mode !== priceMode)) {
    return { error: "Неясно, за какое количество указана цена. Сверьте накладную и выберите вариант в поле «Как указана цена»." };
  }
  const priceG = priceMode === "customMass" ? groupedDecimal(mapping.priceG) : basis.quantity;
  if (priceMode === "customMass" && !(priceG > 0)) {
    return { error: "Укажите вес для цены в граммах. Например, 50 или 62,5." };
  }
  const operations = labels.flatMap((label, i) => operationHeader.test(label) ? [i] : []);
  const flags = labels.flatMap((label, i) => returnFlag.test(label) ? [i] : []);
  // A positive unit count must not hide a negative delivery weight. Do not
  // include packaging weights or unrelated columns such as «Вес возврата».
  const weights = priceMode !== "total" && countHeader.test(labels[colQty])
    ? labels.flatMap((label, i) => /^(?:(?:вес|масса)(?: нетто)?|нетто|общий вес|общая масса)(?: (?:кг|kg|г|гр|грамм|g))?$/u
        .test(label.replace(/[.,()\s]+/g, " ").trim()) && !selected.includes(String(i)) ? [i] : [])
    : [];
  // Only an independent weight with explicit units can serve as a cross-check.
  const masses = weights.filter(i => hasExplicitMass(labels[i]));
  const weightWarnings = [];
  const items = [];
  let skipped = 0;
  let missingPackWeight = 0;
  for (let index = headerRow + 1; index < grid.length; index++) {
    const row = grid[index];
    const name = String(row[colName] ?? "").trim();
    if (!name || isSummary(name)) continue;
    // The shelf only stores purchases. Do not book a positive return as a
    // receipt or accept just the positive part of a mixed document.
    const marked = operations.some(i => returnOperation.test(plain(row[i])))
      || flags.some(i => /^(?:да|истина|true|yes|1|\+|возврат|сторно)$/.test(plain(row[i])));
    const problem = marked ? "отмечена как возврат или сторно"
      : negativeValue(row[colQty]) || weights.some(i => negativeValue(row[i])) ? "содержит отрицательный вес или количество"
      : negativeValue(row[colSum]) ? "содержит отрицательную сумму или цену" : "";
    if (problem) {
      return { error: `Позиция ${items.length + skipped + 1} «${name.slice(0, 60)}» ${problem}. Проверьте колонки и загрузите поставки без возвратов.` };
    }
    const linePrice = numeric(row[colSum]);
    if (!(linePrice > 0)) { skipped++; continue; }
    const unit = perRow ? rowUnit(row[colUnit], mapping.table) : mapping.unit;
    if (!unit) return { error: "Проверьте единицу у «" + name.slice(0, 60) + "». Подойдут г, кг или шт." +
      (mapping.table ? " Для порций нужен вес в граммах." : "") };
    if (pricedByPack(priceMode) && unit !== "pcs") return { error: "Для цены за пачку выберите количество пачек или измените единицы цены." };
    if (priceMode === "portion" && unit !== "portion") return { error: "Цена за порцию требует количества порций." };
    const qty = unit === "pcs" || unit === "portion" ? readWholeCount(row[colQty]) : numeric(row[colQty]);
    if (unit === "portion" && !(qty > 0)) return { error: "Строка " + (index + 1) + ". Укажите целое число порций больше нуля." };
    if (qty === null) {
      return { error: `Проверьте количество пачек у «${name.slice(0, 60)}». Нужное значение — целое число.` };
    }
    if (!(qty > 0)) { skipped++; continue; }
    const packColumn = unit === "pcs" && mapping.colPack;
    const pack = packColumn ? packGrams(row[packColumn], mapping.packUnit)
      : unit === "pcs" ? packWeight(name) || numeric(packG) : null;
    if (unit === "pcs" && (packColumn || perRow) && !(Number.isFinite(pack) && pack > 0)) {
      return { error: `Проверьте вес пачки у «${name.slice(0, 60)}». Укажите положительный вес в файле или выберите другой источник фасовки.` };
    }
    const portion = unit === "portion" ? groupedDecimal(mapping.colPortion ? row[mapping.colPortion] : mapping.portionG) : null;
    if (unit === "portion" && !(portion > 0)) {
      return { error: "Строка " + (index + 1) + ". Укажите вес одной порции в граммах, числом больше нуля." };
    }
    const grams = unit === "kg" ? qty * 1000 : unit === "pcs" ? qty * pack : unit === "portion" ? qty * portion : qty;
    let sum = linePrice;
    if (priceMode === "kg") sum *= grams / 1000;
    else if (priceMode === "100g") sum *= grams / 100;
    else if (priceMode === "g") sum *= grams;
    else if (priceMode === "mass" || priceMode === "customMass") sum *= grams / priceG;
    else if (priceMode === "batch") sum *= qty / basis.quantity;
    else if (priceMode === "unit" || priceMode === "pcs" || priceMode === "portion") sum *= qty;
    if (!(r2(grams) > 0)) {
      skipped++;
      if (unit === "pcs" && !Number.isFinite(grams)) missingPackWeight++;
      continue;
    }
    if (!(r2(sum) > 0)) { skipped++; continue; }
    if (masses.length === 1 && (unit === "pcs" || unit === "kg")) {
      const index = masses[0];
      const declared = r2(packGrams(row[index], invoicePackUnit(labels[index])));
      const computed = r2(grams);
      if (declared > 0 && declared !== computed) {
        weightWarnings.push({ position: items.length + skipped + 1, name, computed, declared });
      }
    }
    const brand = colBrand ? String(row[colBrand] ?? "").trim() : "";
    inspectLine?.({ index, row, unit, qty, portion, pack, linePrice, grams, sum, priceG });
    items.push({ id: makeId(), name, brand, grams: String(r2(grams)), price: String(r2(sum)),
      ...(pack > 0 ? { packG: String(pack) } : {}) });
    if (items.length > MAX_INVOICE_ITEMS) return { error: `В одной накладной поддерживается до ${MAX_INVOICE_ITEMS} позиций. Разделите таблицу на части.` };
  }
  return { items, skipped, missingPackWeight, ...(weightWarnings.length && { weightWarnings }) };
}

// Compare the rows still on the shelf. Re-saving a file changes its bytes;
// editing an imported row changes the shelf without changing the file.
const comparable = value => plain(value).replace(/\s+/g, " ");
const invoiceStem = value => comparable(value).replace(/\.(?:xlsx?|csv|pdf)$/, "").replace(/\s+\(\d+\)$/, "");

function invoiceLines(rows) {
  const products = [], costs = [], packs = [];
  let unpackedCosts;
  for (const row of rows) {
    const name = comparable(row.name);
    const brand = comparable(row.brand);
    const recorded = n(row.packG);
    // A re-export can move the trailing weight into a dedicated pack column.
    // Ignore only a suffix confirmed by the parsed pack, never edit the row.
    const suffix = recorded > 0 && /\s+(\d+(?:[.,]\d+)?\s*(?:кг|kg|грамм(?:ов|а)?|гр?\.?|g))$/u.exec(name);
    const grams = suffix && packGrams(suffix[1]);
    // Older imports multiplied a kg suffix by 1000 after parsing it. Accept
    // that exact conversion only, without rounding away edits to the pack.
    const legacy = suffix && isKg(suffix[1]) && n(suffix[1]) * 1000 === recorded;
    const pack = legacy ? grams : recorded;
    const shortName = suffix && grams === pack ? name.slice(0, suffix.index) : name;
    products.push(JSON.stringify([shortName, brand]));
    const values = [brand, n(row.grams), n(row.price)];
    const line = JSON.stringify([name, ...values]);
    if (name !== shortName) unpackedCosts ??= costs.slice();
    unpackedCosts?.push(name === shortName ? line : JSON.stringify([shortName, ...values]));
    costs.push(line);
    packs.push(JSON.stringify([shortName, ...values, pack]));
  }
  // Sorting preserves repeated positions and ignores the order of the rows.
  const key = lines => lines.sort().join("\n");
  const amounts = key(costs);
  return { products: key(products), costs: amounts, unpackedCosts: unpackedCosts ? key(unpackedCosts) : amounts, packs: key(packs) };
}

export function compareInvoiceImport(items, file, invoices, arrivals) {
  if (!items?.length || !invoices.length) return null;
  const grouped = new Map();
  for (const row of arrivals) {
    if (!row.invoiceId) continue;
    if (!grouped.has(row.invoiceId)) grouped.set(row.invoiceId, []);
    grouped.get(row.invoiceId).push(row);
  }
  const lines = invoiceLines(items);
  const stem = invoiceStem(file.name);
  let original, identical, repacked, revised;
  for (const invoice of invoices) {
    const rows = grouped.get(invoice.id);
    if (!rows) continue;
    const sameFile = !!file.fingerprint && file.fingerprint === invoice.fingerprint;
    if (!sameFile && rows.length !== items.length) continue;
    const saved = invoiceLines(rows);
    const sameRows = lines.packs === saved.packs;
    const match = { invoice, sameRows, sameFile };
    if (sameFile && sameRows) return match;
    if (sameFile) original ??= match;
    else if (sameRows) identical ??= match;
    else if (lines.costs === saved.costs || lines.unpackedCosts === saved.unpackedCosts) repacked ??= match;
    else if (stem && stem === invoiceStem(invoice.name) && lines.products === saved.products) revised ??= match;
  }
  return original ?? identical ?? repacked ?? revised ?? null;
}
