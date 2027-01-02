// @vitest-environment jsdom
import React from 'react';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { afterEach, expect, it, vi } from 'vitest';
import App from './App.jsx';
import { DEFAULTS, receiptFlavor } from './calc.js';
import { LEGACY_KEY } from './storage.js';

const part = (brand, name, grams) => ({ key: receiptFlavor({ brand, name }).key, grams, label: brand + ' · ' + name });
const x = part('Лес · Свежая', 'Мята', '4.5');
const y = part('Сад', 'Груша', '3');
const z = part('Поле', 'Лайм', '12.5');
const u = part('Юг', 'Мята', '5');
const breeze = { id: 'breeze', name: 'Бриз', parts: [x, y, z] };
const lime = { id: 'lime', name: 'Лайм', parts: [{ ...z, grams: '15' }] };
const night = { id: 'night', name: 'Вечер', parts: [{ ...x, grams: '9' }, { ...y, grams: '6' }, u] };
const station = { ...DEFAULTS, profile: { venue: 'Зал', phone: '67890', name: 'Мастер', consent: true }, seenDemo: true,
  inv: { [x.key]: { start: '100', end: '18' }, [y.key]: { start: '100', end: '12' },
    [z.key]: { start: '100', end: '60' }, [u.key]: { start: '100', end: '' } },
  prices: { [x.key]: '5,01', [y.key]: '4,99', [z.key]: '8,10' }, menuRecipes: [breeze, lime, night],
  menuSales: { breeze: '1' }, factHookahs: '1',
  venueArchives: [{ id: 'park', name: 'Парк', data: { ...DEFAULTS, seenDemo: true, menuRecipes: [breeze, lime],
    inv: { [x.key]: { start: '1000', end: '999' }, [y.key]: { start: '1000', end: '999' }, [z.key]: { start: '1000', end: '999' } } } }] };
const guest = [['Мята', 'Лес', 'Свежая', 90], ['Груша', 'Сад', '', 60], ['Лайм', 'Поле', '', 50]];
const click = name => fireEvent.click(screen.getByRole('button', { name }));
const change = (name, value) => fireEvent.change(screen.getByLabelText(name), { target: { value } });
const open = 'Сколько чаш получится';
const saved = () => JSON.parse(localStorage.getItem(LEGACY_KEY));
const queue = () => screen.getByRole('region', { name: 'Очередь приготовления' });
const status = () => within(queue()).getByRole('status', { name: 'Чаши по приоритету' });
const names = () => within(queue()).getAllByRole('article').map(el => el.getAttribute('aria-label'));
const csv = () => decodeURIComponent(within(queue()).getByRole('link', { name: 'Скачать очередь CSV' }).href);
const initial = ['Гостевая чаша 1', 'Меню · Бриз', 'Меню · Лайм'];

async function boot(data = station, incoming = true) {
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
  vi.spyOn(window, 'confirm').mockReturnValue(true);
  vi.stubGlobal('fetch', vi.fn());
  localStorage.setItem(LEGACY_KEY, JSON.stringify(data));
  if (incoming) window.history.replaceState(null, '', '/?startapp=cost1_' + Buffer.from(JSON.stringify(guest)).toString('base64url'));
  render(<App/>);
  await screen.findByRole('button', { name: incoming ? 'Добавить в план смены' : 'Собрать план смены' });
}
async function prepare() {
  change('Количество чаш для сверки', '2');
  click('Добавить в план смены');
  await screen.findByRole('button', { name: 'Добавить из меню' });
  click('Добавить из меню');
  click('Добавить в план · Бриз');
  change('Чаш · Меню · Бриз', '4');
  click('Добавить из меню');
  click('Добавить в план · Лайм');
}
afterEach(() => {
  cleanup(); localStorage.clear(); sessionStorage.clear(); window.history.replaceState(null, '', '/');
  vi.restoreAllMocks(); vi.unstubAllGlobals();
});

it('даёт собрать очередь по считываемой карточке и меню, проверить расход и вернуть исходное распределение', async () => {
  await boot();
  const write = vi.spyOn(Storage.prototype, 'setItem');
  await prepare();
  const full = screen.getByRole('link', { name: 'Скачать лист CSV' }).href;
  click(open);
  expect(names()).toEqual(initial);
  expect(status()).toHaveTextContent('Хватит на 3 из 7');
  expect(status()).toHaveTextContent('55 г · 546,06 ₽');
  expect(status()).toHaveTextContent('Не хватит · 4');
  const short = within(queue()).getByRole('article', { name: 'Меню · Бриз' });
  expect(short).toHaveTextContent('Для следующей чаши не хватает');
  expect(within(short).getByText('Лес · Свежая · Мята', { selector: 'span' }).parentElement).toHaveTextContent('4,5 г');
  expect(within(short).getByText('Сад · Груша', { selector: 'span' }).parentElement).toHaveTextContent('3 г');
  const before = csv();
  click('Выше · Меню · Бриз');
  expect(names()).toEqual([initial[1], initial[0], initial[2]]);
  expect(short).toHaveFocus();
  expect(status()).toHaveTextContent('Хватит на 4 из 7');
  expect(status()).toHaveTextContent('+1 шт.');
  expect(status()).toHaveTextContent('80 г · 813,06 ₽');
  expect(csv()).toContain('1;Меню · Бриз;4;4;0;0;');
  expect(csv()).not.toMatch(/Зал|Парк|67890|cost1_|₽/);
  click('В начало · Меню · Лайм');
  expect(status()).toHaveTextContent('75 г · 795,80 ₽');
  fireEvent.click(within(short).getByText('Раскладка по ароматам'));
  expect(short).toHaveTextContent('Поле · Лайм');
  expect(short).toHaveTextContent('3 × 12,5 г = 37,5 г');
  expect(short).toHaveTextContent('На предыдущие чаши · 15 г из 60 г');
  expect(short).toHaveTextContent('Перед рецептом · 45 г');
  expect(short).toHaveTextContent('Останется · 7,5 г');
  click('← К плану');
  expect(screen.getByLabelText('Чаш · Меню · Бриз')).toHaveValue('4');
  expect(screen.getByRole('link', { name: 'Скачать лист CSV' }).href).toBe(full);
  click('Готово');
  click('Продолжить план смены');
  await screen.findByRole('button', { name: open });
  click(open);
  expect(names()).toEqual([initial[2], initial[1], initial[0]]);
  click('Вернуть порядок добавления');
  expect(names()).toEqual(initial);
  expect(csv()).toBe(before);
  expect(saved()).toEqual(station);
  expect(write).not.toHaveBeenCalled();
  expect(fetch).not.toHaveBeenCalled();
});

