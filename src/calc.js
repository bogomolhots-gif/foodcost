/* ══════════════════════════════════════════════════════════
   FOOD COST · чистая математика
   Ни React, ни DOM, ни Telegram — только числа.
   Вынесено из App.jsx как есть, чтобы можно было тестировать.
   ══════════════════════════════════════════════════════════ */

const parseInputNumber = value => parseFloat(String(value ?? "").replace(",", ".").replace(/\s/g, ""));

export const n = (v) => {
  const x = parseInputNumber(v);
  return Number.isFinite(x) ? x : 0;
};
export const filled = (v) => v !== undefined && v !== null && String(v).trim() !== "";
const invalidAmount = (value, units = null) => {
  if (!filled(value)) return false;
  const text = String(value).trim();
  return nonnegativeDecimal(units ? text.replace(units, "") : text) === null;
};
const gramsUnit = /\s*г(?:р\.?)?$/iu;
const rublesUnit = /\s*(?:₽|руб\.?)$/iu;
// Keep real fractions. Snap only the floating-point noise around a half cent
// (e.g. 13.5 × 5.01 is represented as 67.63499999999999).
export function r2(x) {
  if (!isFinite(x)) return 0;
  const cents = Math.abs(x) * 100;
  const half = Math.floor(cents) + 0.5;
  const tie = Math.abs(cents - half) <= Math.min(1e-7, Number.EPSILON * cents * 2);
  return Math.sign(x) * Math.round(tie ? half : cents) / 100;
}

// Receipts are entered in hundredths. A long series of deliveries should
// still equal the count entered by hand. Preserve finer imported quantities.
export function addAmount(a, b) {
  const sum = a + b;
  const nearest = Math.round(sum * 100) / 100;
  const noise = Number.EPSILON * (Math.abs(a) + Math.abs(b)) * 2;
  return Math.abs(sum - nearest) <= noise ? nearest : sum;
}

// Round the cost once. The rest of the selling price is the displayed margin.
export const unitMargin = (price, total) => r2(r2(price) - r2(total));

export function nonnegativeDecimal(value) {
  const text = String(value ?? "").replace(/\s/g, "").replace(",", ".");
  if (!/^(?:\d+(?:\.\d*)?|\.\d+)$/.test(text)) return null;
  const number = Number(text);
  return Number.isFinite(number) ? number : null;
}

// Keep full unit-price precision, but never silently turn "8 50" into 850.
export function groupedDecimal(value) {
  const text = String(value ?? "").trim();
  if (/\s/u.test(text) && !/^\d{1,3}(?:[ \u00a0\u202f]\d{3})+(?:[.,]\d*)?$/u.test(text)) return null;
  return nonnegativeDecimal(text);
}

// Till and invoice exports may contain grouped thousands, decimal zeros and a unit.
// Never accept the numeric prefix of a malformed count.
export function readWholeCount(value) {
  const text = String(value ?? "").trim();
  if (!text) return 0;
  const match = /^(\d+|\d{1,3}(?:[ \u00a0\u202f]\d{3})+)(?:[.,]0+)?(?:\s*шт\.?)?$/iu.exec(text);
  if (!match) return null;
  const count = Number(match[1].replace(/\s/g, ""));
  return Number.isSafeInteger(count) ? count : null;
}

export function validPurchaseDate(date) {
  if (typeof date !== "string" || !/^\d{4}-\d{2}-\d{2}$/u.test(date)) return false;
  const value = new Date(`${date}T00:00:00Z`);
  return !Number.isNaN(value.getTime()) && value.toISOString().slice(0, 10) === date;
}

// Undated legacy entries keep their existing last-entered order.
function newestPurchase(current, comparison) {
  if (!current || (current.date && comparison?.date && comparison.date > current.date)) return comparison;
  return current;
}

// A corrected receipt can keep its original pack size even when the new
// weight no longer corresponds to whole packs. Quote such a row by weight.
export function wholePackGrams(grams, packG) {
  const quantity = packG ? grams / packG : 0;
  return quantity >= 1 && Math.abs(quantity - Math.round(quantity)) < 1e-6 ? packG : null;
}

