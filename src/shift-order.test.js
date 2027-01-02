import { expect, it } from 'vitest';
import { DEFAULTS, computeCost, computeShelf, receiptFlavor } from './calc.js';
import { readMenuRecipes } from './menu.js';
import { recipeBatch } from './recipe-batch.js';
import { shiftPlan, shiftMenu, addShiftRecipe, shiftSheetCsv } from './shift-prep.js';
import { moveShiftRecipe, shiftOrder, shiftOrderCsv } from './shift-order.js';

const part = (brand, name, grams) => ({ key: receiptFlavor({ brand, name }).key, grams, label: brand + ' · ' + name });
const x = part('Лес · Свежая', 'Мята', '9');
const y = part('Сад', 'Груша', '6');
const z = part('Поле', 'Лайм', '5');
const u = part('Юг', 'Мята', '5');
const dose = (ingredient, grams) => ({ ...ingredient, grams: String(grams) });
const guest = { guest: true, parts: [x, y, z], quantity: '2' };
const breeze = { id: 'breeze', name: 'Бриз', parts: [dose(x, 4.5), dose(y, 3), dose(z, 12.5)] };
const third = { id: 'lime', name: 'Лайм', parts: [dose(z, 15)] };
const night = { id: 'night', name: 'Вечер', parts: [x, y, u] };
const station = { ...DEFAULTS, profile: { venue: 'Зал', phone: 'private-phone' }, seenDemo: true,
  inv: { [x.key]: { start: '100', end: '18' }, [y.key]: { start: '100', end: '12' },
    [z.key]: { start: '100', end: '60' }, [u.key]: { start: '100', end: '' } },
  prices: { [x.key]: '5,01', [y.key]: '4,99', [z.key]: '8,10' }, menuRecipes: [breeze, third, night],
  venueArchives: [{ id: 'other', data: { inv: { [x.key]: { start: '400', end: '350' }, [u.key]: { start: '40', end: '15' } } } }] };
const inputs = d => {
  const shelf = computeShelf(d);
  return { shelf, menu: shiftMenu(readMenuRecipes(d.menuRecipes), d.menuRecipes),
    cost: computeCost(d, shelf), arrivals: d.arrivals, batch: recipeBatch };
};
const add = (rows, seed) => addShiftRecipe(rows, inputs(station).menu, seed).rows;
const rows = add(add(add([], guest), { menuId: breeze.id }), { menuId: third.id })
  .map(row => row.menuId === breeze.id ? { ...row, quantity: '4' } : row);
const boosted = moveShiftRecipe(rows, rows[1].id, 'up');
const measure = (key, end) => ({ ...station, inv: { ...station.inv, [key]: { start: '100', end } } });
const ordered = (selected = rows, d = station, invalidCost = false) => {
  const options = { ...inputs(d), invalidCost };
  return shiftOrder(shiftPlan(selected, options), options);
};

it('делит общий запас по целым порциям и не забирает граммы у следующих рецептов ради неполной чаши', () => {
  const before = JSON.stringify([station, rows]);
  const plan = shiftPlan(rows, inputs(station));
  expect(plan).toMatchObject({ bowls: 7, requiredG: 135, shortG: 45, totalCents: 135912 });
  const result = ordered();
  expect(result).toMatchObject({ planned: 7, ready: 3, pending: 0, missing: 4, grams: 55, cents: 54606, initial: null });
  expect(result.rows.map(row => row.ready)).toEqual([2, 0, 1]);
  expect(result.rows[1].ingredients).toMatchObject([
    { beforeG: 0, gapG: 4.5, usedG: 0 }, { beforeG: 0, gapG: 3, usedG: 0 }, { beforeG: 50, gapG: 0, afterG: 50 },
  ]);
  expect(result.rows[2].ingredients[0]).toMatchObject({ stockG: 60, earlierG: 10, beforeG: 50, usedG: 15, afterG: 35 });
  expect(JSON.stringify([station, rows])).toBe(before);
});

