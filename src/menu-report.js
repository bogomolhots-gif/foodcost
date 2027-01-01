import { filled, nonnegativeDecimal, priceRecipe, r2, readWholeCount, receiptFlavor } from './calc.js';
import { invoiceCsvText } from './invoice.js';
import { readMenuSales, reconcileMenu } from './stock-review.js';

// Keep the full cost of a recipe until it has been multiplied by its sales.
// The displayed lines, the CSV and the sum all use the same integer kopecks.
function cents(value) {
  if (!Number.isFinite(value) || value < 0) return null;
  const amount = Math.round(r2(value) * 100);
  return Number.isSafeInteger(amount) ? amount : null;
}

const invalidAmount = { issue: 'Проверьте суммы, вес и число продаж. Значения слишком велики для точного расчёта.', action: 'sales' };

// A count tells us how much tobacco left the shelf. It cannot say which
// recipe used the extra tobacco. Only adjust the period as a whole.
function measuredCosts(review, shelf, invalidReceipts, cost, recipeCents, salesCents) {
  if (review.pending.length) return {
    issue: 'Осталось замерить позиций на полке · ' + review.pending.length + '.',
    action: 'measure', key: review.pending[0].key,
  };
  let over = 0, under = 0;
  for (const { product, rubles } of review.rows) {
    if (product.used > 0 && invalidReceipts.has(product.key)) return {
      issue: 'Проверьте цену и вес прихода «' + product.label + '».', action: 'receipt',
    };
    if (rubles === null) return {
      issue: 'Уточните начальную цену «' + product.label + '» для сверки с замерами.', action: 'price', key: product.key,
    };
    const amount = cents(Math.abs(rubles));
    if (amount === null) return invalidAmount;
    if (rubles > 0) over += amount;
    else under += amount;
  }
  const extras = (cost.coal + cost.bowls + cost.supplies) * review.total;
  const actual = cents(shelf.usedRub + extras);
  if (actual === null || !Number.isSafeInteger(over) || !Number.isSafeInteger(under)) return invalidAmount;
  const change = actual - recipeCents;
  return {
    over: over / 100, under: under / 100, rounding: (change - (over - under)) / 100,
    change: change / 100, remaining: (salesCents - actual) / 100,
  };
}

