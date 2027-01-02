import { flavorFromKey, groupedDecimal, priceRecipe, receiptFlavor } from './calc.js';
import { invoiceCsvText } from './invoice.js';

// Store only selected ingredient keys and doses in this tab. The guest's
// original message, prices, sales and historical data are not plan inputs.
const scale = 1e6;
const ticks = grams => Math.round(grams * scale);
const exact = n => Number.isSafeInteger(n) && ticks(n / scale) === n;
const count = value => ['number', 'string'].includes(typeof value) && /^[1-9]\d{0,2}$/u.test(String(value)) ? Number(value) : null;
const issue = message => ({ error: message });

function ingredients(parts) {
  if (!Array.isArray(parts) || !parts.length) return null;
  const seen = new Set(), result = [];
  for (const part of parts) {
    if (!part || typeof part.key !== 'string' || !part.key || seen.has(part.key) ||
        typeof part.label !== 'string' || !part.label.trim() || !['string','number'].includes(typeof part.grams)) return null;
    const grams = groupedDecimal(part.grams);
    const dose = ticks(grams);
    if (!exact(dose) || !(dose > 0) || dose / scale !== grams || /[.,]\d{6}\d*[1-9]/u.test(String(part.grams))) return null;
    seen.add(part.key);
    const product = flavorFromKey(part.key);
    const label = product ? product.brand + ' · ' + product.name : part.key;
    result.push({ key: part.key, label, dose });
  }
  return result;
}

const signature = parts => JSON.stringify(parts.map(p => [p.key, p.dose])
  .sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0));

// The menu reader also serves legacy data. In a combined plan never use
// a surviving first match for an ambiguous ID or an invalid source dose.
export function shiftMenu(menu, raw) {
  const sources = new Map(), titles = new Set(), repeated = new Set();
  const title = name => String(name ?? '').normalize('NFKC').trim().replace(/\s+/gu, ' ').toLocaleLowerCase('ru').replaceAll('ё', 'е');
  for (const entry of Array.isArray(raw) ? raw : []) {
    if (!entry || typeof entry.id !== 'string') continue;
    const name = title(entry.name);
    if (titles.has(name)) repeated.add(name);
    titles.add(name);
    sources.set(entry.id, sources.has(entry.id) ? null : entry);
  }
  return new Map((Array.isArray(menu) ? menu : []).map(recipe => {
    const source = sources.get(recipe.id);
    const original = ingredients(source?.parts);
    const parts = ingredients(recipe.parts);
    const name = title(recipe.name);
    const problem = !source || repeated.has(name) ? 'Повтор названия или кода. Сверьте меню.'
      : !parts || !original || signature(original) !== signature(parts) ? 'Уточните состав и вес в меню.' : '';
    return [recipe.id, { id: recipe.id, name: recipe.name, parts, problem }];
  }));
}

export function addShiftRecipe(rows, menu, seed) {
  if (!seed) return { rows };
  if (seed.menuId) {
    const recipe = menu.get(seed.menuId);
    if (!recipe || recipe.problem) return { rows, error: recipe?.problem || 'Рецепт отсутствует в меню.' };
    if (rows.some(row => row.menuId === recipe.id)) return { rows, notice: 'Чаша уже в плане. Количество сохранили.' };
    return { rows: [...rows, { id: 'm/' + recipe.id, menuId: recipe.id, title: 'Меню · ' + recipe.name,
      quantity: '1', parts: recipe.parts }] };
  }
  const parts = ingredients(seed.parts);
  if (!parts || !count(seed.quantity)) return { rows, error: 'Сверьте состав, вес и число чаш.' };
  const existing = rows.find(row => !row.menuId && signature(row.parts) === signature(parts));
  if (existing) return { rows, notice: existing.title + ' уже в плане. Если нужна ещё чаша, измените количество.' };
  const next = rows.reduce((n, row) => Math.max(n, row.serial ?? 0), 0) + 1;
  return { rows: [...rows, { id: 'r/' + next, serial: next, title: (seed.guest ? 'Гостевая чаша ' : 'Микс ') + next,
    quantity: String(seed.quantity), parts }] };
}

const reasons = {
  missing: 'Нет точной позиции на полке.',
  ambiguous: 'Проверьте название, бренд и линейку.',
  start: 'Уточните начальный вес.',
  weight: 'Уточните вес в приходе.',
  unmeasured: 'Нет замера остатка.',
  legacy: 'Замер без точного бренда.',
  invalid: 'Проверьте замер остатка.',
  opening: 'Нет цены на начало периода.',
  legacyPrice: 'Неясен бренд начального остатка.',
  receipt: 'Уточните стоимость прихода.',
  price: 'Нет цены полки.',
};

