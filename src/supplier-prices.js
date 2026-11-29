import { nonnegativeDecimal, r2, receiptFlavor, validPurchaseDate } from './calc.js';
import { invoiceCsvText } from './invoice.js';

export const supplierName = value => String(value ?? '').trim().replace(/\s+/gu, ' ').slice(0, 80);

export function dateForPurchaseForm(date = new Date()) {
  if (Number.isNaN(date.getTime())) return "";
  const pad = value => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

function priceRow(flavor, supplier, date, grams, rubles, packG) {
  if (!supplier || !validPurchaseDate(date) || !(grams > 0) || !(rubles > 0)) return null;
  const quantity = packG ? grams / packG : 0;
  const wholePack = quantity >= 1 && Math.abs(quantity - Math.round(quantity)) < 1e-6;
  return { ...flavor, supplier, date, grams, rubles, packG: wholePack ? packG : null };
}

const priceKey = ({ key, supplier, packG }) => JSON.stringify([key, supplier.toLocaleLowerCase('ru'), packG]);

export function collectSupplierPrices(saved, arrivals, invoices) {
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
      earlier.grams += candidate.grams;
      earlier.rubles += candidate.rubles;
    } else current.set(transaction, candidate);
  }
  const latest = new Map();
  const keepLatest = offer => {
    const key = priceKey(offer);
    if (!latest.has(key) || latest.get(key).date < offer.date) latest.set(key, offer);
  };
  current.forEach(keepLatest);
  if (Array.isArray(saved)) {
    for (const row of saved) {
      if (!row || typeof row !== 'object') continue;
      const price = priceRow(receiptFlavor(row), supplierName(row.supplier), row.date,
        nonnegativeDecimal(row.grams), nonnegativeDecimal(row.rubles), nonnegativeDecimal(row.packG));
      if (price) keepLatest(price);
    }
  }
  return [...latest.values()];
}

export function supplierOrderEstimate(offer, wantedG) {
  if (!offer.packG || wantedG < 0.01) return null;
  const packs = Math.ceil(r2(wantedG) / offer.packG - 1e-10);
  const grams = packs * offer.packG;
  return { packs, grams, rubles: r2(grams * offer.rubles / offer.grams) };
}

export function purchasePlanCsv(rows, days) {
  const header = 'Аромат;Бренд;Осталось г;Расход в день г;Запас на дней;Нужно г;Заказать г;Пачек;Фасовка г;Сумма ₽;Поставщик;Дата цены';
  const number = value => Number.isFinite(value) ? String(r2(value)).replace('.', ',') : '';
  const body = rows.map(row => [invoiceCsvText(row.name), invoiceCsvText(row.brand), number(row.stockNow), number(row.perDay),
    number(days), number(row.toOrder), number(row.orderG), number(row.orderPacks), number(row.latest?.packG),
    number(row.orderRub), invoiceCsvText(row.latest?.supplier), row.latest?.date ?? ''].join(';'));
  return "\uFEFF" + [header, ...body].join('\n');
}
