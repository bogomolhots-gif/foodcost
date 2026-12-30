import { describe, expect, it } from 'vitest';
import { DEFAULTS, computeShelf, receiptFlavor } from './calc.js';
import { exportCalculations, readCalculations, switchVenue } from './stations.js';
import { supplierChanges } from './supplier-prices.js';
import { forecastStock, menuSalesTemplate, previewMenuSales, readMenuSales, reconcileMenu, varianceCsv } from './stock-review.js';
import { readSpreadsheet } from './invoice.js';
import { matchStockTag } from './StockLabels.jsx';

const menu = [
  { id: 'm1', name: 'Вечер', parts: [{ key: 'Mint', label: 'Mint', grams: '10' }, { key: 'Ice', label: 'Ice', grams: '7.5' }] },
  { id: 'm2', name: 'Утро', parts: [{ key: 'Mint', label: 'Mint', grams: '5' }] },
];
const sold = { m1: '2', m2: '1' };
const base = {
  days: '10', prices: { Mint: '4,5', Ice: '5' },
  inv: { Mint: { start: '30', end: '4' }, Ice: { start: '20', end: '6' } },
};

describe('сверка по меню', () => {
  it('не прячет превышение в экономии по другому аромату и не округляет граммы до умножения', () => {
    const shelf = computeShelf(base);
    const result = reconcileMenu(menu, sold, '3', shelf);
    expect(result).toMatchObject({ total: 3, overG: 1, underG: 1, overRub: 4.5, pending: [] });
    expect(result.rows).toMatchObject([{ plan: 25, delta: 1, rubles: 4.5 }, { plan: 15, delta: -1, rubles: -5 }]);
    expect(varianceCsv(result)).toContain('Mint;;25;26;1;4,5');
    expect(reconcileMenu(menu, sold, '3', computeShelf({ ...base, prices: { Mint: '4.005' } })).overRub).toBe(4.01);
  });
  it('не подменяет пропущенную цену начального остатка ценой свежей поставки', () => {
    const arrivals = [{ id: 'a', name: 'Mint', grams: '1', price: '9' }];
    const shelf = computeShelf({ ...base, prices: {}, arrivals });
    expect(reconcileMenu(menu, sold, 3, shelf, arrivals)).toMatchObject({ overG: 2, overRub: null });
    expect(reconcileMenu(menu, sold, 3, computeShelf({ ...base, prices: { Mint: '0' } })).overRub).toBe(0);
  });
  it('не показывает сводный файл при опечатке, несовпадении кассы, пустом замере или отрицательном расходе', () => {
    for (const [sales, till] of [[sold, 4], [sold, '3.2'], [sold, ''], [{ m1: '2штx' }, '2']]) {
      const result = reconcileMenu(menu, sales, till, computeShelf(base));
      expect(result.error).toBeTruthy();
      expect(varianceCsv(result)).toBe('');
    }
    for (const end of ['', 'bad', '31']) {
      const result = reconcileMenu(menu, sold, 3, computeShelf({ ...base, inv: { ...base.inv, Mint: { start: '30', end } } }));
      expect(result.pending.map(row => row.key)).toEqual(['Mint']);
      expect(varianceCsv(result)).toBe('');
    }
    expect(reconcileMenu(menu, sold, 3, computeShelf({ inv: {} })).error).toContain('Mint');
  });
  it('учитывает не попавшие в меню позиции и защищает экспорт CSV от формул', () => {
    const shelf = computeShelf({ ...base, inv: { ...base.inv, '=2+2': { start: '1', end: '0' } } });
    const result = reconcileMenu(menu, sold, '3', shelf);
    expect(result.overG).toBe(2);
    expect(varianceCsv(result)).toContain("'=2+2;;0;1;1;");
  });
  it('складывает повторные строки кассы по названию рецепта и отвергает неполные данные целиком', () => {
    const headers = ['Номенклатура', 'Количество, шт.', 'Сумма'];
    expect(previewMenuSales(menu, [headers, ['вечер', '1'], ['Вечер ', 1], ['Утро', '1,0']]))
      .toMatchObject({ sales: sold, total: 3, fileTotal: 3, rowCount: 3, excluded: 0, pending: 0 });
    for (const row of [['Вечер', '1,2'], ['Вечер', ''], ['Вечер', '-1'], ['Неизвестный', '2']]) {
      const result = previewMenuSales(menu, [headers, ['Утро', 1], row]);
      expect(result.error).toContain('Строка 3');
      expect(result.sales).toBeUndefined();
    }
    expect(previewMenuSales(menu, [[...headers, 'Продано'], ['Утро', 1, 0, 1]]).error).toContain('колонку');
  });
  it('разделяет продажи заведений и переносит в копию только количества действующих рецептов', () => {
    const state = { ...DEFAULTS, profile: { venue: 'Зал' }, menuRecipes: menu, menuSales: { ...sold, missing: '4' } };
    expect(readCalculations(exportCalculations(state)).data.menuSales).toEqual(sold);
    const other = switchVenue(state, 'test', 'Лето');
    expect(other.menuSales).toEqual({});
    expect(switchVenue(other, 'primary').menuSales).toEqual(state.menuSales);
    expect(readMenuSales([{ id: 'constructor' }], {})).toEqual({});
    expect(readMenuSales(menu, [])).toEqual({});
  });
});

