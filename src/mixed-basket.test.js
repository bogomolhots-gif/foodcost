import { describe, expect, it } from 'vitest';
import { DEFAULTS, computeShelf, receiptFlavor } from './calc.js';
import { buildPurchasePlan, collectSupplierPrices } from './supplier-prices.js';
import { basketOptions } from './supplier-baskets.js';
import { lotTerms, mixedBasket, mixedCatalog, mixedCsv } from './mixed-basket.js';

const row = (supplier, name, packG, rubles, patch = {}) =>
  ({ supplier, name, grams: packG, packG, rubles, date: '2026-12-29', ...patch });
const quotes = [
  row('Север', 'Мята', 250, 900), row('Север', 'Мята', 50, 240), row('Север', 'Лайм', 100, 550),
  row('Юг', 'Мята', 25, 130), row('Юг', 'Лайм', 100, 420),
];
const inv = { Мята: { start: '375', end: '50' }, Лайм: { start: '140', end: '20' } };
const north = { delivery: '160', minimum: '0', freeFrom: '1800' };
const south = { delivery: '80', minimum: '0', freeFrom: '500' };
const inputs = (a = {}, b = {}) => new Map([['север', { ...north, ...a }], ['юг', { ...south, ...b }]]);
function catalog(source = quotes, ids = ['север', 'юг'], inventory = inv, patch = {}) {
  const prices = collectSupplierPrices(source, [], []);
  const shelf = computeShelf({ ...DEFAULTS, days: '10', inv: inventory, ...patch });
  return mixedCatalog(basketOptions(buildPurchasePlan(shelf), prices), prices, ids);
}
const restriction = (item, index, size, max, step = '') => [
  JSON.stringify([index, item, size * 100]), { max: String(max), step: String(step) },
];

