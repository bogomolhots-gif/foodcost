// @vitest-environment jsdom
import React from 'react';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { afterEach, expect, it, vi } from 'vitest';
import App from './App.jsx';
import { DEFAULTS } from './calc.js';

const key = 'foodcost:station:v3';
const station = { ...DEFAULTS, profile: { venue: 'Север', consent: true, name: 'Тест' }, venueId: 'north',
  seenDemo: true, days: '7', inv: { Мята: { start: '100', end: '40' } }, prices: { Мята: '5.01' },
  purchaseTerms: { Мята: { pricePerG: 5.01, packG: 25, date: '2026-03-10' } } };
const saved = () => JSON.parse(localStorage.getItem(key));
const click = name => fireEvent.click(screen.getByRole('button', { name }));
const change = (name, value) => fireEvent.change(screen.getByLabelText(name), { target: { value } });
const open = async () => {
  click('Прогноз по рабочим дням');
  await screen.findByLabelText('Работали, дней');
};
const panel = () => within(screen.getByRole('dialog', { name: 'Прогноз закупки' }));
async function boot(patch = {}) {
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
  vi.spyOn(window, 'confirm').mockReturnValue(true);
  vi.stubGlobal('fetch', vi.fn());
  localStorage.setItem(key, JSON.stringify({ ...station, ...patch }));
  render(<App/>);
  fireEvent.click(await screen.findByRole('button', { name: '2 Остатки' }));
}
afterEach(() => {
  cleanup(); localStorage.clear(); vi.restoreAllMocks(); vi.unstubAllGlobals();
});

it('отделяет прогноз от календарной закупки, подтверждает только дни и возвращает их с закрытием', async () => {
  await boot();
  const prior = saved();
  await open();
  expect(panel().getByText('Пока нет данных для прогноза')).toBeVisible();
  expect(panel().queryByRole('link')).toBeNull();
  change('Работали, дней', '4');
  expect(panel().getByRole('status')).toHaveTextContent('65 г');
  expect(panel().getByRole('status')).toHaveTextContent('325,65 ₽');
  fireEvent.click(panel().getByRole('checkbox', { name: 'Целые пачки, если известны' }));
  expect(panel().getByRole('status')).toHaveTextContent('375,75 ₽');
  expect(decodeURIComponent(panel().getByRole('link').href)).toContain(';65;75;3;25;5,01;');
  change('Вперёд, дней', '0');
  expect(panel().getByRole('alert')).toHaveTextContent('365');
  expect(panel().queryByRole('link')).toBeNull();
  change('Вперёд, дней', '5');
  expect(saved()).toEqual(prior);
  click('Сохранить дни для закрытия');
  const approved = saved();
  expect(approved).toEqual({ ...prior, workSchedule: { venue: 'north', calendar: 7, count: 4, availability: [], verified: false } });
  click('Готово');
  await open();
  expect(panel().getByLabelText('Работали, дней')).toHaveValue('4');
  expect(panel().getByLabelText('Вперёд, дней')).toHaveValue('7');
  click('Готово');
  await act(async () => click('Закрыть период и начать новый'));
  expect(saved().workSchedule).toBeNull();
  expect(saved().history[0].workUsage).toEqual({ version: 1, venue: 'north', count: 4,
    rows: [['Мята', 4, 100000000, 0, 40000000]] });
  await act(async () => click('Вернуть последний период'));
  expect(saved().workSchedule).toEqual(approved.workSchedule);
  expect(saved().inv).toEqual(approved.inv);
  expect(saved().history).toEqual(approved.history);
  expect(fetch).not.toHaveBeenCalled();
});

it('исключает дни отсутствия, не смешивает две точки и не принимает неполную историю за продажи', async () => {
  const other = { ...DEFAULTS, inv: { Мята: { start: '80', end: '25' } } };
  await boot({ inv: { Мята: { start: '100', end: '0' } },
    venueArchives: [{ id: 'south', name: 'Юг', data: other }] });
  await open();
  change('Работали, дней', '4');
  expect(panel().getByText(/Уточните дни наличия товара/)).toBeVisible();
  fireEvent.click(panel().getByText('Мята'));
  change('Дни наличия · Мята', '6');
  expect(panel().getByRole('alert')).toHaveTextContent('превышать');
  expect(panel().queryByRole('link')).toBeNull();
  change('Дни наличия · Мята', '2');
  expect(panel().getByRole('status')).toHaveTextContent('350 г');
  click('Сохранить дни для закрытия');
  click('Готово');
  click('Сменить заведение');
  click('Открыть Юг');
  click('2 Остатки');
  await open();
  expect(panel().getByLabelText('Работали, дней')).toHaveValue('');
  expect(panel().queryByRole('link')).toBeNull();
  click('Готово');
  click('Сменить заведение');
  click('Открыть Север');
  click('2 Остатки');
  await open();
  expect(panel().getByRole('status')).toHaveTextContent('350 г');
  click('Убрать сохранённые дни');
  expect(saved().workSchedule).toBeNull();
  expect(panel().queryByRole('link')).toBeNull();
  expect(fetch).not.toHaveBeenCalled();
});
