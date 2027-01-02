import { addAmount, computeShelf, flavorFromKey, r2 } from './calc.js';
import { invoiceCsvText } from './invoice.js';
import { lossBasis } from './menu-basis.js';

const safe = n => Number.isSafeInteger(n) && Math.abs(n) <= Number.MAX_SAFE_INTEGER / 8;
const positive = n => safe(n) && n > 0;
const amount = n => Number.isFinite(n) && n >= 0;
const keyOk = key => typeof key === 'string' && key.trim() && !/[\u0000-\u001f]/u.test(key);
const unavailable = { issue: 'Данные ведомости неполны или относятся к другой точке.' };
const invalidPeriod = { issue: 'Период изменился. Верните прежний срок или проверьте ведомость перед удалением.' };
const overflow = { issue: 'Слишком большие значения. Уточните вес, цены и кассу.' };
const value = (grams, rate) => grams === 0 ? 0 : rate === null ? null : cents(grams * rate);
const item = key => flavorFromKey(key) ?? { name: key, brand: '' };
const tuple = row => JSON.stringify([row.key, row.day, row.shift]);
const order = (a, b) => a.day - b.day || a.shift - b.shift;

function cents(n) {
  if (!Number.isFinite(n)) return null;
  const c = Math.round(r2(n) * 100);
  return safe(c) ? c : null;
}

function validEntry(entry) {
  return keyOk(entry?.key) && positive(entry.day) && positive(entry.shift) &&
    amount(entry.grams) && r2(entry.grams) === entry.grams && safe(Math.round(entry.grams * 100));
}

function validate(basis, venue) {
  if (!venue || basis?.venue !== venue || basis.version !== 1 || !Array.isArray(basis.rows)) return unavailable;
  const { book, days, anchor } = basis;
  if (!positive(days)) return { issue: 'Укажите целое число дней на вкладке «2 Остатки».' };
  if (book === null) return { entries: [] };
  if (book?.version !== 1 || book.venue !== venue || !Array.isArray(book.entries) || !book.entries.length ||
    !book.entries.every(validEntry) || new Set(book.entries.map(tuple)).size !== book.entries.length) return unavailable;
  if (book.days !== days || book.anchor !== anchor || book.entries.some(entry => entry.day > days)) return invalidPeriod;
  return book;
}

function readProducts(rows) {
  const products = new Map();
  for (const data of rows) {
    if (!Array.isArray(data) || data.length !== 4) return null;
    const [key, used, rate, plan] = data;
    if (!keyOk(key) || products.has(key) || [used, rate, plan].some(n => n !== null && !amount(n))) return null;
    products.set(key, { key, ...item(key), used, rate, plan, entries: [] });
  }
  return products;
}

// Exact same period boundary as the menu report. Never add a loss on top of
// measured cost. Show the difference in rounded line totals separately.
function reconcile(rows, logged, sales, adjustment) {
  if (!sales || rows.some(row => row.problem || row.restCost === null ||
    row.used === null || row.plan === null || (row.rate === null && (row.used || row.plan)))) return null;
  const [revenue, cost, remaining, after] = [sales.revenue, sales.cost, sales.remaining, sales.afterCount].map(cents);
  if (![revenue, cost, remaining, after].every(safe) || revenue <= 0 || cost < 0 ||
      revenue - cost !== remaining || after > revenue || logged === null) return null;
  const lineCosts = rows.map(row => value(row.delta, row.rate));
  if (!lineCosts.every(safe) || !safe(cents(adjustment)) ||
      lineCosts.reduce((sum, n) => sum + n, 0) + cents(adjustment) !== remaining - after) return null;
  const unexplained = rows.reduce((sum, row) => sum + row.restCost, 0);
  const rounding = remaining - after - logged - unexplained;
  if (!safe(unexplained) || !safe(rounding)) return null;
  return { revenue, cost, remaining, logged, unexplained, rounding, after };
}

