import { describe, expect, it } from "vitest";
import { computeCost, computeShelf, DEFAULTS, r2 } from "./calc.js";
import { inferInvoiceColumns, previewInvoice } from "./invoice.js";
import { previewMeasurements, updateMeasurements } from "./measurement.js";
import { addOpeningStock, OPENING_HEADERS, previewOpeningStock } from "./opening-stock.js";

const invoice = [
  ["Товар", "Бренд", "Ед. изм.", "Количество", "Вес, г", "Фасовка, г", "Цена за единицу со скидкой", "Скидка %"],
  ["Лайм", "Север", "кг", "0,125", 125, "", "5000,04", 10],
  ["Манго", "Север", "шт.", 2, 250, 125, "610,25", 10],
  ["Киви", "Север", "г", "12,5", "12,5", "", "5,15", 0],
];
const stock = [
  ["Аромат", "Бренд", "Ед. изм.", "Остаток", "Цена ₽/г"],
  ["Лайм", "Север", "кг", "0,0625", "5,01"],
  ["Манго", "Север", "г", "99,5", "4,88"],
  ["Киви", "Север", "кг", "0,00625", "5,15"],
];
function station() {
  let n = 0;
  const { items } = previewInvoice({
    ...inferInvoiceColumns(invoice[0], invoice.slice(1)), grid: invoice, headerRow: 0,
  }, () => String(++n));
  return { ...DEFAULTS, arrivals: items, gramSource: "auto", factHookahs: "10" };
}

