// @vitest-environment jsdom
import React from "react";
import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import App from "./App.jsx";
import { DEFAULTS } from "./calc.js";

const key = "foodcost:station:v3";
const saved = () => JSON.parse(localStorage.getItem(key));
const click = name => fireEvent.click(screen.getByRole("button", { name }));
const change = (label, value) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const number = "Количество чаш для сверки";
const current = { ...DEFAULTS, seenDemo: true, profile: { consent: true, name: "Мастер", venue: "Первый", phone: "+79000000000" },
  inv: { Мята: { start: "100", end: "24,9" }, Лайм: { start: "100", end: "40" } }, prices: { Мята: "5,01", Лайм: "8,10" },
  venueArchives: [{ id: "two", name: "Второй", data: { ...DEFAULTS, inv: { Вишня: { start: "100", end: "40" } }, prices: { Вишня: "11" } } }] };

async function boot(station = current) {
  localStorage.setItem(key, JSON.stringify(station));
  vi.spyOn(window, "scrollTo").mockImplementation(() => {});
  vi.stubGlobal("fetch", vi.fn());
  const code = Buffer.from(JSON.stringify([["Мята", "", "", 83], ["Лайм", "", "", 135]])).toString("base64url");
  window.history.replaceState(null, "", "/?startapp=cost1_" + code);
  render(<App/>);
  return within(await screen.findByRole("region", { name: "Сверка партии" }));
}

afterEach(() => {
  cleanup(); localStorage.clear(); window.history.replaceState(null, "", "/");
  vi.restoreAllMocks(); vi.unstubAllGlobals();
});

it("даёт сверить гостевую партию без изменений, по кнопке переносит одну чашу", async () => {
  const panel = await boot();
  expect(panel.getByText("По замерам хватит")).toBeVisible();
  expect(panel.getByText("Максимум чаш по табаку · 2")).toBeVisible();
  click("Взять максимум · 2");
  expect(panel.getByLabelText(number)).toHaveValue("2");
  expect(panel.getByText("430,87 ₽")).toBeVisible();
  click("На чашу больше");
  expect(panel.getByText("646,30 ₽")).toBeVisible();
  expect(panel.getByText("Табак · 65,4 г")).toBeVisible();
  expect(panel.getByText("Цена полки · 5,01 ₽/г")).toBeVisible();
  expect(panel.getAllByText("Не хватает 0,5 г")).toHaveLength(2);
  expect(saved()).toEqual(current);
  change(number, "1,5");
  expect(panel.getByRole("alert")).toHaveTextContent("целое число");
  expect(screen.getByRole("button", { name: "Перенести состав" })).toBeDisabled();
  expect(panel.queryByText("646,30 ₽")).toBeNull();
  change(number, "3");
  click("Перенести состав");
  expect(saved()).toEqual({ ...current, mixQuote: [
    { key: "Мята", label: "Мята", grams: "8.3" }, { key: "Лайм", label: "Лайм", grams: "13.5" },
  ] });
  expect(screen.queryByLabelText(number)).toBeNull();
  expect(fetch).not.toHaveBeenCalled();
});

it("не ищет в архивной точке, не выдаёт неполную сверку за полную и сохраняет старый состав при отмене", async () => {
  const station = { ...current, mixQuote: [{ key: "Мята", label: "Мята", grams: "11" }] };
  const panel = await boot(station);
  change("Рецепт в граммах", "Общий вес 21,8 г\nВишня — 8,3 г\nЛайм — 13,5 г");
  change(number, "3");
  expect(panel.getByText("Не хватает минимум 0,5 г")).toBeVisible();
  expect(panel.getByText("Проверены замеры · 1 из 2")).toBeVisible();
  expect(panel.getByText(/Нет совпадения/)).toBeVisible();
  expect(panel.queryByText("646,30 ₽")).toBeNull();
  expect(screen.getByRole("button", { name: "Заменить состав" })).toBeDisabled();
  click("Отменить вставку");
  expect(screen.queryByLabelText(number)).toBeNull();
  expect(saved()).toEqual(station);
  click("Вставить рецепт из Миксолога");
  change("Рецепт в граммах", "Общий вес 5 г\nМята — 5 г");
  expect(screen.getByLabelText(number)).toHaveValue("1");
  expect(fetch).not.toHaveBeenCalled();
});
