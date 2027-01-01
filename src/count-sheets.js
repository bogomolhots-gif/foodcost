import { computeShelf, groupedDecimal, r2, receiptFlavor } from './calc.js';
import { inventoryLabelKey } from './measurement.js';

// The only fields sent to a counter are an opaque sheet ID, opaque row IDs,
// the visible labels and, for a returned sheet, the counter's own readings.
export const SHEET_SIZE = 60;
export const MAX_SHEET_BYTES = 512 * 1024;
const format = 'foodcost-count-sheet';
const id = value => typeof value === 'string' && /^[a-z0-9_-]{12,90}$/iu.test(value);
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const exact = (row, fields) => object(row) && Object.keys(row).length === fields.length &&
  fields.every(key => Object.hasOwn(row, key));
const text = value => typeof value === 'string' && value.length <= 256 && !/[\u0000-\u001f\u007f]/u.test(value);
const issue = message => ({ issue: message });
const invalid = 'Не удалось сверить формат листа. Используйте исходный JSON из Food Cost.';
const stale = 'Лист или полка изменились. Сверьте ответ заново.';
const sameProduct = (a, b) => a.name === b.name && a.brand === b.brand;
const title = row => JSON.stringify([inventoryLabelKey(row.name), inventoryLabelKey(row.brand)]);
const unique = rows => new Set(rows).size === rows.length;
const actualDate = value => typeof value === 'string' && Number.isFinite(Date.parse(value)) &&
  new Date(value).toISOString() === value;
const batch = state => state.countSheets ?? [];

export function readGrams(input) {
  if (typeof input !== 'string' || !/^\d+(?:[.,]\d{1,2})?$/u.test(input.trim())) return null;
  const parsed = groupedDecimal(input);
  return parsed !== null && Number.isSafeInteger(Math.round(parsed * 100)) && parsed === r2(parsed) ? parsed : null;
}

function validProduct(row) {
  return text(row.name) && !!row.name.trim() && row.name !== '—' && text(row.brand);
}

function validFile(sheet) {
  if (!exact(sheet, ['format', 'version', 'kind', 'id', 'rows']) || sheet.format !== format ||
      sheet.version !== 1 || !id(sheet.id) || !['task', 'result'].includes(sheet.kind) ||
      !Array.isArray(sheet.rows) || !sheet.rows.length || sheet.rows.length > SHEET_SIZE) return false;
  const result = sheet.kind === 'result';
  const fields = result ? ['id', 'name', 'brand', 'grams'] : ['id', 'name', 'brand'];
  return sheet.rows.every(row => exact(row, fields) && id(row.id) && validProduct(row) &&
    (!result || row.grams === '' || readGrams(row.grams) !== null)) &&
    unique(sheet.rows.map(row => row.id)) && unique(sheet.rows.map(title));
}

export function readCountFile(raw) {
  if (typeof raw !== 'string' || raw.length > MAX_SHEET_BYTES) return issue(invalid);
  try {
    const file = JSON.parse(raw.trim());
    return validFile(file) ? { file } : issue(invalid);
  } catch { return issue(invalid); }
}

export function countFile(sheet, answers) {
  const result = answers !== undefined;
  const file = { format, version: 1, kind: result ? 'result' : 'task', id: sheet.id,
    rows: sheet.rows.map(({ id, name, brand }, index) => ({ id, name, brand,
      ...(result && { grams: answers[index] ?? '' }) })) };
  if (!validFile(file) || (result && file.rows.every(row => row.grams === ''))) return null;
  return file;
}

