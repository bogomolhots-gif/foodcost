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
  it('не записывает повторно те же продажи после выбора первого листа Excel', async () => {
    const { upload, onSales } = open({ menuSales: { m0: '2', m1: '1' } });
    const book = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet([['Блюдо', 'Продано'], ['Сад', 1], ['Вечер', 2]]));
    XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet([['Блюдо', 'Продано'], ['Сад', 10]]));
    upload(async () => XLSX.write(book, { type: 'array', bookType: 'xlsx' }), 'iiko.xlsx');
    const sheet = await screen.findByLabelText('Лист Excel');
    expect(screen.queryByText('Применить продажи')).toBeNull();
    change(sheet, '0');
    expect(apply()).toBeDisabled();
    change(screen.getByLabelText('Чаш по кассе'), '3');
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

  it('показывает по 12 кассовых позиций, находит точные и ручные совпадения и не теряет остальные при смене страницы', async () => {
    const { upload, onSales } = open();
    const rows = Array.from({ length: 25 }, (_, i) => 'Чаша ' + (i + 1) + ';1');
    rows[24] = 'Зелёный  чай;1';
    upload(async () => new TextEncoder().encode(['Позиция;Продано', ...rows, 'Вечер;3'].join('\n')).buffer);
    const search = await screen.findByRole('searchbox', { name: 'Найти в выгрузке' });
    expect(screen.getAllByRole('combobox')).toHaveLength(12);
    change(recipe('Чаша 1'), 'm0');
    fireEvent.click(screen.getByRole('button', { name: 'Далее' }));
    expect(screen.getAllByRole('combobox')).toHaveLength(12);
    change(recipe('Чаша 13'), 'm1');
    fireEvent.click(screen.getByRole('button', { name: 'Далее' }));
    expect(screen.getAllByRole('combobox')).toHaveLength(2);
    expect(screen.getByRole('button', { name: 'Далее' })).toBeDisabled();
    change(search, '   ЗЕЛЕНЫЙ чай  ');
    expect(screen.getAllByRole('combobox')).toHaveLength(1);
    change(recipe('Зелёный чай'), ':skip');
    change(search, 'вечер');
    expect(recipe('Вечер')).toHaveValue('m0');
    change(search, 'не бывает');
    expect(screen.getByText('Ничего не найдено')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Сбросить фильтры' }));
    expect(recipe('Чаша 1')).toHaveValue('m0');
    fireEvent.click(screen.getByRole('button', { name: 'Далее' }));
    expect(recipe('Чаша 13')).toHaveValue('m1');
    fireEvent.click(screen.getByRole('button', { name: 'Назад' }));
    expect(recipe('Чаша 1')).toHaveValue('m0');
    expect(screen.getByText('По рецептам · 5 шт.')).toBeInTheDocument();
    expect(apply()).toBeDisabled();
    expect(onSales).not.toHaveBeenCalled();
  });

  it('фильтрует нерешённые позиции, исключает пропуски и подтверждает только полный файл', async () => {
    const { upload, onSales } = open();
    const rows = Array.from({ length: 13 }, (_, i) => 'Позиция ' + (i + 1) + ';1');
    upload(async () => new TextEncoder().encode(['Позиция;Продано', ...rows, 'Сад;3'].join('\n')).buffer);
    const search = await screen.findByRole('searchbox', { name:'Найти в выгрузке' });
    fireEvent.click(screen.getByRole('button', {name:'Без выбора · 13'}));
    fireEvent.click(screen.getByRole('button', { name:'Далее' }));
    change(recipe('Позиция 13'), ':skip');
    expect(screen.getAllByRole('combobox')).toHaveLength(12);
    change(search,'Позиция 2');
    change(recipe('Позиция 2'),'m0');
    expect(screen.getByText('Ничего не найдено')).toBeInTheDocument();
    expect(apply()).toBeDisabled();
    change(search,'');
    for(let i=1;i<=12;i++) if (i!==2) change(recipe('Позиция ' + i),':skip');
    expect(screen.getByText('Все позиции разобраны')).toBeInTheDocument();
    expect(screen.getByText('По рецептам · 4 шт.')).toBeInTheDocument();
    expect(apply()).toBeDisabled();
    change(screen.getByLabelText('Чаш по кассе'), '4');
    fireEvent.click(apply());
    expect(onSales).toHaveBeenCalledTimes(1);
    expect(onSales).toHaveBeenCalledWith({ m0:'1', m1:'3' },'4');
  });
});
