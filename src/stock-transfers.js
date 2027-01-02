import { computeShelf, filled, groupedDecimal, r2, readWholeCount, receiptFlavor } from './calc.js';
import { inventoryLabelKey } from './measurement.js';
import { trackCountEdits } from './count-sheets.js';

// An opening-balance transfer must never become a receipt, a supplier quote
// or usage. It is allowed only before counting or selling at either venue.
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const scalar = value => typeof value === 'string' || typeof value === 'number';
const token = value => typeof value === 'string' && /^[a-z0-9_-]{1,100}$/iu.test(value);
const instant = value => typeof value === 'string' && Number.isFinite(Date.parse(value)) &&
  new Date(value).toISOString() === value;
const same = (left, right) => JSON.stringify(left) === JSON.stringify(right);
const issue = message => ({ issue: message });
const stale = 'Остатки или история изменились. Проверьте перемещение заново.';
const missing = 'Не удалось однозначно определить оба заведения.';
const locked = 'После перемещения учёт изменился или есть более поздняя операция. Отмена недоступна.';
const decimal = value => scalar(value) ? groupedDecimal(value) : null;

// Movement weights are exact hundredths of a gram. Opening prices keep
// their full stored precision, including a weighted price from last period.
function units(value) {
  const grams = decimal(value);
  if (grams === null || r2(grams) !== grams || !Number.isSafeInteger(Math.round(100 * grams))) return null;
  return Math.round(100 * grams);
}

function validSide(side) {
  return object(side) && token(side.id) && typeof side.name === 'string' &&
    (side.previous === null || token(side.previous)) &&
    (side.start === null || units(side.start) !== null) &&
    (side.price === null || decimal(side.price) !== null) &&
    units(side.nextStart) !== null && decimal(side.nextPrice) > 0;
}

export function validStockMove(move) {
  return object(move) && token(move.id) && instant(move.at) && (!Object.hasOwn(move, 'cancelledAt') || instant(move.cancelledAt)) &&
    typeof move.name === 'string' && typeof move.brand === 'string' && move.key === receiptFlavor(move).key &&
    !Object.hasOwn(Object.prototype, move.key) && typeof move.grams === 'number' && units(move.grams) > 0 &&
    validSide(move.from) && validSide(move.to) && move.from.id !== move.to.id &&
    units(move.from.start) >= units(move.grams) && decimal(move.from.price) > 0;
}

export function validTransferJournal(data) {
  const moves = data.stockMoves === undefined ? [] : data.stockMoves;
  if (!Array.isArray(moves) || !moves.every(validStockMove) || new Set(moves.map(move => move.id)).size !== moves.length) return false;
  return data.transferHead == null || moves.some(move => move.id === data.transferHead && !move.cancelledAt);
}

// Copies added to the existing list get new venue IDs. Their original
// journal is useful for reference, but must never reverse the original pair.
export function detachedTransferHistory(data) {
  return data.transferHead ? { ...data, transferHead: null, periodUndo: null } : data;
}

function venues(state, fromId, toId) {
  if (fromId === toId || ![fromId, toId].includes(state.venueId) || !token(fromId) || !token(toId)) return null;
  const all = [{ id: state.venueId, name: state.profile?.venue || 'Заведение', data: state }, ...state.venueArchives];
  const from = all.filter(v => v.id === fromId), to = all.filter(v => v.id === toId);
  if (from.length !== 1 || to.length !== 1) return null;
  for (const venue of [from[0], to[0]]) {
    const name = inventoryLabelKey(venue.name);
    if (!name || all.filter(item => inventoryLabelKey(item.name) === name).length !== 1) return null;
  }
  return [from[0], to[0]];
}

function checkVenue({ data, name }) {
  if (!object(data) || !object(data.inv ?? {}) || !object(data.prices ?? {}) ||
      !Array.isArray(data.arrivals ?? []) || !Array.isArray(data.invoices ?? []) || !(data.invoices ?? []).every(object) ||
      !object(data.menuSales ?? {}) || !validTransferJournal(data)) return 'Проверьте данные заведения «' + name + '».';
  if (readWholeCount(data.factHookahs) !== 0 || Object.values(data.menuSales ?? {}).some(value => readWholeCount(value) !== 0)) {
    return 'В «' + name + '» уже введены продажи. Перемещайте остатки в начале следующего периода.';
  }
  if (Object.values(data.inv ?? {}).some(row => !object(row) || filled(row.end))) {
    return 'В «' + name + '» уже начался замер. Дождитесь нового периода.';
  }
  return null;
}

