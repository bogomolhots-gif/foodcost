// @vitest-environment jsdom
import React from 'react';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { afterEach, expect, it, vi } from 'vitest';
import App from './App.jsx';
import { DEFAULTS } from './calc.js';
import { exportCalculations } from './stations.js';

const key = 'foodcost:station:v3';
const point = { ...DEFAULTS, days: '7', seenDemo: true,
  inv: { Мята: { start: '100', end: '40' } }, prices: { Мята: '5.01' },
  menuRecipes: [{ id: 'm1', name: 'Вечер', price: '950', parts: [{ key: 'Мята', label: 'Мята', grams: '20' }] }],
  factHookahs: '2', menuSales: { m1: '2' } };
const station = { ...point, venueId: 'north', profile: { consent: true, name: 'Мастер', venue: 'Север' },
  venueArchives: [{ id: 'south', name: 'Юг', data: { ...point, menuSales: { m1: '7' }, factHookahs: '7' } }] };
const saved = () => JSON.parse(localStorage.getItem(key));
const click = name => fireEvent.click(screen.getByRole('button', { name }));
const field = name => screen.getByLabelText(name);
const change = (name, value) => fireEvent.change(field(name), { target: { value } });
const receipt = 'Аромат на полке';
const csv = 'Рецепт;Продано\nЧаша XL;3\nЧай;2';
const shelf = 'Товар;Ед.;Остаток;Цена ₽/г\nЛайм;кг;0,0625;5,01';
const recipe = 'Рецепт для «Чаша XL»';

async function open() {
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
  vi.spyOn(window, 'confirm').mockReturnValue(false);
  vi.stubGlobal('fetch', vi.fn());
  localStorage.setItem(key, JSON.stringify(station));
  render(<App/>);
  fireEvent.click(await screen.findByRole('button', { name: '2 Остатки' }));
  return saved();
}

function upload(text, deferred) {
  const file = new File([], text === csv ? 'sales.csv' : 'opening.csv');
  const bytes = new TextEncoder().encode(text).buffer;
  file.arrayBuffer = () => deferred ? deferred.promise : Promise.resolve(bytes);
  const input = text === csv ? document.querySelector('.stock-review input[type=file]')
    : field('Загрузить начальные остатки Excel или CSV');
  fireEvent.change(input, { target: { files: [file] } });
  return () => act(async () => deferred.resolve(bytes));
}
function manual() {
  click('Добавить начальные остатки');
  change(receipt, 'Груша');
  change(/^Вес на начало/, '42,5');
  change(/^Цена на начало(?! периода)/, '6,25');
}
function sales() {
  click('План и факт');
  fireEvent.click(screen.getByText('Загрузить продажи из кассы'));
}
async function match() {
  sales();
  upload(csv);
  await screen.findByLabelText(recipe);
  change(recipe, 'm1');
  change('Рецепт для «Чай»', ':skip');
  change('Чаш по кассе', '3');
}

afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('сохраняет ручную строку и таблицу начальной полки при просмотре отчёта, применяет их раздельно', async () => {
  const before = await open();
  manual();
  upload(shelf);
  await screen.findByText('Вес к записи · 62,5 г');
  click('4 Отчёт');
  click('2 Остатки');
  expect(field(receipt)).toHaveValue('Груша');
  expect(field(/^Вес на начало/)).toHaveValue('42,5');
  expect(field(/^Цена на начало(?! периода)/)).toHaveValue('6,25');
  expect(screen.getByText('Вес к записи · 62,5 г')).toBeVisible();
  expect(saved()).toEqual(before);
  click('Внести остаток');
  expect(saved().inv.Груша.start).toBe('42.5');
  expect(saved().inv.Лайм).toBeUndefined();
  click('Добавить начальные позиции');
  expect(saved().inv.Лайм.start).toBe('62.5');
  expect(saved().prices.Лайм).toBe('5.01');
  expect(screen.queryByText('Добавить начальные позиции')).toBeNull();
  expect(saved().arrivals).toEqual(before.arrivals);
  expect(fetch).not.toHaveBeenCalled();
});

