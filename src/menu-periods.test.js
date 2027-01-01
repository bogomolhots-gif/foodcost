import { describe, expect, it } from 'vitest';
import { computeCost, computeShelf, DEFAULTS } from './calc.js';
import { readMenuRecipes } from './menu.js';
import { menuReport, menuTotals } from './menu-report.js';
import { compareMenuPeriods, menuBasis, menuPeriodCsv, menuPeriodNames } from './menu-periods.js';
import { exportCalculations, readCalculations, restoreCalculations } from './stations.js';

const mint = { id: 'm', name: 'Летний', price: '900', parts: [{ key: 'Мята', label: 'Мята', grams: '20' }] };
const spice = { id: 's', name: 'Пряный', price: '260', parts: [{ key: 'Корица', label: 'Корица', grams: '18' }] };
const cherry = { id: 'v', name: 'Пряный', price: '300', parts: [{ key: 'Вишня', label: 'Вишня', grams: '10' }] };
const updated = { ...mint, name: 'Новое название', price: '950', parts: [{ ...mint.parts[0], grams: '18' }] };
const active = {
  ...DEFAULTS, venueId: 'north', profile: { venue: 'Зал', name: 'Пользователь', consent: true }, seenDemo: true,
  inv: { Мята: { start: '100', end: '55' }, Корица: { start: '45', end: '29' }, Вишня: { start: '50', end: '40' } },
  prices: { Мята: '10', Корица: '12', Вишня: '15' },
  menuRecipes: [mint, spice], menuSales: { m: '2', s: '1' }, factHookahs: '3',
};
function close(day, changes = {}) {
  const d = { ...active, ...changes };
  const shelf = computeShelf(d), cost = computeCost(d, shelf), menu = readMenuRecipes(d.menuRecipes);
  const report = menuReport(d, shelf, cost, menu);
  return { id: 'p' + day, closedAt: '2026-03-' + day, days: 7, preliminary: false,
    salesRecorded: true, factHookahs: cost.factHookahs, soldMenu: menuTotals(report),
    menuBasis: menuBasis(d, report, menu, shelf, cost) };
}
const first = close(10);
const second = close(17, { prices: { ...active.prices, Мята: '11' }, menuRecipes: [updated, cherry],
  menuSales: { m: '3', v: '1' }, factHookahs: '4' });
const compare = (a = first, b = second) => compareMenuPeriods([b, a], 'north');

