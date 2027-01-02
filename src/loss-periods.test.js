import { expect, it } from 'vitest';
import { computeShelf, DEFAULTS, receiptFlavor } from './calc.js';
import { lossBasis } from './loss-basis.js';
import { compareLossPeriods, lossPeriodsCsv } from './loss-periods.js';
import { changeLoss, closedShiftReport } from './shift-losses.js';
import { appendVenueCalculations, exportCalculations, readCalculations, restoreCalculations, switchVenue } from './stations.js';

const venue = 'north';
function close(n, rows, days = 7) {
  let d = { ...DEFAULTS, days: String(days), venueId: venue, seenDemo: true,
    inv: Object.fromEntries(rows.map(([key]) => [key, { start: '100', end: '5' }])),
    prices: Object.fromEntries(rows.filter(([, rate]) => rate !== null).map(([key, rate]) => [key, String(rate)])) };
  for (const [key, , ...entries] of rows) {
    for (const [i, grams] of entries.entries()) {
      d = changeLoss(d, { key, day: '1', shift: String(i + 1), grams: String(grams) }).next;
    }
  }
  const id = 'period' + n;
  return { id, closedAt: '2026-12-' + (10 + n), days, preliminary: false,
    losses: { ...lossBasis(d, computeShelf(d)), periodId: id } };
}
const a = close(1, [['Мята', 10, 1, 2], ['Корица', 8, 5], ['Без замеров', 20]]);
const b = close(2, [['Корица', 5, 4], ['Мята', 12, 6]], 14);
const read = (older = a, later = b) => compareLossPeriods([later, older], venue);

it('сводит вклад веса и цены до копейки по тем же итогам, что ведомости смен, без исходной полки', () => {
  const snapshot = JSON.stringify([a, b]);
  const result = read();
  expect(result).toMatchObject({
    first: { shifts: 2, days: 7 }, second: { shifts: 1, days: 14 }, compared: 2, common: 2,
    weight: { before: 8, after: 10, delta: 2 },
    totals: { before: 7000, after: 9200, delta: 2200, volume: 2200, price: 0, unresolved: 0 },
    rows: [
      { name: 'Мята', grams: 3, delta: 4200, volume: 3000, price: 1200, before: { shifts: 2 }, after: { shifts: 1 } },
      { name: 'Корица', grams: -1, delta: -2000, volume: -800, price: -1200 },
    ],
  });
  expect(result.totals.delta).toBe(closedShiftReport(venue, b).cost - closedShiftReport(venue, a).cost);
  expect(JSON.stringify([a, b])).toBe(snapshot);
});

it('округляет стоимость всей позиции, не цену грамма или каждую смену', () => {
  const report = read(close(1, [['Лайм', 5.005, 1, 1]]), close(2, [['Лайм', 4.995, 0.1, 0.2, 2.7]]));
  expect(report.totals).toMatchObject({ before: 1001, after: 1499, delta: 498, volume: 501, price: -3 });
  expect(report.weight).toEqual({ before: 2, after: 3, delta: 1 });
  const decimal = read(close(1, [['Мята', 1, 0.1, 0.2]]), close(2, [['Мята', 1, 0.1, 0.3]]));
  expect(decimal.rows[0].grams).toBe(0.1);
  expect(decimal.weight.delta).toBe(0.1);
});

it('различает ноль, отсутствие цены, бесплатный товар и неподтверждённую запись', () => {
  const first = close(1, [['Ноль', null, 0], ['Нет цены', null, 1], ['Бесплатно', 0, 7],
    ['Без разделения', null, 0], ['Пропуск', 100], ['Раньше', 8, 1], ['Ноль теперь', 3, 5]]);
  const second = close(2, [['Ноль', null, 0], ['Нет цены', 5, 3], ['Бесплатно', 2, 9],
    ['Без разделения', 7, 2], ['Пропуск', 8, 2], ['Ноль теперь', null, 0]]);
  const result = read(first, second);
  const get = name => result.rows.find(row => row.name === name);
  expect(result).toMatchObject({ common: 5, compared: 4, weight: { before: 13, after: 14, delta: 1 },
    totals: { before: 1500, after: 3200, delta: 1700, volume: -1500, price: 1800, unresolved: 1400, unsplit: 1 } });
  expect(get('Ноль')).toMatchObject({ delta: 0, volume: 0, price: 0 });
  expect(get('Нет цены')).toMatchObject({ delta: null, grams: 2, before: { cost: null } });
  expect(get('Бесплатно')).toMatchObject({ delta: 1800, volume: 0, price: 1800 });
  expect(get('Без разделения')).toMatchObject({ delta: 1400, unresolved: 1400 });
  expect(get('Без разделения').volume).toBeUndefined();
  expect(get('Пропуск')).toMatchObject({ delta: null, grams: null, before: undefined, after: { cost: 1600 } });
  expect(get('Раньше')).toMatchObject({ delta: null, grams: null, after: undefined });
  expect(get('Ноль теперь')).toMatchObject({ delta: -1500, volume: -1500, price: 0 });
});

