import { expect, it } from 'vitest';
import { computeCost, computeShelf, DEFAULTS, receiptFlavor } from './calc.js';
import { lossBasis } from './menu-basis.js';
import { menuReport, menuTotals } from './menu-report.js';
import { reconcileMenu } from './stock-review.js';
import { changeLoss, closedShiftReport, shiftCsv, shiftReport, undoLoss } from './shift-losses.js';
import { appendVenueCalculations, exportCalculations, readCalculations, restoreCalculations, switchVenue } from './stations.js';
import { acceptCountPair, countFile, issueCountPair, undoCountPair } from './count-sheets.js';

const station = { ...DEFAULTS, days: '7', venueId: 'north', seenDemo: true,
  profile: { venue: 'Зал', consent: true, name: 'Тест' },
  inv: { Мята: { start: '100', end: '55' }, Корица: { start: '45', end: '29' } },
  prices: { Мята: '10', Корица: '12' },
  menuRecipes: [
    { id: 'm', name: 'Летний', price: '900', parts: [{ key: 'Мята', label: 'Мята', grams: '20' }] },
    { id: 's', name: 'Пряный', price: '260', parts: [{ key: 'Корица', label: 'Корица', grams: '18' }] },
  ],
  menuSales: { m: '2', s: '1' }, factHookahs: '3',
};
const input = { key: 'Мята', day: '1', shift: '2', grams: '3,5' };
const save = (d = station, patch = {}) => changeLoss(d, { ...input, ...patch }).next;
function snapshot(d) {
  const shelf = computeShelf(d);
  const review = reconcileMenu(d.menuRecipes, d.menuSales, d.factHookahs, shelf, d.arrivals);
  const sales = menuReport(d, shelf, computeCost(d, shelf), d.menuRecipes, review);
  return { losses: lossBasis(d, shelf, review, sales), soldMenu: menuTotals(sales) };
}
function data(d) {
  const { losses, soldMenu } = snapshot(d);
  return shiftReport(d.venueId, losses, soldMenu);
}
const mint = d => data(d).rows.find(row => row.key === 'Мята');

it('показывает отклонение без приписывания потерь и отделяет пропуск от нулевого замера', () => {
  const clean = data(station);
  expect(clean).toMatchObject({ total: null, cost: null, shifts: [], balance: { unexplained: 2600 } });
  expect(mint(station)).toMatchObject({ used: 45, logged: null, plan: 40, rest: 5, restCost: 5000 });
  const zero = save(station, { grams: '0' });
  expect(data(zero)).toMatchObject({ total: 0, cost: 0, shifts: [{ grams: 0, cost: 0 }] });
  expect(mint(zero)).toMatchObject({ logged: 0, loggedCost: 0, rest: 5 });
  for (const pos of [{ start: '100' }, { end: '0' }, { start: '100', end: '101' }]) {
    const d = { ...station, inv: { ...station.inv, Мята: pos } };
    expect(mint(d)).toMatchObject({ used: null, rest: null });
    expect(changeLoss(d, input).issue).toBeTruthy();
    expect(data(d).balance).toBeNull();
  }
  const noUse = { ...station, inv: { ...station.inv, Мята: { start: '100', end: '100' } } };
  expect(mint(noUse)).toMatchObject({ used: 0, rest: -40 });
  expect(save(noUse, { grams: '0' })).toBeTruthy();
});

it('отделяет нулевую кассу от пустой, несовпадения с продажами и продаж без рецепта', () => {
  const d = { ...station, menuSales: {}, factHookahs: '0' };
  expect(mint(d)).toMatchObject({ plan: 0, rest: 45 });
  for (const record of [{ ...d, factHookahs: '' }, { ...station, factHookahs: '4' },
    { ...station, menuSales: { ...station.menuSales, missing: '2' } }]) {
    expect(mint(record).plan).toBeNull();
    expect(mint(record).rest).toBeNull();
    expect(data(save(record)).balance).toBeNull();
  }
});

