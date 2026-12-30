import { describe, expect, it } from "vitest";
import { computeShelf } from "./calc.js";
import { collectSupplierPrices, supplierOrderEstimate } from "./supplier-prices.js";
import { compareInvoiceImport, decodeInvoiceCsv, inferInvoiceColumns, invoiceCsvText, previewInvoice } from "./invoice.js";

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

describe("фасовка в отдельной колонке накладной", () => {
  const headers = ["Товар", "Вес пачки, г", "Кол-во, шт", "Сумма"];
  const rows = [["Лайм 100 г", 100, 6, 4800], ["Слива 250 г", 250, 2, 3000]];

  it("умножает вес одной пачки на число пачек, сумму по строке сохраняет", () => {
    expect(preview(headers, rows).items).toEqual([
      { id: "1", name: "Лайм 100 г", brand: "", grams: "600", packG: "100", price: "4800" },
      { id: "2", name: "Слива 250 г", brand: "", grams: "500", packG: "250", price: "3000" },
    ]);
  });

  it("читает килограммы из первой колонки и цену за штуку, даже если веса в названии нет", () => {
    const titles = ["Масса 1 упаковки (кг)", "Название", "Количество", "Цена, ₽/шт"];
    expect(inferInvoiceColumns(titles)).toMatchObject({ colPack: "0", packUnit: "kg", colQty: "2", unit: "pcs" });
    expect(preview(titles, [["0,125", "Тест", 3, "610,25"]]).items).toMatchObject([
      { grams: "375", packG: "125", price: "1830.75" },
    ]);
  });

  it.each(["Фасовка, г", "Вес ед., г", "г/шт", "Вес 1 уп., гр."])("разбирает вес с единицами и без в «%s»", title => {
    const products = [["А", "0,25 кг", 2, 1200], ["Б", "1 000 гр.", 1, 1200], ["В", 50, 2, 600]];
    expect(preview(["Товар", title, "Количество", "Стоимость"], products).items)
      .toMatchObject([{ grams: "500" }, { grams: "1000" }, { grams: "100" }]);
  });

  it("для пропущенных и испорченных ячеек в выбранной колонке не подставляет вес из названия", () => {
    for (const bad of [0, "", "1 00", "50 мл", -1, "100 г 250 г", "2x100", "300 ₽"]) {
      const result = preview(headers, [rows[0], ["Мята 100 г", bad, 2, 2000]], { packG: "25" });
      expect(result.error).toContain("Мята 100 г");
      expect(result.items).toBeUndefined();
    }
  });

  it("даёт переопределить источник веса и единицы", () => {
    expect(preview(headers, [["А 25 г", "0,1", 6, 4800]], { packUnit: "kg" }).items[0].grams).toBe("600");
    expect(preview(headers, [["А 25 г", "0,1", 6, 4800]], { colPack: "" }).items[0].grams).toBe("150");
    expect(preview(headers, rows, { colPack: "2", unit: "pcs" }).error).toContain("разные колонки");
  });

  it("требует выбрать один из нескольких столбцов фасовки", () => {
    const several = [...headers, "Фасовка, г"];
    const input = [["А 100 г", 100, 2, 1000, 50]];
    expect(preview(several, input).error).toContain("фасовк");
    expect(preview(several, input, { colPack: "4" }).items[0].grams).toBe("100");
  });

  it("не умножает вес всей строки ещё раз при выборе общего веса", () => {
    const total = [...headers, "Вес, кг"];
    const mapping = inferInvoiceColumns(total);
    expect(mapping).toMatchObject({ unit: "kg", colQty: "4" });
    expect(preview(total, [["А", 100, 2, 1000, 0.2]]).items[0]).toEqual({
      id: "1", name: "А", brand: "", grams: "200", price: "1000",
    });
  });

  it("оставляет столбец «Вес» общим весом в граммах независимо от фасовки", () => {
    expect(preview([...headers, "Вес"], [["А", 100, 2, 1000, 200]]).items[0].grams).toBe("200");
  });

  it.each([
    ["Цена за кг", "4 200", "1050"],
    ["Цена, ₽/100 г", "490,50", "1226.25"],
    ["Цена за 1 г", "5,01", "1252.5"],
    ["Цена за шт.", "700", "1400"],
    ["Цена", "750,50", "1501"],
  ])("учитывает единицы для цены из колонки «%s»", (field, amount, price) => {
    const titles = ["Товар", "Кол-во, шт", "Фасовка, кг", field];
    expect(preview(titles, [["А", 2, "0,125", amount]]).items[0]).toMatchObject({ grams: "250", packG: "125", price });
  });

  it("не перемножает общий вес и цену за пачку", () => {
    const titles = ["Товар", "Масса, г", "Вес пачки, г", "Количество", "Цена за пачку"];
    const products = [["А", 200, 100, 2, 1253.99]];
    expect(preview(titles, products).items[0]).toMatchObject({ grams: "200", packG: "100", price: "2507.98" });
    expect(preview(titles, products, { colQty: "1", unit: "g" }).error).toContain("количество пачек");
  });

  it("не склеивает части количества и не округляет дробную упаковку до целой", () => {
    for (const qty of ["2 3", "0,75", "1.5"]) {
      expect(preview(headers, [["А", 100, qty, 850]]).error).toContain("количество пачек");
    }
  });

  it("использует сохранённую фасовку в заказе целых пачек и у поставщика", () => {
    const invoice = { id: "p", supplier: "Склад", purchaseDate: "2026-12-29" };
    const arrivals = preview(headers, rows).items.map(row => ({ ...row, invoiceId: "p" }));
    const shelf = computeShelf({ arrivals, invoices: [invoice], purchaseMode: "packs", days: "7",
      inv: { "Лайм 100 г": { end: "101" }, "Слива 250 г": { end: "150" } } });
    expect(shelf).toMatchObject({ inG: 1100, inRub: 7800, purchaseRub: 4700 });
    expect(shelf.rows).toMatchObject([
      { toOrder: 398, orderPacks: 4, orderG: 400, orderRub: 3200 },
      { toOrder: 200, orderPacks: 1, orderG: 250, orderRub: 1500 },
    ]);
    const offers = collectSupplierPrices([], arrivals, [invoice]);
    for (const row of shelf.rows) {
      const offer = offers.find(item => item.name === row.name);
      expect(supplierOrderEstimate(offer, row.toOrder))
        .toEqual({ packs: row.orderPacks, grams: row.orderG, rubles: row.orderRub });
    }
  });
});

