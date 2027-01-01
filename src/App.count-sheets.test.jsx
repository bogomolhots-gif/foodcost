// @vitest-environment jsdom
import React from 'react';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import App from './App.jsx';
import { DEFAULTS } from './calc.js';
import { countFile, issueCountSheet } from './count-sheets.js';

const key = 'foodcost:station:v3';
const title = 'Совместная инвентаризация';
const station = { ...DEFAULTS, seenDemo: true, profile: { venue: 'Север', consent: true, name: 'Тест' },
  inv: { Мята: { start: '100' }, Киви: { start: '80' } }, prices: { Мята: '12', Киви: '17' },
  venueArchives: [{ id: 'b', name: 'Юг', data: DEFAULTS }] };
const saved = () => JSON.parse(localStorage.getItem(key));
const dialog = () => screen.getByRole('dialog', { name: title });
const button = name => screen.getByRole('button', { name });
const click = name => fireEvent.click(button(name));
const input = (label, value) => fireEvent.change(within(dialog()).getByLabelText(label), { target: { value } });
const download = name => JSON.parse(decodeURIComponent(within(dialog()).getByRole('link', { name }).href.split(',')[1]));
const upload = async file => act(async () => {
  const mock = { size: 20, text: async () => JSON.stringify(file) };
  fireEvent.change(within(dialog()).getByLabelText('Файл совместного замера'), { target: { files: [mock] } });
});
const mockSheet = () => {
  let seq = 0;
  return issueCountSheet(station, ['Мята', 'Киви'], () => 'count-1234567' + (++seq), '2027-01-01T10:00:00.000Z');
};
async function open(data = station) {
  localStorage.setItem(key, JSON.stringify(data));
  render(<App />);
  fireEvent.click(await screen.findByRole('button', { name: '2 Остатки' }));
  click(title);
}

