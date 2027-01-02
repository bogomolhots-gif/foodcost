import { flavorFromKey, groupedDecimal, receiptFlavor } from './calc.js';
import { day, safe, units } from './work-observations.js';
import { previousUsage } from './work-forecast.js';

// The history stores millionths of a gram. All allocation, reserve and
// balance fields below are integer hundredths, like the transfer journal.
const step = 10000;
const weight = raw => {
  if (/[.,]\d{2}\d*[1-9]/u.test(String(raw))) return null;
  const value = units(raw);
  return value !== null && value % step === 0 && groupedDecimal(raw) === value / 1e6 ? value / step : null;
};
const issue = message => ({ issue: message });

function scope(data, id) {
  if (!data || !Array.isArray(data.history) || !data.inv || typeof data.inv !== 'object' ||
      Array.isArray(data.inv) || !Array.isArray(data.arrivals ?? []) || !Array.isArray(data.stockMoves ?? []))
    return issue('Проверьте данные точки.');
  if (data.shiftLosses || (Array.isArray(data.countSheets) && data.countSheets.some(sheet => sheet?.status === 'open')))
    return issue('Начат замер. Сверьте полку и закройте период.');
  // Reconstruct the latest measured balance by walking the active journal
  // once, backwards. A manual correction is not a measurement.
  const baseline = new Map();
  if (data.transferHead) {
    const journal = new Map(data.stockMoves.map(move => [move.id, move]));
    const mismatch = issue('Проверьте историю перемещений.');
    for (let cursor = data.transferHead; cursor;) {
      const move = journal.get(cursor);
      if (!move || move.cancelledAt) return mismatch;
      journal.delete(cursor);
      const out = move.from.id === id;
      const side = out ? move.from : move.to;
      if (side.id !== id) return mismatch;
      const { key } = move;
      const end = baseline.has(key) ? baseline.get(key) : weight(data.inv[key]?.start);
      const start = side.start === null ? 0 : weight(side.start);
      const amount = weight(move.grams);
      if (end === null || start === null || !amount || weight(side.nextStart) !== end ||
          start + (out ? -amount : amount) !== end) return mismatch;
      baseline.set(key, start);
      cursor = side.previous;
    }
  }
  return { data, baseline, history: previousUsage({ history: data.history, venueId: id }, 3) };
}

function estimate(point, key, span, donor) {
  if (point.issue) return point;
  const { history, data, baseline } = point;
  const row = Object.hasOwn(data.inv, key) && data.inv[key];
  if (!row) return issue('Нет точного совпадения аромата и бренда.');
  const stock = weight(row.start);
  if (stock === null) return issue('Нужен начальный вес до 0,01 г. Пустая строка не означает ноль.');
  const latest = history[0]?.samples.get(key);
  if (!latest) return issue('Нет замера с днями наличия в последнем закрытии этой точки.');
  if ((baseline.get(key) ?? stock) * step !== latest[4]) return issue('Остаток не сходится с замером и перемещениями.');
  const samples = [];
  let used = 0, days = 0, peak = 0;
  for (const period of history) {
    const sample = period?.samples.get(key);
    if (!sample) continue;
    const [, duration, start, incoming, end] = sample;
    const amount = start + incoming - end;
    used += amount;
    days += duration;
    if (![used * span, days * step].every(safe)) return issue('Слишком большие значения для расчёта.');
    peak = Math.max(peak, Math.ceil(amount * span / (duration * step)));
    samples.push({ date: period.date, amount, days: duration });
  }
  const cover = donor ? peak : Math.ceil(used * span / (days * step));
  const result = { stock, samples, used, days, cover };
  if (donor && !cover) return { ...result, issue: 'Расход был нулевым. Резерв неизвестен.' };
  return result;
}

function sources(points, key, need) {
  const choices = points.map(({ id, name, point, link, reserve }) => {
    const basis = estimate(point, key, reserve, true);
    if (basis.issue) return { id, name, ...basis };
    const free = basis.stock - basis.cover;
    if (free <= 0) return { id, name, ...basis, issue: 'Нет запаса сверх резерва.' };
    return { id, name, ...basis, free, check: link.check };
  }).sort((a, b) => (b.free ?? 0) - (a.free ?? 0));
  let left = need;
  const offers = choices.map(({ check, ...choice }) => {
    if (!check) return choice;
    const amount = Math.min(choice.free, left || need);
    const preview = check(key, amount / 100);
    if (preview.issue) return { ...choice, issue: preview.issue };
    if (!left) return choice;
    left -= amount;
    return { ...choice, amount, move: preview.move };
  });
  return { offers, left, available: need - left };
}

// Compare only this profile's archived venues, using their own work logs.
// The regular transfer validator is injected by the host. This keeps the
// deferred forecast independent of the application's entry bundle.
export function transferForecast(station, { days, reserve }, connect) {
  const target = day(days), keep = day(reserve);
  if (!target || target > 365 || !keep || keep > 365)
    return issue('Укажите для обеих сторон от 1 до 365 рабочих дней.');
  const routes = connect(station);
  if (routes.issue) return routes;
  const here = scope(station, station.venueId);
  if (here.issue) return here;
  const points = station.venueArchives.map(({ id, name, data }) => {
    if (data?.profile?.tgId != null && String(data.profile.tgId) !== String(station.profile?.tgId))
      return { id, name: 'Недоступная точка', point: issue('Архив не относится к этому профилю.') };
    const link = routes.source(id);
    const point = link.issue ? issue(link.issue) : scope(data, id);
    return { id, name, point, link, reserve: keep };
  });
  const rows = Object.keys(station.inv).map(key => {
    const product = flavorFromKey(key);
    const label = product ? product.name + ' · ' + product.brand : key;
    if (!product || receiptFlavor(product).key !== key || product.name === '—')
      return { key, label, issue: 'Для поиска нужны точные название и бренд.' };
    const conflict = routes.conflict({ ...product, key });
    if (conflict) return { key, label, issue: conflict };
    const basis = estimate(here, key, target, false);
    const result = { key, label, ...basis };
    if (basis.issue) return result;
    const need = Math.max(0, basis.cover - basis.stock);
    if (!need) return { ...result, need };
    return { ...result, need, ...sources(points, key, need) };
  });
  const short = rows.filter(row => row.need > 0).sort((a, b) => b.available - a.available || b.need - a.need);
  const sum = field => short.reduce((n, row) => n + row[field], 0);
  const need = sum('need'), available = sum('available');
  if (!safe(need)) return issue('Слишком большой вес для расчёта.');
  return { short, need, available, left: need - available,
    excluded: rows.filter(row => row.issue), enough: rows.filter(row => row.need === 0) };
}

// Keep only a temporary comparison in the open form. A changed threshold,
// offer, venue or history requires a new review, even for an identical weight.
export function reviewOffer(station, options, connect, row, move) {
  const snapshot = JSON.stringify(row);
  return { move, recheck(current, selected) {
    if (!move || station !== current || selected !== move || JSON.stringify(row) !== snapshot ||
        !row.offers.some(item => item.move === move)) return false;
    const fresh = transferForecast(current, options, connect);
    return JSON.stringify(fresh.short?.find(item => item.key === row.key)) === snapshot;
  } };
}
