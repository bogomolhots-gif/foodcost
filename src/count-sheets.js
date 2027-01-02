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
  if (pending.some(sheet => sheet.venueId !== state.venueId)) {
    return { ...issue('Открытые листы относятся к другому заведению. Проверьте журнал.'), choices: [], pending: [] };
  }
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
  if (sheet?.status !== 'open' || sheet.venueId !== state.venueId || !batch(state).includes(sheet)) return issue(stale);
  if (overlaps(batch(state), sheet).length > 1) return issue(pairOnly);
  return { next: finish(state, sheet, 'withdrawn') };
}

// A portable backup does not confer permission to accept old replies.
// Keep the history, discard all row identifiers and outstanding assignments.
export function expireCountSheets(state) {
  if (!Array.isArray(state.countSheets) || !state.countSheets.some(sheet => sheet?.status === 'open')) return state;
  return { ...state, countSheets: state.countSheets.map(sheet =>
    sheet?.status === 'open' ? receipt(sheet, 'expired') : sheet).slice(0, 24) };
}

// Reserve an address outside valid product labels. A client predating paired
// counts sees a changed inventoryKey, so its original changed() check fails
// closed even if one of the sheets was withdrawn separately in that client.
// The tag is local to the assignment. Never put it in a file or in state.inv.
const pairTag = '\u0000pair:';
const tagged = item => item.inventoryKey.startsWith(pairTag);
export const pairedSheet = sheet => sheet.rows.some(tagged);
const originalSlot = item => tagged(item) ? item.inventoryKey.slice(pairTag.length) : item.inventoryKey;

function changed(item, row) {
  return !row || !sameProduct(item, row) || originalSlot(item) !== row.inventoryKey || row.invalidStart ||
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
  if (pairedSheet(sheet) || overlaps(batch(state), sheet).length > 1) return issue(pairOnly);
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
  return writeReadings(state, review.sheet, changes);
}

function writeReadings(state, sheet, changes) {
  const inventory = new Map(Object.entries(state.inv));
  for (const { item, grams } of changes) {
    const key = originalSlot(item);
    inventory.set(key, { ...inventory.get(key), end: String(grams) });
  }
  const next = finish(state, sheet, 'closed', changes.length);
  return { next: { ...next, inv: Object.fromEntries(inventory), periodUndo: null, transferHead: null },
    count: changes.length };
}

// A single issue never overlaps another open assignment. Two simultaneous
// assignments for exactly the same shelf snapshot form a pair, even after
// reopening this venue. Both the journal and the two portable files stay v1.
const pairOnly = 'Для этих позиций выданы два листа. Откройте пару и сверьте оба ответа.';
function overlaps(records, sheet) {
  const keys = new Set(sheet.rows.map(item => item.key));
  const slots = new Set(sheet.rows.map(originalSlot));
  return records.filter(other => other.status === 'open' &&
    other.rows.some(row => keys.has(row.key) || slots.has(originalSlot(row))));
}

export function countPair(records, sheet) {
  if (sheet?.status !== 'open' || !records.includes(sheet)) return null;
  const pair = overlaps(records, sheet);
  if (pair.length !== 2) return null;
  const [a, b] = pair;
  if (a.at !== b.at || a.size !== b.size || a.venueId !== b.venueId ||
      !unique(pair.flatMap(s => [s.id, ...s.rows.map(item => item.id)]))) return null;
  const index = new Map(a.rows.map(item => [item.key, item]));
  return b.rows.every(item => {
    const ref = index.get(item.key);
    return ref && tagged(item) && sameProduct(ref, item) && ref.inventoryKey === item.inventoryKey &&
      ref.startG === item.startG && ref.baseG === item.baseG;
  }) ? pair : null;
}

export function issueCountPair(state, keys, newId, at) {
  const first = issueCountSheet(state, keys, newId, at);
  if (first.issue) return first;
  const second = issueCountSheet(state, [...keys].reverse(), newId, at);
  if (second.issue) return second;
  const locked = [first.sheet, second.sheet].map(sheet => ({ ...sheet,
    rows: sheet.rows.map(item => ({ ...item, inventoryKey: pairTag + item.inventoryKey })) }));
  const next = { ...state, countSheets: [...locked, ...batch(state)] };
  const pair = validCountJournal(next) && countPair(next.countSheets, locked[0]);
  if (!pair) return issue('Не удалось создать два независимых листа. Повторите ещё раз.');
  return { pair, next };
}