describe("скидки в накладной", () => {
  const pack = ["Товар", "Фасовка, кг", "Количество"];

  it("сохраняет обе поставки одного вкуса, включая строку с нулевой скидкой", () => {
    const result = preview([...pack, "Цена за шт", "Сумма скидки", "Сумма без скидки", "Сумма со скидкой"], [
      ["Лайм", "0,0625", 3, "199,99", "59,99", "599,97", "539,98"],
      ["Лайм", "0,0625", 1, "199,99", "0", "199,99", "199,99"],
      ["Итого", "", "", "", "59,99", "799,96", "739,97"],
    ]);
    expect(result).toMatchObject({ skipped: 0, items: [
      { grams: "187.5", price: "539.98", packG: "62.5" },
      { grams: "62.5", price: "199.99", packG: "62.5" },
    ] });
    expect(computeShelf({ arrivals: result.items })).toMatchObject({ inG: 250, inRub: 739.97 });
  });

  it.each(["Сумма со скидкой", "Стоимость с учётом скидок", "Сумма после скидки", "Итого к оплате", "К оплате, ₽"])(
    "учитывает «%s» один раз независимо от порядка колонок", total => {
      const inputs = [["Сумма", 450], ["Сумма ручной скидки", 50], [total, "400,01"]];
      for (const fields of [inputs, [...inputs].reverse()]) {
        const headers = [...pack, ...fields.map(([title]) => title)];
        const values = [["А", "0,125", 2, ...fields.map(([, value]) => value)]];
        expect(preview(headers, values).items[0]).toMatchObject({ grams: "250", price: "400.01" });
      }
    });

  it("при отсутствии итога применяет цену после скидки за 100 г и округляет каждую строку", () => {
    const headers = [...pack, "Сумма до скидки", "Цена за 100 г", "Цена со скидкой, ₽/100 г"];
    const rows = [["А", "0,0625", 1, 125, 200, "169,80"], ["А", "0,0625", 3, 375, 200, "169,80"]];
    const { items } = preview(headers, rows);
    expect(items).toMatchObject([{ price: "106.13" }, { price: "318.38" }]);
    expect(computeShelf({ arrivals: items }).inRub).toBe(424.51);
  });

  it("оставляет сумму строки поставщика точнее пересчёта цены за пачку", () => {
    const headers = [...pack, "Сумма скидок", "Цена за шт со скидкой", "Сумма, ₽"];
    expect(preview(headers, [["А", "0,125", 3, 30, "100,01", "300,02"]]).items[0].price).toBe("300.02");
  });

  it("при неоднозначности не вычитает скидки самостоятельно и требует выбрать стоимость", () => {
    const headers = [...pack, "Цена", "Сумма скидки", "Сумма без скидки", "Сумма НДС"];
    const rows = [["А", "0,125", 2, 200, 30, 400, 40]];
    expect(inferInvoiceColumns(headers).colSum).toBe("");
    expect(preview(headers, rows).error).toContain("после скидки");
    expect(preview(headers, rows, { colSum: "4" }).error).toContain("после скидки");
  });
});