function purchaseForOrder(current, next) {
  // Only repeated lines for the same flavor, invoice and pack form one quote.
  if (!next.invoiceId || current?.invoiceId !== next.invoiceId || current.packG !== next.packG ||
      current.date !== next.date || current.supplier !== next.supplier) {
    return newestPurchase(current, next);
  }
  // Restored backups may contain free samples. Keep their stock, but use
  // paid rows for the supplier quote whenever there are any.
  if (!next.rubles) return current;
  if (!current.rubles) return next;
  return { ...current, combined: true, packMismatch: current.packMismatch || next.packMismatch,
    grams: addAmount(current.grams, next.grams), rubles: addAmount(current.rubles, next.rubles) };
}

function purchaseTerms(purchase) {
  if (!purchase) return null;
  const { grams, rubles, packG, date, supplier } = purchase;
  return { pricePerG: rubles / grams, packG, ...(date && { date }), ...(supplier && { supplier }) };
}

function menuPriceFor(total, percent) {
  if (!percent || !(total > 0)) return null;
  // Avoid promoting a whole rouble to the next one due to binary round-off.
  const value = total * 100 / percent;
  return Number.isFinite(value) ? Math.ceil(value - Number.EPSILON * value * 2) : null;
}

const FLAVOR_KEY_PREFIX = "flavor:";
const flavorKey = (name, brand) => brand ? FLAVOR_KEY_PREFIX + JSON.stringify([name, brand]) : name;

export function receiptFlavor(row) {
  const name = String(row.name || "").trim() || "—";
  const brand = String(row.brand || "").trim();
  return { name, brand, key: flavorKey(name, brand) };
}

export function flavorFromKey(key) {
  if (!key.startsWith(FLAVOR_KEY_PREFIX)) return null;
  try {
    const parts = JSON.parse(key.slice(FLAVOR_KEY_PREFIX.length));
    if (Array.isArray(parts) && parts.length === 2 && parts.every(value => typeof value === "string" && value)) {
      const [name, brand] = parts;
      return { name, brand };
    }
  } catch { /* старое название может содержать тот же префикс */ }
  return null;
}

/* Полка: по каждому аромату — цена грамма, реализация, остаток, запас в днях.
   Цена грамма — скользящее среднее:
   (остаток на начало × прошлая цена + сумма приходов) / (остаток на начало + вес приходов) */
