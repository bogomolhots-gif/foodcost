// @vitest-environment jsdom
import React from 'react';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { afterEach, expect, it, vi } from 'vitest';
import App from './App.jsx';
import { DEFAULTS, receiptFlavor } from './calc.js';

const key = 'foodcost:station:v3';
const station = {
  ...DEFAULTS, days: '7', seenDemo: true, profile: { consent: true, name: 'Мастер', venue: 'Север' },
  inv: { Мята: { start: '100', end: '55' }, Корица: { start: '45', end: '32' } },
  prices: { Мята: '5.01', Корица: '5.01' },
  menuRecipes: [
    { id: 'm', name: 'Летний', price: '900', parts: [{ key: 'Мята', label: 'Мята', grams: '20' }] },
    { id: 's', name: 'Пряный', price: '560', parts: [{ key: 'Корица', label: 'Корица', grams: '18' }] },
    { id: 'n', name: 'Ночной', price: '800', parts: [{ key: 'Мята', label: 'Мята', grams: '25' }] },
  ],
  menuSales: { m: '2', s: '1' }, factHookahs: '3',
};
const saved = () => JSON.parse(localStorage.getItem(key));
const field = name => screen.getByLabelText(name);
const change = (name, value) => fireEvent.change(field(name), { target: { value } });
const click = name => fireEvent.click(screen.getByRole('button', { name }));
const region = () => screen.getByRole('group', { name: 'Отклонения по ароматам' });
const csv = 'Рецепт;Продано\nЧаша XL;4\nЧай;2';
const opening = 'Товар;Ед.;Остаток;Цена ₽/г\nЛайм;кг;0,0625;5,01';
const restore = 'Вернуться к прежней сверке';
const retry = 'Повторить чтение продаж';
const recipe = 'Рецепт для «Чаша XL»';
const bytes = text => new TextEncoder().encode(text).buffer;

async function open(tab, patch = {}) {
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
  vi.stubGlobal('fetch', vi.fn());
  localStorage.setItem(key, JSON.stringify({ ...station, ...patch }));
  render(<App />);
  fireEvent.click(await screen.findByRole('button', { name: tab }));
  return saved();
}

function expand() {
  fireEvent.click(screen.getByText('С учётом замеров табака'));
  click(/Разобрать отклонения/);
}

function upload(source, stock = false, size = 100) {
  const input = stock ? field('Загрузить начальные остатки Excel или CSV')
    : document.querySelector('.stock-review input[type=file]');
  const arrayBuffer = typeof source === 'string' ? async () => bytes(source) : source;
  fireEvent.change(input, { target: { files: [{ name: 'учебный.csv', size, arrayBuffer }] } });
}

async function match() {
  const before = await open('2 Остатки');
  click('План и факт');
  fireEvent.click(screen.getByText('Загрузить продажи из кассы'));
  upload(csv);
  await screen.findByLabelText(recipe);
  change(recipe, 'm');
  change('Рецепт для «Чай»', ':skip');
  change('Чаш по кассе', '4');
  return before;
}

afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('находит взаимно погашенные суммы, не относит отклонения к чашам и открывает нужное поле', async () => {
  const before = await open('4 Отчёт');
  expand();
  expect(region()).toHaveTextContent('Найдено 2 из 2 · 0 ₽');
  expect(region()).toHaveTextContent('+5 г · +25,05 ₽');
  expect(region()).toHaveTextContent('-5 г · -25,05 ₽');
  expect(region()).not.toHaveTextContent('Ночной');
  change('Поиск отклонений', 'летн');
  expect(region()).toHaveTextContent('Найдено 1 из 2 · +25,05 ₽');
  expect(region()).not.toHaveTextContent('Корица');
  change('Вид отклонения', 'less');
  expect(region()).toHaveTextContent('Совпадений нет');
  change('Поиск отклонений', '');
  fireEvent.click(within(region()).getByText('Корица'));
  expect(region()).toHaveTextContent('Пряный · 1 × 18 г = 18 г');
  click('Проверить замер · Корица');
  expect(field('Корица: осталось')).toHaveFocus();
  expect(saved()).toEqual(before);
  change('Корица: осталось', '27');
  click('4 Отчёт');
  expand();
  expect(region()).toHaveTextContent('Найдено 1 из 1 · +25,05 ₽');
  expect(region()).not.toHaveTextContent('Корица');
  expect(fetch).not.toHaveBeenCalled();
});

it('оставляет малые расхождения, видит расход вне меню и сбрасывает поиск при смене точки', async () => {
  const other = { ...station, inv: { Мята: { start: '100', end: '60' } }, menuSales: { m: '2' }, factHookahs: '2' };
  await open('4 Отчёт', {
    inv: { ...station.inv, Яблоко: { start: '1', end: '0.99' } }, prices: { ...station.prices, Яблоко: '0.01' },
    venueArchives: [{ id: 'park', name: 'Парк', data: other }],
  });
  expand();
  change('Вид отклонения', 'outside');
  expect(region()).toHaveTextContent('+0,01 г · 0 ₽');
  expect(region()).toHaveTextContent('Расход вне проданных рецептов');
  expect(region()).not.toHaveTextContent('Мята');
  click('Сменить заведение');
  click('Открыть Парк');
  expect(screen.queryByText(/Разобрать отклонения/)).toBeNull();
  expect(screen.getByText('Расход по ароматам совпал с нормой.')).toBeInTheDocument();
});

