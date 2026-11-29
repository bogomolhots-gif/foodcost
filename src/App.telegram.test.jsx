// @vitest-environment jsdom
import React, { StrictMode } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import App from "./App.jsx";
import { DEFAULTS } from "./calc.js";

const { tg, events } = vi.hoisted(() => {
  const events = new Map();
  const tg = {
    ready: vi.fn(), expand: vi.fn(), requestFullscreen: vi.fn(), isVersionAtLeast: vi.fn(),
    onEvent: (type, callback) => events.set(type, callback),
    offEvent: (type, callback) => { if (events.get(type) === callback) events.delete(type); },
  };
  window.Telegram = { WebApp: tg };
  return { tg, events };
});

const SDK = "https://sad.adsgram.ai/js/sad.min.js";
const sdkTag = () => document.querySelector(`script[src="${SDK}"]`);
const support = () => screen.getByRole("button", { name: /Поддержать Food Cost/ });

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(window, "scrollTo").mockImplementation(() => {});
  vi.stubEnv("VITE_FOODCOST_ADSGRAM_INTERSTITIAL_BLOCK_ID", "102030");
  delete window.Adsgram;
  Object.assign(tg, {
    initData: "auth_date=1796000000&hash=" + "a".repeat(64),
    isFullscreen: false,
  });
  tg.isVersionAtLeast.mockReturnValue(true);
  localStorage.setItem("foodcost:station:v3", JSON.stringify({
    ...DEFAULTS, seenDemo: true, profile: { consent: true, venue: "Проверочный зал", name: "Мастер" },
  }));
});

afterEach(() => {
  cleanup();
  events.clear();
  sdkTag()?.remove();
  localStorage.clear();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

async function open() {
  render(<StrictMode><App /></StrictMode>);
  return screen.findByRole("button", { name: "Профиль" });
}

it("запрашивает полноэкранный режим один раз и разворачивает окно при отказе Telegram", async () => {
  await open();
  expect(tg.ready).toHaveBeenCalledTimes(1);
  expect(tg.requestFullscreen).toHaveBeenCalledTimes(1);
  expect(tg.expand).not.toHaveBeenCalled();
  events.get("fullscreenFailed")({ error: "UNSUPPORTED" });
  expect(tg.expand).toHaveBeenCalledTimes(1);
});

it("использует обычное разворачивание в старом клиенте", async () => {
  tg.isVersionAtLeast.mockReturnValue(false);
  await open();
  expect(tg.requestFullscreen).not.toHaveBeenCalled();
  expect(tg.expand).toHaveBeenCalledTimes(1);
});

it("сохраняет полноэкранный режим, если Telegram открыл его сразу", async () => {
  tg.isFullscreen = true;
  await open();
  expect(tg.requestFullscreen).not.toHaveBeenCalled();
  expect(tg.expand).not.toHaveBeenCalled();
});

it("загружает SDK по кнопке и не открывает вторую рекламу до закрытия первой", async () => {
  const profile = await open();
  fireEvent.click(screen.getByRole("button", { name: "4 Отчёт" }));
  expect(support()).toBeEnabled();
  expect(sdkTag()).toBeNull();

  fireEvent.click(support());
  const script = sdkTag();
  expect(script).not.toBeNull();
  expect(support()).toBeDisabled();

  let close;
  const show = vi.fn(() => new Promise(resolve => { close = resolve; }));
  const init = vi.fn(() => ({ show }));
  window.Adsgram = { init };
  fireEvent.load(script);
  await waitFor(() => expect(show).toHaveBeenCalledTimes(1));
  expect(init).toHaveBeenCalledWith({ blockId: "int-102030" });

  fireEvent.click(profile);
  expect(support()).toBeDisabled();
  fireEvent.click(support());
  expect(show).toHaveBeenCalledTimes(1);

  close({ done: true, description: "closed", state: "destroy", error: false });
  await waitFor(() => expect(support()).toBeEnabled());
  expect(screen.queryByText(/Реклама сейчас недоступна/)).not.toBeInTheDocument();
  expect(screen.getByRole("dialog", { name: "Профиль" })).toBeInTheDocument();
});

it("сохраняет доступ к профилю при ошибке AdsGram", async () => {
  fireEvent.click(await open());
  window.Adsgram = { init: () => ({
    show: () => Promise.reject({ done: false, description: "no banner", state: "load", error: true }),
  }) };
  fireEvent.click(support());
  await screen.findByText("Реклама сейчас недоступна.");
  expect(support()).toBeEnabled();
  expect(screen.getByRole("button", { name: "Готово" })).toBeEnabled();
});

it.each([
  ["вне Telegram", "102030", "", true],
  ["без ID площадки", "", "auth_date=1796000000&hash=" + "a".repeat(64), false],
  ["с ID другого формата", "task-102030", "auth_date=1796000000&hash=" + "a".repeat(64), false],
])("сохраняет канал и расчёт %s", async (_name, id, launch, browser) => {
  vi.stubEnv("VITE_FOODCOST_ADSGRAM_INTERSTITIAL_BLOCK_ID", id);
  tg.initData = launch;
  fireEvent.click(await open());
  expect(screen.queryByRole("button", { name: /Поддержать Food Cost/ })).not.toBeInTheDocument();
  expect(screen.getByRole("button", { name: /Канал сообщества/ })).toBeEnabled();
  expect(sdkTag()).toBeNull();
  if (browser) expect(tg.requestFullscreen).not.toHaveBeenCalled();
});