function identify(venue, product, prepared) {
  const { key, name, brand } = product;
  const normalized = inventoryLabelKey(name);
  if (prepared ? prepared.arrived.has(normalized)
    : (venue.data.arrivals ?? []).some(row => !object(row) || inventoryLabelKey(row.name) === normalized)) {
    return issue('В «' + venue.name + '» уже есть поставка с таким названием. Перемещение доступно до поставки.');
  }
  const related = prepared ? prepared.related.get(normalized) ?? []
    : computeShelf(venue.data).rows.filter(row => inventoryLabelKey(row.name) === normalized);
  if (related.some(row => row.key !== key && (!brand || !row.brand || inventoryLabelKey(row.brand) === inventoryLabelKey(brand)))) {
    return issue('В «' + venue.name + '» есть похожий аромат. Сверьте точное название и бренд в обеих точках.');
  }
  return { related };
}

function checkProduct(venue, product, source, prepared) {
  const { data } = venue;
  const { key } = product;
  const { related, issue: conflict } = identify(venue, product, prepared);
  if (conflict) return issue(conflict);
  const existing = Object.hasOwn(data.inv ?? {}, key);
  const priced = Object.hasOwn(data.prices ?? {}, key);
  if ((!existing && (source || priced)) || (existing && !related.some(r => r.key === key && r.inventoryKey === key))) {
    return issue('Проверьте начальный остаток и название в «' + venue.name + '».');
  }
  const start = existing ? data.inv[key].start : null;
  const price = priced ? data.prices[key] : null;
  const weight = existing ? units(start) : 0;
  if (weight === null || (source && weight <= 0)) return issue('В «' + venue.name + '» нужен начальный вес с точностью до 0,01 г.');
  if ((weight > 0 && !(decimal(price) > 0)) || (priced && decimal(price) === null)) {
    return issue('Проверьте цену начального остатка в «' + venue.name + '». Нужна цена выше нуля.');
  }
  return { weight, side: { id: venue.id, name: venue.name, previous: data.transferHead ?? null, start, price } };
}

function buildMove([from, to], key, grams, shelves) {
  const error = !shelves && (checkVenue(from) || checkVenue(to));
  if (error) return issue(error);
  if (!key || Object.hasOwn(Object.prototype, key)) return issue('Выберите аромат с начальным остатком.');
  const product = shelves ? shelves[0].byKey.get(key) : computeShelf(from.data).rows.find(row => row.key === key);
  if (!product || product.name === '—' || !inventoryLabelKey(product.name) || receiptFlavor(product).key !== key) {
    return issue('Проверьте название и бренд аромата.');
  }
  const source = checkProduct(from, product, true, shelves?.[0]);
  if (source.issue) return source;
  const target = checkProduct(to, product, false, shelves?.[1]);
  if (target.issue) return target;
  const amount = units(grams);
  if (!(amount > 0)) return issue('Введите вес больше нуля с точностью до 0,01 г.');
  if (amount > source.weight) return issue('На начальном остатке меньше табака. Уменьшите вес.');
  const targetWeight = target.weight + amount;
  const price = decimal(source.side.price);
  const prior = decimal(target.side.price) ?? 0;
  const targetPrice = target.weight && prior !== price ? (target.weight * prior + amount * price) / targetWeight : price;
  const before = source.weight * price + target.weight * prior;
  const after = (source.weight - amount) * price + targetWeight * targetPrice;
  const remaining = String((source.weight - amount) / 100);
  const incoming = String(targetWeight / 100);
  if (units(remaining) !== source.weight - amount || units(incoming) !== targetWeight ||
      !(decimal(targetPrice) > 0) || !Number.isSafeInteger(Math.round(before)) || Math.abs(before - after) > 0.0001) {
    return issue('Слишком большие значения или высокая точность. Проверьте вес и цену.');
  }
  return { move: {
    key, name: product.name, brand: product.brand, grams: amount / 100,
    from: { ...source.side, nextStart: remaining, nextPrice: source.side.price },
    to: { ...target.side, nextStart: incoming, nextPrice: String(targetPrice) },
  } };
}

export function previewTransfer(state, { toId, key, grams }) {
  if (!toId) return issue('Выберите заведение для получения.');
  const pair = venues(state, state.venueId, toId);
  return pair ? buildMove(pair, key, grams) : issue(missing);
}

