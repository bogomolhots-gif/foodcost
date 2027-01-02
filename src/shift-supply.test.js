import { expect, it } from 'vitest';
import { DEFAULTS, computeCost, computeShelf, receiptFlavor } from './calc.js';
import { recipeBatch } from './recipe-batch.js';
import { addShiftRecipe, shiftPlan } from './shift-prep.js';
import { collectSupplierPrices } from './supplier-prices.js';
import { mixedCatalog, mixedBasket, offerKey, lotTerms } from './mixed-basket.js';
import { supplierId } from './supplier-baskets.js';
import { shiftNeeds, shiftOffer, shiftMarket, priceShift, shiftSupplyCsv } from './shift-supply.js';

const tools = { mixedCatalog, mixedBasket, offerKey, lotTerms, supplierId };
const today = '2027-01-02';
const x = receiptFlavor({ name: 'Мята', brand: 'Лес · Свежая' });
const y = receiptFlavor({ name: 'Груша', brand: 'Сад' });
const z = receiptFlavor({ name: 'Лайм', brand: 'Поле' });
const mint = receiptFlavor({ name: 'Мята', brand: 'Лес · Южная' });
const recipe = (item, grams) => ({ key: item.key, label: item.name, grams: String(grams) });
const quote = (item, supplier, packG, rubles, patch = {}) =>
  ({ ...item, supplier, grams: packG, packG, rubles, date: '2026-12-28', ...patch });
const prices = [
  quote(x, 'Альфа', 10, 75.01), quote(y, 'Альфа', 15, 150.25), quote(z, 'Альфа', 25, 200),
  quote(x, 'Берег', 20, 210), quote(y, 'Берег', 12, 99.99), quote(z, 'Берег', 15, 95.50),
];
const terms = (delivery = '0', minimum = '0', freeFrom = '') => ({ delivery, minimum, freeFrom });
const defaults = new Map([['альфа', terms('30', '100', '500')], ['берег', terms('20', '0', '190')]]);
const inventory = (item, end) => ({ [item.key]: { start: '100', end: String(end) } });
const init = { ...inventory(x, 18), ...inventory(y, 12), ...inventory(z, 60), ...inventory(mint, '') };
const full = [
  [[recipe(x, 9), recipe(y, 6), recipe(z, 5)], '2'],
  [[recipe(x, 4.5), recipe(y, 3), recipe(z, 12.5)], '4'], [[recipe(z, 15)], '1'],
];
function plan(recipes = full, inv = init) {
  const d = { ...DEFAULTS, inv, prices: {}, days: '0', purchaseDays: '0' };
  const shelf = computeShelf(d);
  const menu = new Map();
  const rows = recipes.reduce((list, [parts, quantity]) =>
    addShiftRecipe(list, menu, { parts, quantity, guest: true }).rows, []);
  return shiftPlan(rows, { menu, shelf, arrivals: d.arrivals, cost: computeCost(d, shelf), batch: recipeBatch });
}
const need = (amount = 18, end = 0) => shiftNeeds(plan([[[recipe(x, amount)], '1']], inventory(x, end)));
function compare(needs, source, { inputs = defaults, limits = new Map(), strict = false, temp = new Map() } = {}) {
  const market = shiftMarket(needs, source, temp, today, tools);
  const catalog = mixedCatalog(market, market.prices, market.suppliers.map(row => row.id));
  return priceShift(catalog, inputs, limits, strict, temp, tools);
}
const form = { key: x.key, supplier: 'Альфа', date: today, packG: '18', rubles: '123,45', max: '1', step: '1' };
const offer = patch => shiftOffer(need(), { ...form, ...patch }, today, tools);

it('берёт чистый дефицит всех чаш из замеров один раз, отдельно от горизонта, цены полки и очереди', () => {
  const original = plan();
  const copy = JSON.stringify(original);
  expect(original).toMatchObject({ shortG: 45, totalCents: null, bowls: 7 });
  const needs = shiftNeeds(original);
  expect(needs.items.map(row => [row.name, row.grams])).toEqual([['Мята', 18], ['Лайм', 15], ['Груша', 12]]);
  const { options } = compare(needs, prices);
  expect(options.map(row => [row.mask, row.total, row.goods, row.fees, row.leftG])).toEqual([
    [3, 37551, 34551, 3000, 2], [2, 40549, 40549, 0, 2], [1, 50027, 50027, 0, 15],
  ]);
  expect(options[0].groups.map(group => [group.name, group.goods, group.delivery]))
    .toEqual([['Альфа', 15002, 3000], ['Берег', 19549, 0]]);
  expect(options[0]).toMatchObject({ weight: 4700, packs: 4, unverified: 3 });
  expect(JSON.stringify(original)).toBe(copy);
  expect(compare(shiftNeeds(plan([...full].reverse())), prices).options[0].total).toBe(options[0].total);
});

