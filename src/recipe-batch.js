import { filled, groupedDecimal, r2, receiptFlavor } from "./calc.js";

const units = grams => Math.round(grams * 1e6);
const valid = amount => Number.isFinite(amount) && amount >= 0 && amount <= Number.MAX_SAFE_INTEGER / 200;
const cents = amount => valid(amount) ? Math.round(r2(amount) * 100) : null;
const gramsField = raw => groupedDecimal(String(raw).trim().replace(/\s*г(?:р\.?)?$/iu, ""));

function inspect({ row, label, grams, issue }, price, receiptIssue, count) {
  const required = units(grams) * count;
  const item = { label, grams, requiredG: required / 1e6, issue, stockG: null, capacity: null,
    shortG: null, price: null, cents: null };
  if (row) item.shelfLabel = [row.brand, row.name].filter(Boolean).join(" · ");
  if (issue) return item;
  const legacy = row.inventoryKey !== row.key;
  const badStart = row.invalidStart || (filled(row.startValue) && gramsField(row.startValue) !== row.startG);
  if (badStart || receiptIssue === "weight") {
    item.issue = badStart ? "start" : "weight";
    return item;
  }
  if (!row.counted) item.stockIssue = "unmeasured";
  else if (legacy) item.stockIssue = "legacy";
  else if (row.invalidCount || gramsField(row.endValue) !== row.stockNow || !(row.stockNow >= 0) ||
    !Number.isSafeInteger(units(row.stockNow)) || units(row.stockNow) / 1e6 !== row.stockNow) {
    item.stockIssue = "invalid";
  } else {
    const available = units(row.stockNow);
    item.stockG = row.stockNow;
    item.capacity = Math.floor(available / units(grams));
    item.shortG = Math.max(0, required - available) / 1e6;
  }

  if (legacy && row.startG > 0) item.priceIssue = "legacyPrice";
  else if (receiptIssue) item.priceIssue = "receipt";
  else if (row.missingOpeningPrice) item.priceIssue = "opening";
  else if (!valid(price) || !valid(item.requiredG * price)) item.priceIssue = "price";
  else {
    item.price = price;
    item.cents = cents(item.requiredG * price);
  }
  return item;
}

// Use full-precision rates until the whole batch has been priced. Allocate
// residual kopecks to the items with the largest fractional remainders.
function splitTobacco(items, totalCents) {
  let remaining = totalCents;
  const parts = items.map(item => {
    const raw = item.requiredG * item.price * 100;
    item.cents = Math.floor(raw);
    remaining -= item.cents;
    return { item, remainder: raw - item.cents };
  }).sort((a, b) => b.remainder - a.remainder);
  for (const { item } of parts) {
    if (remaining <= 0) break;
    item.cents++;
    remaining--;
  }
}

// Only the current venue's matched rows, ordinary price quote and receipts.
// Nothing from a guest link can set a rate, a count on hand or a transaction.
export function recipeBatch(recipe, quote, arrivals, requested, invalidCost = false) {
  if (!/^[1-9]\d{0,2}$/.test(String(requested))) return { error: "Введите целое число чаш от 1 до 999." };
  const count = Number(requested);
  if (!Number.isSafeInteger(units(recipe.total) * count)) return { error: "Слишком большой вес. Проверьте рецепт." };
  const rates = new Map(quote.lines.map(line => [line.key, line.price]));
  const issues = new Map();
  for (const receipt of arrivals) {
    const { key } = receiptFlavor(receipt);
    if (!rates.has(key)) continue;
    const weight = groupedDecimal(receipt.grams);
    if (!valid(weight) || !weight) issues.set(key, "weight");
    else if (!valid(groupedDecimal(receipt.price)) && !issues.has(key)) issues.set(key, "receipt");
  }
  const items = recipe.review.map(part => inspect(part, rates.get(part.row?.key), issues.get(part.row?.key), count));
  const measured = items.filter(item => item.capacity !== null);
  const knownShortG = measured.reduce((sum, item) => sum + units(item.shortG), 0) / 1e6;
  const capacity = measured.length === items.length ? Math.min(...items.map(item => item.capacity)) : null;
  const priced = items.every(item => item.cents !== null);
  const rawTobacco = priced ? items.reduce((sum, item) => sum + item.requiredG * item.price, 0) : null;
  const tobaccoCents = cents(rawTobacco);
  if (tobaccoCents !== null) splitTobacco(items, tobaccoCents);
  const extras = invalidCost || !valid(quote.extras) ? null : cents(quote.extras * count);
  const totalCents = extras !== null && tobaccoCents !== null ? cents(rawTobacco + quote.extras * count) : null;
  // Assign any rounding difference to overhead so the two displayed costs reconcile.
  const extrasCents = totalCents === null ? extras : totalCents - tobaccoCents;
  return { count, items, requiredG: units(recipe.total) * count / 1e6, capacity, measured: measured.length,
    shortG: capacity === null ? null : knownShortG, knownShortG, tobaccoCents, extrasCents, totalCents };
}