// A comparison checks many products. Keep its indexes local to the render,
// never on a station or archive. Posting always rechecks raw data instead.
function indexStock(venue) {
  const problem = checkVenue(venue);
  if (problem) return issue(problem);
  const receipts = venue.data.arrivals ?? [];
  if (receipts.some(row => !object(row))) return issue('Проверьте строки поставок.');
  const byKey = new Map(), related = new Map();
  for (const row of computeShelf(venue.data).rows) {
    const name = inventoryLabelKey(row.name);
    byKey.set(row.key, row);
    if (!related.has(name)) related.set(name, []);
    related.get(name).push(row);
  }
  return { byKey, related, arrived: new Set(receipts.map(row => inventoryLabelKey(row.name))) };
}

export function incomingSources(state) {
  const here = { id: state.venueId, name: state.profile?.venue || 'Заведение', data: state };
  const target = indexStock(here);
  if (target.issue) return target;
  return {
    conflict: product => identify(here, product, target).issue,
    source(fromId) {
      const pair = venues(state, fromId, state.venueId);
      if (!pair) return issue(missing);
      const from = indexStock(pair[0]);
      if (from.issue) return from;
      return { check: (key, grams) => buildMove(pair, key, grams, [from, target]) };
    },
  };
}

function changeBalance(data, key, side, undo) {
  const inv = { ...data.inv }, prices = { ...data.prices };
  if (undo && side.start === null) delete inv[key];
  else inv[key] = { ...inv[key], start: undo ? side.start : side.nextStart };
  if (undo && side.price === null) delete prices[key];
  else prices[key] = undo ? side.price : side.nextPrice;
  return { ...data, inv, prices, transferHead: undo ? side.previous : data.transferHead };
}

function replacePair(state, pair, changed) {
  const tracked = changed.map((data, i) => trackCountEdits(pair[i].data, data));
  const active = pair[0].id === state.venueId ? 0 : 1;
  const other = 1 - active;
  return { ...tracked[active], venueArchives: state.venueArchives.map(venue =>
    venue.id === pair[other].id ? { ...venue, data: tracked[other] } : venue) };
}

// Rebuild the preview at the last possible moment. The same receipt ID
// cannot be posted twice, even if a cancellation restored the old balances.
export function postTransfer(state, proposed, id, at) {
  if (!proposed || proposed.from?.id !== state.venueId) return issue(stale);
  return recordTransfer(state, proposed, id, at);
}

export function receiveTransfer(state, request, id, at) {
  if (!request?.move || request.move.to?.id !== state.venueId ||
      typeof request.recheck !== 'function' || !request.recheck(state, request.move)) return issue(stale);
  return recordTransfer(state, request.move, id, at);
}

function recordTransfer(state, proposed, id, at) {
  if (!token(id) || !instant(at)) return issue(stale);
  const pair = venues(state, proposed.from?.id, proposed.to?.id);
  if (!pair) return issue(missing);
  const { move, issue: problem } = buildMove(pair, proposed.key, proposed.grams);
  if (problem || !same(proposed, move) || pair.some(v => v.data.stockMoves?.some(entry => entry.id === id))) {
    return issue(problem || stale);
  }
  const record = { ...move, id, at };
  const changed = pair.map(({ data }, i) => ({
    ...changeBalance(data, move.key, i ? move.to : move.from, false),
    transferHead: id, stockMoves: [record, ...(data.stockMoves ?? [])],
  }));
  return { next: replacePair(state, pair, changed), record };
}

// A receipt in a backup is not an instruction to write arbitrary data.
// Restore only the two opening fields and replay the forward calculation.
// Both ledgers and the exact balances must agree before the reversal.
export function reverseTransfer(state, record, at) {
  if (!validStockMove(record) || record.cancelledAt || !instant(at)) return issue(stale);
  const { id, key, from, to, grams } = record;
  const pair = venues(state, from.id, to.id);
  if (!pair) return issue(missing);
  const previous = [];
  for (const [i, venue] of pair.entries()) {
    const { data } = venue;
    const side = i ? to : from;
    if (data.transferHead !== id || !validTransferJournal(data) ||
        !same(record, data.stockMoves.find(item => item.id === id)) ||
        data.inv?.[key]?.start !== side.nextStart || data.prices?.[key] !== side.nextPrice ||
        (side.start === null && Object.keys(data.inv[key]).length !== 1)) return issue(locked);
    previous.push({ ...venue, name: side.name, data: changeBalance(data, key, side, true) });
  }
  const preview = buildMove(previous, key, grams);
  if (!preview.move || !same(record, { ...preview.move, id, at: record.at })) return issue(locked);
  const cancelled = { ...record, cancelledAt: at };
  const changed = previous.map(({ data }) => ({ ...data, stockMoves: data.stockMoves.map(entry =>
    entry.id === id ? cancelled : entry) }));
  if (!changed.every(validTransferJournal)) return issue(locked);
  return { next: replacePair(state, pair, changed), record: cancelled };
}
