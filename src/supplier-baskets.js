import { filled, r2, validPurchaseDate } from './calc.js';
import { invoiceCsvText } from './invoice.js';
import { supplierName, supplierOrderEstimate } from './supplier-prices.js';

export const supplierId = name => supplierName(name).toLocaleLowerCase('ru');
const fields = ['delivery', 'minimum', 'freeFrom'];
const safe = value => Number.isSafeInteger(value) && value >= 0 && value <= Number.MAX_SAFE_INTEGER / 2;

// Keep partially typed terms in the venue, including a decimal separator.
// A malformed amount must stay visible and must never become free delivery.
export function validSupplierConditions(value, id) {
  return Boolean(id && supplierId(id) === id && value && typeof value === 'object' && !Array.isArray(value) &&
    fields.every(key => typeof value[key] === 'string') &&
    Object.keys(value).every(key => fields.includes(key)));
}

export function readSupplierConditions(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return {};
  return Object.fromEntries(Object.entries(input).filter(([id, value]) => validSupplierConditions(value, id)));
}

function moneyCents(input) {
  const text = String(input).trim().replace(/^[,.]/u, '0.');
  if (!/^(?:\d+|\d{1,3}(?:[ \u00a0\u202f]\d{3})+)(?:[,.]\d{1,2})?$/u.test(text)) return null;
  const [whole, fraction = ''] = text.replace(/\s/gu, '').split(/[.,]/u);
  const cents = Number(whole + fraction.padEnd(2, '0'));
  return safe(cents) ? cents : null;
}

export function deliveryTerms(input) {
  const errors = [];
  const delivery = moneyCents(input.delivery);
  const minimum = moneyCents(input.minimum);
  const freeFrom = moneyCents(input.freeFrom);
  if (filled(input.delivery) && delivery === null) errors.push('delivery');
  if (filled(input.minimum) && minimum === null) errors.push('minimum');
  if (filled(input.freeFrom) && !freeFrom) errors.push('freeFrom');
  return { errors, delivery, minimum, freeFrom, ready: !errors.length && delivery !== null && minimum !== null };
}

// Input quotes are the same latest dated, paid transactions per supplier,
// product and pack that the single-flavour comparison already displays.
export function basketOptions(plan, prices) {
  if (plan.warning) return { issue: plan.warning, review: true };
  if (!plan.rows.length) return { issue: 'В плане нет позиций для закупки. Проверьте замеры и срок запаса.' };
  const items = new Map(), suppliers = new Map();
  let required = 0;
  for (const row of plan.rows) {
    const weight = Math.round(r2(row.toOrder) * 100);
    if (!safe(weight) || !weight || !safe(required + weight)) return { issue: 'Проверьте вес позиций заказа.' };
    required += weight;
    items.set(row.key, { key: row.key, name: row.name, brand: row.brand, grams: weight / 100 });
  }
  // Sparse index: a supplier only needs entries for the products they sold.
  for (const price of prices) {
    const item = items.get(price.key);
    const id = supplierId(price.supplier);
    if (!item || !id || !validPurchaseDate(price.date)) continue;
    const supplier = suppliers.get(id) ?? { id, name: price.supplier, lines: new Map() };
    suppliers.set(id, supplier);
    const line = supplier.lines.get(item.key) ?? { item, choices: [], reason: 'Нет фасовки' };
    supplier.lines.set(item.key, line);
    if (!price.packG) continue;
    line.reason = 'Проверьте цену и вес';
    const estimate = supplierOrderEstimate(price, item.grams);
    const costCents = Math.round(estimate.rubles * 100);
    if (!safe(costCents) || !costCents || !safe(estimate.packs) || !estimate.packs ||
        !safe(Math.round(estimate.grams * 100)) || r2(estimate.grams) < item.grams) continue;
    line.choices.push({ packG: price.packG, packs: estimate.packs, grams: r2(estimate.grams),
      costCents, date: price.date });
  }
  for (const supplier of suppliers.values()) {
    for (const { choices } of supplier.lines.values()) {
      choices.sort((a, b) => a.costCents - b.costCents || a.grams - b.grams || b.date.localeCompare(a.date));
    }
  }
  return suppliers.size ? { suppliers: [...suppliers.values()], items: [...items.values()], requiredG: required / 100 }
    : { issue: 'Для позиций заказа нет закупок с ценой, датой и поставщиком.' };
}