export function validCountJournal(state) {
  const records = batch(state);
  return Array.isArray(records) && records.every(record => object(record) && id(record.id) &&
    actualDate(record.at) && Number.isInteger(record.size) && record.size > 0 && record.size <= SHEET_SIZE &&
    (record.status === 'open' ? typeof record.venueId === 'string' &&
      Array.isArray(record.rows) && record.rows.length === record.size && record.rows.every(object) && countFile(record) !== null &&
      record.rows.every(row => typeof row.key === 'string' && typeof row.inventoryKey === 'string' &&
        row.baseG > 0 && Number.isFinite(row.baseG) && Number.isFinite(row.startG)) &&
      unique(record.rows.map(row => row.key)) && unique(record.rows.map(row => row.inventoryKey))
      : ['closed', 'withdrawn', 'expired'].includes(record.status) &&
      Number.isInteger(record.applied) && record.applied >= 0 && record.applied <= record.size)) &&
    unique(records.map(record => record.id));
}

function selectable(state, row) {
  if (!validProduct(row) || !row.needsMeasurement || row.counted || row.invalidStart ||
      !Number.isFinite(row.baseG) || !(row.baseG > 0) || Object.hasOwn(Object.prototype, row.inventoryKey)) return false;
  const opening = String(row.startValue ?? '').trim().replace(/\s*г(?:р\.?)?$/iu, '');
  return (!opening || groupedDecimal(opening) === row.startG) &&
    (!Object.hasOwn(state.inv ?? {}, row.inventoryKey) || object(state.inv[row.inventoryKey]));
}

function eligibleRows(state, shelf) {
  const names = new Map();
  for (const row of shelf.rows) names.set(title(row), (names.get(title(row)) ?? 0) + 1);
  const unreliable = new Set((state.arrivals ?? []).filter(row => !(groupedDecimal(row.grams) > 0))
    .map(row => receiptFlavor(row).key));
  return shelf.rows.filter(row => !unreliable.has(row.key) && selectable(state, row) && names.get(title(row)) === 1);
}

export function countOptions(state, shelf = computeShelf(state)) {
  if (!validCountJournal(state)) return { ...issue('Проверьте журнал совместной инвентаризации.'), choices: [], pending: [] };
  const pending = batch(state).filter(sheet => sheet.status === 'open');
  const assigned = new Set(pending.flatMap(sheet => sheet.rows.map(row => row.key)));
  const choices = eligibleRows(state, shelf).filter(row => !assigned.has(row.key));
  return { choices, pending };
}

export function issueCountSheet(state, keys, newId, at) {
  const { choices, issue: problem } = countOptions(state);
  if (problem) return issue(problem);
  const options = new Map(choices.map(row => [row.key, row]));
  if (!Array.isArray(keys) || !keys.length || keys.length > SHEET_SIZE || !unique(keys) ||
      keys.some(key => !options.has(key))) return issue('Выберите свободные позиции без замера.');
  const sheet = { id: newId(), venueId: state.venueId, status: 'open', at, size: keys.length,
    rows: keys.map(key => {
      const row = options.get(key);
      return { id: newId(), key, name: row.name, brand: row.brand, inventoryKey: row.inventoryKey,
        startG: row.startG, baseG: row.baseG };
    }) };
  const next = { ...state, countSheets: [sheet, ...batch(state)] };
  if (!validCountJournal(next)) return issue('Не удалось создать уникальный лист. Повторите ещё раз.');
  return { next, sheet };
}

// Closed IDs are kept for feedback only. Unknown IDs can never be applied.
// Retain at most 24 compact receipts, without any ingredient labels.
function receipt(sheet, status, applied = 0) {
  return { id: sheet.id, at: sheet.at, size: sheet.size, status, applied };
}

function finish(state, sheet, status, applied) {
  const others = batch(state).filter(item => item !== sheet);
  return { ...state, countSheets: [
    ...others.filter(item => item.status === 'open'), receipt(sheet, status, applied),
    ...others.filter(item => item.status !== 'open').slice(0, 23),
  ] };
}

export function withdrawCountSheet(state, sheet) {
  if (sheet?.status !== 'open' || !batch(state).includes(sheet)) return issue(stale);
  return { next: finish(state, sheet, 'withdrawn') };
}

