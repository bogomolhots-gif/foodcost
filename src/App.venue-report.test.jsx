// @vitest-environment jsdom
import React from 'react';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import App from './App.jsx';
import { DEFAULTS } from './calc.js';

const key = 'foodcost:station:v3';
const label = 'Сводка сети по периодам';
const north = { id: 'a', closedAt: '2026-12-29', days: 7, salesRecorded: true, factHookahs: 10,
  unmeasuredCount: 0, preliminary: false,
  soldMenu: { revenue: 10000, cost: 3000, remaining: 7000, foodCost: 30, afterCount: 6800 } };
const south = { ...north, id: 'b', factHookahs: 30,
  soldMenu: { revenue: 30000, cost: 6000, remaining: 24000, foodCost: 20, afterCount: 24100 } };
const station = { ...DEFAULTS, profile: { venue: 'Север', consent: true, name: 'Тест' }, seenDemo: true,
  history: [{ ...north, closedAt: '2026-12-30' }, north],
  venueArchives: [{ id: 'park', name: 'Парк', data: { ...DEFAULTS, history: [south] } },
    { id: 'east', name: 'Восток', data: { ...DEFAULTS, history: [{ ...north, days: 3 }] } }] };
const click = name => fireEvent.click(screen.getByRole('button', { name }));
const saved = () => JSON.parse(localStorage.getItem(key));
const dialog = () => screen.getByRole('dialog', { name: label });
const report = () => within(dialog());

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

it('выбирает общую дату, показывает вклад и сбрасывает временный отбор при смене периода', async () => {
  await open({ factHookahs: 'ошибка' });
  const before = saved();
  click(label);
  await report().findByRole('combobox');
  const select = report().getByRole('combobox', { name: 'Период для сводки сети' });
  expect(select).toHaveValue('2026-12-29/7');
  expect(report().getByRole('region', { name: 'Общий результат' })).toHaveTextContent('22,75%');
  expect(dialog()).toHaveTextContent('30 900 ₽');
  expect(dialog()).toHaveTextContent('Другой срок в этот день · 3 дн.');
  expect(decodeURIComponent(report().getByRole('link').href)).toContain('Север;2026-12-29;7;Учтено;10;10000;3000;3200;6800');
  fireEvent.click(report().getByText('Север', { selector: 'b' }));
  expect(report().getByText('Доля выручки · 25%')).toBeVisible();
  fireEvent.click(report().getByText('Отбор точек'));
  fireEvent.click(report().getByLabelText('Учитывать «Север»'));
  expect(report().queryByRole('link')).toBeNull();
  expect(dialog()).toHaveTextContent('хотя бы две точки');
  fireEvent.change(select, { target: { value: '2026-12-30/7' } });
  expect(dialog()).toHaveTextContent('В этот день нет закрытия');
  expect(report().queryByRole('link')).toBeNull();
  fireEvent.change(select, { target: { value: '2026-12-29/7' } });
  expect(report().getByRole('link')).toBeVisible();
  expect(report().getByLabelText('Учитывать «Север»')).toBeChecked();
  fireEvent.keyDown(dialog(), { key: 'Escape' });
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(saved()).toEqual(before);
  expect(fetch).not.toHaveBeenCalled();
});

it('открывается из списка заведений и объясняет пустую историю', async () => {
  await open({ history: [], venueArchives: [{ id: 'park', name: 'Парк', data: DEFAULTS }] });
  click('Сменить заведение');
  const venues = within(screen.getByRole('dialog', { name: 'Заведения' }));
  expect(venues.getByRole('button', { name: 'Сравнить заведения' })).toBeVisible();
  fireEvent.click(venues.getByRole('button', { name: label }));
  expect(await report().findByText('Нет закрытых периодов с датой и длительностью.')).toBeVisible();
  expect(report().queryByRole('combobox')).toBeNull();
  expect(report().queryByRole('link')).toBeNull();
  click('Готово');
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(fetch).not.toHaveBeenCalled();
});

it('не добавляет кнопку сети единственной точке', async () => {
  await open({ venueArchives: [] });
  expect(screen.queryByRole('button', { name: label })).toBeNull();
  click('Профиль');
  click('Заведения');
  expect(screen.queryByRole('button', { name: label })).toBeNull();
});

