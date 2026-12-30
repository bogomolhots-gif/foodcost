import { computeShelf, nonnegativeDecimal, receiptFlavor } from './calc.js';
import { MAX_INVOICE_ITEMS } from './invoice.js';
import { inventoryHeaderKey, inventoryLabelKey, stockGrams, stockMassColumns, updateMeasurements } from './measurement.js';

export const OPENING_HEADERS = ['Аромат', 'Бренд', 'Было г', 'Цена ₽/г'];
export const openingStockCsv = '\uFEFF' + OPENING_HEADERS.join(';') + '\n';

const identity = row => JSON.stringify([inventoryLabelKey(row.name), inventoryLabelKey(row.brand)]);
const title = value => String(value ?? '').trim().replace(/^'(?=[=+@-])/u, '');

function openingColumns(cells) {
  const headers = cells.map(inventoryHeaderKey);
  const name = headers.findIndex(value => /^(аромат|вкус|товар|название|наименование)$/u.test(value));
  const brand = headers.findIndex(value => /^(бренд|марка|производитель)$/u.test(value));
  const isAmount = value => /^(было|начальный остаток|остаток|вес)(?: (?:г|гр|грамм(?:ы|ов)?|кг|g|kg))?$/u.test(value);
  const amount = headers.findIndex(isAmount);
  if (name < 0 || amount < 0) return null;
  if (headers.some((value, i) => i > amount && isAmount(value))) {
    return { error: 'В таблице несколько значений веса. Оставьте один столбец начального остатка, например «Было г».' };
  }
  const price = headers.findIndex(value => ['цена ₽/г', 'цена руб/г', 'цена за грамм', 'цена за г'].includes(value));
  return { name, brand, amount, price, ...stockMassColumns(headers, amount) };
}

export function previewOpeningStock(grid, rows) {
  const header = grid.findIndex(row => openingColumns(row));
  if (header < 0) return { error: 'В таблице нужны колонки «Аромат» и «Было г».' };
  const columns = openingColumns(grid[header]);
  if (columns.error) return columns;
  const existing = new Set(rows.map(identity));
  const candidates = [];
  const counts = new Map();
  for (let index = header + 1; index < grid.length; index++) {
    const cells = grid[index];
    const name = title(cells[columns.name]);
    const brand = title(cells[columns.brand]);
    const weight = String(cells[columns.amount] ?? '').trim();
    const rawPrice = String(cells[columns.price] ?? '').trim();
    if (!name && !brand && !weight && !rawPrice) continue;
    if (candidates.length === MAX_INVOICE_ITEMS) return { error: `В одном файле может быть до ${MAX_INVOICE_ITEMS} позиций.` };
    const row = receiptFlavor({ name, brand });
    const key = identity(row);
    counts.set(key, (counts.get(key) ?? 0) + 1);
    candidates.push({ index: index + 1, name, row, key,
      grams: stockGrams(cells, columns),
      openingPrice: rawPrice ? nonnegativeDecimal(rawPrice) : undefined });
  }
  const changes = [];
  const problems = [];
  for (const { index, name, row, key, grams, openingPrice } of candidates) {
    const problem = !name ? 'name' : counts.get(key) > 1 ? 'duplicate' : existing.has(key) ? 'exists'
      : grams === null ? 'unit' : !Number.isFinite(grams) || !(grams > 0) ? 'weight' : openingPrice === null ? 'price' : '';
    if (problem) problems.push({ line: index, name, reason: problem });
    else changes.push({ row: { ...row, inventoryKey: row.key }, quantities: { start: String(grams) },
      openingPrice: openingPrice === undefined ? undefined : String(openingPrice) });
  }
  return { changes, problems, ...(columns.unitColumn >= 0 ? { byUnit: true } : {}) };
}

export function addOpeningStock(state, changes) {
  const shelf = computeShelf(state);
  const keys = new Set(shelf.rows.map(identity));
  const accepted = [];
  for (const change of changes) {
    const key = identity(change.row);
    if (keys.has(key)) continue;
    keys.add(key);
    accepted.push(change);
  }
  if (!accepted.length) return state;
  const firstPricedStock = !shelf.rows.length && accepted.some(change => change.openingPrice !== undefined);
  return { ...updateMeasurements(state, accepted), seenDemo: true, gramSource: firstPricedStock ? 'auto' : state.gramSource };
}
