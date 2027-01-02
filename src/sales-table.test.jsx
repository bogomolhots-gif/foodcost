// @vitest-environment jsdom
import React from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { afterEach, expect, it, vi } from 'vitest';
import * as XLSX from 'xlsx';
import App from './App.jsx';
import { DEFAULTS } from './calc.js';
import { readSpreadsheet } from './invoice.js';
import { salesColumns } from './sales-table.js';
import { previewMenuSales } from './stock-review.js';

const title = ['Рецепт', 'Продано', 'Заведение', 'Артикул', 'Ед. изм.', 'Возврат'];
const mint = ['Мята', '3', 'Зал', '001', 'шт.', 'Нет'];
const park = ['Мята', '2', 'Парк', '002', 'кг', 'Нет'];
const refund = ['Мята', '1', 'Зал', '1', 'шт.', 'Да'];
const another = ['Мята', '1', 'Зал', '1', 'шт.', 'Нет'];
const file = [title, mint, park];
const menu = ['Мята', 'Мята XL'].map((name, i) => ({ id: 'm' + i, name, price: '900',
  parts: [{ key: 'Лист', label: 'Лист', grams: '10' }] }));
const csv = table => new TextEncoder().encode(table.map(row => row.join(';')).join('\n')).buffer;
function xlsx(rows) {
  const book = XLSX.utils.book_new();
  const sheet = XLSX.utils.aoa_to_sheet(rows);
  sheet.D2 = { t: 'n', v: 1, z: '000' };
  sheet.B2.z = '0';
  XLSX.utils.book_append_sheet(book, sheet);
  return XLSX.write(book, { type: 'array', bookType: 'xlsx' });
}
const preview = (table, patch = {}, choices = new Map()) => previewMenuSales(menu, table, choices,
  { ...salesColumns(table), point: 'Зал', target: 'Зал', ...patch });

it.each(['csv', 'xlsx'])('до объединения фильтрует одну точку в %s и не считает возврат продажей', async ext => {
  const load = rows => readSpreadsheet(ext === 'csv' ? csv(rows) : xlsx(rows), 'register.' + ext, { menuSales: true });
  const clean = await load(file);
  expect(previewMenuSales(menu, clean).sales).toBeUndefined();
  expect(preview(clean, { point: 'Парк' }).sales).toBeUndefined();
  expect(preview(clean)).toMatchObject({ fileTotal: 3, rowCount: 1, otherRows: 1, measured: [],
    sales: { m0: '3' }, groups: [{ code: '001', count: 3 }] });
  const third = await load([...file, refund]);
  expect(preview(third).error).toMatch(/Строка 4.*возврат/);
  expect(preview(third, { refund: '' }).sales).toBeUndefined();
  expect(preview(third, { header: 1 }).sales).toBeUndefined();
  const good = [...file, another, mint];
  const table = await load(good);
  const review = preview(table);
  expect(review).toMatchObject({ pending: 7, pendingRows: 3, total: 0,
    groups: [{ code: '001', count: 6, rowCount: 2 }, { code: '1', count: 1 }] });
  expect(preview(table, {}, new Map([['мята', 'm0']])).sales).toBeUndefined();
  const choices = new Map(review.groups.map((group, i) => [group.key, 'm' + i]));
  expect(preview(table, {}, choices).sales).toEqual({ m0: '6', m1: '1' });
});

it('не округляет фактические дробные продажи в Excel по формату ячейки', async () => {
  const grid = await readSpreadsheet(xlsx([title, ['Мята', 1.4, ...mint.slice(2)]]), 'a.xlsx', { menuSales: true });
  expect(preview(grid).error).toMatch(/целое число/);
});

