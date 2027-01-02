import { describe, expect, it, vi } from 'vitest';
import { DEFAULTS, computeShelf, receiptFlavor } from './calc.js';
import { reviewOffer, transferForecast } from './transfer-forecast.js';
import { workForecast, workSnapshot } from './work-forecast.js';
import { incomingSources, postTransfer, receiveTransfer, reverseTransfer } from './stock-transfers.js';
import { appendVenueCalculations, exportCalculations, readCalculations, restoreCalculations, switchVenue } from './stations.js';
import { createStationStorage, LEGACY_KEY } from './storage.js';

const key = receiptFlavor({ name: 'Мята', brand: 'A' }).key;
const at = '2027-01-01T10:00:00.000Z';
const prefs = { days: '7', reserve: '1' };
function venue(id, name, stock, price, periods) {
  let end = stock;
  const history = periods.map(([amount, days], index) => {
    const inv = { [key]: { start: String((end + amount) / 100), end: String(end / 100) } };
    const station = { ...DEFAULTS, inv, venueId: id, days: '7' };
    const shelf = computeShelf(station);
    const plan = workForecast(station, shelf, { days, horizon: 7, availability: [[key, days]] }).plan;
    const workUsage = workSnapshot({ ...station, workSchedule: plan }, shelf);
    end += amount;
    return { id: id + index, closedAt: ['2026-12-30', '2026-12-23', '2026-12-16'][index], days: 7, workUsage };
  });
  const data = { ...DEFAULTS, venueId: id, seenDemo: true, history,
    inv: { [key]: { start: String(stock / 100), end: '' } }, prices: { [key]: String(price) } };
  return { id, name, data };
}

function fixture() {
  const main = venue('primary', 'Зал', 1001, 8, [[3001, 3], [2000, 2]]);
  return { ...main.data, profile: { venue: main.name, consent: true, name: 'Мастер', phone: '67890' },
    queue: [{ id: 'secret' }], venueArchives: [
      venue('park', 'Парк', 5000, 10, [[4000, 4], [601, 3]]),
      venue('shore', 'Берег', 3000, 6, [[2997, 3]]),
      venue('no-data', 'Сквер', 10000, 6, []),
    ] };
}
const plan = (station, options) => transferForecast(station, { ...prefs, ...options }, incomingSources);
const donor = s => s.venueArchives[0].data;
const first = s => {
  const row = plan(s).short[0];
  return reviewOffer(s, prefs, incomingSources, row, row.offers[0].move);
};
const book = s => [s, ...s.venueArchives.map(a => a.data)].reduce((sum, d) => sum + computeShelf(d).stockRub, 0);

