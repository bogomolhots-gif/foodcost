import { describe, expect, it } from 'vitest';
import { DEFAULTS, computeCost, computeShelf, priceRecipe, receiptFlavor } from './calc.js';
import { readMenuRecipes } from './menu.js';
import { recipeBatch } from './recipe-batch.js';
import { reviewMixRecipe } from './recipe-paste.js';
import { addShiftRecipe, shiftMenu, shiftPlan, shiftSheetCsv } from './shift-prep.js';

const item = (name, grams, brand = '') => ({ key: receiptFlavor({ name, brand }).key,
  label: [brand, name].filter(Boolean).join(' · '), grams });
const mint = item('Мята', '8.3', 'Лес · Свежая');
const lime = item('Лайм', '13.5');
const pear = item('Груша', '11.7');
const secondMint = item('Мята', '12', 'Юг');
const recipe = { id: 'spring', name: 'Весна', parts: [mint, pear], price: '750' };
const station = { ...DEFAULTS, profile: { venue: 'Зал', phone: '67890', name: 'Тестовый мастер' }, seenDemo: true,
  inv: { [mint.key]: { start: '100', end: '24,9' }, Лайм: { start: '100', end: '40' },
    Груша: { start: '100', end: '35' }, [secondMint.key]: { start: '100', end: '' } },
  prices: { [mint.key]: '5,01', Лайм: '8.10', Груша: '4,99', [secondMint.key]: '22' },
  menuRecipes: [recipe, { id: 'ice', name: 'Лёд', parts: [secondMint] }],
  menuSales: { spring: '6' }, factHookahs: '6', queue: [{ id: 'private' }] };
const catalog = (d = station) => shiftMenu(readMenuRecipes(d.menuRecipes), d.menuRecipes);
const menu = catalog();
const guest = { guest: true, parts: [mint, lime], quantity: '2' };
const single = addShiftRecipe([], menu, guest).rows;
const selection = addShiftRecipe(single, menu, { menuId: 'spring' }).rows;
const four = [single[0], { ...selection[1], quantity: '2' }];

function calculate(rows = four, d = station, invalidCost = false) {
  const shelf = computeShelf(d);
  return shiftPlan(rows, { menu: catalog(d), shelf, cost: computeCost(d, shelf),
    arrivals: d.arrivals, batch: recipeBatch, invalidCost });
}

