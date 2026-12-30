import { addAmount, nonnegativeDecimal, r2, receiptFlavor, validPurchaseDate, wholePackGrams } from './calc.js';
import { invoiceCsvText } from './invoice.js';

export const supplierName = value => String(value ?? '').trim().replace(/\s+/gu, ' ').slice(0, 80);

export function dateForPurchaseForm(date = new Date()) {
  if (Number.isNaN(date.getTime())) return "";
  const pad = value => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

function priceRow(flavor, supplier, date, grams, rubles, packG) {
  if (!supplier || !validPurchaseDate(date) || !(grams > 0) || !(rubles > 0)) return null;
  return { ...flavor, supplier, date, grams, rubles, packG: wholePackGrams(grams, packG) };
}

const priceKey = ({ key, supplier, packG }) => JSON.stringify([key, supplier.toLocaleLowerCase('ru'), packG]);

function supplierQuotes(saved, arrivals, invoices) {
  const sources = new Map(invoices.map(invoice => [invoice.id, invoice]));
  const current = new Map();
  for (const row of arrivals) {
    const source = sources.get(row.invoiceId) ?? row;
    const candidate = priceRow(receiptFlavor(row), supplierName(source.supplier), source.purchaseDate,
      nonnegativeDecimal(row.grams), nonnegativeDecimal(row.price), nonnegativeDecimal(row.packG));
    if (!candidate) continue;
    const transaction = JSON.stringify([row.invoiceId ?? row.id, priceKey(candidate)]);
    const earlier = current.get(transaction);
    if (earlier) {
      earlier.grams = addAmount(earlier.grams, candidate.grams);
      earlier.rubles = addAmount(earlier.rubles, candidate.rubles);
    } else current.set(transaction, candidate);
  }
  const quotes = [...current.values()];
  if (Array.isArray(saved)) {
    for (const row of saved) {
      if (!row || typeof row !== 'object') continue;
      const price = priceRow(receiptFlavor(row), supplierName(row.supplier), row.date,
        nonnegativeDecimal(row.grams), nonnegativeDecimal(row.rubles), nonnegativeDecimal(row.packG));
      if (price) quotes.push(price);
    }
  }
  return quotes;
}

export function collectSupplierPrices(saved, arrivals, invoices) {
  const latest = new Map();
  for (const offer of supplierQuotes(saved, arrivals, invoices)) {
    const key = priceKey(offer);
    if (!latest.has(key) || latest.get(key).date < offer.date) latest.set(key, offer);
  }
  return [...latest.values()];
}

// Compare like with like. The first quote on a date is the same one
// retained by the order planner. A correction that day is not a trend.
export function supplierChanges(saved, arrivals, invoices) {
  const groups = new Map();
  for (const offer of supplierQuotes(saved, arrivals, invoices)) {
    const key = priceKey(offer);
    const dates = groups.get(key) ?? new Map();
    if (!dates.has(offer.date)) dates.set(offer.date, offer);
    groups.set(key, dates);
  }
  const changes = [];
  for (const dates of groups.values()) {
    if (dates.size < 2) continue;
    const [now, before] = [...dates.values()].sort((a, b) => b.date.localeCompare(a.date));
    const perHundred = price => price.rubles / price.grams * 100;
    const current = perHundred(now), previous = perHundred(before);
    const percent = (current / previous - 1) * 100;
    if (![current, previous, percent].every(Number.isFinite) || r2(current) === r2(previous)) continue;
    changes.push({ ...now, previousDate: before.date, previous: r2(previous), current: r2(current),
      percent: r2(percent), difference: r2(current - previous) });
  }
  return changes.sort((a, b) => b.percent - a.percent);
}

export function supplierOrderEstimate(offer, wantedG) {
  if (!offer.packG || wantedG < 0.01) return null;
  const packs = Math.ceil(r2(wantedG) / offer.packG - 1e-10);
  const grams = packs * offer.packG;
  return { packs, grams, rubles: r2(grams * offer.rubles / offer.grams) };
}

// A row can have both an invalid opening weight and an empty final count.
// Count it once, in the same order as the inventory review action.
export function buildPurchasePlan(shelf) {
  const rows = [];
  let errors = 0, missing = 0;
  if (shelf.purchaseDays !== null) {
    for (const row of shelf.rows) {
      if (row.invalidCount) errors++;
      else if (row.needsMeasurement) missing++;
      else if (row.toOrder >= 0.01) rows.push(row);
    }
  }
  rows.sort((a, b) => a.daysLeft - b.daysLeft);
  const warning = errors || missing ? ['Неполный заказ.', errors && `С ошибкой веса — ${errors}.`,
    missing && `Без замера — ${missing}.`].filter(Boolean).join(' ') : '';
  return { rows, warning, csv: rows.length ? purchasePlanCsv(rows, shelf.purchaseDays, warning) : '' };
}

export function purchasePlanCsv(rows, days, warning = '') {
  const header = 'Аромат;Бренд;Осталось г;Расход в день г;Запас на дней;Нужно г;Заказать г;Пачек;Фасовка г;Сумма ₽;Поставщик;Дата цены';
  const number = value => Number.isFinite(value) ? String(r2(value)).replace('.', ',') : '';
  // Keep the 12 established columns intact. A warning must never be
  // mistaken for a product or a total when reimporting a partial file.
  const suffix = warning ? ';' + invoiceCsvText(warning) : '';
  const body = rows.map(row => [invoiceCsvText(row.name), invoiceCsvText(row.brand), number(row.stockNow), number(row.perDay),
    number(days), number(row.toOrder), number(row.orderG), number(row.orderPacks), number(row.latest?.packG),
    number(row.orderRub), invoiceCsvText(row.latest?.supplier), row.latest?.date ?? ''].join(';') + suffix);
  return "\uFEFF" + [header + (warning ? ';Проверка полки' : ''), ...body].join('\n');
}
