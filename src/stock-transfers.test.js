import { describe, expect, it, vi } from 'vitest';
import { DEFAULTS, computeShelf, receiptFlavor } from './calc.js';
import { appendVenueCalculations, canReopen, exportCalculations, readCalculations, restoreCalculations, switchVenue } from './stations.js';
import { createStationStorage, LEGACY_KEY } from './storage.js';
import { postTransfer, previewTransfer, reverseTransfer, validTransferJournal } from './stock-transfers.js';

const key = receiptFlavor({ name: 'Мята', brand: 'A' }).key;
const at = '2027-01-01T10:00:00.000Z';
const later = '2027-01-01T10:01:00.000Z';
const base = { ...DEFAULTS, seenDemo: true, gramSource: 'auto', inv: { [key]: { start: '100,00', end: '' } },
  prices: { [key]: '10,0' }, purchaseTerms: { [key]: { pricePerG: 8, packG: 100 } } };
const second = { ...base, inv: { [key]: { start: 50 } }, prices: { [key]: 7 } };
const state = { ...base, profile: { venue: 'Север', consent: true, name: 'Мастер', phone: '12345' },
  queue: [{ requestId: 'private' }], venueArchives: [{ id: 'b', name: 'Юг', data: second },
    { id: 'c', name: 'Парк', data: DEFAULTS }] };
const request = { key, toId: 'b', grams: '25' };
const plan = (s = state, patch = {}) => previewTransfer(s, { ...request, ...patch });
const post = (s = state, patch = {}, id = 'receipt') => postTransfer(s, plan(s, patch).move, id, at);
const recipient = s => s.venueArchives.find(v => v.id === 'b').data;
const withTarget = patch => ({ ...state, venueArchives: [{ id: 'b', name: 'Юг', data: { ...second, ...patch } }] });
const totals = s => [computeShelf(s), computeShelf(recipient(s))].reduce((result, shelf) =>
  result.map((n, i) => n + shelf[['stockG', 'stockRub', 'usedG', 'inRub'][i]]), [0, 0, 0, 0]);

