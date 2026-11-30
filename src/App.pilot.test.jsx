// @vitest-environment jsdom
import React, { StrictMode } from "react";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import "@testing-library/jest-dom/vitest";
import App from "./App.jsx";
import { DEFAULTS } from "./calc.js";

const origin = "https://tbf-api-karen-djin.waw0.amvera.tech";
const first = "/food/activity/first-cost";
const interest = "/food/pilot/report-interest";
const account = 46001;
const other = 46002;
const profile = { consent: true, venue: "Проверочная станция", name: "Мастер", phone: "+79000000000" };

const telegram = vi.hoisted(() => {
  const mock = { ready: vi.fn(), expand: vi.fn() };
  window.Telegram = { WebApp: mock };
  return mock;
});

let requestCost;
let requestInterest;
let interestedAccounts;
const response = (result, ok = true) => ({ ok, json: async () => result });
const requests = (path, method) => fetch.mock.calls
  .filter(([url, options]) => url === origin + path && (!method || options.method === method));
const click = (name, scope = screen) => fireEvent.click(scope.getByRole("button", { name, exact: true }));
const change = (label, value, scope = screen) => fireEvent.change(scope.getByLabelText(label), { target: { value } });
const edit = (label, value) => {
  const field = screen.getByLabelText(label);
  fireEvent.change(field, { target: { value } });
  fireEvent.blur(field);
};
const verifyCost = value => expect(within(screen.getByText("Один кальян стоит").parentElement)
  .getByText(value, { exact: true })).toBeVisible();
const venues = () => within(screen.getByRole("dialog", { name: "Заведения" }));
const pilot = () => within(venues().getByRole("region", { name: "Общий отчёт по точкам" }));

function launch(id = account, start = "") {
  const user = { id, first_name: "Тест" };
  telegram.initDataUnsafe = { user, ...(start && { start_param: start }) };
  telegram.initData = new URLSearchParams({
    user: JSON.stringify(user), auth_date: "1796000000", hash: "a".repeat(64),
    ...(start && { start_param: start }),
  }).toString();
}

function saveStation(id = account, data = {}) {
  const key = id ? `foodcost:station:v3:${id}` : "foodcost:station:v3";
  const station = { ...DEFAULTS, profile: { ...profile, tgId: id }, ...data };
  localStorage.setItem(key, JSON.stringify(id ? { data: station, dirty: false, base: null, known: false } : station));
}

async function boot() {
  const app = render(<StrictMode><App /></StrictMode>);
  await screen.findByRole("button", { name: "Профиль" });
  return app;
}

function openVenues() {
  click("Профиль");
  click("Заведения", within(screen.getByRole("dialog", { name: "Профиль" })));
}

beforeEach(() => {
  localStorage.clear();
  window.history.replaceState(null, "", "/");
  launch();
  interestedAccounts = new Set();
  requestCost = () => response({ ok: true });
  requestInterest = (id, options) => {
    if (options.method === "POST") {
      if (JSON.parse(options.body).interested) interestedAccounts.add(id);
      else interestedAccounts.delete(id);
    }
    return response({ interested: interestedAccounts.has(id) });
  };
  vi.spyOn(window, "scrollTo").mockImplementation(() => {});
  vi.stubGlobal("fetch", vi.fn(async (url, options) => {
    const id = JSON.parse(new URLSearchParams(options.headers["X-Telegram-Init-Data"]).get("user")).id;
    const path = new URL(url).pathname;
    if (path === first) return await requestCost();
    if (path === interest) return await requestInterest(id, options);
    if (path === "/food/activity") return response({ ok: true });
    throw new Error(`Unexpected Food Cost request: ${path}`);
  }));
});

