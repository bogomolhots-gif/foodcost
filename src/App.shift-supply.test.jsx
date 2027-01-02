// @vitest-environment jsdom
import React from 'react';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { afterEach, expect, it, vi } from 'vitest';
import App from './App.jsx';
import { DEFAULTS, receiptFlavor } from './calc.js';
import { LEGACY_KEY } from './storage.js';

const part = (brand, name, grams) => ({ key: receiptFlavor({ brand, name }).key, label: brand + ' · ' + name, grams });
const x = part('Лес · Свежая', 'Мята', '4.5'), y = part('Сад', 'Груша', '3'), z = part('Поле', 'Лайм', '12.5');
const breeze = { id: 'breeze', name: 'Бриз', parts: [x, y, z] };
const lime = { id: 'lime', name: 'Лайм', parts: [{ ...z, grams: '15' }] };
const prices = [
  ['Альфа', 'Мята', 'Лес · Свежая', 10, 75.01], ['Альфа', 'Груша', 'Сад', 15, 150.25], ['Альфа', 'Лайм', 'Поле', 25, 200],
  ['Берег', 'Мята', 'Лес · Свежая', 20, 210], ['Берег', 'Груша', 'Сад', 12, 99.99], ['Берег', 'Лайм', 'Поле', 15, 95.50],
  ['Ошибка', 'Мята', 'Лес · Другая', 25, 1],
].map(([supplier, name, brand, packG, rubles]) => ({ supplier, name, brand, grams: packG, packG, rubles, date: '2025-12-29' }));
const station = { ...DEFAULTS, profile: { venue: 'Зал', phone: '67890', name: 'Мастер', consent: true }, seenDemo: true,
  inv: { [x.key]: { start: '100', end: '18' }, [y.key]: { start: '100', end: '12' },
    [z.key]: { start: '100', end: '60' }, 'Остальное': { start: '100', end: '' } },
  prices: { [x.key]: '5,01', [y.key]: '4,99', [z.key]: '8,10' }, menuRecipes: [breeze, lime],
  menuSales: { breeze: '1' }, factHookahs: '1', queue: [{ id: 'hidden-queue' }], supplierPrices: prices,
  supplierConditions: { альфа: { delivery: '30', minimum: '100', freeFrom: '500' }, берег: { delivery: '20', minimum: '0', freeFrom: '190' } },
  venueArchives: [{ id: 'park', name: 'Парк', data: { ...DEFAULTS, seenDemo: true, menuRecipes: [breeze, lime],
    supplierPrices: [{ ...prices[2], supplier: 'Чужая цена' }], inv: { [z.key]: { start: '100', end: '0' } } } }] };
const guest = [['Мята', 'Лес', 'Свежая', 90], ['Груша', 'Сад', '', 60], ['Лайм', 'Поле', '', 50]];
const open = 'Докупить к смене';
const area = () => within(screen.getByRole('region', { name: open }));
const result = () => area().getByRole('region', { name: 'Оценка докупки' });
const buy = () => click('Рассчитать докупку');
const saved = () => JSON.parse(localStorage.getItem(LEGACY_KEY));
const click = name => fireEvent.click(screen.getByRole('button', { name }));
const change = (name, value) => fireEvent.change(screen.getByLabelText(name), { target: { value } });
const csv = () => decodeURIComponent(area().getByRole('link', { name: 'Скачать оценку CSV' }).href);
const initial = () => screen.getByRole('link', { name: 'Скачать лист CSV' }).href;

async function boot(data = station, incoming = true) {
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
  vi.spyOn(window, 'confirm').mockReturnValue(true);
  vi.stubGlobal('fetch', vi.fn());
  localStorage.setItem(LEGACY_KEY, JSON.stringify(data));
  if (incoming) window.history.replaceState(null, '', '/?startapp=cost1_' + Buffer.from(JSON.stringify(guest)).toString('base64url'));
  render(<App/>);
  await screen.findByRole('button', { name: incoming ? 'Добавить в план смены' : 'Собрать план смены' });
  if (incoming) {
    change('Количество чаш для сверки', '2');
    click('Добавить в план смены');
    await screen.findByRole('button', { name: 'Добавить из меню' });
    click('Добавить из меню');
    click('Добавить в план · Бриз');
    change('Чаш · Меню · Бриз', '4');
    click('Добавить из меню');
    click('Добавить в план · Лайм');
  }
}
async function fromMenu() {
  click('Собрать план смены');
  await screen.findByRole('button', { name: 'Добавить в план · Лайм' });
  click('Добавить в план · Лайм');
  click(open);
}
function inputOffer(vendor, grams, price, count) {
  click('Добавить предложение');
  change('Поставщик', vendor);
  change('Дата предложения', '2025-12-31');
  change('Пачка, г', grams);
  change('Цена пачки, ₽', price);
  change('Есть, пач.', count);
}
afterEach(() => {
  cleanup(); localStorage.clear(); sessionStorage.clear(); window.history.replaceState(null, '', '/');
  vi.restoreAllMocks(); vi.unstubAllGlobals();
});

