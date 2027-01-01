import { groupedDecimal, r2 } from './calc.js';
import { hasExplicitMass, inferInvoiceColumns, invoiceUnit, previewInvoice, rowUnit } from './invoice.js';

// Spreadsheet-only choices. Keep PDF and photo extraction independent.
const text = value => String(value ?? '').trim();
const plain = value => text(value).toLowerCase().replace(/ё/gu, 'е').replace(/\s+/gu, ' ');
const parts = value => plain(value).replace(/[.,()]/gu, ' ').replace(/\s+/gu, ' ').trim();
const norm = header => {
  const name = parts(header);
  if (name === 'номенклатура' || name === 'номенклатура наименование') return 'Товар';
  if (/^(?:порции|порций|порц)$/u.test(name)) return 'Количество порций';
  if (/^(еи|ед изм|единица изм|единица измерения|базовая единица)$/u.test(name)) return 'Ед.';
  return text(header);
};
const money = value => groupedDecimal(text(value).replace(/\s*(?:₽|руб\.?)$/iu, ''));
const amount = number => number > 0 && Number.isSafeInteger(Math.round(number * 100));
const number = new Intl.NumberFormat('ru-RU', { maximumSignificantDigits: 14 });
const show = n => number.format(n);
const problem = error => ({ error });
const portionHeading = label => /(?:^|[ /])порц(?:и[яийю])?(?:$| )/u.test(parts(label));
const massTitle = label => /^(?:вес|масса|нетто|общий вес|общая масса)(?: |$)/u.test(parts(label));
const portionMass = label => portionHeading(label) && massTitle(label);
const massUnit = label => /(?:^| )килограмм(?:а|ов)?(?:$| )/u.test(parts(label)) ? 'kg'
  : hasExplicitMass(label) ? invoiceUnit(label) : '';
const hasCount = (headers, except) => headers.some((header, i) => String(i) !== except &&
  /^(?:кол-во|количество|кол|qty|порции)(?: |$)/u.test(parts(header)) && !hasExplicitMass(header));
const duplicate = (headers, index) => index !== '' && index != null &&
  headers.some((h, i) => String(i) !== index && plain(h) === plain(headers[index]));

export function tableUnit(header, suggested, colUnit) {
  if (portionHeading(header) && !hasExplicitMass(header)) return 'portion';
  if (massUnit(header)) return massUnit(header);
  if (invoiceUnit(header) === 'pcs') return 'pcs';
  if (colUnit) return 'row';
  return suggested === 'pcs' && !massTitle(header) ? suggested : '';
}

function tablePrice(header, suggested) {
  if (suggested === 'unit' && portionHeading(header)) {
    return /(?:за|\/)\s*порц(?:ию|ия|[.]|$)/iu.test(header) ? 'portion' : 'check';
  }
  if (suggested !== 'total') return suggested;
  return /сумм|стоимост|итог|оплачено|к оплате|total/iu.test(header) ? 'total' : '';
}

// Never use a single portion's mass as the entire delivery.
export function inferTableColumns(headers, samples, selectedAmount) {
  const suggested = inferInvoiceColumns(headers.map(h => portionMass(h) ? '' : norm(h)), samples, selectedAmount);
  const { colSum, colUnit } = suggested;
  const priceMode = colSum ? tablePrice(headers[colSum], suggested.priceMode) : '';
  if (priceMode === 'portion') {
    const counts = headers.flatMap((header, i) => !massTitle(header) && portionHeading(header) &&
      !/цен|сумм|стоимост/iu.test(header) ? [String(i)] : []);
    if (counts.length === 1) suggested.colQty = counts[0];
  }
  const { colQty } = suggested;
  // An unlabeled weight with a separate quantity has no known scale.
  const separateMass = massTitle(headers[colQty]) && hasCount(headers, colQty);
  const unit = separateMass ? massUnit(headers[colQty]) : colQty ? tableUnit(headers[colQty], suggested.unit, colUnit) : '';
  return { ...suggested, priceMode, unit: unit || (priceMode === 'portion' && colQty && !massTitle(headers[colQty]) ? 'portion' : '') };
}

