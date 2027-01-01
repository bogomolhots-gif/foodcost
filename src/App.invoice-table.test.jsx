// @vitest-environment jsdom
import React from 'react';
import { cleanup, fireEvent, render, screen, within, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import App from './App.jsx';
import { DEFAULTS } from './calc.js';

const key = 'foodcost:station:v3';
const station = { ...DEFAULTS, seenDemo: true, profile: { consent: true, venue: 'Север', name: 'Проба', phone: '80000000' },
  inv: { Лайм: { start: '100' } }, venueArchives: [{ id: 'b', name: 'Юг', data: { ...DEFAULTS } }] };
const manual = 'Поставка;;;;\nПозиция;Шкала;Объём;Норма;К оплате\nМята;кг;0,125;;900,50\nЧай;порц.;3;20;525,25\nИтого;;;;1425,75';
const read = () => JSON.parse(localStorage.getItem(key));
const click = name => fireEvent.click(screen.getByRole('button', { name }));
const change = (label, value) => fireEvent.change(screen.getByLabelText(new RegExp('^' + label)), { target: { value } });
const preview = () => click('Показать, что получилось');
const mapping = () => screen.getByRole('region', { name: 'Что в каких колонках' });
async function upload(text, name = 'Учебная.csv') {
  const file = new File([text], name, { type: 'text/csv' });
  file.arrayBuffer = async () => new TextEncoder().encode(text).buffer;
  fireEvent.change(screen.getByLabelText('Выбрать Excel или CSV'), { target: { files: [file] } });
  await screen.findByText('Что в каких колонках');
}
async function open() {
  render(<App />);
  fireEvent.click(await screen.findByRole('button', { name: '1 Приход' }));
}
const assign = () => {
  change('Строка заголовка', '1');
  change('Название', '0');
  change('Вес или количество', '2');
  change('Колонка единиц', '1');
  change('Вес порции, г', '3');
};

beforeEach(() => {
  localStorage.clear();
  localStorage.setItem(key, JSON.stringify(station));
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
  vi.spyOn(window, 'confirm').mockReturnValue(false);
  vi.stubGlobal('fetch', vi.fn());
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('даёт сверить образец, сменить заголовок и сбрасывает предыдущую разметку', async () => {
  await open();
  await upload(manual);
  expect(screen.getByLabelText('Строка заголовка')).toHaveValue('-1');
  assign();
  fireEvent.click(screen.getByText('Посмотреть строки файла'));
  const sample = await screen.findByLabelText(/Строка из/u);
  expect(sample).toHaveValue(3);
  expect(mapping()).toHaveTextContent('900,50');
  fireEvent.change(sample, { target: { value: '2' } });
  click('Это заголовок');
  expect(screen.getByLabelText('Название')).toHaveValue('');
  expect(screen.getByLabelText('Колонка единиц')).toHaveValue('');
  expect(read()).toEqual(station);
  fireEvent.click(within(mapping()).getByRole('button', { name: 'Отменить' }));
  expect(read()).toEqual(station);
});

it('сверяет сумму и порции, сохраняет назначение при возврате и проводит накладную только по кнопке', async () => {
  await open();
  await upload(manual);
  assign();
  change('Сумма по документу', '1425');
  preview();
  expect(screen.getByRole('status')).toHaveTextContent('Итог не совпал');
  expect(read()).toEqual(station);
  change('Сумма по документу', '1 425,75');
  preview();
  const card = screen.getByRole('region', { name: 'Нашлось позиций: 2' });
  expect(card).toHaveTextContent('Сумма совпала с документом');
  expect(card).toHaveTextContent('Стр. 4 · 3 порц. × 20 г');
  expect(card).toHaveTextContent('185,00 г');
  expect(read()).toEqual(station);
  click('Изменить колонки');
  expect(screen.getByLabelText('Строка заголовка')).toHaveValue('1');
  expect(screen.getByLabelText('Вес порции, г')).toHaveValue('3');
  preview();
  click('Добавить всё в приход');
  const saved = read();
  expect(saved.arrivals).toMatchObject([{ grams: '125', price: '900.5' }, { grams: '60', price: '525.25' }]);
  expect(saved.arrivals[1]).not.toHaveProperty('packG');
  expect(saved.invoices).toHaveLength(1);
  expect(saved.actionLog).toMatchObject([{ kind: 'invoice', count: 2, grams: 185, cost: 1425.75 }]);
  expect(saved.venueArchives).toEqual(station.venueArchives);
  expect(saved.inv).toEqual(station.inv);
  expect(JSON.stringify(saved)).not.toMatch(/Стр\. 4|Позиция;Шкала|Норма|colPortion/u);
  expect(fetch).not.toHaveBeenCalled();
});

it('проверяет повтор по позициям после переименования и сохраняет одну поставку при отказе', async () => {
  await open();
  await upload(manual);
  assign();
  preview();
  click('Добавить всё в приход');
  const before = read();
  await upload(manual, 'Другая.csv');
  assign();
  preview();
  expect(screen.getByRole('status')).toHaveTextContent('таким содержимым');
  expect(screen.queryByText('Добавить всё в приход')).toBeNull();
  click('Добавить повторно');
  await waitFor(() => expect(window.confirm).toHaveBeenCalledTimes(1));
  expect(read()).toEqual(before);
});

it('останавливает частичный приход и неоднозначную единицу, при смене файла начинает с чистой разметки', async () => {
  await open();
  await upload('Товар;Количество;Сумма\nЛайм;250;500\nСлива;2;');
  preview();
  expect(screen.getByRole('status')).toHaveTextContent('Выберите единицы');
  change('Единицы', 'g');
  preview();
  expect(screen.getByRole('status')).toHaveTextContent('Строка 3');
  await upload('Номенклатура;ЕИ;Количество;Цена\nЧай;порция;2;50');
  expect(screen.getByLabelText('Единицы')).toHaveValue('row');
  preview();
  expect(screen.getByRole('status')).toHaveTextContent('вес одной порции');
  change('Одна порция', '15');
  preview();
  expect(screen.getByRole('region', { name: 'Нашлось позиций: 1' })).toHaveTextContent('30 г · 100 ₽');
  expect(read()).toEqual(station);
});