it('из очереди сравнивает комплект на весь план по замерам, с одной доставкой на поставщика и точным CSV', async () => {
  await boot();
  const write = vi.spyOn(Storage.prototype, 'setItem');
  const before = initial();
  click('Сколько чаш получится');
  click('Выше · Меню · Бриз');
  click(open);
  expect(area().getByText(/Сейчас 4 из 7/)).toBeVisible();
  expect(area().getByText('Не хватает 45 г')).toBeVisible();
  expect(area().queryByText(/Чужая цена|Ошибка/)).toBeNull();
  buy();
  expect(result()).toHaveTextContent('375,51 ₽');
  expect(result()).toHaveTextContent('Товары 345,51 ₽');
  expect(result()).toHaveTextContent('Доставка 30,00 ₽');
  expect(result()).toHaveTextContent('С пополнением · 7 из 7 (+3)');
  expect(result()).toHaveTextContent('Без данных о наличии · 3');
  expect(result()).toHaveTextContent('После смены останется 2 г');
  expect(result()).toHaveTextContent('Покупка от 29.12.2025');
  expect(csv()).toContain('Альфа;Мята;Лес · Свежая;Покупка;2025-12-29;18;10;2;20;2;150,02');
  expect(csv()).not.toMatch(/Зал|Парк|67890|cost1_|Гостевая|Бриз|hidden-queue|за дней|Остальное/iu);
  click('Берег · 405,49 ₽');
  expect(csv()).not.toContain('Альфа');
  click('← К очереди');
  expect(screen.getByRole('status', { name: 'Чаши по приоритету' })).toHaveTextContent('4 из 7');
  click('← К плану');
  expect(initial()).toBe(before);
  expect(write).not.toHaveBeenCalled();
  expect(saved()).toEqual(station);
  expect(fetch).not.toHaveBeenCalled();
});

it('пересчитывает дефицит после изменения чаш, не подставляет наличие, сохраняет временные условия только в окне плана', async () => {
  await boot();
  click(open);
  expect(area().getByText(/Сейчас 3 из 7/)).toBeVisible();
  fireEvent.click(area().getByLabelText('Только с указанным наличием'));
  buy();
  expect(result()).toHaveTextContent('Целого комплекта нет');
  expect(area().queryByRole('link')).toBeNull();
  fireEvent.click(area().getByText('Цены, наличие и партии'));
  change('Есть, пач. · Альфа · Мята · Лес · Свежая · 10 г', '2');
  change('Есть, пач. · Берег · Груша · Сад · 12 г', '1');
  change('Есть, пач. · Берег · Лайм · Поле · 15 г', '1');
  buy();
  expect(result()).toHaveTextContent('375,51 ₽');
  expect(result()).not.toHaveTextContent(/Без данных/);
  change('Партия, пач. · Альфа · Мята · Лес · Свежая · 10 г', '3');
  expect(area().queryByRole('link')).toBeNull();
  buy();
  expect(result()).toHaveTextContent('Не хватает 18 г');
  change('Партия, пач. · Альфа · Мята · Лес · Свежая · 10 г', '2');
  change('Минимум товаров, ₽ · Альфа', '150,03');
  buy();
  expect(result()).toHaveTextContent('не хватает 0,01 ₽');
  click('← К плану');
  change('Чаш · Меню · Бриз', '5');
  click(open);
  expect(area().getByText('Не хватает 65 г')).toBeVisible();
  expect(area().getByLabelText('Минимум товаров, ₽ · Альфа')).toHaveValue('150,03');
  expect(area().queryByRole('link')).toBeNull();
  buy();
  expect(result()).toHaveTextContent('Целого комплекта нет');
  click('Готово');
  click('Продолжить план смены');
  await screen.findByRole('button', { name: open });
  click(open);
  expect(area().getByLabelText('Минимум товаров, ₽ · Альфа')).toHaveValue('100');
  expect(area().getByLabelText('Только с указанным наличием')).not.toBeChecked();
  expect(saved()).toEqual(station);
});

