import { describe, expect, it } from 'vitest';
import { computeCost, computeShelf, DEFAULTS } from './calc.js';
import { readMenuRecipes } from './menu.js';
import { menuReport, menuReportCsv, menuReportLines, menuTotals } from './menu-report.js';
import { ownerSummary, shiftSummary } from './owner-summary.js';
import { switchVenue } from './stations.js';

const mint = { id: 'm', name: 'Летний', price: '900', parts: [{ key: 'Mint', label: 'Mint', grams: '20' }] };
const spice = { id: 's', name: 'Пряный', price: '260', parts: [{ key: 'Spice', label: 'Spice', grams: '18' }] };
const base = {
  ...DEFAULTS, profile: { venue: 'Терраса', name: 'Управляющий' }, seenDemo: true,
  inv: { Mint: { start: '100', end: '55' }, Spice: { start: '45', end: '29' } },
  prices: { Mint: '10', Spice: '12' }, menuRecipes: [mint, spice],
  factHookahs: '3', menuSales: { m: '2', s: '1' },
};

function inputs(fields) {
  const station = { ...base, ...fields };
  const shelf = computeShelf(station);
  return [station, shelf, computeCost(station, shelf), readMenuRecipes(station.menuRecipes)];
}
const calculate = fields => menuReport(...inputs(fields));

