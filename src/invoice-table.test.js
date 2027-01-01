import { describe, expect, it } from 'vitest';
import { utils, write } from 'xlsx';
import { readSpreadsheet } from './invoice.js';
import { chooseTableHeader, previewTableInvoice, tableOptions } from './invoice-table.js';

const file = { name: 'Проба.csv', fingerprint: 'local' };
const grid = source => source.split('\n').map(line => line.split(';'));
const map = (text, header) => chooseTableHeader(grid(text), file, header);
const preview = (draft, patch = {}) => {
  let seq = 0;
  return previewTableInvoice({ ...draft, ...patch }, () => String(++seq));
};
const manual = 'Поставка;;;;\nПозиция;Шкала;Объём;Норма;К оплате\nМята;кг;0,125;;900,50\nЧай;порц.;3;20;525,25\nИтого;;;;1425,75';
const assignments = { colName: '0', colQty: '2', colUnit: '1', unit: 'row', colPortion: '3' };

describe('Табличная накладная', () => {
  it.each(['Итого, ₽', 'Всего, руб.', 'К оплате', 'Общий итог', 'ИТОГ (руб.)', 'Всего, кг',
    'Итого, г / руб.', 'Итого по накладной, ₽', 'Сумма к оплате', 'Grand total'])(
    'сверяет «%s» и не приходует строку при наличии веса и суммы', label => {
      const source = 'Товар;Вес г;Сумма\nСлива;125;500\n' + label + ';125;';
      const draft = map(source + '500');
      const before = JSON.stringify(draft);
      const result = preview(draft);
      expect(result.items).toEqual([{ id: '1', name: 'Слива', brand: '', grams: '125', price: '500' }]);
      expect(result.review).toMatchObject({ excluded: 1, checked: true });
      expect(preview(map(source + '501')).error).toMatch(/не совпал/u);
      expect(JSON.stringify(draft)).toBe(before);
    });

  it.each(['Подытог', 'Промежуточный итог', 'Итого по разделу', 'Стоимость', 'Сумма, ₽',
    'Сумма скидки', 'Скидка 5 %', 'Доставка мяты', 'Итого Персик', 'К оплате за доставку'])(
    'не проводит спорную строку «%s» даже с положительным количеством и ценой', label => {
      const result = preview(map('Товар;Вес г;Сумма\nСлива;125;500\n' + label + ';125;500'));
      expect(result.error).toMatch(/Строка 3/u);
      expect(result.items).toBeUndefined();
    });

  it('сохраняет похожие названия и отклоняет неоднозначный итог с брендом', () => {
    const source = 'Товар;Вес г;Сумма;Бренд\nИтоговый вкус;25;100;Юг\nСумматра;10;50;Север';
    expect(preview(map(source)).items).toHaveLength(2);
    expect(preview(map(source + '\nИтого;35;150;Юг')).error).toMatch(/товар/u);
  });

  it('блокирует товар после итога и два итога даже в режиме цены', () => {
    const source = 'Товар;Вес г;Цена за г\nСлива;125;4\nИтого, ₽;125;500';
    expect(preview(map(source + '\nЧай;25;2')).error).toMatch(/После итога/u);
    expect(preview(map(source + '\nОбщий итог;125;500')).error).toMatch(/несколько итогов/u);
  });

  it('узнаёт итог в первой колонке при пустом названии и оставляет НДС за пределами товаров', () => {
    const data = map('№;Товар;Вес г;Сумма\n1;Слива;125;500\nИтого, ₽;;125;500\n;НДС 20%;;83,33');
    expect(preview(data).items).toHaveLength(1);
    expect(preview(data).review).toMatchObject({ excluded: 2, checked: true });
  });
  it.each(['Вес', 'Масса', 'Нетто'])('использует кг из отдельной единицы при заголовке %s', header => {
    const draft = map('Товар;' + header + ';Ед. изм.;Сумма\nТест;0,25;кг;150,50');
    expect(draft.unit).toBe('row');
    expect(preview(draft).items[0]).toMatchObject({ grams: '250', price: '150.5' });
    expect(preview(draft, { unit: 'g' }).error).toMatch(/единиц/u);
  });

  it('проверяет противоречивый масштаб, но различает отдельный общий вес и число пачек', () => {
    const mixed = map('Товар;Вес, г;Ед.;Сумма\nТест;0,25;кг;150,50');
    expect(preview(mixed).error).toMatch(/единиц/u);
    expect(preview(mixed, { unit: 'row' }).error).toMatch(/единиц/u);
    expect(preview(map('Товар;Вес, г;Ед.;Количество;Сумма\nЧай;250;шт;2;400')).items[0].grams).toBe('250');
    expect(preview(map('Товар;Масса, килограмм;Сумма\nТест;0,25;100')).items[0].grams).toBe('250');
  });

  it('понимает порции без слова «Количество», запрашивает вес, когда его нет', () => {
    const draft = map('Товар;Порции;Сумма\nЧай;3;600');
    expect(draft).toMatchObject({ headerRow: 0, colQty: '1', unit: 'portion' });
    const separate = map('Товар;Масса;Порции;Цена за порцию\nЧай;60;3;200');
    expect(separate.colQty).toBe('2');
    expect(preview(separate, { portionG: '20' }).items[0]).toMatchObject({ grams: '60', price: '600' });
    expect(preview(draft).error).toMatch(/вес одной порции/u);
    expect(preview(draft, { portionG: '20' }).items[0]).toMatchObject({ grams: '60', price: '600' });
  });
  it('позволяет выбрать строку и столбцы без подстановки первого товара вместо заголовка', () => {
    const initial = map(manual);
    expect(initial.headerRow).toBe(-1);
    const draft = chooseTableHeader(initial.grid, initial.file, 1);
    expect(draft.file).toBe(file);
    expect(draft.grid).toBe(initial.grid);
    expect(tableOptions(draft)[0]).toEqual(['0', '1 · Позиция — Мята']);
    expect(preview(draft).error).toMatch(/название/u);
    const result = preview(draft, assignments);
    expect(result.items).toEqual([
      { id: '1', name: 'Мята', brand: '', grams: '125', price: '900.5' },
      { id: '2', name: 'Чай', brand: '', grams: '60', price: '525.25' },
    ]);
    expect(result.review).toMatchObject({ checked: true, excluded: 1 });
    expect(result.review.info[2]).toContain('Стр. 4 · 3 порц. × 20 г');
    expect(preview(draft, { ...assignments, control: '1425,76' }).error).toMatch(/Итог не совпал/u);
  });

  it('читает реальный формат XLSX на вымышленных значениях, включая столбец без заголовка', async () => {
    const workbook = utils.book_new();
    const rows = [['Заголовок'], ['Номенклатура', 'ЕИ', 'Количество', 'Цена'], ['Арбуз', 'кг', 0.125, 6000, 'Линия']];
    utils.book_append_sheet(workbook, utils.aoa_to_sheet(rows), 'Поступления');
    const data = await readSpreadsheet(write(workbook, { type: 'array', bookType: 'xlsx' }), 'проба.xlsx');
    const draft = chooseTableHeader(data, file);
    expect(draft).toMatchObject({ headerRow: 1, colName: '0', colUnit: '1', unit: 'row', colQty: '2', colSum: '3' });
    expect(draft.headers[4]).toBe('Колонка 5');
    expect(preview(draft, { colBrand: '4' }).items[0]).toMatchObject({ brand: 'Линия', grams: '125', price: '750' });
  });

  it('без заголовка учитывает первую позицию и не разрешает пропустить её под видом шапки', () => {
    const raw = 'Мята;20;100\nСлива;25;200';
    const patch = { colName: '0', colQty: '1', colSum: '2', unit: 'g', priceMode: 'total' };
    expect(preview(map(raw), patch).items).toHaveLength(2);
    expect(preview(map(raw, 0), patch).error).toMatch(/строка 1/u);
  });

  it('не выбирает первый из одинаковых столбцов и не складывает НДС дважды', () => {
    for (const header of ['Сумма;Сумма', 'Сумма с НДС;Сумма без НДС']) {
      const draft = map('Товар;Вес г;' + header + '\nМята;100;120;100');
      expect(draft.colSum).toBe('');
      expect(preview(draft).error).toBeTruthy();
      expect(preview(draft, { colSum: '2', priceMode: 'total' }).items[0].price).toBe('120');
    }
    const vat = map('Товар;Вес г;Сумма НДС;Сумма\nЧай;100;20;120');
    expect(preview(vat, { colSum: '2' }).error).toMatch(/налога/u);
  });

  it('проверяет обязательную единицу и смысл цены при нестандартных названиях', () => {
    const draft = map('Товар;Количество;Рубли\nМята;2;400', 0);
    expect(preview(draft, { colSum: '2' }).error).toMatch(/единиц/u);
    expect(preview(draft, { unit: 'kg', colSum: '2' }).error).toMatch(/цен/u);
    expect(preview(draft, { unit: 'kg', colSum: '2', priceMode: 'kg' }).items[0]).toMatchObject({ grams: '2000', price: '800' });
  });

  it('умножает порции на указанный вес и цену, не создавая закупочную фасовку', () => {
    const draft = map('Название;Количество;Вес порции, г;Цена за порцию\nЧай;4;25;150');
    expect(draft).toMatchObject({ colQty: '1', unit: 'portion', colPortion: '2', priceMode: 'portion' });
    expect(preview(draft).items[0]).toEqual({ id: '1', name: 'Чай', brand: '', grams: '100', price: '600' });
    expect(preview(draft, { colPortion: '', portionG: '20,25', priceMode: '100g' }).items[0])
      .toMatchObject({ grams: '81', price: '121.5' });
    expect(preview(draft, { colPortion: '1' }).error).toMatch(/разные колонки/u);
    expect(preview(draft, { colPortion: '', portionG: '' }).error).toMatch(/порции/u);
    expect(preview(draft, { unit: 'g', colQty: '2', priceMode: 'total' }).error).toMatch(/общим весом/u);
  });

  it('отделяет количество пачек, вес порции и основание цены в смешанной накладной', () => {
    const draft = map('Товар;Ед.;Количество;Вес порции, г;Вес пачки, г;Цена за 50 г\nЧай;порц;2;20;;150\nМята;шт;3;;100;220');
    expect(preview(draft).items).toMatchObject([{ grams: '40', price: '120' }, { grams: '300', packG: '100', price: '1320' }]);
    expect(preview(draft, { priceMode: 'portion' }).error).toMatch(/требует количества порций/u);
  });

  it.each([
    ['Товар;Количество;Вес порции, г;Цена за порцию\nЧай;2,1;25;150', /целое число/u],
    ['Товар;Ед.;Количество;Сумма\nЧай;л;2;100', /единицу/u],
    ['Товар;ЕИ;Количество;Сумма\nМята;г;100;300\nЧай;г;200;', /Строка 3/u],
    ['Товар;Вес г;Сумма\nМята;50;100\n;100;99', /Строка 3/u],
    ['Товар;Вес г;Сумма\nСлива;2 5;130', /количества/u],
    ['Товар;Вес г;Сумма\nСлива;25;1 30', /разделители/u],
    ['Товар;Вес г;Сумма\nСлива;25;1,305', /копейки/u],
    ['Товар;Вес г;Сумма\nСлива;25;130\nВсего;;150', /Итог не совпал/u],
    ['Товар;Вес г;Сумма\nСлива;25;130\nВсего;;130\nИтого;;130', /несколько итогов/u],
    ['Товар;Вес г;Сумма\nМята;10;50\nЧай;20;-100', /отрицательную/u],
    ['Товар;Вес г;Сумма;Операция\nМята;10;50;Возврат', /возврат/u],
  ])('останавливает спорную таблицу №%# до записи', (source, reason) => {
    const result = preview(map(source));
    expect(result.error).toMatch(reason);
    expect(result.items).toBeUndefined();
  });

  it('сверяет суммы после округления каждой позиции и не заменяет значение из файла ручным итогом', () => {
    const draft = map('Товар;Вес г;Цена за 100 г\nСлива;50;5,33\nМята;50;5,33');
    expect(preview(draft, { control: '5,34' }).review.checked).toBe(true);
    expect(preview(draft, { control: '5,33' }).error).toMatch(/Итог не совпал/u);
    const second = map('Товар;Вес г;Сумма\nСлива;50;5,34\nИтого;;5,33');
    expect(preview(second, { control: '5,34' }).error).toMatch(/Итог не совпал/u);
  });
});