it('при пустой истории вводит цену и партии, требует условия, проверяет замену и явный ноль', async () => {
  const clean = { ...station, inv: { [z.key]: { start: '20', end: '0' } }, supplierPrices: [], supplierConditions: {} };
  await boot(clean, false);
  await fromMenu();
  expect(area().getByText(/Нет закупок с датой/)).toBeVisible();
  expect(area().queryByRole('link')).toBeNull();
  inputOffer('Свой склад', '10', '50,123', '2');
  click('Учесть в подборе');
  expect(area().getByRole('alert')).toHaveTextContent('До двух знаков');
  change('Цена пачки, ₽', '50,01');
  click('Учесть в подборе');
  buy();
  expect(result()).toHaveTextContent('Уточните доставку');
  fireEvent.click(area().getByText('Задать доставку и минимум'));
  click('Без доставки и минимума · Свой склад');
  buy();
  expect(result()).toHaveTextContent('100,02 ₽');
  expect(result()).toHaveTextContent('После смены останется 5 г');
  expect(csv()).toContain('Свой склад;Лайм;Поле;Предложение;2025-12-31;15;10;2;20;5;100,02;2;1');
  inputOffer('Свой склад', '10', '60', '0');
  expect(area().queryByRole('link')).toBeNull();
  click('Заменить в подборе');
  buy();
  expect(result()).toHaveTextContent('Не хватает 15 г');
  click('Сбросить условия подбора');
  expect(area().getByText(/Нет закупок с датой/)).toBeVisible();
  expect(saved()).toEqual(clean);
  expect(fetch).not.toHaveBeenCalled();
});

it('не публикует неполную смету и возвращает точный замер, полная полка не предлагает закупку', async () => {
  const clean = { ...station, inv: { [z.key]: { start: '20', end: '' },
    [part('Другая линейка', 'Лайм', '15').key]: { start: '100', end: '100' } } };
  await boot(clean, false);
  await fromMenu();
  expect(area().getByText('Сначала проверьте остатки')).toBeVisible();
  expect(area().queryByRole('button', { name: 'Рассчитать докупку' })).toBeNull();
  click('К замеру · Поле · Лайм');
  expect(screen.getByLabelText('Лайм · Поле: осталось')).toHaveFocus();
  expect(saved()).toEqual(clean);
  change('Лайм · Поле: осталось', '15');
  click('Вернуться к плану смены');
  await screen.findByRole('button', { name: 'Сколько чаш получится' });
  expect(screen.queryByRole('button', { name: open })).toBeNull();
  expect(screen.getByText('По замерам хватает')).toBeVisible();
});

it('не переносит расчёт между двумя точками с тем же рецептом и ключом товара', async () => {
  await boot();
  click(open);
  change('Доставка, ₽ · Альфа', '1');
  click('Готово');
  click('Сменить заведение');
  await act(async () => click('Открыть Парк'));
  await fromMenu();
  expect(area().getByLabelText('Первый поставщик')).toHaveValue('чужая цена');
  expect(area().queryByText('Альфа')).toBeNull();
  expect(area().queryByRole('link')).toBeNull();
  expect(saved().venueArchives[0].data.supplierConditions.альфа.delivery).toBe('30');
});

it.each(['подбор', 'скачивание'])('перед действием «%s» проверяет текущую копию на устройстве', async action => {
  await boot();
  click(open);
  if (action === 'скачивание') buy();
  const changed = { ...station, days: '12' };
  localStorage.setItem(LEGACY_KEY, JSON.stringify(changed));
  if (action === 'скачивание') expect(fireEvent.click(area().getByRole('link'))).toBe(false);
  else buy();
  expect(screen.getByRole('alert')).toHaveTextContent(/Расчёты на устройстве изменились/);
  expect(screen.queryByRole('region', { name: open })).toBeNull();
  expect(saved()).toEqual(changed);
});

it('отбирает только предложения с введённым наличием и при отмене восстанавливает прежнее ограничение фасовки', async () => {
  await boot();
  click(open);
  const lots = () => fireEvent.click(area().getByText('Цены, наличие и партии'));
  const only = () => fireEvent.click(area().getByLabelText('Только мои предложения с наличием'));
  const a = 'Есть, пач. · Альфа · Мята · Лес · Свежая · 10 г';
  lots();
  change(a, '1');
  inputOffer('Альфа', '10', '69,50', '2');
  click('Заменить в подборе');
  buy();
  expect(result()).toHaveTextContent('364,49 ₽');
  expect(result()).toHaveTextContent('есть цены прошлых закупок');
  only();
  expect(area().queryByRole('link')).toBeNull();
  buy();
  expect(result()).toHaveTextContent('Целого комплекта нет');
  expect(result()).toHaveTextContent('Не хватает 15 г');
  inputOffer('Берег', '12', '99,99', '1');
  change('Позиция предложения', y.key);
  click('Учесть в подборе');
  inputOffer('Берег', '15', '95,50', '1');
  change('Позиция предложения', z.key);
  click('Учесть в подборе');
  buy();
  expect(result()).toHaveTextContent('364,49 ₽');
  expect(result()).toHaveTextContent('Все цены введены для смены');
  expect(csv()).not.toContain('Покупка;');
  only();
  lots();
  expect(area().getByLabelText(a)).toHaveValue('2');
  fireEvent.click(area().getAllByRole('button', { name: 'Убрать предложение' })[0]);
  expect(area().getByLabelText(a)).toHaveValue('1');
  expect(saved()).toEqual(station);
});