// For each recipe, keep every other quantity fixed. Only suggest a smaller
// count when it alone resolves every shortage, down to the last microgram.
function limits(entries, items) {
  if (items.some(item => item.stockG === null)) return;
  const short = items.filter(item => item.shortG > 0).length;
  const byKey = new Map(items.map(item => [item.key, item]));
  for (const entry of entries) {
    let otherShortages = short, capacity = Infinity;
    for (const part of entry.parts) {
      const item = byKey.get(part.key);
      const left = ticks(item.stockG) - (item.need - part.dose * entry.count);
      if (item.shortG > 0) otherShortages--;
      capacity = Math.min(capacity, Math.floor(left / part.dose));
    }
    if (!otherShortages && capacity >= 0) entry.capacity = capacity;
  }
}

// Reuse the single-recipe validator and its kopeck allocation once for the
// combined ingredient list. The non-tobacco charge still applies per cup.
export function shiftPlan(rows, { menu, shelf, arrivals, cost, invalidCost, batch }) {
  if (!rows.length) return { empty: true };
  const recipes = [], needs = new Map(), seen = new Set();
  let total = 0, bowls = 0;
  for (const row of rows) {
    const amount = count(row.quantity);
    if (!amount) return { ...issue(row.title + '. Введите целое число чаш от 1 до 999.'), rowId: row.id };
    if (seen.has(row.id)) return issue('Рецепт повторяется. Уберите лишнюю строку.');
    seen.add(row.id);
    if (row.menuId) {
      const current = menu.get(row.menuId);
      if (!current || current.problem || 'Меню · ' + current.name !== row.title ||
          signature(current.parts) !== signature(row.parts))
        return { ...issue(row.title + '. Меню изменилось. Уберите строку и выберите рецепт заново.'), rowId: row.id };
    }
    bowls += amount;
    let perCup = 0;
    for (const { key, label, dose } of row.parts) {
      const needed = dose * amount;
      const item = needs.get(key) ?? { key, label, need: 0, uses: [] };
      perCup += dose;
      item.need += needed;
      total += needed;
      if (!(dose > 0) || !exact(needed) || !exact(total) || !exact(item.need))
        return issue('Слишком большой вес. Проверьте рецепты и количество.');
      item.uses.push({ title: row.title, count: amount, doseG: dose / scale, grams: needed / scale });
      needs.set(key, item);
    }
    recipes.push({ ...row, count: amount, grams: perCup / scale });
  }
  const products = new Map(shelf.rows.map(row => [row.key, row]));
  const review = [...needs.values()].map(({ key, label, need }) => {
    const row = products.get(key);
    const problem = !row ? 'missing' : receiptFlavor(row).key !== key || row.name === '—' ? 'ambiguous' : null;
    return { key, row, label: row ? [row.brand, row.name].filter(Boolean).join(' · ') : label, grams: need / scale, issue: problem };
  });
  const quote = priceRecipe(review, products, cost);
  const result = batch({ total: total / scale, review }, { ...quote, extras: quote.extras * bowls }, arrivals, '1', invalidCost);
  if (result.error) return issue(result.error);
  const items = result.items.map((item, index) => {
    const { row, key } = review[index];
    const { uses, need } = needs.get(key);
    const remaining = item.stockG === null || item.shortG ? null : (ticks(item.stockG) - need) / scale;
    return { ...item, uses, need, key, remaining, name: row?.name ?? item.label, brand: row?.brand ?? '',
      problem: reasons[item.issue || item.stockIssue], priceProblem: reasons[item.priceIssue] };
  });
  limits(recipes, items);
  const rank = item => item.shortG > 0 ? 0 : item.problem ? 1 : 2;
  items.sort((a, b) => rank(a) - rank(b) || (b.shortG ?? 0) - (a.shortG ?? 0));
  const { requiredG, measured, shortG, knownShortG, tobaccoCents, extrasCents, totalCents } = result;
  if (tobaccoCents !== null && items.reduce((sum, item) => sum + item.cents, 0) !== tobaccoCents)
    return issue('Слишком большая сумма. Проверьте вес и цену.');
  return { recipes, bowls, items, requiredG, measured, shortG, knownShortG, tobaccoCents, extrasCents, totalCents };
}

// One row per ingredient. No customer message, owner, venue, price or sale.
export function shiftSheetCsv(plan) {
  if (!plan?.items?.length || plan.error) return '';
  const decimal = value => value == null ? '' : String(value).replace('.', ',');
  const text = value => invoiceCsvText(value.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, ' ').trim());
  const header = 'План смены без списания;Аромат;Бренд;Нужно г;Замер г;Дефицит г;Останется г;Раскладка по чашам';
  const lines = plan.items.map(item => [
    item.problem || (item.shortG ? 'Не хватает' : 'Хватает по замеру'), text(item.name), text(item.brand),
    decimal(item.requiredG), decimal(item.stockG), decimal(item.shortG), decimal(item.remaining),
    text(item.uses.map(use => use.title + ' · ' + use.count + ' × ' + decimal(use.doseG) + ' г').join(' | ')),
  ].join(';'));
  return '\uFEFF' + [header, ...lines].join('\r\n');
}
