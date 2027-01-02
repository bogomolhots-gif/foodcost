import { filled, groupedDecimal } from './calc.js';
import { closingDay } from './closing-day.js';
import { validStockMove } from './stock-transfers.js';
import { validCountJournal } from './count-sheets.js';
import { inventoryLabelKey } from './measurement.js';

// The venue already owns its period, sheet and transfer records. Keep only
// additional facts from explicit actions here, never a copy of the account.
export const LOG_LIMIT = 200;
export const groups = {
  supply: 'Приход', stock: 'Полка', counts: 'Совместные листы', moves: 'Перемещения',
  menu: 'Меню и продажи', period: 'Периоды',
};

const kinds = {
  received: ['supply', 'Добавлена поставка'],
  corrected: ['supply', 'Исправлена поставка'],
  removed: ['supply', 'Удалена поставка'],
  invoice: ['supply', 'Загружена накладная'],
  dropInvoice: ['supply', 'Удалена накладная'],
  opening: ['stock', 'Добавлены начальные остатки'],
  measurement: ['stock', 'Изменён замер'],
  measurements: ['stock', 'Применена таблица замеров'],
  dropStock: ['stock', 'Убрана позиция с полки'],
  sheet: ['counts', 'Выдан лист'],
  accepted: ['counts', 'Принят ответ'],
  withdrawn: ['counts', 'Лист отозван'],
  countUndo: ['counts', 'Сверка двух листов отменена'],
  newRecipe: ['menu', 'Чаша добавлена в меню'],
  editRecipe: ['menu', 'Изменена чаша в меню'],
  dropRecipe: ['menu', 'Чаша удалена из меню'],
  sales: ['menu', 'Приняты продажи из файла'],
  closed: ['period', 'Период закрыт'],
  reopened: ['period', 'Возвращён прошлый период'],
  dropPeriod: ['period', 'Период удалён из истории'],
};
const positive = value => Number.isSafeInteger(value) && value > 0;
const amount = value => Number.isFinite(value) && value >= 0;
const short = value => typeof value === 'string' && value.length > 0 && value.length <= 96;
const reading = value => value === null || value === 'invalid' || amount(value);
const label = item => [item.name, item.brand].filter(value => typeof value === 'string' && value.trim())
  .join(' · ').replace(/\s+/gu, ' ').trim().slice(0, 96);
const codeOf = sheet => sheet.id.slice(-6).toUpperCase();
const dateTime = value => typeof value === 'string' && Number.isFinite(Date.parse(value)) &&
  new Date(value).toISOString() === value;
const numeric = value => groupedDecimal(value);
const gramValue = value => !filled(value) ? null : numeric(String(value).trim().replace(/\s*г(?:р\.?)?$/iu, '')) ?? 'invalid';
const number = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 4 });
const grams = value => value === null ? 'пусто' : value === 'invalid' ? 'нужно проверить' : number.format(value) + '\u00a0г';
const rubles = value => number.format(value) + '\u00a0₽';
const fields = { product: short, grams: amount, previousGrams: amount, cost: amount, previousCost: amount,
  count: positive, applied: positive, day: value => typeof value === 'string' && value.length === 10 && !!closingDay(value),
  code: value => typeof value === 'string' && /^[A-Z0-9_-]{6}$/u.test(value), was: reading, now: reading,
  edit: value => typeof value === 'string' && /^[a-z0-9_-]{1,90}$/iu.test(value) };

function clean(raw) {
  if (!raw || typeof raw.kind !== 'string' || !Object.hasOwn(kinds, raw.kind) || !dateTime(raw.at)) return null;
  const entry = { kind: raw.kind, at: raw.at };
  for (const [key, valid] of Object.entries(fields)) if (valid(raw[key])) entry[key] = raw[key];
  if (entry.kind === 'measurement' && (!entry.product || !Object.hasOwn(entry, 'was') || !Object.hasOwn(entry, 'now'))) return null;
  if (['sheet', 'accepted', 'withdrawn', 'countUndo'].includes(entry.kind) && (!entry.code || !entry.count)) return null;
  if (entry.kind === 'accepted' && (!entry.applied || entry.applied > entry.count)) return null;
  return entry;
}

export function readActionLog(rows) {
  return Array.isArray(rows) ? rows.slice(0, LOG_LIMIT).map(clean).filter(Boolean) : [];
}

