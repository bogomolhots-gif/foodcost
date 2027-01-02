import { filled, groupedDecimal, readWholeCount } from './calc.js';
import { menuNameKey } from './menu.js';

const text = value => String(value ?? '').trim();
const normal = value => menuNameKey(text(value)).replace(/[.,()/]+/gu, ' ').replace(/\s+/gu, ' ').trim();
const fields = {
  name: /^(?:(?:название|наименование)(?: блюда| позиции| товара)?|номенклатура(?: наименование)?|блюдо|рецепт|позиция|товар|dish|name)$/u,
  count: /^(?:продано|количество|кол-во|qty|quantity|порции|чаши)(?: (?:шт|штук|чаш|порций|блюд|порц))?$/u,
  venue: /^(?:(?:торговая )?точка(?: продаж)?|заведение|ресторан|филиал|площадка|подразделение|(?:торговое )?предприятие|склад|магазин|организация|торговый объект|место продажи|место реализации|название заведения|venue|outlet|store|restaurant|branch)(?: наименование)?$/u,
  code: /^(?:номенклатура )?(?:код|артикул|штрих-?код|sku|плу|plu|article|product id|(?:код|id|артикул) (?:номенклатуры|товара|блюда|позиции|рецепта))$/u,
  unit: /^(?:ед(?: изм| измерения)?|еи|единица(?: изм| измерения)?|базовая единица|unit|uom)$/u,
  refund: /возврат|сторно|отмен|аннулирован|refund|return/u,
  operation: /^(?:(?:вид|тип) (?:операции|документа|чека|продажи)|операция|operation|status|статус)$/u,
};
const unsafeCount = /(?:^| )(?:руб|₽|сумма|цена|стоимость|скидка|выручка|дата|масса|вес|кг|г|гр|л|мл|грамм(?:ов)?|рублей|kg|g|total|amount|price|итого|пачек|упаковок)(?: |$)/u;
const summary = /^(?:итого|итог|всего|общий итог|промежуточный итог|подытог|в том числе|total|subtotal)(?:[:.\s,]|$)/u;
const slots = Object.keys(fields);
const labels = row => (row ?? []).map(normal);
const matches = (headers, key) => headers.flatMap((header, i) => fields[key].test(header) ? [String(i)] : []);
const isHeading = row => Array.isArray(row) && !!matches(labels(row), 'name').length && !!matches(labels(row), 'count').length;

export function salesColumns(table, header = table.slice(0, 20).findIndex(isHeading)) {
  header = Math.max(0, header);
  const headers = labels(table[header]);
  const mapping = { header, point: '', skipMass: false };
  for (const key of slots) {
    const found = matches(headers, key);
    mapping[key] = found.length === 1 ? found[0] : '';
  }
  return mapping;
}

export function salesPoints(table, mapping) {
  if (!mapping.venue) return [];
  return [...new Set(table.slice(mapping.header + 1).map(row => text(row[mapping.venue])).filter(Boolean))];
}

function validateColumns(table, mapping, headers) {
  const { header, name, count } = mapping;
  if (!Number.isInteger(header) || header < 0 || header >= 20 || table.length - header < 2 ||
      table.length - header > 4097 || headers.length > 64) return 'Нужны заголовки и от 1 до 4096 строк продаж.';
  if (header && table.slice(0, header).some(isHeading)) return 'Выше есть заголовок продаж. Оставьте в файле одну таблицу.';
  if (!name || !count) return 'Выберите одну колонку «Рецепт» и одну «Продано».';
  const selected = slots.map(key => mapping[key]).filter(Boolean);
  if (new Set(selected).size !== selected.length || selected.some(col => !headers[col] || /^\d+$/u.test(headers[col]))) {
    return 'Для каждого поля выберите отдельную колонку с заголовком.';
  }
  for (const key of slots) {
    const found = matches(headers, key);
    if (key !== 'name' && key !== 'count' && found.length > 1) return 'Несколько одинаковых полей. Оставьте одну колонку «' + text(table[header][found[0]]) + '».';
    if (found.length && !found.includes(mapping[key])) return 'Проверьте назначение колонки «' + text(table[header][found[0]]) + '».';
  }
  if (unsafeCount.test(headers[count])) return 'Нужно число чаш или порций. Масса и сумма не подходят.';
}

const piece = /^(?:шт|штук[аи]?|чаш[аи]?|порц(?:ия|ии|ий)?|порций|блюд[ао]?|pcs|pc|portion|portions)$/u;
const mass = /^(?:г|гр|кг|грамм(?:а|ов)?|g|kg|л|мл|l|ml)$/u;
const noReturn = /^(?:нет|false|no|0+(?:[,.]0+)?)$/u;
const sale = /^(?:продажа|продано|реализация|чек продажи|sale|sales)$/u;
const family = unit => /^(?:шт|pc)/u.test(unit) ? 'piece' : /^(?:порц|portion)/u.test(unit) ? 'portion'
  : /^чаш/u.test(unit) ? 'bowl' : 'dish';