it('показывает факторы по общим точкам, меняет базу и отбор только в окне сравнения', async () => {
  const first = { ...north, id: 'old-n', closedAt: '2026-12-22' };
  const second = { ...south, id: 'old-s', closedAt: first.closedAt };
  const recent = { ...north, factHookahs: 12, soldMenu: {
    revenue: 12600, cost: 3900, remaining: 8700, afterCount: 8350, foodCost: 30.95,
  } };
  const old = { ...first, id: 'oldest', closedAt: '2026-12-15' };
  await open({ history: [recent, first, old], venueArchives: [
    { id: 'park', name: 'Парк', data: { ...DEFAULTS, history: [south, second] } },
    { id: 'east', name: 'Восток', data: { ...DEFAULTS, history: [north] } },
  ] });
  const before = saved();
  click(label);
  await report().findByRole('combobox');
  click('Сравнить два периода');
  const totals = () => report().getByRole('region', { name: 'Изменение по общим точкам' });
  expect(totals()).toHaveTextContent('Сопоставимые точки · 2 из 3');
  expect(totals()).toHaveTextContent('+1 550 ₽');
  expect(totals()).toHaveTextContent('Число продаж+1 360 ₽');
  expect(totals()).toHaveTextContent('Отклонение от норм-110 ₽');
  expect(decodeURIComponent(report().getByRole('link').href)).toContain(';1360;600;-300;-110;1550');
  fireEvent.click(report().getByText('Север', { selector: 'b' }));
  expect(report().getByText(/Сверьте граммовки/)).toBeVisible();
  fireEvent.click(report().getByText('Отбор точек'));
  fireEvent.click(report().getByLabelText('Учитывать «Север»'));
  expect(totals()).toHaveTextContent('хотя бы две');
  expect(report().queryByRole('link')).toBeNull();
  click('Вернуть все отметки');
  const previous = report().getByLabelText('Более раннее закрытие');
  fireEvent.change(previous, { target: { value: '2026-12-15/7' } });
  expect(dialog()).toHaveTextContent('периодами · 7 дн.');
  expect(totals()).toHaveTextContent('1 из 3');
  expect(report().queryByRole('link')).toBeNull();
  click('К сводке за один период');
  expect(report().getByRole('link')).toHaveTextContent('Скачать сводку сети CSV');
  click('Готово');
  expect(saved()).toEqual(before);
  expect(fetch).not.toHaveBeenCalled();
});

it('объясняет отсутствие подходящей даты и возвращается к сводке при смене верхнего периода', async () => {
  await open();
  click(label);
  const selected = await report().findByRole('combobox');
  click('Сравнить два периода');
  expect(dialog()).toHaveTextContent('Нет более раннего закрытия');
  expect(report().queryByRole('link')).toBeNull();
  fireEvent.change(selected, { target: { value: '2026-12-30/7' } });
  expect(report().getByRole('button', { name: 'Сравнить два периода' })).toBeVisible();
  expect(dialog()).toHaveTextContent('Учтено заведений · 1 из 3');
});

it('позволяет исключить дубликат прежней сводки даже без нового закрытия у копии', async () => {
  const prior = { ...north, id: 'old-n', closedAt: '2026-12-22' };
  await open({ history: [north, prior], venueArchives: [
    { id: 'park', name: 'Парк', data: { ...DEFAULTS, history: [south, { ...south, id: 'old-s', closedAt: prior.closedAt }] } },
    { id: 'copy', name: 'Копия', data: { ...DEFAULTS, history: [prior] } },
  ] });
  click(label);
  await report().findByRole('combobox');
  click('Сравнить два периода');
  expect(dialog()).toHaveTextContent('Совпадает с копией');
  expect(report().queryByRole('link')).toBeNull();
  fireEvent.click(report().getByText('Отбор точек'));
  fireEvent.click(report().getByLabelText('Учитывать «Копия»'));
  expect(report().getByRole('link')).toHaveTextContent('Скачать сравнение CSV');
  expect(dialog()).toHaveTextContent('Сопоставимые точки · 2 из 3');
});

it('включает все точки в расчёт и CSV даже при свёрнутом списке', async () => {
  const venueArchives = Array.from({ length: 10 }, (_, i) => ({ id: 'p' + i, name: 'Точка ' + i,
    data: { ...DEFAULTS, history: [{ ...south, id: 'archive-' + i }] } }));
  await open({ venueArchives });
  click(label);
  await report().findByRole('combobox');
  expect(dialog()).toHaveTextContent('Учтено заведений · 11 из 11');
  expect(report().getByRole('region')).toHaveTextContent('310 000 ₽');
  expect(decodeURIComponent(report().getByRole('link').href).split('\r\n')).toHaveLength(12);
  expect(report().queryByText('Точка 9', { selector: 'b' })).toBeNull();
  click('Ещё точки · 3');
  expect(report().getByText('Точка 9', { selector: 'b' })).toBeVisible();
});

it('объединяет два настоящих закрытия и перестаёт учитывать отменённое', async () => {
  const current = { ...DEFAULTS, seenDemo: true, inv: { Мята: { start: '100', end: '55' } },
    prices: { Мята: '10' }, menuRecipes: [{ id: 'm', name: 'Лето', price: '900',
      parts: [{ key: 'Мята', label: 'Мята', grams: '20' }] }], factHookahs: '2', menuSales: { m: '2' } };
  const park = { ...current, inv: { Мята: { start: '100', end: '60' } } };
  await open({ ...current, profile: station.profile, venueArchives: [{ id: 'park', name: 'Парк', data: park }] });
  click('2 Остатки');
  await act(async () => click('Закрыть период и начать новый'));
  expect(saved().history[0].soldMenu.afterCount).toBe(1221);
  click('Сменить заведение');
  click('Открыть Парк');
  click('2 Остатки');
  await act(async () => click('Закрыть период и начать новый'));
  click(label);
  await report().findByRole('combobox');
  expect(report().getByRole('region')).toHaveTextContent('Выручка по меню3 600 ₽');
  expect(report().getByRole('region')).toHaveTextContent('Затраты с замерами1 108 ₽');
  expect(report().getByRole('region')).toHaveTextContent('Разница затрат+50 ₽');
  expect(report().getByRole('region')).toHaveTextContent('30,78%');
  click('Готово');
  await act(async () => click('Вернуть последний период'));
  click('4 Отчёт');
  click(label);
  await report().findByRole('combobox');
  expect(report().queryByRole('link')).toBeNull();
  expect(dialog()).toHaveTextContent('Учтено заведений · 1 из 2');
});
