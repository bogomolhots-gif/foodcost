import { computeShelf, nonnegativeDecimal, r2, receiptFlavor } from './calc.js';
import { invoiceUnit, MAX_INVOICE_ITEMS } from './invoice.js';
import { inventoryLabelKey, updateMeasurements } from './measurement.js';

export const OPENING_HEADERS = ['Аромат', 'Бренд', 'Было г', 'Цена ₽/г'];
export const openingStockCsv = '\uFEFF' + OPENING_HEADERS.join(';') + '\n';

const identity = row => JSON.stringify([inventoryLabelKey(row.name), inventoryLabelKey(row.brand)]);
const title = value => String(value ?? '').trim().replace(/^'(?=[=+@-])/u, '');

function openingColumns(cells) {
  const headers = cells.map(inventoryLabelKey);
  const name = headers.findIndex(value => /^(аромат|вкус|товар|название|наименование)$/u.test(value));
  const brand = headers.findIndex(value => /^(бренд|марка|производитель)$/u.test(value));
  const amount = headers.findIndex(value => /^(было|начальный остаток|остаток|вес)(?: (?:г|гр|грамм|кг|g|kg))?$/u.test(value));
  const price = headers.findIndex(value => ['цена ₽/г', 'цена руб/г', 'цена за грамм', 'цена за г'].includes(value));
  return name < 0 || amount < 0 ? null : { name, brand, amount, price, scale: invoiceUnit(headers[amount]) === 'kg' ? 1000 : 1 };
}

export function previewOpeningStock(grid, rows) {
  const header = grid.findIndex(row => openingColumns(row));
  if (header < 0) return { error: 'В таблице нужны колонки «Аромат» и «Было г».' };
  const columns = openingColumns(grid[header]);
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
      grams: r2(columns.scale * (nonnegativeDecimal(weight) ?? NaN)),
      openingPrice: rawPrice ? nonnegativeDecimal(rawPrice) : undefined });
  }
  const changes = [];
  const problems = [];
  for (const { index, name, row, key, grams, openingPrice } of candidates) {
    const problem = !name ? 'name' : counts.get(key) > 1 ? 'duplicate' : existing.has(key) ? 'exists'
      : !Number.isFinite(grams) || !(grams > 0) ? 'weight' : openingPrice === null ? 'price' : '';
    if (problem) problems.push({ line: index, name, reason: problem });
    else changes.push({ row: { ...row, inventoryKey: row.key }, quantities: { start: String(grams) },
      openingPrice: openingPrice === undefined ? undefined : String(openingPrice) });
  }
  return { changes, problems };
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