it('проверяет возвраты, операции и единицы до пропусков и ручных решений', () => {
  const weight = [...file, ['Вес', '0,75', 'Зал', '100', 'кг', 'нет']];
  expect(preview(weight).sales).toBeUndefined();
  expect(preview(weight, { skipMass: true })).toMatchObject({ total: 3, rowCount: 1, otherRows: 1,
    measured: [{ line: 4, title: 'Вес', amount: '0,75', unit: 'кг' }] });
  const unit = u => [...file, ['Мята', 1, 'Зал', '001', u, 'нет']];
  for (const bad of [unit(''), unit('упак.'), unit('порции'), [...file, ['Мята', 1, 'Зал', '', 'шт.', 'нет']],
    [...file, ['Мята', 1, '', '2', 'шт.', 'нет']], [...file, ['Мята', -1, 'Зал', '2', 'шт.', 'нет']],
    [...file, ['Итого:', 3, 'Зал', '2', 'шт.', 'нет']], [...file, ['Лист', 2, 'Зал', '2', 'кг', 'Да']],
    [[...title, 'Тип операции'], [...mint, 'Возврат']], [[...title, 'Заведение'], [...mint, 'Зал']]]) {
    expect(preview(bad, { skipMass: true }).sales).toBeUndefined();
  }
  expect(preview(unit('штука')).sales).toEqual({ m0: '4' });
});

it('поддерживает заголовок после шапки и выбор колонок, запрещает скрыть распознанный код или точку', () => {
  const table = [['Период 1'], ['Продукт', 'Счётчик', 'Отдел', 'Маркировка'], ['Мята', 3, 'Зал', '07']];
  const columns = { header: 1, name: '0', count: '1', venue: '2', code: '3' };
  expect(preview(table, columns).sales).toEqual({ m0: '3' });
  expect(preview([['Шапка'], ...file]).sales).toEqual({ m0: '3' });
  expect(preview(table, { ...columns, code: '2' }).sales).toBeUndefined();
  expect(preview([['Товар', 'Вес, кг'], ['Мята', 3]], { count: '1' }).sales).toBeUndefined();
  for (const key of ['code', 'venue', 'unit', 'refund']) expect(preview(file, { [key]: '' }).sales).toBeUndefined();
});

const stateKey = 'foodcost:station:v3';
const point = { ...DEFAULTS, days: '7', seenDemo: true, inv: { Лист: { start: '100', end: '40' } },
  prices: { Лист: '5.01' }, menuRecipes: menu, factHookahs: '5', menuSales: { m1: '5' } };
const station = { ...point, venueId: 'north', profile: { consent: true, name: 'Тест', venue: 'Зал' },
  venueArchives: [{ id: 'south', name: 'Парк', data: point }] };
const saved = () => JSON.parse(localStorage.getItem(stateKey));
const button = name => screen.getByRole('button', { name });
const click = name => fireEvent.click(button(name));
const change = (label, value) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const target = 'Точка в файле';
const next = 'Проверить позиции';
const apply = 'Применить продажи';
async function boot() {
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
  vi.spyOn(window, 'confirm').mockReturnValue(true);
  vi.stubGlobal('fetch', vi.fn());
  localStorage.setItem(stateKey, JSON.stringify(station));
  render(<App/>);
  fireEvent.click(await screen.findByRole('button', { name: '2 Остатки' }));
  click('План и факт');
  fireEvent.click(screen.getByText('Загрузить продажи из кассы'));
  return saved();
}
async function load(table, waiting) {
  const source = new File([], 'private-sheet.csv');
  source.arrayBuffer = () => waiting ? waiting.promise : Promise.resolve(csv(table));
  await act(async () => fireEvent.change(document.querySelector('.stock-review input[type=file]'),
    { target: { files: [source] } }));
}
afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('не сохраняет выбор или файл до подтверждения и сверяет итог кассы без граммов другой точки', async () => {
  const before = await boot();
  await load(file);
  expect(screen.queryByText(apply)).toBeNull();
  expect(screen.getByLabelText(target).querySelector('option[value="Парк"]')).toBeDisabled();
  change(target, 'Зал');
  expect(screen.getByText('К сверке · 3 шт.')).toBeVisible();
  click(next);
  expect(button(apply)).toBeDisabled();
  change('Чаш по кассе', '3');
  expect(saved()).toEqual(before);
  click(apply);
  expect(saved().menuSales).toEqual({ m0: '3' });
  expect(saved().factHookahs).toBe('3');
  for (const key of ['inv','prices','arrivals','venueArchives','history']) expect(saved()[key]).toEqual(before[key]);
  expect(JSON.stringify(saved())).not.toMatch(/private-sheet|"001"|"002"/);
  expect(fetch).not.toHaveBeenCalled();
});

