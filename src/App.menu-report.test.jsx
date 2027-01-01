// @vitest-environment jsdom
import React from 'react';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import App from './App.jsx';
import { DEFAULTS } from './calc.js';

const key = 'foodcost:station:v3';
const station = {
  ...DEFAULTS, seenDemo: true, profile: { venue: 'Север', consent: true, name: 'Управляющий' },
  inv: { Мята: { start: '100', end: '55' }, Корица: { start: '45', end: '29' } },
  prices: { Мята: '10', Корица: '12' },
  menuRecipes: [
    { id: 'm', name: 'Летний', price: '900', parts: [{ key: 'Мята', label: 'Мята', grams: '20' }] },
    { id: 's', name: 'Пряный', price: '260', parts: [{ key: 'Корица', label: 'Корица', grams: '18' }] },
  ],
  menuSales: { m: '2', s: '1' }, factHookahs: '3',
};
const region = () => screen.getByRole('region', { name: 'Продажи и себестоимость меню' });
const click = name => fireEvent.click(screen.getByRole('button', { name }));
const saved = () => JSON.parse(localStorage.getItem(key));

async function open(patch = {}) {
  localStorage.setItem(key, JSON.stringify({ ...station, ...patch }));
  render(<App />);
  fireEvent.click(await screen.findByRole('button', { name: '4 Отчёт' }));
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

it('показывает отклонение отдельно, открывает цену выбранного рецепта и не меняет цены само', async () => {
  await open();
  expect(region()).toHaveTextContent('1 250,5 ₽');
  fireEvent.click(within(region()).getByText('С учётом замеров табака'));
  expect(region()).toHaveTextContent('1 224,5 ₽');
  expect(region()).toHaveTextContent('Изменение затрат+26 ₽');
  expect(region()).toHaveTextContent('Проверьте «Пряный»');
  expect(document.querySelector('textarea.ta').value).toMatch(/Расчётная выручка · 2\s?060 ₽/u);
  fireEvent.click(within(region()).getByText(/Вклад рецептов/u));
  click('Проверить · 1');
  expect(within(region()).queryByText('Летний')).toBeNull();
  const file = within(region()).getByRole('link', { name: 'Скачать расчёт по меню CSV' });
  expect(decodeURIComponent(file.href)).toMatch(/Летний;2;900;1800;529;1271;29,39/u);
  click('Открыть рецепт «Пряный»');
  const menu = screen.getByRole('region', { name: 'Меню чаш' });
  expect(menu).toHaveFocus();
  expect(menu).toHaveTextContent('Пряный');
  expect(menu).toHaveTextContent('260,00 ₽');
  expect(saved().menuRecipes).toEqual(station.menuRecipes);
  expect(fetch).not.toHaveBeenCalled();
});

it('из отчёта ведёт к сверке продаж и пересчитывает после устранения расхождения', async () => {
  await open({ factHookahs: '4' });
  expect(region()).toHaveTextContent('По рецептам 3 из 4');
  expect(within(region()).queryByText('Выручка по меню')).toBeNull();
  click('Сверить продажи с кассой');
  expect(screen.getByRole('region', { name: 'Контроль склада' })).toHaveFocus();
  expect(screen.getByRole('button', { name: 'План и факт' })).toHaveAttribute('aria-expanded', 'true');
  fireEvent.change(screen.getByLabelText('Продано · Летний'), { target: { value: '3' } });
  click('4 Отчёт');
  expect(region()).toHaveTextContent('2 960 ₽');
  expect(saved().menuSales).toEqual({ m: '3', s: '1' });
});

it('не смешивает цены, фильтры, продажи и выгрузки заведений с одинаковыми ID рецептов', async () => {
  const other = { ...station, menuSales: { m: '1' }, factHookahs: '1' };
  await open({ venueArchives: [{ id: 'park', name: 'Парк', data: other }] });
  fireEvent.click(within(region()).getByText(/Вклад рецептов/u));
  click('Проверить · 1');
  click('Сменить заведение');
  click('Открыть Парк');
  expect(region()).toHaveTextContent('900 ₽');
  expect(region()).not.toHaveTextContent(/Пряный|2 060 ₽/u);
  fireEvent.click(within(region()).getByText(/Вклад рецептов/u));
  expect(within(region()).getByText('Летний')).toBeVisible();
  expect(saved().venueArchives[0].data.menuSales).toEqual(station.menuSales);
});

it('после закрытия сохраняет сводные суммы без названий, при возврате восстанавливает продажи', async () => {
  await open();
  click('2 Остатки');
  await act(async () => click('Закрыть период и начать новый'));
  expect(saved().menuSales).toEqual({});
  expect(saved().history[0].soldMenu).toEqual({
    revenue: 2060, cost: 809.5, remaining: 1250.5, foodCost: 39.3, afterCount: 1224.5,
  });
  expect(saved().history[0].coalsPerBowl).toBe(7);
  expect(region()).not.toHaveTextContent('1 224,5 ₽');
  click('Итоги закрытого периода');
  const past = screen.getByRole('dialog', { name: 'Итоги периода' });
  expect(past).toHaveTextContent('1 224,5 ₽');
  expect(past).not.toHaveTextContent(/Пряный|Летний|Управляющий/u);
  click('Готово');
  await act(async () => click('Вернуть последний период'));
  click('4 Отчёт');
  expect(region()).toHaveTextContent('1 224,5 ₽');
  expect(saved().menuSales).toEqual(station.menuSales);
});

it('при неполном замере оставляет план и открывает конкретное поле для сверки', async () => {
  await open({ inv: { ...station.inv, Корица: { start: '45', end: '' } } });
  expect(region()).toHaveTextContent('1 250,5 ₽');
  expect(region()).not.toHaveTextContent('С учётом замеров табака');
  click('К первому замеру');
  expect(screen.getByLabelText('Корица: осталось')).toHaveFocus();
});

it('переходит к цене нужного ингредиента, даже если другой аромат без цены стоял на полке первым', async () => {
  await open({ prices: { Корица: '12' }, inv: { ...station.inv, Яблоко: { start: '100', end: '0' } } });
  expect(region()).toHaveTextContent('нужна начальная цена «Мята»');
  click('К начальным ценам');
  expect(document.activeElement.id).toBe('food-opening-price');
  expect(document.activeElement.closest('label')).toHaveTextContent('Мята');
  fireEvent.change(document.activeElement, { target: { value: '10' } });
  click('4 Отчёт');
  expect(region()).toHaveTextContent('1 250,5 ₽');
  expect(region()).toHaveTextContent('начальную цену «Яблоко»');
  expect(region()).not.toHaveTextContent('С учётом замеров табака');
});

it('у большого меню лимит применяется к показу, выгрузка и результат учитывают все позиции', async () => {
  const menuRecipes = Array.from({ length: 19 }, (_, i) =>
    ({ ...station.menuRecipes[0], id: 'r' + i, name: 'Рецепт ' + (i + 1), price: String(900 + i) }));
  await open({ menuRecipes, menuSales: Object.fromEntries(menuRecipes.map(({ id }) => [id, 1])), factHookahs: '19' });
  fireEvent.click(within(region()).getByText(/Вклад рецептов/u));
  expect(within(region()).getAllByRole('listitem')).toHaveLength(8);
  expect(within(region()).getAllByRole('listitem')[0]).toHaveTextContent('Рецепт 19');
  const link = within(region()).getByRole('link');
  expect(decodeURIComponent(link.href).split('\r\n')).toHaveLength(20);
  expect(region()).toHaveTextContent('17 271 ₽');
  click('Ещё рецепты · 8');
  click('Ещё рецепты · 3');
  expect(within(region()).getAllByRole('listitem')).toHaveLength(19);
});

it('ошибки общих расходов блокируют выдачу меню и сводки', async () => {
  await open({ supplies: [{ id: 'a', name: 'Ершики', cost: 'ошибка' }] });
  expect(screen.queryByRole('region', { name: 'Продажи и себестоимость меню' })).toBeNull();
  expect(screen.getByText('Проверить расходники')).toBeVisible();
  expect(screen.queryByText('Сводка для Telegram')).toBeNull();
  expect(screen.getByRole('button', { name: 'Скопировать текст' })).toBeDisabled();
});

it('связывает изменение плановой цены и месячного объёма с себестоимостью без включения замеров', async () => {
  await open({ history: [{ total: 256.5, tobacco: 192, coal: 56, bowls: 7.5, supplies: 1,
    gramsPerBowl: 24, hookahs: 2000, coalsPerBowl: 7 }], hookahs: '1000', manualGram: '9' });
  const summary = screen.getByText('Что повлияло на стоимость чаши');
  fireEvent.click(summary);
  const details = summary.closest('details');
  expect(details).toHaveTextContent('Цена граммаПри прежнем весе+24,00 ₽');
  expect(details).toHaveTextContent('План продаж2 000 → 1 000 шт. в месяц+8,50 ₽');
  expect(details).not.toHaveTextContent('26,00 ₽');
});
