// @vitest-environment jsdom
import React from 'react';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { afterEach, expect, it, vi } from 'vitest';
import App from './App.jsx';
import { DEFAULTS, receiptFlavor } from './calc.js';
import { LEGACY_KEY } from './storage.js';

const key = brand => receiptFlavor({ name: 'Мята', brand }).key;
const mint = { key: key('Лес · Свежая'), grams: '8.3', label: 'Лес · Свежая · Мята' };
const other = { key: key('Юг'), grams: '12', label: 'Юг · Мята' };
const pear = { key: 'Груша', label: 'Груша', grams: '11.7' };
const spring = { id: 'spring', name: 'Весна', parts: [mint, pear], price: '750' };
const station = { ...DEFAULTS, profile: { venue: 'Зал', phone: '67890', name: 'Мастер', consent: true }, seenDemo: true,
  inv: { [mint.key]: { start: '100', end: '24,9' }, Лайм: { start: '100', end: '40' },
    Груша: { start: '100', end: '35' }, [other.key]: { start: '100', end: '' } },
  prices: { [mint.key]: '5,01', Лайм: '8.10', Груша: '4,99', [other.key]: '22' },
  menuRecipes: [spring, { id: 'ice', name: 'Лёд', parts: [other] }], mixQuote: [pear],
  menuSales: { spring: '6' }, factHookahs: '6',
  venueArchives: [{ id: 'club', name: 'Парк', data: { ...DEFAULTS, seenDemo: true,
    inv: { [mint.key]: { start: '1000', end: '999' } }, prices: { [mint.key]: '7' },
    menuRecipes: [{ ...spring, name: 'Другая чаша', parts: [mint] }] } }] };
const saved = () => JSON.parse(localStorage.getItem(LEGACY_KEY));
const click = name => fireEvent.click(screen.getByRole('button', { name }));
const change = (name, value) => fireEvent.change(screen.getByLabelText(name), { target: { value } });
const open = async name => {
  click(name);
  return within(await screen.findByRole('dialog', { name: 'План смены' })).findByRole('region', { name: 'Подготовка смены' });
};
const add = 'Добавить в план смены';
const guest = [['Мята', 'Лес', 'Свежая', 83], ['Лайм', '', '', 135]];
async function boot(data = station, incoming = null) {
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
  vi.spyOn(window, 'confirm').mockReturnValue(true);
  vi.stubGlobal('fetch', vi.fn());
  localStorage.setItem(LEGACY_KEY, JSON.stringify(data));
  if (incoming) {
    const code = Buffer.from(JSON.stringify(incoming)).toString('base64url');
    window.history.replaceState(null, '', '/?startapp=cost1_' + code);
  }
  render(<App/>);
  await screen.findByRole('button', { name: incoming ? add : 'Себестоимость микса' });
}
afterEach(() => {
  cleanup(); localStorage.clear(); sessionStorage.clear(); window.history.replaceState(null, '', '/');
  vi.restoreAllMocks(); vi.unstubAllGlobals();
});

it('добавляет гостевой рецепт без замены микса, разделяет один запас и предлагает исправление без записи', async () => {
  await boot(station, guest);
  const write = vi.spyOn(Storage.prototype, 'setItem');
  change('Количество чаш для сверки', '2');
  const dialog = await open(add);
  expect(dialog).toHaveTextContent('Чаш · 2');
  click('Добавить из меню');
  click('Добавить в план · Весна');
  click('Больше · Меню · Весна');
  expect(dialog).toHaveTextContent('Не хватает 8,3 г');
  expect(dialog).toHaveTextContent('759,80 ₽');
  click('Полка · 3');
  expect(dialog).toHaveTextContent('Гостевая чаша 1 · 2 × 8,3 г = 16,6 г');
  expect(dialog).toHaveTextContent('Меню · Весна · 2 × 8,3 г = 16,6 г');
  const csv = decodeURIComponent(within(dialog).getByRole('link').getAttribute('href'));
  expect(csv).toContain('Мята;Лес · Свежая;33,2;24,9;8,3;');
  expect(csv).not.toMatch(/Зал|Парк|Юг|67890|cost1_/);
  click('Рецепты · 2');
  change('Чаш · Меню · Весна', '2,5');
  expect(within(dialog).getByRole('alert')).toHaveTextContent('целое число');
  expect(within(dialog).queryByRole('link')).toBeNull();
  expect(dialog).not.toHaveTextContent('759,80 ₽');
  change('Чаш · Меню · Весна', '2');
  click('Снизить до 1 · Меню · Весна');
  expect(dialog).toHaveTextContent('По замерам хватает');
  expect(dialog).toHaveTextContent('595,33 ₽');
  click('Готово');
  expect(screen.getByLabelText('Количество чаш для сверки')).toHaveValue('2');
  expect(await open(add)).toHaveTextContent('уже в плане');
  expect(screen.getByLabelText('Чаш · Гостевая чаша 1')).toHaveValue('2');
  click('Готово');
  click('Отменить вставку');
  expect(await open('В план смены с этим миксом')).toHaveTextContent('Микс 2');
  expect(saved()).toEqual(station);
  expect(write).not.toHaveBeenCalled();
  expect(fetch).not.toHaveBeenCalled();
});

