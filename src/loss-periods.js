import { r2 } from './calc.js';
import { closingDay } from './closing-day.js';
import { invoiceCsvText } from './invoice.js';
import { cents, safe, validId } from './menu-basis.js';
import { closedShiftReport } from './shift-losses.js';

const overflow = { issue: 'Значения слишком велики для точного сравнения.' };
const ticks = grams => Math.round(grams * 100);
const missing = 'Нет записи';
const noPrice = 'Нет цены для оценки потерь';
const unresolved = 'Нет прежней цены для разделения';

function read(venue, period) {
  const report = closedShiftReport(venue, period);
  if (report.issue) return report;
  if (report.conflict) return { issue: 'В ведомости есть конфликт с замерами полки.' };
  const rows = new Map();
  for (const row of report.rows) {
    if (row.logged === null) continue;
    rows.set(row.key, { name: row.name, brand: row.brand, grams: row.logged,
      shifts: row.entries.length, rate: row.rate, cost: row.loggedCost });
  }
  return { rows, summary: { shifts: report.shifts.length, days: report.days,
    grams: report.total, cost: report.cost, count: rows.size } };
}

// Reprice the second period's full measured weight at the first shelf rate.
// Round that intermediate amount once per product, just like closedShiftReport.
// Differences of these three integer amounts telescope to the last kopeck.
function contribution(key, before, after) {
  const { name, brand } = before ?? after;
  const row = { key, name, brand, before, after, grams: null, delta: null };
  if (!before || !after) return { ...row, reason: missing + (before ? ' во втором периоде' : ' в первом периоде') };
  row.grams = (ticks(after.grams) - ticks(before.grams)) / 100;
  if (before.cost === null || after.cost === null) return { ...row, reason: noPrice };
  row.delta = after.cost - before.cost;
  // Zero grams are worth zero even without a price. When they become
  // nonzero the old price cannot be inferred from the current shelf.
  if (before.rate === null && after.grams > 0) return { ...row, unresolved: row.delta, reason: unresolved };
  const repriced = after.grams ? after.grams * before.rate : 0;
  if (!Number.isFinite(repriced)) return overflow;
  const intermediate = cents(r2(repriced));
  if (intermediate === null) return overflow;
  return { ...row, volume: intermediate - before.cost, price: after.cost - intermediate };
}

export function compareLossPeriods(history, venue, from = 1, to = 0) {
  const a = history?.[from], b = history?.[to];
  if (!Array.isArray(history) || !validId(venue) || !Number.isInteger(from) || !Number.isInteger(to) ||
      to < 0 || from <= to || !validId(a?.id) || !validId(b?.id) || a.id === b.id ||
      [a.id, b.id].some(id => history.filter(period => period?.id === id).length !== 1)) {
    return { issue: 'Выберите два разных закрытия этой точки.' };
  }
  const first = read(venue, a), second = read(venue, b);
  if (first.issue || second.issue) return { issue: first.issue ? 'Первый период. ' + first.issue : 'Второй период. ' + second.issue };
  const earlier = closingDay(a.closedAt), later = closingDay(b.closedAt);
  if (!earlier || !later || earlier > later || (earlier === later && (a.closedAt.length === 10 ||
      b.closedAt.length === 10 || Date.parse(a.closedAt) >= Date.parse(b.closedAt)))) {
    return { issue: 'Нужны две даты закрытия с подтверждённым порядком.' };
  }
  const keys = new Set([...first.rows.keys(), ...second.rows.keys()]);
  const rows = [];
  let common = 0, compared = 0, oldWeight = 0, newWeight = 0;
  const totals = { before: 0, after: 0, volume: 0, price: 0, unresolved: 0, unsplit: 0 };
  for (const key of keys) {
    const row = contribution(key, first.rows.get(key), second.rows.get(key));
    if (row.issue) return row;
    rows.push(row);
    if (row.grams === null) continue;
    common++;
    oldWeight += ticks(row.before.grams);
    newWeight += ticks(row.after.grams);
    if (!safe(oldWeight) || !safe(newWeight)) return overflow;
    if (row.delta === null) continue;
    compared++;
    totals.before += row.before.cost;
    totals.after += row.after.cost;
    if (row.unresolved !== undefined) {
      totals.unresolved += row.unresolved;
      totals.unsplit++;
    } else {
      totals.volume += row.volume;
      totals.price += row.price;
    }
    if (!Object.values(totals).every(safe)) return overflow;
  }
  totals.delta = totals.after - totals.before;
  if (totals.volume + totals.price + totals.unresolved !== totals.delta) return overflow;
  // Only rank priced pairs. Missing amounts or entries never become zero.
  rows.sort((a, b) => (b.delta === null ? -1 : Math.abs(b.delta)) - (a.delta === null ? -1 : Math.abs(a.delta)));
  return { first: first.summary, second: second.summary, rows, compared, common,
    weight: common ? { before: oldWeight / 100, after: newWeight / 100, delta: (newWeight - oldWeight) / 100 } : null,
    totals: compared ? totals : null, preliminary: a.preliminary !== false || b.preliminary !== false };
}

export function lossPeriodsCsv(report, first, second) {
  if (!report.rows) return '';
  const number = value => value == null ? '' : String(value).replace('.', ',');
  const money = value => value == null ? '' : number((value / 100).toFixed(2));
  const fields = value => [number(value?.shifts), number(value?.grams), number(value?.rate), money(value?.cost)];
  return '\uFEFF' + [
    ['Аромат', 'Бренд', 'Первое закрытие', 'Второе закрытие',
      ...['Было', 'Стало'].flatMap(title => ['смен с записью', 'г', '₽/г', 'потери, ₽'].map(field => title + ' · ' + field)),
      'Разница, г', 'Разница, ₽', 'Вес, ₽', 'Цена, ₽', 'Без разделения, ₽', 'Ограничение', 'Предварительно'].join(';'),
    ...report.rows.map(row => [invoiceCsvText(row.name), invoiceCsvText(row.brand),
      invoiceCsvText(first), invoiceCsvText(second), ...fields(row.before), ...fields(row.after),
      number(row.grams), money(row.delta), money(row.volume), money(row.price), money(row.unresolved),
      row.reason ?? '', report.preliminary ? 'да' : 'нет'].join(';')),
  ].join('\r\n');
}
