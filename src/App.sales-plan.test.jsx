// @vitest-environment jsdom
import { foodRequests as requests, stubFoodFetch } from "./food-fetch.fixture.js";
import { PRODUCTION_ORIGIN, RESERVE_ORIGIN } from "./tbf-route.js";
import React, { StrictMode } from "react";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import "@testing-library/jest-dom/vitest";
import App from "./App.jsx";
import { apiOrigin as origin } from "./food-api.js";
import { DEFAULTS } from "./calc.js";

const { telegram, initData } = vi.hoisted(() => {
  const user = { id: 606060, first_name: "Проверка" };
  const raw = new URLSearchParams({ auth_date: "1796000000", hash: "b".repeat(64), user: JSON.stringify(user) }).toString();
  const telegram = { initData: raw, initDataUnsafe: { user }, ready: vi.fn(), expand: vi.fn() };
  window.Telegram = { WebApp: telegram };
  return { telegram, initData: raw };
});

const key = "foodcost:station:v3";
const sdk = 'script[src="https://sad.adsgram.ai/js/sad.min.js"]';
const profile = { consent: true, venue: "Проверочная станция", name: "Мастер", phone: "+79000000000" };
const fixture = { ...DEFAULTS, profile, seenDemo: true, price: "900" };
const ready = { available: true, blockId: "45678", status: "ready", attemptId: null, browserDone: false, expiresAt: null, passUntil: null };
const pending = (attemptId, browserDone = false) => ({ ...ready, attemptId, browserDone,
  status: "pending", expiresAt: new Date(Date.now() + 60_000).toISOString() });
const plan = () => within(screen.getByRole("region", { name: "План продаж" }));
const button = (name) => plan().getByRole("button", { name, exact: true });
const click = name => fireEvent.click(button(name));
const openPlan = () => click("Открыть план продаж");

let status;
let start;
let finish;

beforeEach(() => {
  localStorage.clear();
  telegram.initData = initData;
  status = () => ready;
  start = attemptId => pending(attemptId);
  finish = attemptId => pending(attemptId, true);
  stubFoodFetch(async (url, options) => {
    const path = new URL(url).pathname;
    if (path === "/food/activity") return { ok: true, json: async () => ({ ok: true }) };
    if (path === "/food/adsgram/status") return { ok: true, json: status };
    const { attemptId } = JSON.parse(options.body);
    const result = await (path === "/food/adsgram/start" ? start : finish)(attemptId);
    return { ok: true, json: async () => result };
  });
  vi.spyOn(window, "scrollTo").mockImplementation(() => {});
});

