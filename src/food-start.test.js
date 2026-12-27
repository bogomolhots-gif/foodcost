// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { startFoodStation } from "./food-start.js";

const rawFor = (id, hash = "a") => new URLSearchParams({
  user: JSON.stringify({ id, first_name: "Тест + 1" }),
  auth_date: "1796000000", hash: hash.repeat(64),
}).toString();
const app = (id, initData = rawFor(id)) => ({ initData, initDataUnsafe: { user: { id } } });
const signedUrl = id => "/foodcost/?startapp=pilot#" +
  new URLSearchParams({ tgWebAppData: rawFor(id), tgWebAppStartParam: "pilot" });
const mount = vi.fn();
const finish = (event = "load") => document.getElementById("food-telegram").dispatchEvent(new Event(event));
const retry = () => document.querySelector("#food-start button");

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(document, "readyState", "get").mockReturnValue("interactive");
  document.body.innerHTML = '<script id="food-telegram"></script><div id="food-start"><p role="status"></p><button hidden></button></div>';
  window.history.replaceState(null, "", "/foodcost/");
  mount.mockClear();
});

afterEach(() => {
  vi.clearAllTimers();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  document.body.innerHTML = "";
});

it("оставляет экран ожидания до позднего ответа SDK и открывает нужный профиль один раз", () => {
  window.history.replaceState(null, "", signedUrl(11));
  startFoodStation(mount);
  expect(retry().hidden).toBe(true);
  vi.advanceTimersByTime(6000);
  expect(retry().hidden).toBe(false);
  expect(mount).not.toHaveBeenCalled();
  vi.stubGlobal("Telegram", { WebApp: app(11) });
  finish();
  window.dispatchEvent(new Event("load"));
  expect(mount).toHaveBeenCalledTimes(1);
  expect(location.hash).toContain("tgWebAppStartParam=pilot");
});

it("при попадании в кэш открывает подписанный сеанс без ожидания второго load", () => {
  window.history.replaceState(null, "", signedUrl(11));
  vi.stubGlobal("Telegram", { WebApp: app(11) });
  startFoodStation(mount);
  expect(mount).toHaveBeenCalledTimes(1);
  vi.runAllTimers();
  expect(retry().hidden).toBe(true);
});

it.each([
  ["в SDK другой аккаунт", app(12)],
  ["сеанс устарел", app(11, rawFor(11, "b"))],
  ["initDataUnsafe не совпадает с initData", app(12, rawFor(11))],
  ["нет подписи", app(11, "auth_date=1796000000")],
  ["SDK заблокирован", null],
  ["нет ID", { initData: "", platform: "unknown" }],
])("не монтирует ни чужой, ни локальный профиль Telegram, если %s", (_, tg) => {
  window.history.replaceState(null, "", signedUrl(11));
  startFoodStation(mount);
  if (tg) vi.stubGlobal("Telegram", { WebApp: tg });
  finish(tg ? "load" : "error");
  window.dispatchEvent(new Event("load"));
  expect(mount).not.toHaveBeenCalled();
  expect(retry().hidden).toBe(false);
});

it("при проблеме SDK в Telegram с незаполненным URL не переходит в браузер", () => {
  vi.stubGlobal("TelegramWebviewProxy", { postEvent: vi.fn() });
  startFoodStation(mount);
  finish("error");
  expect(mount).not.toHaveBeenCalled();
  expect(retry().hidden).toBe(false);
});

it("открывает обычный браузер без SDK после подтверждённой ошибки", () => {
  window.history.replaceState(null, "", "/foodcost/?startapp=pilot#cost");
  startFoodStation(mount);
  vi.advanceTimersByTime(8000);
  expect(mount).not.toHaveBeenCalled();
  finish("error");
  expect(mount).toHaveBeenCalledTimes(1);
});

it("обрабатывает потерянное событие script.error через полную загрузку страницы", () => {
  window.history.replaceState(null, "", "/foodcost/?tgWebAppVersion=8.0");
  startFoodStation(mount);
  window.dispatchEvent(new Event("load"));
  expect(mount).not.toHaveBeenCalled();
  expect(retry().hidden).toBe(false);
});
