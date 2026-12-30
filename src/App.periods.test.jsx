// @vitest-environment jsdom
import React from "react";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import App from "./App.jsx";
import { DEFAULTS } from "./calc.js";

const key = "foodcost:station:v3";
const profile = { venue: "Север", consent: true, name: "Мастер", phone: "+79000000000" };
const latest = { id: "p", closedAt: "2026-03-19T13:40:00", days: 7, total: 220.01, fc: 22,
  price: 1000, factHookahs: 4, usedG: 80.04, usedRub: 800.4, stockG: 20, stockRub: 200,
  unmeasuredCount: 0, factGrams: 20.01, top: [{ name: "Закрытый аромат" }] };
const previous = { id: "q", closedAt: "2026-03-19T08:30:00", days: 2, total: 99.02, price: 0, fc: 0,
  usedG: 50, usedRub: 150, stockG: 40, stockRub: 0, factHookahs: 0, unmeasuredCount: 1,
  priceCoverage: { used: { pricedG: 30, unknownG: 20 }, stock: { unknownG: 40 } } };
const other = { ...latest, total: 135.01, usedG: 75.5 };
const saved = () => JSON.parse(localStorage.getItem(key));
const click = name => fireEvent.click(screen.getByRole("button", { name }));
const report = () => screen.getByRole("dialog", { name: "Итоги периода" });
const copy = () => fireEvent.click(within(report()).getByRole("button", { name: "Скопировать итоги" }));

async function open(patch = {}) {
  localStorage.setItem(key, JSON.stringify({ ...DEFAULTS, profile, venueId: "north", seenDemo: true,
    history: [latest, previous], venueArchives: [{ id: "park", name: "Парк", data: { ...DEFAULTS, history: [other] } }],
    ...patch }));
  render(<App />);
  fireEvent.click(await screen.findByRole("button", { name: "4 Отчёт" }));
}

beforeEach(() => {
  localStorage.clear();
  vi.spyOn(window, "scrollTo").mockImplementation(() => {});
  vi.spyOn(window, "confirm").mockReturnValue(true);
  vi.stubGlobal("fetch", vi.fn());
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: vi.fn().mockResolvedValue() } });
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  delete navigator.clipboard;
});

it("отложенный ответ об удалении не затрагивает период с тем же ID в другом заведении", async () => {
  await open({ history: [latest] });
  let answer;
  window.confirm.mockReturnValueOnce(new Promise(done => { answer = done; }));
  click("Удалить период");
  click("Сменить заведение");
  click("Открыть Парк");
  expect(saved().venueId).toBe("park");
  await act(async () => answer(true));
  expect(saved().history).toEqual([other]);
  expect(saved().venueArchives[0].data.history).toEqual([latest]);
  expect(window.confirm).toHaveBeenCalledWith(expect.stringMatching(/Север.*19.03.2026/));
});

it("после возврата в исходную точку старое согласие тоже недействительно", async () => {
  await open({ history: [latest] });
  let answer;
  window.confirm.mockReturnValueOnce(new Promise(done => { answer = done; }));
  click("Удалить период");
  click("Сменить заведение");
  click("Открыть Парк");
  click("Сменить заведение");
  click("Открыть Север");
  await act(async () => answer(true));
  expect(saved().history).toEqual([latest]);
  expect(saved().venueArchives[0].data.history).toEqual([other]);
});

it("различает два старых периода с одной датой и ID, удаляет только выбранную строку", async () => {
  const first = { id: "p", closedAt: "2025-03-19", price: 1000, total: 130 };
  const second = { ...first, total: 90 };
  await open({ history: [first, second], previousInvoiceFiles: { id: "p", fingerprints: ["abc"] } });
  click("Итоги за 19.03.2025 №2");
  expect(report()).toHaveTextContent("90 ₽");
  expect(report()).not.toHaveTextContent(/0 г|0%/);
  expect(within(report()).getByRole("button", { name: "Предыдущий период" })).toBeDisabled();
  fireEvent.change(within(report()).getByRole("combobox", { name: "Выбрать период" }), { target: { value: "0" } });
  expect(report()).toHaveTextContent("130 ₽");
  click("Готово");
  await act(async () => click("Удалить период 19.03.2025 №2"));
  expect(saved().history).toEqual([first]);
  expect(saved().previousInvoiceFiles).toEqual({ id: "p", fingerprints: ["abc"] });
});

it("можно прочитать старый период при ошибке в расчёте нового и неизвестной дате закрытия", async () => {
  await open({ history: [{ id: "old", closedAt: "?", total: 120.25, preliminary: true }], days: "0" });
  expect(screen.getByRole("button", { name: "Отправить отчёт" })).toBeDisabled();
  click("Итоги закрытого периода");
  await act(async () => copy());
  expect(report()).toHaveTextContent("Дата не указана");
  const text = navigator.clipboard.writeText.mock.calls[0][0];
  expect(text).toContain("120,25 ₽");
  expect(text).toContain("предварительная");
  expect(text).not.toMatch(/Invalid Date|NaN|0 шт|0 г|undefined/);
});

