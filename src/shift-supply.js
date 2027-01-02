import { groupedDecimal, receiptFlavor, validPurchaseDate } from './calc.js';
import { invoiceCsvText } from './invoice.js';
import { supplierName } from './supplier-prices.js';

const scale = 1e6;
const perTick = 10_000; // Micrograms in one hundredth, the unit of a purchasable pack.
const exact = n => Number.isSafeInteger(n) && n >= 0 && Math.round(n / scale * scale) === n;
const problem = 'Проверьте замеры и вес в плане смены.';

// The queue shows the first blocked cup. To finish *all* cups use the
// combined plan deficit once per product, independent of the queue order.
export function shiftNeeds(plan) {
  if (!plan?.items?.length || plan.error) return { issue: problem };
  const unknown = plan.items.filter(item => item.problem || item.stockG == null);
  if (unknown.length) return { unknown };
  const seen = new Set(), items = [];
  let short = 0;
  for (const item of plan.items) {
    const { name, brand, key, stockG, need } = item;
    const stock = Math.round(stockG * scale);
    const gap = Math.max(0, need - stock);
    if (!name || name === '—' || seen.has(key) || receiptFlavor(item).key !== key ||
        !exact(stock) || stock / scale !== stockG || !exact(need) || !need ||
        need / scale !== item.requiredG || gap / scale !== item.shortG || !exact(short + gap))
      return { issue: problem };
    seen.add(key);
    if (!gap) continue;
    // Whole packs are integer hundredths. Ceiling the target never drops a
    // small deficit, and has exactly the same set of feasible pack counts.
    items.push({ key, name, brand, label: item.label, stockG, need, gap, grams: Math.ceil(gap / perTick) / 100 });
    short += gap;
  }
  if (plan.shortG !== short / scale) return { issue: problem };
  return items.length ? { items, shortG: plan.shortG } : { issue: 'По замерам табака хватает на весь план.' };
}

function positive(value) {
  const ticks = Math.round(value * 100);
  return ticks > 0 && Number.isSafeInteger(ticks) && ticks <= Number.MAX_SAFE_INTEGER / 4 && ticks / 100 === value;
}
function amount(raw) {
  const text = String(raw ?? '').trim();
  const value = groupedDecimal(text);
  return positive(value) && !/[.,](?:\d{3}|$)/u.test(text) ? value : null;
}

// Manual corrections are temporary, never transactions. The position is
// always taken from the measured deficit, not a supplier's free-text label.
export function shiftOffer(needs, form, today, { lotTerms, supplierId, offerKey }) {
  const item = needs.items?.find(row => row.key === form.key);
  if (!item) return { issue: 'Выберите позицию из недостающих.' };
  const supplier = supplierName(form.supplier);
  if (!supplier || String(form.supplier).length > 80 || /[\p{Cc}\p{Cf}]/u.test(form.supplier))
    return { issue: 'Укажите поставщика, до 80 символов.' };
  if (!validPurchaseDate(form.date) || form.date > today) return { issue: 'Укажите дату предложения не позже сегодняшней.' };
  const packG = amount(form.packG), rubles = amount(form.rubles);
  if (!packG || !rubles) return { issue: 'Укажите вес и цену одной пачки больше нуля. До двух знаков после запятой.' };
  const terms = lotTerms(form);
  if (terms.invalidStep || terms.invalidMax || terms.count === null)
    return { issue: 'Укажите наличие целыми пачками от нуля. Партия от одной пачки.' };
  const id = supplierId(supplier);
  return { id, code: offerKey(id, item.key, Math.round(packG * 100)),
    price: { key: item.key, name: item.name, brand: item.brand, supplier, date: form.date, packG, grams: packG, rubles },
    limit: { max: form.max, step: form.step ?? '' } };
}

