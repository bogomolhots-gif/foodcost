import { describe, expect, it } from 'vitest';
import { computeCost, computeShelf, DEFAULTS, r2, receiptFlavor } from './calc.js';
import { readMenuRecipes } from './menu.js';
import { menuReport, menuTotals } from './menu-report.js';
import { menuBasis, compareMenuPeriods, menuPeriodNames } from './menu-periods.js';
import { menuCostChanges, menuCostCsv } from './menu-costs.js';
import { exportCalculations, readCalculations, restoreCalculations } from './stations.js';

const make = (id, parts, price = 900) => ({ id, name: 'Чаша ' + id, price: String(price),
  parts: Object.entries(parts).map(([key, weight]) => ({ key, label: key, grams: String(weight) })) });
const original = { ...DEFAULTS, seenDemo: true, venueId: 'north',
  inv: { Мята: { start: '100', end: '55' } }, prices: { Мята: '10' }, factHookahs: '2',
  menuRecipes: [make('m', { Мята: 20 })], menuSales: { m: '2' } };
const latest = { inv: { Мята: { start: '100', end: '46' } }, prices: { Мята: '11' },
  menuRecipes: [make('m', { Мята: 18 }, 950)], menuSales: { m: '3' }, factHookahs: '3' };
function close(day, patch = {}) {
  const d = { ...original, ...patch };
  const shelf = computeShelf(d), cost = computeCost(d, shelf), menu = readMenuRecipes(d.menuRecipes);
  const report = menuReport(d, shelf, cost, menu);
  return { id: 'day' + day, closedAt: '2026-03-' + day, days: 7, preliminary: false,
    unmeasuredCount: shelf.unmeasuredCount, usedG: r2(shelf.usedG), usedRub: r2(shelf.usedRub),
    salesRecorded: true, factHookahs: cost.factHookahs, soldMenu: menuTotals(report),
    menuBasis: menuBasis(d, report, menu, shelf, cost) };
}
const a = close(10), b = close(17, latest);
const compare = (first = a, second = b, venue = 'north') => menuCostChanges(compareMenuPeriods([second, first], venue));
const sum = effects => Object.values(effects).reduce((x, y) => x + y, 0);