afterEach(() => {
  cleanup();
  window.history.replaceState(null, "", "/");
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it.each([
  ["/?startapp=pilot", ""],
  ["/", "pilot"],
])("показывает прежнее обучение при запуске %s с параметром Telegram %s", async (url, start) => {
  launch(account, start);
  window.history.replaceState(null, "", url);
  render(<App />);
  const begin = await screen.findByRole("button", { name: "Начать считать" });
  change("Заведение", profile.venue);
  change("Как вас зовут", profile.name);
  change("Телефон", profile.phone);
  fireEvent.click(screen.getByText(/Согласен передать заведение/));
  fireEvent.click(begin);

  const guide = within(screen.getByRole("region", { name: "Знакомство с Food Cost" }));
  expect(guide.getByRole("heading", { name: "Первое знакомство" })).toBeVisible();
  click("Попробовать расчёт", guide);
  change(/^Закладка в примере/, "20", guide);
  expect(guide.getByText("224,5 ₽")).toBeVisible();
  click("Позже", guide);
  click("3 Расчёт");
  expect(requests(first)).toHaveLength(0);
});

it("открывает рабочую ссылку даже при запуске из пилота", async () => {
  launch(account, "pilot");
  saveStation(account, { manualGram: "13" });
  window.history.replaceState(null, "", "/?startapp=pilot#foodcost-mix");
  await boot();
  expect(screen.getByRole("region", { name: "Себестоимость микса" })).toHaveFocus();
  expect(requests(first)).toHaveLength(0);
});

it("учитывает изменение рабочей себестоимости ровно один раз на устройстве", async () => {
  saveStation();
  await boot();
  click("3 Расчёт");
  click("Понятно");
  change(/Продаём за/, "1100");
  change(/Целевой food cost/, "32");
  edit(/Сколько стоит грамм/, "8,00");
  edit(/Сколько стоит грамм/, "");
  change(/Кладу в чашу/, "2");
  edit(/Кладу в чашу/, "24");
  edit(/Сколько стоит грамм/, "8");
  expect(requests(first)).toHaveLength(0);

  change(/Сколько стоит грамм/, "13");
  expect(requests(first)).toHaveLength(0);
  edit(/Сколько стоит грамм/, "13,0");
  await waitFor(() => expect(requests(first)).toHaveLength(1));
  const [, options] = requests(first)[0];
  expect(options).toMatchObject({
    method: "POST", headers: { "X-Telegram-Init-Data": telegram.initData }, credentials: "omit",
  });
  expect(options.body).toBeUndefined();
  verifyCost("376,5 ₽");
  edit(/Сколько стоит грамм/, "14");
  cleanup();
  await boot();
  edit(/Сколько стоит грамм/, "15");
  expect(requests(first)).toHaveLength(1);
});

it("считает оценённую полку только при переходе к рабочему расчёту", async () => {
  saveStation(account, { gramSource: "auto", arrivals: [{ id: "row", name: "Мята", grams: "250", price: "2000" }] });
  await boot();
  click("2 Остатки");
  expect(requests(first)).toHaveLength(0);
  click("Далее: проверить расчёт");
  await waitFor(() => expect(requests(first)).toHaveLength(1));
});

it("не считает предварительную цену при недостающей оценке остатка", async () => {
  saveStation(account, {
    gramSource: "auto", arrivals: [{ id: "row", name: "Мята", grams: "250", price: "2000" }],
    inv: { Мята: { start: "25", end: "" } },
  });
  await boot();
  click("3 Расчёт");
  expect(screen.getByText(/Расчёт предварительный/)).toBeVisible();
  expect(requests(first)).toHaveLength(0);
});

it("не считает калькуляцию с временной ценой при выбранном расчёте с полки", async () => {
  saveStation(account, { gramSource: "auto" });
  await boot();
  edit(/Кладу в чашу/, "20");
  expect(screen.getByText(/Пока берём ручную цену/)).toBeVisible();
  expect(requests(first)).toHaveLength(0);
});

it("считает микс после указания граммов для аромата с ценой", async () => {
  saveStation(account, { arrivals: [{ id: "mint", name: "Мята", grams: "250", price: "3250" }] });
  await boot();
  click("Себестоимость микса");
  click("Добавить Мята");
  expect(requests(first)).toHaveLength(0);
  change(/^Мята/, "20", within(screen.getByRole("region", { name: "Себестоимость микса" })));
  await waitFor(() => expect(requests(first)).toHaveLength(1));
  expect(screen.getByText("Один такой кальян")).toBeVisible();
});

it("досылает событие после сбоя только в аккаунте, который посчитал себестоимость", async () => {
  requestCost = () => response({ error: "temporarily unavailable" }, false);
  saveStation();
  saveStation(other, { profile: { ...profile, tgId: other, venue: "Другая станция" } });
  const app = await boot();
  const firstLaunch = telegram.initData;
  edit(/Сколько стоит грамм/, "10");
  await waitFor(() => expect(requests(first)).toHaveLength(1));
  verifyCost("304,5 ₽");

  launch(other);
  app.rerender(<StrictMode><App /></StrictMode>);
  await screen.findByRole("button", { name: "Профиль" });
  expect(screen.getByLabelText(/Сколько стоит грамм/)).toHaveValue("8");
  window.dispatchEvent(new Event("online"));
  expect(requests(first)).toHaveLength(1);

  requestCost = () => response({ ok: true });
  launch();
  app.rerender(<StrictMode><App /></StrictMode>);
  await screen.findByRole("button", { name: "Профиль" });
  await waitFor(() => expect(requests(first)).toHaveLength(2));
  expect(requests(first)[1][1].headers["X-Telegram-Init-Data"]).toBe(firstLaunch);
});

it("повторяет отправку при восстановлении сети, пока сервер не подтвердил событие", async () => {
  requestCost = () => response({ ok: false });
  saveStation();
  await boot();
  await act(async () => edit(/Сколько стоит грамм/, "12"));
  expect(requests(first)).toHaveLength(1);

  requestCost = () => response({ ok: true });
  await act(async () => window.dispatchEvent(new Event("online")));
  expect(requests(first)).toHaveLength(2);
  await act(async () => window.dispatchEvent(new Event("online")));
  expect(requests(first)).toHaveLength(2);
});

it("не отправляет первый расчёт при несовпадении профиля Telegram с подписанной учёткой", async () => {
  telegram.initDataUnsafe.user = { id: other, first_name: "Другой" };
  saveStation(other);
  await boot();
  edit(/Сколько стоит грамм/, "13");
  expect(requests(first)).toHaveLength(0);
});

it("в браузере сохраняет расчёт и обходится без запросов пилота", async () => {
  telegram.initData = "";
  saveStation(null);
  await boot();
  edit(/Сколько стоит грамм/, "13");
  openVenues();
  expect(pilot().getByText(/в Food Cost в Telegram/)).toBeVisible();
  expect(pilot().queryByRole("button")).not.toBeInTheDocument();
  expect(fetch).not.toHaveBeenCalled();
});

it("принимает заявку добровольно и даёт отозвать её после нового входа", async () => {
  saveStation();
  await boot();
  expect(requests(interest)).toHaveLength(0);
  openVenues();
  await pilot().findByRole("button", { name: "Подать заявку на тест" });
  expect(requests(interest, "GET")).toHaveLength(1);
  expect(requests(interest, "POST")).toHaveLength(0);

  click("Подать заявку на тест", pilot());
  expect(await pilot().findByText("Заявка на тест принята.")).toBeVisible();
  expect(JSON.parse(requests(interest, "POST")[0][1].body)).toEqual({ interested: true });
  expect(requests(interest, "POST")[0][1].headers["X-Telegram-Init-Data"]).toBe(telegram.initData);

  cleanup();
  await boot();
  openVenues();
  expect(await pilot().findByText("Заявка на тест принята.")).toBeVisible();
  click("Отозвать заявку", pilot());
  await pilot().findByRole("button", { name: "Подать заявку на тест" });
  expect(pilot().queryByText("Заявка на тест принята.")).not.toBeInTheDocument();
  expect(JSON.parse(requests(interest, "POST")[1][1].body)).toEqual({ interested: false });
});

it("сохраняет ожидающую заявку при закрытии списка заведений", async () => {
  const finish = vi.fn();
  const normalInterest = requestInterest;
  requestInterest = (id, options) => options.method === "GET" ? normalInterest(id, options)
    : new Promise(resolve => finish.mockImplementation(() => resolve(normalInterest(id, options))));
  saveStation();
  await boot();
  openVenues();
  await pilot().findByRole("button", { name: "Подать заявку на тест" });
  click("Подать заявку на тест", pilot());
  click("Готово", venues());
  openVenues();
  expect(pilot().getByRole("button", { name: "Подать заявку на тест" })).toBeDisabled();
  await act(async () => finish());
  expect(await pilot().findByText("Заявка на тест принята.")).toBeVisible();
  expect(requests(interest, "POST")).toHaveLength(1);
});

it("изолирует заявки при смене аккаунта во время ответа", async () => {
  const finish = vi.fn();
  const normalInterest = requestInterest;
  requestInterest = (id, options) => options.method === "GET" ? normalInterest(id, options)
    : new Promise(resolve => finish.mockImplementation(() => resolve(normalInterest(id, options))));
  saveStation();
  saveStation(other);
  const app = await boot();
  openVenues();
  await pilot().findByRole("button", { name: "Подать заявку на тест" });
  click("Подать заявку на тест", pilot());

  launch(other);
  app.rerender(<StrictMode><App /></StrictMode>);
  await screen.findByRole("button", { name: "Профиль" });
  openVenues();
  await pilot().findByRole("button", { name: "Подать заявку на тест" });
  await act(async () => finish());
  expect(pilot().getByRole("button", { name: "Подать заявку на тест" })).toBeEnabled();
  expect(pilot().queryByText("Заявка на тест принята.")).not.toBeInTheDocument();
});
