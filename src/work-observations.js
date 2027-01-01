import { filled, groupedDecimal, receiptFlavor } from './calc.js';

const safe = n => Number.isSafeInteger(n) && n >= 0;
const scalar = value => typeof value === 'string' || typeof value === 'number';
const day = value => scalar(value) && /^[1-9]\d*$/u.test(String(value)) && safe(Number(value)) ? Number(value) : null;
const scale = 1e6;
const grams = value => value / scale;
function units(raw) {
  if (!scalar(raw)) return null;
  const number = groupedDecimal(String(raw ?? '').trim().replace(/\s*г(?:р\.?)?$/iu, ''));
  const ticks = Math.round(number * scale);
  return number !== null && safe(ticks) && grams(ticks) === number ? ticks : null;
}

function schedule(station, calendar, days, entries, verified) {
  const count = day(days);
  if (!station.venueId || !count || count > calendar || !Array.isArray(entries) ||
      (station.history?.[0]?.unmeasuredCount > 0 && verified !== true)) return null;
  const seen = new Set(), availability = [];
  for (const pair of entries) {
    if (!Array.isArray(pair) || pair.length !== 2) return null;
    const [key, raw] = pair;
    const n = day(raw);
    if (!n || n > count || typeof key !== 'string' || !key || seen.has(key)) return null;
    seen.add(key);
    availability.push([key, n]);
  }
  return { venue: station.venueId, calendar, count, availability, verified: verified === true };
}

export function savedSchedule(station) {
  const record = station.workSchedule;
  const calendar = groupedDecimal(station.days);
  return record && record.venue === station.venueId && calendar === record.calendar
    ? schedule(station, calendar, record.count, record.availability, record.verified) : null;
}

// A base balance is never assumed to be zero. A stockout or a new product
// requires its own observed exposure, not every working day of the venue.
function observations(station, shelf, plan) {
  const available = new Map(plan?.availability);
  const receipts = new Map();
  for (const receipt of station.arrivals ?? []) {
    const { key } = receiptFlavor(receipt);
    const group = receipts.get(key) ?? { incoming: 0 };
    const weight = units(receipt.grams);
    if (!weight || !safe(group.incoming + weight)) group.error = true;
    else group.incoming += weight;
    if (groupedDecimal(receipt.price) === null) group.badPrice = true;
    if (filled(receipt.packG) && !units(receipt.packG)) group.badPack = true;
    receipts.set(key, group);
  }
  return shelf.rows.map(product => {
    const { key, name, brand } = product;
    const row = { key, name, brand, label: [name, brand].filter(Boolean).join(' · ') };
    const group = receipts.get(key);
    const start = units(product.startValue), end = units(product.endValue), incoming = group?.incoming ?? 0;
    if (key !== product.inventoryKey || receiptFlavor(product).key !== key || name === '—')
      return { ...row, reason: 'Уточните название и бренд остатка.' };
    if (!product.counted) return { ...row, reason: 'Нет текущего замера.' };
    if (product.invalidCount || end === null || group?.error || (filled(product.startValue) && start === null))
      return { ...row, reason: 'Проверьте вес в приходе и остатках.' };
    row.stockG = grams(end);
    const terms = station.purchaseTerms?.[key];
    row.badPrice = group?.badPrice || (terms && groupedDecimal(terms.pricePerG) === null);
    row.badPack = group?.badPack || (filled(terms?.packG) && !units(terms.packG));
    if (start === null) return { ...row, reason: 'Нет веса на начало. Введите 0, если полка была пуста.' };
    if (!safe(start + incoming) || end > start + incoming) return { ...row, stockG: null, reason: 'Проверьте вес на полке.' };
    if (!start && !incoming) return { ...row, reason: 'Товара не было весь период.' };
    row.canSpecify = true;
    row.needsDays = !start || !end;
    const days = available.get(key) ?? (row.needsDays ? null : plan?.count);
    if (!plan) return { ...row, reason: 'Не указаны рабочие дни.' };
    if (!days) return { ...row, reason: 'Уточните дни наличия товара.' };
    return { ...row, sample: [key, days, start, incoming, end] };
  });
}

// Save only the validated measurements that the operator opted into. Prior
// top-five lists and menu norms are not measurements of actual daily usage.
export function workSnapshot(station, shelf) {
  const plan = savedSchedule(station);
  if (!plan) return null;
  const rows = observations(station, shelf, plan).filter(row => row.sample).map(row => row.sample);
  return rows.length ? { version: 1, venue: station.venueId, count: plan.count, rows } : null;
}

export { safe, day, grams, units, schedule, observations };
