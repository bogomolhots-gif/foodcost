import { describe, expect, it } from 'vitest';
import { computeShelf, DEFAULTS } from './calc.js';
import { savedSchedule, workForecast, workForecastCsv, workSnapshot } from './work-forecast.js';
import { exportCalculations, readCalculations, restoreCalculations, switchVenue } from './stations.js';

const current = { ...DEFAULTS, venueId: 'north', days: '7', profile: { venue: 'Зал', consent: true },
  inv: { Мята: { start: '100', end: '40' } }, prices: { Мята: '5,01' } };
function review(changes = {}, choices = {}) {
  const d = { ...current, ...changes };
  return workForecast(d, computeShelf(d), { days: '4', horizon: '7', ...choices });
}
const closed = (patch = {}, options = {}) => {
  const d = { ...current, inv: { Мята: { start: '160', end: '100' } }, ...patch };
  const workSchedule = review(d, { days: '6', ...options }).plan;
  return { id: 'one', closedAt: '2026-03-05', days: 7, workUsage: workSnapshot({ ...d, workSchedule }, computeShelf(d)) };
};

describe('прогноз по рабочим дням', () => {
  it('использует фактические дни, взвешивает интервалы и пропускает старые неполные данные', () => {
    const history = [closed(), { id: 'old', days: 80, top: [{ name: 'Мята', used: 400 }] }];
    const report = review({ history });
    expect(report).toMatchObject({ periods: 2, available: 1, totalG: 44, cents: 22044,
      rows: [{ intervals: 2, days: 10, stockG: 40, usedG: 120, perDay: 12, low: 10, high: 15, demandG: 84 }] });
    expect(workForecastCsv(report)).toContain('Сейчас · 60 г за 4 дн. | 05.03.2026 · 60 г за 6 дн.');
    expect(review({ history }, { depth: 0 })).toMatchObject({ totalG: 65, cents: 32565 });
    expect(review({ history }, { days: '' })).toMatchObject({ totalG: 30, rows: [{ days: 6, intervals: 1 }] });
    const noUse = closed({ inv: { Мята: { start: '100', end: '100' } } });
    expect(review({ history: [noUse] }).rows[0]).toMatchObject({ perDay: 6, low: 0, orderG: 2 });
  });

  it('отличает нулевой замер от отсутствия и требует подтверждения после неполного закрытия', () => {
    const history = [closed()];
    for (const end of ['', '-1', '1 5', '110']) {
      const result = review({ history, inv: { Мята: { start: '100', end } } });
      expect(result.included).toBe(0);
      expect(workForecastCsv(result)).toBe('');
    }
    const empty = { inv: { Мята: { start: '100', end: '0' } } };
    expect(review(empty).rows[0].reason).toMatch(/дни наличия/);
    expect(review({ ...empty, history }).rows[0]).toMatchObject({ intervals: 1, orderG: 70, stockG: 0 });
    expect(review(empty, { availability: [['Мята', '3']] }).rows[0]).toMatchObject({ orderG: 233.34, days: 3 });
    const unchecked = { history: [{ ...closed(), unmeasuredCount: 1 }] };
    expect(review(unchecked).issue).toMatch(/подтвердите/);
    expect(review(unchecked, { verified: true }).rows[0].intervals).toBe(2);
  });

  it('считает новый аромат только по дням наличия и отделяет пропущенное начальное значение', () => {
    const arrivals = [{ name: 'Мята', grams: '100', price: '650', packG: '25' }];
    const changes = { arrivals, inv: { Мята: { start: '0', end: '10' } } };
    expect(review(changes).included).toBe(0);
    const opts = { availability: [['Мята', '2']], packs: true };
    expect(review(changes, opts)).toMatchObject({ totalG: 325, cents: 211250, rows: [
      { perDay: 45, needG: 305, packageCount: 13, source: 'Последняя закупка' }] });
    expect(review({ arrivals, inv: { Мята: { end: '10' } } }, opts).included).toBe(0);
    expect(review({ arrivals: [{ ...arrivals[0], grams: '1 00' }] }).included).toBe(0);
    expect(review({ inv: { Мята: { start: '0', end: '0' } } }, opts).included).toBe(0);
  });

  it('не заимствует рабочие дни чужих точек и линеек, не удваивает копии и не допускает неверные замеры', () => {
    const first = closed();
    const wrongBrand = closed({ inv: { 'flavor:["Мята","Юг"]': { start: '160', end: '100' } } });
    const invalid = { ...first, workUsage: { ...first.workUsage, rows: [['Мята', 0, 100, 0, 0]] } };
    for (const history of [[first, first], [closed({ venueId: 'south' })], [invalid], [wrongBrand],
      [{ ...first, closedAt: '2026-02-29' }], [{ ...first, workUsage: { ...first.workUsage, count: 10 } }]]) {
      expect(review({ history }).rows[0].intervals).toBe(1);
    }
    const branded = { arrivals: [{ name: 'Мята', brand: 'Сад', grams: '100', price: '1000' }] };
    expect(review(branded).rows[0].reason).toMatch(/бренд/);
  });

  it('округляет вверх после вычета остатка, избегает лишних пачек и считает бюджет в копейках', () => {
    const terms = { Мята: { pricePerG: 5.01, packG: 25, date: '2026-01-11' } };
    const exact = { purchaseTerms: terms, inv: { Мята: { start: '75', end: '25' } } };
    expect(review(exact, { packs: true, horizon: '4' })).toMatchObject({ totalG: 25, cents: 12525 });
    expect(review({ ...exact, inv: { Мята: { start: '75.000001', end: '25' } } }, { packs: true, horizon: '4' }))
      .toMatchObject({ totalG: 50, cents: 25050, rows: [{ needG: 25.01, packageCount: 2 }] });
    const tiny = { inv: { Мята: { start: '15.5', end: '1' } } };
    expect(review(tiny, { horizon: '4' }).cents).toBe(6764);
    expect(review({ prices: {} })).toMatchObject({ totalG: 65, missing: 1, cents: null });
    expect(review({ purchaseTerms: { Мята: { pricePerG: '1 5' } } }).cents).toBeNull();
  });

  it('проверяет дни и горизонт, сохраняет дни только своей точки и переживает штатную копию', () => {
    for (const days of ['0', '8', '-1', '1.5', '1 2']) expect(review({}, { days }).error).toBeTruthy();
    for (const horizon of ['', '0', '366', '10.5', '1 2']) expect(review({}, { horizon }).error).toBeTruthy();
    for (const value of ['0', '5', '-1', '1.2']) expect(review({}, { availability: [['Мята', value]] }).issue).toBeTruthy();
    const station = { ...current, workSchedule: review().plan, history: [closed()] };
    const restored = restoreCalculations(station, readCalculations(JSON.parse(JSON.stringify(exportCalculations(station)))));
    expect(restored.workSchedule).toEqual(station.workSchedule);
    expect(restored.history).toEqual(station.history);
    expect(savedSchedule({ ...station, days: '6' })).toBeNull();
    expect(savedSchedule({ ...station, venueId: 'south' })).toBeNull();
    const south = switchVenue(station, 'south', 'Юг');
    expect(south.workSchedule).toBeNull();
    expect(switchVenue(south, 'north').workSchedule).toEqual(station.workSchedule);
  });

  it('выгружает каждую позицию один раз, отдельно пропуски и неполные суммы, экранирует имена', () => {
    const data = { inv: { ...current.inv, '=2+2; лист': { start: '100', end: '10' }, Киви: { start: '10' } } };
    const report = review(data);
    expect(report).toMatchObject({ included: 2, missing: 1, cents: 32565, orders: 2 });
    const csv = workForecastCsv(report);
    expect(csv).toContain('"\'=2+2; лист"');
    expect(csv.split('\r\n')).toHaveLength(4);
    expect(csv).toMatch(/Киви;;Пропуск;.*Нет текущего замера/);
    expect(csv).toContain(';325,65;');
    expect(csv).not.toMatch(/Зал|north|NaN|undefined/);
  });
});