describe("единицы измерения остатков", () => {
  it("сверяет фактический расход после прихода со скидками, частичных замеров и перезагрузки", () => {
    const d = station();
    const shelf = computeShelf(d);
    expect(shelf).toMatchObject({ inG: 387.5, inRub: 1909.89 });
    const first = previewMeasurements(stock.slice(0, 3), shelf.rows);
    expect(first.changes.map(c => c.quantities.end)).toEqual(["62.5", "99.5"]);
    const partial = updateMeasurements(d, first.changes);
    expect(computeCost(partial, computeShelf(partial)).factGrams).toBe(0);
    const rest = previewMeasurements(stock, computeShelf(partial).rows);
    expect(rest).toMatchObject({ unchanged: 2, problems: [], changes: [{ quantities: { end: "6.25" } }] });
    const saved = JSON.parse(JSON.stringify(updateMeasurements(partial, rest.changes)));
    const after = computeShelf(saved);
    const cost = computeCost(saved, after);
    expect(after).toMatchObject({ stockG: 168.25, usedG: 219.25, unmeasuredCount: 0 });
    expect([after.usedRub, after.stockRub, cost.factGrams, cost.deltaRub].map(r2))
      .toEqual([1079.44, 830.45, 21.93, -102.16]);
    expect(previewMeasurements(stock, after.rows)).toMatchObject({ unchanged: 3, changes: [], problems: [] });
    expect(saved.arrivals).toEqual(d.arrivals);
  });

  it("не умножает цену за грамм на тысячу при загрузке начальной полки", () => {
    const plan = previewOpeningStock(stock, []);
    expect(plan.changes.map(c => [c.quantities.start, c.openingPrice]))
      .toEqual([["62.5", "5.01"], ["99.5", "4.88"], ["6.25", "5.15"]]);
    expect(computeShelf(addOpeningStock(DEFAULTS, plan.changes)).stockG).toBe(168.25);
  });

  it.each(["Ед.", "Ед.изм.", "Единица измерения", "Unit", "UOM"])("учитывает «%s» в первой колонке", title => {
    const grid = [[title, "Товар", "Остаток"], ["KG", "Лайм", .1], ["гр.", "Манго", 64.25]];
    const plan = previewMeasurements(grid, computeShelf(station()).rows);
    expect(plan.changes.map(c => c.quantities.end)).toEqual(["100", "64.25"]);
    expect(previewOpeningStock(grid, []).changes.map(c => c.quantities.start)).toEqual(["100", "64.25"]);
  });

  it("проверяет превышение доступного веса в граммах, сохраняет нули и прежние замеры", () => {
    const d = station();
    const before = updateMeasurements(d, previewMeasurements(stock, computeShelf(d).rows).changes);
    const grid = [["Товар", "Ед.", "Осталось"], ["Лайм", "кг", "0,126"], ["Манго", "кг", 0], ["Киви", "", ""]];
    const plan = previewMeasurements(grid, computeShelf(before).rows);
    expect(plan.problems).toMatchObject([{ reason: "exceeds" }]);
    expect(plan.changes).toMatchObject([{ row: { name: "Манго" }, quantities: { end: "0" } }]);
    expect(computeShelf(updateMeasurements(before, plan.changes)).stockG).toBe(68.75);
  });

  it("не записывает штуки, неизвестные и отсутствующие единицы как граммы", () => {
    for (const unit of ["шт.", "пачка", "мг", "л", "", "г/шт"]) {
      const grid = [stock[0], ["Лайм", "Север", unit, 1, 5]];
      for (const plan of [previewMeasurements(grid, computeShelf(station()).rows), previewOpeningStock(grid, [])]) {
        expect(plan.changes).toEqual([]);
        expect(plan.problems).toEqual([{ line: 2, name: "Лайм", reason: "unit" }]);
      }
    }
  });

  it("не выбирает наугад из двух колонок единиц", () => {
    const grid = [["Товар", "Ед.", "Остаток", "UOM"], ["Лайм", "кг", .01, "г"]];
    expect(previewMeasurements(grid, computeShelf(station()).rows).error).toMatch(/единиц/);
    expect(previewOpeningStock(grid, []).error).toMatch(/единиц/);
  });

  it("не принимает вес упаковки за начальный остаток при нескольких столбцах веса", () => {
    const grid = [["Товар", "Вес, г", "Остаток", "Ед."], ["Лайм", 125, "0,0625", "кг"]];
    const plan = previewOpeningStock(grid, []);
    expect(plan.error).toMatch(/один столбец/);
    expect(plan.changes).toBeUndefined();
  });

  it("не превращает ошибку числа в нулевой замер и округляет только в граммах", () => {
    const grid = [["Товар", "Ед.", "Остаток"], ["Лайм", "кг", "0,062505"],
      ["Киви", "г", "-1"], ["Манго", "кг", "1.5.0"]];
    for (const [plan, field] of [[previewMeasurements(grid, computeShelf(station()).rows), "end"],
      [previewOpeningStock(grid, []), "start"]]) {
      expect(plan.changes.map(c => c.quantities[field])).toEqual(["62.51"]);
      expect(plan.problems.map(p => p.reason)).toEqual(["weight", "weight"]);
    }
  });

  it("не меняет верный замер на отрицательный расход при округлении веса до сотых", () => {
    const state = { ...DEFAULTS, inv: { Мята: { start: "62,505", end: "40" } } };
    const grid = [["Товар", "Остаток кг"], ["Мята", "0,062505"]];
    const plan = previewMeasurements(grid, computeShelf(state).rows);
    const saved = computeShelf(updateMeasurements(state, plan.changes));
    expect(saved.rows[0]).toMatchObject({ invalidCount: false, endG: 40 });
    expect(plan.problems).toMatchObject([{ reason: "precision" }]);
    const manual = { ...state, inv: { Мята: { start: "62,505", end: "62,505" } } };
    expect(previewMeasurements(grid, computeShelf(manual).rows)).toMatchObject({ unchanged: 1, changes: [], problems: [] });
  });

  it("не переопределяет явный вес, старые шаблоны, ручные значения и правила повторных строк", () => {
    const shelf = computeShelf(station()).rows;
    for (const [label, raw] of [["Остаток, г", "12,5"], ["Остаток (кг)", "0,0125"]]) {
      const grid = [["Товар", "Ед.", label], ["Лайм", "шт", raw]];
      expect(previewMeasurements(grid, shelf).changes[0].quantities.end).toBe("12.5");
      expect(previewOpeningStock(grid, []).changes[0].quantities.start).toBe("12.5");
    }
    const legacy = [["Товар", "Остаток"], ["Лайм", "12,5"]];
    expect(previewMeasurements(legacy, shelf).changes[0].quantities.end).toBe("12.5");
    const hand = [OPENING_HEADERS, ["Арбуз", "", "0,25", "8"]];
    expect(previewOpeningStock(hand, []).changes[0].quantities.start).toBe("0.25");
    const dup = [stock[0], stock[1], ["Лайм", "Север", "шт.", 1]];
    expect(previewMeasurements(dup, shelf).problems.map(p => p.reason)).toEqual(["duplicate", "duplicate"]);
  });
});