it('показывает эффект выбора приоритета. Сравнение и возврат порядка не меняют исходный план и его CSV', () => {
  const before = shiftSheetCsv(shiftPlan(rows, inputs(station)));
  const ranked = ordered(boosted);
  expect(ranked).toMatchObject({ ready: 4, missing: 3, pending: 0, grams: 80, cents: 81306,
    initial: { ready: 3, grams: 55, cents: 54606 } });
  expect(ranked.rows.map(row => row.ready)).toEqual([4, 0, 0]);
  expect(ranked.rows[2].ingredients[0]).toMatchObject({ beforeG: 10, gapG: 5, afterG: 10 });
  const first = moveShiftRecipe(boosted, rows[2].id, 'first');
  const current = ordered(first);
  expect(current.rows.map(row => row.ready)).toEqual([1, 3, 0]);
  expect(current).toMatchObject({ ready: 4, grams: 75, cents: 79580 });
  expect(current.rows[1].ingredients[2]).toMatchObject({ beforeG: 45, usedG: 37.5, afterG: 7.5, gapG: 5 });
  expect(shiftSheetCsv(shiftPlan(first, inputs(station)))).toBe(before);
  expect(moveShiftRecipe(rows, 'unknown', 'first')).toBe(rows);
  expect(moveShiftRecipe(rows, rows[0].id, 'up')).toBe(rows);
  expect(moveShiftRecipe(rows, rows[2].id, 'down')).toBe(rows);
  expect(ordered(moveShiftRecipe(boosted, rows[1].id, 'down'))).toEqual(ordered());
  expect(moveShiftRecipe(first, null, 'reset')).toEqual(rows);
  expect(rows.every(row => row.priority === undefined)).toBe(true);
});

it('сохраняет приоритет после добавления или удаления и пересчитывает исходный порядок при изменении числа чаш', () => {
  const extended = add(boosted, { menuId: 'night' });
  expect(ordered(extended).rows.map(r => r.id)).toEqual([rows[1].id, rows[0].id, rows[2].id, extended[3].id]);
  expect(add(extended, { menuId: 'night' })).toBe(extended);
  const reduced = extended.slice(0, 2).map(row => ({ ...row, quantity: '1' }));
  expect(ordered(reduced)).toMatchObject({ ready: 2, missing: 0, planned: 2, initial: { ready: 2 } });
  const one = reduced.slice(1);
  expect(ordered(one).initial).toBeNull();
  expect(ordered(add(one, guest)).rows[0].id).toBe(rows[1].id);
});

it('при пропуске оставляет верхней строке возможное сырьё и подтверждает только независимые порции', () => {
  const extended = add(rows, { menuId: 'night' });
  const first = moveShiftRecipe(extended, extended[3].id, 'first');
  const result = ordered(first);
  expect(result).toMatchObject({ planned: 8, ready: 2, grams: 35, initial: { ready: 3 } });
  expect(result.rows[0]).toMatchObject({ ready: 0, pending: 1, missing: 0 });
  expect(result.rows[0].ingredients[2]).toMatchObject({ problem: 'Нет замера остатка.', beforeG: null });
  expect(result.unknown.map(item => item.key)).toEqual([u.key]);
  expect(result.rows[1]).toMatchObject({ ready: 1, pending: 1, missing: 0 });
  expect(result.rows[1].ingredients[0]).toMatchObject({ earlierG: null, beforeG: null, waitingFor: 'Меню · Вечер' });
  expect(shiftOrderCsv(result)).toContain('на чашу №3 нужно ещё минимум 4,5 г');
  expect(result.rows[3]).toMatchObject({ ready: 1, pending: 0, missing: 0 });
  expect(result.cents).toBeGreaterThan(0);
  expect(result.ready + result.pending + result.missing).toBe(8);
  const zero = ordered(first, measure(u.key, '0'));
  expect(zero).toMatchObject({ ready: 3, pending: 0, cents: 54606 });
  expect(zero.rows[0].ingredients[2]).toMatchObject({ beforeG: 0, gapG: 5 });
  const enough = ordered(first, measure(u.key, '5'));
  expect(enough.rows.map(row => row.ready)).toEqual([1, 1, 0, 1]);
  expect(enough).toMatchObject({ pending: 0, ready: 3, cents: null });
});

it('учитывает пропуски, известный ноль и непригодный вес отдельно. Отсутствие цены не изменяет количество', () => {
  expect(ordered(rows, { ...station, prices: {} })).toMatchObject({ ready: 3, cents: null });
  expect(ordered(rows, station, true)).toMatchObject({ ready: 3, cents: null });
  expect(ordered(rows, measure(z.key, '100.01'))).toMatchObject({ ready: 0, pending: 7, missing: 0, cents: null });
  expect(ordered(rows, measure(z.key, '0'))).toMatchObject({ ready: 0, pending: 0, missing: 7, cents: null });
  const noStock = { ...station, inv: { ...station.inv, [z.key]: { start: '100', end: '0' }, [x.key]: { start: '100', end: '' } } };
  expect(ordered(rows, noStock)).toMatchObject({ ready: 0, pending: 0, missing: 7 });
  const removed = ordered(rows, { ...station, inv: {} });
  expect(removed).toMatchObject({ ready: 0, pending: 7, missing: 0 });
  expect(removed.unknown.every(item => item.issue === 'missing')).toBe(true);
  expect(ordered(rows, { ...station, arrivals: [{ name: 'Мята', brand: 'Лес · Свежая', grams: '1 0', price: '8' }] }).unknown)
    .toMatchObject([{ issue: 'weight' }]);
});

