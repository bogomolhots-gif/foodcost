// @vitest-environment jsdom
import React from 'react';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import App from './App.jsx';
import { DEFAULTS } from './calc.js';
import { issueCountSheet } from './count-sheets.js';

const key = 'foodcost:station:v3';
const title = 'Журнал действий';
const at = '2027-01-02T09:00:00.000Z';
const station = { ...DEFAULTS, seenDemo: true, profile: { venue: 'Север', consent: true, name: 'Пользователь', phone: '71234567' },
  inv: { Мята: { start: '100' }, Киви: { start: '80' } }, prices: { Мята: '12', Киви: '17' },
  venueArchives: [{ id: 'b', name: 'Юг', data: { ...DEFAULTS, actionLog: [{ kind: 'newRecipe', product: 'Чужое меню', at }] } }] };
const saved = () => JSON.parse(localStorage.getItem(key));
const dialog = () => screen.getByRole('dialog', { name: title });
const log = () => within(dialog());
const click = name => fireEvent.click(screen.getByRole('button', { name }));
const change = (field, value) => fireEvent.change(field, { target: { value } });
const openLog = () => { click('4 Отчёт'); click(title); };
async function open(data = station) {
  localStorage.setItem(key, JSON.stringify(data));
  render(<App />);
  await screen.findByRole('button', { name: '4 Отчёт' });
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

it('не создаёт событий просмотра и не показывает другие заведения или данные профиля', async () => {
  await open();
  openLog();
  expect(dialog()).toHaveTextContent('Пока нет записей');
  expect(dialog()).not.toHaveTextContent(/Юг|Чужое меню|Пользователь|71234567/u);
  fireEvent.keyDown(dialog(), { key: 'Escape' });
  expect(saved()).toEqual(station);
  click('Сменить заведение');
  click('Открыть Юг');
  click('Профиль');
  fireEvent.click(within(screen.getByRole('dialog', { name: 'Профиль' })).getByRole('button', { name: title }));
  expect(dialog()).toHaveTextContent('Чужое меню');
  expect(dialog()).not.toHaveTextContent(/Север|Пользователь|71234567/u);
  expect(fetch).not.toHaveBeenCalled();
});

it('группирует ручной замер за один ввод, сохраняет его после перезагрузки и показывает очистку', async () => {
  await open();
  click('2 Остатки');
  const field = screen.getByLabelText('Мята: осталось');
  fireEvent.focus(field);
  change(field, '1');
  change(field, '18');
  change(field, '18,5');
  fireEvent.blur(field);
  expect(saved().actionLog).toHaveLength(1);
  expect(saved().actionLog[0]).toMatchObject({ kind: 'measurement', product: 'Мята', was: null, now: 18.5 });
  expect(saved().inv.Мята.end).toBe('18,5');
  cleanup();
  await open(saved());
  openLog();
  expect(dialog()).toHaveTextContent('Осталось · пусто → 18,5 г');
  click('Готово');
  click('2 Остатки');
  change(screen.getByLabelText('Мята: осталось'), '');
  openLog();
  expect(dialog()).toHaveTextContent('Осталось · 18,5 г → пусто');
});

it('записывает только совершённые действия с поставкой и сохраняет их после удаления строки', async () => {
  await open();
  click('1 Приход');
  change(screen.getByLabelText(/^Цена пачки/u), '500');
  change(screen.getByLabelText('Аромат в строке поставки'), 'Лайм');
  expect(saved().actionLog).toEqual([]);
  click('Добавить аромат');
  click('Исправить поставку Лайм');
  change(screen.getByLabelText(/^Вес поставки/u), '180');
  click('Отменить исправление');
  expect(saved().actionLog).toHaveLength(1);
  click('Исправить поставку Лайм');
  change(screen.getByLabelText(/^Вес поставки/u), '180');
  change(screen.getByLabelText(/^Сумма поставки/u), '450');
  click('Сохранить поставку');
  openLog();
  expect(log().getAllByText('Исправлена поставка')).toHaveLength(1);
  fireEvent.click(log().getByText('Исправлена поставка'));
  expect(log().getByText(/250.*180/u)).toBeVisible();
  expect(log().getByText(/500.*450/u)).toBeVisible();
  click('Готово');
  click('1 Приход');
  click('Удалить поставку');
  expect(saved().arrivals).toEqual([]);
  openLog();
  expect(dialog()).toHaveTextContent('Удалена поставка');
  expect(dialog()).toHaveTextContent('Добавлена поставка');
  expect(saved().actionLog).toHaveLength(3);
});

it('выдаёт лист, возвращает к этому листу из журнала без новой записи и фиксирует отзыв', async () => {
  await open();
  click('2 Остатки');
  click('Совместная инвентаризация');
  click('Выдать лист замеров');
  fireEvent.click(screen.getByLabelText('Мята'));
  click('Создать лист · 1');
  const before = saved();
  const code = before.countSheets[0].id.slice(-6).toUpperCase();
  expect(before.actionLog).toHaveLength(1);
  click('Готово');
  openLog();
  click('Открытые листы · 1');
  expect(log().getAllByText('Выдан лист')).toHaveLength(1);
  fireEvent.click(log().getByText('Выдан лист'));
  click('Открыть лист ' + code);
  const delivery = screen.getByRole('dialog', { name: 'Совместная инвентаризация' });
  expect(delivery).toHaveTextContent('Лист ' + code + ' · 1 поз.');
  expect(within(delivery).getByRole('link')).toBeVisible();
  expect(saved()).toEqual(before);
  click('Отозвать лист');
  click('Подтвердить отзыв');
  click('Готово');
  click(title);
  expect(dialog()).toHaveTextContent('Лист отозван');
  expect(log().getByRole('button', { name: 'Открытые листы · 0' })).toBeDisabled();
  expect(saved().inv).toEqual(station.inv);
  expect(fetch).not.toHaveBeenCalled();
});

it('не открывает другой лист при нескольких одновременных заданиях', async () => {
  let seq = 0;
  const newId = () => 'temporary-sheet-' + String(++seq).padStart(6, '0');
  const first = issueCountSheet(station, ['Мята'], newId, at);
  const second = issueCountSheet(first.next, ['Киви'], newId, at);
  await open(second.next);
  openLog();
  change(log().getByLabelText('Поиск по журналу'), '000001');
  fireEvent.click(log().getByText('Выдан лист'));
  click('Открыть лист 000001');
  const link = screen.getByRole('link', { name: 'Скачать лист JSON' });
  const task = JSON.parse(decodeURIComponent(link.href.split(',')[1]));
  expect(task.id).toBe(first.sheet.id);
  expect(task.rows[0].name).toBe('Мята');
  expect(saved()).toEqual(second.next);
});

it('открывает сохранённый итог, после возврата периода сохраняет факт закрытия без повторов', async () => {
  await open({ ...station, inv: { Мята: { start: '100', end: '25' } } });
  click('2 Остатки');
  await act(async () => click('Закрыть период и начать новый'));
  const closed = saved();
  click(title);
  expect(log().getAllByText('Период закрыт')).toHaveLength(1);
  fireEvent.click(log().getByText('Период закрыт'));
  click('Посмотреть итоги периода');
  expect(screen.getByRole('dialog', { name: 'Итоги периода' })).toHaveTextContent('Север');
  click('Готово');
  expect(saved()).toEqual(closed);
  await act(async () => click('Вернуть последний период'));
  openLog();
  expect(dialog()).toHaveTextContent('Возвращён прошлый период');
  expect(dialog()).toHaveTextContent('Итоги уже отсутствуют в истории.');
  expect(saved().inv.Мята).toEqual({ start: '100', end: '25' });
});

it('фильтрует весь набор по периоду, категории и названию и сбрасывает отбор', async () => {
  const events = Array.from({ length: 14 }, (_, i) => ({ kind: 'newRecipe', product: 'Чаша ' + (i + 1), at }));
  await open({ ...station, actionLog: events, history: [{ days: 7, closedAt: '2026-12-29' }] });
  openLog();
  expect(log().getAllByRole('listitem')).toHaveLength(10);
  click('Ещё действия · 5');
  expect(log().getAllByRole('listitem')).toHaveLength(15);
  change(log().getByLabelText('Вид действия'), 'menu');
  change(log().getByLabelText('Поиск по журналу'), 'Чаша 14');
  expect(log().getAllByRole('listitem')).toHaveLength(1);
  click('Сбросить');
  fireEvent.click(log().getByText('Даты'));
  change(log().getByLabelText('Начало отбора'), '2026-12-29');
  change(log().getByLabelText('Конец отбора'), '2026-12-29');
  expect(log().getByText('Период закрыт')).toBeVisible();
  expect(log().getAllByRole('listitem')).toHaveLength(1);
  change(log().getByLabelText('Начало отбора'), '2027-01-01');
  expect(log().getByRole('alert')).toHaveTextContent('Конец периода раньше начала');
});
