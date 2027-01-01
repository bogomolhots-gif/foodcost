// @vitest-environment jsdom
import React from 'react';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import App from './App.jsx';
import { DEFAULTS } from './calc.js';

const key = 'foodcost:station:v3';
const supplier = (supplier, name, packG, rubles) => ({
  supplier, name, packG, grams: packG, rubles, date: '2026-12-29',
});
const data = {
  ...DEFAULTS, days: '10', seenDemo: true, profile: { venue: 'Зал', name: 'Мастер', consent: true },
  inv: { Мята: { start: '250', end: '50' }, Лайм: { start: '100', end: '20' } },
  prices: { Мята: '5', Лайм: '6' },
  supplierPrices: [
    supplier('Север', 'Мята', 100, 550), supplier('Север', 'Мята', 150, 1200), supplier('Север', 'Лайм', 70, 400),
    supplier('Юг', 'Мята', 150, 1150), supplier('Юг', 'Лайм', 100, 500),
  ],
};
const north = { delivery: '250', minimum: '1 400', freeFrom: '1600' };
const saved = () => JSON.parse(localStorage.getItem(key));
const click = name => fireEvent.click(screen.getByRole('button', { name }));
const field = (label, value) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const section = () => screen.getByText('Сравнить заказ с доставкой').closest('details');
const openNorth = () => click('Условия поставщика «Север»');
const back = () => click(/К сравнению поставщиков/u);
const csv = () => within(section()).queryByRole('link');