describe('вклад позиций между закрытиями', () => {
  it('сводит объём, цену, вес и затраты до копейки, разделяет одноимённые рецепты с разными ID', () => {
    const report = compare();
    expect(report).toMatchObject({ first: { balance: 125050 }, second: { balance: 214800 },
      difference: 89750, totals: { volume: 63550, price: 15000, recipe: 6000, costs: -5400, range: 10600 } });
    expect(report.rows.map(row => [row.id, row.delta])).toEqual([['m', 79150], ['v', 8550], ['s', 2050]]);
    expect(report.rows[0].before.price).toBe(90000);
    expect(report.rows[0].after.cost).toBe(78750);
    expect(report.rows[1].before).toBeUndefined();
    expect(report.rows[2].after).toBeUndefined();
    expect(report.rows.reduce((sum, row) => sum + row.delta, 0)).toEqual(report.difference);
    const names = menuPeriodNames(report.rows, [updated, cherry]);
    expect([...names.values()]).toEqual(['Новое название', 'Пряный', 'Вне меню №3']);
  });

  it('переоценивает все чаши одной строкой до округления, учитывает план на чашу', () => {
    const tiny = { ...mint, parts: [{ ...mint.parts[0], grams: '0.1' }] };
    const station = { ...active, menuRecipes: [tiny], menuSales: { m: '1' }, factHookahs: '1', prices: { Мята: '0.05' } };
    const a = close(10, station);
    const b = close(17, { ...station, menuSales: { m: '3' }, factHookahs: '3', coalPrice: '9' });
    expect(a.menuBasis.rows[0].cost).toBe(6451);
    expect(compare(a, b).totals).toEqual({ volume: 167099, price: 0, recipe: 0, costs: -2100 });
  });

  it('при неизвестной ставке нового состава даёт только совместное влияние', () => {
    const b = close(17, { menuRecipes: [{ ...cherry, id: 'm', name: 'Вишнёвый' }, spice] });
    const row = compare(first, b).rows.find(item => item.id === 'm');
    expect(row.effects).toEqual({ volume: 0, price: -120000, combined: 10000 });
    expect(row.delta).toBe(-110000);
  });

  it('при старых сводках оставляет только проверяемое изменение, не дополняет цены из живого меню', () => {
    const old = { ...first, days: 8, menuBasis: undefined };
    const report = compare(old);
    expect(report.note).toMatch(/нет строк/);
    expect(report.differentDays).toBe(true);
    expect(report.difference).toBe(89750);
    expect(report.rows).toBeUndefined();
    expect(menuPeriodCsv(report)).toBe('');
    expect(close(10, { factHookahs: '20' }).menuBasis).toBeNull();
    expect(close(10, { menuRecipes: [mint, spice, { ...mint, name: 'Дубль' }] }).menuBasis).toBeNull();
    expect(close(10, { menuRecipes: [{ ...mint, price: '9 00' }, spice] }).menuBasis).toBeNull();
    expect(close(10, { inv: { ...active.inv, Мята: { start: '1 00', end: '42' } } }).menuBasis).toBeNull();
  });

  it('не смешивает точки, повтор закрытия, неподтверждённые или испорченные итоги', () => {
    expect(compareMenuPeriods([second, first], 'south').issue).toMatch(/другой точке/);
    expect(compare(first, first).issue).toBeTruthy();
    for (const patch of [{ id: second.id }, { closedAt: '?' }, { closedAt: '2026-03-19' }, { days: 0 },
      { preliminary: true }, { salesRecorded: 1 }, { factHookahs: -1 }, { soldMenu: undefined },
      { soldMenu: { ...first.soldMenu, remaining: 0 } }, { soldMenu: { ...first.soldMenu, foodCost: 10 } }]) {
      expect(compare({ ...first, ...patch }).issue).toBeTruthy();
    }
  });

  it('не показывает неполный рейтинг при дубле, подмене стоимости, числа продаж или ингредиента', () => {
    for (const change of [
      basis => { basis.rows[1].id = basis.rows[0].id; },
      basis => { basis.rows[0].cost += 1; },
      basis => { basis.rows[0].count += 1; },
      basis => { basis.rows[0].price = 0; },
      basis => { basis.rows[0].parts[0][2] = 15; },
      basis => { basis.rows[0].parts.push(basis.rows[0].parts[0]); },
      basis => { basis.extras = Infinity; },
      basis => { basis.rows.pop(); },
    ]) {
      const basis = structuredClone(first.menuBasis);
      change(basis);
      const review = compare({ ...first, menuBasis: basis });
      expect(review.note).toMatch(/не сходится/);
      expect(review.rows).toBeUndefined();
    }
    expect(compare({ ...first, factHookahs: 2 }).note).toMatch(/не сходится/);
  });

  it('сохраняет детализацию в копии расчётов, не меняет исходники, не выводит ключи и названия ингредиентов в CSV', () => {
    const d = { ...active, history: [second, first] };
    const original = JSON.stringify(d);
    const restored = restoreCalculations(d, readCalculations(JSON.parse(JSON.stringify(exportCalculations(d)))));
    expect(restored.history).toEqual(d.history);
    const report = compareMenuPeriods(restored.history, 'north');
    const names = menuPeriodNames(report.rows, [{ ...updated, name: '=2+2; пример' }, cherry]);
    const csv = menuPeriodCsv(report, names, '10.03.2026', '17.03.2026');
    expect(csv.split('\r\n')).toHaveLength(4);
    expect(csv).toContain('"\'=2+2; пример"');
    expect(csv).toContain(';791,50;635,50;150,00;60,00;-54,00;');
    expect(csv).not.toMatch(/Мята|Корица|Вишня|north|Пользователь/);
    expect(JSON.stringify(first)).not.toMatch(/Летний|Пряный|Пользователь/);
    expect(JSON.stringify(d)).toBe(original);
  });
});