export function computeShelf(d) {
  const groups = new Map();
  const arrivalsByName = new Map();
  const invoices = new Map((d.invoices || []).map(invoice => [invoice.id, invoice]));
  const inventory = d.inv || {};
  (d.arrivals || []).forEach((a) => {
    const { name, brand, key } = receiptFlavor(a);
    const cur = groups.get(key) || { key, name, brand, g: 0, rub: 0, inventoryKey: key };
    const grams = n(a.grams);
    const rubles = nonnegativeDecimal(a.price);
    cur.g = addAmount(cur.g, grams);
    cur.rub = addAmount(cur.rub, n(a.price));
    if (grams > 0 && rubles !== null && Number.isFinite(rubles / grams)) {
      const source = invoices.get(a.invoiceId) ?? a;
      const enteredDate = source.purchaseDate || String(source.importedAt ?? "").slice(0, 10);
      const date = validPurchaseDate(enteredDate) ? enteredDate : null;
      const supplier = typeof source.supplier === "string" ? source.supplier : "";
      const declaredPack = nonnegativeDecimal(a.packG);
      const packG = wholePackGrams(grams, declaredPack);
      const packMismatch = !!declaredPack && !packG;
      cur.purchase = purchaseForOrder(cur.purchase, { invoiceId: a.invoiceId, grams, rubles, packG, packMismatch, date, supplier });
    }
    groups.set(key, cur);
    const matches = arrivalsByName.get(name) ?? new Set();
    matches.add(key);
    arrivalsByName.set(name, matches);
  });

  for (const inventoryKey of Object.keys(inventory)) {
    const product = flavorFromKey(inventoryKey);
    const matches = arrivalsByName.get(inventoryKey);
    const only = matches?.size === 1 ? matches.values().next().value : null;
    const key = !product && only && !Object.prototype.hasOwnProperty.call(inventory, only) ? only : inventoryKey;
    const group = groups.get(key) ?? { key, name: product?.name ?? inventoryKey,
      brand: product?.brand ?? "", g: 0, rub: 0 };
    groups.set(key, { ...group, inventoryKey });
  }

  // Keep the 1-day arithmetic guard, but never turn it into a real
  // supplier order. Only the optional horizon may inherit the period.
  const period = nonnegativeDecimal(d.days);
  const horizon = filled(d.purchaseDays) ? nonnegativeDecimal(d.purchaseDays) : undefined;
  const invalidDays = !(period >= 1);
  const invalidPurchaseDays = horizon !== undefined && !(horizon >= 1);
  const days = invalidDays ? 1 : period;
  const purchaseDays = invalidDays || invalidPurchaseDays ? null : horizon ?? days;
  const nameCounts = new Map();
  for (const row of groups.values()) nameCounts.set(row.name, (nameCounts.get(row.name) ?? 0) + 1);

  const rows = [...groups.values()].map((a) => {
    const iv = inventory[a.inventoryKey] || {};
    const openingPrice = String((d.prices || {})[a.inventoryKey] ?? "");
    const enteredPrice = groupedDecimal(openingPrice);
    const startG = n(iv.start);
    const endG = n(iv.end);
    const counted = filled(iv.end);
    const missingOpeningPrice = startG > 0 && enteredPrice === null;
    const hasPrice = enteredPrice !== null || a.g > 0;
    const prevPrice = enteredPrice ?? (a.g > 0 ? a.rub / a.g : 0);

    const baseG = addAmount(startG, a.g);
    const baseRub = startG * prevPrice + a.rub;
    const perG = baseG > 0 ? baseRub / baseG : prevPrice;

    const used = counted ? addAmount(baseG, -endG) : 0;
    const invalidStart = invalidAmount(iv.start, gramsUnit);
    const invalidEnd = counted && (invalidAmount(iv.end, gramsUnit) || (!invalidStart && used < 0));
    const invalidCount = invalidStart || invalidEnd;
    const stockNow = counted && !invalidCount ? endG : Math.max(0, baseG);
    const perDay = counted && !invalidCount && used > 0 ? used / days : 0;
    const ambiguous = nameCounts.get(a.name) > 1;
    const previousTerms = d.purchaseTerms?.[a.key] ?? d.purchaseTerms?.[a.inventoryKey];
    const previousPrice = nonnegativeDecimal(previousTerms?.pricePerG);
    const carried = previousPrice === null ? null : {
      pricePerG: previousPrice, packG: nonnegativeDecimal(previousTerms.packG) || null,
      ...(validPurchaseDate(previousTerms.date) && { date: previousTerms.date }),
      ...(typeof previousTerms.supplier === "string" && previousTerms.supplier && { supplier: previousTerms.supplier }),
    };
    const latest = newestPurchase(purchaseTerms(a.purchase), carried);
    const source = latest === carried ? null : a.purchase;
    const toOrder = purchaseDays === null ? null : Math.max(addAmount(perDay * purchaseDays, -stockNow), 0);
    const orderPacks = d.purchaseMode === "packs" && latest?.packG && toOrder >= 0.01
      ? Math.ceil(r2(toOrder) / latest.packG - 1e-10) : null;
    // Keep the demand forecast exact. Price the quantity that is actually
    // copied to the order, then sum the same cents as in the purchase CSV.
    const orderG = toOrder === null ? null : orderPacks === null ? r2(toOrder) : orderPacks * latest.packG;
    const orderPrice = latest?.pricePerG ?? (hasPrice && !missingOpeningPrice ? perG : null);
    const orderValue = orderPrice === null || orderG === null ? null : orderG * orderPrice;

    return {
      key: a.key, inventoryKey: a.inventoryKey, name: a.name, brand: a.brand,
      label: ambiguous ? `${a.name} · ${a.brand || "Бренд не указан"}` : a.name,
      inG: a.g, inRub: a.rub, startG, endG, counted, invalidCount, invalidStart, invalidEnd,
      needsMeasurement: !counted && baseG > 0,
      startValue: iv.start ?? "", endValue: iv.end ?? "", baseG, baseRub,
      openingPrice, missingOpeningPrice, hasPrice,
      perG, used, usedRub: used * perG,
      stockNow, stockRub: stockNow * perG,
      perDay,
      daysLeft: perDay > 0 ? stockNow / perDay : null,
      toOrder, orderG, orderPacks, latest,
      priceBasis: source?.combined ? { grams: source.grams, rubles: source.rubles } : null,
      packMismatch: !!source?.packMismatch,
      orderRub: Number.isFinite(orderValue) ? r2(orderValue) : null,
    };
  });

  rows.sort((x, y) => (y.used - x.used) || (y.inG - x.inG) || x.name.localeCompare(y.name));

  const countedRows = rows.filter((r) => r.counted && !r.invalidCount);
  const usedG = countedRows.reduce((s, r) => addAmount(s, r.used), 0);
  const usedRub = countedRows.reduce((s, r) => s + r.usedRub, 0);
  const pricedUsedG = countedRows.filter(row => row.hasPrice).reduce((sum, row) => sum + row.used, 0);
  const inG = rows.reduce((s, r) => addAmount(s, r.inG), 0);
  const inRub = rows.reduce((s, r) => addAmount(s, r.inRub), 0);
  const availableG = rows.filter(row => row.hasPrice).reduce((sum, row) => sum + row.baseG, 0);
  const availableRub = rows.reduce((s, r) => s + r.baseRub, 0);

  return {
    rows,
    anyCounted: countedRows.length > 0,
    unmeasuredCount: rows.reduce((count, row) => count + Number(row.needsMeasurement), 0),
    hasNegative: rows.some((r) => r.invalidCount),
    inG, inRub,
    stockG: rows.reduce((s, r) => addAmount(s, r.stockNow), 0),
    stockRub: rows.reduce((s, r) => s + r.stockRub, 0),
    usedG, usedRub,
    pricedUsedG, pricedAvailableG: availableG,
    openingPricesMissing: rows.filter(row => row.missingOpeningPrice).length,
    avgSold: pricedUsedG > 0 ? usedRub / pricedUsedG : 0,
    avgStock: inG > 0 ? inRub / inG : 0,
    avgAvailable: availableG > 0 ? availableRub / availableG : 0,
    purchaseDays, invalidDays, invalidPurchaseDays,
    purchaseRub: purchaseDays === null ? null : rows.reduce((sum, row) => row.toOrder >= 0.01 ? addAmount(sum, row.orderRub ?? 0) : sum, 0),
    purchaseQuoteMissing: rows.filter(row => row.toOrder >= 0.01 && row.orderRub === null).length,
  };
}