it('сравнивает только точные ключи, не складывает разные бренды с одинаковым ароматом', () => {
  const key = brand => receiptFlavor({ name: 'Ананас', brand }).key;
  const report = read(close(1, [[key('А'), 2, 1]]), close(2, [[key('Б'), 4, 3]]));
  expect(report).toMatchObject({ totals: null, weight: null, compared: 0, common: 0 });
  expect(report.rows.map(row => row.brand)).toEqual(['А', 'Б']);
  const onlyWeight = read(close(1, [['Лайм', null, 1]]), close(2, [['Лайм', null, 3]]));
  expect(onlyWeight).toMatchObject({ totals: null, weight: { delta: 2 }, compared: 0, common: 1 });
});

it('не восстанавливает пробелы старого архива из продаж, полки или соседнего периода', () => {
  const old = { id: 'old', closedAt: '2026-12-01', days: 7, usedG: 4, usedRub: 417, soldMenu: { cost: 12 } };
  expect(read(old).issue).toMatch(/не было ведомости/);
  expect(compareLossPeriods([b, a, old], venue, 2, 1).rows).toBeUndefined();
  expect(read(a, { ...b, preliminary: true }).preliminary).toBe(true);
  for (const history of [[a, b], [a, a], [b, a, a], [b], [{ ...b, closedAt: a.closedAt }, a],
    [{ ...b, closedAt: '2025-02-29' }, a], [{ ...b, days: 7 }, a], [{ ...b, id: 'new' }, a]]) {
    expect(compareLossPeriods(history, venue).issue).toBeTruthy();
  }
  expect(compareLossPeriods([b, a], venue, 0, 1).issue).toBeTruthy();
  expect(compareLossPeriods([b, a], 'elsewhere').issue).toBeTruthy();
});

it('не принимает другие точки, дубли, повреждённые или конфликтующие замеры', () => {
  for (const patch of [
    losses => { losses.venue = 's'; },
    losses => { losses.book.venue = 's'; },
    losses => { losses.book.anchor = 'other'; },
    losses => { losses.book.entries[0].grams = 99; },
    losses => { losses.book.entries.push(losses.book.entries[0]); },
    losses => { losses.rows[0][2] = -1; },
    losses => { losses.rows.push(losses.rows[0]); },
    losses => { losses.rows = []; },
    losses => { losses.rows = [null]; },
  ]) {
    const broken = structuredClone(b);
    patch(broken.losses);
    const result = read(a, broken);
    expect(result.issue).toBeTruthy();
    expect(result.rows).toBeUndefined();
    expect(lossPeriodsCsv(result, 'А', 'Б')).toBe('');
  }
});

it('отказывается от чрезмерно большой промежуточной оценки, даже если итоговые суммы безопасны', () => {
  const first = close(1, [['Лайм', 1, 0]]);
  first.losses.rows[0][2] = Number.MAX_VALUE;
  expect(read(first, close(2, [['Лайм', 1, 8]])).issue).toBeTruthy();
});

it('защищает ячейки CSV от формул, сохраняет нули и оставляет пропуски пустыми', () => {
  const key = receiptFlavor({ name: '=2+2', brand: '+1' }).key;
  const report = read(close(1, [[key, null, 0], ['Мята', 4, 0]]), close(2, [[key, 3, 1.5]]));
  const csv = lossPeriodsCsv(report, 'А', 'Б');
  expect(csv).toContain("'=2+2;'+1;А;Б;1;0;;0,00;1;1,5;3;4,50;1,5;4,50;;;4,50;");
  expect(csv).toContain('Мята;;А;Б;1;0;4;0,00;;;;;;;;;;Нет записи');
  expect(csv).not.toContain(venue);
});

it('после экспорта и восстановления сравнивает только исходную точку и сохраняет старые записи без изменений', () => {
  const d = { ...DEFAULTS, venueId: venue, seenDemo: true, profile: { venue: 'Зал', consent: true },
    prices: { Мята: '909' }, history: [b, a] };
  const backup = readCalculations(exportCalculations(d));
  const prior = JSON.stringify(backup);
  const restored = restoreCalculations(d, backup);
  const copy = appendVenueCalculations(d, backup, 'other');
  const other = switchVenue(copy, copy.venueArchives[0].id);
  expect(compareLossPeriods(restored.history, venue)).toEqual(read());
  expect(compareLossPeriods(other.history, other.venueId).rows).toBeUndefined();
  expect(JSON.stringify(backup)).toBe(prior);
});
