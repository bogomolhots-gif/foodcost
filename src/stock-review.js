import { addAmount, filled, nonnegativeDecimal, r2, readWholeCount, receiptFlavor, validPurchaseDate } from './calc.js';
import { invoiceCsvText } from './invoice.js';
import { menuNameKey } from './menu.js';

export function readMenuSales(menu, input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return {};
  return Object.fromEntries(menu.filter(({ id }) => Object.hasOwn(input, id) && filled(input[id]))
    .map(({ id }) => [id, String(input[id])]));
}

// Match the first sheet as a whole. Never silently drop a sale or pick one
// of two quantity columns, even when the remaining rows match the till.
export function previewMenuSales(menu, table) {
  if (!Array.isArray(table) || table.length < 2 || table.length > 4097 || !Array.isArray(table[0])) {
    return { error: 'Нужны заголовки и от 1 до 4096 строк продаж.' };
  }
  const headers = table[0].map(value => menuNameKey(String(value)));
  const find = pattern => headers.flatMap((header, i) => pattern.test(header) ? [i] : []);
  const names = find(/^(название|наименование|номенклатура|блюдо|рецепт|позиция|товар|dish|name)$/u);
  const counts = find(/^(продано|количество|кол-во|qty|quantity)(?:[,.]? (?:шт\.?|порций))?$/u);
  if (names.length !== 1 || counts.length !== 1) {
    return { error: 'Оставьте одну колонку «Рецепт» и одну «Продано» на первом листе.' };
  }
  const byName = new Map(menu.map(recipe => [menuNameKey(recipe.name), recipe.id]));
  const sales = new Map();
  let total = 0;
  for (const [i, row] of table.entries()) {
    if (!i) continue;
    const title = String(row?.[names[0]] ?? '').trim();
    const id = byName.get(menuNameKey(title));
    if (!id) return { error: 'Строка ' + (i + 1) + '. В меню нет рецепта «' + title.slice(0, 60) + '».' };
    const value = row[counts[0]];
    const count = filled(value) ? readWholeCount(value) : null;
    if (count === null || !Number.isSafeInteger(total + count)) {
      return { error: 'Строка ' + (i + 1) + '. Укажите целое число продаж от нуля.' };
    }
    sales.set(id, (sales.get(id) ?? 0) + count);
    total += count;
  }
  if (!total) return { error: 'В таблице нет продаж.' };
  return { total, sales: Object.fromEntries([...sales].map(([id, count]) => [id, String(count)])) };
}

export function reconcileMenu(menu, sales, till, shelf, arrivals = []) {
  const input = readMenuSales(menu, sales);
  const planned = new Map();
  const products = new Set(shelf.rows.map(row => row.key));
  let total = 0;
  for (const recipe of menu) {
    const count = readWholeCount(Object.hasOwn(input, recipe.id) ? input[recipe.id] : '');
    if (count === null || !Number.isSafeInteger(count + total)) {
      return { error: 'Проверьте количество для «' + recipe.name + '». Нужны целые продажи от нуля.' };
    }
    if (!count) continue;
    total += count;
    for (const part of recipe.parts) {
      if (!products.has(part.key)) return { error: 'На полке нет «' + part.label + '» из рецепта «' + recipe.name + '».' };
      const grams = addAmount(planned.get(part.key) ?? 0, count * Number(part.grams));
      if (!Number.isFinite(grams) || grams > Number.MAX_SAFE_INTEGER) return { error: 'Проверьте вес и количество продаж.' };
      planned.set(part.key, grams);
    }
  }
  const actual = readWholeCount(till);
  if (!actual) return { total, error: 'Для сверки укажите продажи по кассе за этот период.' };
  if (actual !== total) return { total, error: 'По рецептам ' + total + ' из ' + actual + ' по кассе. Сверьте количество.' };

  const unpriced = new Set(arrivals.filter(row => nonnegativeDecimal(row.price) === null)
    .map(row => receiptFlavor(row).key));
  const pending = [], rows = [];
  let overG = 0, overRub = 0, underG = 0;
  for (const product of shelf.rows) {
    const plan = planned.get(product.key) ?? 0;
    if (!plan && !product.baseG && !product.invalidCount) continue;
    if (!product.counted || product.invalidCount || !Number.isFinite(product.used)) {
      pending.push(product);
      continue;
    }
    const delta = addAmount(product.used, -plan);
    const value = delta * product.perG;
    const rubles = !delta ? 0 : product.hasPrice && !product.missingOpeningPrice &&
      !unpriced.has(product.key) && Number.isFinite(value) ? r2(value) : null;
    if (delta > 0) {
      overG = addAmount(overG, delta);
      overRub = rubles === null || overRub === null ? null : addAmount(overRub, rubles);
    } else underG = addAmount(underG, -delta);
    rows.push({ product, plan, delta, rubles });
  }
  rows.sort((a, b) => b.delta - a.delta);
  return { rows, pending, total, overG, underG, overRub };
}

export function varianceCsv(review) {
  if (review.error || review.pending.length) return '';
  const number = value => value === null ? '' : String(value).replace('.', ',');
  return '\uFEFFАромат;Бренд;План, г;Факт, г;Разница, г;Разница, ₽\n' +
    review.rows.map(({ product, plan, delta, rubles }) => [invoiceCsvText(product.name), invoiceCsvText(product.brand),
      number(plan), number(product.used), number(delta), number(rubles)].join(';')).join('\n');
}

const dateAfter = (date, offset) => {
  const day = new Date(date + 'T00:00:00Z');
  day.setUTCDate(day.getUTCDate() + offset);
  if (!Number.isFinite(day.getTime()) || day.getUTCFullYear() > 9999 || day.getUTCFullYear() < 1) return null;
  return day.toISOString().slice(0, 10);
};

// Use the user's measured stock at the start of the chosen day. Round
// down to the last calendar day, never up to another full day's coverage.
export function forecastStock(shelf, date, delivery) {
  const lead = readWholeCount(delivery);
  if (shelf.invalidDays) return { error: 'Сначала укажите период между пересчётами.' };
  if (!validPurchaseDate(date) || !filled(delivery) || lead === null || lead > 365) {
    return { error: 'Укажите дату замера и целый срок поставки от 0 до 365 дней.' };
  }
  const rows = [];
  let unchecked = 0, idle = 0, distant = 0;
  for (const product of shelf.rows) {
    if (!product.counted || product.invalidCount) { unchecked++; continue; }
    if (!(product.perDay > 0)) { idle++; continue; }
    const left = product.daysLeft;
    const days = Math.floor(left + Math.min(Number.EPSILON * left * 4, 1e-8));
    const empty = dateAfter(date, days);
    if (!Number.isFinite(left) || !empty) { distant++; continue; }
    const due = days <= lead;
    rows.push({ product, days, empty, due, reorder: due ? date : dateAfter(date, days - lead) });
  }
  rows.sort((a, b) => a.product.daysLeft - b.product.daysLeft);
  return { rows, unchecked, idle, distant };
}
