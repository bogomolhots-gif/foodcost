import { addAmount, flavorFromKey, r2 } from './calc.js';
import { invoiceCsvText } from './invoice.js';
import { cents, recipeCost, safe } from './menu-basis.js';

// All public monetary amounts here are signed integer kopecks. Reprice the
// complete quantity at each step. Rounding the unit price changes the result.
const overflow = new RangeError('Суммы слишком велики для точного разбора себестоимости.');
function checked(value) {
  if (!safe(value)) throw overflow;
  return value;
}
function amount(rubles) {
  if (!Number.isFinite(rubles) || rubles < 0) throw overflow;
  return checked(cents(r2(rubles)));
}
function combine(target, values) {
  for (const [key, value] of Object.entries(values)) {
    target[key] = checked((target[key] ?? 0) + checked(value));
  }
}
function reconcile(delta, effects, lines) {
  const sum = Object.values(effects).reduce((a, b) => checked(a + b), 0);
  const rounding = checked(delta - sum);
  // Only differences between rounding individual ingredients and whole
  // positions belong here. Never use a rounding line to hide missing data.
  if (Math.abs(rounding) > lines + 2) throw overflow;
  if (rounding) effects.rounding = rounding;
}
function attempt(calculate) {
  try {
    return calculate();
  } catch (error) {
    if (error !== overflow) throw error;
    return { issue: error.message };
  }
}

function label(key) {
  const product = flavorFromKey(key);
  return product ? product.name + ' · ' + product.brand : key;
}
const priority = (a, b) => Math.abs(b.delta) - Math.abs(a.delta);

// For a sold recipe the weights are per bowl at the NEW number of sales.
// For a stock comparison they are the actual period weights, never multiplied
// by sales again. A new component with no old rate cannot be repriced.
function ingredient(key, oldG, newG, oldRate, newRate, count) {
  const before = oldG ? amount(oldG * oldRate * count) : 0;
  const after = newG ? amount(newG * newRate * count) : 0;
  const delta = checked(after - before);
  const row = { key, name: label(key), oldG, newG, oldRate, newRate, delta };
  if (oldRate === undefined) return { ...row, effects: { unresolved: delta } };
  if (!newG) return { ...row, effects: { weight: delta } };
  const atOldRate = amount(newG * oldRate * count);
  return { ...row, effects: { weight: atOldRate - before, rate: after - atOldRate } };
}

function recipeChange({ id, before, after }, first, second) {
  const delta = checked((after?.cost ?? 0) - (before?.cost ?? 0));
  const result = { id, before, after, delta };
  if (!before || !after) return { ...result, effects: { range: delta }, parts: [] };
  const n = after.count;
  const base = checked(recipeCost(before.parts, n, first.extras));
  const effects = { volume: base - before.cost, extras: amount(second.extras * n) - amount(first.extras * n) };
  const start = new Map(before.parts), end = new Map(after.parts);
  const keys = new Set([...start.keys(), ...end.keys()]);
  const parts = [];
  for (const key of keys) {
    const row = ingredient(key, start.get(key) ?? 0, end.get(key) ?? 0,
      first.rates.get(key), second.rates.get(key), n);
    combine(effects, row.effects);
    parts.push(row);
  }
  reconcile(delta, effects, parts.length);
  return { ...result, effects, parts: parts.sort(priority) };
}

function planned({ rows, first, second }) {
  const effects = {};
  const items = rows.map(row => recipeChange(row, first.details, second.details));
  for (const row of items) combine(effects, row.effects);
  const delta = checked(second.cost - first.cost);
  if (Object.values(effects).reduce((a, b) => checked(a + b), 0) !== delta) throw overflow;
  return { before: first.cost, after: second.cost, delta, effects, rows: items.sort(priority) };
}

const finite = value => Number.isFinite(value) && value >= 0;
// Missing optional detail is normal for older periods. Reject duplicates,
// unknown keys and totals that fail to reproduce the closure after rounding.
function checkedUsage(stock, rates, overhead, total) {
  const data = stock.usage;
  if (!Array.isArray(data?.rows) || data.rows.length !== rates.size ||
      !finite(data.otherG) || !finite(data.otherRub) || (!data.otherG && data.otherRub)) return null;
  let grams = data.otherG, rubles = data.otherRub;
  const weights = new Map();
  for (const pair of data.rows) {
    if (!Array.isArray(pair) || pair.length !== 2) return null;
    const [key, weight] = pair;
    if (!rates.has(key) || weights.has(key) || !finite(weight)) return null;
    weights.set(key, weight);
    grams = addAmount(grams, weight);
    rubles += weight * rates.get(key);
  }
  if (!finite(grams) || !finite(rubles + overhead) || r2(grams) !== stock.grams ||
      r2(rubles) !== stock.rubles || cents(r2(rubles + overhead)) !== total) return null;
  return { weights, otherRub: data.otherRub };
}

