import { receiptFlavor, validPurchaseDate } from './calc.js';
import { invoiceCsvText } from './invoice.js';
import { deliveryFee, deliveryTerms, supplierId } from './supplier-baskets.js';

const safe = n => Number.isSafeInteger(n) && n >= 0 && n <= Number.MAX_SAFE_INTEGER / 4;
const invalid = 'Проверьте вес и стоимость пачек. Суммы слишком велики для точного расчёта.';
const limit = 'Слишком много сочетаний. Ограничьте наличие по фасовкам или выберите одного поставщика.';
function checked(n) {
  if (!safe(n)) throw new RangeError(invalid);
  return n;
}
function hundredths(value) {
  const ticks = Math.round(value * 100);
  return safe(ticks) && ticks / 100 === value ? ticks : null;
}

// A purchase may cover several packs at a fractional average price.
// Round once for the requested number of packs of that supplier and size.
function cost(offer, count) {
  const paid = BigInt(offer.paidCents) * BigInt(count);
  const divisor = BigInt(offer.paidPacks);
  return checked(Number((paid + divisor / BigInt(2)) / divisor));
}

export const offerKey = (supplier, product, weight) => JSON.stringify([supplier, product, weight]);

// Reuse the current venue's validated demand (already net of stock) and
// latest dated purchases. Never use a price for an unspecified pack or a
// flavour from another line, even when the titles happen to be identical.
export function mixedCatalog(basket, prices, chosen) {
  if (basket.issue) return { issue: basket.issue };
  if (!chosen.length || chosen.length > 2 || new Set(chosen).size !== chosen.length) {
    return { issue: 'Выберите одного или двух разных поставщиков.' };
  }
  const suppliers = chosen.map(id => basket.suppliers.find(row => row.id === id));
  if (suppliers.some(row => !row)) return { issue: 'Выберите поставщиков заново.' };
  const items = new Map();
  for (const item of basket.items) {
    const required = hundredths(item.grams);
    if (!required || items.has(item.key) || receiptFlavor(item).key !== item.key)
      return { issue: 'Проверьте названия, бренды и вес позиций в плане.' };
    items.set(item.key, { ...item, required, offers: [] });
  }
  const seen = new Set();
  let ignored = 0;
  for (const price of prices) {
    const index = chosen.indexOf(supplierId(price.supplier));
    const item = items.get(price.key);
    if (!item || index < 0) continue;
    const weight = hundredths(price.packG), paid = hundredths(price.grams), paidCents = hundredths(price.rubles);
    if (!weight || !paid || paid % weight || !paidCents || !validPurchaseDate(price.date) ||
        receiptFlavor(price).key !== item.key || price.name !== item.name || price.brand !== item.brand ||
        !String(price.name ?? '').trim() || price.name === '—') {
      ignored++;
      continue;
    }
    const key = offerKey(chosen[index], item.key, weight);
    if (seen.has(key)) return { issue: 'Есть повторная цена на ту же фасовку. Проверьте закупки.' };
    seen.add(key);
    const offer = { key, index, weight, paidCents, paidPacks: paid / weight, date: price.date };
    if (!cost(offer, 1)) { ignored++; continue; }
    item.offers.push(offer);
  }
  return { suppliers, items: [...items.values()], ignored };
}

const integer = value => /^\d{1,7}$/u.test(String(value)) ? Number(value) : null;
export function lotTerms(input = {}) {
  const max = input.max ?? '', step = input.step ?? '';
  const count = max === '' ? null : integer(max);
  const batch = step === '' ? 1 : integer(step);
  return { count, batch, invalidMax: max !== '' && count === null, invalidStep: !batch };
}

