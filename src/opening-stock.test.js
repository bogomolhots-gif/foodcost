import { expect, it } from 'vitest';
import { DEFAULTS, computeCost, computeShelf } from './calc.js';
import { addOpeningStock, OPENING_HEADERS, previewOpeningStock } from './opening-stock.js';

it('вводит начальную полку без фиктивной поставки и считает цену чаши', () => {
  const preview = previewOpeningStock([OPENING_HEADERS,['Mint','Sebero','250','10']], []);
  expect(preview.problems).toEqual([]);
  const next = addOpeningStock(DEFAULTS,preview.changes);
  const shelf = computeShelf(next);
  expect(next.arrivals).toEqual([]);
  expect(next.gramSource).toBe('auto');
  expect(shelf.rows[0]).toMatchObject({ brand:'Sebero',name:'Mint',startG:250,inG:0,stockNow:250,perG:10,counted:false });
  expect(computeCost(next,shelf).total).toBe(304.5);
  expect(addOpeningStock(next,preview.changes)).toBe(next);
});

it('находит ошибки и повторы, не объединяя одинаковые ароматы из разных брендов', () => {
  const preview = previewOpeningStock([OPENING_HEADERS,
    ['Лайм','Один','125',''], ['ЛАЙМ','один','120','9'], ['Лайм','Другой','200','5.32'],
    ['Грейпфрут','Другой','-1','7'], ['Апельсин','Другой','100','пять'], ['Лесной','Север','150','10'],
  ], [{name:'Лесной',brand:'СЕВЕР'}]);
  expect(preview.problems.map(row=>[row.line,row.reason])).toEqual([
    [2,'duplicate'],[3,'duplicate'],[5,'weight'],[6,'price'],[7,'exists'],
  ]);
  expect(preview.changes).toHaveLength(1);
  expect(preview.changes[0]).toMatchObject({ row:{name:'Лайм',brand:'Другой'},quantities:{start:'200'},openingPrice:'5.32' });
});

it('проверяет группировку цены остатка при импорте и сохраняет корректные строки', () => {
  const preview = previewOpeningStock([OPENING_HEADERS,
    ['Мята', '', '100', '8 50'], ['Лайм', '', '100', '8,50'], ['Лимон', '', '125', '1 234,567'],
  ], []);
  expect(preview.problems).toEqual([{ line: 2, name: 'Мята', reason: 'price' }]);
  expect(preview.changes.map(row => row.openingPrice)).toEqual(['8.5', '1234.567']);
});

it('сохраняет 1000 строк и распознаёт килограммы', () => {
  const rows = Array.from({length:1000},(_,index)=>[`Аромат ${index}`,`Север`,'0,15','']);
  const preview=previewOpeningStock([['Аромат','Бренд','Было кг','Цена ₽/г'],...rows], []);
  expect(preview.problems).toHaveLength(0);
  const data=addOpeningStock(DEFAULTS,preview.changes);
  const shelf=computeShelf(data);
  expect(shelf.stockG).toBe(150000);
  expect(shelf.openingPricesMissing).toBe(1000);
  expect(data.arrivals).toHaveLength(0);
  expect(computeCost(data,shelf).avgGram).toBe(8);
});