describe('позиции кассы', () => {
  const headers = ['Блюдо', 'Кол-во'];
  const table = [headers, ['Вечер', 1], ['Вечер XL', 1], ['вечер  XL', 2], ['Чай', 3], ['Чай', 1], ['Утро', 2]];
  it('принимает однозначные заголовки блюд и номенклатуры, но не выбирает между двумя количествами', () => {
    for (const columns of [['Блюдо', 'Кол-во блюд'], ['Наименование блюда', 'Количество (шт.)'],
      ['Номенклатура.Наименование', 'Количество, шт.']]) {
      expect(previewMenuSales(menu, [columns, ['Утро', 1]]).sales).toEqual({ m2: '1' });
      expect(previewMenuSales(menu, [[...columns, 'Продано'], ['Утро', 1, 2]]).sales).toBeUndefined();
    }
  });
  it('показывает все строки, не угадывает похожие названия и ждёт решения по каждому', () => {
    const report = previewMenuSales(menu, table);
    expect(report).toMatchObject({ fileTotal: 10, rowCount: 6, total: 3, pending: 7, pendingRows: 4, excluded: 0 });
    expect(report.groups).toMatchObject([
      { title: 'Вечер', count: 1, recipeId: 'm1' },
      { title: 'Вечер XL', count: 3, rowCount: 2 },
      { title: 'Чай', count: 4, rowCount: 2 },
      { title: 'Утро', count: 2, recipeId: 'm2' },
    ]);
    expect(report.sales).toBeUndefined();
    const partial = previewMenuSales(menu, table, new Map([['вечер xl', 'm1']]));
    expect(partial).toMatchObject({ total: 6, pending: 4, pendingRows: 2 });
    expect(partial.sales).toBeUndefined();
  });
  it('суммирует алиасы один раз, отдельно учитывает пропуски и пересчитывает при смене выбора', () => {
    const decisions = new Map([['вечер xl', 'm1'], ['чай', null]]);
    const ready = previewMenuSales(menu, table, decisions);
    expect(ready).toMatchObject({ pending: 0, excludedRows: 2, excluded: 4, fileTotal: 10, total: 6, sales: { m1: '4', m2: '2' } });
    expect(ready.total + ready.excluded).toBe(ready.fileTotal);
    decisions.set('вечер xl', 'm2');
    expect(previewMenuSales(menu, table, decisions).sales).toEqual({ m1: '1', m2: '5' });
    decisions.set('вечер xl', 'удалённый рецепт');
    expect(previewMenuSales(menu, table, decisions).sales).toBeUndefined();
    expect(previewMenuSales(menu, [headers, ['Чай', 4]], decisions).sales).toBeUndefined();
  });
  it('не прячет нулевую строку, ошибку количества, пустое название или подытог даже при пропуске', () => {
    expect(previewMenuSales(menu, [headers, ['Вечер', 1], ['Чай', 0]]))
      .toMatchObject({ pending: 0, pendingRows: 1, error: expect.stringContaining('Строка 3') });
    for (const row of [['Чай', '1,5'], ['Чай', '-2'], ['Чай', ''], ['Чай', Number.MAX_SAFE_INTEGER],
      [' ', 2], ['Итого:', 1], ['Всего', 1], ['Утро', 1, 5]]) {
      const report = previewMenuSales(menu, [headers, ['Вечер', 1], row], new Map([['чай', null]]));
      expect(report.error).toContain('Строка 3');
      expect(report.sales).toBeUndefined();
    }
  });
  it('не смешивает служебные имена с ключами объектов', () => {
    const special = [{ id: '__proto__', name: 'constructor' }];
    const report = previewMenuSales(special, [headers, ['constructor', 2], ['__proto__', 4]], new Map([['__proto__', '__proto__']]));
    expect(Object.entries(report.sales)).toEqual([['__proto__', '6']]);
  });
  it('заполняет шаблон из меню, экранирует формулы и читает CSV после ввода продаж', async () => {
    const template = menuSalesTemplate([{ name: 'Мята; "лёд"' }, { name: '=2+2' }]);
    expect(template).toBe('\uFEFFРецепт;Продано\r\n"Мята; ""лёд""";0\r\n\'=2+2;0');
    const filled = menuSalesTemplate(menu).replace('Вечер;0', 'Вечер;2').replace('Утро;0', 'Утро;1');
    const parsed = await readSpreadsheet(new TextEncoder().encode(filled).buffer, 'меню.csv');
    expect(previewMenuSales(menu, parsed).sales).toEqual(sold);
  });
});