function preparedItems(catalog, restrictions, strict) {
  const rows = [], gaps = [];
  for (const item of catalog.items) {
    const lots = [];
    let coverage = 0;
    for (const offer of item.offers) {
      const { count, batch, invalidMax, invalidStep } = lotTerms(restrictions.get(offer.key));
      if (invalidMax || invalidStep) return { issue: 'Исправьте наличие или партию. Нужны целые пачки, партия от одной.', key: item.key };
      if (strict && count === null) continue;
      const weight = checked(offer.weight * batch);
      const maximum = Math.min(Math.ceil(item.required / weight), count === null ? Infinity : Math.floor(count / batch));
      if (!maximum) continue;
      coverage = Math.min(item.required, coverage + checked(maximum * weight));
      lots.push({ ...offer, count, batch, maximum, lotWeight: weight });
    }
    if (coverage < item.required) gaps.push({ item, missing: item.required - coverage });
    // The last lot is the lightest one used. Stopping as soon as the
    // target is met guarantees that no whole lot can be dropped.
    rows.push({ item, lots: lots.sort((a, b) => b.lotWeight - a.lotWeight) });
  }
  return gaps.length ? { gaps } : { rows };
}

const order = (x, y) => x.a + x.b - (y.a + y.b) || x.weight - y.weight || x.packs - y.packs;

// Up to the last delivery/minimum threshold retain exact totals. Above
// it, further spend cannot change eligibility or the fee. Preserve a
// separate zero state so an unused supplier never incurs a delivery.
function put(states, candidate, cut) {
  const a = candidate.a ? Math.min(candidate.a, cut[0]) : -1;
  const b = candidate.b ? Math.min(candidate.b, cut[1]) : -1;
  const key = a + ':' + b;
  const current = states.get(key);
  if (!current || order(candidate, current) < 0) states.set(key, candidate);
  if (states.size > 10000) throw new RangeError(limit);
}

function lineOptions({ item, lots }, cut, spend) {
  if (lots.length > 40) throw new RangeError(limit);
  const tail = Array(lots.length + 1).fill(0);
  for (let i = lots.length - 1; i >= 0; i--)
    tail[i] = Math.min(item.required, tail[i + 1] + lots[i].maximum * lots[i].lotWeight);
  const choices = new Map(), selected = [];
  function walk(i, need, a, b, packs) {
    spend();
    if (need <= 0) {
      put(choices, { a, b, packs, weight: checked(item.required - need), item, lines: [...selected] }, cut);
      return;
    }
    if (tail[i] < need) return;
    const offer = lots[i];
    const start = Math.max(0, Math.ceil((need - tail[i + 1]) / offer.lotWeight));
    const last = Math.min(offer.maximum, Math.ceil(need / offer.lotWeight));
    for (let n = start; n <= last; n++) {
      const count = checked(n * offer.batch);
      const cents = n ? cost(offer, count) : 0;
      const weight = checked(n * offer.lotWeight);
      if (n) selected.push({ offer, count, cents, weight });
      walk(i + 1, need - weight, checked(a + (offer.index ? 0 : cents)),
        checked(b + (offer.index ? cents : 0)), checked(packs + count));
      if (n) selected.pop();
    }
  }
  walk(0, item.required, 0, 0, 0);
  return choices;
}

function allocate(rows, terms) {
  let work = 0;
  const spend = () => { if (++work > 120000) throw new RangeError(limit); };
  const cut = terms.map(term => Math.max(term.minimum, term.delivery ? term.freeFrom ?? 0 : 0));
  let states = new Map([[0, { a: 0, b: 0, weight: 0, packs: 0 }]]);
  for (const row of rows) {
    const options = lineOptions(row, cut, spend);
    const next = new Map();
    for (const prior of states.values()) {
      for (const line of options.values()) {
        spend();
        put(next, { a: checked(prior.a + line.a), b: checked(prior.b + line.b),
          weight: checked(prior.weight + line.weight), packs: checked(prior.packs + line.packs),
          prior, line }, cut);
      }
    }
    states = next;
  }
  return states;
}

