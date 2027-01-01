import { describe, expect, it } from "vitest";
import { computeCost, computeMixQuote, computeShelf, DEFAULTS, receiptFlavor } from "./calc.js";
import { recipeBatch } from "./recipe-batch.js";
import { reviewMixRecipe } from "./recipe-paste.js";

const mix = "Общий вес 21,8 г\nМята — 8,3 г\nЛайм — 13,5 г";
const inv = { Мята: { start: "100", end: "24,9" }, Лайм: { start: "100", end: "40" } };
const prices = { Мята: "5,01", Лайм: "8,10" };
function plan(changes = {}, count = "3", text = mix, invalidCost = false) {
  const d = { ...DEFAULTS, inv, prices, ...changes };
  const shelf = computeShelf(d);
  const review = reviewMixRecipe(text, shelf.rows);
  const quote = computeMixQuote(review.lines, shelf, computeCost(d, shelf));
  return recipeBatch(review, quote, d.arrivals, count, invalidCost);
}

describe("сверка партии по рецепту", () => {
  it("ограничивает партию по замерам каждой позиции, без взаимозачёта и округления вверх", () => {
    const compare = plan();
    expect(compare).toMatchObject({ capacity: 2, count: 3, requiredG: 65.4, shortG: 0.5,
      measured: 2, tobaccoCents: 45280, extrasCents: 19350, totalCents: 64630,
      items: [{ stockG: 24.9, requiredG: 24.9, capacity: 3, shortG: 0, cents: 12475 },
        { stockG: 40, requiredG: 40.5, capacity: 2, shortG: 0.5, cents: 32805 }] });
    expect(plan({}, "2")).toMatchObject({ shortG: 0, requiredG: 43.6, totalCents: 43087 });
    expect(plan({}, "4")).toMatchObject({ shortG: 22.3, items: [{shortG: 8.3}, {shortG: 14}] });
    expect(plan({ inv: { ...inv, Мята: { start: "100", end: "24,899999" } } })).toMatchObject({
      capacity: 2, shortG: 0.500001, items: [{ capacity: 2, shortG: 0.000001 }, { shortG: 0.5 }] });
    expect(plan({ inv: { ...inv, Мята: { start: "100", end: "90" } } }).shortG).toBe(0.5);
  });

  it("не принимает расчётный остаток за замер, а отсутствие цены за бесплатный товар", () => {
    const absent = plan({ inv: { ...inv, Мята: { start: "100", end: "" } } });
    expect(absent).toMatchObject({ capacity: null, measured: 1, shortG: null, knownShortG: 0.5,
      totalCents: 64630, items: [{ stockIssue: "unmeasured", stockG: null }, { shortG: 0.5 }] });
    expect(plan({ inv: { ...inv, Мята: { start: "100", end: "0" } } })).toMatchObject({ capacity: 0, shortG: 25.4 });
    expect(plan({ prices: { Лайм: "0" } })).toMatchObject({ capacity: 2, shortG: 0.5,
      totalCents: null, tobaccoCents: null, items: [{ priceIssue: "opening" }, { cents: 0 }] });
    expect(plan({ prices: { ...prices, Лайм: "0" } })).toMatchObject({ tobaccoCents: 12475, totalCents: 31825 });
    expect(plan({}, "3", mix, true)).toMatchObject({ shortG: 0.5, tobaccoCents: 45280, extrasCents: null, totalCents: null });
  });

  it("распознаёт испорченные замеры, стартовый вес и документы только активной точки", () => {
    for (const end of ["-1", "101", "0 1", "пять", "0.0010001"]) {
      expect(plan({ inv: { ...inv, Мята: { start: "100", end } } }).items[0]).toMatchObject({
        stockIssue: "invalid", stockG: null, capacity: null, cents: 12475 });
    }
    const damaged = { name: "Мята", price: "1 5", grams: "10" };
    expect(plan({ arrivals: [damaged] })).toMatchObject({ capacity: 2, totalCents: null,
      items: [{ priceIssue: "receipt" }, { cents: 32805 }] });
    expect(plan({ arrivals: [{ ...damaged, grams: "" }] })).toMatchObject({ capacity: null, totalCents: null,
      items: [{ issue: "weight" }, { capacity: 2 }] });
    expect(plan({ inv: { ...inv, Мята: { start: "2 5", end: "20" } } }).items[0].issue).toBe("start");
    expect(plan({ venueArchives: [{ id: "two", data: { arrivals: [damaged] } }],
      arrivals: [{ ...damaged, brand: "Другой бренд" }, { name: "Мята", grams: "100", price: "501" }] }).totalCents).toBe(64630);
  });

  it("отличает пропуск от сходной линейки и не обещает один замер дважды", () => {
    const name = "Мята", brand = "Север", item = { name, brand, grams: "100", price: "300" };
    const exact = { ...item, brand: "Север · Core", price: "600" }, key = receiptFlavor(exact).key;
    const shelf = { inv: { [key]: { end: "15" } }, arrivals: [item, exact] };
    const text = "Общий вес 10 г\nМята · Север · Core — 10 г";
    expect(plan(shelf, "2", text)).toMatchObject({ capacity: 1, shortG: 5, tobaccoCents: 12000 });
    for (const [label, issue] of [["Мята · Север · Ночь", "line"], ["Мята · Юг", "missing"]]) {
      expect(plan(shelf, "2", text.replace("Мята · Север · Core", label))).toMatchObject({
        capacity: null, totalCents: null, items: [{ label, requiredG: 20, issue }] });
    }
    const alternative = { ...exact, brand: "СЕВЕР · Core" };
    expect(plan({ ...shelf, arrivals: [exact, alternative] }, "1", text).items[0].issue).toBe("ambiguous");
    const duplicate = "Общий вес 10 г\nМята · Север · Core — 6 г\nМята · Север · Core — 4 г";
    expect(plan(shelf, "2", duplicate)).toMatchObject({ requiredG: 20, capacity: null, totalCents: null,
      items: [{ issue: "duplicate", stockG: null }, { issue: "duplicate", stockG: null }] });
    expect(plan({ arrivals: [exact] }, "2", text).items[0]).toMatchObject({ stockIssue: "legacy", priceIssue: "legacyPrice" });
  });

  it("не округляет отдельные чаши и сводит строки с итогом до копейки", () => {
    const text = "Общий вес 0,2 г\nМята — 0,1 г\nЛайм — 0,1 г";
    const tiny = { prices: { Мята: "0,05", Лайм: "0,05" }, coalPrice: "0", bowls: [], supplies: [] };
    const quote = plan(tiny, "3", text);
    expect(quote).toMatchObject({ requiredG: 0.6, tobaccoCents: 3, items: [{ cents: 2 }, { cents: 1 }] });
    expect(plan({ ...tiny, prices: { Мята: "0,03", Лайм: "0,03" } }, "3", text).tobaccoCents).toBe(2);
    expect(plan({ ...tiny, prices: { Лайм: "5,01" } }, "1", "Общий вес 13,5 г\nЛайм — 13,5 г").tobaccoCents).toBe(6764);
    for (const count of [1, 2, 3, 5, 47, 999]) {
      const row = plan({ hookahs: "63" }, count);
      expect(row.items.reduce((sum, item) => sum + item.cents, 0)).toEqual(row.tobaccoCents);
      expect(row.tobaccoCents + row.extrasCents).toEqual(row.totalCents);
    }
  });

  it("отклоняет дробное и неполное количество, противоречивый рецепт и чрезмерный вес", () => {
    for (const count of ["", "0", "00", "-1", "1.5", "2,3", "1 5", "1e2", "1000"]) expect(plan({}, count).error).toMatch(/чаш/);
    expect(plan({}, "999").count).toBe(999);
    expect(reviewMixRecipe("Общий вес 10 г\nМята — 10,001 г", []).error).toMatch(/общий вес/);
    expect(reviewMixRecipe("Общий вес 12 г\nМята — 1 2 г", []).error).toMatch(/вес/);
    expect(plan({}, "999", "Общий вес 100000000 г\nМята — 100000000 г").error).toMatch(/вес/);
  });
});
