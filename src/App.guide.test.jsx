// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import App from "./App.jsx";
import { DEFAULTS } from "./calc.js";

const stationKey = "foodcost:station:v3";
const profile = { consent: true, venue: "Проверочный зал", name: "Мастер", phone: "+79000000000" };
const guide = () => screen.getByRole("region", { name: "Знакомство с Food Cost" });
const help = () => screen.getByRole("button", { name: "Знакомство с Food Cost" });
const click = (name, area = screen) => fireEvent.click(area.getByRole("button", { name }));
const activeTab = (name) => expect(screen.getByRole("button", { name })).toHaveAttribute("aria-current", "step");

beforeEach(() => {
  localStorage.clear();
  window.history.replaceState(null, "", "/");
  vi.spyOn(window, "scrollTo").mockImplementation(() => {});
  vi.stubGlobal("fetch", vi.fn());
});

afterEach(() => {
  cleanup();
  window.history.replaceState(null, "", "/");
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

async function openStation() {
  render(<App />);
  await screen.findByRole("button", { name: "Профиль" });
}

async function register() {
  render(<App />);
  const start = await screen.findByRole("button", { name: "Начать считать" });
  fireEvent.change(screen.getByLabelText("Заведение"), { target: { value: profile.venue } });
  fireEvent.change(screen.getByLabelText("Как вас зовут"), { target: { value: profile.name } });
  fireEvent.change(screen.getByLabelText("Телефон"), { target: { value: profile.phone } });
  fireEvent.click(screen.getByText(/Согласен передать заведение/));
  fireEvent.click(start);
  await screen.findByRole("button", { name: "Профиль" });
}

it("предлагает новому пользователю безопасный пример и весь маршрут по рабочим разделам", async () => {
  await register();
  const storedStation = localStorage.getItem(stationKey);
  expect(storedStation).not.toBeNull();
  expect(within(guide()).getByRole("heading", { name: "Первое знакомство" })).toBeVisible();
  click("Попробовать расчёт", within(guide()));
  fireEvent.change(within(guide()).getByLabelText(/^Закладка в примере/), { target: { value: "20" } });
  expect(within(guide()).getByText("224,5 ₽")).toBeVisible();

  click("Начать знакомство", within(guide()));
  activeTab("1 Приход");
  click("К загрузке накладной", within(guide()));
  expect(screen.getByRole("region", { name: "Загрузить накладную файлом" })).toHaveFocus();
  click("К ручному приходу", within(guide()));
  expect(screen.getByRole("region", { name: "Или впишите руками · партия" })).toHaveFocus();

  click("Следующий шаг", within(guide()));
  activeTab("2 Остатки");
  click("К начальным остаткам", within(guide()));
  expect(screen.getByRole("region", { name: "Начальные остатки" })).toHaveFocus();

  click("Следующий шаг", within(guide()));
  click("К замерам для закупки", within(guide()));
  expect(screen.getByRole("region", { name: "Остатки по ароматам" })).toHaveFocus();
  click("К вводу поставщика", within(guide()));
  activeTab("1 Приход");
  expect(screen.getByRole("region", { name: "Или впишите руками · партия" })).toHaveFocus();

  click("Следующий шаг", within(guide()));
  activeTab("3 Расчёт");
  click("К цели по себестоимости", within(guide()));
  expect(screen.getByRole("region", { name: "Цель по себестоимости" })).toHaveFocus();

  click("Следующий шаг", within(guide()));
  click("К расчёту микса", within(guide()));
  expect(screen.getByRole("region", { name: "Себестоимость микса" })).toHaveFocus();
  expect(screen.getByRole("button", { name: "Себестоимость микса" })).toBeEnabled();

  click("Следующий шаг", within(guide()));
  activeTab("4 Отчёт");
  click("К отчёту", within(guide()));
  expect(screen.getByRole("region", { name: "Текст для управляющего" })).toHaveFocus();
  click("К динамике по периодам", within(guide()));
  expect(screen.getByRole("region", { name: "Динамика по периодам" })).toHaveFocus();

  click("Следующий шаг", within(guide()));
  click("К списку заведений", within(guide()));
  expect(screen.getByRole("dialog", { name: "Заведения" })).toBeVisible();
  click("Готово", within(screen.getByRole("dialog")));
  click("К копиям расчётов", within(guide()));
  expect(within(screen.getByRole("dialog", { name: "Профиль" })).getByRole("button", { name: "Скачать копию расчётов" })).toBeVisible();
  click("Готово", within(screen.getByRole("dialog")));
  click("Завершить знакомство", within(guide()));
  expect(screen.queryByRole("region", { name: "Знакомство с Food Cost" })).toBeNull();
  expect(help()).toHaveFocus();
  expect(localStorage.getItem(stationKey)).toBe(storedStation);
  expect(fetch).not.toHaveBeenCalled();
  expect(document.querySelector('script[src*="adsgram"]')).toBeNull();

  cleanup();
  await openStation();
  expect(screen.queryByRole("region", { name: "Знакомство с Food Cost" })).toBeNull();
  fireEvent.click(help());
  expect(within(guide()).getByRole("heading", { name: "Первое знакомство" })).toBeVisible();
});

it("позволяет отложить знакомство и продолжить с того же шага после перезагрузки", async () => {
  await register();
  click("Позже", within(guide()));
  cleanup();
  await openStation();
  expect(screen.queryByRole("region", { name: "Знакомство с Food Cost" })).toBeNull();
  fireEvent.click(help());
  click("Начать знакомство", within(guide()));
  click("Следующий шаг", within(guide()));
  cleanup();
  await openStation();
  activeTab("2 Остатки");
  expect(within(guide()).getByRole("heading", { name: "Заведите и пересчитайте полку" })).toBeVisible();
  click("Свернуть", within(guide()));

  cleanup();
  await openStation();
  expect(screen.queryByRole("region", { name: "Знакомство с Food Cost" })).toBeNull();
  fireEvent.click(help());
  expect(within(guide()).getByRole("heading", { name: "Заведите и пересчитайте полку" })).toBeVisible();
  activeTab("2 Остатки");
  click("Назад", within(guide()));
  activeTab("1 Приход");
});

it("оставляет существующему профилю обычный вход и знакомство в профиле по запросу", async () => {
  const station = JSON.stringify({
    ...DEFAULTS, profile, seenDemo: true, manualGram: "12", price: "2000",
    arrivals: [{ id: "purchase", name: "Mint", grams: "250", price: "1800", packG: "50",
      supplier: "Поставщик", purchaseDate: "2026-11-28" }],
    inv: { Mint: { start: "0", end: "100" } },
    menuRecipes: [{ id: "recipe", name: "Мята", price: "1400", parts: [{ key: "Mint", label: "Mint", grams: "20" }] }],
  });
  localStorage.setItem(stationKey, station);
  await openStation();
  expect(screen.queryByRole("region", { name: "Знакомство с Food Cost" })).toBeNull();
  click("Профиль");
  click("Как пользоваться Food Cost", within(screen.getByRole("dialog", { name: "Профиль" })));
  expect(within(guide()).getByRole("heading", { name: "Первое знакомство" })).toHaveFocus();
  expect(screen.queryByRole("dialog")).toBeNull();
  click("Начать знакомство", within(guide()));
  click("Следующий шаг", within(guide()));
  click("Следующий шаг", within(guide()));
  click("К плану закупки", within(guide()));
  expect(screen.getByRole("region", { name: "Что заказать" })).toHaveFocus();
  click("К ценам поставщиков", within(guide()));
  expect(screen.getByRole("region", { name: "Цены поставщиков" })).toHaveFocus();
  click("Следующий шаг", within(guide()));
  click("Следующий шаг", within(guide()));
  click("К меню чаш", within(guide()));
  expect(screen.getByRole("region", { name: "Меню чаш" })).toHaveFocus();
  click("Следующий шаг", within(guide()));
  click("К закрытию периода", within(guide()));
  expect(screen.getByRole("region", { name: "Закрытие периода" })).toHaveFocus();
  expect(localStorage.getItem(stationKey)).toBe(station);
  expect(fetch).not.toHaveBeenCalled();
});

it.each([
  ["/#foodcost-report", "4 Отчёт", "Текст для управляющего"],
  ["/#foodcost-mix", "3 Расчёт", "Себестоимость микса"],
  ["/#foodcost-sales-plan", "3 Расчёт", "План продаж"],
])("при открытии %s сразу показывает целевой раздел", async (path, tab, section) => {
  await register();
  click("Начать знакомство", within(guide()));
  cleanup();
  window.history.replaceState(null, "", path);
  await openStation();
  activeTab(tab);
  expect(screen.getByRole("region", { name: section })).toHaveFocus();
  expect(screen.queryByRole("region", { name: "Знакомство с Food Cost" })).toBeNull();
  expect(help()).toBeEnabled();
});

it("возвращает к плану продаж по ссылке в открытом приложении", async () => {
  await register();
  click("Начать знакомство", within(guide()));
  activeTab("1 Приход");
  window.location.hash = "foodcost-sales-plan";
  await waitFor(() => activeTab("3 Расчёт"));
  expect(screen.getByRole("region", { name: "План продаж" })).toHaveFocus();
  expect(screen.queryByRole("region", { name: "Знакомство с Food Cost" })).toBeNull();
  expect(fetch).not.toHaveBeenCalled();
});

it("оставляет первый экран доступным при запуске Telegram с параметром", async () => {
  window.history.replaceState(null, "", "/?tgWebAppStartParam=some_feature");
  await register();
  activeTab("1 Приход");
  expect(screen.queryByRole("region", { name: "Знакомство с Food Cost" })).toBeNull();
  fireEvent.click(help());
  expect(within(guide()).getByRole("heading", { name: "Первое знакомство" })).toBeVisible();
});
