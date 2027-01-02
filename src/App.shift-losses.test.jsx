// @vitest-environment jsdom
import React from 'react';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import App from './App.jsx';
import { DEFAULTS } from './calc.js';

const key = 'foodcost:station:v3';
const title = 'Потери по сменам';
const station = { ...DEFAULTS, days: '7', venueId: 'north', seenDemo: true,
  profile: { venue: 'Зал', consent: true, name: 'Тест' },
  inv: { Мята: { start: '100', end: '55' }, Корица: { start: '45', end: '29' } },
  prices: { Мята: '10', Корица: '12' },
  menuRecipes: [
    { id: 'm', name: 'Летний', price: '900', parts: [{ key: 'Мята', label: 'Мята', grams: '20' }] },
    { id: 's', name: 'Пряный', price: '260', parts: [{ key: 'Корица', label: 'Корица', grams: '18' }] },
  ],
  menuSales: { m: '2', s: '1' }, factHookahs: '3',
};
const saved = () => JSON.parse(localStorage.getItem(key));
const click = name => fireEvent.click(screen.getByRole('button', { name }));
const dialog = () => screen.getByRole('dialog', { name: title });
const button = name => within(dialog()).getByRole('button', { name });
const press = name => fireEvent.click(button(name));
const input = (label, value) => fireEvent.change(within(dialog()).getByLabelText(label), { target: { value } });
async function open(data = station, start = '2 Остатки') {
  localStorage.setItem(key, JSON.stringify(data));
  render(<App />);
  fireEvent.click(await screen.findByRole('button', { name: start }));
  click(title);
  await within(dialog()).findByText('Позиции');
}
function draft() {
  press('Внести потери · Мята');
  input('День периода', '2');
  input('№ смены за день', '1');
  input('Потери за смену, г', '3,5');
}
function confirm() {
  press('Проверить запись');
  press('Подтвердить потери');
}
beforeEach(() => {
  localStorage.clear();
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
  vi.spyOn(window, 'confirm').mockReturnValue(true);
  vi.stubGlobal('fetch', vi.fn());
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

it('защищает ввод, проверяет лимиты, подтверждает один раз и отменяет без записи в остатки', async () => {
  await open();
  const clean = saved();
  expect(dialog()).toHaveTextContent('Нет записей');
  draft();
  input('Потери за смену, г', '45,01');
  expect(button('Проверить запись')).toBeDisabled();
  input('Потери за смену, г', '3,50');
  fireEvent.keyDown(dialog(), { key: 'Escape' });
  expect(dialog()).toHaveTextContent('Завершить без записи?');
  press('Продолжить ввод');
  press('Проверить запись');
  expect(saved()).toEqual(clean);
  const submit = button('Подтвердить потери');
  fireEvent.click(submit);
  fireEvent.click(submit);
  expect(saved().shiftLosses.entries).toHaveLength(1);
  expect(saved().inv).toEqual(clean.inv);
  expect(dialog()).toHaveTextContent('3,5 г · 35,00 ₽');
  press('Выручка');
  expect(dialog()).toHaveTextContent('2 060,00 ₽');
  expect(dialog()).toHaveTextContent('Не объяснено-9,00 ₽');
  expect(dialog()).toHaveTextContent('1 224,50 ₽');
  press('Отменить последнее изменение');
  expect(saved()).toEqual(clean);
  expect(fetch).not.toHaveBeenCalled();
});

it('после закрытия сохраняет разбор в истории и возвращает записи с ценами и замерами при возврате периода', async () => {
  await open();
  draft();
  confirm();
  const active = saved();
  press('Готово');
  await act(async () => click('Закрыть период и начать новый'));
  expect(saved().shiftLosses).toBeNull();
  expect(saved().history[0].soldMenu.afterCount).toBe(1224.5);
  expect(saved().history[0].losses.book).toEqual(active.shiftLosses);
  click(title);
  expect(dialog()).toHaveTextContent('Нет записей');
  input('Период для потерь', '0');
  expect(dialog()).toHaveTextContent('Закрытый период');
  expect(dialog()).toHaveTextContent('3,5 г · 35,00 ₽');
  expect(within(dialog()).queryByText('Внести потери')).toBeNull();
  press('Выручка');
  expect(dialog()).toHaveTextContent('1 224,50 ₽');
  press('Готово');
  await act(async () => click('Вернуть последний период'));
  for (const field of ['shiftLosses', 'history', 'inv', 'prices', 'menuSales']) {
    expect(saved()[field]).toEqual(active[field]);
  }
});

it('показывает смены только в своей точке, различает ноль и удаление, не заменяет значение при дубле', async () => {
  await open({ ...station, venueArchives: [{ id: 'b', name: 'Парк', data: station }] }, '4 Отчёт');
  draft();
  confirm();
  const first = saved();
  draft();
  expect(button('Проверить запись')).toBeDisabled();
  press('Отменить ввод');
  expect(saved()).toEqual(first);
  press('Готово');
  click('Сменить заведение');
  click('Открыть Парк');
  click(title);
  expect(dialog()).toHaveTextContent('Нет записей');
  press('Готово');
  click('Сменить заведение');
  click('Открыть Зал');
  click(title);
  press('Смены');
  press(/Исправить · Мята/);
  input('Потери за смену, г', '0');
  confirm();
  expect(dialog()).toHaveTextContent('0 г · 0,00 ₽');
  expect(saved().shiftLosses.entries[0].grams).toBe(0);
  press(/Удалить · Мята/);
  press('Подтвердить удаление');
  expect(dialog()).toHaveTextContent('Нет записей');
  expect(saved().shiftLosses).toBeNull();
  press('Отменить последнее изменение');
  expect(saved().shiftLosses.entries[0].grams).toBe(0);
  expect(saved().inv).toEqual(station.inv);
});

it('не сохраняет поверх чужой версии на устройстве', async () => {
  await open();
  draft();
  const updated = { ...station, factHookahs: '4' };
  localStorage.setItem(key, JSON.stringify(updated));
  confirm();
  expect(saved()).toEqual(updated);
  expect(dialog()).toHaveTextContent('другая версия');
});
