import { readFile } from "node:fs/promises";
import { runInNewContext } from "node:vm";
import { expect, it } from "vitest";

const code = await readFile(new URL("../admin/code.gs", import.meta.url), "utf8");

function fixture() {
  const sheets = new Map();
  const events = [];
  function newSheet(name) {
    const rows = [];
    let columns = 26;
    const sheet = {
      rows,
      appendRow(values) { rows.push(Array.from(values)); events.push("append"); },
      setFrozenRows() {},
      getLastRow() { return rows.length; },
      getLastColumn() { return Math.max(...rows.map(row => row.length)); },
      getMaxColumns() { return columns; },
      insertColumnsAfter(_, count) { columns += count; },
      getRange(start, column, length = 1, width = 1) {
        return {
          setFontWeight() { return this; },
          getValues() { return rows.slice(start - 1, start - 1 + length).map(row => row.slice(column - 1, column - 1 + width)); },
          setValue(value) { rows[start - 1][column - 1] = value; return this; },
          createTextFinder(value) {
            return {
              matchEntireCell() { return this; },
              matchCase() { return this; },
              findNext() { return rows.slice(start - 1, start - 1 + length).some(row => row[column - 1] === value); },
            };
          },
        };
      },
    };
    sheets.set(name, sheet);
    return sheet;
  }
  const context = {
    SpreadsheetApp: {
      getActiveSpreadsheet: () => ({ getSheetByName: name => sheets.get(name), insertSheet: newSheet }),
      flush: () => { events.push("flush"); },
    },
    LockService: { getScriptLock: () => ({ waitLock: () => events.push("lock"), releaseLock: () => events.push("release") }) },
    ContentService: { MimeType: { JSON: "application/json" }, createTextOutput: text => ({ setMimeType: () => JSON.parse(text) }) },
  };
  runInNewContext(code, context);
  return { sheets, events, send: payload => context.doPost({ postData: { contents: JSON.stringify(payload) } }), status: context.doGet };
}

it("записывает отчёт один раз при повторе и оставляет прежние столбцы на месте", () => {
  const { sheets, events, send, status } = fixture();
  expect(send({ venue: "Старый клиент", type: "report" })).toEqual({ ok: true });
  const sheet = sheets.get("Отчёты");
  sheet.getRange(1, 27).setValue("Колонка управляющего");
  const report = { type: "report", requestId: "r_d7b82011753943ad", venue: "Станция", usedG: 0, margin: -25 };
  expect(send(report)).toEqual({ ok: true });
  expect(send(report)).toEqual({ ok: true, duplicate: true });
  expect(sheet.rows).toHaveLength(3);
  expect(sheet.rows[0].slice(26)).toEqual(["Колонка управляющего", "ID отправки"]);
  expect(sheet.rows[2].slice(26)).toEqual(["", report.requestId]);
  expect(sheet.rows[2][20]).toBe(-25);
  expect(sheet.rows[2][21]).toBe(0);
  expect(events).toEqual(["lock", "append", "append", "flush", "release", "lock", "append", "flush", "release", "lock", "release"]);
  expect(status()).toMatchObject({ ok: true, ver: 4 });
});

it("хранит текст полей как текст и сохраняет назначение запроса на удаление", () => {
  const { send, sheets } = fixture();
  const venue = "=Мой клуб";
  expect(send({ type: "delete", venue, phone: "+70000000000" })).toEqual({ ok: true });
  expect(sheets.get("Удаления").rows[1][1]).toBe(`'${venue}`);
  expect(sheets.get("Удаления").rows[1][4]).toBe("'+70000000000");
  expect(sheets.has("Отчёты")).toBe(false);
});