describe('изменение себестоимости в закрытиях меню', () => {
  it('сводит две независимые оценки, разделяет объём, граммовку и цену на новом расходе', () => {
    const { plan, stock } = compare();
    expect(plan).toMatchObject({ before: 52900, after: 78750, delta: 25850,
      effects: { volume: 26450, weight: -6000, rate: 5400, extras: 0 } });
    expect(stock).toMatchObject({ before: 57900, after: 78750, delta: 20850, variance: -5000,
      effects: { weight: 9000, rate: 5400, extras: 6450 }, oldG: 45, newG: 54 });
    expect(stock.delta).toBe(plan.delta + stock.variance);
    expect(plan.rows[0].parts[0]).toMatchObject({ name: 'Мята', oldG: 20, newG: 18, oldRate: 10, newRate: 11 });
    expect(stock.rows[0]).toMatchObject({ name: 'Мята', oldG: 45, newG: 54, oldRate: 10, newRate: 11 });
    const newPrice = close(17, { menuRecipes: [make('m', { Мята: 20 }, 9999)] });
    expect(compare(a, newPrice).plan.delta).toBe(0);
    expect(compare(a, newPrice).stock.delta).toBe(0);
  });

  it('не назначает прежнюю цену новому составу, относит несопоставимые замеры к общей сумме', () => {
    const other = close(17, { inv: { Корица: { start: '100', end: '65' } }, prices: { Корица: '12' },
      menuRecipes: [make('m', { Корица: 15 })] });
    const { plan, stock } = compare(a, other);
    expect(plan.effects).toEqual({ volume: 0, extras: 0, weight: -40000, unresolved: 36000 });
    expect(plan.delta).toBe(-4000);
    expect(plan.rows[0].parts.find(row => row.name === 'Корица').oldRate).toBeUndefined();
    expect(stock.rows).toHaveLength(0);
    expect(stock.effects).toEqual({ extras: 0, unresolved: -3000 });
    expect(stock.outside).toEqual({ before: 45000, after: 42000 });
  });

  it('различает бренды и использует прежнюю цену из другой проданной позиции только для того же ключа', () => {
    const mint = brand => receiptFlavor({ name: 'Мята', brand }).key;
    const one = mint('Лёд'), two = mint('Снег');
    const both = { inv: { [one]: { start: '20', end: '10' }, [two]: { start: '30', end: '18' } },
      prices: { [one]: '10', [two]: '12' }, menuRecipes: [make('m', { [one]: 10 }), make('s', { [two]: 12 })],
      menuSales: { m: '1', s: '1' } };
    const next = { ...both, menuRecipes: [make('m', { [two]: 10 }), make('s', { [two]: 12 })],
      prices: { [one]: '10', [two]: '13' } };
    const { plan, stock } = compare(close(10, both), close(17, next));
    expect(plan.effects).toEqual({ volume: 0, extras: 0, weight: 2000, rate: 2200 });
    expect(plan.rows[0].parts.map(row => row.name).sort()).toEqual(['Мята · Лёд', 'Мята · Снег']);
    expect(stock.rows.map(row => row.name)).toEqual(['Мята · Снег']);
    expect(stock.effects).toEqual({ weight: 0, rate: 1200, unresolved: 0, extras: 0 });
  });

  it('не сливает продажи разных рецептов и не распределяет расход вне меню', () => {
    const second = close(17, { ...latest, inv: { ...latest.inv, Секрет: { start: '6', end: '0' } },
      prices: { ...latest.prices, Секрет: '1.23' }, menuRecipes: [make('z', { Мята: 18 })], menuSales: { z: '3' } });
    const { plan, stock } = compare(a, second);
    expect(plan.effects).toEqual({ range: 25850 });
    expect(plan.rows.map(row => row.delta)).toEqual([78750, -52900]);
    expect(stock.effects).toEqual({ weight: 9000, rate: 5400, extras: 6450, unresolved: 738 });
    expect(stock.delta).toBe(21588);
    expect(JSON.stringify(second.menuBasis)).not.toContain('Секрет');
    expect(second.menuBasis.usage.otherG).toBe(6);
  });

  it('старые закрытия оставляют только проверяемое изменение расходов, чужую точку и испорченное меню исключает', () => {
    const old = { ...a, menuBasis: { ...a.menuBasis, usage: undefined } };
    const { plan, stock } = compare(old);
    expect(plan.delta).toBe(25850);
    expect(stock.note).toMatch(/Нет полного расхода/);
    expect(stock.rows).toEqual([]);
    expect(stock.effects).toEqual({ extras: 6450, unresolved: 14400 });
    expect(compare({ ...a, menuBasis: undefined })).toBeNull();
    expect(compare({ ...a, menuBasis: { ...a.menuBasis, venue: 'south' } })).toBeNull();
    expect(compare(a, b, 'south')).toBeNull();
    expect(compare({ ...a, menuBasis: { ...a.menuBasis, extras: 1 } })).toBeNull();
    expect(compare(a, a)).toBeNull();
    expect(compare({ ...a, preliminary: true })).toBeNull();
  });

  it('не выводит фактическое изменение без полного замера и проверяемых цен', () => {
    const missing = close(10, { inv: { Мята: { start: '100', end: '' } } });
    expect(missing.menuBasis.usage).toBeUndefined();
    const noPrice = { used: { estimatedG: 2, unknownG: 0 } };
    for (const first of [missing, { ...a, unmeasuredCount: undefined }, { ...a, priceCoverage: noPrice },
      { ...a, soldMenu: { ...a.soldMenu, afterCount: null } }, { ...a, usedRub: -2 },
      { ...a, usedRub: 460 }, { ...a, usedG: null }, { ...a, usedG: 0.0001 }]) {
      const result = compare(first);
      expect(result.plan.delta).toBe(25850);
      expect(result.stock.issue).toMatch(/Первый период/);
      expect(result.stock.delta).toBeUndefined();
    }
    const blank = close(10, { inv: { Мята: { start: '', end: '55' } },
      arrivals: [{ name: 'Мята', grams: '100', price: '1000' }] });
    expect(blank.menuBasis.usage).toBeNull();
    expect(compare(blank).stock.issue).toMatch(/исходные веса/);
  });

  it('сохраняет подтверждённый ноль расхода, не подставляет цены отсутствующего периода', () => {
    const first = close(10, { inv: { Мята: { start: '100', end: '100' } } });
    const { stock } = compare(first);
    expect(stock.rows[0].oldG).toBe(0);
    expect(stock.effects).toEqual({ weight: 54000, rate: 5400, extras: 6450 });
    expect(stock.variance).toBe(40000);
  });

  it('отбрасывает несходящуюся детализацию целиком, не принимает строки с иными ключами, дубли или пустую массу', () => {
    const original = a.menuBasis.usage;
    for (const patch of [{ rows: [['Мята', 44]] }, { rows: [['Мята', '45']] }, { rows: [['Мята', null]] },
      { rows: [['Дубль', 45]] }, { rows: [...original.rows, ...original.rows] }, { rows: [] },
      { otherRub: 3 }, { otherG: -1 }, { otherRub: Infinity }]) {
      const { stock } = compare({ ...a, menuBasis: { ...a.menuBasis, usage: { ...original, ...patch } } });
      expect(stock.note).toMatch(/не сходится/);
      expect(stock.rows).toHaveLength(0);
      expect(stock.delta).toBe(20850);
      expect(stock.effects.rate).toBeUndefined();
    }
  });

  it('относит разницу округления на отдельную строку, не округляет стоимость грамма до умножения', () => {
    const tiny = { inv: { Мята: { start: '1', end: '0.9' }, Лайм: { start: '1', end: '0.9' } },
      menuRecipes: [make('m', { Мята: 0.1, Лайм: 0.1 })], menuSales: { m: '1' }, factHookahs: '1' };
    const first = close(10, { ...tiny, prices: { Мята: '0.05', Лайм: '0.05' } });
    const second = close(17, { ...tiny, prices: { Мята: '0.1', Лайм: '0.1' } });
    const { plan, stock } = compare(first, second);
    for (const result of [plan, stock]) {
      expect(result.delta).toBe(1);
      expect(result.effects.rate).toBe(0);
      expect(result.effects.rounding).toBe(1);
      expect(sum(result.effects)).toBe(result.delta);
    }
  });

  it('не допускает переполнения при промежуточной переоценке реального расхода', () => {
    const first = close(10, { inv: { Мята: { start: '1', end: '1' } }, prices: { Мята: '10000000000' } });
    const second = close(17, { inv: { Мята: { start: '1000000', end: '0' } } });
    const { stock, plan } = compare(first, second);
    expect(stock.issue).toMatch(/слишком велики/);
    expect(plan.delta).toBeLessThan(0);
  });

  it('сохраняет локальную детализацию в копии, исключает ключи и замеры из выгрузки и защищает заголовки от формул', () => {
    const station = { ...original, history: [b, a] };
    const prior = JSON.stringify(station);
    const restored = restoreCalculations(station, readCalculations(JSON.parse(JSON.stringify(exportCalculations(station)))));
    expect(restored.history).toEqual(station.history);
    const { plan } = compare();
    const names = menuPeriodNames(plan.rows, [{ id: 'm', name: '=2+2; пример' }]);
    const csv = menuCostCsv(plan, names, '10.03.2026', '17.03.2026');
    expect(csv).toContain('"\'=2+2; пример"');
    expect(csv.split('\r\n')).toHaveLength(2);
    expect(csv).toContain(';529,00;787,50;258,50;264,50;-60,00;54,00;0,00;');
    expect(csv).not.toMatch(/Мята|north|otherG|otherRub|usage/);
    expect(JSON.stringify(station)).toBe(prior);
  });

  it('проверяет суммы при совместной смене цен, продаж, угля, измерений и норм', () => {
    function generate(i) {
      const count = 1 + (i * 13) % 29;
      return { factHookahs: String(count), menuSales: { m: String(count) },
        menuRecipes: [make('m', { Мята: (1 + (i * 13) % 200) / 10, Груша: (i % 201 + 1) / 100 })],
        prices: { Мята: (1 + (i * 173) % 1300) / 100, Груша: (1 + (i * 71) % 1040) / 100 },
        inv: { Мята: { start: '500', end: String((i * 37) % 500) }, Груша: { start: '450', end: String((i * 29) % 450) } },
        coalPrice: String(1 + i % 17) };
    }
    for (let i = 0; i < 250; i++) {
      const { plan, stock } = compare(close(10, generate(i)), close(17, generate(i + 73)));
      for (const values of [plan, stock]) {
        expect(values.issue).toBeUndefined();
        expect(sum(values.effects)).toBe(values.after - values.before);
        expect(values.rows).not.toHaveLength(0);
      }
      expect(stock.delta - plan.delta).toBe(stock.variance);
      expect(sum(plan.rows[0].effects)).toBe(plan.rows[0].delta);
    }
  });
});
