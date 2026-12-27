// @vitest-environment jsdom
import React from "react";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import "@testing-library/jest-dom/vitest";
import StationBowl from "./StationBowl.jsx";
import snapshot from "./bowl-snapshot.json";
import { bowlCatalogUrl, bowlShapes, findBowls, readBowls } from "./station-catalog.js";

const newer = { id: "new", brand: "Oblako", model: "New", min: 12, max: 14, shape: "phunnel" };
const success = json => ({ ok: true, json: async () => json });
const click = name => fireEvent.click(screen.getByRole("button", { name }));
const write = (label, value) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
function delayedCatalog() {
  let reply;
  vi.stubGlobal("fetch", vi.fn(() => new Promise(resolve => { reply = resolve; })));
  return payload => act(async () => { reply(success(payload)); });
}
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.useRealTimers(); });

it("в поставке только публичные поля, все модели доступны поиску", () => {
  expect(snapshot.length).toBeGreaterThanOrEqual(253);
  expect(readBowls(snapshot)).toEqual(snapshot);
  expect(new Set(snapshot.map(item => item.shape))).toEqual(new Set(Object.keys(bowlShapes)));
  expect(JSON.stringify(snapshot)).not.toMatch(/https?:\/\//);
  expect(findBowls(snapshot, "облако м фанел", "phunnel", "20,5"))
    .toContainEqual(expect.objectContaining({ id: "oblako-basic-phunnel-m" }));
});

it("даёт выбрать и пересчитать состав сразу, даже когда сеть зависла", () => {
  delayedCatalog();
  const onAccept = vi.fn();
  const draft = [{ key: "one", grams: "60" }, { key: "two", grams: "40" }];
  const { unmount } = render(<StationBowl draft={draft} onAccept={onAccept} />);
  expect(screen.getByText("Найдено " + snapshot.length)).toBeVisible();
  expect(fetch).toHaveBeenCalledWith(bowlCatalogUrl, expect.objectContaining({
    credentials: "omit", redirect: "error", referrerPolicy: "no-referrer",
  }));
  expect(fetch.mock.calls[0][1].headers).toBeUndefined();
  write("Поиск чаши", "Облако м фанел");
  write("Форма чаши", "phunnel");
  write("Вместимость в граммах", "20,5");
  click(/Basic Phunnel M/);
  click("Пересчитать микс · 20,5 г");
  expect(onAccept).toHaveBeenCalledWith(expect.objectContaining({ id: "oblako-basic-phunnel-m" }), "20.5",
    [{ key: "one", grams: "12.3" }, { key: "two", grams: "8.2" }]);
  unmount();
  expect(fetch.mock.calls[0][1].signal.aborted).toBe(true);
});

it("новые модели появляются без сброса поиска, фильтров и фокуса", async () => {
  const update = delayedCatalog();
  render(<StationBowl />);
  write("Поиск чаши", "облако");
  write("Форма чаши", "phunnel");
  write("Вместимость в граммах", "13");
  const input = screen.getByLabelText("Поиск чаши");
  input.focus();
  await update([newer]);
  expect(screen.getByText("New")).toBeVisible();
  expect(input).toHaveFocus();
  expect(input).toHaveValue("облако");
  expect(screen.getByLabelText("Вместимость в граммах")).toHaveValue("13");
  expect(screen.getByLabelText("Форма чаши")).toHaveValue("phunnel");
});

it("обновление справочника не подменяет редактируемую норму", async () => {
  const update = delayedCatalog();
  const onAccept = vi.fn();
  render(<StationBowl onAccept={onAccept} />);
  click(/Basic Phunnel S/);
  const input = screen.getByLabelText("Вес на одну чашу");
  input.focus();
  write("Вес на одну чашу", "14,5");
  await update([{ ...snapshot[0], max: 13 }, newer]);
  expect(input).toHaveFocus();
  expect(input).toHaveValue("14,5");
  expect(onAccept).not.toHaveBeenCalled();
  click("Установить вес · 14,5 г");
  expect(onAccept).toHaveBeenCalledWith(expect.objectContaining({ id: "oblako-basic-phunnel-s", max: 15 }), "14.5", null);
});

it.each([[], [{ ...newer, min: 20 }], [newer, null]])("повреждённая выгрузка оставляет встроенный список %#", async (...rows) => {
  const update = delayedCatalog();
  render(<StationBowl />);
  await update(rows);
  expect(screen.getByText("Найдено " + snapshot.length)).toBeVisible();
  expect(screen.queryByText("New")).not.toBeInTheDocument();
});

it("не принимает ответ после тайм-аута, если транспорт проигнорировал отмену", async () => {
  vi.useFakeTimers();
  const update = delayedCatalog();
  render(<StationBowl />);
  await act(() => vi.advanceTimersByTimeAsync(6500));
  expect(fetch.mock.calls[0][1].signal.aborted).toBe(true);
  await update([newer]);
  expect(screen.queryByText("New")).not.toBeInTheDocument();
  click(/Basic Phunnel S/);
  expect(screen.getByLabelText("Вес на одну чашу")).toBeVisible();
});

it("после обрыва сети обновляет справочник по кнопке, сохраняя текст", async () => {
  vi.stubGlobal("fetch", vi.fn().mockRejectedValueOnce(new Error("offline")).mockResolvedValueOnce(success([newer])));
  render(<StationBowl />);
  write("Поиск чаши", "облако");
  await screen.findByText("Обновить каталог");
  expect(screen.getByText("Basic Phunnel S")).toBeVisible();
  click("Обновить каталог");
  expect(screen.getByText("Basic Phunnel S")).toBeVisible();
  await screen.findByText("New");
  expect(screen.getByLabelText("Поиск чаши")).toHaveValue("облако");
});

it.each(["станция", "микс"])("согласует копейки в предпросмотре с итогом после выбора веса · %s", mode => {
  delayedCatalog();
  const cost = { avgGram: 4.75, coal: 56, bowls: 7.5, supplies: 1, total: 124.35 };
  const draft = mode === "микс" ? [{ key: "a", label: "Лайм", grams: "12,6" }] : null;
  const shelf = { rows: [{ key: "a", name: "Лайм", hasPrice: true, startG: 0, perG: 4.75 }] };
  const { container } = render(<StationBowl preferred="12,6" cost={cost} draft={draft} shelf={shelf} />);
  click(/Basic Phunnel S/);
  write("Вес на одну чашу", "12,7");
  // 12.7 × 4.75 + 64.5 = 124.825. The current station shows 124.35.
  expect.soft(container.querySelector(".fc-preview b")).toHaveTextContent("124,83 ₽");
  expect(container.querySelector(".fc-preview small")).toHaveTextContent("+0,48 ₽ к текущей");
});
