import { describe, expect, it } from "vitest";
import { decodeInvoiceCsv, inferInvoiceColumns, invoiceCsvText, previewInvoice } from "./invoice.js";

function preview(headers, rows, override = {}) {
  let id = 0;
  const values = { ...inferInvoiceColumns(headers, rows), ...override, grid: [headers, ...rows], headerRow: 0 };
  return previewInvoice(values, () => String(++id));
}

describe("накладная", () => {
  it("сохраняет разделители и кавычки в названии при выгрузке CSV", () => {
    expect(invoiceCsvText('Виноград; "Север"')).toBe('"Виноград; ""Север"""');
    expect(invoiceCsvText("+Лайм")).toBe("'+Лайм");
    expect(invoiceCsvText("Мята")).toBe("Мята");
  });

  it("читает CSV с кириллицей из UTF-8 без BOM и старой кодировки Windows", () => {
    const text = "Вес;0,25";
    expect(decodeInvoiceCsv(new TextEncoder().encode(text))).toBe(text);
    const windows = new Uint8Array([0xc2, 0xe5, 0xf1, 0x3b, 0x30, 0x2c, 0x32, 0x35]);
    expect(decodeInvoiceCsv(windows)).toBe(text);
  });

  it("переводит килограммы в граммы и умножает цену за килограмм на исходное количество", () => {
    const result = preview(["Артикул", "Название", "Бренд", "Вес, кг", "Цена, ₽/кг"], [
      ["A01", "Виноград", "Север", "0,25", "8 000 ₽"],
      ["", "Итого", "", "0,25", "2000"],
    ]);
    expect(result.items).toEqual([{ id: "1", name: "Виноград", brand: "Север", grams: "250", price: "2000" }]);
    expect(result.skipped).toBe(0);
  });

  it("в одной накладной использует веса разных пачек и отмечает строку без веса", () => {
    const headers = ["Наименование", "Кол-во, шт", "Сумма НДС", "Сумма, ₽"];
    const rows = [["Виноград 100 г", 3, 120, 600], ["Мята 0,25 кг", 2, 180, 900], ["Лимон", 2, 120, 600]];
    expect(preview(headers, rows)).toMatchObject({
      items: [{ grams: "300", price: "600", packG: "100" }, { grams: "500", price: "900", packG: "250" }], skipped: 1, missingPackWeight: 1,
    });
    expect(preview(headers, rows, { packG: "120" }).items[2]).toMatchObject({ grams: "240", price: "600", packG: "120" });
  });

  it("оставляет явный выбор, когда несколько полей указывают на одну колонку", () => {
    const result = preview(["Наименование", "Вес, г", "Сумма"], [["Лимон", 50, 350]], { colQty: "2" });
    expect(result.error).toContain("разные колонки");
  });
});
