import { describe, expect, it } from 'vitest';
import { computeCost, computeShelf, DEFAULTS } from './calc.js';
import { previewPhotoInvoice } from './photo-invoice.js';
import { ownerSummary } from './owner-summary.js';

const preview = (text, control) => {
  let index = 0;
  return previewPhotoInvoice(text, control, () => String(++index));
};

describe('ручная сверка распознанной накладной', () => {
  it('передаёт в обычный предпросмотр строки из фото и ручную правку с брендом', () => {
    expect(preview('Мята 100 г 900\nАпельсин 120 г 700', '1 600')).toMatchObject({
      items: [{ id: '1', name: 'Мята', grams: '100', price: '900' }, { id: '2', name: 'Апельсин', grams: '120', price: '700' }],
      skipped: 0,
    });
    expect(preview('Mix 3; 0,10255 кг; 121,11 ₽; Фабрика\nЯблоко\t31.25\t2.89', '124,00').items).toEqual([
      { id: '1', name: 'Mix 3', brand: 'Фабрика', grams: '102.55', price: '121.11' },
      { id: '2', name: 'Яблоко', brand: '', grams: '31.25', price: '2.89' },
    ]);
  });
  it('требует контрольную сумму и не разрешает импорт части позиций', () => {
    for (const control of ['', '0', '8 00', '800.01', '8оо']) {
      const result = preview('Мята 100 800', control);
      expect(result.error).toContain('800');
      expect(result.items).toBeUndefined();
    }
    for (const line of ['Итого 100 900', 'Цена, ₽', 'Мята; 12,666; 100', 'Манго -100 900',
      'Вишня 2 100 г 800', 'Другой 3 шт 100 700', 'Слива 10 9ОО', 'Возврат; 100; 910',
      '2;2;2;имя;лишнее', 'Чай 2 г -79', 'Сад; 10; 0', 'Лист; 100; 13,556', 'Лист; 0,001; 120']) {
      const result = preview('Mint 20 60\n' + line, '60');
      expect(result.error).toContain('строку 2');
      expect(result.items).toBeUndefined();
    }
  });
  it('не разбирает очень большие документы как обычное фото', () => {
    expect(preview(' '.repeat(20001), '10').error).toContain('много текста');
    expect(preview('Mint 10 20\n'.repeat(101), '2020').error).toContain('до 100');
  });
});

describe('текст для владельца', () => {
  function summary(input) {
    const station = { ...DEFAULTS, ...input };
    const shelf = computeShelf(station);
    return ownerSummary(station, shelf, computeCost(station, shelf), station.menuRecipes);
  }
  it('включает измеренное, строго отделяет пропущенное и не экспортирует состав, цены строк и контакты', () => {
    const text = summary({
      profile: { name: 'Ирина', venue: 'Заведение', phone: '+70001234567' },
      inv: { 'Аромат': { start: 20, end: 9.5 }, 'Без замера': { start: 17 } },
      invoices: [{ name: 'zakup.xlsx', id: '1' }], arrivals: [{ name: 'Чай', supplier: 'Зима', grams: '10', price: '12345' }],
      history: [{ memo: 'отчёт' }], queue: [{ memo: 'данные' }],
    });
    expect(text).toContain('По кассе · нет данных');
    expect(text).toContain('С замером · 1 из 3');
    expect(text).toContain('Израсходовано по замерам · 10,5 г');
    expect(text).toContain('В наличии по замерам · 9,5 г');
    expect(text).not.toMatch(/Ирина|Заведение|700012|Аромат|Без замера|Чай|Зима|zakup|12345|отчёт|данные/u);
  });
  it('указывает нулевые продажи только при явном вводе и не придумывает стоимость неизвестного остатка', () => {
    expect(summary({ factHookahs: '0' })).toContain('По кассе · 0 шт.');
    const text = summary({
      factHookahs: '1', inv: { Lime: { start: '20', end: '5' } },
      menuRecipes: [{ id: 'classic', name: 'Classic', parts: [{ key: 'Lime', label: 'Lime', grams: '10' }] }],
      menuSales: { classic: '1' },
    });
    expect(text).toContain('Сверх рецептов · 5 г (не хватает цен)');
  });
});