describe('Покрытие дефицита по рабочим дням', () => {
  it('взвешивает потребность, оставляет максимум средних и распределяет только дефицит', () => {
    const state = fixture();
    const before = JSON.stringify(state);
    state.venueArchives.forEach(Object.freeze);
    const report = plan(state);
    expect(report).toMatchObject({ need: 6001, available: 6001, left: 0, short: [{
      label: 'Мята · A', days: 5, used: 50010000, stock: 1001, cover: 7002,
      offers: [{ id: 'park', cover: 1000, amount: 4000, move: { grams: 40 } },
        { id: 'shore', cover: 999, amount: 2001, move: { grams: 20.01 } },
        { issue: expect.stringMatching(/Нет замера/u) }],
    }] });
    expect(plan(state, { reserve: '2' })).toMatchObject({ need: 6001, available: 4002, left: 1999 });
    const tiny = plan(state, { days: '2' });
    expect(tiny).toMatchObject({ need: 1000, available: 1000, left: 0 });
    expect(tiny.short[0].offers.filter(row => row.move)).toHaveLength(1);
    expect(JSON.stringify(state)).toBe(before);
    expect(JSON.stringify(report)).not.toMatch(/secret|67890|Мастер|undefined|NaN/);
  });
  it('учитывает измеренный ноль и округляет на границе одного миллионного грамма вверх', () => {
    const state = fixture();
    const here = venue('primary', 'Зал', 0, 0, [[1, 1]]);
    const source = venue('park', 'Парк', 102, 10, [[100, 1]]);
    source.data.history[0].workUsage.rows[0][2] += 1;
    const s = { ...state, inv: here.data.inv, history: here.data.history, prices: {}, venueArchives: [source] };
    expect(plan(s)).toMatchObject({ need: 7, available: 1, left: 6, short: [{ offers: [
      { amount: 1, cover: 101, move: { grams: 0.01, from: { nextStart: '1.01' }, to: { nextStart: '0.01' } } },
    ] }] });
    delete s.inv[key].start;
    expect(plan(s).excluded[0].issue).toContain('начальный вес');
  });
  it('отличает нулевой расход от пропусков, не освобождает весь запас', () => {
    const s = fixture();
    s.venueArchives = [venue('zero', 'Пусто', 1000, 1, [[0, 3]])];
    expect(plan(s).short[0].offers[0].issue).toContain('нулевым');
    expect(plan(s).available).toBe(0);
    s.venueArchives = [venue('zero', 'Дни', 1000, 1, [[500, 2], [300, 3], [700, 2]])];
    donor(s).history[1] = { top: [{ name: 'Мята', used: 900 }], days: 70 };
    expect(plan(s).short[0].offers[0]).toMatchObject({ cover: 350, days: 4, amount: 650 });
    donor(s).history.shift();
    expect(plan(s).short[0].offers[0].issue).toContain('Нет замера');
  });
  it.each(['', '0', '-1', '2,5', '366', '1e1', ' 2', [], true])('отклоняет любой неверный горизонт %j', raw => {
    for (const field of ['days', 'reserve']) expect(plan(fixture(), { [field]: raw }).issue).toBeTruthy();
  });
  it('не использует дни из другой точки, дубликаты и неполные или повреждённые записи', () => {
    for (const change of [
      d => { d.history[0].workUsage.venue = 'copied'; },
      d => { d.history[0].workUsage.rows.push(d.history[0].workUsage.rows[0]); },
      d => { d.history.unshift(d.history[0]); },
      d => { d.history[0].workUsage.rows[0][1] = 0; },
      d => { d.history[0].workUsage.rows[0][2] = Number.MAX_SAFE_INTEGER; },
      d => { d.history[0].workUsage.rows[0][4] += 1; },
      d => { d.inv[key].start = '1.0001'; },
      d => { d.inv[key].start = '50.000000000000000001'; },
      d => { d.history[0].closedAt = '2026-02-29'; },
      d => { d.history[0].workUsage.rows[0][0] = 'Мята'; },
      d => { d.history[0].workUsage.rows[0][0] = 'flavor:["Мята","B"]'; },
    ]) {
      const s = fixture();
      s.venueArchives.length = 1;
      change(donor(s));
      expect(plan(s).available).toBe(0);
      expect(plan(s).short[0].offers[0].issue).toBeTruthy();
    }
  });
  it('не берёт похожее имя, другую линейку, подменённый ключ или неверный профиль', () => {
    for (const other of ['Мята', 'flavor:["Мята","B"]', 'flavor:["МЯТА","A"]', 'flavor:["Мята", "A"]']) {
      const s = fixture();
      s.venueArchives.length = 1;
      donor(s).inv = { [other]: donor(s).inv[key] };
      expect(plan(s).available).toBe(0);
      s.inv = { [other]: s.inv[key] };
      expect(plan(s).available).toBe(0);
    }
    const s = fixture();
    donor(s).profile = { tgId: 99 };
    expect(JSON.stringify(plan(s))).not.toContain('Парк');
    s.venueArchives[0].name = ' берег ';
    expect(plan(s).available).toBe(0);
    const p = fixture();
    p.venueArchives.push(p.venueArchives[0]);
    expect(plan(p).available).toBe(2001);
  });
  it('уважает ограничения перемещений обеих точек и не подменяет цену поставщика ценой остатка', () => {
    for (const patch of [
      { prices: {}, purchaseTerms: { [key]: { pricePerG: 5 } } }, { prices: { [key]: '0' } },
      { factHookahs: '3' }, { menuSales: { a: 2 } }, { shiftLosses: {} },
      { countSheets: [{ status: 'open' }] }, { arrivals: [{ name: 'мята', grams: 11, price: 2 }] },
      { inv: { [key]: { start: 50, end: '0' } } }, { stockMoves: [{}] },
    ]) {
      const state = fixture();
      state.venueArchives.length = 1;
      Object.assign(donor(state), patch);
      expect(plan(state).available).toBe(0);
      const here = { ...fixture(), ...patch };
      expect(plan(here).available ?? 0).toBe(0);
    }
  });
  it('пересчитывает дефицит после частичного переноса, не меняет цены и историю при отмене', () => {
    const s = fixture();
    const before = JSON.stringify(s), value = book(s);
    const move = first(s);
    expect(postTransfer(s, move.move, 'wrong', at).issue).toBeTruthy();
    const one = receiveTransfer(s, move, 'first', at);
    expect(book(one.next)).toBeCloseTo(value, 9);
    expect(plan(one.next)).toMatchObject({ available: 2001, need: 2001 });
    expect(first(one.next).move.from.id).toBe('shore');
    expect(receiveTransfer(one.next, move, 'again', at).issue).toBeTruthy();
    const two = receiveTransfer(one.next, first(one.next), 'second', at);
    expect(plan(two.next).short).toHaveLength(0);
    expect(two.next.venueArchives[2]).toBe(s.venueArchives[2]);
    expect(two.next.inv[key].start).toBe('70.02');
    expect(book(two.next)).toBeCloseTo(value, 9);
    expect(two.next.history).toBe(s.history);
    expect(two.next.queue).toBe(s.queue);
    expect(two.next.profile).toBe(s.profile);
    expect(reverseTransfer(two.next, one.record, at).issue).toBeTruthy();
    const copied = readCalculations(JSON.parse(JSON.stringify(exportCalculations(two.next))));
    const restored = restoreCalculations(s, copied);
    const step = reverseTransfer(restored, two.record, at).next;
    const last = reverseTransfer(step, one.record, at).next;
    expect(last.inv).toEqual(s.inv);
    expect(last.prices).toEqual(s.prices);
    expect(donor(last).inv).toEqual(donor(s).inv);
    expect(plan(last)).toEqual(plan(s));
    expect(JSON.stringify(s)).toBe(before);
  });
  it('отклоняет подмену направления, остатка, цены, повтор и копии под другим id', () => {
    const s = fixture(), move = first(s);
    const changed = fixture();
    const offer = first(changed);
    donor(changed).history[0].workUsage.rows[0][2] += 10000000;
    expect(receiveTransfer(changed, offer, 'id', at).issue).toBeTruthy();
    donor(changed).prices[key] = '12';
    expect(receiveTransfer(changed, move, 'id', at).issue).toBeTruthy();
    expect(receiveTransfer(switchVenue(s, 'park'), move, 'id', at).issue).toBeTruthy();
    expect(receiveTransfer(s, { ...move, move: { ...move.move, grams: 41 } }, 'id', at).issue).toBeTruthy();
    const copy = appendVenueCalculations(s, readCalculations(exportCalculations(s)), 'copy');
    expect(plan(switchVenue(copy, 'copy_1')).short).toHaveLength(0);
  });
  it('не полагается на подменённую полку, незаметно изменённое предложение и пересекающиеся имена', () => {
    const s = fixture();
    const forged = first(s);
    forged.move.grams = 41;
    forged.move.from.nextStart = '9';
    forged.move.to.nextStart = '51.01';
    expect(forged.recheck(s, forged.move)).toBe(false);
    s.venueArchives[0].shelf = { rows: [] };
    expect(plan(s).available).toBe(6001);
    s.inv['flavor:["МЯТА","a"]'] = { start: 5 };
    expect(plan(s).short).toHaveLength(0);
    expect(plan(s).excluded[0].issue).toContain('похожий аромат');
  });
  it('проверяет всю цепочку остатков и отвергает цикл или изменение веса в журнале', () => {
    const s = fixture();
    const { next } = receiveTransfer(s, first(s), 'first', at);
    const saved = next.stockMoves[0];
    const changed = to => ({ ...next, stockMoves: [{ ...saved, to: { ...saved.to, ...to } }] });
    for (const patch of [{ previous: 'first' }, { start: '11' }, { nextStart: '50' }])
      expect(plan(changed(patch)).issue).toContain('историю перемещений');
  });
  it('проверяет только свой профиль, не принимает чужую запись за базу и не исправляет хранилище', async () => {
    let current = true;
    const data = { ...fixture(), profile: { tgId: 42, consent: true, venue: 'Зал' } };
    const map = new Map([[LEGACY_KEY + ':42', JSON.stringify({ data, dirty: true })]]);
    const device = { getItem: key => map.get(key), setItem: vi.fn() };
    const store = createStationStorage({ initData: 'fixture', initDataUnsafe: { user: { id: 42 } } }, device, () => current);
    await store.load();
    device.setItem.mockClear();
    map.set(LEGACY_KEY + ':44', 'another');
    expect(store.deviceCurrent()).toBe(true);
    current = false;
    expect(store.deviceCurrent()).toBe(false);
    current = true;
    map.set(LEGACY_KEY + ':42', 'other');
    expect(store.deviceCurrent()).toBe(false);
    expect(store.saveLocal(data, { requireDevice: true })).toBe('failed');
    expect(device.setItem).not.toHaveBeenCalled();
  });
});