// A subtotal can cover only part of the weight. An arrival for an unpriced
// opening balance provides an estimate, not the original purchase cost.
export function priceCoverage(shelf) {
  const used = { pricedG: shelf.usedG, unknownG: 0, estimatedG: 0 };
  const stock = { pricedG: shelf.stockG, unknownG: 0, estimatedG: 0 };
  for (const row of shelf.rows) {
    if (!row.missingOpeningPrice) continue;
    const field = row.hasPrice ? "estimatedG" : "unknownG";
    if (row.counted && !row.invalidCount) used[field] = addAmount(used[field], row.used);
    stock[field] = addAmount(stock[field], row.stockNow);
  }
  used.pricedG = addAmount(used.pricedG, -used.unknownG);
  stock.pricedG = addAmount(stock.pricedG, -stock.unknownG);
  return { used, stock };
}

// An explicit zero may be intentional. An empty field while changing the
// purchase unit must not silently turn the active expense into free charcoal.
export function coalInputIssues(d) {
  const box = d.coalMode === "box";
  const price = box ? d.boxPrice : d.coalPrice;
  const used = n(d.coalsPerBowl) > 0;
  const errors = {};
  if (!filled(d.coalsPerBowl) || invalidAmount(d.coalsPerBowl)) errors.amount = "Кубиков на чашу";
  if ((used && !filled(price)) || invalidAmount(price, rublesUnit)) {
    errors.price = box ? "Цена коробки" : "Цена одного кубика";
  }
  if (box && (invalidAmount(d.boxCoals) || (used && n(price) > 0 && n(d.boxCoals) < 1) ||
      !Number.isSafeInteger(n(d.boxCoals)))) errors.size = "Кубиков в коробке (целое число от 1)";
  return errors;
}