it('при переходе между складом и отчётом не теряет ручные решения, исключения и контрольную сумму кассы', async () => {
  const before = await open();
  await match();
  click('История цен');
  click('План и факт');
  expect(field(recipe)).toHaveValue('m1');
  click('4 Отчёт');
  click('Продолжить сверку продаж');
  expect(field(recipe)).toHaveValue('m1');
  expect(field('Рецепт для «Чай»')).toHaveValue(':skip');
  expect(field('Чаш по кассе')).toHaveValue('3');
  expect(saved()).toEqual(before);
  click('Применить продажи');
  expect(saved().menuSales).toEqual({ m1: '3' });
  expect(saved().factHookahs).toBe('3');
  expect(saved().inv).toEqual(before.inv);
  expect(screen.queryByText('Продолжить сверку продаж')).toBeNull();
  expect(fetch).not.toHaveBeenCalled();
});

it('после отказа возвращается к свёрнутому черновику, после согласия изолирует обе точки даже с общими ID меню', async () => {
  const before = await open();
  manual();
  click('Свернуть начальные остатки');
  await match();
  click('4 Отчёт');
  click('Сменить заведение');
  const venues = within(screen.getByRole('dialog', { name: 'Заведения' }));
  expect(venues.getByText('Не внесено в расчёт')).toBeVisible();
  await act(async () => click('Открыть Юг'));
  expect(window.confirm).toHaveBeenLastCalledWith(expect.stringMatching(/Начальные остатки.*Продажи из файла/));
  expect(saved()).toEqual(before);
  click('Проверить начальные остатки');
  expect(screen.getByRole('region', { name: 'Начальные остатки' })).toHaveFocus();
  expect(field(receipt)).toHaveValue('Груша');
  expect(field(recipe)).toHaveValue('m1');
  click('Сменить заведение');
  window.confirm.mockReturnValueOnce(true);
  await act(async () => click('Открыть Юг'));
  expect(saved().venueId).toBe('south');
  expect(saved().venueArchives[0].data.menuSales).toEqual(before.menuSales);
  click('2 Остатки');
  click('Добавить начальные остатки');
  expect(field(receipt)).toHaveValue('');
  click('План и факт');
  expect(field('Продано · Вечер')).toHaveValue('7');
  expect(screen.queryByText('Применить продажи')).toBeNull();
  click('Сменить заведение');
  await act(async () => click('Открыть Север'));
  expect(window.confirm).toHaveBeenCalledTimes(2);
  click('2 Остатки');
  click('Добавить начальные остатки');
  expect(field(receipt)).toHaveValue('');
  expect(saved().inv).toEqual(before.inv);
});

it('не записывает черновик в закрытие периода и не показывает в новом периоде', async () => {
  const before = await open();
  manual();
  await match();
  await act(async () => click('Закрыть период и начать новый'));
  expect(window.confirm).toHaveBeenLastCalledWith(expect.stringMatching(/Начальные остатки.*Продажи из файла/));
  expect(saved()).toEqual(before);
  expect(field(recipe)).toHaveValue('m1');
  window.confirm.mockReturnValueOnce(true);
  await act(async () => click('Закрыть период и начать новый'));
  expect(saved().history[0].factHookahs).toBe(2);
  expect(saved().inv.Груша).toBeUndefined();
  expect(JSON.stringify(saved())).not.toMatch(/Груша|Чаша XL|sales\.csv/);
  expect(screen.queryByText('Проверить начальные остатки')).toBeNull();
  expect(screen.queryByText('Продолжить сверку продаж')).toBeNull();
});

it('не принимает запоздалое согласие после редактирования той же строки или кассы', async () => {
  const before = await open();
  manual();
  await match();
  for (const [label, value] of [[receipt, 'Яблоко'], ['Чаш по кассе', '9']]) {
    const request = Promise.withResolvers();
    window.confirm.mockReturnValueOnce(request.promise);
    click('Закрыть период и начать новый');
    change(label, value);
    await act(async () => request.resolve(true));
    expect(saved()).toEqual(before);
    expect(field(label)).toHaveValue(value);
  }
});

it('не переносит старые загрузки через подтверждённое переключение на другую точку и обратно', async () => {
  await open();
  click('Добавить начальные остатки');
  const oldOpening = upload(shelf, Promise.withResolvers());
  sales();
  const oldSales = upload(csv, Promise.withResolvers());
  click('4 Отчёт');
  click('Сменить заведение');
  window.confirm.mockReturnValueOnce(true);
  await act(async () => click('Открыть Юг'));
  expect(window.confirm).toHaveBeenLastCalledWith(expect.stringMatching(/Начальные остатки.*Продажи из файла/));
  click('Сменить заведение');
  await act(async () => click('Открыть Север'));
  click('2 Остатки');
  manual();
  await match();
  await oldOpening();
  await oldSales();
  expect(screen.queryByText('Добавить начальные позиции')).toBeNull();
  expect(field(receipt)).toHaveValue('Груша');
  expect(field(recipe)).toHaveValue('m1');
  expect(saved().menuSales).toEqual(point.menuSales);
});

