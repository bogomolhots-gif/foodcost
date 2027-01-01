// @vitest-environment jsdom
import React from 'react';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { afterEach, expect, it, vi } from 'vitest';
import App from './App.jsx';
import { DEFAULTS } from './calc.js';

const key = 'foodcost:station:v3';
const station = { ...DEFAULTS, days: '10', venueId: 'north', seenDemo: true,
  profile: { venue: 'Зал', consent: true, name: 'Мастер' },
  inv: { Мята: { start: '375', end: '50' }, Лайм: { start: '140', end: '20' } },
  prices: { Мята: '5', Лайм: '6' },
  supplierPrices: [
    ['Север', 'Мята', 250, 900], ['Север', 'Мята', 50, 240], ['Север', 'Лайм', 100, 550],
    ['Юг', 'Мята', 25, 130], ['Юг', 'Лайм', 100, 420],
  ].map(([supplier, name, packG, rubles]) => ({ name, supplier, grams: packG, packG, rubles, date: '2026-12-29' })),
  supplierConditions: { север: { delivery: '160', minimum: '0', freeFrom: '1800' },
    юг: { delivery: '80', minimum: '0', freeFrom: '500' } },
  history: [{ id: 'initial', days: 7, closedAt: '2026-12-01', usedG: 200, usedRub: 525 }],
};
const saved = () => JSON.parse(localStorage.getItem(key));
const click = name => fireEvent.click(screen.getByRole('button', { name }));
const field = (name, value) => fireEvent.change(screen.getByLabelText(name), { target: { value } });
const open = 'Сочетать фасовки и поставщиков';
const limits = () => fireEvent.click(screen.getByText(/^Наличие и партии/));
const calculate = () => click('Рассчитать варианты');
const result = () => screen.getByRole('group', { name: 'Подбор с доставкой' });
const csv = () => screen.queryByText('Скачать подбор CSV');

async function expand() {
  fireEvent.click(screen.getByText('Сравнить заказ с доставкой'));
  fireEvent.click(await screen.findByText(open));
}
async function boot(patch = {}) {
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
  vi.stubGlobal('fetch', vi.fn());
  localStorage.setItem(key, JSON.stringify({ ...station, ...patch }));
  render(<App/>);
  fireEvent.click(await screen.findByRole('button', { name: '2 Остатки' }));
  const before = saved();
  await expand();
  return before;
}
afterEach(() => {
  cleanup(); localStorage.clear(); vi.restoreAllMocks(); vi.unstubAllGlobals();
});

it('сравнивает полные варианты, переключает CSV и не меняет цены, условия, историю и обычный план', async () => {
  const before = await boot();
  const normal = screen.getByText('Скачать закупку CSV').href;
  field('Первый поставщик', 'север');
  calculate();
  expect(result()).toHaveTextContent('Первый дешевле следующего на 240 ₽');
  expect(result()).toHaveTextContent('Товары 1 450 ₽ · доставка 160 ₽');
  expect(result()).toHaveTextContent('3 пач. · 375 г · сверх плана 0 г');
  expect(result()).toHaveTextContent('Строк без данных о наличии · 3');
  expect(decodeURIComponent(csv().href)).toContain('Юг;10;Товар;Мята;;2026-12-29;;25;1;25;130,00');
  click(/^Север · 1\s850\s₽$/);
  expect(result()).toHaveTextContent('400 г · сверх плана 25 г');
  expect(decodeURIComponent(csv().href)).not.toContain('Юг;');
  field('Второй поставщик', '');
  expect(csv()).toBeNull();
  calculate();
  expect(result()).toHaveTextContent('1 850 ₽');
  click(/К сравнению поставщиков/);
  expect(screen.getByText(/Полный расчёт/)).toBeVisible();
  expect(screen.getByText('Скачать закупку CSV').href).toBe(normal);
  expect(saved()).toEqual(before);
  expect(fetch).not.toHaveBeenCalled();
});

it('применяет лимиты к нужной фасовке, показывает дефицит и блокирует устаревшие выгрузки', async () => {
  const before = await boot();
  fireEvent.click(screen.getByLabelText('Только с указанным наличием'));
  calculate();
  expect(result()).toHaveTextContent('Не хватает позиций · 2');
  expect(csv()).toBeNull();
  limits();
  field('Есть, пач. · Север · Мята · 250 г', '1');
  field('Есть, пач. · Юг · Мята · 25 г', '1');
  field('Партия, пач. · Юг · Мята · 25 г', '2');
  field('Есть, пач. · Юг · Лайм · 100 г', '1');
  calculate();
  expect(result()).toHaveTextContent('Не хватает 25 г');
  field('Есть, пач. · Юг · Мята · 25 г', '3');
  calculate();
  expect(result()).toHaveTextContent('1 740 ₽');
  expect(result()).not.toHaveTextContent('Наличие не указано');
  field('Партия, пач. · Юг · Мята · 25 г', '0');
  expect(csv()).toBeNull();
  calculate();
  expect(result()).toHaveTextContent(/Исправьте наличие/);
  click('Сбросить наличие и партии');
  fireEvent.click(screen.getByLabelText('Только с указанным наличием'));
  calculate();
  expect(csv()).toBeVisible();
  field(/Запас на/, '12');
  expect(csv()).toBeNull();
  expect(saved().history).toEqual(before.history);
  expect(saved().supplierPrices).toEqual(before.supplierPrices);
});

it('собирает два частичных предложения, применяя временные условия только в расчёте выбранного заведения', async () => {
  const before = await boot({ supplierPrices: [station.supplierPrices[0], station.supplierPrices[4]],
    supplierConditions: {}, venueArchives: [{ id: 'other', name: 'Парк', data: station }] });
  calculate();
  expect(result()).toHaveTextContent(/Уточните доставку/);
  for (const name of ['Север', 'Юг']) {
    fireEvent.click(screen.getAllByText('Задать доставку и минимум')[0]);
    click('Без доставки и минимума · ' + name);
  }
  calculate();
  expect(result()).toHaveTextContent('2 220 ₽');
  field('Минимум товаров, ₽ · Юг', '420,01');
  expect(csv()).toBeNull();
  calculate();
  expect(result()).toHaveTextContent('не хватает 0,01 ₽');
  expect(saved()).toEqual(before);
  click('Сменить заведение');
  click('Открыть Парк');
  click('2 Остатки');
  await expand();
  expect(screen.queryByRole('group', { name: 'Подбор с доставкой' })).toBeNull();
  calculate();
  expect(within(result()).getByText(/Первый дешевле/)).toBeVisible();
  expect(saved().venueArchives[0].data.supplierConditions).toEqual({});
  expect(saved().venueArchives[0].data.history).toEqual(before.history);
});