// menu is the current venue's validated readMenuRecipes result. Never fall
// back to the generic menu price, manual gram price or planned monthly volume.
export function menuReport(station, shelf, cost, menu, reconciliation) {
  if (!menu.length) return {
    issue: 'Сохраните чашу с ценой в меню, затем укажите продажи по рецептам.', action: 'mix',
  };
  if (!shelf.rows.length) return {
    issue: 'Добавьте поставку или начальные остатки, чтобы оценить рецепты по ценам полки.', action: 'receipt',
  };
  const sales = readMenuSales(menu, station.menuSales);
  if (Object.entries(station.menuSales ?? {}).some(([id, value]) => !Object.hasOwn(sales, id) && readWholeCount(value) !== 0)) {
    return { issue: 'Есть продажи без рецепта. Проверьте состав меню и внесите продажи заново.', action: 'sales' };
  }
  const review = reconciliation ?? reconcileMenu(menu, sales, station.factHookahs, shelf, station.arrivals);
  const products = new Map(shelf.rows.map(row => [row.key, row]));
  if (review.error) {
    const missing = menu.find(item => Object.hasOwn(sales, item.id) && readWholeCount(sales[item.id]) > 0 &&
      item.parts.some(part => !products.has(part.key)));
    if (missing) return { issue: review.error, action: 'receipt' };
    if (review.total === 0 && (!filled(station.factHookahs) || readWholeCount(station.factHookahs) === 0)) {
      return { issue: filled(station.factHookahs) ? 'За период по кассе 0 чаш. Рейтинг появится после первых продаж.'
        : 'Введите продажи по рецептам и итог кассы за один период. Можно загрузить Excel или CSV.', action: 'sales' };
    }
    return { issue: review.error, action: 'sales' };
  }
  const invalidReceipts = new Set((station.arrivals ?? [])
    .filter(row => nonnegativeDecimal(row.price) === null || !(nonnegativeDecimal(row.grams) > 0))
    .map(row => receiptFlavor(row).key));
  const rows = [];
  let revenue = 0, expense = 0;
  for (const recipe of menu) {
    const count = Object.hasOwn(sales, recipe.id) ? readWholeCount(sales[recipe.id]) : 0;
    if (!count) continue;
    const { id, name } = recipe;
    const price = nonnegativeDecimal(recipe.price);
    if (!(price > 0)) return {
      issue: 'Укажите цену продажи для «' + name + '». Без неё итог по меню будет неполным.', action: 'menu', id,
    };
    const quote = priceRecipe(recipe.parts, products, cost);
    const badReceipt = quote.lines.find(line => invalidReceipts.has(line.key));
    if (badReceipt) return { issue: 'Проверьте цену и вес прихода «' + badReceipt.label + '».', action: 'receipt' };
    const unresolved = quote.lines.find(line => line.price === null);
    if (unresolved) return products.get(unresolved.key)?.missingOpeningPrice
      ? { issue: 'Для «' + name + '» нужна начальная цена «' + unresolved.label + '».', action: 'price', key: unresolved.key }
      : { issue: 'Проверьте наличие и цену «' + unresolved.label + '» для «' + name + '».', action: 'receipt' };
    const unitPriceCents = cents(price);
    const salesCents = unitPriceCents * count;
    const recipeCents = quote.total === null ? null : cents(quote.total * count);
    if (!salesCents || recipeCents === null ||
        !Number.isSafeInteger(revenue + salesCents) || !Number.isSafeInteger(expense + recipeCents)) return invalidAmount;
    revenue += salesCents;
    expense += recipeCents;
    const target = cost.targetFoodCost;
    const budget = target ? cents(salesCents / 100 * (target / 100)) : null;
    const targetPrice = Number.isSafeInteger(quote.targetPrice) ? quote.targetPrice : null;
    rows.push({ id, name, count, price,
      revenue: salesCents / 100, cost: recipeCents / 100, remaining: (salesCents - recipeCents) / 100,
      foodCost: r2(100 * recipeCents / salesCents), targetPrice,
      excess: budget === null ? null : Math.max(0, recipeCents - budget) / 100 });
  }
  if (!revenue) return invalidAmount;
  rows.sort((a, b) => b.remaining - a.remaining || b.count - a.count || a.name.localeCompare(b.name, 'ru'));
  const attention = rows.filter(row => row.remaining < 0 || row.excess > 0)
    .sort((a, b) => Number(a.remaining >= 0) - Number(b.remaining >= 0) ||
      (a.remaining < 0 ? a.remaining - b.remaining : b.excess - a.excess));
  return {
    count: review.total, revenue: revenue / 100, cost: expense / 100, remaining: (revenue - expense) / 100,
    foodCost: r2(100 * expense / revenue), target: cost.targetFoodCost, rows, attention,
    measured: measuredCosts(review, shelf, invalidReceipts, cost, expense, revenue),
  };
}

// Only these aggregates may enter a closed period or an anonymous digest.
export function menuTotals(report) {
  if (!report || report.issue) return null;
  return { revenue: report.revenue, cost: report.cost, remaining: report.remaining, foodCost: report.foodCost,
    ...(!report.measured.issue && { afterCount: report.measured.remaining }) };
}

const decimal = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 2 });
export function menuReportLines(report) {
  const totals = menuTotals(report);
  if (!totals) return [];
  const amount = value => decimal.format(value) + ' ₽';
  return [
    'Меню · ' + decimal.format(report.count) + ' шт. по текущим ценам без скидок',
    'Расчётная выручка · ' + amount(totals.revenue) + ' · food cost по рецептам ' + decimal.format(totals.foodCost) + '%',
    'После себестоимости по рецептам · ' + amount(totals.remaining),
    Number.isFinite(totals.afterCount) ? 'С учётом замеров табака · ' + amount(totals.afterCount)
      : 'Сверка стоимости с замерами не завершена',
    'Уголь, чаши и расходники по плану. Аренда, зарплаты и налоги не учтены.',
  ];
}

export function menuReportCsv(report) {
  if (!report || report.issue) return '';
  const number = value => value == null ? '' : String(value).replace('.', ',');
  const header = 'Рецепт;Продано, шт.;Цена меню, ₽;Выручка по меню, ₽;Себестоимость по рецепту за период, ₽;' +
    'Остаток после себестоимости, ₽;Food cost, %;Цель, %;Цена при цели, ₽';
  return '\uFEFF' + [header, ...report.rows.map(row => [invoiceCsvText(row.name),
    ...[row.count, row.price, row.revenue, row.cost, row.remaining, row.foodCost, report.target, row.targetPrice].map(number),
  ].join(';'))].join('\r\n');
}
