import { addAmount, groupedDecimal, r2, receiptFlavor, validPurchaseDate } from './calc.js';

const list = value => Array.isArray(value) ? value : [];
const usable = value => Number.isFinite(value) && value >= 0 && value <= Number.MAX_SAFE_INTEGER / 200;
const decimal = value => typeof value === 'string' || typeof value === 'number' ? groupedDecimal(value) : null;
const dateOnly = value => validPurchaseDate(value) ? value : null;
const same = (row, item) => row && typeof row.name === 'string' && typeof row.brand === 'string' &&
  row.name.trim() === item.name && row.brand.trim() === item.brand;
const weight = raw => {
  const value = decimal(typeof raw === 'string' ? raw.trim().replace(/\s*г(?:р\.?)?$/iu, '') : raw);
  return value > 0 && usable(value) ? value : null;
};

// A receipt is compared with one exact shelf identity in the active venue.
// A name-only opening may be attributed to the sole brand by computeShelf.
// It is not proof of that brand, so do not quote this blended rate here.
function shelfPrice(row, damaged) {
  if (!row) return { issue: 'Этой позиции на полке нет.' };
  if (row.startG > 0 && row.inventoryKey !== row.key) return { issue: 'У начального остатка не подтверждена линейка.' };
  if (!row.hasPrice || row.missingOpeningPrice) return { issue: 'Не хватает цены начального остатка.' };
  if (damaged || row.invalidStart || !usable(row.startG) || !usable(row.baseG) || !usable(row.perG) ||
      (row.startG > 0 && weight(row.startValue) !== row.startG)) {
    return { issue: 'Для сравнения проверьте вес и стоимость на полке.' };
  }
  return { rate: row.perG };
}

// A purchase date must come from the actual receipt or invoice. An import
// timestamp, a modification or a deleted receipt in the log is not a purchase.
function purchases(item, data) {
  const invoices = new Map(list(data.invoices).filter(row => row?.id).map(row => [row.id, row]));
  const transactions = new Map();
  let damaged = false;
  for (const row of list(data.arrivals)) {
    if (!same(row, item)) continue;
    const source = invoices.get(row.invoiceId) ?? row;
    const key = row.invoiceId || row;
    let purchase = transactions.get(key);
    if (!purchase) {
      purchase = { date: dateOnly(source.purchaseDate), grams: 0, rubles: 0 };
      transactions.set(key, purchase);
    }
    const grams = decimal(row.grams), rubles = decimal(row.price);
    if (!(grams > 0) || !usable(grams) || !usable(rubles)) {
      purchase.incomplete = true;
      damaged = true;
      continue;
    }
    // A documented free sample stays in the weighted shelf price. It is
    // not a paid benchmark. Pool paid rows of one invoice by delivered mass.
    if (!rubles) continue;
    purchase.grams = addAmount(purchase.grams, grams);
    purchase.rubles = addAmount(purchase.rubles, rubles);
  }
  const candidates = [];
  for (const row of transactions.values()) {
    if (row.incomplete || !row.grams || !usable(row.rubles) || !usable(row.grams)) continue;
    candidates.push({ rate: row.rubles / row.grams, date: row.date, carried: false });
  }
  const prior = data.purchaseTerms?.[item.key];
  if (prior) candidates.push({ rate: decimal(prior.pricePerG), date: dateOnly(prior.date), carried: true });
  for (const saved of list(data.supplierPrices)) {
    if (!same(saved, item) || (saved.key && saved.key !== item.key)) continue;
    const grams = decimal(saved.grams), rubles = decimal(saved.rubles);
    if (grams > 0 && usable(grams) && usable(rubles)) {
      candidates.push({ rate: rubles / grams, date: dateOnly(saved.date), carried: true });
    }
  }
  let dated = null, undated = null;
  for (const entry of candidates) {
    if (!usable(entry.rate) || !entry.rate) continue;
    if (!entry.date) undated ??= entry;
    else if (!dated || entry.date > dated.date) dated = entry;
  }
  // With identical calendar days, keep the first receipt in the station's
  // newest-first list, without claiming an exact time of day.
  return { purchase: dated ?? undated, hasUndated: !!undated, damaged };
}

export function receiptBenchmarks(flavor, shelf, data = {}) {
  const item = receiptFlavor(flavor);
  const bowlG = weight(data.gramsPerBowl);
  if (!item.brand || item.name === '—') return { shelf: { issue: 'Уточните название и линейку.' }, purchase: null, bowlG };
  const row = list(shelf?.rows).find(row => row?.key === item.key && same(row, item));
  const history = purchases(item, data);
  return { ...history, shelf: shelfPrice(row, history.damaged), bowlG };
}

// All comparisons use the new quantity, including purchases in other pack
// sizes. Round each payable cost once, then subtract integer kopecks.
const cost = amount => usable(amount) ? Math.round(r2(amount) * 100) : null;
function difference(next, before) {
  if (next === null || before === null) return null;
  return { next: next / 100, before: before / 100, delta: (next - before) / 100 };
}

export function compareReceipt(total, reference, bowlG) {
  if (!total || !usable(total.price) || !usable(total.grams) || !(total.price > 0 && total.grams > 0) ||
      !usable(total.pricePerG) || !(total.pricePerG > 0) || !usable(reference?.rate)) return null;
  const batch = difference(cost(total.price), cost(reference.rate * total.grams));
  const bowl = bowlG > 0 && usable(bowlG)
    ? difference(cost(total.pricePerG * bowlG), cost(reference.rate * bowlG)) : null;
  return batch ? { batch, bowl } : null;
}