describe("возвраты в накладной", () => {
  const headers = ["Товар", "Вес, кг", "Скидка, %", "Сумма со скидкой"];
  const first = ["Яблоко", "0,1875", "10", "337,50"];

  it.each([
    ["Операция", "Возврат поставщику"],
    ["Хоз. операция", "Возврат поставщику"],
    ["Вид операции", "ВОЗВРАТ"],
    ["Тип документа", "Возврат товаров № 33"],
    ["Документ", "Сторно поступления"],
    ["Признак возврата", "Да"],
    ["Возврат", true],
    ["Возврат", "Возврат"],
  ])("не добавляет положительные цифры из возврата по колонке «%s»", (field, mark) => {
    const result = preview([...headers, field], [[...first, ""], ["Яблоко", "0,0625", "10", "112,50", mark]]);
    expect(result.items).toBeUndefined();
    expect(result.error).toContain("Позиция 2 «Яблоко»");
    expect(result.error).toContain("возврат");
  });

  it.each([
    [-0.0625, 112.5], ["−0,0625", "112,50"], ["-0,0625", ""], ["(0,0625)", 112.5],
    ["(0,0625 кг)", "112,50"], ["−0,0625 kg", "112,50"],
    [0.0625, -112.5], ["0,0625", "112,50-"], ["0,0625", "(112,50 ₽)"], ["0,0625", "−112,50 руб."],
  ])("останавливает частичный приход при весе %s и сумме %s", (qty, total) => {
    const result = preview(headers, [first, ["Мята", qty, "10", total]]);
    expect(result.items).toBeUndefined();
    expect(result.error).toContain("Позиция 2 «Мята»");
    expect(result.error).toContain("отрицательн");
  });

  it("отличает отрицательное число пачек от ошибки фасовки", () => {
    const result = preview(["Товар", "Штук", "Фасовка, кг", "Сумма"], [["Мята", -1, "0,0625", "112,50"]],
      { colQty: "1", unit: "pcs" });
    expect(result.error).toContain("возврат");
  });

  it("не принимает выделенную стоимость возврата за стоимость прихода", () => {
    const fields = ["Товар", "Вес, кг", "Сумма возврата", "Сумма"];
    const rows = [["Яблоко", "0,125", 112.50, 225]];
    expect(preview(fields, rows, { colSum: "2" }).error).toContain("возврат");
    expect(preview(fields, rows, { colSum: "3" }).items[0]).toMatchObject({ grams: "125", price: "225" });
  });

  it("оставляет скидку отдельной от возврата и не ищет признаки возврата в названии товара", () => {
    const fields = [...headers, "Операция", "Возврат", "Сумма скидки"];
    const rows = [
      ["Возврат в будущее", "0,0625", "10%", "112,50", "Поступление", false, "-12,50"],
      ["Яблоко", "0,1875", -10, "337,50", "Приход", "Нет", -37.5],
      ["Итого", "0,25", "", "450", "", "", -50],
    ];
    const result = preview(fields, rows);
    expect(result.items).toMatchObject([{ grams: "62.5", price: "112.5" }, { grams: "187.5", price: "337.5" }]);
    expect(preview(fields, rows, { colSum: "2" }).error).toContain("после скидки");
  });
});