// A purchase needs whole boxes. Keep the existing monthly expense based on
// consumption so that unused cubes do not inflate the cost of each bowl.
export function coalPurchasePlan(d) {
  if (d.coalMode !== "box" || Object.keys(coalInputIssues(d)).length ||
      invalidAmount(d.hookahs) || n(d.hookahs) < 1 || n(d.boxCoals) < 1) return null;
  const demand = n(d.coalsPerBowl) * n(d.hookahs);
  if (!(demand > 0)) return null;
  // Ignore binary noise at an integer boundary, e.g. 0.07 × 100.
  const required = Math.ceil(demand - Math.min(1e-7, Number.EPSILON * demand * 2));
  const boxes = Math.ceil(required / n(d.boxCoals));
  const quantity = boxes * n(d.boxCoals);
  const cash = boxes * n(d.boxPrice);
  if (!Number.isSafeInteger(quantity) || !Number.isFinite(cash * 100)) return null;
  return { required, boxes, left: quantity - required, cash: r2(cash) };
}

// Blanking a field to type a replacement must not turn a draft into
// a free ingredient. An explicit zero or a priced shelf is still valid.
export function tobaccoInputIssues(d, cost) {
  const issues = {};
  if (!filled(d.gramsPerBowl) || invalidAmount(d.gramsPerBowl, gramsUnit)) issues.weight = "Закладка в чашу";
  if ((d.gramSource !== "auto" || cost.autoPriceFallback) &&
      (!filled(d.manualGram) || invalidAmount(d.manualGram, rublesUnit))) issues.price = "Цена грамма";
  return issues;
}

// A new, untouched row is optional. Once named it needs an explicit
// amount, just like charcoal. Spaces may only separate whole thousands.
export function supplyInputIssue(item) {
  if (!filled(item.cost)) return filled(item.name) ? "Введите сумму за месяц. Если трат нет, укажите 0." : "";
  const text = String(item.cost).trim().replace(rublesUnit, "");
  const amount = groupedDecimal(text);
  if (amount === null || !Number.isFinite(amount * 100)) {
    return "Проверьте сумму. Введите число от нуля, например 1 200,50.";
  }
  return "";
}

export function invalidCostInputs(d, cost) {
  // The calculator stays finite while the user is typing. Do not treat its
  // temporary division fallbacks as completed costs in the UI or a report.
  const issues = [];
  if (!invalidAmount(d.hookahs) && n(d.hookahs) < 1) issues.push("Кальянов за месяц (от 1)");
  issues.push(...Object.values(tobaccoInputIssues(d, cost)), ...Object.values(coalInputIssues(d)));
  const fields = [
    ["Кальянов за месяц", d.hookahs],
    ["Цена в меню", d.price, rublesUnit], ["Целевой food cost", d.targetFoodCost, /%$/u],
    ["Бой чаш", d.breakQty],
  ];
  for (const bowl of d.bowls ?? []) {
    const label = bowl.name || "Чаши";
    if (n(bowl.sum) > 0) {
      if (!invalidAmount(bowl.months) && !n(bowl.months)) issues.push(`${label} · срок в месяцах (больше 0)`);
      if (n(d.breakQty) > 0 && !invalidAmount(bowl.qty) && !n(bowl.qty)) issues.push(`${label} · штук в партии (больше 0)`);
    }
    fields.push([`${label} · цена партии`, bowl.sum, rublesUnit], [`${label} · штук в партии`, bowl.qty], [`${label} · срок в месяцах`, bowl.months]);
  }
  for (const [index, item] of (d.supplies ?? []).entries()) {
    if (supplyInputIssue(item)) issues.push(`${String(item.name ?? "").trim() || `Расходник ${index + 1}`} · сумма за месяц`);
  }
  return issues.concat(fields.filter(([, value, unit]) => invalidAmount(value, unit)).map(([label]) => label));
}