const fail = (line, message) => ({ error: 'Строка ' + line + '. ' + message });

// Restrict the source before validating units and aggregating. A kilogram in
// another venue must neither count as a bowl nor change this venue's figures.
export function salesRows(table, options) {
  if (!Array.isArray(table) || table.length < 2 || !table.every(Array.isArray)) {
    return { error: 'Нужны заголовки и от 1 до 4096 строк продаж.' };
  }
  const m = options ?? salesColumns(table, 0);
  const headers = labels(table[m.header]);
  const error = validateColumns(table, m, headers);
  if (error) return { error };
  if (m.venue && (!m.point || m.point !== text(m.target))) return { error: 'Выберите в файле текущее заведение по точному названию.' };
  const assigned = new Set(slots.map(key => m[key]));
  const unused = headers.flatMap((header, i) => header && !assigned.has(String(i)) &&
    !/^(?:цена|сумма|выручка)(?: руб| ₽)?$/u.test(header) ? [text(table[m.header][i])] : []);
  if (unused.length && m.ignoreExtra !== true) return { unused, error: 'Назначьте оставшиеся колонки или проверьте, что их можно пропустить.' };
  const grouped = new Map(), names = new Map(), codes = new Map();
  let fileTotal = 0, otherRows = 0, rowCount = 0;
  const measured = [];
  const suffix = headers[m.count].split(' ').at(-1);
  let countUnit = piece.test(suffix) ? family(suffix) : null;
  for (let i = m.header + 1; i < table.length; i++) {
    const row = table[i], line = i + 1;
    if (row.some((value, col) => filled(value) && !headers[col])) return fail(line, 'Проверьте разделители и заголовки колонок.');
    if (m.venue) {
      const point = text(row[m.venue]);
      if (!point) return fail(line, 'Для строки не указано заведение.');
      if (point !== m.point) { otherRows++; continue; }
    }
    const title = text(row[m.name]), name = menuNameKey(title);
    if (!name) return fail(line, 'Укажите название позиции.');
    if (summary.test(name)) return fail(line, 'Уберите итоги и подытоги, чтобы не учесть продажи дважды.');
    if ((m.refund && !noReturn.test(menuNameKey(text(row[m.refund])))) ||
        (m.operation && !sale.test(normal(row[m.operation]))) || /^(?:возврат|сторно|отмена|refund|return)(?:[:\s]|$)/u.test(name)) {
      return fail(line, 'Есть возврат или неясная операция. Выгрузите продажи после сверки возвратов.');
    }
    const value = row[m.count], unit = m.unit && normal(row[m.unit]);
    if (m.unit && !piece.test(unit)) {
      if (!mass.test(unit) || groupedDecimal(value) === null) return fail(line, 'Проверьте единицу. Нужны штуки или порции.');
      measured.push({ line, title, amount: text(value), unit });
      continue;
    }
    if (unit) {
      if (countUnit && family(unit) !== countUnit) return fail(line, 'Разные единицы количества. Сверьте штуки и порции отдельно.');
      countUnit = family(unit);
    }
    const count = filled(value) ? readWholeCount(value) : null;
    if (count === null || !Number.isSafeInteger(fileTotal + count)) return fail(line, 'Укажите целое число продаж от нуля.');
    const raw = row[m.code], code = m.code ? text(raw) : '';
    if (m.code && (!code || (typeof raw !== 'string' && (!Number.isSafeInteger(raw) || code.length > 15)))) {
      return fail(line, 'Нужен точный код позиции. Сохраните коды как текст.');
    }
    const key = m.code ? JSON.stringify([name, code]) : name;
    const group = grouped.get(key) ?? { key, title, code, line, count: 0, rowCount: 0 };
    if (!grouped.has(key)) {
      names.set(name, (names.get(name) ?? 0) + 1);
      codes.set(code, (codes.get(code) ?? 0) + 1);
    }
    group.count += count;
    group.rowCount++;
    grouped.set(key, group);
    fileTotal += count;
    rowCount++;
  }
  if (!fileTotal) return { error: 'В таблице нет продаж этой точки в штуках или порциях.' };
  const groups = [...grouped.values()];
  for (const group of groups) group.ambiguous = !!group.code &&
    (names.get(menuNameKey(group.title)) > 1 || codes.get(group.code) > 1);
  const scope = { measured, otherRows, point: m.point, rowCount, fileTotal };
  if (measured.length && m.skipMass !== true) return { ...scope, error: 'Проверьте весовые и объёмные позиции. Их нельзя считать чашами.' };
  return { ...scope, groups };
}