describe("единицы по строкам", () => {
  const headers = ["Товар", "Ед. изм.", "Количество", "Сумма"];
  const lines = [["Лайм", "кг", "0,375", 1800], ["Черника 100 г", "шт.", 2, 960], ["Мята", "г", 50, 250]];

  it("складывает килограммы, пачки и граммы, переносит на склад цену и фасовку", () => {
    const { items } = preview(headers, lines);
    expect(items).toMatchObject([{ grams: "375" }, { grams: "200", packG: "100" }, { grams: "50" }]);
    expect(computeShelf({ arrivals: items })).toMatchObject({ inG: 625, inRub: 3010 });
  });

  it("берёт цену за единицу строки, вес одной пачки нужен только у штучного товара", () => {
    const columns = ["Единица измерения", "Товар", "Количество", "Фасовка, г", "Цена"];
    const rows = [["кг", "Лайм", "0,125", "", "5000,04"], ["упак.", "Слива", "3,00", 125, "610,25"]];
    expect(preview(columns, rows).items).toMatchObject([
      { grams: "125", price: "625.01" }, { grams: "375", price: "1830.75", packG: "125" },
    ]);
  });

  it("отличает единицы цены от количества", () => {
    const columns = ["Product", "Unit", "Qty", "Price per 100 g"];
    expect(preview(columns, [["Lime", "KG", "0.375", 500], ["Mint 50 g", "pcs", 2, 500]]).items)
      .toMatchObject([{ grams: "375", price: "1875" }, { grams: "100", price: "500" }]);
    expect(preview(headers, lines, { priceMode: "pcs" }).error).toContain("количество пачек");
  });

  it("явный общий вес и ручной выбор единиц важнее колонки с единицами", () => {
    const row = [["Лайм", "шт", 3, 1000, "0,375"]];
    expect(preview([...headers, "Вес, кг"], row).items[0].grams).toBe("375");
    expect(preview(["Товар", "Ед.", "Количество, г", "Сумма"], row).items[0].grams).toBe("3");
    expect(preview(headers, row, { unit: "kg" }).items[0].grams).toBe("3000");
  });

  it("останавливает частичный приход при пустой или неизвестной единице, не проверяет итоги", () => {
    for (const unit of ["", "л", "шт/кг", "мг"]) {
      const bad = preview(headers, [...lines, ["Малина", unit, 2, 850]]);
      expect(bad.error).toContain("Малина");
      expect(bad.items).toBeUndefined();
    }
    expect(preview(headers, [...lines, ["Итого", "", 625, 3010]]).items).toHaveLength(3);
  });

  it("требует вес для штучной позиции, не теряя остальные товары", () => {
    const rows = [...lines, ["Вишня", "пачка", 3, 1200]];
    expect(preview(headers, rows).error).toContain("Вишня");
    expect(preview(headers, rows, { packG: "75" }).items.at(-1)).toMatchObject({ grams: "225", packG: "75" });
  });

  it("не склеивает части количества и не принимает неполную пачку с весом в названии", () => {
    for (const count of ["2 3", "1,5"]) {
      const row = [["Слива 75 г", "шт", count, 1500]];
      for (const unit of ["row", "pcs"]) expect(preview(headers, row, { unit }).error).toContain("количество пачек");
    }
  });
});