it('оставляет общий ингредиент более раннему рецепту до замера, обновляет оценку без изменения других данных', async () => {
  await boot();
  await prepare();
  click('Добавить из меню');
  click('Добавить в план · Вечер');
  click(open);
  click('В начало · Меню · Вечер');
  expect(status()).toHaveTextContent('Подтверждено 2 из 8');
  expect(status()).toHaveTextContent('Уточнить · 4');
  expect(queue()).toHaveTextContent('Мята · зависит от «Меню · Вечер»');
  expect(csv()).toContain('1;Меню · Вечер;1;0;1;0;;');
  click('К замеру · Юг · Мята');
  expect(screen.getByLabelText('Мята · Юг: осталось')).toHaveFocus();
  expect(saved()).toEqual(station);
  change('Мята · Юг: осталось', '0');
  click('Вернуться к плану смены');
  await screen.findByRole('button', { name: open });
  click(open);
  expect(names()[0]).toBe('Меню · Вечер');
  expect(status()).toHaveTextContent('Хватит на 3 из 8');
  expect(status()).toHaveTextContent('546,06 ₽');
  const nightRow = within(queue()).getByRole('article', { name: 'Меню · Вечер' });
  expect(nightRow).toHaveTextContent('Для следующей чаши не хватает');
  expect(within(nightRow).getByText('Юг · Мята', { selector: 'span' }).parentElement).toHaveTextContent('5 г');
  expect(status()).not.toHaveTextContent('Уточнить');
  const after = saved();
  expect(after.inv[u.key].end).toBe('0');
  for (const field of ['venueArchives', 'prices', 'menuSales', 'factHookahs', 'history']) expect(after[field]).toEqual(station[field]);
  expect(after.inv[x.key]).toEqual(station.inv[x.key]);
});

it('ввод, переход между двумя точками и возврат не переносят приоритеты по совпадающим кодам', async () => {
  await boot();
  await prepare();
  click(open);
  click('Ниже · Гостевая чаша 1');
  click('← К плану');
  change('Чаш · Меню · Бриз', '0');
  expect(screen.queryByRole('button', { name: open })).toBeNull();
  expect(screen.queryByRole('link')).toBeNull();
  change('Чаш · Меню · Бриз', '2');
  click(open);
  expect(names()[0]).toBe(initial[1]);
  expect(status()).toHaveTextContent('Хватит на 4 из 5');
  click('Готово');
  click('Сменить заведение');
  await act(async () => click('Открыть Парк'));
  expect(screen.queryByRole('button', { name: 'Продолжить план смены' })).toBeNull();
  click('Собрать план смены');
  await screen.findByRole('button', { name: 'Добавить в план · Лайм' });
  click('Добавить в план · Лайм');
  click('Добавить из меню');
  click('Добавить в план · Бриз');
  click(open);
  expect(names()).toEqual([initial[2], initial[1]]);
  expect(status()).toHaveTextContent('Хватит на 2 из 2');
  expect(screen.getByRole('button', { name: 'Вернуть порядок добавления' })).toBeDisabled();
});

it('перемещает рецепт через границу восьми карточек, оставляет действие в фокусе', async () => {
  const menuRecipes = Array.from({ length: 10 }, (_, i) => ({ ...breeze, id: 'r' + i, name: 'Чаша ' + (i + 1) }));
  await boot({ ...station, menuRecipes }, false);
  click('Собрать план смены');
  await screen.findByRole('button', { name: 'Добавить в план · Чаша 1' });
  for (let i = 1; i <= 10; i++) {
    if (i > 1) click('Добавить из меню');
    click('Добавить в план · Чаша ' + i);
  }
  click(open);
  expect(names()).toHaveLength(8);
  click('Ниже · Меню · Чаша 8');
  expect(names()[8]).toBe('Меню · Чаша 8');
  expect(screen.getByRole('article', { name: 'Меню · Чаша 8' })).toHaveFocus();
  click('В начало · Меню · Чаша 10');
  expect(names()[0]).toBe('Меню · Чаша 10');
  expect(status()).toHaveTextContent('Хватит на 4 из 10');
});

it.each(['ранг', 'файл'])('при изменении локальной копии останавливает действие «%s»', async action => {
  await boot();
  await prepare();
  click(open);
  const updated = { ...station, days: '9' };
  localStorage.setItem(LEGACY_KEY, JSON.stringify(updated));
  if (action === 'файл') expect(fireEvent.click(within(queue()).getByRole('link'))).toBe(false);
  else click('Выше · Меню · Бриз');
  expect(screen.getByRole('alert')).toHaveTextContent('Обновите станцию');
  expect(screen.queryByRole('region', { name: 'Очередь приготовления' })).toBeNull();
  expect(saved()).toEqual(updated);
});
