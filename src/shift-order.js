import { shiftPlan } from './shift-prep.js';
import { invoiceCsvText } from './invoice.js';

// ShiftPlan already validates the doses, measured quantities and total in
// millionths of a gram. Keep the same integer unit for all successive draws.
const scale = 1_000_000;
const ordered = rows => [...rows].sort((a, b) =>
  (a.priority ?? Number.MAX_SAFE_INTEGER) - (b.priority ?? Number.MAX_SAFE_INTEGER));

// Keep the original addition order intact. A new, unranked recipe goes last.
// The optional rank exists only on this window's ephemeral preparation rows.
export function moveShiftRecipe(rows, id, action) {
  if (action === 'reset') return rows.map(({ priority, ...row }) => row);
  const queue = ordered(rows);
  const i = queue.findIndex(row => row.id === id);
  const target = action === 'first' ? 0 : action === 'up' ? i - 1 : action === 'down' ? i + 1 : i;
  if (i < 0 || target < 0 || target >= rows.length || target === i) return rows;
  queue.splice(target, 0, ...queue.splice(i, 1));
  const ranks = new Map(queue.map((recipe, index) => [recipe.id, index]));
  return rows.map(row => ({ ...row, priority: ranks.get(row.id) }));
}

function allocate(plan, recipes, inputs) {
  const stock = new Map(plan.items.map(item => {
    const measured = item.stockG === null ? null : Math.round(item.stockG * scale);
    // With no reading, an earlier recipe may take anything from zero to
    // its full demand. Neither bound is reported as an actual shelf count.
    return [item.key, { item, measured, low: measured ?? 0, high: measured ?? item.need }];
  }));
  let ready = 0, pending = 0, grams = 0;
  const portions = new Map();
  const rows = recipes.map(({ id, title, parts, count }) => {
    let certain = count, possible = count;
    for (const { key, dose } of parts) {
      const { low, high } = stock.get(key);
      certain = Math.min(certain, Math.floor(low / dose));
      possible = Math.min(possible, Math.floor(high / dose));
    }
    const ingredients = parts.map(({ key, dose }) => {
      const slot = stock.get(key);
      const { item, measured, low, high, heldFor } = slot;
      const known = measured !== null;
      const used = certain * dose;
      grams += used;
      // Exact when all readings are present. Otherwise keep enough for
      // earlier, unresolved portions. Conservative bounds may overlap
      // across recipes, so never sum the upper bounds as a promised total.
      slot.low = Math.max(0, low - possible * dose);
      slot.high = high - used;
      if (possible !== certain) slot.heldFor = title;
      const gap = possible < count ? Math.max(0, (possible + 1) * dose - high) : 0;
      return {
        key, label: item.label, problem: item.problem,
        doseG: dose / scale, usedG: used / scale,
        stockG: item.stockG,
        earlierG: known && low === high ? (measured - low) / scale : null,
        beforeG: known && low === high ? low / scale : null,
        afterG: known && slot.low === slot.high ? slot.low / scale : null,
        gapG: gap / scale,
        waitingFor: known && possible > certain && low < (certain + 1) * dose ? heldFor : null,
      };
    });
    portions.set(id, certain);
    ready += certain;
    pending += possible - certain;
    return { id, title, count, ready: certain, pending: possible - certain, missing: count - possible, ingredients };
  });

  // Reprice only the portions that can actually be prepared. Use the same
  // once-per-batch rounding and overhead as the full plan. A missing price
  // on a skipped ingredient does not hide an otherwise complete estimate.
  const selected = plan.recipes.filter(row => portions.get(row.id))
    .map(row => ({ ...row, quantity: String(portions.get(row.id)) }));
  const estimate = ready === plan.bowls ? plan : ready ? shiftPlan(selected, inputs) : null;
  return { rows, ready, pending, missing: plan.bowls - ready - pending,
    grams: grams / scale, cents: estimate?.totalCents ?? null };
}

export function shiftOrder(plan, inputs) {
  if (!plan?.recipes?.length || plan.error) return null;
  const recipes = ordered(plan.recipes);
  const changed = recipes.some((recipe, index) => recipe !== plan.recipes[index]);
  const result = allocate(plan, recipes, inputs);
  const baseline = changed ? allocate(plan, plan.recipes, inputs) : null;
  return { ...result, planned: plan.bowls, unknown: plan.items.filter(item => item.stockG === null),
    initial: baseline && { ready: baseline.ready, pending: baseline.pending, grams: baseline.grams, cents: baseline.cents } };
}

// One row per recipe so cup counts can be totalled without duplicates.
// Export no prices, stock keys, venue, customer text or profile details.
export function shiftOrderCsv(queue) {
  if (!queue?.rows?.length) return '';
  const text = value => invoiceCsvText(value.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, ' ').trim());
  const decimal = value => String(value).replace('.', ',');
  const header = 'Очередь без списания;Рецепт;План чаш;Можно собрать;Уточнить;Не хватит;Раскладка на доступные чаши;Ограничения';
  const lines = queue.rows.map((row, i) => {
    const portions = row.ready ? row.ingredients.map(item => item.label + ' · ' + decimal(item.usedG) + ' г') : [];
    const issues = row.ingredients.flatMap(item => {
      if (item.problem) return [item.label + ' · ' + item.problem];
      const reasons = [];
      if (item.waitingFor) reasons.push(item.label + ' · зависит от «' + item.waitingFor + '»');
      if (item.gapG) reasons.push(item.label + ' · на чашу №' + (row.ready + row.pending + 1) +
        ' нужно ещё ' + (item.beforeG === null ? 'минимум ' : '') + decimal(item.gapG) + ' г');
      return reasons;
    });
    return [i + 1, text(row.title), row.count, row.ready, row.pending, row.missing,
      text(portions.join(' | ')), text(issues.join(' | '))].join(';');
  });
  return '\uFEFF' + [header, ...lines].join('\r\n');
}