it('сводит подтверждённые потери смен с выручкой без второго вычета и сохраняет отрицательный остаток разницы', () => {
  const first = save(station, { grams: '2.25', shift: '1' });
  const second = save(first, { grams: '1,25' });
  const d = save(second, { key: 'Корица', grams: '0' });
  const report = data(d);
  expect(report).toMatchObject({ total: 3.5, cost: 3500,
    balance: { revenue: 206000, cost: 80950, remaining: 125050, logged: 3500,
      unexplained: -900, rounding: 0, after: 122450 } });
  expect(report.shifts.map(s => [s.day, s.shift, s.grams, s.cost])).toEqual([[1, 1, 2.25, 2250], [1, 2, 1.25, 1250]]);
  expect(mint(d)).toMatchObject({ rest: 1.5, restCost: 1500 });
  expect(data(station).balance.after).toBe(report.balance.after);
  for (const key of ['inv', 'arrivals', 'prices', 'history', 'menuSales', 'countSheets']) expect(d[key]).toBe(station[key]);
  expect(shiftCsv(report)).not.toMatch(/Зал|Тест|Летний|north/);
});

it('для каждой позиции округляет смены нарастающим итогом и сверяет остаток до копейки', () => {
  const d = { ...station, prices: { Мята: '5.005', Корица: '6.333333' } };
  const result = data(save(save(d, { grams: '1' }), { shift: '1', grams: '1' }));
  expect(result.entries.map(row => row.cost)).toEqual([501, 500]);
  expect(result.cost).toBe(1001);
  const { revenue, cost, logged, unexplained, rounding, after } = result.balance;
  expect(revenue - cost - logged - unexplained - rounding).toBe(after);
  expect(after).toEqual(Math.round(snapshot(d).soldMenu.afterCount * 100));
  const { losses, soldMenu } = snapshot(save(d));
  expect(shiftReport(d.venueId, losses, { ...soldMenu, afterCount: soldMenu.afterCount - 10 }).balance).toBeNull();
});

it('не подменяет цену ручной, усреднённой при неизвестном начале или некорректным приходом', () => {
  for (const d of [{ ...station, prices: {} },
    { ...station, prices: {}, arrivals: [{ name: 'Мята', grams: '5', price: '10' }] },
    { ...station, arrivals: [{ name: 'Мята', grams: '5', price: '' }] }]) {
    const report = data(save(d));
    expect(report).toMatchObject({ total: 3.5, cost: null, balance: null, entries: [{ cost: null }] });
    expect(shiftCsv(report)).toContain('Мята;;3,5;');
  }
  const free = data(save({ ...station, prices: { ...station.prices, Мята: '0' } }));
  expect(free).toMatchObject({ total: 3.5, cost: 0 });
});

it('добавление, исправление и удаление требуют валидную позицию, точные числа, уникальность и достаточный расход', () => {
  for (const patch of [{ grams: '' }, { grams: '1 0' }, { grams: '-1' }, { grams: '1.001' }, { grams: '45,01' },
    { grams: 'NaN' }, { day: '8' }, { day: '1.5' }, { shift: '0' }, { shift: '1e2' }, { key: 'Чужой' }]) {
    expect(changeLoss(station, { ...input, ...patch }).issue).toBeTruthy();
  }
  const d = save();
  expect(changeLoss(d, input).issue).toMatch(/уже/);
  expect(changeLoss(d, { ...input, day: '2', grams: '41.51' }).issue).toMatch(/превышает/);
  const edited = changeLoss(d, { ...input, grams: '45' }, 0).next;
  expect(data(edited).total).toBe(45);
  const result = changeLoss(edited, null, 0).next;
  expect(result.shiftLosses).toBeNull();
  expect(undoLoss(result, { before: edited, after: result }).next).toEqual(edited);
  expect(undoLoss({ ...result }, { before: edited, after: result }).issue).toBeTruthy();
});

it('при правках замеров и срока не переносит потери автоматически и не скрывает конфликт', () => {
  const d = save();
  const changed = { ...d, inv: { ...d.inv, Мята: { start: '100', end: '98' } } };
  const report = data(changed);
  expect(report).toMatchObject({ total: null, cost: null, conflict: true, balance: null });
  expect(shiftCsv(report)).toBe('');
  expect(changeLoss(changed, null, 0).next.inv).toEqual(changed.inv);
  expect(data({ ...d, days: '10' }).issue).toBeTruthy();
  expect(data({ ...d, history: [{ id: 'next' }] }).issue).toBeTruthy();
  const duplicated = { ...d.shiftLosses, entries: d.shiftLosses.entries.concat(d.shiftLosses.entries) };
  expect(data({ ...d, shiftLosses: duplicated }).issue).toBeTruthy();
});

