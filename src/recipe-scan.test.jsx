// @vitest-environment jsdom
import React from "react";
import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import App from "./App.jsx";
import { DEFAULTS } from "./calc.js";
import { readGuestRecipe } from "./recipe-link.js";
import { readQrImage } from "./qr-image.js";
import RecipeScan from "./RecipeScan.jsx";

vi.mock("./qr-image.js", () => ({ readQrImage: vi.fn() }));
const url = "https://t.me/tbf_foodcost_bot?startapp=cost1_";
const transfer = rows => url + Buffer.from(JSON.stringify(rows)).toString("base64url");
const rows = [["Яблоко","Сад","Фрукты",127],["Вишня","Юг","",114]];
const value = transfer(rows);
const key = "foodcost:station:v3";
const scan = () => fireEvent.change(screen.getByLabelText("Фото QR-кода рецепта"), {
  target: { files: [new File(["demo"], "recipe.png", {type:"image/png"})] }
});
afterEach(() => {
  cleanup(); localStorage.clear(); vi.restoreAllMocks(); vi.unstubAllGlobals(); readQrImage.mockReset();
});

it("принимает только точный QR рецепта ТБФ и не переходит по произвольным ссылкам", () => {
  expect(readGuestRecipe(value)).toBe("Общий вес 24.1 г\nЯблоко · Сад · Фрукты — 12.7 г\nВишня · Юг — 11.4 г");
  for (const other of [null, 1, {}, "TBF-FC1:x", "", value + "&startapp=bad", value + "#test",
    value.replace("t.me/", "t.me.evil/"), value.replace("https:", "http:"),
    value.replace("foodcost", "other"), value.replace("t.me", "name@t.me"), url+"0".repeat(513),
    transfer([["X\nY","B","",10]]),transfer([["A","B","",0]]),transfer([])]) {
    expect(readGuestRecipe(other)).toBe("");
  }
});

it("переносит состав с подтверждением без изменения складского учёта и без запроса к серверу", async () => {
  const arrivals = [{id:"1",name:"Яблоко",brand:"Сад",grams:"200",price:"2000"},
    {id:"2",name:"Вишня",brand:"Юг",grams:"300",price:"3000"}];
  const state = {...DEFAULTS,profile:{consent:true,venue:"Зал",name:"Тест",phone:"+79000000000"},arrivals};
  localStorage.setItem(key,JSON.stringify(state));
  vi.spyOn(window,"scrollTo").mockImplementation(()=>{});
  vi.stubGlobal("fetch",vi.fn());
  window.history.replaceState(null,"","/?tgWebAppStartParam="+value.slice(url.indexOf("cost1_")));
  render(<App/>);
  fireEvent.click(await screen.findByRole("button",{name:"Отменить вставку"}));
  readQrImage.mockResolvedValueOnce("https://example.test/").mockResolvedValueOnce(value);
  scan();
  expect(await screen.findByText(/QR рецепта не найден/)).toBeVisible();
  expect(screen.queryByRole("button",{name:"Перенести состав"})).toBeNull();
  scan();
  const confirm=await screen.findByRole("button",{name:"Перенести состав"});
  expect(confirm).toBeEnabled();
  expect(screen.getByText("Яблоко · Сад · Фрукты")).toBeVisible();
  expect(JSON.parse(localStorage.getItem(key)).mixQuote).toEqual(state.mixQuote);
  fireEvent.click(confirm);
  const updated=JSON.parse(localStorage.getItem(key));
  expect(updated.arrivals).toEqual(arrivals);
  expect(updated.mixQuote.map(part=>part.grams)).toEqual(["12.7","11.4"]);
  expect(fetch).not.toHaveBeenCalled();
});

it("не переносит запоздавший ответ после смены заведения или ручной вставки", async () => {
  const onRead=vi.fn();
  let resolve;
  readQrImage.mockImplementationOnce(()=>new Promise(r=>{resolve=r;}));
  const view=render(<RecipeScan key="first" onRead={onRead}/>);
  scan();
  await waitFor(()=>expect(readQrImage).toHaveBeenCalledTimes(1));
  view.rerender(<RecipeScan key="second" onRead={onRead}/>);
  resolve(value);
  await Promise.resolve();
  expect(onRead).not.toHaveBeenCalled();
  expect(screen.getByRole("button",{name:"Считать QR гостя"})).toBeEnabled();
});
