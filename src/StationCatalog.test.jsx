// @vitest-environment jsdom
import { stubFoodFetch } from "./food-fetch.fixture.js";
import React from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import "@testing-library/jest-dom/vitest";
import { AromaFinder } from "./StationCatalog.jsx";
import StationBowl from "./StationBowl.jsx";
import { readFlavorPage } from "./station-catalog.js";

const signed = { initDataUnsafe: { user: { id: 21 } }, initData: new URLSearchParams({
  user: JSON.stringify({ id: 21 }), hash: "a".repeat(64), auth_date: "1780000000",
}).toString() };
const position = {
  brand: "darkside", brand_name: "DARKSIDE", line: "Core", flavor: "Cosmo Flower",
  url: "https://htreviews.org/tobaccos/darkside/core/cosmo-flower",
};
const result = { offset: 0, total: 1, items: [position] };
const model = { id: "oblako-basic-phunnel-m", brand: "Oblako", model: "Basic Phunnel M",
  min: 18, max: 23, shape: "phunnel" };
const success = json => ({ ok: true, json: async () => json });
const click = name => fireEvent.click(screen.getByRole("button", { name }));
const write = (label, value) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const open = (props = {}) => render(<AromaFinder telegram={signed} shelf={{ rows: [] }}
  PurchaseSource={() => null} onPurchase={vi.fn()} {...props} />);
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

it("вне приложения и при несовпадении аккаунта не отправляет поиск", () => {
  vi.stubGlobal("fetch", vi.fn());
  for (const telegram of [null, { ...signed, initDataUnsafe: { user: { id: 22 } } }]) {
    const { unmount } = open({ telegram });
    expect(screen.getByText(/доступен в Telegram/)).toBeVisible();
    expect(screen.queryByRole("searchbox")).toBeNull();
    unmount();
  }
  expect(fetch).not.toHaveBeenCalled();
});

it("отменяет предыдущий запрос при смене текста, не отправляет короткий", async () => {
  const requests = stubFoodFetch(vi.fn().mockImplementationOnce(() => new Promise(() => {}))
    .mockResolvedValueOnce(success(result)));
  open();
  write("Поиск по Миксологу", "а");
  expect(fetch).not.toHaveBeenCalled();
  write("Поиск по Миксологу", "Малина");
  await waitFor(() => expect(requests).toHaveBeenCalledTimes(1));
  write("Поиск по Миксологу", "Космо");
  expect(requests.mock.calls[0][1].signal.aborted).toBe(true);
  await screen.findByText("Cosmo Flower");
  click("Очистить поиск");
  expect(screen.queryByText("Cosmo Flower")).toBeNull();
});

it("не списывает вторую поставку для позиции с полки", async () => {
  stubFoodFetch(async () => success(result));
  const pick = vi.fn(), purchase = vi.fn();
  const product = readFlavorPage(result, 0).items[0];
  open({ shelf: { rows: [product] }, onPick: pick, onPurchase: purchase });
  write("Поиск по Миксологу", "Космо");
  await screen.findByText("Cosmo Flower");
  click(/На полке/);
  expect(pick).toHaveBeenCalledWith(product);
  expect(purchase).not.toHaveBeenCalled();
});

it("не разрешает повторно добавить тот же аромат в состав", async () => {
  stubFoodFetch(async () => success(result));
  const rows = readFlavorPage(result, 0).items;
  open({ shelf: { rows }, selected: rows, onPick: vi.fn() });
  write("Поиск по Миксологу", "Космо");
  expect(await screen.findByRole("button", { name: /В миксе/ })).toBeDisabled();
});

it("сохраняет только введённую сумму, не подставляет цену чужой линейки", async () => {
  stubFoodFetch(async () => success(result));
  const onPurchase = vi.fn();
  open({ initial: { packG: "100", packPrice: "300", brand: "Darkside · Base" }, onPurchase });
  write("Поиск по Миксологу", "Космо");
  await screen.findByText("Cosmo Flower");
  click(/Cosmo Flower/);
  expect(screen.getByLabelText("Цена, ₽")).toHaveValue("");
  write("Цена, ₽", "600");
  write("Пачек", "0");
  expect(screen.getByRole("button", { name: "Добавить в приход" })).toBeDisabled();
  write("Пачек", "2");
  expect(screen.getByText("6,00 ₽/г")).toBeVisible();
  click("Добавить в приход");
  expect(onPurchase).toHaveBeenCalledWith(expect.objectContaining({
    name: "Cosmo Flower", brand: "Darkside · Core", packG: "100", packPrice: "600", packs: "2",
  }));
});

it("ошибка сети оставляет выбор вручную и повторный поиск", async () => {
  stubFoodFetch(vi.fn().mockRejectedValueOnce(new Error("offline")).mockResolvedValueOnce(success(result)));
  open();
  write("Поиск по Миксологу", "Космо");
  await screen.findByText(/Не удалось загрузить ароматы/);
  click("Повторить поиск");
  await screen.findByText("Cosmo Flower");
});

it.each(["аромат", "чаша"])("первый ввод остаётся в поле до следующего кадра, %s", async kind => {
  const frames = [];
  if (kind === "аромат") {
    stubFoodFetch(async () => success(result));
    open({ initial: { packG: "250" } });
    write("Поиск по Миксологу", "Космо");
    await screen.findByText("Cosmo Flower");
  } else {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(success([model])));
    render(<StationBowl preferred="20" onAccept={vi.fn()} />);
    await screen.findByText("Basic Phunnel M");
  }
  vi.stubGlobal("requestAnimationFrame", fn => frames.push(fn));
  click(kind === "аромат" ? /Cosmo Flower/ : /Basic Phunnel M/);
  const label = kind === "аромат" ? "В пачке, г" : "Вес на одну чашу";
  const input = screen.getByLabelText(label);
  input.focus();
  write(label, "20,5");
  for (const fn of frames.splice(0)) fn(16);
  expect(input).toHaveFocus();
  expect(input).toHaveValue("20,5");
});

it("обновляет вес только после подтверждения выбранной модели", async () => {
  const onAccept = vi.fn();
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(success([model])));
  render(<StationBowl preferred="19" onAccept={onAccept} />);
  await screen.findByText("Basic Phunnel M");
  click(/Basic Phunnel M/);
  expect(screen.getByLabelText("Вес на одну чашу")).toHaveValue("19");
  write("Вес на одну чашу", "24");
  expect(screen.getByRole("button", { name: /Установить вес/ })).toBeDisabled();
  write("Вес на одну чашу", "20,5");
  click("Увеличить вес на 0,1 г");
  expect(onAccept).not.toHaveBeenCalled();
  click(/Установить вес · 20,6 г/);
  expect(onAccept).toHaveBeenCalledWith(model, "20.6", null);
});

it("восстанавливает поиск после разрыва без второго нажатия и сохраняет текст", async () => {
  const requests = stubFoodFetch(vi.fn().mockRejectedValueOnce(new TypeError("disconnected"))
    .mockResolvedValueOnce(success(result)));
  open();
  write("Поиск по Миксологу", "Космо");
  await screen.findByText("Cosmo Flower");
  expect(screen.getByLabelText("Поиск по Миксологу")).toHaveValue("Космо");
  expect(screen.queryByText(/Не удалось загрузить ароматы/)).toBeNull();
  expect(requests).toHaveBeenCalledTimes(2);
  const [first, second] = requests.mock.calls.map(([url]) => new URL(url));
  expect(first.origin).not.toBe(second.origin);
  expect(second.search).toBe(first.search);
  expect(requests.mock.calls.every(([, options]) => options.method === "GET")).toBe(true);
});