describe('продажи и себестоимость меню', () => {
  it('взвешивает по выручке и учитывает встречные отклонения полки только на уровне заведения', () => {
    const report = calculate({ manualGram: '65', price: '99999' });
    expect(report).toMatchObject({
      count: 3, revenue: 2060, cost: 809.5, remaining: 1250.5, foodCost: 39.3,
      rows: [{ id: 'm', cost: 529, revenue: 1800, remaining: 1271, foodCost: 29.39 },
        { id: 's', cost: 280.5, revenue: 260, remaining: -20.5, foodCost: 107.88 }],
      attention: [{ id: 's', targetPrice: 935, excess: 202.5 }],
      measured: { over: 50, under: 24, change: 26, remaining: 1224.5, rounding: 0 },
    });
    expect(menuTotals(report)).toEqual({ revenue: 2060, cost: 809.5, remaining: 1250.5, foodCost: 39.3, afterCount: 1224.5 });
  });

  it('не относит стоимость продаж на непроданные рецепты и не использует вместо цены меню общую цену', () => {
    const menuRecipes = [mint, { ...spice, price: '' }];
    const blocked = calculate({ menuRecipes });
    expect(blocked).toMatchObject({ action: 'menu', id: 's' });
    expect(blocked.revenue).toBeUndefined();
    expect(calculate({ menuRecipes, menuSales: { m: 3, s: '0' } }).rows).toMatchObject([{ id: 'm', count: 3 }]);
  });

  it('оставляет только покрытие себестоимости без заданной цели', () => {
    const result = calculate({ targetFoodCost: '' });
    expect(result.attention).toMatchObject([{ id: 's', excess: null, targetPrice: null }]);
    expect(result.target).toBeNull();
    expect(menuReportCsv(result)).toContain('107,88;;');
  });

  it('сначала указывает на отрицательный результат, даже если у другой чаши больше превышение бюджета', () => {
    const report = calculate({ menuRecipes: [{ ...mint, price: '400' }, spice] });
    expect(report.attention).toMatchObject([
      { id: 's', excess: 202.5, remaining: -20.5 }, { id: 'm', excess: 289, remaining: 271 },
    ]);
  });

  it('различает одноимённые ароматы разных брендов и видит превышение бюджета на копейку', () => {
    const recipe = { ...mint, price: '100', parts: [{ key: 'flavor:["Mint","Север"]', label: 'Mint', grams: '1' }] };
    const state = { inv: {}, prices: {}, arrivals: [
      { name: 'Mint', brand: 'Юг', grams: '1000', price: '15000' },
      { name: 'Mint', brand: 'Север', grams: '1000', price: '30005' },
    ], menuRecipes: [recipe], bowls: [], supplies: [], coalsPerBowl: '0',
    menuSales: { m: 1 }, factHookahs: '1 шт.' };
    expect(calculate(state).attention).toMatchObject([{ cost: 30.01, excess: 0.01, targetPrice: 101 }]);
    expect(calculate({ ...state, arrivals: state.arrivals.slice(0, 1) }).action).toBe('receipt');
  });

  it('округляет одну строку после умножения и отдельно учитывает копейки при сравнении с полкой', () => {
    const result = calculate({
      bowls: [], supplies: [], coalsPerBowl: '0', prices: { Mint: '5.01' },
      inv: { Mint: { start: '54', end: '0' } },
      menuRecipes: ['m', 's'].map(id => ({
        ...mint, id, name: id, price: '100,05', parts: [{ ...mint.parts[0], grams: '13.5' }],
      })), menuSales: { m: '3', s: '1' }, factHookahs: '4,0',
    });
    // 13.5 * 5.01 = 67.635 per serving. Rounding each serving would yield 202.92.
    expect(result.rows).toMatchObject([{ revenue: 300.15, cost: 202.91 }, { revenue: 100.05, cost: 67.64 }]);
    expect(result).toMatchObject({ revenue: 400.2, cost: 270.55, remaining: 129.65,
      measured: { over: 0, under: 0, change: -0.01, remaining: 129.66, rounding: -0.01 } });
  });

  it('учитывает стоимость остатков и поставок в одной средневзвешенной цене', () => {
    const result = calculate({ prices: { ...base.prices, Mint: '8' },
      arrivals: [{ name: 'Mint', grams: '50', price: '700' }] });
    expect(result.rows[0].cost).toBe(529);
    expect(result.measured.over).toBe(550);
  });

  it.each([
    { menuSales: { m: '2.1', s: 1 } }, { factHookahs: 4 }, { factHookahs: '' },
    { factHookahs: 0, menuSales: {} }, { menuSales: { ...base.menuSales, unknown: 9 } },
    { menuSales: { m: '9007199254740991' }, factHookahs: '9007199254740991' },
    { menuSales: { m: '400000000000' }, factHookahs: '400000000000' },
    { prices: { Mint: '9999999999999999', Spice: '12' } },
    { inv: {} }, { menuRecipes: [] },
    { arrivals: [{ name: 'Mint', grams: '25', price: 'oops' }] },
    { prices: {}, arrivals: [{ name: 'Mint', grams: '5', price: '100' }] },
  ])('не выдаёт денежные итоги за неполные или повреждённые данные №$#', fields => {
    const result = calculate(fields);
    expect(result.issue).toBeTruthy();
    expect(result.remaining).toBeUndefined();
    expect(menuReportCsv(result)).toBe('');
    expect(menuTotals(result)).toBeNull();
    expect(menuReportLines(result)).toEqual([]);
  });

  it('отличает бесплатный остаток и нулевой замер от незаполненных цен и весов', () => {
    const result = calculate({ prices: { Mint: '0', Spice: '12' },
      inv: { ...base.inv, Mint: { start: '100', end: '0' } } });
    expect(result.rows[0].cost).toBe(129);
    expect(result.measured).toMatchObject({ over: 0, under: 24, change: -24 });
    expect(calculate({ prices: { Spice: '12' } }).action).toBe('price');
  });

  it.each([['', 'measure'], ['4', 'price']])('оставляет план по рецептам без корректировки при недостающем замере или цене другой позиции', (end, action) => {
    const result = calculate({ inv: { ...base.inv, Cherry: { start: '10', end } } });
    expect(result.remaining).toBe(1250.5);
    expect(result.measured.action).toBe(action);
    expect(menuTotals(result)).not.toHaveProperty('afterCount');
    expect(menuReportLines(result).join(' ')).toContain('не завершена');
  });

  it('не переносит продажи другой точки при одинаковых идентификаторах рецептов', () => {
    const other = { ...base, menuSales: { m: '1' }, factHookahs: '1' };
    const changed = switchVenue({ ...base, venueArchives: [{ id: 'two', name: 'Двор', data: other }] }, 'two');
    expect(calculate(changed).revenue).toBe(900);
    expect(calculate(switchVenue(changed, 'primary')).revenue).toBe(2060);
  });

  it('не передаёт названия и контакты в сводке, сотрудник не получает стоимость и выручку', () => {
    const args = inputs();
    const text = ownerSummary(...args);
    expect(text).toMatch(/1\s?224,5 ₽/u);
    expect(text).not.toMatch(/Mint|Spice|Летний|Пряный|Управляющий|Терраса/u);
    expect(shiftSummary(args[0], args[1], args[3])).not.toMatch(/₽|%|себестоим|выручк/iu);
  });

  it('экранирует формулы и кавычки в CSV без добавления строки итога', () => {
    const report = calculate({ menuRecipes: [{ ...mint, name: '=2+2' }, { ...spice, name: 'Холод; "лёд"' }] });
    const csv = menuReportCsv(report);
    expect(csv.startsWith('\uFEFFРецепт;')).toBe(true);
    expect(csv.split('\r\n')).toHaveLength(3);
    expect(csv).toContain("'=2+2;2;900;1800;529;1271;29,39;30;882");
    expect(csv).toContain('"Холод; ""лёд""";1;260;260;280,5;-20,5;107,88;30;935');
  });
});
