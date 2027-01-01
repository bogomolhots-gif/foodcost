// @vitest-environment jsdom
import React from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { afterEach, expect, it, vi } from 'vitest';
import App from './App.jsx';
import { DEFAULTS } from './calc.js';
import { loadWorkForecast, loadMenuPeriods, loadVenueReport } from './report-imports.js';

vi.mock('./report-imports.js', () => ({
  loadWorkForecast: vi.fn(), loadMenuPeriods: vi.fn(), loadVenueReport: vi.fn(),
}));
afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('без связи и кода отчётов закрывает и возвращает период с рабочими днями, остатками и продажами', async () => {
  vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
  vi.spyOn(window, 'confirm').mockReturnValue(true);
  vi.stubGlobal('fetch', vi.fn());
  const key = 'foodcost:station:v3';
  const saved = () => JSON.parse(localStorage.getItem(key));
  localStorage.setItem(key, JSON.stringify({
    ...DEFAULTS, profile: { consent: true, venue: 'Север', name: 'Мастер' }, seenDemo: true,
    venueId: 'north', days: '7', inv: { Мята: { start: '100', end: '40' } }, prices: { Мята: '5.01' },
    workSchedule: { venue: 'north', calendar: 7, count: 4, availability: [], verified: false },
    menuRecipes: [{ id: 'm', name: 'Летний', price: '950', parts: [{ key: 'Мята', label: 'Мята', grams: '20' }] }],
    factHookahs: '3', menuSales: { m: '3' },
  }));
  const click = name => fireEvent.click(screen.getByRole('button', { name }));
  render(<App />);
  fireEvent.click(await screen.findByRole('button', { name: '2 Остатки' }));
  const before = saved();
  click('Прогноз по рабочим дням');
  await screen.findByText(/Нет связи\. Когда сеть вернётся/);
  click('Готово');
  expect(saved()).toEqual(before);
  await act(async () => click('Закрыть период и начать новый'));
  const period = saved().history[0];
  expect(period.workUsage.rows).toEqual([['Мята', 4, 100000000, 0, 40000000]]);
  expect(period.menuBasis.rows[0]).toMatchObject({ id: 'm', count: 3, price: 95000 });
  await act(async () => click('Вернуть последний период'));
  const restored = saved();
  for (const field of ['workSchedule', 'inv', 'history', 'menuSales', 'prices']) {
    expect(restored[field]).toEqual(before[field]);
  }
  for (const load of [loadWorkForecast, loadMenuPeriods, loadVenueReport, fetch]) expect(load).not.toHaveBeenCalled();
});