afterEach(() => {
  cleanup();
  localStorage.clear();
  delete window.Adsgram;
  document.querySelector(sdk)?.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

async function boot(signed = true) {
  const storageKey = signed ? `${key}:606060` : key;
  if (!signed) telegram.initData = "";
  localStorage.setItem(storageKey, JSON.stringify(signed
    ? { data: fixture, dirty: false, base: null, known: false } : fixture));
  render(<StrictMode><App /></StrictMode>);
  await screen.findByRole("button", { name: "Профиль" });
  return storageKey;
}

it("в браузере открывает пояснение без SDK и запросов к API", async () => {
  await boot(false);
  openPlan();
  expect(plan().getByText(/Откройте Food Cost в Telegram/)).toBeVisible();
  expect(screen.getByRole("button", { name: "3 Расчёт" })).toBeEnabled();
  expect(document.querySelector(sdk)).toBeNull();
  expect(fetch).not.toHaveBeenCalled();
});

it("регистрирует подписанный запуск один раз и открывает сценарий только по серверному подтверждению", async () => {
  const storageKey = await boot();
  const station = localStorage.getItem(storageKey);
  expect(requests("/food/activity")).toHaveLength(1);
  expect(requests("/food/activity")[0][1]).toMatchObject({ method: "POST", headers: { "X-Telegram-Init-Data": initData } });
  expect(requests("/food/activity")[0][1].body).toBeUndefined();
  expect(requests("/food/adsgram/status")).toHaveLength(0);

  let completeView;
  const show = vi.fn(() => new Promise(resolve => { completeView = resolve; }));
  const sdkInit = vi.fn(() => ({ show }));
  window.Adsgram = { init: sdkInit };
  let startedId;
  start = attemptId => { startedId = attemptId; return pending(attemptId); };
  let finishCount = 0;
  finish = attemptId => {
    if (++finishCount === 1) throw new Error("connection lost");
    status = () => ({ ...pending(attemptId, true), status: "confirmed", passUntil: new Date(Date.now() + 90_000).toISOString() });
    return pending(attemptId, true);
  };

  openPlan();
  const watch = await plan().findByRole("button", { name: "Посмотреть рекламу и открыть" });
  fireEvent.click(watch);
  fireEvent.click(watch);
  await waitFor(() => expect(show).toHaveBeenCalledTimes(1));
  expect(startedId).toMatch(/^[A-Za-z0-9_-]{32}$/u);
  expect(sdkInit).toHaveBeenCalledTimes(1);
  expect(sdkInit).toHaveBeenCalledWith({ blockId: "45678" });
  expect(requests("/food/adsgram/start")).toHaveLength(1);
  expect(requests("/food/adsgram/finish")).toHaveLength(0);
  expect(plan().queryByLabelText("Кальянов за смену")).not.toBeInTheDocument();

  await act(async () => completeView({ done: true, error: false }));
  expect(plan().queryByLabelText("Кальянов за смену")).not.toBeInTheDocument();
  const quantity = await plan().findByLabelText("Кальянов за смену", {}, { timeout: 4000 });
  const finishCalls = requests("/food/adsgram/finish");
  expect(finishCalls).toHaveLength(2);
  if (origin === PRODUCTION_ORIGIN) {
    expect(new Set(finishCalls.map(([url]) => new URL(url).origin))).toEqual(new Set([origin, RESERVE_ORIGIN]));
  }
  for (const [, options] of finishCalls) expect(JSON.parse(options.body)).toEqual({ attemptId: startedId });

  fireEvent.change(quantity, { target: { value: "10" } });
  fireEvent.change(plan().getByLabelText("Цена в сценарии, ₽"), { target: { value: "1000" } });
  fireEvent.change(plan().getByLabelText("Прочие расходы смены, ₽"), { target: { value: "500" } });
  const comparable = plan().getByRole("table", { name: "Сравнение цен за смену" });
  expect(within(comparable).getByText(/5.935 ₽/u)).toBeVisible();
  expect(within(comparable).getByText(/6.935 ₽/u)).toBeVisible();
  expect(localStorage.getItem(storageKey)).toEqual(station);
});

it("при наличии другой незавершённой попытки предлагает проверить статус без второго показа", async () => {
  await boot();
  const sdkInit = vi.fn();
  window.Adsgram = { init: sdkInit };
  const incumbent = "a".repeat(32);
  start = () => pending(incumbent);
  status = () => requests("/food/adsgram/start").length ? pending(incumbent) : ready;
  openPlan();
  fireEvent.click(await plan().findByRole("button", { name: "Посмотреть рекламу и открыть" }));
  fireEvent.click(await plan().findByRole("button", { name: "Проверить подтверждение" }));
  expect(sdkInit).not.toHaveBeenCalled();
  expect(requests("/food/adsgram/start")).toHaveLength(1);
  expect(requests("/food/adsgram/finish")).toHaveLength(0);
});

it("после тихого периода разрешает новую попытку при ответе expired без retryAt", async () => {
  await boot();
  const previous = { ...pending("a".repeat(32)), status: "expired", expiresAt: new Date(Date.now() - 1000).toISOString() };
  status = () => ({ ...previous, retryAt: new Date(Date.now() + 90_000).toISOString() });
  const show = vi.fn(async () => ({ done: false, error: false }));
  window.Adsgram = { init: () => ({ show }) };
  openPlan();
  await plan().findByText(/Повторный просмотр будет доступен после/);
  expect(plan().queryByRole("button", { name: "Посмотреть рекламу и открыть" })).toBeNull();
  status = () => ({ ...previous, retryAt: null });
  click("Проверить доступность");
  fireEvent.click(await plan().findByRole("button", { name: "Посмотреть рекламу и открыть" }, { timeout: 700 }));
  await waitFor(() => expect(show).toHaveBeenCalledTimes(1));
  expect(requests("/food/adsgram/finish")).toHaveLength(0);
});

it("при недоступном скрипте AdsGram позволяет повторить загрузку без брони незапущенного показа", async () => {
  await boot();
  openPlan();
  fireEvent.click(await plan().findByRole("button", { name: "Посмотреть рекламу и открыть" }));
  await waitFor(() => expect(document.querySelector(sdk)).not.toBeNull());
  fireEvent.error(document.querySelector(sdk));
  expect(await plan().findByText("Реклама сейчас недоступна.")).toBeVisible();
  expect(document.querySelector(sdk)).toBeNull();
  expect(requests("/food/adsgram/start")).toHaveLength(0);

  const show = vi.fn(async () => ({ done: false, error: false }));
  window.Adsgram = { init: () => ({ show }) };
  click("Посмотреть рекламу и открыть");
  await waitFor(() => expect(show).toHaveBeenCalledTimes(1));
  expect(requests("/food/adsgram/start")).toHaveLength(1);
});

it("при потере ответа бронирования повторяет тот же ID и показывает только один ролик", async () => {
  await boot();
  const startIds = [];
  start = attemptId => {
    startIds.push(attemptId);
    if (startIds.length === 1) throw new Error("Резерв создан, ответ потерян");
    return pending(startIds[0]);
  };
  const show = vi.fn(async () => ({ done: false, error: false }));
  window.Adsgram = { init: () => ({ show }) };
  openPlan();
  fireEvent.click(await plan().findByRole("button", { name: "Посмотреть рекламу и открыть" }));
  await waitFor(() => expect(show).toHaveBeenCalledTimes(1));
  expect(startIds).toHaveLength(2);
  expect(startIds[0]).toBe(startIds[1]);
  expect(requests("/food/adsgram/finish")).toHaveLength(0);
});

it("после перезагрузки досылает завершение той же попытки и ждёт второго сигнала", async () => {
  const storageKey = await boot();
  const savedStation = localStorage.getItem(storageKey);
  let attempt;
  let browserDone = false;
  let providerDone = false;
  let online = false;
  const state = () => ({ ...pending(attempt, browserDone), ...(browserDone && providerDone && {
    status: "confirmed", passUntil: new Date(Date.now() + 90_000).toISOString(),
  }) });
  start = id => { attempt = id; return state(); };
  finish = id => {
    expect(id).toBe(attempt);
    if (!online) throw new Error("Передача завершения прервана");
    browserDone = true;
    return state();
  };
  const show = vi.fn(async () => ({ done: true, error: false }));
  window.Adsgram = { init: () => ({ show }) };
  openPlan();
  fireEvent.click(await plan().findByRole("button", { name: "Посмотреть рекламу и открыть" }));
  await plan().findByText(/Не удалось проверить доступ/);
  expect(browserDone).toBe(false);
  expect(requests("/food/adsgram/finish")).toHaveLength(2);

  cleanup();
  online = true;
  status = state;
  await boot();
  openPlan();
  await waitFor(() => expect(browserDone).toBe(true));
  expect(plan().queryByLabelText("Кальянов за смену")).not.toBeInTheDocument();
  providerDone = true;
  expect(await plan().findByLabelText("Кальянов за смену")).toBeVisible();
  expect(requests("/food/adsgram/start")).toHaveLength(1);
  expect(show).toHaveBeenCalledTimes(1);
  expect(localStorage.getItem(storageKey)).toBe(savedStation);
});

it.each([
  ["чужого аккаунта", 606061, "b", 60_000],
  ["иной попытки", 606060, "c", 60_000],
  ["истёкшей записи", 606060, "b", -1000],
])("не досылает завершение для %s", async (_title, owner, token, remaining) => {
  status = () => pending("b".repeat(32));
  localStorage.setItem(`foodcost:reward:finish:v1:${owner}`, JSON.stringify({
    attemptId: token.repeat(32), expiresAt: new Date(Date.now() + remaining).toISOString(),
  }));
  await boot();
  openPlan();
  const check = await plan().findByRole("button", { name: "Проверить подтверждение" });
  await waitFor(() => expect(check).toBeEnabled());
  expect(requests("/food/adsgram/finish")).toHaveLength(0);
  expect(plan().queryByLabelText("Кальянов за смену")).not.toBeInTheDocument();
});

it.each([
  [{ done: false, error: false, state: "destroy" }, /Просмотр прерван/],
  [{ done: false, error: true, state: "load" }, /Реклама сейчас недоступна/],
])("обрабатывает отмену и отсутствие рекламы без записи подтверждения", async (result, notice) => {
  await boot();
  const show = vi.fn(async () => { throw result; });
  window.Adsgram = { init: () => ({ show }) };
  openPlan();
  fireEvent.click(await plan().findByRole("button", { name: "Посмотреть рекламу и открыть" }));
  expect(await plan().findByText(notice)).toBeVisible();
  expect(requests("/food/adsgram/finish")).toHaveLength(0);
  expect(plan().queryByLabelText("Кальянов за смену")).not.toBeInTheDocument();
  expect(plan().getByRole("button", { name: "Проверить подтверждение" })).toBeEnabled();
  expect(plan().queryByRole("button", { name: "Посмотреть рекламу и открыть" })).toBeNull();
});

it("принимает действующий пропуск с выключенным блоком и закрывает доступ по окончании дня", async () => {
  const validator = vi.spyOn(Date, "now");
  const now = Date.now();
  status = () => ({ ...pending("b".repeat(32), true), status: "confirmed", available: false, blockId: null,
    passUntil: new Date(now + 60_000).toISOString() });
  await boot();
  openPlan();
  expect(await plan().findByLabelText("Кальянов за смену")).toBeVisible();
  validator.mockReturnValue(now + 60_001);
  click("Свернуть план продаж");
  openPlan();
  await plan().findByText(/Срок доступа закончился/);
  expect(plan().queryByLabelText("Кальянов за смену")).not.toBeInTheDocument();
  expect(document.querySelector(sdk)).toBeNull();
});

it("закрывает план с истёкшим московским пропуском без перезагрузки", async () => {
  status = () => ({ ...pending("b".repeat(32), true), status: "confirmed", passUntil: new Date(Date.now() + 230).toISOString() });
  await boot();
  openPlan();
  expect(await plan().findByLabelText("Кальянов за смену")).toBeVisible();
  expect(await plan().findByText(/Срок доступа закончился/)).toBeVisible();
  expect(plan().queryByLabelText("Кальянов за смену")).not.toBeInTheDocument();
  expect(requests("/food/adsgram/start")).toHaveLength(0);
});
