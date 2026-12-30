import { addAmount, groupedDecimal, r2 } from './calc.js';
import { previewInvoice } from './invoice.js';

// Accept only unambiguous three-field rows (or a fourth explicit brand).
// No corrections of Cyrillic digits, missing units or probable totals.
const weight = /^(\d+(?:[.,]\d+)?)\s*(кг|kg|г|гр\.?|g)?$/iu;
const price = /^(\d+(?:[.,]\d{1,2})?)\s*(?:₽|руб\.?|р\.?)?$/iu;
const spaced = /^(.+?)\s+(\d+(?:[.,]\d+)?\s*(?:кг|kg|г|гр\.?|g)?)\s+(\d+(?:[.,]\d{1,2})?\s*(?:₽|руб\.?|р\.?)?)$/iu;

function itemFields(line) {
  if (line.length > 350) return [];
  const parts = line.split(/[;\t]/).map(field => field.trim());
  if (parts.length === 3 || parts.length === 4) return parts;
  if (parts.length !== 1) return [];
  const matches = spaced.exec(line);
  if (!matches || /(?:[\d+\-−–×*]|(?:^|\s)(?:шт|кг|гр?|kg|g)\.?)$/iu.test(matches[1])) return [];
  return matches.slice(1);
}

export function previewPhotoInvoice(text, control, nextId) {
  if (text.length > 20000) return { error: 'Слишком много текста. Оставьте только строки поставки.' };
  const headers = ['Аромат', 'Вес, г', 'Сумма', 'Бренд'];
  const grid = [headers];
  let total = 0;
  for (const [index, raw] of text.split(/\r?\n/).entries()) {
    const line = raw.trim();
    if (!line) continue;
    if (grid.length > 100) return { error: 'За один раз можно разобрать до 100 строк.' };
    const [name, mass, cost, brand = ''] = itemFields(line);
    const parsedMass = weight.exec(mass);
    const parsedCost = price.exec(cost);
    const grams = parsedMass ? Number(parsedMass[1].replace(',', '.')) * (/^(?:кг|kg)$/iu.test(parsedMass[2]) ? 1000 : 1) : 0;
    const rubles = parsedCost ? Number(parsedCost[1].replace(',', '.')) : 0;
    if (!name || name.length > 150 || brand.length > 100 ||
        /^(итого|всего|доставка|ндс|возврат|сторно|скидка|сумма)(?:\s|:|$)/iu.test(name) ||
        !(grams > 0) || !(rubles > 0) || !Number.isSafeInteger(Math.round(grams * 100)) ||
        Math.abs(grams - r2(grams)) > Number.EPSILON * grams * 2 || !Number.isSafeInteger(Math.round((rubles + total) * 100))) {
      return { error: 'Проверьте строку ' + (index + 1) + '. Оставьте название, общий вес в граммах и сумму в рублях через точку с запятой.' };
    }
    total = addAmount(total, rubles);
    grid.push([name, r2(grams), rubles, brand]);
  }
  if (grid.length === 1) return { error: 'Укажите хотя бы одну позицию из накладной.' };
  if (groupedDecimal(control) !== total) {
    return { error: 'По строкам получилось ' + String(total).replace('.', ',') + ' ₽. Сверьте с суммой накладной.' };
  }
  const result = previewInvoice({
    headers, grid, headerRow: 0, colName: '0', colQty: '1', colSum: '2', colBrand: '3', unit: 'g', priceMode: 'total',
  }, nextId);
  if (result.error || result.items.length !== grid.length - 1) {
    return { error: result.error || 'Проверьте все строки. Удалите заголовки и итоги.' };
  }
  return result;
}