it('дожидается чтения в отчёте, возвращает оба файла и проверяет дубли при изменении полки', async () => {
  const before = await open();
  click('Добавить начальные остатки');
  const finishOpening = upload(shelf, Promise.withResolvers());
  sales();
  const finishSales = upload(csv, Promise.withResolvers());
  click('4 Отчёт');
  await finishOpening();
  await finishSales();
  expect(saved()).toEqual(before);
  click('Проверить начальные остатки');
  expect(field(recipe)).toHaveValue('');
  expect(screen.getByRole('button', { name: 'Добавить начальные позиции' })).toBeEnabled();
  change(receipt, 'Лайм');
  change(/^Вес на начало/, '50');
  click('Внести остаток');
  expect(screen.getByText(/Лайм · позиция уже на полке/)).toBeVisible();
  expect(screen.getByRole('button', { name: 'Добавить начальные позиции' })).toBeDisabled();
  expect(saved().inv.Лайм.start).toBe('50');
});

it('при смене длительности не применяет старую сверку, позволяет вернуть прежний срок или разобрать файл заново', async () => {
  await open();
  await match();
  change(/^Сколько дней прошло/, '8');
  expect(screen.getByText(/Изменился период/)).toBeVisible();
  expect(screen.queryByText('Применить продажи')).toBeNull();
  change(/^Сколько дней прошло/, '7');
  expect(field(recipe)).toHaveValue('m1');
  expect(field('Чаш по кассе')).toHaveValue('3');
  change(/^Сколько дней прошло/, '6');
  click('Сверить файл заново');
  expect(field(recipe)).toHaveValue('');
  expect(screen.getByRole('button', { name: 'Применить продажи' })).toBeDisabled();
  expect(saved().menuSales).toEqual(point.menuSales);
});

it('убирает предупреждения после отмены и не требует согласия из-за автоматически оставленного бренда', async () => {
  await open();
  manual();
  click('Очистить строку остатка');
  change(receipt, 'Лимон');
  change(/^Бренд аромата/, 'Пример');
  change(/^Вес на начало/, '25');
  click('Внести остаток');
  expect(field(/^Бренд аромата/)).toHaveValue('Пример');
  await match();
  click('Отменить импорт');
  click('Сменить заведение');
  await act(async () => click('Открыть Юг'));
  expect(window.confirm).not.toHaveBeenCalled();
  expect(saved().venueId).toBe('south');
});

it('добавление копии отдельной точкой сохраняет оба черновика, замена расчётов сбрасывает только после подтверждения', async () => {
  await open();
  manual();
  await match();
  const preview = async () => {
    click('Профиль');
    const file = new File([], 'copy.json');
    file.text = async () => JSON.stringify(exportCalculations(station));
    fireEvent.change(field('Выбрать файл копии'), { target: { files: [file] } });
    await screen.findByText('Заменить расчёты');
  };
  await preview();
  await act(async () => click('Добавить как отдельные заведения'));
  click('Готово');
  expect(field(recipe)).toHaveValue('m1');
  expect(field(receipt)).toHaveValue('Груша');
  expect(JSON.stringify(saved())).not.toMatch(/Груша|Чаша XL|sales\.csv/);
  await preview();
  await act(async () => click('Заменить расчёты'));
  expect(window.confirm).toHaveBeenLastCalledWith(expect.stringMatching(/Начальные остатки.*Продажи из файла/));
  expect(field(receipt)).toHaveValue('Груша');
  window.confirm.mockReturnValueOnce(true);
  await act(async () => click('Заменить расчёты'));
  click('Готово');
  expect(screen.queryByText('Применить продажи')).toBeNull();
  click('Добавить начальные остатки');
  expect(field(receipt)).toHaveValue('');
});

it('не меняет фокус поля ручной кассы при вводе цифр по одной', async () => {
  await open();
  click('План и факт');
  const input = field('Итого по кассе, шт.');
  input.focus();
  for (const value of ['4', '42', '421']) {
    fireEvent.change(input, { target: { value } });
    expect(input).toHaveFocus();
    expect(saved().factHookahs).toBe(value);
  }
});
