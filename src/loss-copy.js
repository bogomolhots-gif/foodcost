import { computeShelf } from './calc.js';
import { invoiceFingerprint } from './invoice.js';
import { lossBasis } from './menu-basis.js';
import { shiftReport } from './shift-losses.js';

// Only this deliberately small file leaves the current station. Product slots
// refer to the current shelf sorted by exact keys, not labels or UI order.
const format = 'foodcost-open-losses';
export const MAX_LOSS_BYTES = 512 * 1024;
const limit = { issue: 'Копия больше 512 КБ. Используйте полную копию расчётов.' };
const invalid = { issue: 'Нужна исходная копия открытой ведомости JSON без изменений.' };
const mismatch = { issue: 'Копия не совпадает. Проверьте точку, период, полку, продажи и сам файл.' };
const unsupported = { issue: 'Браузер не смог проверить копию. Откройте обновлённое приложение и повторите.' };
const conflict = { issue: 'Сначала проверьте вес и записи о потерях. Копия не может содержать спорные замеры.' };
const keyOrder = ([a], [b]) => a < b ? -1 : a > b ? 1 : 0;
const exact = (obj, keys) => obj && typeof obj === 'object' && !Array.isArray(obj) &&
  Object.keys(obj).length === keys.length && keys.every(key => Object.hasOwn(obj, key));
const safe = n => Number.isSafeInteger(n) && n >= 0;

function context(station, user) {
  const { profile, venueId, history, actionLog } = station;
  if (!profile?.consent || !profile.venue?.trim() || !venueId ||
      (profile.tgId != null && (!user || String(profile.tgId) !== String(user)))) return mismatch;
  const shelf = computeShelf(station);
  const basis = lossBasis(station, shelf);
  const sorted = [...shelf.rows].sort((a, b) => keyOrder([a.key], [b.key]));
  const checked = new Map(basis.rows.map(([key, used, rate]) => [key, [used, rate]]));
  // Keep the first period distinguishable even with no previous closure.
  // A cleared reading is different from a measured zero. Two equal net
  // usages with different opening or closing weights are not interchangeable.
  const measurements = sorted.map(row => [row.key, row.inventoryKey, row.name, row.brand,
    row.startValue, row.endValue, row.counted, row.inG, row.inRub, row.openingPrice, ...checked.get(row.key)]);
  const last = history?.[0];
  const lastCount = actionLog?.find(event =>
    ['measurement', 'measurements', 'accepted', 'countUndo', 'closed', 'reopened', 'dropPeriod'].includes(event?.kind));
  const sales = Object.entries(station.menuSales ?? {}).sort(keyOrder);
  const binding = [venueId, profile.venue, profile.createdAt ?? null, user == null ? null : String(user),
    basis.days, basis.anchor, last?.closedAt ?? null, lastCount?.at ?? null, lastCount?.kind ?? null,
    lastCount?.code ?? null, measurements, station.factHookahs, sales];
  return { basis, binding, keys: sorted.map(row => row.key) };
}

// This is a local consistency check, not a signature or proof of ownership.
// The bound account, venue, stock, prices and sales never enter the file.
async function checksum(binding, rows) {
  const bytes = new TextEncoder().encode(JSON.stringify([format, 1, binding, rows]));
  return invoiceFingerprint(bytes);
}

export async function makeLossCopy(station, user) {
  try {
    const source = context(station, user);
    if (source.issue) return source;
    const { basis, binding, keys } = source;
    const book = basis.book;
    const report = shiftReport(station.venueId, basis);
    if (report.issue || report.conflict || !report.entries.length ||
      !exact(book, ['version', 'venue', 'days', 'anchor', 'entries']) ||
      !book.entries.every(entry => exact(entry, ['key', 'day', 'shift', 'grams']))) return conflict;
    const slots = new Map(keys.map((key, index) => [key, index + 1]));
    const rows = book.entries.map(entry => [slots.get(entry.key), entry.day, entry.shift, Math.round(entry.grams * 100)]);
    const stamp = await checksum(binding, rows);
    if (!stamp) return unsupported;
    const text = JSON.stringify({ format, version: 1, rows, stamp });
    if (text.length > MAX_LOSS_BYTES) return limit;
    return { text, code: stamp.slice(-8).toUpperCase(), count: rows.length, total: report.total };
  } catch { return unsupported; }
}

async function verify(station, raw, user) {
  if (station.shiftLosses != null) return { issue: 'Ведомость уже есть. Копия не заменяет и не дополняет записи.' };
  if (typeof raw !== 'string') return invalid;
  if (raw.length > MAX_LOSS_BYTES) return limit;
  const text = raw.trim();
  let file;
  try { file = JSON.parse(text); } catch { return invalid; }
  // Only accept our canonical, ASCII-only serialization. No duplicate fields,
  // partially parsed numbers, unknown fields or automatic CSV conversions.
  if (!exact(file, ['format', 'version', 'rows', 'stamp']) || file.format !== format || file.version !== 1 ||
    typeof file.stamp !== 'string' || !/^[a-f0-9]{64}$/u.test(file.stamp) || !Array.isArray(file.rows) ||
    !file.rows.length || !file.rows.every(row => Array.isArray(row) && row.length === 4 && row.every(safe) &&
      row[0] && row[1] && row[2]) || JSON.stringify(file) !== text) return invalid;
  const source = context(station, user);
  if (source.issue) return source;
  const { basis, binding, keys } = source;
  const digest = await checksum(binding, file.rows);
  if (!digest) return unsupported;
  if (digest !== file.stamp) return mismatch;
  const entries = file.rows.map(([slot, day, shift, ticks]) => ({
    key: keys[slot - 1], day, shift, grams: ticks / 100,
  }));
  if (entries.some((entry, i) => Math.round(entry.grams * 100) !== file.rows[i][3])) return invalid;
  const book = { version: 1, venue: station.venueId, days: basis.days, anchor: basis.anchor, entries };
  const report = shiftReport(station.venueId, { ...basis, book });
  if (report.issue || report.conflict) return conflict;
  return { stamp: digest, report, book };
}

export async function previewLossCopy(station, raw, user) {
  try {
    const checked = await verify(station, raw, user);
    if (checked.issue) return checked;
    const { stamp, report } = checked;
    return { before: station, raw, stamp, code: stamp.slice(-8).toUpperCase(), entries: report.entries,
      total: report.total, shifts: report.shifts.length, days: report.days };
  } catch { return unsupported; }
}

// Recheck the immutable source rather than copying the preview's display
// rows. saveOperation still verifies the active tab and the device revision.
export async function restoreLossCopy(station, preview, confirmed, user) {
  if (confirmed !== true) return { issue: 'Сначала подтвердите утрату ведомости и актуальность файла.' };
  if (!preview?.stamp || station !== preview.before) return { issue: 'Данные изменились. Сверьте копию заново.' };
  try {
    const checked = await verify(station, preview.raw, user);
    if (checked.issue) return checked;
    if (preview.stamp !== checked.stamp) return mismatch;
    return { next: { ...station, shiftLosses: checked.book } };
  } catch { return unsupported; }
}
