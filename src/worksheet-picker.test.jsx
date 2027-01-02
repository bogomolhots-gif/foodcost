// @vitest-environment jsdom
import React from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { afterEach, expect, it, vi } from 'vitest';
import { utils, write } from 'xlsx';
import App from './App.jsx';
import { DEFAULTS } from './calc.js';
import { readSpreadsheet } from './invoice.js';

function excel(rows, bookType = 'xlsx') {
  const book = utils.book_new();
  book.Workbook = { Sheets: [] };
  for (const [name, data, Hidden = 0] of rows) {
    const sheet = utils.aoa_to_sheet(data);
    if (sheet.C1?.v === 'Код') sheet.C2.z = '000';
    utils.book_append_sheet(book, sheet, name);
    book.Workbook.Sheets.push({ name, Hidden });
  }
  return write(book, { type: 'array', bookType });
}
const receipt = [['Товар', 'Вес, г', 'Сумма'], ['Лайм', 125, 789.01]];
const sale = [['Рецепт', 'Продано'], ['Мята', 3]];
const secret = [['Образец', [['Рецепт', 'Продано'], ['Мята', 199]], 1], ['Служебный', receipt, 2]];

it.each(['xlsx', 'xls'])('исключает скрытые и очень скрытые листы из %s до выбора и из чтения без выбора', async type => {
  const data = excel([secret[0], ['Факт', sale], secret[1], ['Коды', [['Рецепт', 'Продано', 'Код'], ['Мята', 1.25, 1]]]], type);
  const name = 'учёт.' + type;
  const { sheets } = await readSpreadsheet(data, name, { pickSheet: true, menuSales: true });
  expect(sheets.map(s => s.name)).toEqual(['Факт', 'Коды']);
  expect(sheets[1].read()[1]).toEqual(['Мята', 1.25, '001']);
  expect(sheets[0].read()).toEqual(sale);
  expect(await readSpreadsheet(data, name)).toEqual(sale);
  const hidden = excel(secret, type);
  expect(await readSpreadsheet(hidden, name)).toEqual([]);
  expect(await readSpreadsheet(hidden, name, { pickSheet: true })).toEqual({ sheets: [] });
});

it('не требует выбора для единственного видимого листа и обычного CSV', async () => {
  const opts = { pickSheet: true };
  expect(await readSpreadsheet(excel([['Приход', receipt]]), 'a.xlsx', opts)).toEqual(receipt);
  expect(await readSpreadsheet(new TextEncoder().encode('А;Б\n1;2').buffer, 'a.csv', opts)).toEqual([['А', 'Б'], ['1', '2']]);
  expect(await readSpreadsheet(excel([secret[1]]), 'a.xlsx', opts)).toEqual({ sheets: [] });
});

const key = 'foodcost:station:v3';
const point = { ...DEFAULTS, seenDemo: true, days: '7', inv: { Мята: { start: '100', end: '60' } },
  prices: { Мята: '5' }, menuRecipes: [{ id: 'm', name: 'Мята', price: '500', parts: [{ key: 'Мята', label: 'Мята', grams: '10' }] }],
  factHookahs: '1', menuSales: { m: '1' } };
const station = { ...point, venueId: 'north', profile: { consent: true, venue: 'Зал', name: 'Тест' },
  venueArchives: [{ id: 'south', name: 'Парк', data: point }] };
const saved = () => JSON.parse(localStorage.getItem(key));
const click = name => fireEvent.click(screen.getByRole('button', { name }));
const field = name => screen.getByLabelText(name);
const change = (name, value) => fireEvent.change(field(name), { target: { value } });
const choose = value => change('Лист Excel', value);
const options = () => Array.from(field('Лист Excel').options, option => option.text);
const preview = 'Показать, что получилось';
const apply = 'Применить продажи';

async function open(sales) {
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
  vi.spyOn(window, 'confirm').mockReturnValue(true);
  vi.stubGlobal('fetch', vi.fn());
  localStorage.setItem(key, JSON.stringify(station));
  render(<App/>);
  fireEvent.click(await screen.findByRole('button', { name: sales ? '2 Остатки' : '1 Приход' }));
  if (sales) {
    click('План и факт');
    fireEvent.click(screen.getByText('Загрузить продажи из кассы'));
  }
  return async rows => {
    const source = new File([], 'учебный.xlsx');
    source.arrayBuffer = async () => excel(rows);
    const input = sales ? document.querySelector('.stock-review input[type=file]') : field('Выбрать Excel или CSV');
    fireEvent.change(input, { target: { files: [source] } });
    // The change event itself does not await the Excel loader or the invoice digest.
    if (rows.some(([, , hidden]) => !hidden)) await screen.findByLabelText('Лист Excel');
    else await screen.findByText(/Нет видимых листов/);
  };
}
afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it.each([false, true])('блокирует книгу без видимого листа и даёт отменить без записи (касса %s)', async sales => {
  const upload = await open(sales);
  await upload(secret);
  expect(screen.getByText(/Нет видимых листов/)).toBeVisible();
  expect(screen.queryByLabelText('Лист Excel')).toBeNull();
  expect(screen.queryByText(sales ? apply : preview)).toBeNull();
  click(sales ? 'Отменить импорт' : 'Отменить');
  expect(saved()).toEqual(station);
  expect(fetch).not.toHaveBeenCalled();
});