export function withAction(data, action) {
  const entry = clean(action);
  if (!entry) return data;
  // Consecutive edits during one focus session are one reading. Never round
  // an invalid/unfinished number to zero, or expose the typed raw string.
  const log = readActionLog(data.actionLog);
  const recent = log[0];
  if (entry.kind === 'measurement' && entry.edit && recent?.kind === entry.kind &&
      recent.edit === entry.edit && recent.product === entry.product) {
    entry.was = recent.was;
    log.shift();
  }
  if (entry.kind !== 'measurement' || entry.was !== entry.now) log.unshift(entry);
  return { ...data, actionLog: log.slice(0, LOG_LIMIT) };
}

export function receiptAction(kind, row, was) {
  return { kind, product: label(row), grams: numeric(row.grams), cost: numeric(row.price),
    previousGrams: numeric(was?.grams), previousCost: numeric(was?.price) };
}

export function measurementAction(row, input, edit) {
  const measured = gramValue(input);
  return { kind: 'measurement', product: label(row), edit,
    was: row.invalidEnd ? 'invalid' : gramValue(row.endValue),
    now: amount(measured) && (row.invalidStart || measured > row.baseG) ? 'invalid' : measured };
}

// Called exclusively by the confirmed local-operation save. A switch, a
// restored file and a period expiry do not count as an acceptance.
export function withSheetAction(before, after, at) {
  if (before.countSheets === after.countSheets || !Array.isArray(after.countSheets) ||
      !validCountJournal(before) || !validCountJournal(after)) return after;
  const prior = new Map((before.countSheets ?? []).map(item => [item.id, item.status]));
  const updates = after.countSheets.filter(item => prior.get(item.id) !== item.status);
  if (updates.length === 2 && updates.every(sheet => prior.get(sheet.id) === 'closed' && sheet.status === 'withdrawn')) {
    return withAction(after, { kind: 'countUndo', at, code: codeOf(updates[0]), count: updates[0].size });
  }
  return updates.reverse().reduce((data, sheet) => {
    const kind = !prior.has(sheet.id) && sheet.status === 'open' ? 'sheet'
      : prior.get(sheet.id) !== 'open' ? null
      : sheet.status === 'closed' && sheet.applied ? 'accepted' : sheet.status === 'withdrawn' ? 'withdrawn' : null;
    return kind ? withAction(data, { kind, at: kind === 'sheet' ? sheet.at : at,
      code: codeOf(sheet), count: sheet.size, applied: sheet.applied }) : data;
  }, after);
}

function detailsOf(item) {
  const parts = [];
  if (item.kind === 'measurement') parts.push('Осталось · ' + grams(item.was) + ' → ' + grams(item.now));
  if (item.day) parts.push('Закрытие · ' + item.day.split('-').reverse().join('.'));
  if (item.count) parts.push(item.kind === 'sales' ? 'По кассе · ' + item.count + ' шт.' : 'Позиций · ' + item.count);
  if (item.applied) parts.push('Записано замеров · ' + item.applied + ' из ' + item.count);
  if (amount(item.grams)) parts.push('Вес · ' + (amount(item.previousGrams) ? grams(item.previousGrams) + ' → ' : '') + grams(item.grams));
  if (amount(item.cost)) parts.push((item.kind === 'editRecipe' || item.kind === 'newRecipe' ? 'Цена · ' : 'Сумма · ') +
    (amount(item.previousCost) ? rubles(item.previousCost) + ' → ' : '') + rubles(item.cost));
  return parts;
}

function moment(raw) {
  const day = closingDay(raw);
  if (!day) return { day: '', time: '', stamp: 'Дата не сохранена' };
  const time = raw.length === 10 ? '' : new Date(raw).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' });
  return { day, time, stamp: day.split('-').reverse().join('.') + (time ? ' · ' + time : '') };
}