function measuredPeriod({ stock, details, count, revenue, cost }) {
  if (stock.missing !== 0) return { issue: 'Нет подтверждения полного замера полки.' };
  if (stock.usage === null) return { issue: 'Не подтверждены исходные веса или цены полки.' };
  if (stock.coverage !== undefined && (stock.coverage?.used?.estimatedG !== 0 ||
      stock.coverage?.used?.unknownG !== 0)) return { issue: 'Есть расход без точной цены.' };
  const balance = cents(stock.afterCount), tobacco = cents(stock.rubles);
  if (balance === null || tobacco === null || tobacco < 0 || !finite(stock.grams) ||
      r2(stock.grams) !== stock.grams) return { issue: 'Нет достоверной суммы и веса расхода по замерам.' };
  const total = checked(revenue - balance);
  const overhead = details.extras * count;
  const extras = amount(overhead);
  // The closing report rounds tobacco + extras together, while usedRub
  // contains only rounded tobacco. This can account for one kopeck.
  if (total < 0 || Math.abs(total - tobacco - extras) > 1)
    return { issue: 'Затраты по замерам не сходятся с закрытием.' };
  const usage = checkedUsage(stock, details.rates, overhead, total);
  return { total, variance: checked(total - cost), extras, usage, tobacco,
    grams: stock.grams, broken: !!stock.usage && !usage };
}

function measured({ first, second }) {
  const start = measuredPeriod(first), end = measuredPeriod(second);
  if (start.issue || end.issue) return { issue: start.issue ? 'Первый период. ' + start.issue : 'Второй период. ' + end.issue };
  const before = start.total, after = end.total, delta = checked(after - before);
  const variance = checked(end.variance - start.variance);
  const result = { before, after, delta, variance, oldVariance: start.variance, newVariance: end.variance,
    oldG: start.grams, newG: end.grams };
  const effects = { extras: end.extras - start.extras };
  if (!start.usage || !end.usage) {
    effects.unresolved = end.tobacco - start.tobacco;
    reconcile(delta, effects, 1);
    const note = start.broken || end.broken
      ? 'Детализация расхода не сходится с закрытием. Используем только проверенные итоги.'
      : 'Нет полного расхода по ароматам хотя бы в одном закрытии. Влияние цены и веса не разделено.';
    return { ...result, effects, note, rows: [] };
  }
  // An absent key in the other period is not evidence of zero usage.
  // Keep the entire value of non-matching keys in the undistributed amount.
  let oldOther = start.usage.otherRub, newOther = end.usage.otherRub;
  const rows = [];
  for (const [key, oldG] of start.usage.weights) {
    const oldRate = first.details.rates.get(key);
    if (!end.usage.weights.has(key)) {
      oldOther += oldG * oldRate;
      continue;
    }
    const row = ingredient(key, oldG, end.usage.weights.get(key), oldRate, second.details.rates.get(key), 1);
    combine(effects, row.effects);
    rows.push(row);
  }
  for (const [key, newG] of end.usage.weights) {
    if (!start.usage.weights.has(key)) newOther += newG * second.details.rates.get(key);
  }
  const outside = { before: amount(oldOther), after: amount(newOther) };
  if (oldOther || newOther || !rows.length) effects.unresolved = outside.after - outside.before;
  reconcile(delta, effects, rows.length + 1);
  return { ...result, effects, rows: rows.sort(priority), outside };
}

// The two views are independent cost bridges. Neither is added to the
// contribution factors. Both depend only on compareMenuPeriods' validated pair.
export function menuCostChanges(report) {
  if (!report?.rows?.length) return null;
  return { plan: attempt(() => planned(report)), stock: attempt(() => measured(report)) };
}

export const planDrivers = {
  volume: 'Количество продаж', weight: 'Состав и вес', rate: 'Цена грамма', extras: 'Прочее по плану',
  range: 'Продажи в одном периоде', unresolved: 'Без прежней цены', rounding: 'Округление',
};
export const stockDrivers = {
  weight: 'Расход табака', rate: 'Цена грамма', extras: 'Прочее за период',
  unresolved: 'Не распределено', rounding: 'Округление',
};

// One line per sold recipe. No subtotals, shelf keys or private measurements.
export function menuCostCsv(plan, names, first, second) {
  if (!plan?.rows?.length) return '';
  const rub = amount => amount === undefined ? '' : (amount / 100).toFixed(2).replace('.', ',');
  const headers = ['Рецепт (нынешнее название)', 'Первое закрытие', 'Второе закрытие',
    'Затраты по рецепту раньше, ₽', 'Затраты по рецепту теперь, ₽', 'Изменение затрат, ₽',
    ...Object.values(planDrivers).map(label => label + ', ₽')];
  return '\uFEFF' + [headers.map(invoiceCsvText).join(';'), ...plan.rows.map(row => [
    invoiceCsvText(names.get(row.id)), invoiceCsvText(first), invoiceCsvText(second),
    rub(row.before?.cost), rub(row.after?.cost), rub(row.delta),
    ...Object.keys(planDrivers).map(key => rub(row.effects[key])),
  ].join(';'))].join('\r\n');
}
