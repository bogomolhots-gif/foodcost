// @vitest-environment jsdom
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import * as XLSX from 'xlsx';
import { DEFAULTS, computeShelf } from './calc.js';
import StockReview from './StockReview.jsx';

const menu = ['Вечер', 'Сад'].map((name, i) => ({
  id: 'm' + i, name, parts: [{ key: 'Мята', label: 'Мята', grams: '10' }],
}));
const station = { ...DEFAULTS, profile: { venue: 'Зал' }, days: '7', factHookahs: '3', menuSales: { m1: '3' },
  inv: { Мята: { start: '100', end: '60' } } };
const csv = 'Номенклатура;Количество, шт.\nВечер;1\nЧаша XL;1\nчаша XL;2\nЧай;5';
const apply = () => screen.getByRole('button', { name: 'Применить продажи' });
const change = (field, value) => fireEvent.change(field, { target: { value } });
const recipe = name => screen.getByRole('combobox', { name: 'Рецепт для «' + name + '»' });

function open(patch = {}) {
  const props = { station: { ...station, ...patch }, menu, shelf: computeShelf(station), onSales: vi.fn(), onTill: vi.fn() };
  const view = render(<StockReview {...props} />);
  fireEvent.click(screen.getByText('План и факт'));
  fireEvent.click(screen.getByText('Загрузить продажи из кассы'));
  const upload = (arrayBuffer = async () => new TextEncoder().encode(csv).buffer, name = 'касса.csv') => {
    fireEvent.change(view.container.querySelector('input[type=file]'), { target: { files: [{ name, arrayBuffer }] } });
  };
  return { ...props, upload, update: delta => view.rerender(<StockReview {...props} station={{ ...props.station, ...delta }} />) };
}

afterEach(cleanup);

describe('проверка продаж из кассы', () => {
  it('сначала сверяет выбранные рецепты и отдельный итог кассы, затем заменяет прежние значения одной записью', async () => {
    const { upload, onSales, onTill } = open();
    upload();
    await screen.findByText(/В меню нет рецепта/);
    expect(recipe('Чаша XL')).toHaveValue('');
    expect(apply()).toBeDisabled();
    change(recipe('Чаша XL'), 'm0');
    change(recipe('Чай'), ':skip');
    expect(screen.getByText('Пропущено · 5 шт. (1 строка)')).toBeInTheDocument();
    expect(screen.getByText(/Расхождение с кассой/)).toBeInTheDocument();
    expect(apply()).toBeDisabled();
    change(screen.getByLabelText('Чаш по кассе'), '4');
    expect(screen.getByText('Обнулим продажи по рецептам · 1')).toBeInTheDocument();
    expect(screen.getByText('Итог кассы · 3 → 4 шт.')).toBeInTheDocument();
    expect(screen.getByText('3 → 0')).toBeInTheDocument();
    expect(onTill).not.toHaveBeenCalled();
    expect(onSales).not.toHaveBeenCalled();
    fireEvent.click(apply());
    expect(onSales).toHaveBeenCalledTimes(1);
    expect(onSales).toHaveBeenCalledWith({ m0: '4' }, '4');
    expect(screen.getByText(/Записано · 4 шт. Пропущено · 5 шт./)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Применить продажи' })).toBeNull();
  });
  it('не записывает повторно те же продажи из первого листа Excel', async () => {
    const { upload, onSales } = open({ menuSales: { m0: '2', m1: '1' } });
    const book = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet([['Блюдо', 'Продано'], ['Сад', 1], ['Вечер', 2]]));
    XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet([['Блюдо', 'Продано'], ['Сад', 10]]));
    upload(async () => XLSX.write(book, { type: 'array', bookType: 'xlsx' }), 'iiko.xlsx');
    await screen.findByText(/Продажи уже совпадают/);
    expect(apply()).toBeDisabled();
    fireEvent.click(apply());
    expect(onSales).not.toHaveBeenCalled();
  });
  it('оставляет кассу пустой до ввода и отменяет выбор без записи', async () => {
    const { upload, onSales, onTill } = open({ factHookahs: '' });
    upload();
    await screen.findByText(/В меню нет рецепта/);
    change(recipe('Чаша XL'), 'm0');
    change(recipe('Чай'), ':skip');
    expect(screen.getByLabelText('Чаш по кассе')).toHaveValue('');
    expect(apply()).toBeDisabled();
    change(screen.getByLabelText('Чаш по кассе'), '4');
    expect(apply()).toBeEnabled();
    fireEvent.click(screen.getByText('Отменить импорт'));
    expect(screen.getByLabelText('Продано · Сад')).toHaveValue('3');
    expect(screen.getByLabelText('Итого по кассе, шт.')).toHaveValue('');
    expect(onSales).not.toHaveBeenCalled();
    expect(onTill).not.toHaveBeenCalled();
  });
  it('не переносит выбор в другой файл и игнорирует запоздалое чтение', async () => {
    const { upload } = open();
    const old = Promise.withResolvers();
    upload(() => old.promise, 'старый.csv');
    upload();
    await screen.findByText(/В меню нет рецепта/);
    change(recipe('Чаша XL'), 'm1');
    await act(async () => old.resolve(new TextEncoder().encode('Рецепт;Продано\nСад;3').buffer));
    expect(recipe('Чаша XL')).toHaveValue('m1');
    upload();
    await screen.findByText(/В меню нет рецепта/);
    expect(recipe('Чаша XL')).toHaveValue('');
  });
  it('даёт перепроверить точное совпадение и не обнуляет всё меню исключением всех строк', async () => {
    const { upload, onSales } = open();
    upload(async () => new TextEncoder().encode('Рецепт;Продано\nВечер;3').buffer);
    fireEvent.click(await screen.findByText('Проверить совпадения · 1'));
    expect(recipe('Вечер')).toHaveValue('m0');
    change(recipe('Вечер'), ':skip');
    expect(screen.getByText('Пропущено · 3 шт. (1 строка)')).toBeInTheDocument();
    expect(apply()).toBeDisabled();
    change(recipe('Вечер'), 'm0');
    expect(apply()).toBeEnabled();
    expect(onSales).not.toHaveBeenCalled();
  });
  it('не возвращает данные после отмены чтения', async () => {
    const { upload, onSales } = open();
    const source = Promise.withResolvers();
    upload(() => source.promise);
    fireEvent.click(screen.getByText('Отменить импорт'));
    await act(async () => source.resolve(new TextEncoder().encode(csv).buffer));
    expect(screen.queryByRole('combobox')).toBeNull();
    expect(screen.getByLabelText('Продано · Сад')).toHaveValue('3');
    expect(onSales).not.toHaveBeenCalled();
  });
  it.each([{ venueId: 'other' }, { days: '8' }, { history: [{ id: 'new-period' }] }])(
    'закрывает черновик при смене контекста %j', async patch => {
      const { upload, update, onSales } = open();
      upload();
      await screen.findByText(/В меню нет рецепта/);
      change(recipe('Чаша XL'), 'm0');
      update(patch);
      expect(screen.queryByRole('combobox')).toBeNull();
      expect(screen.queryByText('Применить продажи')).toBeNull();
      expect(onSales).not.toHaveBeenCalled();
    });
});
