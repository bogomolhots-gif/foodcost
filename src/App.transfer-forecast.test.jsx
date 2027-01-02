// @vitest-environment jsdom
import React from 'react';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { afterEach, expect, it, vi } from 'vitest';
import App from './App.jsx';
import { DEFAULTS, receiptFlavor } from './calc.js';
import { LEGACY_KEY } from './storage.js';

const key = receiptFlavor({ name: 'Мята', brand: 'A' }).key;
const initial = (venue, opening, used) => ({
  ...DEFAULTS, seenDemo: true, inv: { [key]: { start: String(opening), end: '' } }, prices: { [key]: '8' },
  history: [{ id: 'closed', closedAt: '2026-10-12', days: 7,
    workUsage: { version: 1, venue, count: 4, rows: [[key, 4, (opening + used) * 1e6, 0, opening * 1e6]] } }],
});
const state = { ...initial('primary', 10, 40), profile: { consent: true, venue: 'Зал', name: 'Тест' },
  venueArchives: [{ id: 'park', name: 'Парк', data: initial('park', 50, 40) }] };
const saved = () => JSON.parse(localStorage.getItem(LEGACY_KEY));
const dialog = () => screen.getByRole('dialog', { name: 'Перемещения' });
const section = () => screen.getByRole('region', { name: 'Запас других точек' });
const click = name => fireEvent.click(screen.getByRole('button', { name }));
const field = (name, value) => fireEvent.change(screen.getByLabelText(name), { target: { value } });
const open = 'Покрыть дефицит из других точек';
const back = 'К ручному вводу и истории';
const confirm = 'Подтвердить перемещение';

async function boot(data = state) {
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
  vi.stubGlobal('fetch', vi.fn());
  localStorage.setItem(LEGACY_KEY, JSON.stringify(data));
  render(<App/>);
  fireEvent.click(await screen.findByRole('button', { name: '2 Остатки' }));
  click('Перемещения между заведениями');
  field('Вес, г', '12,5');
  click(open);
  await screen.findByLabelText('Резерв, дн.');
}
afterEach(() => {
  cleanup(); localStorage.clear(); vi.restoreAllMocks(); vi.unstubAllGlobals();
});

it('не пишет до подтверждения, сохраняет черновик и пересчитывает резерв, остаток и историю', async () => {
  await boot();
  expect(section()).toHaveTextContent('Дефицит60 г');
  expect(section()).toHaveTextContent('Останется покрыть20 г');
  const put = vi.spyOn(Storage.prototype, 'setItem');
  field('Резерв, дн.', '2');
  expect(section()).toHaveTextContent('Останется покрыть30 г');
  field('Для нас, дн.', '3');
  click(/Проверить 20 г из «Парк»/);
  expect(dialog()).toHaveTextContent('50 г → 30 г');
  expect(dialog()).toHaveTextContent('10 г → 30 г');
  click('Назад к расчёту');
  expect(screen.getByLabelText('Резерв, дн.')).toHaveValue('2');
  field('Резерв, дн.', '1,5');
  expect(section()).toHaveTextContent('от 1 до 365');
  expect(within(section()).queryByRole('button', { name: /Проверить .* из/ })).toBeNull();
  click(back);
  expect(screen.getByLabelText('Вес, г')).toHaveValue('12,5');
  click(open);
  click(/Проверить 40 г из «Парк»/);
  expect(saved()).toEqual(state);
  expect(put).not.toHaveBeenCalled();
  const submit = screen.getByRole('button', { name: confirm });
  fireEvent.click(submit);
  fireEvent.click(submit);
  expect(put.mock.calls.filter(([name]) => name === LEGACY_KEY)).toHaveLength(1);
  expect(saved().inv[key].start).toBe('50');
  expect(saved().venueArchives[0].data.inv[key].start).toBe('10');
  expect(saved().history).toEqual(state.history);
  expect(section()).toHaveTextContent('Нет запаса сверх резерва');
  expect(section()).toHaveTextContent('Останется покрыть20 г');
  click(back);
  expect(dialog()).toHaveTextContent('Парк → Зал');
  click('Отменить перемещение');
  click('Подтвердить отмену');
  expect(saved().inv).toEqual(state.inv);
  expect(saved().venueArchives[0].data.inv).toEqual(state.venueArchives[0].data.inv);
  expect(saved().stockMoves[0].cancelledAt).toBeTruthy();
  expect(fetch).not.toHaveBeenCalled();
});

it.each(['storage', 'focus', 'confirm'])('скрывает устаревшие подсказки при изменении копии · %s', async mode => {
  await boot();
  click(/Проверить 40 г из/);
  const updated = { ...state, days: '17' };
  localStorage.setItem(LEGACY_KEY, JSON.stringify(updated));
  if (mode === 'confirm') click(confirm);
  else fireEvent(window, new Event(mode));
  expect(dialog()).toHaveTextContent('Расчёт недоступен');
  expect(screen.queryByRole('button', { name: confirm })).toBeNull();
  expect(saved()).toEqual(updated);
});
it('не называет пропущенную историю нулевым дефицитом и не переносит остаток', async () => {
  const old = { ...state, history: [{ id: 'old', days: 70, top: [{ name: 'Мята', used: 700 }] }] };
  await boot(old);
  const total = within(section()).getByRole('status');
  expect(total).toHaveTextContent('нет данных для расчёта');
  expect(total).not.toHaveTextContent('0 г');
  expect(section()).toHaveTextContent('Нет замера с днями');
  fireEvent.keyDown(dialog(), { key: 'Escape' });
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(saved()).toEqual(old);
});