/* Себестоимость одного кальяна */
export function computeCost(d, shelf) {
  const hookahs = Math.max(n(d.hookahs), 1);
  const gramsPerBowl = n(d.gramsPerBowl);

  const hasAutomaticPrice = shelf.pricedUsedG > 0 || shelf.pricedAvailableG > 0;
  const autoPriceFallback = d.gramSource === "auto" && !hasAutomaticPrice;
  const avgAuto = shelf.pricedUsedG > 0 ? shelf.avgSold : shelf.avgAvailable;
  const avgGram = d.gramSource === "auto" && hasAutomaticPrice ? avgAuto : n(d.manualGram);

  const coalUnit = d.coalMode === "box"
    ? (n(d.boxCoals) > 0 ? n(d.boxPrice) / n(d.boxCoals) : 0)
    : n(d.coalPrice);

  const bowlSum = (d.bowls || []).reduce((s, b) => s + n(b.sum), 0);
  const bowlQty = (d.bowls || []).reduce((s, b) => s + n(b.qty), 0);
  const countsKnown = (d.bowls || []).every(b => n(b.sum) <= 0 || n(b.qty) > 0);
  const bowlUnit = countsKnown && bowlQty > 0 ? bowlSum / bowlQty : 0;
  const bowlsPlanned = (d.bowls || []).reduce(
    (s, b) => s + (n(b.months) > 0 ? n(b.sum) / n(b.months) : 0), 0);
  const breakMonthly = n(d.breakQty) * bowlUnit;
  const bowlsMonthly = bowlsPlanned + breakMonthly;

  const suppliesMonthly = (d.supplies || []).reduce((s, x) => s + n(x.cost), 0);

  const tobacco = avgGram * gramsPerBowl;
  const coal = n(d.coalsPerBowl) * coalUnit;
  const bowls = bowlsMonthly / hookahs;
  const supplies = suppliesMonthly / hookahs;
  const total = tobacco + coal + bowls + supplies;

  const price = n(d.price);
  const target = n(d.targetFoodCost ?? 30);
  const targetFoodCost = target > 0 && target <= 100 ? target : null;
  const targetPrice = menuPriceFor(total, targetFoodCost);
  const costBudget = targetFoodCost && price > 0 ? price * (targetFoodCost / 100) : null;
  const sales = readWholeCount(d.factHookahs);
  const factHookahs = sales ?? 0;
  // The till covers the whole shelf. Comparing partial usage to all sales
  // would invent an apparent saving while the count is still in progress.
  const complete = shelf.anyCounted && !shelf.hasNegative && !shelf.unmeasuredCount;
  const factGrams = factHookahs > 0 && complete ? shelf.usedG / factHookahs : 0;
  // Compare the period totals before dividing to preserve half-kopeck ties.
  const excess = factGrams > 0 ? addAmount(shelf.usedG, -gramsPerBowl * factHookahs) : 0;
  const deltaG = factGrams > 0 ? excess / factHookahs : 0;

  return {
    hookahs, gramsPerBowl, avgGram, avgAuto, autoPriceFallback, coalUnit, bowlUnit,
    bowlsPlanned, breakMonthly, bowlsMonthly, suppliesMonthly,
    tobacco, coal, bowls, supplies, total,
    price,
    targetFoodCost, targetPrice, costBudget,
    margin: unitMargin(price, total),
    fc: price > 0 ? (total / price) * 100 : 0,
    markup: total > 0 && price > 0 ? (price / total - 1) * 100 : 0,
    factHookahs, invalidFactHookahs: sales === null, factGrams, deltaG,
    excessG: excess, deltaRub: excess * avgGram,
    hookahsByTobacco: gramsPerBowl > 0 ? shelf.usedG / gramsPerBowl : 0,
    monthTobaccoG: hookahs * gramsPerBowl,
    monthTobaccoRub: hookahs * tobacco,
    monthCoal: hookahs * coal,
    monthTotal: hookahs * total,
    monthRevenue: hookahs * price,
    monthProfit: hookahs * (price - total),
  };
}

export function computeMixQuote(parts, shelf, cost) {
  return priceRecipe(parts, new Map(shelf.rows.map(item => [item.key, item])), cost);
}