describe('Общая раскладка на смену', () => {
  it('обнаруживает двойное обещание одного замера и учитывает точные затраты на все чаши', () => {
    const before = JSON.stringify([station, four]);
    expect(calculate([four[0]]).shortG).toBe(0);
    expect(calculate([four[1]]).shortG).toBe(0);
    const plan = calculate();
    expect(plan).toMatchObject({ bowls: 4, requiredG: 83.6, shortG: 8.3, measured: 3,
      tobaccoCents: 50180, extrasCents: 25800, totalCents: 75980,
      recipes: [{ capacity: 1 }, { capacity: 1 }],
      items: [{ key: mint.key, requiredG: 33.2, stockG: 24.9, shortG: 8.3, remaining: null,
        uses: [{ grams: 16.6 }, { grams: 16.6 }] },
        { key: lime.key, remaining: 13 }, { key: pear.key, remaining: 11.6 }] });
    for (const [index, row] of plan.recipes.entries()) {
      const fewer = four.map((r, i) => i === index ? { ...r, quantity: String(row.capacity) } : r);
      expect(calculate(fewer).shortG).toBe(0);
    }
    expect(calculate(selection)).toMatchObject({ bowls: 3, requiredG: 63.6, shortG: 0, totalCents: 59533 });
    expect(JSON.stringify([station, four])).toBe(before);
  });

  it('для одного состава совпадает с исходной сверкой гостя и не округляет на отдельной чаше', () => {
    const shelf = computeShelf(station);
    const text = 'Общий вес 21,8 г\nМята · Лес · Свежая — 8,3 г\nЛайм — 13,5 г';
    const review = reviewMixRecipe(text, shelf.rows);
    const quote = priceRecipe(review.lines, new Map(shelf.rows.map(row => [row.key, row])), computeCost(station, shelf));
    for (const quantity of ['1', '2', '3', '47', '999']) {
      const original = recipeBatch(review, quote, station.arrivals, quantity);
      const plan = calculate(addShiftRecipe([], menu, { guest: true, quantity, parts: review.lines }).rows);
      for (const field of ['measured', 'requiredG', 'shortG', 'tobaccoCents', 'extrasCents', 'totalCents'])
        expect(plan[field]).toBe(original[field]);
      expect(plan.items.reduce((sum, item) => sum + item.cents, 0)).toBe(plan.tobaccoCents);
      expect(plan.tobaccoCents + plan.extrasCents).toBe(plan.totalCents);
    }
  });

  it('не прибавляет тот же состав при повторном открытии и повторном выборе из меню', () => {
    const again = addShiftRecipe(four, menu, { ...guest, quantity: '9', parts: [lime, { ...mint, grams: '8,3000' }] });
    expect(again.rows).toBe(four);
    expect(again.notice).toContain('уже в плане');
    expect(addShiftRecipe(four, menu, { menuId: 'spring' }).rows).toBe(four);
    const another = addShiftRecipe(four, menu, { ...guest, parts: [lime] });
    expect(another.rows.map(row => row.title)).toEqual(['Гостевая чаша 1', 'Меню · Весна', 'Гостевая чаша 2']);
    expect(calculate([...four, four[0]]).error).toBeTruthy();
    expect(calculate([])).toEqual({ empty: true });
    expect(shiftSheetCsv(calculate([]))).toBe('');
  });

  it('не приписывает замер и цену другой линейки или другой точки, сохраняет известную часть дефицита', () => {
    const rows = addShiftRecipe(four, menu, { menuId: 'ice' }).rows;
    const d = { ...station, venueArchives: [{ id: 'other', data: { inv: { [secondMint.key]: { end: 70 } } } }] };
    const plan = calculate(rows, d);
    expect(plan).toMatchObject({ bowls: 5, shortG: null, knownShortG: 8.3, measured: 3 });
    expect(plan.items).toHaveLength(4);
    expect(plan.recipes.every(entry => entry.capacity == null)).toBe(true);
    expect(plan.items[1]).toMatchObject({ key: secondMint.key, stockG: null, shortG: null, price: 22 });
    const csv = shiftSheetCsv(plan);
    expect(csv).toContain('Мята;Юг;12;;;;Меню · Лёд');
    const changed = { ...d, inv: { ...d.inv, [secondMint.key]: { start: '100', end: '0' } } };
    expect(calculate(rows, changed).shortG).toBe(20.3);
    expect(calculate(rows, changed).recipes.every(entry => entry.capacity == null)).toBe(true);
    expect(calculate(rows, { ...d, inv: {} }).items[0].issue).toBe('missing');
  });

  it('не предлагает сокращать чужие чаши и учитывает миллионные доли грамма', () => {
    const data = { ...station, inv: { ...station.inv, [mint.key]: { start: '100', end: '24,899999' } } };
    const plan = calculate(selection, data);
    expect(plan.shortG).toBe(0.000001);
    expect(plan.recipes.map(row => row.capacity)).toEqual([1, 0]);
    const both = calculate(four, { ...station, inv: { ...station.inv, Лайм: { start: '100', end: '13.5' } } });
    expect(both.recipes[0].capacity).toBe(1);
    expect(both.recipes[1].capacity).toBeUndefined();
  });

  it('отделяет неизвестную цену, пересчёт и испорченное количество табака', () => {
    expect(calculate(four, { ...station, prices: {} })).toMatchObject({ shortG: 8.3, totalCents: null, tobaccoCents: null });
    expect(calculate(four, { ...station, prices: { ...station.prices, Лайм: '0' } }).tobaccoCents).toBe(28310);
    expect(calculate(four, station, true)).toMatchObject({ shortG: 8.3, tobaccoCents: 50180, extrasCents: null, totalCents: null });
    const receipt = { name: 'Груша', grams: '10', price: '8 5' };
    expect(calculate(four, { ...station, arrivals: [receipt] })).toMatchObject({ shortG: 8.3, totalCents: null });
    expect(calculate(four, { ...station, arrivals: [{ ...receipt, grams: '0 1' }] })).toMatchObject({ shortG: null, totalCents: null });
    expect(calculate(four, { ...station, inv: { ...station.inv, Груша: { start: '100', end: '200' } } }))
      .toMatchObject({ shortG: null, totalCents: 75980 });
  });

  it('останавливает расчёт после удаления или подмены рецепта с тем же кодом', () => {
    for (const menuRecipes of [[], [recipe, recipe], [{ ...recipe, name: 'Зима' }],
      [recipe, { ...recipe, id: 'more', name: ' ВЕСНА ' }], [{ ...recipe, parts: [secondMint] }],
      [{ ...recipe, parts: [{ ...mint, grams: '8 3' }] }]]) {
      const plan = calculate(four, { ...station, menuRecipes });
      expect(plan.error).toContain('Меню изменилось');
      expect(shiftSheetCsv(plan)).toBe('');
    }
    expect(addShiftRecipe(single, menu, { menuId: 'unknown' }).rows).toBe(single);
  });

  it('не полагается на название вместо ключа, не переносит исходный текст, контакты, цену или продажи в CSV', () => {
    const parts = [item('=1+2;"а"', '0.5')];
    const d = { ...station, inv: { [parts[0].key]: { start: '10', end: '1' } }, prices: { [parts[0].key]: '0' } };
    const plan = calculate(addShiftRecipe([], menu, { ...guest, parts: [{ ...parts[0], label: 'Персональное сообщение' }] }).rows, d);
    expect(plan.items[0].label).toBe(parts[0].key);
    const csv = shiftSheetCsv(plan);
    expect(csv).toContain('"\'=1+2;""а"""');
    expect(csv).not.toMatch(/Персональное|Зал|Тестовый|67890|private|₽|undefined|NaN/);
    expect(csv.split('\r\n')).toHaveLength(2);
    expect(shiftSheetCsv(calculate()).split('\r\n')).toHaveLength(4);
  });

  it.each(['', '0', '01', '1.0', '1,5', '-2', '1e2', '1 0', '1000', [1], true, null])('не использует число чаш %j', quantity => {
    const bad = calculate([{ ...single[0], quantity }]);
    expect(bad.error).toMatch(/целое число/);
    expect(shiftSheetCsv(bad)).toBe('');
    expect(addShiftRecipe([], menu, { ...guest, quantity }).error).toBeTruthy();
  });

  it('проверяет вес, повторы ингредиентов и переполнение при умножении', () => {
    for (const grams of ['1 0', '10.1234567', '', '0', '-1', '1e1', '2 кг', '12.0000000000000001', true]) {
      expect(addShiftRecipe([], menu, { ...guest, parts: [{ ...mint, grams }] }).error).toBeTruthy();
    }
    expect(addShiftRecipe([], menu, { ...guest, parts: [mint, mint] }).error).toBeTruthy();
    const huge = addShiftRecipe([], menu, { ...guest, quantity: '999', parts: [{ ...mint, grams: '1000000000' }] });
    expect(calculate(huge.rows).error).toContain('Слишком большой вес');
  });
});
