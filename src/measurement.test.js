import { expect, it } from "vitest";
import { computeShelf, DEFAULTS } from "./calc.js";
import { readSpreadsheet } from "./invoice.js";
import { previewMeasurements, stockMeasurementCsv, updateMeasurements } from "./measurement.js";

const state = {
  ...DEFAULTS,
  arrivals: [
    { name: "Груша", brand: "Север", grams: "100", price: "800" },
    { name: "Груша", brand: "Юг", grams: "100", price: "1000" },
    { name: "Мята", brand: "Север", grams: "200", price: "2000" },
    { name: "Лимон", brand: "Север", grams: "200", price: "2000" },
  ],
  inv: { Мята: { start: "25", end: "40" } }, prices: { Мята: "6" },
};

it("распознаёт точные бренды, нулевой остаток, граммы и пропускает неоднозначные строки", () => {
  const shelf = computeShelf(state);
  const result = previewMeasurements([
    ["Замер за пятницу"], ["Аромат", "Бренд", "Остаток, кг"],
    ["груша", "север", "0"], ["Груша", "", "0,01"], ["Мята", "Север", "0,0475"],
    ["Лимон", "Север", "0,1"], ["Лимон", "Север", "0,12"],
    ["Груша", "Юг", "0,2"], ["Дыня", "Север", "0,05"], ["Запас без замера", "", ""],
  ], shelf.rows);
  expect(result.changes.map(({ row, quantities }) => [row.label, quantities.end])).toEqual([["Груша · Север", "0"], ["Мята", "47.5"]]);
  expect(result.problems.map(problem => [problem.line, problem.reason])).toEqual([
    [4, "brand"], [6, "duplicate"], [7, "duplicate"], [8, "exceeds"], [9, "unknown"],
  ]);
  const next = updateMeasurements(state, result.changes);
  const mint = computeShelf(next).rows.find(row => row.name === "Мята");
  expect(mint).toMatchObject({ startG: 25, endG: 47.5, openingPrice: "6" });
  expect(next.inv.Мята).toBeUndefined();
  expect(state.inv.Мята.end).toBe("40");
});

it("сравнивает план с текущим складом и оставляет пустые строки без изменений", () => {
  const items = computeShelf(state).rows;
  const plan = previewMeasurements([["Вкус", "Осталось г"], ["Мята", "40,0"], ["Лимон", ""], ["Груша", "10"]], items);
  expect(plan.changes).toEqual([]);
  expect(plan.unchanged).toBe(1);
  expect(plan.problems).toMatchObject([{ line: 4, reason: "brand" }]);
  expect(previewMeasurements([["Дата", "Сумма"], ["Мята", 6]], items).error).toMatch(/Аромат.*Осталось/);
  const csv = stockMeasurementCsv([{ name: '=Название; с "кавычками"', brand: "Север", endValue: "0" }]);
  expect(csv).toContain(`"'=Название; с ""кавычками""";Север;0`);
});

it("сохраняет правку одного бренда, оставляет совпавшие замеры и обновляет второй бренд", () => {
  const rows = computeShelf(state).rows;
  const north = rows.find(row => row.name === "Груша" && row.brand === "Север");
  const mint = rows.find(row => row.name === "Мята");
  const manual = updateMeasurements(state, [{ row: north, quantities: { end: "12,5" } }]);
  const grid = [["Аромат", "Бренд", "Остаток кг"],
    ["Груша", "Север", "0,05"], ["Груша", "Юг", "0,06"], ["Мята", "Север", "0,04"]];
  const plan = previewMeasurements(grid, computeShelf(manual).rows, new Set([north.key, mint.key]));
  expect(plan).toMatchObject({ kept: ["Груша · Север"], unchanged: 1, problems: [] });
  expect(plan.changes).toHaveLength(1);
  const saved = computeShelf(updateMeasurements(manual, plan.changes));
  expect(saved.rows.filter(row => row.name === "Груша").map(row => [row.brand, row.endG]))
    .toEqual([["Север", 12.5], ["Юг", 60]]);
});

it("готовит 1000 независимых замеров из одной таблицы", () => {
  const names = Array.from({ length: 1000 }, (_, i) => ({ name: `Лайм ${i}`, brand: "Север", grams: "250", price: "2000" }));
  const station = { ...DEFAULTS, arrivals: names, prices: {} };
  const grid = [["Аромат", "Бренд", "Осталось г"], ...names.map(item => [item.name, item.brand, 100])];
  const plan = previewMeasurements(grid, computeShelf(station).rows);
  expect(plan.changes).toHaveLength(1000);
  const after = computeShelf(updateMeasurements(station, plan.changes));
  expect(after.stockG).toBe(100_000);
  expect(after.usedG).toBe(150_000);
});


it("просит поправить неверный начальный вес и может заменить ошибочный конечный замер", () => {
  const grid = [["Аромат", "Осталось г"], ["Мята", "50"]];
  const before = computeShelf({ ...state, inv: { Мята: { start: "неизвестно", end: "не взвешено" } } });
  expect(previewMeasurements(grid, before.rows).problems).toMatchObject([{ line: 2, reason: "start" }]);
  const ready = computeShelf({ ...state, inv: { Мята: { start: "25", end: "не взвешено" } } });
  expect(previewMeasurements(grid, ready.rows).changes[0].quantities.end).toBe("50");
});

it("не принимает остаток по учёту за фактический при двух столбцах замера", () => {
  const rows = computeShelf(state).rows;
  for (const [first, second] of [["Остаток, г", "Факт (кг)"], ["Осталось г", "Осталось г"]]) {
    const plan = previewMeasurements([["Аромат", first, "Бренд", second], ["Мята", 200, "Север", "0,05"]], rows);
    expect(plan.error).toMatch(/один столбец.*остатк/iu);
    expect(plan.changes).toBeUndefined();
  }
});

it.each([["ошибка", 0], ["40х", 40]])("исправляет ошибочный замер %s даже при совпадении числовой части", (end, actual) => {
  const before = { ...state, inv: { Мята: { start: "25", end } } };
  const rows = computeShelf(before).rows;
  const grid = [["Аромат", "Осталось г"], ["Мята", actual]];
  const plan = previewMeasurements(grid, rows);
  expect(plan.unchanged).toBe(0);
  expect(plan.changes).toHaveLength(1);
  const updated = computeShelf(updateMeasurements(before, plan.changes)).rows;
  expect(updated.find(row => row.name === "Мята")).toMatchObject({
    invalidEnd: false, counted: true, endG: actual, stockNow: actual, used: 225 - actual,
  });
  expect(previewMeasurements(grid, updated)).toMatchObject({ unchanged: 1, changes: [], problems: [] });
});

it("выгружает введённый вручную вес с единицей как число и не подменяет ошибку нулём", async () => {
  const d = { ...state, inv: { Мята: { end: "40,5 гр." }, Лимон: { end: "нет" } } };
  const csv = stockMeasurementCsv(computeShelf(d).rows);
  const grid = await readSpreadsheet(new TextEncoder().encode(csv).buffer, "stock.csv");
  const plan = previewMeasurements(grid, computeShelf(state).rows);
  expect(plan.changes.map(({ row, quantities }) => [row.name, quantities.end])).toEqual([["Мята", "40.5"]]);
  expect(plan.problems).toMatchObject([{ name: "Лимон", reason: "weight" }]);
});
