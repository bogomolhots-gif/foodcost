// @vitest-environment jsdom
import React from 'react';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { afterEach, expect, it, vi } from 'vitest';
import App from './App.jsx';
import { computeShelf, DEFAULTS } from './calc.js';
import { changeLoss } from './shift-losses.js';
import { lossBasis } from './loss-basis.js';

const key = 'foodcost:station:v3';
const title = 'Потери по сменам';
const compare = 'Сравнить потери за периоды';
const older = { id: 'legacy', closedAt: '2025-01-01', days: 7 };
const prior = { id: 'first', closedAt: '2025-01-08', days: 7, preliminary: false };
const initial = { ...DEFAULTS, days: '7', venueId: 'north', seenDemo: true,
  profile: { venue: 'Зал', consent: true, name: 'Тест' },
  inv: { Мята: { start: '100', end: '55' }, Корица: { start: '45', end: '29' } },
  prices: { Мята: '10', Корица: '8' }, factHookahs: '3', history: [older] };
function log(d, key, grams) {
  return changeLoss(d, { day: '1', shift: '1', grams, key }).next;
}
function close(d, period) {
  return { ...period, losses: { ...lossBasis(d, computeShelf(d)), periodId: period.id } };
}
const history = [close(log(log(initial, 'Мята', '3'), 'Корица', '5'), prior), older];
const current = log(log({ ...initial, prices: { Мята: '12', Корица: '5' }, history }, 'Мята', '6'), 'Корица', '4');
const latest = close(current, { ...prior, id: 'second', closedAt: '2025-01-15' });
const state = { ...initial, prices: { Мята: '111' }, history: [latest, ...history] };
const saved = () => JSON.parse(localStorage.getItem(key));
const dialog = () => screen.getByRole('dialog', { name: title });
const panel = () => within(dialog());
const click = name => fireEvent.click(screen.getByRole('button', { name }));
const change = (label, value) => fireEvent.change(panel().getByLabelText(label), { target: { value } });
async function open() {
  click(title);
  fireEvent.click(await panel().findByRole('button', { name: compare }));
}
async function boot(data = state, tab = '4 Отчёт') {
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
  vi.spyOn(window, 'confirm').mockReturnValue(true);
  vi.stubGlobal('fetch', vi.fn());
  localStorage.setItem(key, JSON.stringify(data));
  render(<App/>);
  fireEvent.click(await screen.findByRole('button', { name: tab }));
}
afterEach(() => { cleanup(); localStorage.clear(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

it('после закрытия открывает сравнение с прошлым периодом, показывает смены и не мешает отмене закрытия', async () => {
  await boot(current, '2 Остатки');
  const before = saved();
  await act(async () => click('Закрыть период и начать новый'));
  const closed = saved();
  await open();
  expect(panel().getByRole('status')).toHaveTextContent('+22,00 ₽');
  expect(panel().getByRole('status')).toHaveTextContent('Влияние веса+22,00 ₽');
  expect(panel().getByRole('status')).toHaveTextContent('Влияние цены0,00 ₽');
  expect(panel().getByText('Мята').closest('summary')).toHaveTextContent('+42,00 ₽');
  fireEvent.click(panel().getByText('Мята'));
  expect(panel().getByText('Мята').closest('details')).toHaveTextContent('Влияние цены+12,00 ₽');
  expect(decodeURIComponent(panel().getByRole('link').href)).toContain('Мята;');
  click('Смены первого периода');
  expect(panel().getByLabelText('Период для потерь')).toHaveValue('1');
  expect(dialog()).toHaveTextContent('8 г · 70,00 ₽');
  expect(panel().queryByText('Исправить')).toBeNull();
  click(compare);
  expect(panel().getByRole('status')).toHaveTextContent('+22,00 ₽');
  click('К потерям');
  expect(panel().getByLabelText('Период для потерь')).toHaveValue('1');
  click('Готово');
  expect(saved()).toEqual(closed);
  await act(async () => click('Вернуть последний период'));
  expect(saved().shiftLosses).toEqual(before.shiftLosses);
  expect(saved().history).toEqual(before.history);
  expect(saved().inv).toEqual(before.inv);
  expect(fetch).not.toHaveBeenCalled();
});

it('при смене закрытий сбрасывает строки, причины и выгрузку, не заполняет старый архив', async () => {
  await boot();
  const before = saved();
  await open();
  expect(dialog()).toHaveTextContent('70,00 ₽ → 92,00 ₽');
  expect(dialog()).not.toHaveTextContent('111 ₽/г');
  change('Первое закрытие по потерям', '2');
  expect(panel().getByRole('status')).toHaveTextContent('не было ведомости');
  expect(panel().queryByRole('link')).toBeNull();
  expect(panel().queryByText('Мята')).toBeNull();
  change('Второе закрытие по потерям', '1');
  change('Первое закрытие по потерям', '1');
  expect(panel().getByLabelText('Второе закрытие по потерям')).toHaveValue('0');
  expect(panel().getByRole('status')).toHaveTextContent('+22,00 ₽');
  click('Смены второго периода');
  expect(dialog()).toHaveTextContent('10 г · 92,00 ₽');
  expect(saved()).toEqual(before);
  expect(fetch).not.toHaveBeenCalled();
});

it('не раскрывает записи другой точки даже при совпадающих идентификаторах периодов', async () => {
  await boot({ ...state, venueArchives: [{ id: 'south', name: 'Парк', data: state }] });
  await open();
  click('Готово');
  click('Сменить заведение');
  click('Открыть Парк');
  const before = saved();
  await open();
  expect(panel().getByRole('status')).toHaveTextContent('другой точке');
  expect(dialog()).not.toHaveTextContent('Мята');
  expect(panel().queryByRole('link')).toBeNull();
  expect(saved()).toEqual(before);
  click('Готово');
  click('Сменить заведение');
  click('Открыть Зал');
  await open();
  expect(panel().getByRole('status')).toHaveTextContent('+22,00 ₽');
  expect(fetch).not.toHaveBeenCalled();
});

it('отмечает пропуски отдельно от нулей и не меняет открытую ведомость после сравнения', async () => {
  const b = close(log({ ...initial, prices: {} }, 'Мята', '0'), latest);
  await boot({ ...current, history: [b, ...history], shiftLosses: null });
  const before = saved();
  await open();
  expect(panel().getByRole('status')).toHaveTextContent('позиций 1 из 2');
  expect(panel().getByRole('status')).toHaveTextContent('30,00 ₽ → 0,00 ₽');
  expect(panel().getByText('Корица').closest('details')).toHaveTextContent('Нет записи во втором периоде');
  expect(panel().getByText('Мята').closest('details')).toHaveTextContent('3 г → 0 г');
  click('К потерям');
  expect(dialog()).toHaveTextContent('Восстановить ведомость');
  expect(saved()).toEqual(before);
  expect(fetch).not.toHaveBeenCalled();
});

it('при единственной паре без прежней цены не показывает выдуманный нулевой вклад цены или веса', async () => {
  const first = close(log({ ...initial, prices: {} }, 'Мята', '0'), prior);
  const second = close(log(initial, 'Мята', '2'), latest);
  await boot({ ...state, history: [second, first] });
  await open();
  expect(panel().getByRole('status')).toHaveTextContent('Без разделения+20,00 ₽');
  expect(dialog()).not.toHaveTextContent('Влияние цены');
  expect(dialog()).not.toHaveTextContent('Влияние веса');
  expect(fetch).not.toHaveBeenCalled();
});
