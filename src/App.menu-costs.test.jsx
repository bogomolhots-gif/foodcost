// @vitest-environment jsdom
import React from 'react';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { afterEach, expect, it, vi } from 'vitest';
import App from './App.jsx';
import { DEFAULTS } from './calc.js';

const key = 'foodcost:station:v3';
const prior = { id: 'one', closedAt: '2025-01-15', days: 7, preliminary: false, salesRecorded: true,
  factHookahs: 2, usedG: 45, usedRub: 450, unmeasuredCount: 0,
  soldMenu: { revenue: 1800, cost: 529, remaining: 1271, foodCost: 29.39, afterCount: 1221 },
  menuBasis: { version: 1, venue: 'north', extras: 64.5,
    usage: { rows: [['Мята', 45]], otherG: 0, otherRub: 0 },
    rows: [{ id: 'm', count: 2, price: 90000, cost: 52900, parts: [['Мята', 20, 10]] }] } };
const latest = { id: 'two', closedAt: '2025-01-22', days: 7, preliminary: false, salesRecorded: true,
  factHookahs: 3, usedG: 54, usedRub: 594, unmeasuredCount: 0,
  soldMenu: { revenue: 2850, cost: 787.5, remaining: 2062.5, foodCost: 27.63, afterCount: 2062.5 },
  menuBasis: { version: 1, venue: 'north', extras: 64.5,
    usage: { rows: [['Мята', 54]], otherG: 0, otherRub: 0 },
    rows: [{ id: 'm', count: 3, price: 95000, cost: 78750, parts: [['Мята', 18, 11]] }] } };
const old = { ...prior, id: 'old', closedAt: '2025-01-08', days: 6, menuBasis: { ...prior.menuBasis, usage: undefined } };
const incomplete = { ...old, id: 'missing', closedAt: '2025-01-01', unmeasuredCount: 1 };
const station = { ...DEFAULTS, profile: { venue: 'Север', consent: true, name: 'Мастер' }, seenDemo: true,
  venueId: 'north', history: [latest, prior, old, incomplete], days: '7',
  inv: { Мята: { start: '100', end: '46' } }, prices: { Мята: '11' },
  menuRecipes: [{ id: 'm', name: 'Летний', price: '950', parts: [{ key: 'Мята', label: 'Мята', grams: '18' }] }],
  menuSales: { m: '3' }, factHookahs: '3' };
const click = name => fireEvent.click(screen.getByRole('button', { name }));
const saved = () => JSON.parse(localStorage.getItem(key));
const panel = () => screen.getByRole('dialog', { name: 'Продажи по периодам' });
const section = () => screen.getByRole('group', { name: 'Причины изменения себестоимости' });
const change = (name, value) => fireEvent.change(screen.getByLabelText(name), { target: { value } });
const open = 'Разобрать себестоимость';
const compare = 'Сравнить продажи меню';
const field = 'Поиск по себестоимости';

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

it('раскрывает причины по исходным ценам, переключает ракурс и даты без записи или переноса фильтров', async () => {
  await boot({ ...station, prices: { Мята: '123456' } });
  const initial = saved();
  click('4 Отчёт');
  click(compare);
  fireEvent.click(await screen.findByText(open));
  expect(section()).toHaveTextContent('529,00 ₽ → 787,50 ₽');
  expect(section()).toHaveTextContent('Состав и вес-60,00 ₽');
  expect(section()).toHaveTextContent('Цена грамма+54,00 ₽');
  expect(section()).not.toHaveTextContent('123456');
  const csv = decodeURIComponent(within(section()).getByRole('link').href);
  expect(csv).toContain('Летний;');
  expect(csv).not.toContain('Мята');
  change(field, 'мят');
  fireEvent.click(within(section()).getByText('Летний'));
  expect(within(section()).getByText('На чашу · 20 → 18 г')).toBeVisible();
  expect(within(section()).getByText('Полка · 10 ₽/г → 11 ₽/г')).toBeVisible();
  click('По замерам');
  expect(screen.getByLabelText(field)).toHaveValue('');
  expect(section()).toHaveTextContent('579,00 ₽ → 787,50 ₽');
  expect(section()).toHaveTextContent('Расход табака+90,00 ₽');
  expect(section()).toHaveTextContent('Цена грамма+54,00 ₽');
  expect(section()).toHaveTextContent('Изменение · -50,00 ₽');
  expect(section()).not.toHaveTextContent('Количество продаж');
  fireEvent.click(within(section()).getByText('Мята'));
  expect(within(section()).getByText('Расход · 45 → 54 г')).toBeVisible();
  change(field, 'Корица');
  expect(section()).toHaveTextContent('Совпадений нет');
  change('Первое закрытие', '2');
  expect(screen.queryByLabelText(field)).toBeNull();
  expect(panel()).toHaveTextContent('Сроки различаются');
  click(open);
  expect(screen.getByLabelText(field)).toHaveValue('');
  click('По замерам');
  expect(section()).toHaveTextContent('Не распределено+144,00 ₽');
  expect(section()).toHaveTextContent('Влияние цены и веса не разделено');
  expect(section()).not.toHaveTextContent('Мята');
  change('Первое закрытие', '3');
  click(open);
  click('По замерам');
  expect(section()).toHaveTextContent('Нет подтверждения полного замера');
  expect(section()).not.toHaveTextContent('₽');
  click('Готово');
  expect(saved()).toEqual(initial);
  expect(fetch).not.toHaveBeenCalled();
});

it('сохраняет замер только в локальном основании закрытия и полностью возвращает исходную историю', async () => {
  await boot({ ...station, history: [prior] });
  const original = saved();
  click('2 Остатки');
  await act(async () => click('Закрыть период и начать новый'));
  const closed = saved();
  expect(closed.history[0].menuBasis.usage).toEqual({ rows: [['Мята', 54]], otherG: 0, otherRub: 0 });
  expect(closed.history[0].soldMenu).toEqual(latest.soldMenu);
  expect(JSON.stringify(closed.history[0])).not.toMatch(/Летний|Мастер/);
  click(compare);
  fireEvent.click(await screen.findByText(open));
  click('По замерам');
  expect(section()).toHaveTextContent('+208,50 ₽');
  click('Готово');
  expect(saved()).toEqual(closed);
  await act(async () => click('Вернуть последний период'));
  expect(saved().history).toEqual(original.history);
  expect(saved().inv).toEqual(original.inv);
  expect(saved().menuSales).toEqual(original.menuSales);
});

it('не раскрывает разбивку соседнего заведения при совпадении кодов рецептов', async () => {
  const other = { ...station, menuRecipes: [{ ...station.menuRecipes[0], name: 'Южная чаша' }] };
  await boot({ ...station, venueArchives: [{ id: 'south', name: 'Юг', data: other }] });
  click('4 Отчёт');
  click(compare);
  fireEvent.click(await screen.findByText(open));
  expect(section()).not.toHaveTextContent('Южная чаша');
  click('Готово');
  click('Сменить заведение');
  click('Открыть Юг');
  click(compare);
  await screen.findByText(/Детализация относится к другой точке/);
  expect(panel()).not.toHaveTextContent(/Летний|Мята|Разобрать себестоимость/);
  expect(within(panel()).queryByRole('link')).toBeNull();
  expect(saved().venueArchives[0].data.history).toEqual(station.history);
});