it('сбрасывает выбор при правке назначения и закрывает импорт без записи при возврате', async () => {
  const before = await boot();
  await load([...file, another]);
  change(target, 'Зал');
  click(next);
  change('Рецепт для «Мята» · 001', 'm0');
  change('Рецепт для «Мята» · 1', 'm1');
  change('Чаш по кассе', '4');
  expect(button(apply)).toBeEnabled();
  click('Настроить колонки продаж');
  change('Столбец · Код позиции', '');
  expect(screen.queryByText(next)).toBeNull();
  change('Столбец · Код позиции', '3');
  click(next);
  expect(screen.getByLabelText('Рецепт для «Мята» · 001')).toHaveValue('');
  await load([...file, refund]);
  change(target, 'Зал');
  expect(screen.getByText(/Строка 4.*возврат/)).toBeVisible();
  expect(screen.queryByText(apply)).toBeNull();
  click('Отменить импорт');
  expect(saved()).toEqual(before);
});

it('не переносит старую загрузку или ручное сопоставление на другую точку с тем же меню', async () => {
  await boot();
  await load([...file, another]);
  change(target, 'Зал');
  click(next);
  change('Рецепт для «Мята» · 001', 'm0');
  const late = Promise.withResolvers();
  await load(file, late);
  click('Сменить заведение');
  await act(async () => click('Открыть Парк'));
  await act(async () => late.resolve(csv(file)));
  expect(saved().venueId).toBe('south');
  expect(screen.queryByText(apply)).toBeNull();
  expect(screen.queryByText('Продолжить сверку продаж')).toBeNull();
  click('2 Остатки');
  click('План и факт');
  await load([...file, ['Мята', '7', 'Парк', '001', 'шт.', 'Нет']]);
  expect(screen.getByLabelText(target)).toHaveValue('');
  change(target, 'Парк');
  expect(screen.queryByText(next)).toBeNull();
  fireEvent.click(screen.getByRole('checkbox', { name: /Исключить эти строки/ }));
  click(next);
  expect(screen.getByText('По рецептам · 7 шт.')).toBeVisible();
  expect(saved().menuSales).toEqual({ m1: '5' });
  expect(fetch).not.toHaveBeenCalled();
});

it('не прячет незнакомый столбец выгрузки и сбрасывает согласие при назначении другой колонки', async () => {
  const before = await boot();
  await load([['Рецепт', 'Продано', 'Отдел'], ['Мята', '3', 'Зал'], ['Мята', '8', 'Парк']]);
  expect(screen.queryByText(next)).toBeNull();
  const ignore = () => screen.getByRole('checkbox', { name: /Пропустить «Отдел»/ });
  expect(ignore()).not.toBeChecked();
  fireEvent.click(ignore());
  expect(screen.getByText('К сверке · 11 шт.')).toBeVisible();
  change('Столбец · Заведение', '2');
  expect(screen.queryByText(next)).toBeNull();
  change(target, 'Зал');
  expect(screen.getByText('К сверке · 3 шт.')).toBeVisible();
  change('Столбец · Заведение', '');
  expect(ignore()).not.toBeChecked();
  click('Отменить импорт');
  expect(saved()).toEqual(before);
});
