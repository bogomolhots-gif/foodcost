import { r2 } from './calc.js';
import { invoiceCsvText } from './invoice.js';
import { closingDay } from './closing-day.js';
import { safe, validId, cents, recipeCost, validateRows } from './menu-basis.js';
export { menuBasis } from './menu-basis.js';

function readPeriod(period, venue) {
  const { soldMenu: sold, menuBasis: basis, factHookahs: count } = period;
  if (basis && basis.venue !== venue) return { issue: 'Детализация относится к другой точке.' };
  if (!sold) return { issue: 'При закрытии не сохранена сверка меню.' };
  if (period.salesRecorded !== true || !safe(count) || count <= 0) return { issue: 'Нет подтверждённого числа продаж.' };
  if (period.preliminary !== false) return { issue: 'Расчёт предварительный или не проверен.' };
  if (!closingDay(period.closedAt) || !Number.isSafeInteger(period.days) || period.days < 1)
    return { issue: 'Нужны дата закрытия и длительность в днях.' };
  const revenue = cents(sold.revenue), cost = cents(sold.cost), balance = cents(sold.remaining);
  if (revenue === null || revenue < count || cost === null || cost < 0 || balance !== revenue - cost ||
      sold.foodCost !== r2(100 * cost / revenue)) return { issue: 'Итоги продаж и затрат не сходятся.' };
  const details = validateRows(basis, count, revenue, cost);
  const stock = { missing: period.unmeasuredCount, coverage: period.priceCoverage, afterCount: sold.afterCount,
    grams: period.usedG, rubles: period.usedRub, usage: details ? basis.usage : undefined };
  return { count, revenue, cost, balance, details, stock, broken: !!basis && !details };
}

export const factors = {
  volume: 'Число продаж', price: 'Цена меню', recipe: 'Состав и вес',
  costs: 'Себестоимость', combined: 'Состав и затраты вместе', range: 'Продажи только в одном периоде',
};

function breakdown(before, after, first, second) {
  if (!before || !after) return { range: after ? after.balance : -before.balance };
  const n = after.count;
  const initialCost = recipeCost(before.parts, n, first.extras);
  if (initialCost === null || !safe(before.price * n)) return null;
  const volume = (n - before.count) * before.price - (initialCost - before.cost);
  const price = (after.price - before.price) * n;
  // Value the new recipe at the old rates, then change the rates. An
  // ingredient may not have had a recorded rate in the first period.
  if (after.parts.some(([key]) => !first.rates.has(key))) return { volume, price, combined: initialCost - after.cost };
  const intermediate = recipeCost(after.parts, n, first.extras, first.rates);
  if (intermediate === null) return null;
  return { volume, price, recipe: initialCost - intermediate, costs: intermediate - after.cost };
}

const issue = 'Суммы слишком велики для точного сравнения.';
const sum = values => Object.values(values).reduce((a, b) => a + b, 0);

// Index zero is the most recently closed period. Both come from the same
// venue history. Never use live recipes, prices or stock to fill a missing row.
export function compareMenuPeriods(history, venue, from = 1, to = 0) {
  const a = history?.[from], b = history?.[to];
  if (!validId(venue) || !a || !b || from <= to || !validId(a.id) || !validId(b.id) || a.id === b.id ||
      a.closedAt === b.closedAt) {
    return { issue: 'Выберите два разных закрытия в порядке от раннего к позднему.' };
  }
  const first = readPeriod(a, venue), second = readPeriod(b, venue);
  if (first.issue || second.issue) return { issue: first.issue ? 'Первый период. ' + first.issue : 'Второй период. ' + second.issue };
  const earlier = closingDay(a.closedAt), later = closingDay(b.closedAt);
  if (earlier > later || (earlier === later && (a.closedAt.length === 10 || b.closedAt.length === 10 ||
      Date.parse(a.closedAt) >= Date.parse(b.closedAt)))) return { issue: 'Не удалось подтвердить порядок закрытия периодов.' };
  const difference = second.balance - first.balance;
  const summary = { first, second, difference, differentDays: a.days !== b.days };
  if (!first.details || !second.details) return { ...summary, note: first.broken || second.broken
    ? 'Детализация не сходится с закрытием. Показаны только сводные суммы.'
    : 'В одном из периодов нет строк по рецептам. Для разбора нужны два закрытия с детализацией продаж.' };
  const ids = new Set([...first.details.items.keys(), ...second.details.items.keys()]);
  const rows = [], totals = {};
  for (const id of ids) {
    const before = first.details.items.get(id), after = second.details.items.get(id);
    const delta = (after?.balance ?? 0) - (before?.balance ?? 0);
    const effects = breakdown(before, after, first.details, second.details);
    if (!effects || !Object.values(effects).every(safe) || !safe(delta) || sum(effects) !== delta) return { issue };
    for (const [key, amount] of Object.entries(effects)) {
      totals[key] = (totals[key] ?? 0) + amount;
      if (!safe(totals[key])) return { issue };
    }
    rows.push({ id, before, after, delta, effects });
  }
  if (sum(totals) !== difference || rows.reduce((s, row) => s + row.delta, 0) !== difference) return { issue };
  rows.sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta));
  return { ...summary, totals, rows };
}

// Names are current captions only. An absent ID never inherits another
// recipe's title or prices, even when a new recipe has the same spelling.
export function menuPeriodNames(rows, menu) {
  const names = new Map(menu.map(recipe => [recipe.id, recipe.name]));
  return new Map(rows.map(({ id }, index) => [id, names.get(id) || 'Вне меню №' + (index + 1)]));
}

export function menuPeriodCsv(report, names, first, second) {
  if (!report.rows) return '';
  const rub = amount => amount === undefined ? '' : (amount / 100).toFixed(2).replace('.', ',');
  const fields = row => row ? [row.count, rub(row.price), rub(row.cost), rub(row.balance)] : [0, '', '', ''];
  return '\uFEFF' + [
    ['Рецепт (нынешнее название)', 'Первое закрытие', 'Второе закрытие',
      ...['Было', 'Стало'].flatMap(label => ['чаш', 'цена, ₽', 'затраты, ₽', 'вклад, ₽'].map(title => label + ' · ' + title)),
      'Изменение вклада, ₽', ...Object.values(factors).map(name => name + ', ₽')].join(';'),
    ...report.rows.map(row => [invoiceCsvText(names.get(row.id)), invoiceCsvText(first), invoiceCsvText(second),
      ...fields(row.before), ...fields(row.after), rub(row.delta),
      ...Object.keys(factors).map(key => rub(row.effects[key]))].join(';')),
  ].join('\r\n');
}