it('использует независимые бренды и защищает табличную выгрузку от формул', () => {
  const keys = ['А', 'Б'].map(brand => receiptFlavor({ name: '=2+2', brand }).key);
  const d = { ...station, inv: Object.fromEntries(keys.map(k => [k, { start: '20', end: '10' }])),
    prices: { [keys[0]]: '1', [keys[1]]: '3' }, factHookahs: '0', menuSales: {} };
  const saved = save(save(d, { key: keys[0], grams: '2' }), { key: keys[1], grams: '1' });
  const report = data(saved);
  expect(report.total).toBe(3);
  expect(report.cost).toBe(500);
  expect(shiftCsv(report)).toContain("'=2+2;Б;1;3");
});

it('история хранит цены и вес периода, копия и возврат в точку не смешивают записи разных точек', () => {
  const d = save({ ...station, venueArchives: [{ id: 'b', name: 'Парк', data: DEFAULTS }] });
  const { losses, soldMenu } = snapshot(d);
  const foreign = switchVenue(d, 'b');
  expect(data(foreign).entries).toEqual([]);
  expect(shiftReport(foreign.venueId, losses, soldMenu).issue).toBeTruthy();
  const back = switchVenue(foreign, station.venueId);
  expect(data(back).total).toBe(3.5);
  const imported = restoreCalculations(station, readCalculations(exportCalculations({ ...d, history: [{ losses, soldMenu }] })));
  const closed = imported.history[0];
  imported.prices = {};
  expect(shiftReport(d.venueId, closed.losses, closed.soldMenu).balance.after).toBe(122450);
  expect(shiftReport(d.venueId, { ...losses, rows: [null] }, soldMenu).issue).toBeTruthy();
});

it('не считает расхождение двух ответов потерей, отмена замера снимает возможность учесть потери', () => {
  let serial = 0;
  const d = { ...station, inv: { ...station.inv, Мята: { start: '100' } } };
  const { next, pair } = issueCountPair(d, ['Мята'], () => 'synthetic-000' + serial++, '2027-01-02T00:00:00.000Z');
  const files = [countFile(pair[0], ['54']), countFile(pair[1], ['56'])];
  const accepted = acceptCountPair(next, pair, files, [{ id: pair[0].rows[0].id, repeat: '55' }]);
  expect(mint(accepted.next)).toMatchObject({ used: 45, logged: null, rest: 5 });
  const counted = save(accepted.next);
  expect(undoCountPair(counted, accepted.undo).issue).toBeTruthy();
  const undone = undoCountPair(accepted.next, accepted.undo).next;
  expect(mint(undone).used).toBeNull();
  expect(changeLoss(undone, input).issue).toBeTruthy();
});

it('проверяет идентификатор закрытия и при импорте в новую точку отделяет ведомости, сохраняя исходные данные', () => {
  const active = save();
  const { losses, soldMenu } = snapshot(active);
  const closed = { id: 'closed', days: 7, losses: { ...losses, periodId: 'closed' }, soldMenu };
  const archive = readCalculations(exportCalculations({ ...station, history: [closed],
    periodUndo: { id: closed.id, before: active, previousTail: closed } }));
  const original = JSON.stringify(archive);
  expect(closedShiftReport(station.venueId, closed).balance.after).toBe(122450);
  for (const patch of [{ id: 'different' }, { days: 8 }]) {
    expect(closedShiftReport(station.venueId, { ...closed, ...patch }).issue).toBeTruthy();
  }
  const copied = appendVenueCalculations(station, archive, 'copy');
  const another = restoreCalculations({ ...station, profile: { venue: 'Другая точка' } }, archive);
  for (const point of [another, switchVenue(copied, copied.venueArchives[0].id)]) {
    expect(point.history[0].losses).toBeUndefined();
    expect(point.history[0].soldMenu).toEqual(soldMenu);
    expect(point.periodUndo.before.shiftLosses).toBeNull();
    expect(point.periodUndo.previousTail.losses).toBeUndefined();
  }
  expect(restoreCalculations(station, archive).periodUndo.before.shiftLosses).toEqual(active.shiftLosses);
  expect(JSON.stringify(archive)).toEqual(original);
});