// A portable backup does not confer permission to accept old replies.
// Keep the history, discard all row identifiers and outstanding assignments.
export function expireCountSheets(state) {
  if (!Array.isArray(state.countSheets) || !state.countSheets.some(sheet => sheet?.status === 'open')) return state;
  return { ...state, countSheets: state.countSheets.map(sheet =>
    sheet?.status === 'open' ? receipt(sheet, 'expired') : sheet).slice(0, 24) };
}

function changed(item, row) {
  return !row || !sameProduct(item, row) || item.inventoryKey !== row.inventoryKey || row.invalidStart ||
    row.counted || item.startG !== row.startG || item.baseG !== row.baseG;
}

// Never revive a cleared manual count, even if the user later restores
// exactly the original weight. New and reopened periods retire every sheet.
export function trackCountEdits(before, after) {
  if (before.countSheets !== after.countSheets || !Array.isArray(after.countSheets) ||
      !after.countSheets.some(sheet => sheet?.status === 'open')) return after;
  if (before.days !== after.days || before.history?.[0] !== after.history?.[0]) return expireCountSheets(after);
  if (before.inv === after.inv && before.arrivals === after.arrivals) return after;
  if (!validCountJournal(after)) return after;
  const inventory = new Map(computeShelf(after).rows.map(row => [row.key, row]));
  const countSheets = after.countSheets.map(sheet => sheet.status !== 'open' ? sheet : { ...sheet,
    rows: sheet.rows.map(item => item.edited || !changed(item, inventory.get(item.key)) ? item : { ...item, edited: true }) });
  return { ...after, countSheets };
}

export function reviewCountSheet(state, file) {
  if (!validFile(file) || !validCountJournal(state)) return issue(invalid);
  if (file.kind !== 'result') return issue('Это задание. Выберите заполненный ответ.');
  const sheet = batch(state).find(item => item.id === file.id);
  if (!sheet) return issue('Лист не выдавался в этом заведении или уже недействителен.');
  if (sheet.status === 'closed') return issue('Этот ответ уже принят. Повторная запись не нужна.');
  if (sheet.status !== 'open') return issue('Лист отозван или период изменился. Выдайте новый лист.');
  if (sheet.venueId !== state.venueId || file.rows.length !== sheet.size ||
      sheet.rows.some((item, index) => item.id !== file.rows[index].id || !sameProduct(item, file.rows[index]))) {
    return issue('Не совпадают заведение, позиции или коды строк. Ответ не принят.');
  }
  const shelf = computeShelf(state);
  const inventory = new Map(shelf.rows.map(row => [row.key, row]));
  const eligible = new Set(eligibleRows(state, shelf).map(row => row.key));
  const rows = sheet.rows.map((item, index) => {
    const row = inventory.get(item.key);
    const value = file.rows[index].grams;
    const grams = readGrams(value);
    const reason = value === '' ? 'Пропущено при замере' : row?.counted ? 'Уже внесён свой замер'
      : item.edited || changed(item, row) || !eligible.has(item.key) ? 'Позиция менялась после выдачи'
      : grams > row.baseG ? 'Больше доступного веса' : '';
    return { item, grams, reason };
  });
  return { sheet, rows, available: rows.filter(row => !row.reason).length };
}

// Re-read all values from the immutable, reviewed file. No caller-supplied
// storage key or arbitrary object is ever merged into the inventory.
export function acceptCountSheet(state, file, chosenIds) {
  const review = reviewCountSheet(state, file);
  if (review.issue) return review;
  const chosen = new Set(chosenIds);
  const changes = review.rows.filter(({ item, reason }) => !reason && chosen.has(item.id));
  if (!changes.length || changes.length !== chosen.size || changes.length !== chosenIds.length) return issue(stale);
  const inventory = new Map(Object.entries(state.inv));
  for (const { item, grams } of changes) {
    inventory.set(item.inventoryKey, { ...inventory.get(item.inventoryKey), end: String(grams) });
  }
  const next = finish(state, review.sheet, 'closed', changes.length);
  return { next: { ...next, inv: Object.fromEntries(inventory), periodUndo: null, transferHead: null },
    count: changes.length };
}