export function chooseTableHeader(grid, file, requested) {
  const width = grid.reduce((n, row) => Math.max(n, row.length), 0);
  if (width < 3 || !grid.length) throw new Error('short table');
  const headerRow = requested ?? grid.findIndex(row => {
    const { colName, colQty, colSum, hasDiscount } = inferTableColumns(row);
    return !!(colName && colQty && (colSum || hasDiscount));
  });
  const headers = Array.from({ length: width }, (_, i) => text(grid[headerRow]?.[i]) || 'Колонка ' + (i + 1));
  const suggested = inferTableColumns(headers, grid.slice(headerRow + 1, headerRow + 26));
  for (const key of ['colName', 'colQty', 'colSum', 'colBrand', 'colUnit']) {
    if (duplicate(headers, suggested[key])) suggested[key] = '';
  }
  if (duplicate(headers, suggested.colPack)) suggested.colPack = null;
  const totals = headers.filter(label => /^сумма (?:с|без) ндс/u.test(parts(label)));
  if (totals.length > 1 && totals.includes(headers[suggested.colSum])) suggested.colSum = '';
  if (!suggested.colQty || (suggested.unit === 'row' && !suggested.colUnit)) suggested.unit = '';
  if (!suggested.colSum) suggested.priceMode = '';
  const portions = headers.flatMap((h, i) => portionMass(h) && hasExplicitMass(h) && invoiceUnit(h) === 'g' ? [String(i)] : []);
  return { stage: 'map', table: true, grid, file, headers, headerRow, ...suggested,
    colPortion: portions.length === 1 ? portions[0] : '', portionG: '', control: '',
    manualHeader: requested !== undefined || headerRow < 0 };
}

export function tableOptions(mapping) {
  const { headers, headerRow, grid, manualHeader } = mapping;
  if (!mapping.table) return headers.map((header, i) => [String(i), header]);
  const counts = new Map();
  for (const header of headers) counts.set(plain(header), (counts.get(plain(header)) || 0) + 1);
  return headers.map((header, i) => {
    const sample = text(grid[headerRow + 1]?.[i]);
    const caption = manualHeader || counts.get(plain(header)) > 1 ? (i + 1) + ' · ' + header +
      (sample ? ' — ' + sample.slice(0, 40) : '') : header;
    return [String(i), caption];
  });
}

function calculation(row, draft) {
  const { index, unit, qty, portion, linePrice, priceG } = row;
  const units = { g: 'г', kg: 'кг', portion: 'порц.', pcs: 'шт.' };
  const quantity = show(qty) + ' ' + units[unit] + (portion ? ' × ' + show(portion) + ' г' : '');
  const basis = { unit: 'за единицу', total: 'за строку', pcs: 'за пачку', portion: 'за порцию',
    kg: 'за кг', g: 'за грамм', '100g': 'за 100 г' }[draft.priceMode] ||
    'за ' + show(priceG) + (draft.priceMode === 'batch' ? ' шт.' : ' г');
  return 'Стр. ' + (index + 1) + ' · ' + quantity + ' · ' + show(linePrice) + ' ₽ ' + basis;
}