beforeEach(() => {
  localStorage.clear();
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
  vi.spyOn(window, 'confirm').mockReturnValue(true);
  vi.stubGlobal('fetch', vi.fn());
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('выдаёт лист, заполняет на пустой точке без изменения её данных и подтверждает ответ один раз на исходной', async () => {
  await open();
  click('Выдать лист замеров');
  fireEvent.click(within(dialog()).getByLabelText('Мята'));
  fireEvent.click(within(dialog()).getByLabelText('Киви'));
  expect(saved()).toEqual(station);
  click('Создать лист · 2');
  const task = download('Скачать лист JSON');
  expect(JSON.stringify(task)).not.toMatch(/Север|Юг|Тест|prices|grams|venue/);
  const owner = saved();
  expect(owner.inv).toEqual(station.inv);
  cleanup();

  const counter = { ...DEFAULTS, profile: { venue: 'Вторая', name: 'Коллега', consent: true } };
  await open(counter);
  click('Заполнить лист коллеги');
  await upload(task);
  input('Осталось г · Мята', '24,01');
  input('Осталось г · Киви', '-1');
  expect(within(dialog()).queryByRole('link')).toBeNull();
  input('Осталось г · Киви', '0');
  fireEvent.keyDown(dialog(), { key: 'Escape' });
  expect(dialog()).toHaveTextContent('Ответ сохранён у вас?');
  click('Продолжить заполнение');
  const result = download('Скачать ответ JSON');
  expect(result.rows.map(row => row.grams)).toEqual(['24,01', '0']);
  expect(saved()).toEqual(counter);
  cleanup();

  await open(owner);
  click('Сверить ответ');
  await upload(result);
  expect(dialog()).toHaveTextContent('Приём в «Север»');
  expect(saved()).toEqual(owner);
  const put = vi.spyOn(Storage.prototype, 'setItem');
  const submit = button('Подтвердить замеры · 2');
  fireEvent.click(submit);
  fireEvent.click(submit);
  expect(put.mock.calls.filter(([name]) => name === key)).toHaveLength(1);
  expect(dialog()).toHaveTextContent('Записано замеров · 2');
  expect(saved().inv).toEqual({ Мята: { start: '100', end: '24.01' }, Киви: { start: '80', end: '0' } });
  expect(saved().prices).toEqual(station.prices);
  const done = saved();
  click('Сверить ответ');
  await upload(result);
  expect(dialog()).toHaveTextContent('уже принят');
  expect(saved()).toEqual(done);
  expect(fetch).not.toHaveBeenCalled();
});

it('защищает ручной замер и принимает по тексту только отмеченные пустые строки', async () => {
  const { sheet, next } = mockSheet();
  await open(next);
  click('Готово');
  fireEvent.change(screen.getByLabelText('Мята: осталось'), { target: { value: '12' } });
  click(title);
  click('Сверить ответ');
  const response = countFile(sheet, ['30', '40']);
  fireEvent.click(within(dialog()).getByText('Вставить текст вместо файла'));
  input('Полученный текст', JSON.stringify(response));
  click('Прочитать текст');
  expect(dialog()).toHaveTextContent('Уже внесён свой замер');
  expect(within(dialog()).getAllByRole('checkbox')).toHaveLength(1);
  fireEvent.click(within(dialog()).getByLabelText('Принять · Киви'));
  expect(button('Подтвердить замеры · 0')).toBeDisabled();
  fireEvent.click(within(dialog()).getByLabelText('Принять · Киви'));
  click('Подтвердить замеры · 1');
  expect(saved().inv.Мята.end).toBe('12');
  expect(saved().inv.Киви.end).toBe('40');
});

it('даёт повторно скачать лист и отозвать его с подтверждением', async () => {
  const { next, sheet } = mockSheet();
  await open(next);
  expect(button('Выдать лист замеров')).toBeDisabled();
  click(/скачать или отозвать/u);
  expect(download('Скачать лист JSON')).toEqual(countFile(sheet));
  click('Отозвать лист');
  expect(saved()).toEqual(next);
  click('Подтвердить отзыв');
  expect(button('Выдать лист замеров')).toBeEnabled();
  click('Сверить ответ');
  await upload(countFile(sheet, ['10', '20']));
  expect(dialog()).toHaveTextContent('Лист отозван');
  expect(saved().inv).toEqual(station.inv);
});

it('при смене заведения и после закрытия периода старый ответ не принимается', async () => {
  const { sheet, next } = mockSheet();
  const response = countFile(sheet, ['10', '20']);
  await open(next);
  click('Готово');
  click('Сменить заведение');
  click('Открыть Юг');
  click('2 Остатки');
  click(title);
  click('Сверить ответ');
  await upload(response);
  expect(dialog()).toHaveTextContent('не выдавался в этом заведении');
  expect(saved().inv).toEqual({});
  click('Готово');
  click('Сменить заведение');
  click('Открыть Север');
  click('2 Остатки');
  fireEvent.change(screen.getByLabelText('Киви: осталось'), { target: { value: '12' } });
  await act(async () => click('Закрыть период и начать новый'));
  expect(window.confirm).toHaveBeenCalledWith(expect.stringContaining('листы совместной инвентаризации станут недействительны'));
  expect(saved().countSheets[0].status).toBe('expired');
  click('2 Остатки');
  click(title);
  click('Сверить ответ');
  await upload(response);
  expect(dialog()).toHaveTextContent('период изменился');
});

it('не записывает ответ поверх другой версии станции на устройстве', async () => {
  const { next, sheet } = mockSheet();
  await open(next);
  click('Сверить ответ');
  await upload(countFile(sheet, ['10', '20']));
  const newer = { ...next, inv: { ...next.inv, Киви: { start: '80', end: '5' } } };
  localStorage.setItem(key, JSON.stringify(newer));
  click('Подтвердить замеры · 2');
  expect(dialog()).toHaveTextContent('На устройстве другая версия');
  expect(saved()).toEqual(newer);
  expect(dialog()).not.toHaveTextContent('Записано замеров');
});

it('при выборе второго файла поздний ответ первого не подменяет проверку', async () => {
  const { next, sheet } = mockSheet();
  await open(next);
  click('Сверить ответ');
  let resolve;
  const slow = { size: 10, text: () => new Promise(done => { resolve = done; }) };
  fireEvent.change(within(dialog()).getByLabelText('Файл совместного замера'), { target: { files: [slow] } });
  await upload(countFile(sheet, ['10', '20']));
  await act(async () => resolve(JSON.stringify(countFile(sheet, ['50', '70']))));
  click('Подтвердить замеры · 2');
  expect(saved().inv.Киви.end).toBe('20');
});