describe("сверка повторного прихода", () => {
  const file = { name: "Заказ 14.csv", fingerprint: "ABC" };
  const doc = { ...file, id: "14" };
  const first = { name: "Лёд и лайм", brand: "Север", grams: "375", price: "1830.75", packG: "125" };
  const second = { name: "Груша", brand: "Юг", grams: "100", price: "515.07", packG: "100" };
  const rows = [first, second];
  const saved = rows.map(row => ({ ...row, invoiceId: doc.id }));
  const again = (items, name = "Заказ 14 (1).xlsx") => compareInvoiceImport(items, { name }, [doc], saved);

  it.each(["125 г", "125 гр.", "0,125 кг"])("замечает перенос фасовки %s из названия в колонку переименованной выгрузки", suffix => {
    const source = preview(["Товар", "Бренд", "Кол-во, шт", "Цена за 50 г"], [
      [`Мята ${suffix}`, "Север", 2, "610,25"], ["Лайм 50 г", "Юг", 1, 500],
    ]).items.map(row => ({ ...row, invoiceId: doc.id }));
    const incoming = preview(["Товар", "Бренд", "Количество", "Фасовка, кг", "Скидка, %", "Сумма со скидкой"], [
      ["Лайм", "Юг", 1, "0,05", 10, 500], ["Мята", "Север", 2, "0,125", 10, "3051,25"],
    ]).items;
    const check = items => compareInvoiceImport(items, { name: "Отчёт.csv" }, [doc], source);
    expect(check(incoming)).toEqual({ invoice: doc, sameRows: true, sameFile: false });
    expect(check(incoming.map(x => ({ ...x, packG: "" })))).toMatchObject({ sameRows: false });
    expect(check([incoming[0], { ...incoming[1], price: "3051.26" }])).toBeNull();
    expect(check([incoming[0], { ...incoming[1], brand: "Восток" }])).toBeNull();
    expect(source[0].name).toBe(`Мята ${suffix}`);
    expect(incoming[1].name).toBe("Мята");
  });

  it("совпадает вес 0,0524 кг в названии, фасовке и старой записи с погрешностью пересчёта", () => {
    const named = preview(["Товар", "Кол-во, шт", "Сумма"], [["Мята 0,0524 кг", 2, "3051,25"]]).items[0];
    const column = preview(["Товар", "Количество", "Фасовка, кг", "Сумма"], [["Мята", 2, "0,0524", "3051,25"]]).items[0];
    const legacy = { ...named, packG: "52.400000000000006" };
    const match = (a, b) => compareInvoiceImport([a], { name: "Новый.csv" }, [doc], [{ ...b, invoiceId: doc.id }]);
    for (const entry of [named, legacy]) {
      expect(match(entry, column)?.sameRows).toBe(true);
      expect(match(column, entry)?.sameRows).toBe(true);
    }
    expect(named.packG).toBe("52.4");
    expect(named.grams).toBe("104.8");
    expect(match(column, { ...legacy, packG: "52.4001" })).toBeNull();
    expect(match({ ...column, price: "3051.26" }, legacy)).toBeNull();
    expect(legacy.packG).toBe("52.400000000000006");
  });

  it("оставляет вес в названии при несовпадении с фасовкой или без её подтверждения", () => {
    const name = "Лёд и лайм 125 г";
    for (const packG of ["", "250"]) {
      expect(again([{ ...first, name, packG }, second], "Другой файл.csv")).toBeNull();
    }
    expect(again([{ ...first, name: name + " Лимит" }, second], "Другой файл.csv")).toBeNull();
  });

  it("узнаёт переименованную выгрузку без отпечатка по строкам в ином порядке", () => {
    const changed = { ...first, name: " лед  и\u00a0ЛАЙМ ", brand: "север", grams: "375,00", price: 1830.75 };
    expect(again([second, changed], "Копия.xls")).toEqual({ invoice: doc, sameRows: true, sameFile: false });
    expect(saved[0].name).toBe(first.name);
  });

  it.each([
    { price: "1830.76" }, { grams: "750", packG: "250" }, { packG: "75" },
  ])("узнаёт правку в новом файле %j", patch => {
    expect(again([{ ...first, ...patch }, second])).toEqual({ invoice: doc, sameRows: false, sameFile: false });
  });

  it("узнаёт поставку после исправления фасовки и в колонке, и в конце названия товара", () => {
    const old = [{ ...saved[0], name: "Лёд и лайм 125 г" }];
    const amended = [{ ...first, name: "Лёд и лайм 0,25 кг", packG: "250", grams: "750" }];
    expect(compareInvoiceImport(amended, { name: file.name }, [doc], old)).toMatchObject({ sameRows: false });
    expect(compareInvoiceImport(amended, { name: "Новый заказ.csv" }, [doc], old)).toBeNull();
  });

  it("сверяет фасовку при равном общем весе и стоимости после смены имени", () => {
    expect(again([{ ...first, packG: "75" }, second], "Другой формат.pdf")).toMatchObject({ sameRows: false });
  });

  it("сравнивает все строки, включая повторы и бренд, не подменяет проверку общим итогом", () => {
    expect(again([first, first])).toBeNull();
    expect(again([first, { ...second, brand: "Север" }])).toBeNull();
    expect(again([first])).toBeNull();
    expect(again([{ ...first, price: second.price }, { ...second, price: first.price }], "Заказ 15.csv")).toBeNull();
    expect(again([{ ...first, price: second.price }, { ...second, price: first.price }])).toMatchObject({ sameRows: false });
  });

  it("не считает пустые отпечатки совпадением и не учитывает удалённые накладные и ручной приход", () => {
    expect(compareInvoiceImport(rows, { name: file.name }, [doc], rows)).toBeNull();
    expect(compareInvoiceImport(rows, file, [], saved)).toBeNull();
    expect(compareInvoiceImport([second], { name: "Заказ 15.csv" }, [{ ...doc, fingerprint: "" }], saved)).toBeNull();
  });

  it("учитывает исправление и удаление строки в старой накладной, узнаёт исходный файл", () => {
    const before = [{ ...saved[0], price: "999" }];
    expect(compareInvoiceImport(rows, file, [doc], before)).toEqual({ invoice: doc, sameRows: false, sameFile: true });
    expect(compareInvoiceImport(rows, file, [doc], [])).toBeNull();
  });

  it("предпочитает точное совпадение похожей накладной и не смешивает две закупки", () => {
    const next = { ...doc, fingerprint: "DEF", id: "15" };
    const separate = saved.map(row => ({ ...row, invoiceId: next.id, price: "123" }));
    expect(compareInvoiceImport(rows, { name: file.name }, [next, doc], [...separate, ...saved])?.invoice.id).toBe("14");
    expect(compareInvoiceImport(rows, file, [doc, next], [saved[0], separate[1]])?.sameRows).toBe(false);
    expect(compareInvoiceImport(rows, { name: file.name }, [doc, next], [saved[0], separate[1]])).toBeNull();
  });
});
