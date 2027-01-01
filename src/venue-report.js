import { r2, validPurchaseDate } from './calc.js';
import { invoiceCsvText } from './invoice.js';
import { dateForPurchaseForm } from './supplier-prices.js';

const dateLabel = day => day.split('-').reverse().join('.');
const safeCents = amount => Number.isSafeInteger(amount) && Math.abs(amount) <= Number.MAX_SAFE_INTEGER / 2;

function cents(value) {
  if (!Number.isFinite(value) || r2(value) !== value) return null;
  const amount = Math.round(value * 100);
  return safeCents(amount) ? amount : null;
}

// Match the history dialog: calendar dates are local dates as written.
// ISO timestamps are displayed in the device's current time zone.
export function closingDay(raw) {
  if (typeof raw !== 'string' || !validPurchaseDate(raw.slice(0, 10))) return null;
  if (raw.length === 10) return raw;
  if (!/^\d{4}-\d\d-\d\dT(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d+)?)?(?:Z|[+-]\d\d:\d\d)?$/u.test(raw)) return null;
  const day = dateForPurchaseForm(new Date(raw));
  return validPurchaseDate(day) ? day : null;
}

// All operands are integer kopecks, including the balance after stocktaking.
// Net variance may be negative. A percentage is always computed from sums.
function metrics(count, revenue, recipe, measured) {
  return {
    count, revenue, recipe, measured, remaining: revenue - measured, variance: measured - recipe,
    recipeRate: r2(100 * recipe / revenue), measuredRate: r2(100 * measured / revenue),
    change: r2(100 * (measured - recipe) / revenue),
  };
}

function closedMenu(snapshot) {
  const count = snapshot.factHookahs;
  const menu = snapshot.soldMenu;
  if (!menu) return { reason: 'При закрытии не сохранён расчёт проданного меню.' };
  if (snapshot.salesRecorded !== true || !Number.isSafeInteger(count) || count <= 0) {
    return { reason: 'Нет подтверждённого количества продаж по кассе.' };
  }
  if (snapshot.preliminary !== false) return { reason: 'Себестоимость предварительная или не проверена.' };
  if (snapshot.unmeasuredCount !== 0) return { reason: 'Не подтверждён полный замер полки.' };
  const coverage = snapshot.priceCoverage?.used;
  if (snapshot.priceCoverage !== undefined && (coverage?.unknownG !== 0 || coverage?.estimatedG !== 0)) {
    return { reason: 'В расходе есть позиции без цены или с оценочной ценой.' };
  }
  const revenue = cents(menu.revenue), recipe = cents(menu.cost), balance = cents(menu.remaining);
  const after = cents(menu.afterCount);
  if (after === null) return { reason: 'Нет итоговой суммы с учётом замеров табака.' };
  if (revenue === null || revenue < count || recipe === null || recipe < 0 ||
      balance !== revenue - recipe || after > revenue || !safeCents(revenue - after) ||
      menu.foodCost !== r2(100 * recipe / revenue)) {
    return { reason: 'Итоги меню неполные или не сходятся с выручкой.' };
  }
  const values = metrics(count, revenue, recipe, revenue - after);
  // Importing a backup as a new venue retains the source period IDs. A
  // coinciding short ID alone is insufficient to identify a duplicate.
  const copy = snapshot.id ? JSON.stringify([snapshot.id, snapshot.closedAt, count, revenue, recipe, after]) : null;
  return { values, copy };
}

function markCopies(rows) {
  const seen = new Map();
  for (const row of rows) {
    if (!row.copy || row.reason) continue;
    const first = seen.get(row.copy);
    if (first) {
      first.reason = row.reason = 'Совпадает с копией периода. Оставьте одну точку в отборе.';
    } else seen.set(row.copy, row);
  }
}

