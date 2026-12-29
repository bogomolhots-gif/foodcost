import { beforeEach, expect, it, vi } from "vitest";
import { read, utils, write } from "xlsx";
import { decodeInvoiceCsv, readSpreadsheet } from "./invoice.js";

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