// All monetary results are integer kopecks. A product's running total is
// rounded in chronological shift order so penny ties never double-count.
export function shiftReport(venue, basis, sales) {
  const book = validate(basis, venue);
  if (book.issue) return book;
  const products = readProducts(basis.rows);
  if (!products) return unavailable;
  const entries = book.entries.map((entry, index) => ({ ...entry, index })).sort(order);
  for (const entry of entries) {
    if (!products.has(entry.key)) products.set(entry.key, { key: entry.key, ...item(entry.key),
      used: null, rate: null, plan: null, entries: [], removed: true });
    products.get(entry.key).entries.push(entry);
  }
  const rows = [...products.values()];
  for (const row of rows) {
    let ticks = 0, prior = 0;
    const { used, plan, rate } = row;
    for (const entry of row.entries) {
      ticks += Math.round(entry.grams * 100);
      if (!safe(ticks)) return overflow;
      const current = value(ticks / 100, rate);
      if (current === null && rate !== null) return overflow;
      entry.cost = current === null ? null : current - prior;
      entry.name = row.name;
      entry.brand = row.brand;
      prior = current;
    }
    row.logged = row.entries.length ? ticks / 100 : null;
    row.loggedCost = row.entries.length ? prior : null;
    row.problem = row.removed ? 'Позиции больше нет на полке'
      : used === null ? 'Проверьте начальный вес и замер'
      : ticks / 100 > used ? 'Потери больше расхода. Проверьте записи.' : '';
    row.delta = used === null || plan === null ? null : addAmount(used, -plan);
    row.rest = row.delta === null || row.problem ? null : addAmount(row.delta, -ticks / 100);
    row.restCost = row.rest === null ? null : value(row.rest, rate);
    if (row.rest !== null && rate !== null && row.restCost === null) return overflow;
    for (const entry of row.entries) entry.problem = row.problem;
  }

  const shifts = [];
  let total = 0, cost = 0;
  for (const entry of entries) {
    let shift = shifts.at(-1);
    if (!shift || order(shift, entry)) {
      shift = { day: entry.day, shift: entry.shift, grams: 0, cost: 0, entries: [] };
      shifts.push(shift);
    }
    shift.entries.push(entry);
    shift.grams = addAmount(shift.grams, entry.grams);
    total = addAmount(total, entry.grams);
    if (entry.problem) shift.problem = true;
    if (entry.cost === null) shift.cost = cost = null;
    else {
      if (shift.cost !== null) shift.cost += entry.cost;
      if (cost !== null) cost += entry.cost;
    }
    if ((cost !== null && !safe(cost)) || !safe(Math.round(total * 100))) return overflow;
  }
  const conflict = shifts.some(s => s.problem);
  const balance = !conflict && rows.length ? reconcile(rows, cost, sales, basis.rounding) : null;
  rows.sort((a, b) => Number(!!b.problem) - Number(!!a.problem) || Math.abs(b.rest) - Math.abs(a.rest));
  return { rows, entries, shifts, conflict, days: basis.days, balance,
    total: entries.length && !conflict ? total : null, cost: entries.length && !conflict ? cost : null };
}

export function closedShiftReport(venue, period) {
  const basis = period?.losses;
  if (!basis) return { issue: 'При закрытии не было ведомости потерь. Распределить расход по сменам по общим итогам нельзя.' };
  if (!period.id || basis.periodId !== period.id || period.days !== basis.days || !basis.book) return unavailable;
  return shiftReport(venue, basis, period.soldMenu);
}

const number = s => typeof s === 'string' && /^\d+$/u.test(s.trim()) ? Number(s) : null;
const grams = s => typeof s === 'string' && /^\d+(?:[.,]\d{1,2})?$/u.test(s.trim()) ? Number(s.replace(',', '.')) : null;

// Recompute the limits from the same immutable station snapshot that will
// be passed to saveOperation. No caller-supplied price or inventory row.
export function changeLoss(station, input, index = -1) {
  const basis = lossBasis(station, computeShelf(station));
  const book = validate(basis, station.venueId);
  if (book.issue) return book;
  const entries = [...book.entries];
  if (!Number.isSafeInteger(index) || index < -1 || index >= entries.length) return unavailable;
  if (index >= 0) entries.splice(index, 1);
  if (input === null && index < 0) return unavailable;
  if (input !== null) {
    const entry = { key: input?.key, day: number(input?.day), shift: number(input?.shift), grams: grams(input?.grams) };
    if (!positive(entry.day) || entry.day > basis.days) return { issue: 'Укажите день от 1 до ' + basis.days + '.' };
    if (!positive(entry.shift)) return { issue: 'Укажите номер смены за день от 1.' };
    if (!validEntry(entry)) return { issue: 'Укажите измеренный вес от 0 г с точностью до 0,01 г.' };
    if (entries.some(other => tuple(entry) === tuple(other))) return { issue: 'У этой позиции уже есть замер за смену. Исправьте существующую запись.' };
    const product = readProducts(basis.rows)?.get(entry.key);
    if (!product || product.used === null) return { issue: 'Сначала проверьте начальный вес и остаток.' };
    const prior = entries.reduce((sum, row) => row.key === entry.key ? sum + Math.round(row.grams * 100) : sum, 0);
    const sum = prior + Math.round(entry.grams * 100);
    if (!safe(sum) || sum / 100 > product.used) return { issue: 'Сумма потерь по позиции превышает расход по замеру.' };
    if (product.rate !== null && value(sum / 100, product.rate) === null) return overflow;
    entries.push(entry);
  }
  const shiftLosses = entries.length ? { version: 1, venue: station.venueId, days: basis.days,
    anchor: basis.anchor, entries } : null;
  return { next: { ...station, shiftLosses } };
}

export function shiftCsv(report) {
  if (!report?.entries?.length || report.conflict) return '';
  const num = n => n === null ? '' : String(n).replace('.', ',');
  return '\uFEFF' + ['День периода;Смена;Аромат;Бренд;Потери, г;По цене полки, ₽',
    ...report.entries.map(e => [e.day, e.shift, invoiceCsvText(e.name), invoiceCsvText(e.brand),
      num(e.grams), num(e.cost === null ? null : e.cost / 100)].join(';'))].join('\r\n');
}

export function undoLoss(station, undo) {
  if (station !== undo?.after || station.venueId !== undo.before?.venueId) return unavailable;
  return { next: { ...station, shiftLosses: undo.before.shiftLosses } };
}