// Index all historical groups once. The most recent comparable group need
// not be the latest period of every venue. Never borrow figures from today.
export function venuePeriods(station) {
  const calendar = new Map();
  const sources = [{ name: station.profile?.venue || 'Заведение', data: station }, ...(station.venueArchives ?? [])];
  const venues = sources.map(({ name, data }, index) => {
    const history = Array.isArray(data?.history) ? data.history : [];
    const dates = new Map();
    let latest = '';
    for (const snapshot of history) {
      const day = closingDay(snapshot?.closedAt);
      const days = snapshot?.days;
      if (!day || !Number.isSafeInteger(days) || days < 1) continue;
      const key = day + '/' + days;
      const group = calendar.get(key) ?? { key, day, days, label: dateLabel(day) + ' · ' + days + ' дн.', entries: new Map() };
      calendar.set(key, group);
      const entry = group.entries.has(index) ? { reason: 'В этот день закрыто несколько периодов такой длины.' }
        : closedMenu(snapshot);
      group.entries.set(index, entry);
      if (day > latest) latest = day;
      if (!dates.has(day)) dates.set(day, new Set());
      dates.get(day).add(days);
    }
    return { index, name, dates, latest, hasHistory: history.length > 0 };
  });
  const groups = [...calendar.values()].sort((a, b) => b.day.localeCompare(a.day) || b.days - a.days);
  for (const group of groups) {
    const eligible = [...group.entries.values()].filter(row => row.values).map(row => ({ copy: row.copy }));
    markCopies(eligible);
    group.available = eligible.filter(row => !row.reason).length;
  }
  const preferred = groups.find(group => group.available >= 2) ?? groups.find(group => group.available) ?? groups[0];
  return { venues, groups, preferred };
}

function mismatch(venue, group) {
  if (!venue.hasHistory) return 'Нет закрытых периодов.';
  if (!venue.latest) return 'Нужны дата закрытия и целое число дней.';
  const other = venue.dates.get(group.day);
  if (other) return 'Другой срок в этот день · ' + [...other].join(', ') + ' дн.';
  return 'В этот день нет закрытия. Последнее · ' + dateLabel(venue.latest) + '.';
}

export function venueReport(ledger, group = ledger.preferred, excluded = new Set()) {
  const rows = ledger.venues.map(venue => {
    const entry = group?.entries.get(venue.index);
    const row = { index: venue.index, name: venue.name };
    if (!entry) return { ...row, reason: mismatch(venue, group) };
    if (entry.values && excluded.has(venue.index)) return { ...row, values: entry.values, reason: 'Снята отметка в отборе.' };
    return { ...row, ...entry };
  });
  markCopies(rows);
  const included = rows.filter(row => !row.reason);
  const skipped = rows.filter(row => row.reason);
  const report = { group, rows, included, skipped, totals: null };
  if (included.length < 2) return report;
  let count = 0, revenue = 0, recipe = 0, measured = 0;
  for (const { values } of included) {
    count += values.count;
    revenue += values.revenue;
    recipe += values.recipe;
    measured += values.measured;
    if (!Number.isSafeInteger(count) || ![revenue, recipe, measured].every(safeCents)) {
      return { ...report, issue: 'Суммы слишком велики для точного расчёта. Проверьте копии периодов.' };
    }
  }
  report.totals = metrics(count, revenue, recipe, measured);
  for (const row of included) {
    row.contribution = r2(100 * row.values.variance / revenue);
    row.share = r2(100 * row.values.revenue / revenue);
  }
  included.sort((a, b) => Math.abs(b.values.variance) - Math.abs(a.values.variance) ||
    b.values.revenue - a.values.revenue || a.name.localeCompare(b.name, 'ru'));
  return report;
}

// One line per venue. No subtotal to double-count, and no money in excluded
// lines. No profile fields, menu names, supplier labels or internal IDs.
export function venueReportCsv(report) {
  if (!report.totals) return '';
  const number = value => String(value).replace('.', ',');
  const money = value => number(value / 100);
  const header = 'Заведение;Выбранный день закрытия;Дней;Участие;Продано шт.;Выручка по меню ₽;Затраты по рецептам ₽;' +
    'Затраты с замерами ₽;Остаток с замерами ₽;Разница затрат ₽;Food cost по рецептам %;Food cost с замерами %;' +
    'Доля выручки %;Вклад в изменение по сети п.п.';
  const rows = [...report.included, ...report.skipped].map(({ name, reason, values, contribution, share }) => [
    invoiceCsvText(name), report.group.day, report.group.days, invoiceCsvText(reason || 'Учтено'),
    ...(reason ? Array(10).fill('') : [values.count, money(values.revenue), money(values.recipe), money(values.measured),
      money(values.remaining), money(values.variance), number(values.recipeRate), number(values.measuredRate),
      number(share), number(contribution)]),
  ].join(';'));
  return '\uFEFF' + [header, ...rows].join('\r\n');
}
