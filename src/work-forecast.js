import { filled, groupedDecimal, r2 } from './calc.js';
import { invoiceCsvText } from './invoice.js';
import { closingDay } from './closing-day.js';
import { safe, day, grams, units, schedule, observations } from './work-observations.js';
export { savedSchedule, workSnapshot } from './work-observations.js';

function historySamples(period, venue) {
  const record = period?.workUsage;
  if (!record || record.version !== 1 || !venue || record.venue !== venue || !safe(record.count) || !record.count ||
      !Number.isFinite(period.days) || record.count > period.days || !Array.isArray(record.rows) ||
      !closingDay(period.closedAt) || typeof period.id !== 'string' || !period.id) return null;
  const samples = new Map();
  for (const entry of record.rows) {
    if (!Array.isArray(entry) || entry.length !== 5) return null;
    const [key, days, start, incoming, end] = entry;
    if (!key || typeof key !== 'string' || samples.has(key) || !safe(days) || !days || days > record.count ||
        ![start, incoming, end, start + incoming].every(safe) || !start && !incoming || end > start + incoming) return null;
    samples.set(key, entry);
  }
  return samples.size ? { date: closingDay(period.closedAt).split('-').reverse().join('.'), samples } : null;
}

export function previousUsage(station, depth) {
  const history = station.history ?? [];
  const unique = (field, value) => history.filter(h => h?.[field] === value).length === 1;
  return history.slice(0, depth).map(period => {
    if (!period || !unique('id', period.id) || !unique('closedAt', period.closedAt)) return null;
    return historySamples(period, station.venueId);
  });
}

// Keep the full weighted rate through the stock subtraction. Round up
// only the shortage to a hundredth of a gram, then optionally to packs.
function predict(row, product, past, horizon, packs) {
  const sources = [];
  function add(label, sample) {
    if (!sample) return;
    const [, days, start, incoming, end] = sample;
    sources.push({ label, days, amount: start + incoming - end });
  }
  add('Сейчас', row.sample);
  for (const history of past) if (history) add(history.date, history.samples.get(row.key));
  if (row.stockG == null || !sources.length) return { ...row, excluded: true };
  const error = { ...row, excluded: true, reason: 'Проверьте вес и число дней. Значения слишком велики.' };
  let used = 0, days = 0, min = Infinity, max = 0;
  for (const { days: duration, amount } of sources) {
    used += amount;
    days += duration;
    min = Math.min(min, amount / duration);
    max = Math.max(max, amount / duration);
  }
  const demand = used * horizon, stock = units(row.stockG) * days;
  if (![used, days, demand, stock, days * 10000].every(safe)) return error;
  const need = Math.ceil(Math.max(0, demand - stock) / (days * 10000));
  const latest = product.latest;
  const pack = row.badPack ? null : units(latest?.packG);
  const packSize = pack && pack % 10000 === 0 ? pack / 10000 : null;
  const packageCount = packs && need && packSize ? Math.ceil(need / packSize) : null;
  const order = packageCount ? packageCount * packSize : need;
  if (!safe(order)) return error;
  const price = row.badPrice ? null : latest ? latest.pricePerG
    : product.hasPrice && !product.missingOpeningPrice ? product.perG : null;
  const rate = Number.isFinite(price) && price > 0 ? price : null;
  const source = rate === null ? 'Нет цены' : latest ? 'Последняя закупка' : 'Средняя цена полки';
  const amount = order / 100 * rate;
  const cents = rate && Number.isFinite(amount) ? Math.round(r2(amount) * 100) : null;
  if (cents !== null && !safe(cents)) return error;
  return { ...row, rate, source, date: latest?.date ?? '', cents, usedG: grams(used), days, perDay: grams(used) / days,
    intervals: sources.length, sources, low: grams(min), high: grams(max), demandG: grams(demand) / days,
    needG: need / 100, orderG: order / 100, packageCount, packG: packSize ? packSize / 100 : null };
}

export function workForecast(station, shelf, { days, availability = [], horizon, depth = 3, packs = false, verified = false }) {
  const calendar = groupedDecimal(station.days);
  if (!(calendar >= 1)) return { error: 'Уточните срок между пересчётами в разделе «Период».' };
  const span = day(horizon);
  if (!span || span > 365) return { error: 'Укажите от 1 до 365 будущих рабочих дней.' };
  if (![0, 3, 6].includes(depth)) return { error: 'Выберите глубину истории.' };
  const plan = schedule(station, calendar, days, availability, verified);
  if (filled(days) && (!day(days) || Number(days) > calendar)) {
    return { error: 'Рабочих дней должно быть от 1 до ' + Math.floor(calendar) + '.' };
  }
  const past = previousUsage(station, depth);
  const rows = observations(station, shelf, plan).map((row, i) => predict(row, shelf.rows[i], past, span, packs));
  const orders = rows.filter(row => row.orderG > 0);
  const weighted = rows.filter(row => !row.excluded);
  const missing = orders.filter(row => row.cents === null).length;
  const cents = orders.reduce((sum, row) => sum + (row.cents ?? 0), 0);
  const total = orders.reduce((sum, row) => sum + Math.round(row.orderG * 100), 0);
  if (![cents, total].every(safe)) return { error: 'Слишком большая сумма или вес закупки.' };
  const issue = filled(days) && !plan ? station.history?.[0]?.unmeasuredCount > 0 && !verified
    ? 'После неполного замера подтвердите начальные веса.'
    : 'Проверьте дни наличия. Они не могут превышать число рабочих дней.' : null;
  return { plan, rows, horizon: span, packs, issue, periods: past.length, available: past.filter(Boolean).length,
    included: weighted.length, orders: orders.length, missing, totalG: total / 100,
    cents: missing && missing === orders.length ? null : cents };
}

export function workForecastCsv(report) {
  if (report.error || report.issue || !report.included) return '';
  const number = value => Number.isFinite(value) ? String(value).replace('.', ',') : '';
  const decimal = value => Number.isFinite(value) ? value.toFixed(6).replace(/\.?0+$/u, '').replace('.', ',') : '';
  const header = 'Аромат;Бренд;Состояние;Замер г;Интервалов;Дней наличия;Расход г;Граммов в рабочий день;Мин. г/день;Макс. г/день;Горизонт в рабочих днях;Прогноз расхода г;Не хватает г;К закупке г;Число пачек;Фасовка г;Цена ₽/г;Источник цены;Дата цены;Оценка ₽;Оговорка;Источники расхода';
  const lines = report.rows.map(row => [invoiceCsvText(row.name), invoiceCsvText(row.brand),
    row.excluded ? 'Пропуск' : row.sample ? 'С текущим периодом' : 'Только история',
    number(row.stockG), number(row.intervals), number(row.days), number(row.usedG),
    decimal(row.perDay), decimal(row.low), decimal(row.high), report.horizon, decimal(row.demandG),
    number(row.needG), number(row.orderG), number(row.packageCount), number(row.packG), decimal(row.rate),
    row.source ?? '', row.date ?? '', row.cents == null ? '' : (row.cents / 100).toFixed(2).replace('.', ','),
    invoiceCsvText(row.reason), row.sources?.map(s => s.label + ' · ' + number(grams(s.amount)) + ' г за ' + s.days + ' дн.').join(' | ') ?? ''].join(';'));
  return '\uFEFF' + [header, ...lines].join('\r\n');
}