export const deliveryFee = (goods, terms) => terms.freeFrom !== null && goods >= terms.freeFrom ? 0 : terms.delivery;

// Show the best single replacement that unlocks a minimum or cuts the
// delivered total. Never add filler products or change the selected pack.
function alternative(lines, goods, terms, current) {
  let best = null;
  for (const line of lines.values()) {
    for (const choice of line.choices) {
      if (choice === line.selected) continue;
      const next = goods - line.selected.costCents + choice.costCents;
      if (next < terms.minimum || !safe(next)) continue;
      const delivery = deliveryFee(next, terms);
      const total = next + delivery;
      if (!safe(total) || total >= (best?.totalCents ?? current ?? Infinity)) continue;
      best = { item: line.item, choice, deliveryCents: delivery, totalCents: total };
    }
  }
  return best;
}

export const basketLineKey = (supplier, product) => JSON.stringify([supplier, product]);

function priceBasket(basket, supplier, conditions, selections) {
  const { id, name } = supplier;
  const input = Object.hasOwn(conditions, id) && validSupplierConditions(conditions[id], id)
    ? conditions[id] : { delivery: '', minimum: '', freeFrom: '' };
  const terms = deliveryTerms(input);
  const lines = new Map();
  let count = 0, goods = 0, packed = 0;
  for (const [key, line] of supplier.lines) {
    const size = selections.get(basketLineKey(id, key));
    const selected = line.choices.find(option => option.packG === size) ?? line.choices[0];
    lines.set(key, { ...line, selected });
    if (!selected) continue;
    count++;
    goods += selected.costCents;
    packed += Math.round(selected.grams * 100);
  }
  const base = { id, name, input, terms, lines, count, totalCents: null };
  if (!safe(goods) || !safe(packed)) return { ...base, status: 'range' };
  const priced = { ...base, goodsCents: goods };
  if (count < basket.items.length) return { ...priced, status: 'partial' };
  const complete = { ...priced, packedG: packed / 100, surplusG: r2(packed / 100 - basket.requiredG) };
  if (!terms.ready) return { ...complete, status: 'terms' };
  const missing = Math.max(0, terms.minimum - goods);
  const delivery = deliveryFee(goods, terms);
  const total = missing ? null : goods + delivery;
  if (total !== null && !safe(total)) return { ...base, status: 'range' };
  const suggestion = alternative(lines, goods, terms, total);
  if (missing) return { ...complete, status: 'minimum', gapCents: missing, suggestion };
  return { ...complete, status: 'ready', deliveryCents: delivery, totalCents: total, suggestion,
    freeGapCents: terms.freeFrom && delivery > 0 ? terms.freeFrom - goods : null };
}

export function compareBaskets(basket, conditions = {}, selections = new Map()) {
  if (basket.issue) return { ...basket, rows: [], ready: 0 };
  const rows = basket.suppliers.map(supplier => priceBasket(basket, supplier, conditions, selections));
  rows.sort((a, b) => (a.totalCents ?? Infinity) - (b.totalCents ?? Infinity)
    || b.count - a.count || a.name.localeCompare(b.name, 'ru'));
  const ready = rows.filter(row => row.status === 'ready').length;
  return { rows, ready, differenceCents: ready > 1 ? rows[1].totalCents - rows[0].totalCents : null };
}

export function basketCsv(row, days) {
  if (row.status !== 'ready') return '';
  const number = value => String(value).replace('.', ',');
  const supplier = invoiceCsvText(row.name);
  const lines = [...row.lines.values()].map(({ item, selected }) => [
    supplier, number(days), 'Товар', invoiceCsvText(item.name), invoiceCsvText(item.brand), selected.date,
    number(item.grams), number(selected.packG), selected.packs, number(selected.grams), number(selected.costCents / 100),
  ].join(';'));
  lines.push([supplier, number(days), 'Доставка', '', '', '', '', '', '', '', number(row.deliveryCents / 100)].join(';'));
  return '\uFEFFПоставщик;Запас на дней;Статья;Аромат;Бренд;Дата цены;Нужно г;Фасовка г;Пачек;Всего г;Оценка ₽\r\n'
    + lines.join('\r\n');
}
