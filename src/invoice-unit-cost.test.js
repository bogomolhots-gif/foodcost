import { describe, expect, it } from "vitest";
import { computeShelf } from "./calc.js";
import { inferInvoiceColumns, previewInvoice } from "./invoice.js";

const mixed = ["Товар", "Ед. изм.", "Количество", "Вес, г", "Фасовка, г", "Скидка, %"];
const rows = [
  ["Лайм", "кг", "0,125", 125, "", 10, "5000,04"],
  ["Манго", "шт.", 2, 250, 125, 10, "610,25"],
  ["Киви", "г", "12,5", "12,5", "", 0, "5,15"],
];
function preview(headers, lines, overrides) {
  let id = 0;
  const mapping = inferInvoiceColumns(headers, lines);
  return previewInvoice({ ...mapping, grid: [headers, ...lines], headerRow: 0, ...overrides }, () => String(++id));
}

describe("цена единицы при наличии отдельного общего веса", () => {
  it.each(["Цена со скидкой", "Цена за 1 ед. со скидкой", "Стоимость за единицу со скидкой", "Стоимость единицы после скидки"])(
    "«%s» относится к количеству в единицах строки", field => {
      const headers = [...mixed, field];
      const result = preview(headers, rows);
      expect(result.items).toMatchObject([
        { grams: "125", price: "625.01" },
        { grams: "250", packG: "125", price: "1220.5" },
        { grams: "12.5", price: "64.38" },
      ]);
      expect(computeShelf({ arrivals: result.items })).toMatchObject({ inG: 387.5, inRub: 1909.89 });
      expect(inferInvoiceColumns(headers, rows)).toMatchObject({ colQty: "2", unit: "row", priceMode: "unit" });
    });

  it("предпочитает итог за строку, даже если стоимость единицы тоже со скидкой", () => {
    for (const [amount, total] of [["Стоимость за кг со скидкой", "Сумма со скидкой"],
      ["Стоимость за единицу со скидкой", "Стоимость после скидки"], ["Стоимость единицы", "Сумма"]]) {
      const headers = [...mixed, amount, total];
      const lines = [[...rows[0], "625,02"]];
      expect(preview(headers, lines).items[0]).toMatchObject({ grams: "125", price: "625.02" });
      expect(inferInvoiceColumns(headers)).toMatchObject({ colQty: "3", colSum: "7", unit: "g", priceMode: "total" });
    }
  });

  it.each([
    ["Стоимость за 1 кг", "kg", "5000", "1250"],
    ["Цена за килограмм", "kg", "5000", "1250"],
    ["Стоимость, ₽/100 г", "100g", "500,25", "1250.63"],
    ["Цена за 100 граммов", "100g", "500,25", "1250.63"],
    ["Стоимость за 1 шт.", "pcs", "610,25", "1220.5"],
    ["Цена за штуку", "pcs", "610,25", "1220.5"],
    ["Цена", "unit", "610,25", "1220.5"],
  ])("уточняет «%s» по основанию цены", (field, mode, price, sum) => {
    const headers = ["Товар", "Кол-во, шт", "Вес пачки, г", "Вес, г", field];
    expect(preview(headers, [["А", 2, 125, 250, price]]).items[0]).toMatchObject({ grams: "250", price: sum });
    expect(inferInvoiceColumns(headers).priceMode).toBe(mode);
  });

  it("не принимает обычную стоимость, стоимость с НДС и стоимость за строку за цену", () => {
    for (const field of ["Стоимость", "Стоимость с НДС", "Стоимость за строку", "Стоимость за заказ"]) {
      const headers = ["Товар", "Количество", "Вес, г", field];
      expect(preview(headers, [["А", 2, 250, 999]]).items[0]).toMatchObject({ grams: "250", price: "999" });
    }
  });

  it("сверяет знак общего веса даже при положительном количестве, исключая отдельный возврат", () => {
    const headers = [...mixed, "Цена со скидкой", "Вес возврата, г"];
    for (const weight of [-250, "(250 г)", "−250,00"]) {
      const invalid = preview(headers, [rows[0], ["Манго", "шт.", 2, weight, 125, 10, "610,25"]]);
      expect(invalid.error).toContain("отрицательный вес");
      expect(invalid.items).toBeUndefined();
    }
    expect(preview(headers, [[...rows[1], -10]]).items[0]).toMatchObject({ price: "1220.5" });
  });

  it("оставляет явный выбор веса или цены за килограмм, если единицы количества не подходят", () => {
    const headers = [...mixed, "Цена за кг со скидкой"];
    const lines = [["А", "короб", 2, 250, 125, 10, 5000]];
    expect(preview(headers, lines).items[0]).toMatchObject({ grams: "250", price: "1250" });
    expect(preview([...mixed, "Цена со скидкой"], lines).error).toContain("единицу");
    expect(preview([...mixed, "Цена со скидкой"], lines, { unit: "g", colQty: "3", priceMode: "kg" }).items[0].price).toBe("1250");
  });
});