describe('Перемещение начального остатка', () => {
  it('сохраняет вес и стоимость, поставки, план закупки, очередь, другие точки и исходное состояние', () => {
    const source = JSON.stringify(state);
    const { next, record } = post();
    expect(totals(next)).toEqual([150, 1350, 0, 0]);
    expect(next.inv[key]).toEqual({ start: '75', end: '' });
    expect(next.prices[key]).toEqual('10,0');
    expect(recipient(next).inv[key]).toEqual({ start: '75' });
    expect(recipient(next).prices[key]).toBe('8');
    expect(next.stockMoves).toEqual([record]);
    expect(recipient(next).stockMoves).toEqual([record]);
    expect(next.venueArchives[1]).toBe(state.venueArchives[1]);
    for (const field of ['profile', 'queue', 'arrivals', 'invoices', 'menuRecipes', 'purchaseTerms', 'supplierPrices', 'history']) {
      expect(next[field]).toBe(state[field]);
      expect(recipient(next)[field]).toBe(second[field]);
    }
    expect(JSON.stringify(state)).toBe(source);
    expect(JSON.stringify(record)).not.toMatch(/12345|Мастер|private/u);
  });

  it('переносит весь вес с дробной ценой в новую строку и точно возвращает исходные строки', () => {
    const source = { ...withTarget({ inv: {}, prices: {} }), prices: { [key]: '8.1234567890123' } };
    const { next, record } = post(source, { grams: '100,00' });
    expect(next.inv[key].start).toBe('0');
    expect(recipient(next).prices[key]).toBe('8.1234567890123');
    const undo = reverseTransfer(switchVenue(next, 'b'), record, later);
    expect(undo.next.inv).toEqual({});
    expect(undo.next.prices).toEqual({});
    const original = switchVenue(undo.next, 'primary');
    expect(original.inv).toEqual(source.inv);
    expect(original.prices).toEqual(source.prices);
    expect(original.stockMoves[0].cancelledAt).toBe(later);
    expect(recipient(original).stockMoves).toEqual(original.stockMoves);
  });

  it('не смешивает разные бренды, сохраняет полную среднюю цену и сотые грамма', () => {
    const other = receiptFlavor({ name: 'Мята', brand: 'B' }).key;
    const target = withTarget({ inv: { [other]: { start: '10' } }, prices: { [other]: '4' } });
    const moved = post(target, { grams: '0,01' });
    expect(moved.next.inv[key].start).toBe('99.99');
    expect(recipient(moved.next).inv).toEqual({ [key]: { start: '0.01' }, [other]: { start: '10' } });
    const { next } = post(state, { grams: '13,57' });
    expect(+recipient(next).prices[key]).toBeCloseTo((50 * 7 + 13.57 * 10) / 63.57, 12);
    expect(totals(next)[1]).toBeCloseTo(1350, 10);
  });

  it.each(['', '0', '-1', '1e1', '1 0', '0,001', '2 кг', '100.01', 'Infinity', Number.MAX_VALUE, {}, null])(
    'отклоняет вес %j без записи в журнал', grams => {
      expect(plan(state, { grams }).issue).toBeTruthy();
      expect(post(state, { grams }).next).toBeUndefined();
    });

  it.each([
    { prices: {} }, { prices: { [key]: '0' } }, { prices: { [key]: '8 50' } },
    { inv: { [key]: { start: '10', end: '0' } } }, { inv: { [key]: { start: '10,001' } } },
    { factHookahs: '3' }, { factHookahs: 'ошибка' }, { menuSales: { a: 2 } },
    { arrivals: [{ name: 'мята', grams: '2', price: '6' }] }, { stockMoves: [{}] },
  ])('не принимает некорректный остаток или движение с любой стороны %#', patch => {
    expect(plan({ ...state, ...patch }).issue).toBeTruthy();
    expect(plan(withTarget(patch)).issue).toBeTruthy();
  });

  it('требует точный бренд и уникальные идентификаторы заведений', () => {
    expect(plan(withTarget({ inv: { Мята: { start: '70' } }, prices: { Мята: '5' } })).issue).toContain('бренд');
    expect(plan(state, { toId: 'primary' }).issue).toBeTruthy();
    expect(plan(state, { toId: 'ghost' }).issue).toBeTruthy();
    expect(plan({ ...state, venueArchives: [...state.venueArchives, state.venueArchives[0]] }).issue).toBeTruthy();
    expect(plan({ ...state, venueArchives: [...state.venueArchives, { id: 'd', name: ' юг ', data: second }] }).issue).toBeTruthy();
    expect(plan(state, { key: '__proto__' }).issue).toBeTruthy();
  });
});