it('различает бренды по ключу, связывает несколько рецептов и показывает все отклонения после поиска', async () => {
  const first = receiptFlavor({ name: 'Мята', brand: 'Лёд' });
  const other = receiptFlavor({ name: 'Мята', brand: 'Снег' });
  const extras = Array.from({ length: 8 }, (_, i) => 'Аромат ' + i);
  const inv = Object.fromEntries(extras.map(name => [name, { start: '1', end: '0' }]));
  const prices = Object.fromEntries(extras.map(name => [name, '3.01']));
  await open('4 Отчёт', {
    inv: { ...inv, [first.key]: { start: '100', end: '54' }, [other.key]: { start: '100', end: '98' } },
    prices: { ...prices, [first.key]: '5', [other.key]: '6' },
    menuRecipes: station.menuRecipes.map((item, index) => ({ ...item,
      parts: [{ key: first.key, label: first.name, grams: index ? '5' : '20' }] })),
  });
  expand();
  expect(region()).toHaveTextContent('Найдено 10 из 10 · +41,08 ₽');
  click('Ещё отклонения · 2');
  expect(region().querySelectorAll('details')).toHaveLength(10);
  change('Поиск отклонений', 'лед МЯТА');
  expect(region()).toHaveTextContent('Найдено 1 из 10 · +5 ₽');
  expect(region()).toHaveTextContent('Летний · 2 × 20 г = 40 г');
  expect(region()).toHaveTextContent('Пряный · 1 × 5 г = 5 г');
  expect(region()).not.toHaveTextContent('Снег');
  change('Поиск отклонений', 'Снег');
  expect(region()).toHaveTextContent('Найдено 1 из 10 · +12 ₽');
  expect(region()).not.toHaveTextContent(/Летний|Пряный/);
});

it('возвращает ручные решения после ошибок чтения, структуры и размера без записи продаж', async () => {
  const before = await match();
  upload(async () => { throw new Error('device'); });
  await screen.findByText(retry);
  upload('Рецепт;Продано\nИтого;9');
  await screen.findByText(/Уберите итоги/);
  upload(csv, false, 5_000_001);
  expect(screen.getByText(/5 МБ/)).toBeVisible();
  expect(screen.queryByText('Применить продажи')).toBeNull();
  click('4 Отчёт');
  click('Продолжить сверку продаж');
  click(restore);
  expect(field(recipe)).toHaveValue('m');
  expect(field('Рецепт для «Чай»')).toHaveValue(':skip');
  expect(field('Чаш по кассе')).toHaveValue('4');
  expect(saved()).toEqual(before);
  expect(fetch).not.toHaveBeenCalled();
});

it('проверяет период до и после повтора, не применяет данные без подтверждения', async () => {
  const before = await match();
  const next = Promise.withResolvers();
  const read = vi.fn().mockRejectedValueOnce(new Error()).mockReturnValueOnce(next.promise);
  upload(read);
  await screen.findByText(retry);
  change(/^Сколько дней прошло/, '8');
  expect(screen.queryByText(retry)).toBeNull();
  expect(read).toHaveBeenCalledTimes(1);
  change(/^Сколько дней прошло/, '7');
  click(retry);
  change(/^Сколько дней прошло/, '9');
  await act(async () => next.resolve(bytes('Рецепт;Продано\nПряный;5')));
  expect(screen.getByText(/Изменился период/)).toBeVisible();
  expect(screen.queryByText('Применить продажи')).toBeNull();
  click('Сверить файл заново');
  change('Чаш по кассе', '5');
  expect(saved().menuSales).toEqual(before.menuSales);
  click('Применить продажи');
  expect(saved().menuSales).toEqual({ s: '5' });
  expect(saved().inv).toEqual(before.inv);
});

it('запоздалый результат не заменяет восстановленный черновик', async () => {
  await match();
  const next = Promise.withResolvers();
  upload(() => next.promise);
  click(restore);
  await act(async () => next.resolve(bytes('Рецепт;Продано\nПряный;5')));
  expect(field(recipe)).toHaveValue('m');
  expect(field('Чаш по кассе')).toHaveValue('4');
});

it('оставляет прежнюю полку при нечитаемой замене и блокирует применение при смене периода', async () => {
  const before = await open('2 Остатки');
  click('Добавить начальные остатки');
  upload(opening, true);
  await screen.findByText('Вес к записи · 62,5 г');
  upload(csv, true);
  await screen.findByText(/В таблице нужны колонки/);
  const next = Promise.withResolvers();
  upload(vi.fn().mockRejectedValueOnce(new Error()).mockReturnValueOnce(next.promise), true);
  fireEvent.click(await screen.findByText('Повторить чтение остатков'));
  expect(screen.queryByText('Добавить начальные позиции')).toBeNull();
  click('Вернуть прежнюю таблицу остатков');
  await act(async () => next.resolve(bytes(opening.replace('0,0625', '0,08'))));
  expect(screen.getByText('Вес к записи · 62,5 г')).toBeVisible();
  change(/^Сколько дней прошло/, '8');
  expect(screen.queryByText('Добавить начальные позиции')).toBeNull();
  click('Сверить остатки заново');
  expect(saved().inv).toEqual(before.inv);
  click('Добавить начальные позиции');
  expect(saved().inv.Лайм.start).toBe('62.5');
  expect(saved().menuSales).toEqual(before.menuSales);
});

it('повторно читает полку только по действию и после отмены не подставляет результат', async () => {
  const before = await open('2 Остатки');
  click('Добавить начальные остатки');
  const next = Promise.withResolvers();
  const read = vi.fn().mockRejectedValueOnce(new Error()).mockReturnValueOnce(next.promise);
  upload(read, true);
  await screen.findByText('Повторить чтение остатков');
  click('4 Отчёт');
  click('2 Остатки');
  expect(read).toHaveBeenCalledTimes(1);
  click('Повторить чтение остатков');
  click('Отменить загрузку остатков');
  await act(async () => next.resolve(bytes(opening)));
  expect(screen.queryByText('Добавить начальные позиции')).toBeNull();
  expect(saved()).toEqual(before);
});
