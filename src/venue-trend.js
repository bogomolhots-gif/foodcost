import { venueReport, venueTotals } from './venue-report.js';
import { invoiceCsvText } from './invoice.js';

export const drivers = {
  volume: 'Число продаж',
  menu: 'Выручка на чашу',
  recipe: 'Затраты по рецептам',
  stock: 'Отклонение от норм',
};
const keys = Object.keys(drivers);
const safe = n => Number.isSafeInteger(n) && Math.abs(n) <= Number.MAX_SAFE_INTEGER / 2;
const overflow = 'Слишком большие суммы для точного сравнения.';

// The ledger already resolved timestamps to local dates. Subtract calendar
// days without DST changing the length of a week.
export function gapDays(first, last) {
  return (Date.parse(last.day) - Date.parse(first.day)) / 86400000 - last.days;
}

export function earlierGroups(ledger, last) {
  return ledger.groups.filter(group => group.days === last.days && gapDays(group, last) >= 0);
}

// Revalue the former sales mix at today's volume. Keep the ratio exact until
// rounding the three non-negative totals to kopecks, never a per-bowl rate.
function effects(before, after) {
  const count = BigInt(before.count);
  const scale = value => Number((BigInt(value) * BigInt(after.count) + count / BigInt(2)) / count);
  const revenue = scale(before.revenue), recipe = scale(before.recipe), measured = scale(before.measured);
  if (![revenue, recipe, measured].every(safe)) return null;
  const factors = {
    volume: (revenue - measured) - before.remaining,
    menu: after.revenue - revenue,
    recipe: recipe - after.recipe,
    stock: (measured - recipe) - after.variance,
  };
  return checked(before, after, factors);
}

function checked(before, after, factors) {
  const delta = after.remaining - before.remaining;
  let sum = 0;
  for (const key of keys) {
    sum += factors[key];
    if (!safe(factors[key]) || !Number.isSafeInteger(sum)) return null;
  }
  return safe(delta) && delta === sum ? { before, after, factors, delta } : null;
}

function combined(included) {
  const before = venueTotals(included.map(row => row.before));
  const after = venueTotals(included.map(row => row.after));
  if (!before || !after) return null;
  const factors = {};
  for (const key of keys) {
    factors[key] = 0;
    for (const row of included) {
      factors[key] += row.factors[key];
      if (!safe(factors[key])) return null;
    }
  }
  return checked(before, after, factors);
}

// Both reports use the same immutable ledger, so index identifies one station
// even if several venues have exactly the same display name.
export function venueTrend(ledger, first, last, excluded = new Set()) {
  const result = { first, last, included: [], skipped: [], totals: null };
  if (!first || !last || !ledger.groups.includes(last) || !earlierGroups(ledger, last).includes(first)) {
    return { ...result, issue: 'Нужны два непересекающихся периода одинаковой длины.' };
  }
  const prior = venueReport(ledger, first, excluded);
  const current = venueReport(ledger, last, excluded);
  for (const { index, name, reason, values, periodId } of current.rows) {
    const old = prior.rows[index];
    let problem = reason ? 'Сейчас · ' + reason : old.reason ? 'Ранее · ' + old.reason : '';
    if (!problem && (!old.periodId || !periodId || old.periodId === periodId)) {
      problem = 'Не удалось отличить два закрытия. Проверьте копии периодов.';
    }
    const pair = problem ? null : effects(old.values, values);
    if (!pair) result.skipped.push({ index, name, reason: problem || overflow });
    else result.included.push({ index, name, ...pair });
  }
  result.included.sort((a, b) => a.delta - b.delta || a.index - b.index);
  if (result.included.length < 2) result.issue = 'Для итога сети нужны хотя бы две точки с данными за оба периода.';
  else {
    result.totals = combined(result.included);
    if (!result.totals) result.issue = overflow;
  }
  return result;
}

export function venueTrendCsv(report) {
  if (!report.totals) return '';
  const money = n => String(n / 100).replace('.', ',');
  const period = values => [values.count, money(values.revenue), money(values.recipe),
    money(values.measured), money(values.remaining)];
  const fields = ['Продано шт.', 'Выручка по меню ₽', 'Затраты по рецептам ₽', 'Затраты с замерами ₽', 'Вклад ₽'];
  const header = ['Заведение', 'Ранее', 'Сейчас', 'Дней в периоде', 'Участие',
    ...['Ранее', 'Сейчас'].flatMap(label => fields.map(field => label + ' · ' + field)),
    ...keys.map(key => 'Влияние · ' + drivers[key] + ' ₽'), 'Изменение вклада ₽'];
  const rows = [...report.included, ...report.skipped].map(row => [
    invoiceCsvText(row.name), report.first.day, report.last.day, report.last.days,
    invoiceCsvText(row.reason || 'Учтено'),
    ...(row.reason ? Array(header.length - 5).fill('') : [
      ...period(row.before), ...period(row.after), ...keys.map(key => money(row.factors[key])), money(row.delta),
    ]),
  ].join(';'));
  return '\uFEFF' + [header.join(';'), ...rows].join('\r\n');
}
