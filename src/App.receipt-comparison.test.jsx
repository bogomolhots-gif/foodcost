// @vitest-environment jsdom
import React from 'react';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { stubFoodFetch } from './food-fetch.fixture.js';
import App from './App.jsx';
import { DEFAULTS, receiptFlavor } from './calc.js';

const user = { id: 25 };
const telegram = { initDataUnsafe: { user }, initData: new URLSearchParams({
  user: JSON.stringify(user), hash: 'a'.repeat(64), auth_date: '1780000000',
}).toString() };
const storage = 'foodcost:station:v3:25';
const position = receiptFlavor({ name: 'Мята', brand: 'Aroma · Core' });
const old = { id: 'one', name: position.name, brand: position.brand, grams: '100', price: '800', purchaseDate: '2026-12-29' };
const station = { ...DEFAULTS, profile: { consent: true, tgId: user.id, venue: 'Север', name: 'Тест', phone: '8000000' },
  seenDemo: true, arrivals: [old], inv: { [position.key]: { start: '100', end: '90' } }, prices: { [position.key]: '6' },
  venueArchives: [{ id: 'b', name: 'Юг', data: { ...DEFAULTS, arrivals: [{ ...old, price: '9900' }] } }] };
const result = { offset: 0, total: 2, items: ['Core', 'Base'].map(line => ({
  brand: 'aroma', brand_name: 'AROMA', line, flavor: 'Мята', price: 99, pack_price: 7777,
  url: 'https://htreviews.org/tobaccos/aroma/' + line.toLowerCase() + '/mint',
})) };
const saved = () => JSON.parse(localStorage.getItem(storage)).data;
const click = name => fireEvent.click(screen.getByRole('button', { name }));
const change = (label, value) => fireEvent.change(within(dialog()).getByLabelText(label), { target: { value } });
const dialog = () => screen.getByRole('dialog', { name: 'Ароматы Миксолога' });
const comparison = () => screen.getByRole('region', { name: 'Сравнение цены' });
const write = () => {
  change('В пачке, г', '125');
  change('Цена, ₽', '937,50');
  change('Пачек', '2');
};
async function open(data = station, flavor = /Core/u) {
  localStorage.setItem(storage, JSON.stringify({ data, dirty: false, base: null, known: false }));
  render(<App />);
  fireEvent.click(await screen.findByRole('button', { name: '1 Приход' }));
  click(/Ароматы из Миксолога/u);
  change('Поиск по Миксологу', 'Мята');
  fireEvent.click(await within(dialog()).findByRole('button', { name: flavor }));
}

let requests;
beforeEach(() => {
  localStorage.clear();
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
  vi.stubGlobal('Telegram', { WebApp: telegram });
  requests = stubFoodFetch(async url => ({ ok: true, json: async () => url.includes('/catalog/flavors?') ? result : { ok: true } }));
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('сравнивает ручной ввод без запросов за ценой, при возврате не записывает приход', async () => {
  await open();
  const before = saved();
  const count = requests.mock.calls.length;
  expect(screen.getByLabelText('Цена, ₽')).toHaveValue('');
  write();
  expect(comparison()).toHaveTextContent('Цена полки7,00 ₽/г');
  expect(comparison()).toHaveTextContent('+125,00 ₽');
  expect(comparison()).toHaveTextContent('+12,00 ₽');
  expect(comparison()).toHaveTextContent('Дата закупки · 29.12.2026');
  expect(comparison()).toHaveTextContent('−125,00 ₽');
  expect(comparison()).toHaveTextContent('−12,00 ₽');
  expect(dialog()).not.toHaveTextContent(/Юг|99,00 ₽|7777/u);
  fireEvent.click(screen.getByText('Как посчитано'));
  expect(comparison()).toHaveTextContent('Партия · 1 750,00 → 1 875,00 ₽');
  expect(comparison()).toHaveTextContent('Чаша · 192,00 → 180,00 ₽');
  expect(dialog()).toHaveTextContent('Полка изменится только после добавления фактической поставки.');
  expect(saved()).toEqual(before);
  expect(requests.mock.calls.length).toBe(count);
  click(/К результатам/u);
  expect(saved()).toEqual(before);
  click(/Base/u);
  write();
  expect(screen.queryByRole('region', { name: 'Сравнение цены' })).toBeNull();
  expect(dialog()).toHaveTextContent('Этой позиции на полке нет');
  expect(saved()).toEqual(before);
});

it('после кнопки однократно записывает фактическую поставку в выбранную точку и сохраняет старую цену на начало', async () => {
  await open();
  const before = saved();
  write();
  expect(saved()).toEqual(before);
  click('Добавить в приход');
  expect(screen.queryByRole('dialog')).toBeNull();
  const after = saved();
  expect(after.arrivals).toHaveLength(2);
  expect(after.arrivals[0]).toMatchObject({ name: 'Мята', brand: 'Aroma · Core', grams: '250', price: '1875', packG: '125' });
  expect(after.arrivals[1]).toEqual(old);
  expect(after.venueArchives).toEqual(before.venueArchives);
  expect(after.inv).toEqual(before.inv);
  expect(after.prices).toEqual(before.prices);
  expect(after.actionLog).toMatchObject([{ kind: 'received', grams: 250, cost: 1875 }]);
  expect(after.mixQuote).toEqual(before.mixQuote);
  expect(JSON.stringify(after)).not.toContain('benchmark');
});

it('не сравнивает цену при ошибке, не выдумывает дату, норму или цену полки', async () => {
  await open({ ...station, gramsPerBowl: '', prices: {}, arrivals: [{ ...old, purchaseDate: '' }] });
  write();
  expect(comparison()).toHaveTextContent('Не хватает цены начального остатка.');
  expect(comparison()).toHaveTextContent('Покупка без даты');
  expect(comparison()).toHaveTextContent('Порядок закупок по датам неизвестен');
  expect(comparison()).not.toHaveTextContent(/Чаша ·|Последняя с датой|2026/u);
  change('Цена, ₽', '1 23');
  expect(within(dialog()).getByRole('button', { name: 'Добавить в приход' })).toBeDisabled();
  expect(screen.queryByRole('region', { name: 'Сравнение цены' })).toBeNull();
  change('Цена, ₽', '0,01');
  expect(dialog()).toHaveTextContent('0,00008 ₽/г');
  expect(saved().arrivals).toHaveLength(1);
});

it('отмечает более раннюю дату новой партии и сохраняет предыдущую покупку в истории', async () => {
  await open({ ...station, arrivals: [], purchaseTerms: { [position.key]: { pricePerG: 8, date: '2026-12-29' } } });
  write();
  change('Поставщик', 'Учебный');
  change('Дата закупки', '2026-11-02');
  expect(comparison()).toHaveTextContent('Дата в истории · 29.12.2026');
  expect(comparison()).toHaveTextContent('У новой партии указана более ранняя дата.');
  change('Дата закупки', '2026-12-31');
  expect(comparison()).not.toHaveTextContent('более ранняя дата');
  expect(saved().arrivals).toHaveLength(0);
});
