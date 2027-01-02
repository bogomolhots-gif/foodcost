// @vitest-environment jsdom
import React from 'react';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import App from './App.jsx';
import { DEFAULTS } from './calc.js';
import { countFile } from './count-sheets.js';

const key = 'foodcost:station:v3';
const title = 'Совместная инвентаризация';
const station = { ...DEFAULTS, seenDemo: true, profile: { venue: 'Север', consent: true, name: 'Тест' },
  inv: { Мята: { start: '100' }, Киви: { start: '80' }, Лайм: { start: '20' } },
  prices: { Мята: '12', Киви: '17' }, venueArchives: [{ id: 'b', name: 'Юг', data: DEFAULTS }] };
const saved = () => JSON.parse(localStorage.getItem(key));
const dialog = () => screen.getByRole('dialog', { name: title });
const button = name => within(dialog()).getByRole('button', { name });
const click = name => fireEvent.click(button(name));
const control = label => within(dialog()).getByLabelText(label);
const answer = (letter, values) => {
  const url = within(dialog()).getByRole('link', { name: 'Скачать лист ' + letter + ' JSON' }).href;
  const file = JSON.parse(decodeURIComponent(url.split(',')[1]));
  return countFile(file, file.rows.map(row => values[row.name]));
};
const upload = async (slot, file) => act(async () => {
  const mock = { size: 20, text: async () => JSON.stringify(file) };
  fireEvent.change(control('Файл совместного замера' + (slot ? ' · ' + slot : '')), { target: { files: [mock] } });
});
async function open() {
  render(<App />);
  fireEvent.click(await screen.findByRole('button', { name: '2 Остатки' }));
  fireEvent.click(screen.getByRole('button', { name: title }));
}
async function create() {
  await open();
  click('Выдать лист замеров');
  click('Добавить · 3');
  click('Создать два листа · 3');
  const a = answer('А', { Мята: '18,10', Киви: '40.2', Лайм: '' });
  const b = answer('Б', { Мята: '18.20', Киви: '40,20', Лайм: '0' });
  return [a, b];
}
beforeEach(() => {
  localStorage.clear();
  localStorage.setItem(key, JSON.stringify(station));
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
  vi.stubGlobal('fetch', vi.fn());
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

it('после перезапуска сверяет два ответа, фильтрует, проверяет вес, сохраняет ровно один раз и отменяет', async () => {
  const [a, b] = await create();
  const issued = saved();
  expect(a.id).not.toBe(b.id);
  expect(issued.inv).toEqual(station.inv);
  cleanup();
  await open();
  click('Сверить ответ');
  await upload('', a);
  expect(dialog()).toHaveTextContent('выданы два листа');
  click('К списку листов');
  click(/Сверить два листа/);
  await upload('А', a);
  await upload('Б', a);
  expect(dialog()).toHaveTextContent('Код другого листа');
  await upload('Б', b);
  expect(dialog()).toHaveTextContent('Б − А · +0,1 г');
  expect(dialog()).toHaveTextContent('А · пропуск');
  click('Расхождения · 1');
  const input = value => fireEvent.change(control('Повторный замер · Мята'), { target: { value } });
  input('100.01');
  click('Пропуски · 1');
  expect(button('Проверить выбранные · 1')).toBeDisabled();
  click('Все позиции · 3');
  input('18,16');
  click('Проверить выбранные · 2');
  expect(dialog()).toHaveTextContent('Повторный замер · 18,16 г');
  click('Вернуться к сравнению');
  expect(control('Повторный замер · Мята')).toHaveValue('18,16');
  click('К списку листов');
  expect(dialog()).toHaveTextContent('Выйти из сверки?');
  click('Продолжить заполнение');
  click('Проверить выбранные · 2');
  expect(saved()).toEqual(issued);
  const put = vi.spyOn(Storage.prototype, 'setItem');
  const submit = button('Подтвердить сверку · 2');
  fireEvent.click(submit);
  fireEvent.click(submit);
  expect(put.mock.calls.filter(([name]) => name === key)).toHaveLength(1);
  expect(saved().inv).toEqual({ Мята: { start: '100', end: '18.16' }, Киви: { start: '80', end: '40.2' }, Лайм: { start: '20' } });
  click('Отменить сверку');
  click('Вернуть прежние остатки');
  expect(saved().inv).toEqual(issued.inv);
  expect(saved().venueArchives).toEqual(issued.venueArchives);
  expect(saved().prices).toEqual(issued.prices);
  expect(saved().countSheets.map(sheet => sheet.status)).toEqual(['withdrawn', 'withdrawn']);
  expect(fetch).not.toHaveBeenCalled();
});

it('замена ответов сбрасывает предыдущий выбор, совместный отзыв не меняет остатки', async () => {
  const [a, b] = await create();
  await upload('Б', b);
  await upload('А', a);
  fireEvent.change(control('Повторный замер · Лайм'), { target: { value: '0' } });
  fireEvent.click(control('Принять · Киви'));
  click('Загрузить другие ответы');
  click('Убрать ответы');
  await upload('Б', b);
  await upload('А', a);
  expect(control('Принять · Киви')).toBeChecked();
  expect(control('Повторный замер · Лайм')).toHaveValue('');
  click('Отозвать оба листа');
  click('Подтвердить отзыв двух листов');
  expect(saved().inv).toEqual(station.inv);
  expect(saved().countSheets.map(s => s.status)).toEqual(['withdrawn', 'withdrawn']);
});

it('после одиночного отзыва в прежнем клиенте предлагает только отозвать уцелевшую половину', async () => {
  const [a] = await create();
  const data = saved();
  const { id, at, size } = data.countSheets[1];
  data.countSheets[1] = { id, at, size, status: 'withdrawn', applied: 0 };
  cleanup();
  localStorage.setItem(key, JSON.stringify(data));
  await open();
  click('Сверить ответ');
  await upload('', a);
  expect(within(dialog()).queryByText(/Подтвердить замеры/)).toBeNull();
  click('К списку листов');
  click(/^Лист /);
  expect(dialog()).toHaveTextContent('Второго листа нет');
  expect(within(dialog()).queryByRole('link')).toBeNull();
  click('Отозвать лист');
  click('Подтвердить отзыв');
  expect(saved().countSheets.map(s => s.status)).toEqual(['withdrawn', 'withdrawn']);
  expect(saved().inv).toEqual(station.inv);
});
