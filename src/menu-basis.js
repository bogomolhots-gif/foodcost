import { groupedDecimal, r2, receiptFlavor } from './calc.js';
export { lossBasis } from './loss-basis.js';

const safe = value => Number.isSafeInteger(value) && Math.abs(value) <= Number.MAX_SAFE_INTEGER / 4;
const nonnegative = value => Number.isFinite(value) && value >= 0;
const validId = id => typeof id === 'string' && /^[a-z0-9_-]{1,80}$/u.test(id);
function cents(value) {
  if (!Number.isFinite(value) || r2(value) !== value) return null;
  const amount = Math.round(value * 100);
  return safe(amount) ? amount : null;
}

// A separate local record, never part of soldMenu, a digest or a shared report.
// Keep recipe IDs and inventory keys, not display names. Preserve full ingredient
// rates and planned overhead so another quantity can be repriced exactly once.
export function menuBasis(station, report, menu, shelf, cost) {
  if (!report?.rows?.length || report.issue || !validId(station.venueId) ||
      station.menuRecipes?.length !== menu.length) return null;
  const recipes = new Map(menu.map(recipe => [recipe.id, recipe]));
  const originals = new Map(station.menuRecipes.map(row => [row.id, row]));
  const products = new Map(shelf.rows.map(row => [row.key, row]));
  const bad = new Set((station.arrivals ?? [])
    .filter(row => !(groupedDecimal(row.grams) > 0) || groupedDecimal(row.price) === null)
    .map(row => receiptFlavor(row).key));
  const rows = [];
  for (const sold of report.rows) {
    const recipe = recipes.get(sold.id), raw = originals.get(sold.id);
    if (!recipe || !raw || groupedDecimal(raw.price) !== sold.price ||
        raw.parts.some(part => !(groupedDecimal(part.grams) > 0))) return null;
    const parts = [];
    for (const { key, grams } of recipe.parts) {
      const row = products.get(key);
      if (!row || bad.has(key) || !row.hasPrice || row.missingOpeningPrice || row.invalidStart ||
          (row.startG > 0 && (row.inventoryKey !== key ||
            groupedDecimal(String(row.startValue).trim().replace(/\s*г(?:р\.?)?$/iu, '')) !== row.startG))) return null;
      parts.push([key, Number(grams), row.perG]);
    }
    rows.push({ id: sold.id, count: sold.count, price: cents(sold.price), cost: cents(sold.cost), parts });
  }
  const basis = { version: 1, venue: station.venueId, extras: cost.coal + cost.bowls + cost.supplies, rows };
  const details = validateRows(basis, report.count, cents(report.revenue), cents(report.cost));
  if (!details) return null;
  if (!Number.isFinite(report.measured?.remaining)) return basis;
  // An explicit null means this closure could not validate the weights.
  // Legacy snapshots with no such field still have their original totals.
  return { ...basis, usage: measuredWeights(shelf, details.rates, bad) };
}

// Optional detail inside the existing local snapshot. Keep measured weights
// only for keys already in the sold recipes. Other stock stays anonymous.
function measuredWeights(shelf, rates, bad) {
  const rows = [];
  let otherG = 0, otherRub = 0;
  for (const product of shelf.rows) {
    const { key, used, usedRub, counted, baseG } = product;
    if (!baseG && !rates.has(key) && !product.invalidCount) continue;
    if (!counted || product.invalidCount || !nonnegative(used) || !nonnegative(usedRub) ||
        key !== product.inventoryKey || bad.has(key) || !product.hasPrice || product.missingOpeningPrice ||
        [product.startValue, product.endValue].some(value =>
          groupedDecimal(String(value ?? '').trim().replace(/\s*г(?:р\.?)?$/iu, '')) === null)) return null;
    if (rates.has(key)) rows.push([key, used]);
    else { otherG += used; otherRub += usedRub; }
  }
  return rows.length === rates.size ? { rows, otherG, otherRub } : null;
}

// A cost is rounded for all servings of one position, exactly as at closing.
function recipeCost(parts, count, extras, rates) {
  let total = 0;
  for (const [key, grams, rate] of parts) {
    if (rates && !rates.has(key)) return null;
    total += grams * (rates ? rates.get(key) : rate);
  }
  const amount = (total + extras) * count;
  return nonnegative(amount) ? cents(r2(amount)) : null;
}

function validateRows(basis, count, revenue, cost) {
  if (basis?.version !== 1 || !nonnegative(basis.extras) || !Array.isArray(basis.rows) || !basis.rows.length) return null;
  const items = new Map(), rates = new Map();
  let qty = 0, sales = 0, expense = 0;
  for (const row of basis.rows) {
    if (!validId(row?.id) || items.has(row.id) || !safe(row.count) || row.count < 1 ||
        !safe(row.price) || row.price < 1 || !safe(row.cost) || row.cost < 0 ||
        !Array.isArray(row.parts) || !row.parts.length) return null;
    const seen = new Set();
    for (const part of row.parts) {
      if (!Array.isArray(part) || part.length !== 3) return null;
      const [key, grams, rate] = part;
      if (typeof key !== 'string' || !key || seen.has(key) || !nonnegative(grams) || !grams ||
          !nonnegative(rate) || (rates.has(key) && rates.get(key) !== rate)) return null;
      seen.add(key);
      rates.set(key, rate);
    }
    if (recipeCost(row.parts, row.count, basis.extras) !== row.cost) return null;
    const amount = row.count * row.price;
    qty += row.count;
    sales += amount;
    expense += row.cost;
    if (![qty, sales, expense].every(safe)) return null;
    items.set(row.id, { ...row, balance: amount - row.cost });
  }
  return qty === count && sales === revenue && expense === cost ? { items, rates, extras: basis.extras } : null;
}

export { safe, validId, cents, recipeCost, validateRows };