describe('подбор пачек и партий', () => {
  it('покрывает чистую потребность разными фасовками, берёт по одной доставке и сравнивает три полных варианта', () => {
    const source = catalog();
    const before = JSON.stringify(source.items);
    const { options } = mixedBasket(source, inputs());
    expect(options.map(row => [row.mask, row.total, row.goods, row.fees, row.weight])).toEqual([
      [3, 161000, 145000, 16000, 37500], [2, 185000, 185000, 0, 37500], [1, 185000, 169000, 16000, 40000],
    ]);
    expect(options[0].groups.map(group => [group.goods, group.delivery])).toEqual([[90000, 16000], [55000, 0]]);
    expect(options[0].items[0].lines.map(line => [line.offer.index, line.count, line.weight]))
      .toEqual([[0, 1, 25000], [1, 1, 2500]]);
    expect(options[0].unverified).toBe(3);
    expect(options[2].items[0].lines.map(line => line.weight)).toEqual([25000, 5000]);
    expect(JSON.stringify(source.items)).toBe(before);
  });

  it('комплектует один заказ из двух неполных предложений без незаказанного товара', () => {
    const source = catalog([quotes[0], quotes[4]]);
    const { options } = mixedBasket(source, inputs());
    expect(options).toHaveLength(1);
    expect(options[0]).toMatchObject({ mask: 3, total: 230000, goods: 222000, fees: 8000, weight: 60000 });
    expect(mixedBasket(catalog([quotes[0]], ['север']), inputs()).gaps[0])
      .toMatchObject({ item: { name: 'Лайм' }, missing: 10000 });
  });

  it('проверяет обе границы на копейку по товарам, отбрасывает лишние партии и не учитывает неиспользованного поставщика', () => {
    const source = catalog([row('Север', 'Мята', 100, 100.01), row('Юг', 'Мята', 100, 400)],
      ['север','юг'], { Мята: { start: '100', end: '0' } });
    const exact = mixedBasket(source, inputs({ minimum: '100,01', freeFrom: '100.01' }));
    expect(exact.options.map(row => row.total)).toEqual([10001, 48000]);
    const higher = mixedBasket(source, inputs({ minimum: '100.02', freeFrom: '100.02' }));
    expect(higher.options.map(row => row.total)).toEqual([48000]);
    expect(higher.blocked[0]).toMatchObject({ gap: 1 });
    expect(higher.options[0].groups).toHaveLength(1);
  });

  it('предпочитает более дорогую фасовку при экономии на доставке, учитывает минимум сразу на нескольких строках', () => {
    const source = catalog([row('Север', 'Мята', 275, 900), row('Север', 'Мята', 300, 970),
      row('Север', 'Лайм', 100, 500), row('Север', 'Лайм', 120, 530)], ['север']);
    const { options } = mixedBasket(source, inputs({ delivery: '110', freeFrom: '1500' }));
    expect(options[0]).toMatchObject({ total: 150000, weight: 42000, fees: 0 });
    expect(mixedBasket(source, inputs({ minimum: '1500,01' })).blocked[0].gap).toBe(1);
  });

  it('кратность относится к поставщику и фасовке, остаток партии округляется вниз, нехватка показана в граммах', () => {
    const source = catalog();
    const limits = new Map([
      restriction('Мята', 'север', 250, 1), restriction('Мята', 'север', 50, 0),
      restriction('Мята', 'юг', 25, 1, 2), restriction('Лайм', 'юг', 100, 1),
    ]);
    expect(mixedBasket(source, inputs(), limits, true).gaps[0]).toMatchObject({ missing: 2500 });
    limits.set(...restriction('Мята', 'юг', 25, 3, 2));
    const { options } = mixedBasket(source, inputs(), limits, true);
    expect(options[0]).toMatchObject({ total: 174000, weight: 40000, unverified: 0 });
    expect(options[0].items[0].lines[1]).toMatchObject({ count: 2, offer: { batch: 2, count: 3 } });
    expect(mixedBasket(source, inputs(), new Map(), true).gaps.map(row => row.missing)).toEqual([27500, 10000]);
  });

  it('округляет на целой строке исходной закупки, не на одной пачке, сравнивает десятые и сотые грамма', () => {
    const source = catalog([row('Север', 'Мята', 62.5, 100.01, { grams: 250 })],
      ['север'], { Мята: { start: '125', end: '0' } });
    const result = mixedBasket(source, inputs({ freeFrom: '50.01' }));
    expect(result.options[0]).toMatchObject({ total: 5001, weight: 12500, packs: 2 });
    const tiny = catalog([row('Север', 'Мята', 0.05, 2)], ['север'], { Мята: { start: '0.11', end: '0' } });
    expect(mixedBasket(tiny, inputs()).options[0]).toMatchObject({ packs: 3, weight: 15, required: 11 });
  });

  it('сохраняет дату последней цены, не смешивает бренды, дробные пачки, неверные суммы и неуказанную фасовку', () => {
    const mint = { name: 'Мята', brand: 'Лёд' };
    const source = catalog([
      row('Север', 'Мята', 250, 999, { brand: 'Лёд', date: '2026-12-28' }),
      row('Север', 'Мята', 250, 1000, { brand: 'Лёд' }),
      row('Север', 'Мята', 50, 1, { brand: 'Жара' }),
      row('Север', 'Мята', 100, 3, { brand: 'Лёд', grams: 150 }),
      row('Север', 'Мята', 20, 0, { brand: 'Лёд' }),
      row('Север', 'Мята', 110, null, { brand: 'Лёд' }),
      row('Север', 'Мята', 75, 4, { brand: 'Лёд', date: 'неизвестно' }),
      row('Север', 'Мята', 90, 2.001, { brand: 'Лёд' }),
      row('Север', 'Мята', 200, 1),
    ], ['север'], { [receiptFlavor(mint).key]: { start: '120', end: '0' } });
    expect(source.items[0].offers).toHaveLength(1);
    expect(source.items[0].offers[0]).toMatchObject({ paidCents: 100000, weight: 25000, date: '2026-12-29' });
    expect(source.ignored).toBe(2);
  });

  it('не заменяет отсутствующие условия нулями, не строит подбор с неполным планом, повторным поставщиком или ошибкой партии', () => {
    expect(mixedBasket(catalog(), inputs({ minimum: '' })).issue).toMatch(/минимум/);
    expect(mixedBasket(catalog(), inputs({}, { delivery: '1.0001' })).issue).toMatch(/Юг/);
    expect(catalog(quotes, ['север','север']).issue).toBeTruthy();
    expect(catalog(quotes, ['север'], { ...inv, Яблоко: { start: '10', end: '' } }).issue).toContain('Неполный');
    expect(mixedCsv(undefined, 10)).toBe('');
    for (const raw of ['-2', '1e4', '3.0', '0,2', ' ', '10000000']) {
      expect(lotTerms({ max: raw }).invalidMax).toBe(true);
      const limits = new Map([restriction('Мята', 'север', 250, raw)]);
      expect(mixedBasket(catalog(), inputs(), limits).issue).toContain('парт');
    }
    expect(lotTerms({ step: '0' }).invalidStep).toBe(true);
    expect(lotTerms({ max: '0' })).toMatchObject({ count: 0, invalidMax: false });
  });

  it('не возвращает предварительного победителя при слишком большом поиске или переполнении', () => {
    const many = Array.from({ length: 41 }, (_, index) => row('Север', 'Мята', 10 + index, 100));
    const only = { Мята: inv.Мята };
    expect(mixedBasket(catalog(many, ['север'], only), inputs())).toEqual({ issue: expect.stringContaining('Слишком много') });
    const huge = catalog([row('Север', 'Мята', 1, 999999999999)], ['север'], only);
    expect(mixedBasket(huge, inputs())).toEqual({ issue: expect.stringContaining('слишком велики') });
  });

  it('выгружает только один вес потребности на аромат, по одной доставке на поставщика и безопасные ячейки', () => {
    const csv = mixedCsv(mixedBasket(catalog(), inputs()).options[0], 10);
    const lines = csv.split('\r\n').slice(1).map(text => text.split(';'));
    expect(lines.every(row => row.length === 15)).toBe(true);
    expect(lines.filter(row => row[2] === 'Доставка')).toHaveLength(2);
    expect(lines.filter(row => row[3] === 'Мята').map(row => row[6])).toEqual(['275', '']);
    expect(lines.reduce((sum, row) => sum + Number(row[6]), 0)).toBe(375);
    expect(lines.reduce((sum, row) => sum + Number(row[10].replace(',', '.')), 0)).toBe(1610);
    const special = catalog([row('=Склад; "А"', '+Лайм', 50, 10)], ['=склад; "а"'], { '+Лайм': { start: '30', end: '0' } });
    const terms = new Map([['=склад; "а"', north]]);
    expect(mixedCsv(mixedBasket(special, terms).options[0], 7)).toContain('"\'=Склад; ""А""";7;Товар;\'+Лайм');
  });
});