// Yield is per recipe, without reserving stock. A known purchase price
// doesn't tell us how much is left. Only use actual, valid counts.
function recipeCapacity(lines, products) {
  const needs = new Map();
  for (const { key, label, weight } of lines) {
    if (!(weight > 0)) return null;
    const same = needs.get(key);
    if (same) same.grams = addAmount(same.grams, weight);
    else needs.set(key, { key, label, grams: weight });
  }
  let issue = null, limiting = null;
  for (const item of needs.values()) {
    const row = products.get(item.key);
    if (!row) return { ...item, issue: "missing", count: null };
    if (row.invalidCount || !row.counted) {
      if (!issue || row.invalidCount) {
        issue = { ...item, issue: row.invalidCount ? "invalid" : "unmeasured", count: null };
      }
      continue;
    }
    // Correct only floating point noise at a whole serving (24.9 / 8.3).
    const ratio = row.stockNow / item.grams;
    const count = Math.floor(ratio + Math.min(1e-7, Number.EPSILON * ratio * 2));
    if (!Number.isSafeInteger(count) || count < 0) return null;
    if (!limiting || count < limiting.count) limiting = { ...item, count, stockG: row.stockNow };
  }
  return issue ?? limiting;
}

export function priceRecipe(parts, products, cost) {
  const lines = parts.map((part) => {
    const product = products.get(part.key);
    const weight = nonnegativeDecimal(part.grams);
    const price = product?.hasPrice && !product.missingOpeningPrice && !product.invalidStart && product.startG >= 0 &&
      Number.isFinite(product.perG) && product.perG >= 0 ? product.perG : null;
    const label = product ? (product.brand ? `${product.brand} · ${product.name}` : product.name) : part.label;
    return { ...part, label, weight, price, missing: !product, invalidStart: !!product?.invalidStart,
      subtotal: price !== null && weight > 0 ? weight * price : null };
  });
  const grams = lines.reduce((sum, line) => addAmount(sum, line.weight ?? 0), 0);
  const extras = cost.coal + cost.bowls + cost.supplies;
  const complete = lines.length > 0 && lines.every(line => Number.isFinite(line.subtotal)) &&
    [cost.coal, cost.bowls, cost.supplies].every(value => Number.isFinite(value) && value >= 0);
  const tobacco = complete ? lines.reduce((sum, line) => sum + line.subtotal, 0) : null;
  const total = tobacco === null ? null : tobacco + extras;
  return { lines, grams, tobacco, extras, total, capacity: recipeCapacity(lines, products),
    targetPrice: menuPriceFor(total, cost.targetFoodCost),
    foodCost: total !== null && cost.price > 0 ? (total / cost.price) * 100 : null };
}

/* Значения по умолчанию — то, что приложение показывает на старте */
export const DEFAULTS = {
  profile: null,          // {venue, role, name, phone, consent, tgId, tgUser, createdAt}
  venueId: "primary", venueArchives: [],
  arrivals: [], invoices: [], inv: {}, prices: {},
  stockMoves: [], transferHead: null, // Journal and most recent reversible opening-stock transfer.
  countSheets: [],         // Outstanding assignments and compact receipts for shared counts.
  actionLog: [],           // Additional device-dated operations for this venue only.
  days: "30", purchaseDays: "", purchaseMode: "grams", purchaseTerms: {}, supplierPrices: [],
  workSchedule: null, // Optional confirmed working and in-stock days for this inventory period only.
  shiftLosses: null, // Observed losses already included in the measured usage, never a stock deduction.
  supplierConditions: {}, // Delivery assumptions per venue, independent of receipts and closing periods.
  gramSource: "manual", manualGram: "8",
  gramsPerBowl: "24", bowlModel: null, mixBowlModel: null,
  coalMode: "unit", coalPrice: "8", boxPrice: "", boxCoals: "", coalsPerBowl: "7",
  hookahs: "2000", factHookahs: "",
  bowls: [{ id: "b1", name: "Чаши", sum: "30000", qty: "", months: "2" }],
  breakQty: "0",
  supplies: [
    { id: "s1", name: "Моющее средство", cost: "1000" },
    { id: "s2", name: "Ершики", cost: "1000" },
  ],
  price: "900", targetFoodCost: "30",
  mixQuote: [], menuRecipes: [], menuSales: {},
  seenDemo: false,
  history: [],            // закрытые периоды, свежие сверху
  previousInvoiceFiles: null, // отпечатки файлов только за прошлый период
  periodUndo: null,        // данные последнего закрытия до начала нового учёта
  queue: [],              // отчёты, которые не ушли в админку
};
