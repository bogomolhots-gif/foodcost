import { groupedDecimal } from "./calc.js";

const comparable = text => text.normalize("NFKC").toLocaleLowerCase("ru").replaceAll("ё", "е")
  .replace(/\s+/g, " ").trim();

export function readMixRecipe(text, inventory) {
  const { review, ...recipe } = reviewMixRecipe(text, inventory);
  return recipe;
}

export function reviewMixRecipe(text, inventory) {
  const content = text.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
  const totalLine = content.findIndex(line => /^Общий вес\s+/iu.test(line));
  const weight = totalLine < 0 ? null
    : groupedDecimal(/^Общий вес\s+(.+?)\s*г$/iu.exec(content[totalLine])?.[1]);
  if (weight === null) return { error: "В Миксологе нажмите «В граммах» и «Копировать граммы», затем вставьте текст." };

  const ingredients = [];
  for (const line of content.slice(totalLine + 1)) {
    if (/^https?:\/\/\S+$/iu.test(line)) continue;
    if (!ingredients.length && /^(?:Слои · выложи ароматы по порядку снизу вверх|Сектора · раздели чашу по долям ароматов|Компот · перемешай все ароматы перед выкладкой)\.$/u.test(line)) continue;
    const part = /^(.+)\s+—\s+(.+?)\s*г(?:\s*\(\d{1,3}(?:[.,]\d+)?%\))?$/u.exec(line);
    const grams = groupedDecimal(part?.[2]);
    if (!part || !(grams > 0)) return { error: "Укажите положительный вес для каждого аромата." };
    if (Math.round(grams * 1e6) / 1e6 !== grams) return { error: "Укажите вес с точностью до шести знаков после запятой." };
    ingredients.push({ label: part[1], grams });
  }
  const units = ingredients.reduce((sum, line) => sum + Math.round(line.grams * 1e6), 0);
  const total = units / 1e6;
  if (!ingredients.length || !Number.isSafeInteger(units) || total !== weight) return { error: "Проверьте общий вес. Скопируйте рецепт целиком." };

  const entries = inventory.map(row => [row, comparable([row.name, row.brand].filter(Boolean).join(" · "))]);
  const lines = [];
  const missing = [];
  const review = [];
  const used = new Map();
  for (const ingredient of ingredients) {
    const label = comparable(ingredient.label);
    const exact = entries.filter(([, prefix]) => label === prefix);
    const found = exact.length ? exact : entries.filter(([row, prefix]) => row.brand && label.startsWith(prefix + " · "));
    const row = found.length === 1 ? found[0][0] : null;
    const part = { ...ingredient, row };
    review.push(part);
    if (!row || used.has(row.key)) {
      if (row) {
        // A single count cannot be promised twice, even across two different lines.
        used.get(row.key).issue = part.issue = "duplicate";
      } else part.issue = found.length ? "ambiguous" : "missing";
      missing.push(ingredient.label);
      continue;
    }
    if (!exact.length) part.issue = "line";
    used.set(row.key, part);
    lines.push({ key: row.key, label: row.brand ? `${row.brand} · ${row.name}` : row.name,
      copiedLabel: ingredient.label, grams: String(ingredient.grams) });
  }
  return { total, lines, missing, review };
}