function checkSource(line, draft) {
  const { row, unit, grams, sum, linePrice, qty } = line;
  const { colQty, colSum, headers, colUnit, priceMode } = draft;
  const heading = headers[colQty];
  if (portionMass(heading)) return 'вес одной порции нельзя считать общим весом. Укажите количество порций.';
  const token = text(row[colUnit]);
  if (unit !== 'portion' && portionHeading(heading) && !hasExplicitMass(heading)) return 'порции требуют веса одной порции.';
  if (unit === 'portion' && massTitle(heading)) return 'выберите колонку с количеством порций.';
  if ((massUnit(heading) && massUnit(heading) !== unit) || (invoiceUnit(heading) === 'pcs' && unit !== 'pcs')) {
    return 'единица не совпадает с заголовком количества. Проверьте единицы в файле.';
  }
  // A separate total weight (e.g. 250 g next to 2 pcs) uses its own scale.
  const separateMass = massTitle(heading) && hasCount(headers, colQty);
  if (separateMass && !['kg', 'g'].includes(unit)) return 'общий вес укажите в граммах или килограммах.';
  if (colUnit && token && !separateMass && rowUnit(token, true) !== unit) {
    return 'единица не совпадает со столбцом единиц. Сверьте его с заголовком количества.';
  }
  if (!['pcs', 'portion'].includes(unit) && groupedDecimal(row[colQty]) !== qty) return 'проверьте запись количества.';
  if (money(row[colSum]) !== linePrice) return 'проверьте разделители в сумме или цене.';
  if (priceMode === 'total' && r2(linePrice) !== linePrice) return 'для суммы строки нужны рубли и копейки. Проверьте, не выбрана ли цена.';
  if (!amount(grams) || !amount(sum)) return 'вес или сумма вне допустимого диапазона.';
  if (unit === 'pcs' && !draft.colPack && text(draft.packG) && !(groupedDecimal(draft.packG) > 0)) {
    return 'проверьте вес пачки.';
  }
  return '';
}

// Classify before the generic reader can treat a footer as merchandise, or
// silently skip a product whose name starts with a word such as «Доставка».
const marker = /^(?:итого?|всего|общий итог|сумма|стоимость|к оплате|итоговая сумма|под[ыи]тог|промежуточн(?:ый итог|ая сумма)|скидк[аи]|ндс|в том числе ндс|в т ч ндс|доставка|total|grand total|subtotal|discount)(?![\p{L}\d])/u;
const finalLabel = /^(?:итого?|всего|общий итог|итоговая сумма|(?:итого |всего |сумма )?к оплате|(?:итого|всего) по (?:документу|накладной)|(?:grand )?total)$/u;
const footerUnits = /(?: (?:₽|р|руб|рублей|рубля|рубль|rub|руб коп|г|гр|кг|шт|порц|kg|g|pcs))+$/u;
const footerText = value => plain(value).replace(/[.,:;()[\]{}\/—–-]+/gu, ' ').replace(/\s+/gu, ' ').trim();

function separateFooters(draft) {
  const { grid, headerRow, colName, colQty, colBrand, colSum, priceMode } = draft;
  const rows = grid.slice();
  let final = false, excluded = 0;
  const totals = [];
  for (let i = headerRow + 1; i < grid.length; i++) {
    const row = grid[i];
    const fail = message => problem('Строка ' + (i + 1) + '. ' + message);
    const name = text(row[colName]);
    const title = footerText(name || row.find(cell => marker.test(footerText(cell))));
    if (!marker.test(title)) {
      if (final && (name || text(row[colQty]) || text(row[colSum]))) {
        return fail('После итога есть ещё позиции. Уберите промежуточный итог или разделите документы.');
      }
      continue;
    }
    const label = title.replace(footerUnits, '');
    const service = /^(?:(?:в том числе |в т ч )?ндс(?: \d+\s*%)?|доставка)$/u.test(label);
    const amountCell = row[colSum];
    if (/скидк|discount/u.test(label)) {
      return fail('Отдельная скидка не является товаром. Выгрузите стоимость каждой позиции после скидки.');
    }
    if (/^(?:под[ыи]тог|промежуточн|subtotal)/u.test(label)) {
      return fail('Есть промежуточный итог. Оставьте одну таблицу товаров с общим итогом в конце.');
    }
    if ((colBrand && text(row[colBrand])) || (service && text(row[colQty]) && groupedDecimal(row[colQty]) !== 0) ||
        (!service && !finalLabel.test(label))) {
      return fail('Неясно, товар это или итоговая строка. Уточните название или уберите служебную строку в файле.');
    }
    if (!service) {
      if (final) return fail('В таблице несколько итогов. Выгрузите одну накладную без промежуточных итогов.');
      final = true;
      if (priceMode === 'total' && text(amountCell)) {
        const value = money(amountCell);
        if (!amount(value) || r2(value) !== value) return fail('Проверьте итог в колонке суммы.');
        totals.push(value);
      }
    }
    rows[i] = []; // keep the original line numbers for preview and diagnostics
    excluded++;
  }
  return { rows, totals, excluded };
}