it("открывает сохранённые итоги за нужный час и копирует без контактов, текущих данных и отправки", async () => {
  await open({ price: "1870" });
  const raw = localStorage.getItem(key);
  const opener = screen.getByRole("button", { name: "Итоги закрытого периода" });
  fireEvent.click(opener);
  expect(report()).toHaveTextContent("Север");
  expect(report()).toHaveTextContent("220,01 ₽");
  expect(report()).toHaveTextContent("80,04 г / 800,40 ₽");
  expect(report()).not.toHaveTextContent("1 870");
  await act(async () => copy());
  const text = navigator.clipboard.writeText.mock.calls[0][0];
  expect(text).toContain("Север");
  expect(text).toMatch(/19.03.2026.*13:40/);
  expect(text).toContain("По кассе · 4 шт.");
  expect(text).toContain("20,01 г");
  expect(text).not.toMatch(/Мастер|79000000000|Закрытый аромат/);
  click("Предыдущий период");
  expect(report()).toHaveTextContent("99,02 ₽");
  expect(report()).toHaveTextContent("150 ₽ за 30 г. Без цены 20 г.");
  expect(report()).toHaveTextContent("40 г / нет цены");
  expect(report()).not.toHaveTextContent("Скопировано");
  expect(report()).not.toHaveTextContent("Закладка");
  await act(async () => copy());
  expect(navigator.clipboard.writeText.mock.calls[1][0]).toMatch(/19.03.2026.*08:30/);
  expect(navigator.clipboard.writeText.mock.calls[1][0]).not.toMatch(/Food cost · 0%|По кассе · 0/);
  click("Готово");
  expect(opener).toHaveFocus();
  expect(localStorage.getItem(key)).toBe(raw);
  expect(fetch).not.toHaveBeenCalled();
});

it("сохраняет вкладку отчёта при смене точки и не переносит копирование или выбор периода", async () => {
  await open();
  let complete;
  navigator.clipboard.writeText.mockReturnValueOnce(new Promise(done => { complete = done; }));
  click(/Итоги за 19.03.2026.*08:30/);
  expect(report()).toHaveTextContent("99,02 ₽");
  copy();
  click("Готово");
  click("Сменить заведение");
  click("Открыть Парк");
  expect(screen.getByRole("button", { name: "4 Отчёт" })).toHaveAttribute("aria-current", "step");
  click("Итоги закрытого периода");
  await act(async () => complete());
  expect(report()).toHaveTextContent("Парк");
  expect(report()).toHaveTextContent("135,01 ₽");
  expect(report()).not.toHaveTextContent(/Скопировано|Север|99,02 ₽/);
  expect(within(report()).queryByRole("combobox")).toBeNull();
  navigator.clipboard.writeText.mockRejectedValueOnce(new Error("denied"));
  await act(async () => copy());
  expect(within(report()).getByRole("textbox", { name: "Текст итогов" }).value).toContain("Парк");
});

it("не переносит запоздалое подтверждение копирования текста на новый период", async () => {
  await open({ arrivals: [{ id: "a", name: "Лайм", grams: "100", price: "800" }],
    inv: { Лайм: { end: "75" } } });
  let complete;
  navigator.clipboard.writeText.mockReturnValueOnce(new Promise(done => { complete = done; }));
  click("Скопировать текст");
  click("2 Остатки");
  await act(async () => click("Закрыть период и начать новый"));
  await act(async () => complete());
  expect(saved().history).toHaveLength(3);
  expect(screen.queryByRole("button", { name: "Скопировано ✓" })).toBeNull();
  expect(screen.getByRole("button", { name: "Скопировать текст" })).toBeEnabled();
});

it("после закрытия сохраняет явный ноль кассы и отличает его от пустого поля", async () => {
  await open({ history: [], factHookahs: "0", arrivals: [{ id: "a", name: "Лайм", grams: "100", price: "800" }],
    inv: { Лайм: { end: "100" } } });
  expect(screen.queryByRole("button", { name: "Итоги закрытого периода" })).toBeNull();
  click("2 Остатки");
  await act(async () => click("Закрыть период и начать новый"));
  click("Итоги закрытого периода");
  await act(async () => copy());
  expect(navigator.clipboard.writeText.mock.calls[0][0]).toContain("По кассе · 0 шт.");
  expect(report()).toHaveTextContent("0 г / 0 ₽");
  click("Готово");
  click("2 Остатки");
  fireEvent.change(screen.getByLabelText("Лайм: осталось"), { target: { value: "75" } });
  await act(async () => click("Закрыть период и начать новый"));
  click("Итоги закрытого периода");
  expect(report()).not.toHaveTextContent("0 шт.");
  expect(report()).not.toHaveTextContent("0 г / 0 ₽");
  expect(report()).toHaveTextContent("25 г / 200 ₽");
});