describe('Журнал и восстановление', () => {
  it('блокирует повтор, изменение суммы после проверки и отмену после правок в любой точке', () => {
    const { move } = plan();
    const { next, record } = post();
    expect(postTransfer(next, move, 'again', at).next).toBeUndefined();
    expect(postTransfer(state, { ...move, grams: 15 }, 'again', at).next).toBeUndefined();
    expect(postTransfer(withTarget({ prices: { [key]: 6 } }), move, 'again', at).next).toBeUndefined();
    const switched = switchVenue(next, 'b');
    for (const station of [next, switched]) {
      for (const changed of [{ inv: {} }, { prices: {} }, { transferHead: null }, { factHookahs: 4 },
        { stockMoves: [] }, { stockMoves: [record, record] }]) {
        expect(reverseTransfer({ ...station, ...changed }, record, later).next).toBeUndefined();
      }
    }
    const undone = reverseTransfer(next, record, later).next;
    expect(reverseTransfer(undone, record, later).next).toBeUndefined();
    expect(postTransfer(undone, move, record.id, at).next).toBeUndefined();
  });

  it('последовательно отменяет несколько перемещений и защищает прошлый период до полной отмены', () => {
    const source = { ...state, periodUndo: { id: 'previous' }, history: [{ id: 'previous' }] };
    const first = post(source);
    const second = post(first.next, { grams: '5', toId: 'c' }, 'second');
    expect(canReopen(first.next)).toBe(false);
    expect(reverseTransfer(second.next, first.record, later).next).toBeUndefined();
    const previous = reverseTransfer(second.next, second.record, later).next;
    expect(previous.transferHead).toBe('receipt');
    const result = reverseTransfer(previous, first.record, later).next;
    expect(result.inv).toEqual(source.inv);
    expect(result.periodUndo).toEqual(source.periodUndo);
    expect(canReopen(result)).toBe(true);
    expect(result.stockMoves).toHaveLength(2);
  });

  it('переносит журнал через JSON только с парой своих точек, копию добавляет для чтения', () => {
    const { next, record } = post();
    const raw = JSON.stringify(exportCalculations(next));
    expect(raw).not.toMatch(/12345|Мастер|private/u);
    const backup = readCalculations(JSON.parse(raw));
    const restored = restoreCalculations(state, backup);
    expect(reverseTransfer(restored, record, later).next.inv).toEqual(state.inv);
    const copies = appendVenueCalculations(next, backup, 'copy');
    const imported = switchVenue(copies, 'copy_1');
    expect(imported.stockMoves).toEqual([record]);
    expect(imported.transferHead).toBeNull();
    expect(reverseTransfer(imported, record, later).next).toBeUndefined();
    expect(reverseTransfer(copies, record, later).next.inv).toEqual(state.inv);
    const invalid = JSON.parse(raw);
    invalid.data.stockMoves[0].from.start = '-1';
    expect(() => readCalculations(invalid)).toThrow();
  });

  it('не применяет подменённый исходный вес даже при изменении обеих копий журнала', () => {
    const { next } = post();
    const input = JSON.parse(JSON.stringify(next));
    const record = input.stockMoves[0];
    record.from.start = '777';
    recipient(input).stockMoves[0].from.start = '777';
    expect(validTransferJournal(input)).toBe(true);
    expect(reverseTransfer(input, record, later).next).toBeUndefined();
  });
});

describe('Сохранение обеих точек одной записью', () => {
  it('не теряет чужую правку между просмотром и записью, не ставит повтор в очередь', async () => {
    const old = JSON.stringify(state);
    let raw = old;
    const mock = { getItem: () => raw, setItem: vi.fn((_, value) => { raw = value; }) };
    const store = createStationStorage(undefined, mock);
    await store.load();
    raw = JSON.stringify({ ...state, days: '12' });
    expect(store.saveLocal(post().next, { requireDevice: true })).toBe('failed');
    store.retryDevice();
    expect(mock.setItem).not.toHaveBeenCalled();
    expect(JSON.parse(raw).days).toBe('12');
  });

  it('при нехватке места оставляет прежнюю версию. После исправления требуется явная запись', async () => {
    let raw = JSON.stringify(state);
    const mock = { getItem: () => raw, setItem: vi.fn((_, value) => { raw = value; })
      .mockImplementationOnce(() => { throw Object.assign(new Error(), { name: 'QuotaExceededError' }); }) };
    const store = createStationStorage(undefined, mock);
    await store.load();
    const { next } = post();
    expect(store.saveLocal(next, { requireDevice: true })).toBe('failed');
    store.retryDevice();
    expect(JSON.parse(raw)).toEqual(state);
    expect(mock.setItem).toHaveBeenCalledTimes(1);
    expect(store.saveLocal(next, { requireDevice: true })).toBe('device');
    expect(mock.setItem).toHaveBeenLastCalledWith(LEGACY_KEY, JSON.stringify(next));
    expect(JSON.parse(raw)).toEqual(next);
  });
});
