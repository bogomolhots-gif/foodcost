import { nonnegativeDecimal, priceRecipe, r2, unitMargin } from './calc.js';

const cleanName = value => typeof value === 'string' ? value.trim().replace(/\s+/gu, ' ') : '';
export const menuNameKey = value => cleanName(value).toLocaleLowerCase('ru').replaceAll('ё', 'е');

export function menuRecipe(input) {
  const { id, price, parts } = input ?? {};
  const name = cleanName(input?.name);
  if (typeof id !== 'string' || !/^[a-z0-9_-]{1,80}$/u.test(id) || !name || name.length > 60 ||
      !Array.isArray(parts) || !parts.length) return null;
  const statedPrice = String(price ?? '').trim();
  const priceNumber = statedPrice ? r2(nonnegativeDecimal(statedPrice)) : null;
  if (statedPrice && (!Number.isFinite(priceNumber) || priceNumber <= 0)) return null;
  const keys = new Set();
  const ingredients = [];
  for (const part of parts) {
    const grams = nonnegativeDecimal(part?.grams);
    if (typeof part?.key !== 'string' || !part.key || keys.has(part.key) || !cleanName(part.label) || !(grams > 0)) return null;
    keys.add(part.key);
    ingredients.push({ key: part.key, label: cleanName(part.label), grams: String(grams) });
  }
  return { id, name, price: statedPrice ? String(priceNumber) : '', parts: ingredients };
}

export function readMenuRecipes(entries) {
  const ids = new Set();
  const titles = new Set();
  const result = [];
  for (const row of Array.isArray(entries) ? entries : []) {
    const recipe = menuRecipe(row);
    if (!recipe) continue;
    const title = menuNameKey(recipe.name);
    if (ids.has(recipe.id) || titles.has(title)) continue;
    result.push(recipe);
    ids.add(recipe.id);
    titles.add(title);
  }
  return result;
}

export function computeMenuRecipes(menu, shelf, cost) {
  const products = new Map(shelf.rows.map(row => [row.key, row]));
  return menu.map(recipe => {
    const quote = priceRecipe(recipe.parts, products, cost);
    const menuPrice = nonnegativeDecimal(recipe.price);
    const complete = quote.total !== null && menuPrice > 0;
    return { ...recipe, grams: quote.grams, cost: quote.total === null ? null : r2(quote.total),
      remaining: complete ? unitMargin(menuPrice, quote.total) : null,
      foodCost: complete ? r2(100 * quote.total / menuPrice) : null, menuPrice,
      targetPrice: quote.total === null ? null : quote.targetPrice, lines: quote.lines, capacity: quote.capacity };
  });
}