function currentPair(state, pair) {
  return Array.isArray(pair) && pair.length === 2 && pair[0]?.venueId === state.venueId &&
    validCountJournal(state) && countPair(batch(state), pair[0])?.every((sheet, i) => sheet === pair[i]);
}

export function withdrawCountPair(state, pair) {
  if (!currentPair(state, pair)) return issue(stale);
  return { next: finish(finish(state, pair[1], 'withdrawn'), pair[0], 'withdrawn') };
}

export function pairFile(sheet, file) {
  if (!validFile(file)) return issue(invalid);
  if (file.kind !== 'result') return issue('Это задание. Выберите заполненный ответ.');
  if (file.id !== sheet.id) return issue('Код другого листа. Сверьте букву и код ответа.');
  const source = new Map(sheet.rows.map(item => [item.id, item]));
  const values = new Map();
  for (const row of file.rows) {
    const item = source.get(row.id);
    if (!item || !sameProduct(item, row)) return issue('Не совпадают код строки, бренд или аромат.');
    values.set(item.key, readGrams(row.grams));
  }
  return { values };
}

export function reviewCountPair(state, pair, files) {
  if (!currentPair(state, pair) || !Array.isArray(files) || files.length !== 2) return issue(stale);
  const [first, second] = pair.map((sheet, i) => pairFile(sheet, files[i]));
  if (first.issue || second.issue) return issue(first.issue || second.issue);
  const all = eligibleRows(state, computeShelf(state));
  const shelf = new Map(all.map(row => [row.key, row]));
  const edits = new Set(pair[1].rows.filter(row => row.edited).map(row => row.key));
  const rows = pair[0].rows.map(item => {
    const a = first.values.get(item.key) ?? null;
    const b = second.values.get(item.key) ?? null;
    const delta = a === null || b === null ? null : (Math.round(b * 100) - Math.round(a * 100)) / 100;
    const reason = item.edited || edits.has(item.key) || changed(item, shelf.get(item.key))
      ? 'Полка изменилась или уже есть свой замер'
      : a > item.baseG || b > item.baseG ? 'Вес больше доступного' : '';
    const status = reason ? 'blocked' : delta === null ? 'missing' : delta === 0 ? 'equal' : 'different';
    return { item, a, b, delta, reason, status };
  });
  return { rows };
}

// Revalidate both replies. The first receipt carries the actual write count,
// the second closes without a second write.
export function acceptCountPair(state, pair, files, decisions) {
  const review = reviewCountPair(state, pair, files);
  if (review.issue) return review;
  if (!Array.isArray(decisions) || !decisions.length || !unique(decisions.map(d => d?.id))) return issue(stale);
  const chosen = new Map(decisions.map(d => [d?.id, d]));
  const changes = [];
  for (const { item, a, status } of review.rows) {
    if (!chosen.has(item.id)) continue;
    const decision = chosen.get(item.id);
    if (status === 'blocked') return issue(stale);
    if (status === 'equal') {
      if (!exact(decision, ['id'])) return issue(stale);
      changes.push({ item, grams: a });
    } else {
      const grams = readGrams(decision.repeat);
      if (!exact(decision, ['id', 'repeat']) || grams === null || grams > item.baseG) return issue(stale);
      changes.push({ item, grams });
    }
  }
  if (changes.length !== chosen.size) return issue(stale);
  const accepted = writeReadings(finish(state, pair[1], 'closed', 0), pair[0], changes);
  return { ...accepted, undo: { before: state, after: accepted.next, pair } };
}

// In-memory only. saveOperation appends the journal event after acceptance.
// Never undo over later edits or reactivate either returned file.
export function undoCountPair(state, undo) {
  if (!undo?.after || !undo.before || [...new Set([...Object.keys(state), ...Object.keys(undo.after)])]
    .some(key => key !== 'actionLog' && state[key] !== undo.after[key])) return issue(stale);
  const { next } = withdrawCountPair(undo.before, undo.pair);
  if (!next) return issue(stale);
  return { next: { ...next, actionLog: state.actionLog } };
}
