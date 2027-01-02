import { filled, groupedDecimal, readWholeCount, receiptFlavor } from './calc.js';
import { units } from './work-observations.js';

// Keep closure fully local even if the detailed report has never been loaded.
// Only an explicitly started loss register opts in to storing per-product data.
// Tuples contain the shelf key, measured usage, unit cost and reconciled norm.
export function lossBasis(station, shelf, review, report) {
  const badWeight = new Set(), badPrice = new Set();
  for (const receipt of station.arrivals ?? []) {
    const { key } = receiptFlavor(receipt);
    if (!units(receipt.grams)) badWeight.add(key);
    if (groupedDecimal(receipt.price) === null) badPrice.add(key);
  }
  const sales = Object.values(station.menuSales ?? {}).map(readWholeCount);
  const zero = filled(station.factHookahs) && readWholeCount(station.factHookahs) === 0 && sales.every(n => n === 0);
  const plans = new Map(review?.rows && sales.every(n => n !== null) &&
    sales.reduce((a, b) => a + b, 0) === review.total
    ? review.rows.map(({ product, plan }) => [product.key, plan]) : []);
  const rows = shelf.rows.map(row => {
    const { key } = row;
    const reliable = key === row.inventoryKey && receiptFlavor(row).key === key &&
      row.name !== '—' && !row.invalidStart && units(row.startValue) !== null && !badWeight.has(key);
    const price = reliable && row.hasPrice && !row.missingOpeningPrice && !badPrice.has(key) &&
      Number.isFinite(row.perG) ? row.perG : null;
    const used = reliable && row.counted && !row.invalidCount && units(row.endValue) !== null &&
      Number.isFinite(row.used) ? row.used : null;
    return [key, used, price, zero ? 0 : plans.get(key) ?? null];
  });
  return { version: 1, venue: station.venueId, rows, book: station.shiftLosses ?? null, days: groupedDecimal(station.days),
    rounding: report?.measured?.rounding ?? null, anchor: station.history?.[0]?.id ?? null };
}