async function expand() {
  fireEvent.click(screen.getByText('Сравнить заказ с доставкой'));
  await within(section()).findByText(/План на 10 дн\.|Неполный заказ|Проверьте период|В плане нет/u);
}
async function open(patch = {}) {
  localStorage.setItem(key, JSON.stringify({ ...data, ...patch }));
  render(<App />);
  fireEvent.click(await screen.findByRole('button', { name: '2 Остатки' }));
  await expand();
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

it('редактирует только условия, учитывает доставку в рейтинге и применяет предложенную фасовку по кнопке', async () => {
  await open();
  const purchase = screen.getByText('Скачать закупку CSV').closest('a').href;
  expect(section()).toHaveTextContent('Полный расчёт · 0 из 2');
  openNorth();
  expect(csv()).toBeNull();
  field('Доставка, ₽', '250');
  field('Минимум товаров, ₽', '1 400');
  field('Бесплатно от, ₽', '1600');
  expect(section()).toHaveTextContent('1 750 ₽');
  expect(section()).toHaveTextContent('До бесплатной доставки ещё 100 ₽');
  expect(screen.getByLabelText('Фасовка · Мята')).toHaveValue('100');
  expect(saved().supplierConditions).toEqual({ север: north });
  back();
  click('Условия поставщика «Юг»');
  click('Доставка 0 ₽, без минимума');
  back();
  expect(section()).toHaveTextContent('Юг · на 100 ₽ дешевле следующего варианта');
  openNorth();
  click('Выбрать эту фасовку');
  expect(screen.getByLabelText('Фасовка · Мята')).toHaveValue('150');
  expect(section()).toHaveTextContent('Весь заказ с доставкой1 600 ₽');
  expect(section()).toHaveTextContent('сверх плана 10 г');
  expect(decodeURIComponent(csv().href)).toContain('Север;10;Товар;Мята;;2026-12-29;150;150;1;150;1200');
  back();
  expect(section()).toHaveTextContent('Север · на 50 ₽ дешевле следующего варианта');
  openNorth();
  click('Вернуть исходные фасовки');
  expect(screen.getByLabelText('Фасовка · Мята')).toHaveValue('100');
  expect(saved()).toMatchObject({ prices: data.prices, inv: data.inv, supplierPrices: data.supplierPrices,
    arrivals: [], purchaseTerms: {}, history: [], purchaseMode: 'grams' });
  expect(screen.getByText('Скачать закупку CSV').closest('a').href).toBe(purchase);
  expect(fetch).not.toHaveBeenCalled();
});

it('не показывает неподтверждённую сумму и не оставляет CSV прежних условий', async () => {
  await open({ supplierConditions: { север: north } });
  openNorth();
  expect(csv()).toBeVisible();
  field('Доставка, ₽', '1 25');
  expect(screen.getByLabelText('Доставка, ₽')).toHaveAttribute('aria-invalid', 'true');
  expect(csv()).toBeNull();
  field('Доставка, ₽', '10,25');
  field('Минимум товаров, ₽', '1 600');
  expect(section()).toHaveTextContent('До минимума не хватает 100 ₽');
  expect(csv()).toBeNull();
  field('Фасовка · Мята', '150');
  expect(csv()).toBeVisible();
  field('Бесплатно от, ₽', '');
  expect(section()).toHaveTextContent('Весь заказ с доставкой1 610,25 ₽');
  field('Минимум товаров, ₽', '');
  expect(csv()).toBeNull();
});

it('отделяет одинаковых поставщиков разных заведений и сбрасывает временный выбор фасовки', async () => {
  await open({ supplierConditions: { север: north }, venueArchives: [{ id: 'other', name: 'Парк', data }] });
  openNorth();
  click('Выбрать эту фасовку');
  click('Сменить заведение');
  click('Открыть Парк');
  click('2 Остатки');
  await expand();
  openNorth();
  expect(screen.getByLabelText('Доставка, ₽')).toHaveValue('');
  expect(screen.getByLabelText('Фасовка · Мята')).toHaveValue('100');
  click('Доставка 0 ₽, без минимума');
  click('Сменить заведение');
  click('Открыть Зал');
  click('2 Остатки');
  await expand();
  openNorth();
  expect(screen.getByLabelText('Доставка, ₽')).toHaveValue('250');
  expect(screen.getByLabelText('Фасовка · Мята')).toHaveValue('100');
  expect(saved().venueArchives[0].data.supplierConditions.север.delivery).toBe('0');
});

it('не сравнивает неполный заказ с полным и направляет к пропущенному замеру', async () => {
  await open({ inv: { ...data.inv, Вишня: { start: '20', end: '' } } });
  expect(section()).toHaveTextContent('Неполный заказ');
  expect(within(section()).queryByText('Север')).toBeNull();
  click('Проверить замеры для сравнения');
  expect(screen.getByLabelText('Вишня: осталось')).toHaveFocus();
  field('Вишня: осталось', '0');
  openNorth();
  expect(section()).toHaveTextContent('С ценой и фасовкой · 2 из 3');
  expect(within(section()).getAllByRole('listitem')[0]).toHaveTextContent('Вишня');
  expect(csv()).toBeNull();
});

it('не путает неверный срок и достаточный запас с нулевой стоимостью', async () => {
  await open({ purchaseDays: '0' });
  expect(section()).toHaveTextContent('Проверьте период и запас в днях');
  fireEvent.change(screen.getByLabelText(/Запас на/u, { selector: 'input' }), { target: { value: '1' } });
  expect(section()).toHaveTextContent('В плане нет позиций');
  expect(section()).not.toHaveTextContent('0 ₽');
});

it('сохраняет тарифы после закрытия и возврата периода без записи в историю поставок', async () => {
  await open();
  openNorth();
  field('Доставка, ₽', '123,45');
  field('Минимум товаров, ₽', '0');
  click('2 Остатки');
  await act(async () => click('Закрыть период и начать новый'));
  expect(saved().supplierConditions.север.delivery).toBe('123,45');
  expect(saved().history[0]).not.toHaveProperty('supplierConditions');
  await act(async () => click('Вернуть последний период'));
  await expand();
  openNorth();
  expect(screen.getByLabelText('Доставка, ₽')).toHaveValue('123,45');
  expect(section()).toHaveTextContent('Весь заказ с доставкой1 623,45 ₽');
  expect(fetch).not.toHaveBeenCalled();
});