it('выбор накладной предшествует сверке, другой лист сбрасывает итог, пустой не проводит предыдущий', async () => {
  const upload = await open(false);
  await upload([...secret, ['Пусто', []], ['Магазин', receipt], ['Склад', receipt]]);
  expect(options()).toEqual(['Выберите лист', 'Пусто', 'Магазин', 'Склад']);
  expect(screen.queryByText(preview)).toBeNull();
  choose('1');
  change('Строка заголовка', '-1');
  change('Строка заголовка', '0');
  change(/^Сумма по документу/, '789,01');
  click(preview);
  expect(screen.getByText('Лист «Магазин»')).toBeVisible();
  expect(saved()).toEqual(station);
  click('Изменить колонки');
  expect(field('Лист Excel')).toHaveValue('1');
  expect(field(/^Сумма по документу/)).toHaveValue('789,01');
  choose('0');
  expect(screen.getByText(/Выберите другой лист или файл/)).toBeVisible();
  expect(screen.queryByText(preview)).toBeNull();
  choose('2');
  expect(field(/^Сумма по документу/)).toHaveValue('');
  click(preview);
  click('Добавить всё в приход');
  expect(saved().arrivals).toMatchObject([{ grams: '125', price: '789.01' }]);
  expect(JSON.stringify(saved())).not.toMatch(/Склад|Магазин|Служебный|Образец|sheets|selected/);
  expect(saved().venueArchives).toEqual(station.venueArchives);
  expect(fetch).not.toHaveBeenCalled();
});

it('проверяет период до и после выбора листа и сохраняет сверку при загрузке книги без видимых листов', async () => {
  const upload = await open(true);
  await upload([secret[0], ['Факт', sale]]);
  expect(options()).toEqual(['Выберите лист', 'Факт']);
  change(/^Сколько дней прошло/, '8');
  expect(screen.queryByLabelText('Лист Excel')).toBeNull();
  click('Сверить файл заново');
  choose('0');
  change('Чаш по кассе', '3');
  await upload(secret);
  expect(screen.getByText(/Нет видимых листов/)).toBeVisible();
  expect(screen.queryByText(apply)).toBeNull();
  click('Вернуться к прежней сверке');
  expect(field('Лист Excel')).toHaveValue('0');
  expect(field('Чаш по кассе')).toHaveValue('3');
  change(/^Сколько дней прошло/, '9');
  expect(screen.queryByText(apply)).toBeNull();
  click('Сверить файл заново');
  expect(field('Чаш по кассе')).toHaveValue('');
  expect(saved().menuSales).toEqual(station.menuSales);
  expect(saved().factHookahs).toEqual(station.factHookahs);
});

it('сбрасывает кассу и назначения при смене листа, не переносит книгу в другую точку', async () => {
  const upload = await open(true);
  await upload([secret[0], ['День', [['Рецепт', 'Продано'], ['Холод', 4]]], ['Вечер', sale], secret[1]]);
  expect(options()).toEqual(['Выберите лист', 'День', 'Вечер']);
  expect(screen.queryByText(apply)).toBeNull();
  choose('0');
  change('Рецепт для «Холод»', 'm');
  change('Чаш по кассе', '4');
  expect(screen.getByRole('button', { name: apply })).toBeEnabled();
  choose('1');
  expect(field('Чаш по кассе')).toHaveValue('');
  expect(screen.getByRole('button', { name: apply })).toBeDisabled();
  choose('0');
  expect(field('Рецепт для «Холод»')).toHaveValue('');
  expect(saved()).toEqual(station);
  click('Сменить заведение');
  await act(async () => click('Открыть Парк'));
  expect(saved().venueId).toBe('south');
  click('2 Остатки');
  click('План и факт');
  expect(screen.queryByLabelText('Лист Excel')).toBeNull();
  expect(screen.queryByText(apply)).toBeNull();
  expect(fetch).not.toHaveBeenCalled();
});