// Preserve the standard import, weight comparison, invoice fingerprint and
// duplicate checks. The extra review never becomes part of a saved receipt.
export function previewTableInvoice(draft, makeId) {
  const { grid, headerRow, headers, colName, colQty, colSum, priceMode } = draft;
  if (!draft.table) return previewInvoice(draft, makeId);
  if (!Number.isInteger(headerRow) || headerRow < -1 || headerRow >= grid.length - 1) return problem('Проверьте строку заголовка. Ниже неё нужны данные.');
  if (!colName || !colQty || (!colSum && !draft.hasDiscount)) return problem('Укажите название, вес или количество и сумму или цену.');
  if (!draft.unit) return problem('Выберите единицы количества или колонку единиц. Количество без единиц нельзя считать весом.');
  if (colSum && !priceMode) return problem('Выберите, как указана цена. Сумма за строку и цена за единицу дают разные итоги.');
  if ((/(?:^| )ндс(?: |$)/u.test(parts(headers[colSum])) && !/ (?:с|без|включая) ндс/u.test(parts(headers[colSum]))) ||
      /%|скидка в руб/u.test(parts(headers[colSum]))) return problem('Сумму налога или процент нельзя использовать как стоимость поставки.');
  if (draft.colPortion && /(?:кг|kg|килограмм)/iu.test(headers[draft.colPortion]) &&
      (draft.unit === 'portion' || draft.unit === 'row')) return problem('Нужен вес одной порции в граммах. В заголовке указаны килограммы.');
  // A later heading cannot silently drop another block of purchases or returns.
  for (let i = 0; i <= headerRow; i++) {
    const row = grid[i];
    if (text(row[colName]) && /\d/u.test(text(row[colQty])) && /^[(-−–]?\s*\d/u.test(text(row[colSum]))) {
      return problem('До начала данных есть числовая строка ' + (i + 1) + '. Проверьте заголовок или выгрузите одну таблицу.');
    }
  }
  const scan = separateFooters(draft);
  if (scan.error) return scan;
  const { totals, excluded } = scan;
  const lines = new Map();
  const result = previewInvoice({ ...draft, grid: scan.rows }, makeId, line => lines.set(line.index, line));
  if (result.error) return result;
  const info = {};
  let cents = 0, grams = 0, n = 0;
  for (let i = headerRow + 1; i < grid.length; i++) {
    const row = scan.rows[i], line = lines.get(i);
    const fail = message => problem('Строка ' + (i + 1) + '. ' + message);
    if (!line) {
      if (text(row[colQty]) || text(row[colSum]) || text(row[colName])) {
        return fail('Не удалось разобрать позицию. Проверьте название, положительное количество, фасовку и сумму. Частичный приход не создан.');
      }
      continue;
    }
    const error = checkSource(line, draft);
    if (error) return fail(error);
    const item = result.items[n++];
    info[item.id] = calculation(line, draft);
    cents += Math.round(Number(item.price) * 100);
    grams += Math.round(Number(item.grams) * 100);
    if (!Number.isSafeInteger(cents) || !Number.isSafeInteger(grams)) return fail('Слишком большой итог. Разделите таблицу.');
  }
  if (text(draft.control)) {
    const manual = money(draft.control);
    if (!amount(manual) || r2(manual) !== manual) return problem('Проверьте сумму по документу. Нужна положительная сумма в рублях и копейках.');
    totals.push(manual);
  }
  const mismatch = totals.find(total => Math.round(total * 100) !== cents);
  if (mismatch) return problem('Итог не совпал. В документе ' + show(mismatch) + ' ₽, по позициям ' + show(cents / 100) +
    ' ₽. Сверьте строки, единицы, скидки и доставку.');
  return { ...result, review: { info, checked: !!totals.length, excluded } };
}
