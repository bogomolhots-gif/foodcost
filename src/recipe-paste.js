import { nonnegativeDecimal, r2 } from "./calc.js";

const comparable = text => text.normalize("NFKC").toLocaleLowerCase("ru").replaceAll("ё", "е")
  .replace(/\s+/g, " ").trim();

export function readMixRecipe(text, inventory) {
  const content = text.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
  const totalLine = content.findIndex(line => /^Общий вес\s+/iu.test(line));
  const weight = totalLine < 0 ? null
    : nonnegativeDecimal(/^Общий вес\s+(.+?)\s*г$/iu.exec(content[totalLine])?.[1]);
  if (weight === null) return { error: "В Миксологе нажмите «В граммах» и «Копировать граммы», затем вставьте текст." };

  const ingredients = [];
  for (const line of content.slice(totalLine + 1)) {
    if (/^https?:\/\/\S+$/iu.test(line)) continue;
    if (!ingredients.length && /^(?:Слои · выложи ароматы по порядку снизу вверх|Сектора · раздели чашу по долям ароматов|Компот · перемешай все ароматы перед выкладкой)\.$/u.test(line)) continue;
    const part = /^(.+)\s+—\s+(.+?)\s*г(?:\s*\(\d{1,3}(?:[.,]\d+)?%\))?$/u.exec(line);
    const grams = nonnegativeDecimal(part?.[2]);
    if (!part || !(grams > 0)) return { error: "Укажите положительный вес для каждого аромата." };
    ingredients.push({ label: part[1], grams });
  }
  const total = r2(ingredients.reduce((sum, line) => sum + line.grams, 0));
  if (!ingredients.length || total !== weight) return { error: "Проверьте общий вес. Скопируйте рецепт целиком." };

  const entries = inventory.map(row => [row, comparable([row.name, row.brand].filter(Boolean).join(" · "))]);
  const lines = [];
  const missing = [];
  const used = new Set();
  for (const ingredient of ingredients) {
    const label = comparable(ingredient.label);
    const exact = entries.filter(([, prefix]) => label === prefix);
    const found = exact.length ? exact : entries.filter(([row, prefix]) => row.brand && label.startsWith(prefix + " · "));
    if (found.length !== 1 || used.has(found[0][0].key)) {
      missing.push(ingredient.label);
      continue;
    }
    const [row] = found[0];
    used.add(row.key);
    lines.push({ key: row.key, label: row.brand ? `${row.brand} · ${row.name}` : row.name,
      copiedLabel: ingredient.label, grams: String(ingredient.grams) });
  }
  return { total, lines, missing };
}