it('различает миллионную долю грамма до следующей чаши и сводит новый итог до копейки', () => {
  const single = add([], { guest: true, quantity: '999', parts: [dose(x, '0.000001'), dose(y, '0.000001')] });
  const less = ordered(single, measure(x.key, '0.000998'));
  expect(less).toMatchObject({ ready: 998, missing: 1, grams: 0.001996, cents: 6437101 });
  expect(less.rows[0].ingredients[0]).toMatchObject({ gapG: 0.000001, beforeG: 0.000998, afterG: 0 });
  expect(ordered(single, measure(x.key, '0.000999'))).toMatchObject({ ready: 999, missing: 0, grams: 0.001998 });
  expect(ordered([rows[0]], measure(x.key, '17.999999')).rows[0].ingredients[0].gapG).toBe(0.000001);
});

it('не оставляет итоги и экспорт после ошибки, подмены рецепта или при пустом плане', () => {
  for (const bad of [[], [rows[0], rows[0]], [{ ...rows[0], quantity: '1.5' }]]) {
    expect(ordered(bad)).toBeNull();
    expect(shiftOrderCsv(ordered(bad))).toBe('');
  }
  expect(ordered(rows, { ...station, menuRecipes: [{ ...breeze, parts: [x] }, third] })).toBeNull();
  expect(ordered(rows, { ...station, menuRecipes: [third] })).toBeNull();
});

it('одна строка CSV на рецепт, порядок повара, только исполнимые граммы, никакой цены или исходного профиля', () => {
  const table = shiftOrderCsv(ordered(boosted)).split('\r\n');
  expect(table).toHaveLength(4);
  expect(table[1]).toContain('1;Меню · Бриз;4;4;0;0;Лес · Свежая · Мята · 18 г');
  expect(table[3]).toContain('3;Меню · Лайм;1;0;0;1;;Поле · Лайм · на чашу №1 нужно ещё 5 г');
  expect(table.join('')).not.toMatch(/Зал|private|flavor:|813,06|₽|undefined|NaN/);
  const special = part('', '=2+2;"тест"', '1');
  const d = { ...station, inv: { [special.key]: { start: '10', end: '1' } } };
  const entry = add([], { parts: [special], quantity: '1' });
  expect(shiftOrderCsv(ordered(entry, d))).toContain('"\'=2+2;""тест""');
});

it('в нескольких строках может быть больше 999 чаш. Приоритет меняет конкретный рецепт даже при одинаковом количестве', () => {
  const pair = add(add([], { quantity: '999', parts: [dose(x, '0.01'), dose(y, '0.01')] }),
    { quantity: '999', parts: [dose(x, '0.01'), dose(z, '0.02')] });
  const result = ordered(pair);
  expect(result).toMatchObject({ planned: 1998, ready: 1800, missing: 198, grams: 44.01 });
  expect(result.rows.map(row => row.ready)).toEqual([999, 801]);
  const reversed = ordered(moveShiftRecipe(pair, pair[0].id, 'down'));
  expect(reversed).toMatchObject({ ready: 1800, grams: 45.99, initial: { ready: 1800, grams: 44.01 } });
  expect(reversed.cents).not.toBe(result.cents);
});

it('при ограничении другим ингредиентом освобождает остаток нижней строке, даже если на первой нет замера', () => {
  const pair = add(add([], { quantity: '3', parts: [x, u, z] }), { quantity: '2', parts: [x] });
  const result = ordered(pair, measure(z.key, '5'));
  expect(result.rows[0]).toMatchObject({ ready: 0, pending: 1, missing: 2 });
  expect(result.rows[1]).toMatchObject({ ready: 1, pending: 1, missing: 0 });
  expect(result).toMatchObject({ planned: 5, ready: 1, pending: 2, missing: 2, grams: 9, cents: 10959 });
});