// Only latest purchases already collected for the current venue arrive
// here. An explicit offer replaces one supplier/product/size in this view.
export function shiftMarket(needs, prices, temporary, today, { supplierId, offerKey }) {
  const products = new Map(needs.items.map(row => [row.key, row]));
  const quotes = new Map(), vendors = new Map();
  let ignored = 0;
  for (const price of prices) {
    const item = products.get(price.key);
    if (!item) continue;
    const id = supplierId(price.supplier);
    const { packG, grams, rubles } = price;
    if (!id || !validPurchaseDate(price.date) || price.date > today || price.name !== item.name ||
        price.brand !== item.brand || receiptFlavor(price).key !== price.key || !positive(packG) ||
        !positive(grams) || !positive(rubles) || Math.round(grams * 100) % Math.round(packG * 100)) {
      ignored++;
      continue;
    }
    const code = offerKey(id, price.key, Math.round(packG * 100));
    // The station normally sends one price per key. A conflicting duplicate
    // must not win solely because of its order in a legacy list.
    if (quotes.has(code)) { quotes.set(code, null); ignored++; }
    else quotes.set(code, price);
  }
  for (const [code, { price }] of temporary) {
    const item = products.get(price.key);
    if (item && price.name === item.name && price.brand === item.brand) quotes.set(code, price);
  }
  const valid = [...quotes.values()].filter(Boolean);
  for (const price of valid) {
    const id = supplierId(price.supplier);
    const row = vendors.get(id) ?? { id, name: price.supplier, products: new Set() };
    row.products.add(price.key);
    vendors.set(id, row);
  }
  const suppliers = [...vendors.values()].sort((a, b) =>
    b.products.size - a.products.size || a.name.localeCompare(b.name, 'ru'));
  // Start with broad coverage, then cover as many remaining products as
  // possible. This is a starting pair, not a claim about all suppliers.
  const [first, ...others] = suppliers;
  let partner, best = -1;
  for (const candidate of others) {
    let extra = 0;
    for (const key of candidate.products) if (!first.products.has(key)) extra++;
    if (extra > best) { partner = candidate; best = extra; }
  }
  const initial = [first, partner].filter(Boolean).map(row => row.id);
  return { suppliers, initial, prices: valid, items: needs.items, ignored, quotes };
}

export function priceShift(catalog, inputs, limits, strict, temporary, { mixedBasket }) {
  const result = mixedBasket(catalog, inputs, limits, strict);
  if (result.gaps) {
    return { gaps: result.gaps.map(({ item, missing }) => ({
      item, gapG: (item.gap - (item.required - missing) * perTick) / scale,
    })) };
  }
  if (!result.options) return result;
  const options = [];
  for (const option of result.options) {
    const items = [];
    let left = 0;
    for (const { item, weight, lines } of option.items) {
      const after = weight * perTick - item.gap;
      if (!exact(weight * perTick) || !exact(after) || !exact(left + after))
        return { issue: 'Проверьте вес пачек. Слишком большой остаток для точного расчёта.' };
      left += after;
      items.push({ item, weight, afterG: after / scale,
        lines: lines.map(line => ({ ...line, custom: temporary.has(line.offer.key) })) });
    }
    options.push({ ...option, items, leftG: left / scale });
  }
  return { ...result, options };
}

// One row per pack size, one fee per supplier. Even across suppliers, the
// exact requirement and final surplus of a product appear only once.
export function shiftSupplyCsv(option) {
  if (!option?.items?.length || !(option.total > 0)) return '';
  const text = value => invoiceCsvText(value.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, ' ').trim());
  const num = n => String(n).replace('.', ',');
  const cents = n => Math.floor(n / 100) + ',' + String(n % 100).padStart(2, '0');
  const rows = [['Оценка на смену', 'Поставщик', 'Аромат', 'Бренд', 'Источник', 'Дата цены',
    'Дефицит г', 'Фасовка г', 'Пачек', 'Всего г', 'Остаток после смены г', 'Сумма ₽',
    'Наличие пачек', 'Партия пачек', 'Минимум ₽', 'Бесплатно от ₽']];
  const seen = new Set();
  for (const group of option.groups) {
    const vendor = text(group.name);
    for (const { item, lines, afterG } of option.items) {
      for (const { offer, count, weight, cents: amount, custom } of lines) {
        if (offer.index !== group.index) continue;
        rows.push(['Товар', vendor, text(item.name), text(item.brand), custom ? 'Предложение' : 'Покупка', offer.date,
          seen.has(item.key) ? '' : num(item.gap / scale), num(offer.weight / 100), count, num(weight / 100),
          seen.has(item.key) ? '' : num(afterG), cents(amount), offer.count ?? 'Не уточнено', offer.batch, '', '']);
        seen.add(item.key);
      }
    }
    const { minimum, freeFrom } = group.condition;
    rows.push(['Доставка', vendor, '', '', '', '', '', '', '', '', '', cents(group.delivery), '', '',
      cents(minimum), freeFrom === null ? '' : cents(freeFrom)]);
  }
  return '\uFEFF' + rows.map(row => row.join(';')).join('\r\n');
}