it('запрещает неподтверждённую линейку, дубли и неверное число, сохраняя обычную вставку без записи', async () => {
  await boot(station, [['Мята', 'Лес · Свежая', 'Неизвестная', 83]]);
  const action = () => screen.getByRole('button', { name: add });
  expect(action()).toBeDisabled();
  expect(screen.getByText(/с подтверждённой линейкой/)).toBeVisible();
  expect(screen.getByRole('button', { name: 'Заменить состав' })).toBeEnabled();
  change('Рецепт в граммах', 'Общий вес 20 г\nЛайм — 10 г\nЛайм — 10 г');
  expect(action()).toBeDisabled();
  change('Рецепт в граммах', 'Общий вес 20 г\nЛайм — 20 г');
  change('Количество чаш для сверки', '1e1');
  expect(action()).toBeDisabled();
  expect(saved()).toEqual(station);
});

it('возвращает план после перехода к пропущенному замеру и не трогает другую линейку', async () => {
  await boot();
  click('Меню чаш · 2');
  click('Открыть чашу Лёд');
  const plan = await open('В план смены');
  expect(plan).toHaveTextContent('Запас не подтверждён');
  click('Полка · 1');
  expect(plan).toHaveTextContent('Нет замера остатка.');
  click('К замеру · Юг · Мята');
  expect(screen.getByLabelText('Мята · Юг: осталось')).toHaveFocus();
  expect(saved()).toEqual(station);
  change('Мята · Юг: осталось', '12');
  const after = await open('Вернуться к плану смены');
  expect(after).toHaveTextContent('По замерам хватает');
  expect(after).toHaveTextContent('Чаш · 1');
  expect(saved().inv[mint.key]).toEqual(station.inv[mint.key]);
  expect(saved().inv[other.key].end).toBe('12');
  for (const field of ['venueArchives', 'prices', 'menuRecipes', 'menuSales', 'factHookahs', 'history', 'mixQuote'])
    expect(saved()[field]).toEqual(station[field]);
});

it('ищет позиции после первой страницы, даёт удалить всё и не возвращает план при перезагрузке', async () => {
  const menuRecipes = Array.from({ length: 10 }, (_, n) => ({ ...spring, id: 's' + n, name: 'Тест ' + n }));
  const data = { ...station, menuRecipes: [...menuRecipes, station.menuRecipes[1]] };
  await boot(data);
  const plan = await open('Собрать план смены');
  change('Поиск чаши в меню', 'лед');
  click('Добавить в план · Лёд');
  expect(plan).toHaveTextContent('Чаш · 1');
  click('Убрать из плана · Меню · Лёд');
  expect(within(plan).queryByRole('link')).toBeNull();
  click('Добавить в план · Тест 0');
  fireEvent.keyDown(plan, { key: 'Escape' });
  expect(screen.getByRole('button', { name: 'Продолжить план смены' })).toBeVisible();
  expect(saved()).toEqual(data);
  cleanup(); render(<App/>);
  expect(await screen.findByRole('button', { name: 'Собрать план смены' })).toBeVisible();
  expect(screen.queryByRole('button', { name: 'Продолжить план смены' })).toBeNull();
});

it('предупреждает о смене заведения и при переходе отделяет совпадающие коды меню', async () => {
  await boot(station, guest);
  await open(add);
  click('Готово');
  click('Сменить заведение');
  window.confirm.mockReturnValueOnce(false);
  await act(async () => click('Открыть Парк'));
  expect(window.confirm).toHaveBeenLastCalledWith(expect.stringContaining('плана смены'));
  click('Готово');
  expect(await open('Продолжить план смены')).toHaveTextContent('Гостевая чаша 1');
  click('Готово');
  click('Сменить заведение');
  await act(async () => click('Открыть Парк'));
  const plan = await open('Собрать план смены');
  expect(plan).not.toHaveTextContent('Гостевая чаша');
  expect(plan).not.toHaveTextContent('Весна');
  click('Добавить в план · Другая чаша');
  expect(plan).toHaveTextContent('Парк');
  expect(plan).toHaveTextContent('Чаш · 1');
  expect(saved().venueArchives[0].data.menuSales).toEqual(station.menuSales);
});

it('не экспортирует устаревшие остатки даже до уведомления из соседнего окна', async () => {
  await boot(station, guest);
  const plan = await open(add);
  const link = within(plan).getByRole('link');
  const updated = { ...station, days: '17' };
  localStorage.setItem(LEGACY_KEY, JSON.stringify(updated));
  expect(fireEvent.click(link)).toBe(false);
  expect(screen.getByRole('alert')).toHaveTextContent('Обновите станцию');
  expect(screen.queryByRole('link', { name: 'Скачать лист CSV' })).toBeNull();
  expect(saved()).toEqual(updated);
});

it('при отмене закрытия хранит черновик, после закрытия и возврата восстанавливает только факты', async () => {
  await boot();
  await open('Собрать план смены');
  click('Добавить в план · Весна');
  change('Чаш · Меню · Весна', '8');
  click('Готово');
  click('2 Остатки');
  window.confirm.mockReturnValueOnce(false);
  await act(async () => click('Закрыть период и начать новый'));
  expect(window.confirm).toHaveBeenLastCalledWith(expect.stringContaining('плана смены'));
  expect(await open('Вернуться к плану смены')).toHaveTextContent('Чаш · 8');
  click('Готово');
  expect(saved()).toEqual(station);
  await act(async () => click('Закрыть период и начать новый'));
  expect(saved().history[0].factHookahs).toBe(6);
  expect(saved().periodUndo.before.menuSales).toEqual({ spring: '6' });
  await act(async () => click('Вернуть последний период'));
  expect(saved().inv).toEqual(station.inv);
  expect(saved().menuSales).toEqual(station.menuSales);
  click('3 Расчёт');
  expect(screen.queryByRole('button', { name: 'Продолжить план смены' })).toBeNull();
  const reset = await open('Собрать план смены');
  expect(reset).not.toHaveTextContent('Чаш · 8');
  expect(within(reset).queryByRole('link')).toBeNull();
});
