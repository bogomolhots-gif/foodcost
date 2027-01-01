// @vitest-environment jsdom
import React from 'react';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import App from './App.jsx';
import { DEFAULTS } from './calc.js';

const key = 'foodcost:station:v3';
const title = 'Перемещения между заведениями';
const station = { ...DEFAULTS, seenDemo: true, profile: { venue: 'Север', consent: true, name: 'Тест' },
  inv: { Мята: { start: '100', end: '' } }, prices: { Мята: '10' },
  venueArchives: [{ id: 'b', name: 'Юг', data: { ...DEFAULTS, seenDemo: true, inv: { Мята: { start: '50' } }, prices: { Мята: '7' } } }] };
const saved = () => JSON.parse(localStorage.getItem(key));
const dialog = () => screen.getByRole('dialog', { name: 'Перемещения' });
const click = name => fireEvent.click(screen.getByRole('button', { name }));
const input = (label, value) => fireEvent.change(within(dialog()).getByLabelText(label), { target: { value } });
const choose = (grams = '25') => { input('Аромат для перемещения', 'Мята'); input('Вес, г', grams); };
const review = () => { choose(); click('Проверить перемещение'); };
const apply = () => { review(); click('Подтвердить перемещение'); };
async function open(data = station) {
  localStorage.setItem(key, JSON.stringify(data));
  render(<App />);
  fireEvent.click(await screen.findByRole('button', { name: '2 Остатки' }));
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

it('сначала проверяет без записи, затем меняет обе точки один раз и отменяет с другой стороны после перезагрузки', async () => {
  await open();
  click(title);
  review();
  expect(dialog()).toHaveTextContent('100 г → 75 г');
  expect(dialog()).toHaveTextContent('50 г → 75 г');
  expect(dialog()).toHaveTextContent('Цена после операции · 8 ₽/г');
  expect(saved()).toEqual(station);
  click('Изменить');
  expect(within(dialog()).getByLabelText('Вес, г')).toHaveValue('25');
  click('Проверить перемещение');
  const confirm = screen.getByRole('button', { name: 'Подтвердить перемещение' });
  const put = vi.spyOn(Storage.prototype, 'setItem');
  fireEvent.click(confirm);
  fireEvent.click(confirm);
  expect(put.mock.calls.filter(([name]) => name === key)).toHaveLength(1);
  expect(dialog()).toHaveTextContent('Перемещение сохранено · Мята · 25 г');
  expect(saved().inv.Мята.start).toBe('75');
  expect(saved().venueArchives[0].data.prices.Мята).toBe('8');
  expect(saved().stockMoves).toHaveLength(1);
  cleanup();
  render(<App />);
  fireEvent.click(await screen.findByRole('button', { name: 'Сменить заведение' }));
  click('Открыть Юг');
  click('Сменить заведение');
  fireEvent.click(within(screen.getByRole('dialog', { name: 'Заведения' })).getByRole('button', { name: title }));
  expect(dialog()).toHaveTextContent('Север → Юг');
  click('Отменить перемещение');
  expect(dialog()).toHaveTextContent('75 г → 50 г');
  click('Оставить как есть');
  expect(saved().inv.Мята.start).toBe('75');
  click('Отменить перемещение');
  click('Подтвердить отмену');
  expect(dialog()).toHaveTextContent('Перемещение отменено');
  expect(saved().inv.Мята).toEqual({ start: '50' });
  expect(saved().prices.Мята).toBe('7');
  expect(saved().venueArchives[0].data.inv).toEqual(station.inv);
  expect(saved().stockMoves[0].cancelledAt).toBeTruthy();
  expect(saved().stockMoves).toEqual(saved().venueArchives[0].data.stockMoves);
  expect(screen.queryByRole('button', { name: 'Отменить перемещение' })).toBeNull();
  expect(fetch).not.toHaveBeenCalled();
});

it('не записывает неверный вес, закрытие окна и неподтверждённое перемещение', async () => {
  await open();
  click(title);
  choose('105');
  expect(dialog()).toHaveTextContent('меньше табака');
  expect(screen.getByRole('button', { name: 'Проверить перемещение' })).toBeDisabled();
  input('Вес, г', '0,01');
  click('Проверить перемещение');
  fireEvent.keyDown(dialog(), { key: 'Escape' });
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(saved()).toEqual(station);
});

it('после нового замера не разрешает перезаписать вес отменой, даже если позже убрать замер', async () => {
  await open();
  click(title);
  apply();
  click('Готово');
  const end = screen.getByLabelText('Мята: осталось');
  fireEvent.change(end, { target: { value: '60' } });
  click(title);
  choose();
  expect(dialog()).toHaveTextContent('уже начался замер');
  expect(dialog()).toHaveTextContent('Проведено · для просмотра');
  expect(screen.queryByRole('button', { name: 'Отменить перемещение' })).toBeNull();
  click('Готово');
  fireEvent.change(end, { target: { value: '' } });
  expect(saved().transferHead).toBeNull();
  click(title);
  expect(screen.queryByRole('button', { name: 'Отменить перемещение' })).toBeNull();
  expect(saved().inv.Мята.start).toBe('75');
});

it('сохраняет возможность вернуть прошлый период после обратной операции', async () => {
  await open({ ...station, inv: { Мята: { start: '130', end: '100' } } });
  await act(async () => click('Закрыть период и начать новый'));
  expect(screen.getByRole('button', { name: 'Вернуть последний период' })).toBeVisible();
  click('2 Остатки');
  click(title);
  apply();
  click('Готово');
  click('4 Отчёт');
  expect(screen.queryByRole('button', { name: 'Вернуть последний период' })).toBeNull();
  click('2 Остатки');
  click(title);
  click('Отменить перемещение');
  click('Подтвердить отмену');
  click('Готово');
  click('4 Отчёт');
  await act(async () => click('Вернуть последний период'));
  expect(saved().inv.Мята).toEqual({ start: '130', end: '100' });
  expect(saved().venueArchives[0].data.inv.Мята.start).toBe('50');
  expect(saved().stockMoves[0].cancelledAt).toBeTruthy();
});

it('если другая вкладка записала новую версию, не заменяет её и не сообщает об успехе', async () => {
  await open();
  click(title);
  review();
  const newer = { ...station, days: '17' };
  localStorage.setItem(key, JSON.stringify(newer));
  click('Подтвердить перемещение');
  expect(dialog()).toHaveTextContent('На устройстве другая версия');
  expect(dialog()).not.toHaveTextContent('Перемещение сохранено');
  expect(saved()).toEqual(newer);
  click('Готово');
  expect(screen.getByLabelText('Мята: было')).toHaveValue('100');
  expect(saved()).toEqual(newer);
});

it('единственному заведению не показывает действие, требующее второй точки', async () => {
  await open({ ...station, venueArchives: [] });
  expect(screen.queryByRole('button', { name: title })).toBeNull();
});