describe('прогноз по остаткам', () => {
  it('учитывает выход за февраль и доставку без округления запасов вверх', () => {
    const report = forecastStock(computeShelf(base), '2028-02-28', '1');
    expect(report.rows).toMatchObject([
      { days: 1, empty: '2028-02-29', reorder: '2028-02-28', due: true },
      { days: 4, empty: '2028-03-03', reorder: '2028-03-02', due: false },
    ]);
  });
  it('отделяет пропущенные замеры от нулевого расхода и распроданного товара', () => {
    const shelf = computeShelf({ days: '5', inv: {
      spent: { start: '3', end: '0' }, idle: { start: '3', end: '3' },
      wrong: { start: '2', end: '3' }, unknown: { start: '2', end: '' },
    } });
    const report = forecastStock(shelf, '2026-03-01', '0');
    expect(report).toMatchObject({ unchecked: 2, idle: 1, rows: [{ days: 0, due: true }] });
    for (const lead of ['', '1,5', '366', '-1']) expect(forecastStock(shelf, '2026-03-01', lead).error).toBeTruthy();
    expect(forecastStock(shelf, '2026-02-29', '1').error).toBeTruthy();
    expect(forecastStock(computeShelf({ ...base, days: '0' }), '2026-03-01', '1').error).toBeTruthy();
  });
});

describe('история цен и QR', () => {
  const receipt = { name: 'Mint', brand: 'Sky', grams: '100', price: '900', packG: '50', supplier: 'Зима', purchaseDate: '2026-01-05' };
  const last = { ...receipt, date: '2025-12-30', rubles: '1000' };
  it('сравнивает равную фасовку по разным датам, учитывает предыдущий период и смешанную стоимость накладной', () => {
    const arrivals = [{ ...receipt, invoiceId: 'file' }, { ...receipt, invoiceId: 'file', price: '1300' }];
    const invoices = [{ id: 'file', supplier: ' ЗИМА ', purchaseDate: '2026-01-10' }];
    expect(supplierChanges([last], arrivals, invoices)).toMatchObject([
      { current: 1100, previous: 1000, percent: 10, difference: 100, date: '2026-01-10' },
    ]);
    expect(supplierChanges([last], [receipt], [])[0].percent).toBe(-10);
  });
  it('не смешивает образцы, поставщиков, бренды, даты и фасовки', () => {
    for (const change of [{ brand: 'Sky2' }, { supplier: 'Лето' }, { price: 0 }, { purchaseDate: '' },
      { purchaseDate: last.date }, { packG: '100' }]) {
      expect(supplierChanges([last], [{ ...receipt, ...change }], [])).toEqual([]);
    }
  });
  it('открывает только точную позицию полки, не принимает чужие ссылки и команды', () => {
    const item = receiptFlavor(receipt);
    expect(matchStockTag('TBF-FC1:' + item.key, [item])).toBe(item);
    for (const tag of ['TBF-FC1:Mint', 'https://example.org/', 'TBF-FC1:' + item.key + ':0']) {
      expect(matchStockTag(tag, [item])).toBeNull();
    }
  });
});
