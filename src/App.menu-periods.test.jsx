// @vitest-environment jsdom
import React from 'react';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { afterEach, expect, it, vi } from 'vitest';
import App from './App.jsx';
import { DEFAULTS } from './calc.js';

const key = 'foodcost:station:v3';
const prior = { id: 'one', closedAt: '2025-01-15', days: 7, preliminary: false, salesRecorded: true,
  factHookahs: 2, soldMenu: { revenue: 1800, cost: 529, remaining: 1271, foodCost: 29.39 },
  menuBasis: { version: 1, venue: 'north', extras: 64.5,
    rows: [{ id: 'm', count: 2, price: 90000, cost: 52900, parts: [['Мята', 20, 10]] }] } };
const older = { ...prior, id: 'old', closedAt: '2025-01-08', menuBasis: undefined };
const station = { ...DEFAULTS, profile: { venue: 'Север', consent: true, name: 'Управляющий' },
  seenDemo: true, venueId: 'north', history: [prior, older], days: '7',
  inv: { Мята: { start: '100', end: '46' } }, prices: { Мята: '11' },
  menuRecipes: [{ id: 'm', name: 'Летний', price: '950', parts: [{ key: 'Мята', label: 'Мята', grams: '18' }] }],
  menuSales: { m: '3' }, factHookahs: '3' };
const click = name => fireEvent.click(screen.getByRole('button', { name }));
const saved = () => JSON.parse(localStorage.getItem(key));
const panel = () => within(screen.getByRole('dialog', { name: 'Продажи по периодам' }));
async function boot(data = station) {
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
  vi.spyOn(window, 'confirm').mockReturnValue(true);
  vi.stubGlobal('fetch', vi.fn());
  localStorage.setItem(key, JSON.stringify(data));
  render(<App/>);
  await screen.findByRole('button', { name: '4 Отчёт' });
}
afterEach(() => {
  cleanup(); localStorage.clear(); vi.restoreAllMocks(); vi.unstubAllGlobals();
});

it('сверяет реальное закрытие, переключает периоды без записи и полностью возвращает прежнюю историю', async () => {
  await boot();
  const original = saved();
  click('2 Остатки');
  await act(async () => click('Закрыть период и начать новый'));
  const closed = saved();
  expect(closed.history).toHaveLength(3);
  expect(closed.history[0].menuBasis.rows).toEqual([
    { id: 'm', count: 3, price: 95000, cost: 78750, parts: [['Мята', 18, 11]] }]);
  expect(JSON.stringify(closed.history[0])).not.toMatch(/Летний|Управляющий/);
  expect(closed.history[0].soldMenu.remaining).toBe(2062.5);
  click('Сравнить продажи меню');
  await panel().findByText(/^(Север|Юг)$/);
  expect(panel().getByRole('status')).toHaveTextContent('+791,50 ₽');
  expect(panel().getByRole('status')).toHaveTextContent('Число продаж+635,50 ₽');
  expect(panel().getByRole('status')).toHaveTextContent('Себестоимость-54,00 ₽');
  fireEvent.click(panel().getByText('Летний'));
  expect(panel().getByText('Было · 2 шт.')).toBeVisible();
  expect(panel().getByText('Стало · 3 шт.')).toBeVisible();
  expect(decodeURIComponent(panel().getByRole('link').href)).toContain('Летний;');
  fireEvent.change(panel().getByLabelText('Первое закрытие'), { target: { value: '2' } });
  expect(panel().getByText(/нет строк по рецептам/)).toBeVisible();
  expect(panel().queryByRole('link')).toBeNull();
  expect(panel().queryByText('Летний')).toBeNull();
  click('Готово');
  expect(saved()).toEqual(closed);
  await act(async () => click('Вернуть последний период'));
  expect(saved().history).toEqual(original.history);
  expect(saved().menuSales).toEqual(original.menuSales);
  expect(saved().inv).toEqual(original.inv);
  expect(fetch).not.toHaveBeenCalled();
});

it('при смене точки не использует рецепты и историю соседней точки, даже с тем же ID', async () => {
  const other = { ...station, history: [prior], menuRecipes: [{ ...station.menuRecipes[0], name: 'Закрытое меню' }] };
  await boot({ ...station, venueArchives: [{ id: 'south', name: 'Юг', data: other }] });
  click('4 Отчёт');
  click('Сравнить продажи меню');
  await panel().findByText(/^(Север|Юг)$/);
  expect(panel().getByText('Север')).toBeVisible();
  expect(panel().queryByText('Закрытое меню')).toBeNull();
  click('Готово');
  click('Сменить заведение');
  click('Открыть Юг');
  click('Сравнить продажи меню');
  await panel().findByText(/^(Север|Юг)$/);
  expect(panel().getByText('Юг')).toBeVisible();
  expect(panel().getByText(/Сейчас закрыто · 1/)).toBeVisible();
  expect(panel().queryByRole('link')).toBeNull();
  expect(fetch).not.toHaveBeenCalled();
});