// Read the active venue only. In particular the other endpoint's name,
// starting stock, costing, queue and profile must never enter a view row.
export function activityEntries(station) {
  const result = [];
  const append = (group, title, at, lines, extra = {}) => {
    const { day, time, stamp } = moment(at);
    const epoch = time ? Date.parse(at) : -Infinity;
    result.push({ key: result.length, group, title, day, stamp, epoch, lines, ...extra });
  };
  const log = readActionLog(station.actionLog);
  // Two actions may share a timestamp. Each saved entry suppresses exactly
  // one matching legacy event, never every event in the same millisecond.
  const known = new Map();
  const mark = key => known.set(key, (known.get(key) ?? 0) + 1);
  const seen = key => {
    if (!known.get(key)) return false;
    known.set(key, known.get(key) - 1);
    return true;
  };
  for (const item of log) {
    if (item.kind === 'sheet' || item.kind === 'closed') continue;
    if (item.kind === 'invoice' || item.kind === 'corrected') mark(item.kind + item.at);
    const [group, title] = kinds[item.kind];
    append(group, title, item.at, detailsOf(item), { subject: item.product || item.code });
  }
  const sheets = validCountJournal(station) ? station.countSheets ?? [] : [];
  for (const sheet of sheets) {
    if (sheet.status === 'open' && sheet.venueId !== station.venueId) continue;
    const code = codeOf(sheet);
    mark(sheet.at + code);
    const lines = ['Позиций · ' + sheet.size];
    if (sheet.status === 'open') {
      lines.push('Ожидается ответ');
      const conflicts = sheet.rows.filter(row => row.edited).length;
      if (conflicts) lines.push('Изменились после выдачи · ' + conflicts);
    } else {
      lines.push(sheet.status === 'expired' ? 'Больше не действует' : sheet.status === 'withdrawn'
        ? 'Сейчас отозван' : 'Сейчас принят · записано ' + sheet.applied + ' из ' + sheet.size);
      lines.push('Дата этой записи относится к выдаче.');
    }
    append('counts', 'Выдан лист', sheet.at, lines, { subject: code,
      ...(sheet.status === 'open' && { openSheet: sheet.id }) });
  }
  for (const item of log) {
    if (item.kind !== 'sheet' || seen(item.at + item.code)) continue;
    append('counts', 'Выдан лист', item.at, detailsOf(item), { subject: item.code });
  }
  for (const move of Array.isArray(station.stockMoves) ? station.stockMoves : []) {
    if (!validStockMove(move)) continue;
    const outgoing = move.from.id === station.venueId;
    if (!outgoing && move.to.id !== station.venueId) continue;
    const side = outgoing ? move.from : move.to;
    const old = side.start === null ? 'нет строки' : grams(numeric(side.start));
    const updated = grams(numeric(side.nextStart));
    const subject = label(move);
    const count = 'Вес · ' + grams(move.grams);
    if (move.cancelledAt) append('moves', 'Перемещение отменено', move.cancelledAt,
      [count, 'Было на начало · ' + updated + ' → ' + old], { subject });
    append('moves', outgoing ? 'Передано с полки' : 'Получено на полку', move.at,
      [count, 'Было на начало · ' + old + ' → ' + updated], { subject });
  }
  (Array.isArray(station.history) ? station.history : []).forEach((period, index) => {
    if (!period || typeof period !== 'object' || (!period.closedAt && !positive(period.days))) return;
    const lines = [];
    if (positive(period.days)) lines.push('Дней · ' + period.days);
    if (period.salesRecorded === true && Number.isSafeInteger(period.factHookahs) && period.factHookahs >= 0) {
      lines.push('По кассе · ' + number.format(period.factHookahs) + ' шт.');
    }
    if (positive(period.unmeasuredCount)) lines.push('Без замера · ' + period.unmeasuredCount);
    if (period.preliminary === true) lines.push('Предварительная себестоимость');
    mark('closed' + period.closedAt);
    append('period', 'Период закрыт', period.closedAt, lines, { periodIndex: index });
  });
  for (const item of log) {
    if (item.kind === 'closed' && !seen('closed' + item.at)) {
      append('period', 'Период закрыт', item.at, ['Итоги уже отсутствуют в истории.']);
    }
  }
  // Older invoices/edits can have an event timestamp but no journal entry.
  // Never substitute a procurement date or today's date for a missing event.
  for (const invoice of Array.isArray(station.invoices) ? station.invoices : []) {
    if (!closingDay(invoice?.importedAt) || seen('invoice' + invoice.importedAt)) continue;
    append('supply', 'Загружена накладная', invoice.importedAt, ['Сохранилась дата загрузки.']);
  }
  for (const row of Array.isArray(station.arrivals) ? station.arrivals : []) {
    if (!closingDay(row?.correctedAt) || seen('corrected' + row.correctedAt)) continue;
    append('supply', 'Исправлена поставка', row.correctedAt, ['Сохранилась дата последней правки.'], { subject: label(row) });
  }
  return result.sort((a, b) => b.day.localeCompare(a.day) || b.epoch - a.epoch || a.key - b.key);
}

export function filterActivity(entries, { group, query, from, until, pending } = {}) {
  const search = inventoryLabelKey(query);
  return entries.filter(row => (!group || row.group === group) && (!pending || row.openSheet) &&
    (!from || (row.day && row.day >= from)) && (!until || (row.day && row.day <= until)) &&
    (!search || inventoryLabelKey([row.title, row.subject, ...row.lines].join(' ')).includes(search)));
}