it('при неполном замере, неизвестном бренде или испорченной потребности нет предложения на часть плана', () => {
  expect(shiftNeeds(plan(full, { ...init, ...inventory(y, '') })).unknown[0].key).toBe(y.key);
  expect(shiftNeeds(plan(full, { ...init, ...inventory(y, '999') })).unknown[0].stockIssue).toBe('invalid');
  expect(shiftNeeds(plan(full, { ...inventory(mint, 90), ...inventory(z, 60), ...inventory(y, 10) })).unknown[0].issue).toBe('missing');
  const current = plan();
  expect(shiftNeeds({ ...current, shortG: 0 }).issue).toBeTruthy();
  expect(shiftNeeds({ ...current, items: [...current.items, current.items[0]] }).issue).toBeTruthy();
  expect(shiftNeeds({ ...current, items: [{ ...current.items[0], brand: mint.brand }] }).issue).toBeTruthy();
  expect(shiftNeeds({ empty: true }).issue).toBeTruthy();
  expect(need(18, 18).issue).toMatch(/хватает/);
  expect(need(18, 0).shortG).toBe(18);
  expect(shiftSupplyCsv(null)).toBe('');
});

it('не округляет положительный микрограмм вниз при покупке, остатке или недостаточном наличии', () => {
  const tiny = need(18.000001);
  expect(tiny.items[0]).toMatchObject({ gap: 18000001, grams: 18.01 });
  const sizes = [quote(x, 'Альфа', 18, 123.45)];
  const limits = new Map([[offerKey('альфа', x.key, 1800), { max: '1' }]]);
  expect(compare(tiny, sizes, { limits }).gaps[0].gapG).toBe(0.000001);
  const best = compare(tiny, sizes).options[0];
  expect(best).toMatchObject({ packs: 2, leftG: 17.999999, total: 27690 });
  expect(shiftSupplyCsv(best)).toContain('18,000001;18;2;36;17,999999;246,90');
  expect(compare(need(18), sizes).options[0]).toMatchObject({ packs: 1, leftG: 0 });
  expect(compare(need(18.000001, 18), sizes).options[0]).toMatchObject({ packs: 1, leftG: 17.999999 });
});

it('использует датированные покупки только своей позиции, считает стоимость партии по общей цене без округления пачки', () => {
  const source = collectSupplierPrices([
    quote(x, 'Альфа', 10, 5, { date: '2025-01-01' }), quote(y, 'Альфа', 3, 4),
    quote(mint, 'Чужой', 20, 1), quote(x, 'Гость', 20, 1, { date: '2028-01-01' }),
  ], [{ ...x, invoiceId: 'n', grams: '30', packG: '10', price: '300,01' }],
  [{ id: 'n', supplier: 'Альфа', purchaseDate: '2026-12-31' }]);
  const extra = [quote(x, 'Нет', 0, 15), quote(x, 'Нет', 10, 0), quote(x, 'Нет', 10, 1.001),
    quote(x, 'Нет', 7, 45, { grams: 15 }), quote(mint, 'Нет', 20, 1, { key: x.key })];
  const market = shiftMarket(need(), [...source, ...extra], new Map(), today, tools);
  expect(market.prices).toHaveLength(1);
  expect(market.prices[0]).toMatchObject({ grams: 30, date: '2026-12-31' });
  expect(compare(need(), source).options[0].goods).toBe(20001);
  expect(shiftMarket(need(), [prices[0], prices[0]], new Map(), today, tools).prices).toHaveLength(0);
});

