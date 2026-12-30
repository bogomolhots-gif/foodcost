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

describe("цена за указанную порцию", () => {
  it.each([
    ["Цена за 50 г", "1830.75"],
    ["Стоимость за 50 г", "1830.75"],
    ["Цена, ₽/0,05 кг", "1830.75"],
    ["₽/50 г", "1830.75"],
    ["руб. за 50 граммов", "1830.75"],
    ["Стоимость, ₽ / 0,05 килограмма", "1830.75"],
    ["Price per 62.5 g", "1464.6"],
    ["Цена за 1 000 г", "91.54"],
    ["Цена за 100 кг", "0.92"],
  ])("пересчитывает «%s» на фактическую массу", (field, price) => {
    const result = preview(["Товар", "Вес, г", field], [["Груша", 150, "610,25"]]);
    expect(result.items).toMatchObject([{ grams: "150", price }]);
  });

  it("отделяет фасовку от основания цены и округляет уже со скидкой по каждой позиции", () => {
    const headers = ["Товар", "Фасовка, кг", "Количество", "Скидка, %", "Цена за 50 г со скидкой"];
    const rows = [["А", "0,0625", 2, 10, "610,25"], ["Б", "0,125", 3, 10, "610,25"]];
    const result = preview(headers, rows);
    expect(result.items).toMatchObject([
      { packG: "62.5", grams: "125", price: "1525.63" },
      { packG: "125", grams: "375", price: "4576.88" },
    ]);
    expect(computeShelf({ arrivals: result.items })).toMatchObject({ inG: 500, inRub: 6102.51 });
  });

  it("сохраняет приоритет напечатанной суммы над стоимостью за 50 г", () => {
    const result = preview(["Товар", "Вес, г", "Стоимость за 50 г", "Сумма"], [["А", 150, "610,25", "1830,74"]]);
    expect(result.items[0].price).toBe("1830.74");
  });

  it("получает одну сумму за одинаковую массу в граммах, килограммах и пачках", () => {
    const result = preview(["Товар", "Ед.", "Количество", "Фасовка, г", "Цена за 50 г"], [
      ["А", "г", "187,5", "", "610,25"], ["Б", "кг", "0,1875", "", "610,25"], ["В", "шт", 3, "62,5", "610,25"],
    ]);
    expect(result.items).toMatchObject(Array(3).fill({ grams: "187.5", price: "2288.44" }));
  });

  it("применяет цену за несколько пачек к количеству, а не к общему весу", () => {
    const headers = ["Товар", "Кол-во", "Вес пачки, г", "Вес, г", "Цена за 2 шт."];
    const lines = [["А", 3, 125, 375, "610,25"]];
    expect(preview(headers, lines).items).toMatchObject([{ grams: "375", packG: "125", price: "915.38" }]);
    expect(preview(headers, lines, { unit: "g", colQty: "3" }).error).toContain("количество пачек");
  });

  it("при ручной сверке принимает вес цены в граммах независимо от фасовки", () => {
    const headers = ["Товар", "Кол-во, шт", "Фасовка, г", "Цена"];
    const check = priceG => preview(headers, [["А", 2, 75, "610,25"]], { priceMode: "customMass", priceG });
    expect(check("62,5").items[0]).toMatchObject({ price: "1464.6", grams: "150", packG: "75" });
    for (const raw of ["", "0", "-2", "6 2,5", "0,05 кг"]) expect(check(raw).error).toContain("граммах");
  });

  it.each(["0 г", "50–100 г", "50/100 г", "50 г / 100 г", "50 г или 100 г", "5 0 г", "1,5 шт."])(
    "для «%s» требует явного выбора до расчёта", portion => {
      const headers = ["Товар", "Вес, г", "Цена за " + portion];
      const lines = [["А", "150", "610,25"]];
      expect(preview(headers, lines).error).toContain("Как указана цена");
      expect(preview(headers, lines, { priceMode: "100g" }).items[0].price).toBe("915.38");
    });
});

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

describe("сверка вычисленного веса с весом поставщика", () => {
  const fields = ["Товар", "Ед.", "Количество", "Фасовка, г", "Цена", "Вес, г"];
  const lines = [
    ["Лайм", "кг", "0,125", "", "5000,04", 120],
    ["Манго", "шт", 2, 125, "610,25", 240],
  ];

  it("предупреждает о каждом расхождении, не меняет вес, цену и сохраняемые поля", () => {
    const result = preview(fields, lines);
    expect(result.weightWarnings).toEqual([
      { position: 1, name: "Лайм", computed: 125, declared: 120 },
      { position: 2, name: "Манго", computed: 250, declared: 240 },
    ]);
    expect(result.items).toEqual([
      { id: "1", name: "Лайм", grams: "125", price: "625.01", brand: "" },
      { id: "2", name: "Манго", grams: "250", packG: "125", price: "1220.5", brand: "" },
    ]);
  });

  it.each(["Масса нетто (кг)", "Вес, кг", "Общий вес, кг"])("разбирает «%s» и цену пачки", label => {
    const headers = ["Товар", "Кол-во, шт", "Цена за пачку", label];
    expect(preview(headers, [["А 62,5 г", 3, 112.31, "0,195"]]).weightWarnings)
      .toEqual([{ position: 1, name: "А 62,5 г", computed: 187.5, declared: 195 }]);
  });

  it("не сравнивает со столбцами тары, возврата, фасовки и неявными единицами", () => {
    for (const other of ["Вес тары, г", "Вес возврата, г", "Масса брутто, кг", "Вес пачки, г", "Вес"]) {
      const result = preview(["Товар", "Кол-во, шт", "Цена за пачку", other],
        [["А 125 г", 2, 610.25, 125]], { colPack: "" });
      expect(result.items[0].grams).toBe("250");
      expect(result.weightWarnings).toBeUndefined();
    }
  });

  it("не тревожит при совпадении после округления, пустом поле и двух источниках веса", () => {
    for (const declared of ["0,125 кг", "125,001", "125 г", "", 0]) {
      expect(preview(fields, [[...lines[0].slice(0, 5), declared]]).weightWarnings).toBeUndefined();
    }
    expect(preview([...fields, "Масса, кг"], [[...lines[1], "0,25"]]).weightWarnings).toBeUndefined();
    expect(preview(fields, lines, { unit: "g", colQty: "5", priceMode: "total" }).items[0].grams).toBe("120");
  });
});
