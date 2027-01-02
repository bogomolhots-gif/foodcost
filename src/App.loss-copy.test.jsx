// @vitest-environment jsdom
import React from 'react';
import { webcrypto } from 'node:crypto';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import App from './App.jsx';
import { DEFAULTS } from './calc.js';
import { changeLoss } from './shift-losses.js';
import { makeLossCopy } from './loss-copy.js';

const key = 'foodcost:station:v3';
const title = 'Потери по сменам';
const station = { ...DEFAULTS, days: '7', venueId: 'north', seenDemo: true,
  profile: { venue: 'Зал', consent: true, name: 'Тест' },
  inv: { Мята: { start: '100', end: '55' }, Корица: { start: '45', end: '29' } },
  prices: { Мята: '10', Корица: '12' }, history: [{ id: 'old', closedAt: '2026-12-30' }],
  venueArchives: [{ id: 'park', name: 'Парк', data: DEFAULTS }] };
const filled = changeLoss(changeLoss(station,
  { day: '1', shift: '1', grams: '3,5', key: 'Мята' }).next,
{ day: '2', shift: '1', grams: '0', key: 'Корица' }).next;
const saved = () => JSON.parse(localStorage.getItem(key));
const dialog = () => screen.getByRole('dialog', { name: title });
const button = name => within(dialog()).getByRole('button', { name });
const click = name => fireEvent.click(button(name));
const input = name => within(dialog()).getByLabelText(name);
const checkbox = () => within(dialog()).getByRole('checkbox', { name: /Подтверждаю/ });
const upload = async file => act(async () => fireEvent.change(input('Файл ведомости потерь'),
  { target: { files: [typeof file === 'string' ? { size: file.length, text: async () => file } : file] } }));
const submit = 'Восстановить записи · 2';
const preview = () => within(dialog()).findByRole('button', { name: submit });

async function open(data = station) {
  localStorage.setItem(key, JSON.stringify(data));
  render(<App />);
  fireEvent.click(await screen.findByRole('button', { name: '2 Остатки' }));
  fireEvent.click(screen.getByRole('button', { name: title }));
  await within(dialog()).findByText('Позиции');
}
beforeEach(() => {
  localStorage.clear();
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
  vi.stubGlobal('crypto', webcrypto);
  vi.stubGlobal('fetch', vi.fn());
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

it('показывает предупреждение до первой записи, закрытый период нельзя заменить', async () => {
  await open();
  expect(dialog()).toHaveTextContent('обновите старые окна');
  click('Внести потери · Мята');
  expect(dialog()).toHaveTextContent('обновите старые окна');
  click('Отменить ввод');
  fireEvent.change(input('Период для потерь'), { target: { value: '0' } });
  expect(within(dialog()).queryByText('Восстановить ведомость')).toBeNull();
  expect(saved()).toEqual(station);
});

it('выдаёт только явный файл и возвращает пропавшую ведомость после проверки нулей без второго списания', async () => {
  await open(filled);
  expect(within(dialog()).queryByText('Восстановить ведомость')).toBeNull();
  const put = vi.spyOn(Storage.prototype, 'setItem');
  click('Сохранить ведомость');
  const link = await within(dialog()).findByRole('link', { name: 'Скачать ведомость JSON' });
  const file = decodeURIComponent(link.href.split(',')[1]);
  expect(file).toBe(input('Текст ведомости для сохранения').value);
  expect(file).not.toMatch(/Мята|Корица|Парк|Зал|Тест|north/);
  expect(put).not.toHaveBeenCalled();
  cleanup();
  await open();
  click('Восстановить ведомость');
  await upload(file);
  expect(await preview()).toBeDisabled();
  expect(dialog()).toHaveTextContent('День 2 · смена 10 г');
  expect(saved()).toEqual(station);
  fireEvent.click(checkbox());
  put.mockClear();
  const apply = button(submit);
  fireEvent.click(apply);
  fireEvent.click(apply);
  await within(dialog()).findByText(/Ведомость восстановлена/);
  expect(put.mock.calls.filter(([name]) => name === key)).toHaveLength(1);
  expect(saved()).toEqual(filled);
  expect(within(dialog()).queryByText('Восстановить ведомость')).toBeNull();
  click('Отменить последнее изменение');
  expect(saved()).toEqual(station);
  expect(fetch).not.toHaveBeenCalled();
});

it('смена текста аннулирует согласие, выход защищён, файл другой точки отклоняется', async () => {
  await open();
  const { text } = await makeLossCopy(filled);
  click('Восстановить ведомость');
  fireEvent.click(within(dialog()).getByText('Вставить текст копии'));
  const field = input('Текст копии ведомости');
  const type = value => fireEvent.change(field, { target: { value } });
  type(text);
  click('Проверить копию');
  await preview();
  fireEvent.click(checkbox());
  expect(button(submit)).toBeEnabled();
  type('no');
  expect(within(dialog()).queryByRole('checkbox')).toBeNull();
  fireEvent.keyDown(dialog(), { key: 'Escape' });
  expect(dialog()).toHaveTextContent('Завершить без записи?');
  click('Продолжить ввод');
  type(text);
  click('Проверить копию');
  expect(await preview()).toBeDisabled();
  const another = { ...filled, profile: { ...filled.profile, venue: 'Соседняя' } };
  await upload((await makeLossCopy(another)).text);
  await within(dialog()).findByText(/Копия не совпадает/);
  expect(within(dialog()).queryByRole('checkbox')).toBeNull();
  expect(saved()).toEqual(station);
});

it('не возвращает старый результат после ошибки чтения нового файла или закрытия формы', async () => {
  await open();
  const { text } = await makeLossCopy(filled);
  click('Восстановить ведомость');
  let release;
  await upload({ size: 256, text: () => new Promise(resolve => { release = resolve; }) });
  await upload({ size: 128, text: async () => { throw Error('read'); } });
  expect(dialog()).toHaveTextContent('Не удалось прочитать файл');
  await act(async () => release(text));
  expect(within(dialog()).queryByRole('checkbox')).toBeNull();
  await upload(text);
  await preview();
  fireEvent.click(checkbox());
  await upload({ size: 600 * 1024 });
  expect(dialog()).toHaveTextContent('превышает 512 КБ');
  expect(within(dialog()).queryByRole('checkbox')).toBeNull();
  click('К потерям');
  expect(saved()).toEqual(station);
});

it('после проверки смена данных в другой вкладке блокирует подтверждение', async () => {
  await open();
  click('Восстановить ведомость');
  await upload((await makeLossCopy(filled)).text);
  await preview();
  fireEvent.click(checkbox());
  const changed = { ...station, factHookahs: '11' };
  localStorage.setItem(key, JSON.stringify(changed));
  click(submit);
  await within(dialog()).findByText(/другая версия/);
  expect(saved()).toEqual(changed);
  expect(within(dialog()).queryByText(/Ведомость восстановлена/)).toBeNull();
});