it('разрешает временное предложение без истории, но требует точное имя позиции, дату, количество и цену за пачку', () => {
  const entry = offer({ supplier: ' Альфа   Холл ', packG: '18,5', rubles: '1 001,01', step: '' });
  expect(entry).toMatchObject({ id: 'альфа холл', price: { grams: 18.5, rubles: 1001.01, supplier: 'Альфа Холл' } });
  for (const patch of [{ supplier: '' }, { supplier: 'x'.repeat(81) }, { date: '' }, { date: '2027-02-29' },
    { date: '2027-01-03' }, { packG: '18,001' }, { rubles: '0' }, { rubles: '1 00' }, { rubles: '1e2' },
    { packG: '20.' }, { step: '0' }, { max: '' }, { max: '1.2' }, { max: '-3' }, { key: mint.key }])
    expect(offer(patch).issue).toBeTruthy();
  const first = offer({});
  const temp = new Map([[first.code, first]]);
  const limits = new Map([[first.code, first.limit]]);
  const result = compare(need(), [], { temp, limits, strict: true });
  expect(result.options[0]).toMatchObject({ total: 15345, unverified: 0 });
  expect(shiftSupplyCsv(result.options[0])).toContain('Предложение;2027-01-02;18;18;1;18;0;123,45');
  const changed = shiftNeeds(plan([[[recipe(mint, 10)], '1']], inventory(mint, 0)));
  expect(shiftMarket(changed, [], temp, today, tools).suppliers).toHaveLength(0);
});

it('не суммирует новую цену с исторической и не возвращает остаток при явном отсутствии пачек', () => {
  const original = [quote(x, 'Альфа', 18, 1), quote(x, 'Альфа', 10, 90)];
  const before = JSON.stringify(original);
  for (const [max, packs, goods] of [['1', 1, 12345], ['0', 2, 18000]]) {
    const current = offer({ max });
    const temp = new Map([[current.code, current]]);
    const limits = new Map([[current.code, current.limit]]);
    expect(compare(need(), original, { limits, temp }).options[0]).toMatchObject({ packs, goods });
    expect(shiftMarket(need(), original, temp, today, tools).prices).toHaveLength(2);
  }
  expect(JSON.stringify(original)).toBe(before);
  expect(compare(need(), original, { strict: true }).gaps[0].gapG).toBe(18);
});

it('учитывает доступные партии и пороги по каждому поставщику, экспортирует единственные суммы и остаток', () => {
  const limits = new Map([[offerKey('альфа', x.key, 1000), { max: '1' }], [offerKey('берег', x.key, 500), { max: '3', step: '2' }]]);
  const two = [quote(x, 'Альфа', 10, 75.01), quote(x, 'Берег', 5, 47.99)];
  const inputs = new Map([['альфа', terms('10', '75.01', '75.01')], ['берег', terms('5', '95.98', '95.99')]]);
  const result = compare(need(), two, { inputs, limits, strict: true });
  expect(result.options).toHaveLength(1);
  expect(result.options[0]).toMatchObject({ packs: 3, goods: 17099, fees: 500, total: 17599, leftG: 2 });
  const csv = shiftSupplyCsv(result.options[0]).split('\r\n').slice(1).map(row => row.split(';'));
  expect(csv).toHaveLength(4);
  expect(csv.every(row => row.length === 16)).toBe(true);
  expect(csv.map(row => row[6])).toEqual(['18', '', '', '']);
  expect(csv.map(row => row[10])).toEqual(['2', '', '', '']);
  expect(csv.reduce((n, row) => n + Math.round(100 * Number(row[11].replace(',', '.'))), 0)).toBe(17599);
  inputs.set('берег', terms('5', '95.99'));
  expect(compare(need(), two, { inputs, limits, strict: true }).blocked[0].gap).toBe(1);
  expect(compare(need(), two, { inputs: new Map() }).issue).toContain('доставку');
});

it('экранирует названия для CSV и не подставляет цены другого поставщика', () => {
  const item = receiptFlavor({ name: '+Мята', brand: '@Сад' });
  const needs = shiftNeeds(plan([[[recipe(item, 10)], '1']], inventory(item, 0)));
  const source = [quote(item, '=Лист; "А"', 10, 90)];
  const inputs = new Map([['=лист; "а"', terms()]]);
  expect(shiftSupplyCsv(compare(needs, source, { inputs }).options[0])).toContain('"\u0027=Лист; ""А""";\u0027+Мята;\u0027@Сад;Покупка;');
  expect(compare(needs, [], { inputs }).issue).toBeTruthy();
});

it('первой парой дополняет покрытие и оставляет доступ ко всем вариантам при трёх поставщиках', () => {
  const offers = [prices[0], prices[1], prices[3], prices[4], quote(z, 'Третий', 25, 99.50)];
  const market = shiftMarket(shiftNeeds(plan()), offers, new Map(), today, tools);
  expect(market.initial).toEqual(['альфа', 'третий']);
  expect(market.suppliers.map(row => row.id)).toEqual(['альфа', 'берег', 'третий']);
});
