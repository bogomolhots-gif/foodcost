import { beforeEach, expect, it, vi } from "vitest";
import { read, utils, write } from "xlsx";
import { decodeInvoiceCsv, previewInvoice, readSpreadsheet } from "./invoice.js";
import { previewMenuSales } from "./stock-review.js";

vi.mock("xlsx", async original => {
  const xlsx = await original();
  // SheetJS mutates its options when it checks format signatures.
  return { ...xlsx, read: vi.fn((data, options) => xlsx.read(data, { ...options })) };
});
beforeEach(() => vi.clearAllMocks());

const bytes = text => new TextEncoder().encode(text).buffer;
const reference = csv => {
  const book = read(csv, { type: "string", raw: true });
  return utils.sheet_to_json(book.Sheets[book.SheetNames[0]], { header: 1, blankrows: false, defval: "" });
};

it.each([
  "Название;Вес, г;Цена\nЛайм;100;250,60\nМята;25;12,05",
  'Товар;Бренд;Сумма\r\n"Лайм; ""Зима""";"Зал\r\n2";1 005,03\r\n',
  'sep=;\nТовар;Вес;Сумма\nДыня;0,125;610,25\n',
  'Name,Weight,Sum\r"Blue, ice","1,5","=A1"\r"Tea","TRUE",000052',
  'Имя\tВес\tКод\tЦена\n🍋\t0,125\t\t1000\n\nЛайм\t1\t0001\t',
  'Товар|Вес|Цена\n"Мята|чай"|125|005.09\n||\n  |50|20\n',
])("читает обычный CSV локально без разбора книги, сохраняя исходные строки %#", async text => {
  const table = await readSpreadsheet(bytes(text), "Заказ.CSV");
  expect(read).not.toHaveBeenCalled();
  expect(table).toEqual(reference(text));
});

it("одинаково читает кириллицу из UTF-8, обеих UTF-16 с BOM и Windows-1251", async () => {
  const text = "Товар;Вес;Сумма\nЛайм;125;610,25";
  const cp1251 = Uint8Array.from(text, c => c.charCodeAt(0) > 127 ? c.charCodeAt(0) - 0x350 : c.charCodeAt(0));
  const le = Buffer.from("\uFEFF" + text, "utf16le");
  for (const data of [bytes("\uFEFF" + text), le, Buffer.from(le).swap16(), cp1251]) {
    expect(decodeInvoiceCsv(data)).toBe(text);
    expect(await readSpreadsheet(data, "file.csv")).toEqual([["Товар", "Вес", "Сумма"], ["Лайм", "125", "610,25"]]);
  }
  expect(read).not.toHaveBeenCalled();
});

it.each([
  'Накладная\nТовар;Вес;Цена\nМята;25;500',
  'A;B;C\n1;2\n3;4;5',
  'A;B;C\n1;2;"Конец',
  'A;B;C\n"Киви" хвост;2;3',
  'A;B;C\n1;2;3\n4;5;6\n7;"8"\t;9',
  'A;B,C\n1;2,3',
  'sep=;\n;;;;;\nA;B\nC;D',
  'sep=^\r\nA^B^C\r\n1^2^3',
  'ID;Товар;Цена\n001;Мята;250',
])("при неоднозначности передаёт исходный файл целиком SheetJS %#", async text => {
  const table = await readSpreadsheet(bytes(text), "file.csv");
  expect(read).toHaveBeenCalledTimes(1);
  expect(read).toHaveBeenCalledWith(text, expect.objectContaining({ type: "string", raw: true }));
  expect(table).toEqual(reference(text));
});

it.each(["xls", "xlsx"])("сохраняет типы чисел, ведущие нули текста и пустые клетки Excel .%s", async bookType => {
  const grid = [["Код", "Вес", "Бренд", "Сумма"], ["0001", 0.125, "", 610.25]];
  const book = utils.book_new();
  utils.book_append_sheet(book, utils.aoa_to_sheet(grid), "Приход");
  const buffer = write(book, { type: "array", bookType });
  expect(await readSpreadsheet(buffer, "Склад." + bookType)).toEqual(grid);
  expect(read).toHaveBeenCalledWith(buffer, expect.objectContaining({ type: "array" }));
});

const encode = (rows, bookType) => {
  if (bookType === "csv") return bytes("\uFEFF" + rows.map(row => row.join(";")).join("\r\n"));
  const book = utils.book_new();
  utils.book_append_sheet(book, utils.aoa_to_sheet(rows), "Таблица");
  return write(book, { type: "array", bookType });
};

it.each(["csv", "xls", "xlsx"])("импортирует 4096 продаж с заголовком и отклоняет весь файл при 4097, .%s", async type => {
  const menu = [{ name: "Чаша", id: "m1" }];
  const rows = [["Рецепт", "Продано"], ...Array.from({ length: 4095 }, () => ["Чаша", 1]), ["Чаша", 3]];
  const load = () => readSpreadsheet(encode(rows, type), "касса." + type, { menuSales: true });
  const accepted = await load();
  expect(accepted).toHaveLength(4097);
  expect(previewMenuSales(menu, accepted)).toMatchObject({ rowCount: 4096, total: 4098, sales: { m1: "4098" } });
  rows.push(["Чаша", 7]);
  const rejected = await load();
  expect(rejected).toHaveLength(4098);
  expect(previewMenuSales(menu, rejected)).toEqual({ error: expect.stringContaining("4096") });
  if (type === "csv") expect(read).not.toHaveBeenCalled();
});

it("режим продаж не меняет обычный порог чтения и передаёт нестандартный CSV целиком", async () => {
  const data = bytes("Аромат;Вес\n" + "Лайм;10\n".repeat(4096));
  expect(await readSpreadsheet(data, "остатки.csv")).toHaveLength(4097);
  expect(read).toHaveBeenCalledTimes(1);
  const text = 'Рецепт;Продано\n"Лайм";1\nМята;2;3';
  await readSpreadsheet(bytes(text), "касса.csv", { menuSales: true });
  expect(read).toHaveBeenLastCalledWith(text, expect.objectContaining({ type: "string", raw: true }));
});

it.each(["csv", "xls", "xlsx"])("сохраняет лимит накладной в 1000 позиций, .%s", async type => {
  const rows = [["Аромат", "Вес", "Сумма"], ...Array.from({ length: 1000 }, (_, i) => ["Мята " + i, 50, 400])];
  const load = async () => {
    const grid = await readSpreadsheet(encode(rows, type), "приход." + type);
    return previewInvoice({ grid, headerRow: 0, colName: "0", colQty: "1", colSum: "2", unit: "g", priceMode: "total" }, () => "id");
  };
  expect((await load()).items).toHaveLength(1000);
  rows.push(["Лайм", 50, 400]);
  expect(await load()).toEqual({ error: expect.stringContaining("до 1000 позиций") });
});