function offerResult(state, suppliers, terms) {
  const groups = [];
  let gap = 0, fees = 0;
  for (const [index, supplier] of suppliers.entries()) {
    const goods = index ? state.b : state.a;
    if (!goods) continue;
    const condition = terms[index];
    const missing = Math.max(0, condition.minimum - goods);
    const delivery = deliveryFee(goods, condition);
    gap = checked(gap + missing);
    fees = checked(fees + delivery);
    groups.push({ index, name: supplier.name, goods, missing, delivery, condition });
  }
  const goods = checked(state.a + state.b);
  return { state, groups, goods, gap, fees, total: gap ? null : checked(goods + fees),
    mask: Number(state.a > 0) + 2 * Number(state.b > 0) };
}

function expand(result) {
  const { state, ...info } = result;
  const items = [];
  let required = 0, unverified = 0;
  for (let step = state; step.line; step = step.prior) {
    items.push(step.line);
    required = checked(required + step.line.item.required);
    unverified += step.line.lines.filter(line => line.offer.count === null).length;
  }
  return { ...info, items: items.reverse(), unverified, required, weight: state.weight, packs: state.packs };
}

const rank = (x, y) => x.gap - y.gap || x.total - y.total || x.state.weight - y.state.weight ||
  x.groups.length - y.groups.length || x.state.packs - y.state.packs;

// One best complete allocation per supplier set. Missing or unverified
// inputs never turn into a zero cost or a partly filled winning basket.
export function mixedBasket(catalog, inputs, restrictions = new Map(), strict = false) {
  if (catalog.issue) return { issue: catalog.issue };
  const terms = catalog.suppliers.map(row => deliveryTerms(inputs.get(row.id) ?? {}));
  const unknown = terms.findIndex(t => !t.ready);
  if (unknown >= 0) return { issue: 'Уточните доставку и минимум для «' + catalog.suppliers[unknown].name + '».' };
  try {
    const prepared = preparedItems(catalog, restrictions, strict);
    if (!prepared.rows) return prepared;
    const best = new Map();
    for (const state of allocate(prepared.rows, terms).values()) {
      const row = offerResult(state, catalog.suppliers, terms);
      if (!best.has(row.mask) || rank(row, best.get(row.mask)) < 0) best.set(row.mask, row);
    }
    const results = [...best.values()].sort(rank);
    return { options: results.filter(row => !row.gap).map(expand),
      blocked: results.filter(row => row.gap).map(({ groups, gap }) => ({ groups, gap })) };
  } catch (error) {
    if (error instanceof RangeError) return { issue: error.message };
    throw error;
  }
}

// Need appears only on the first purchase row for an ingredient, including
// when it spans suppliers. The sum column contains no duplicated subtotals.
export function mixedCsv(option, days) {
  if (!option?.items?.length || !safe(option.total) || !option.total || !(days > 0) || !Number.isFinite(days)) return '';
  const num = n => String(n).replace('.', ',');
  const units = n => num(n / 100);
  const money = n => Math.floor(n / 100) + ',' + String(n % 100).padStart(2, '0');
  const rows = [['Поставщик', 'Запас на дней', 'Статья', 'Аромат', 'Бренд', 'Дата цены', 'Нужно г',
    'Фасовка г', 'Пачек', 'Всего г', 'Оценка ₽', 'Партия пачек', 'Наличие пачек', 'Минимум ₽', 'Бесплатно от ₽']];
  const seen = new Set();
  for (const group of option.groups) {
    const name = invoiceCsvText(group.name);
    for (const { item, lines } of option.items) {
      for (const { offer, count, weight, cents } of lines) {
        if (offer.index !== group.index) continue;
        rows.push([name, num(days), 'Товар', invoiceCsvText(item.name), invoiceCsvText(item.brand), offer.date,
          seen.has(item.key) ? '' : units(item.required), units(offer.weight), count, units(weight), money(cents),
          offer.batch, offer.count ?? 'Не уточнено', '', '']);
        seen.add(item.key);
      }
    }
    const { minimum, freeFrom } = group.condition;
    rows.push([name, num(days), 'Доставка', '', '', '', '', '', '', '', money(group.delivery), '', '',
      money(minimum), freeFrom === null ? '' : money(freeFrom)]);
  }
  return '\uFEFF' + rows.map(row => row.join(';')).join('\r\n');
}
