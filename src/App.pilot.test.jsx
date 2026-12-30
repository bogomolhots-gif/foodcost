// @vitest-environment jsdom
import { foodRequests as requests, stubFoodFetch } from "./food-fetch.fixture.js";
import React, { StrictMode } from "react";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { webcrypto } from "node:crypto";
import "@testing-library/jest-dom/vitest";
import App from "./App.jsx";
import { DEFAULTS } from "./calc.js";

const first = "/food/activity/first-cost";
const calculation = "/food/activity/calculation";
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
let requestCalculation;
let requestInterest;
let interestedAccounts;
const response = (result, ok = true) => ({ ok, json: async () => result });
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
  requestCalculation = () => response({ ok: true });
  requestInterest = (id, options) => {
    if (options.method === "POST") {
      if (JSON.parse(options.body).interested) interestedAccounts.add(id);
      else interestedAccounts.delete(id);
    }
    return response({ interested: interestedAccounts.has(id) });
  };
  vi.spyOn(window, "scrollTo").mockImplementation(() => {});
  stubFoodFetch(async (url, options) => {
    const id = JSON.parse(new URLSearchParams(options.headers["X-Telegram-Init-Data"]).get("user")).id;
    const path = new URL(url).pathname;
    if (path === first) return await requestCost();
    if (path === calculation) return await requestCalculation();
    if (path === interest) return await requestInterest(id, options);
    if (path === "/food/activity") return response({ ok: true });
    throw new Error(`Unexpected Food Cost request: ${path}`);
  });
});

afterEach(() => {
  cleanup();
  delete telegram.CloudStorage;
  delete telegram.showConfirm;
  window.history.replaceState(null, "", "/");
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("черновик чаши после перезагрузки", () => {
  const key = "foodcost:station:v3:" + account;
  const saved = () => JSON.parse(localStorage.getItem(key)).data;
  const parts = [{ key: "Лайм", label: "Лайм", grams: "15" }];
  const data = { seenDemo: true, mixQuote: parts, inv: { Лайм: { start: "50" } }, prices: { Лайм: "6" },
    menuRecipes: [{ id: "one", name: "Утро", price: "900", parts }],
    venueArchives: [{ id: "two", name: "Парк", data: { ...DEFAULTS, mixQuote: parts } }] };
  const name = () => screen.getByPlaceholderText("Например, Тёплый вечер");
  const draft = () => Object.keys(sessionStorage).filter(key => key.startsWith("foodcost:recipe:"));
  const restore = () => screen.findByRole("button", { name: "Восстановить черновик" });
  const reload = async () => { cleanup(); await boot(); };
  async function start(editing = true) {
    await boot();
    if (editing) {
      click("Меню чаш · 1");
      click("Открыть чашу Утро");
      click("Изменить название и цену");
    } else {
      click("Себестоимость микса");
      click("Сохранить чашу в меню");
    }
    change(/^Название чаши/, "Закат");
    change(/^Цена продажи/, "1150,5");
    await waitFor(() => expect(draft()).toHaveLength(1));
  }
  beforeEach(() => {
    vi.stubGlobal("crypto", webcrypto);
    sessionStorage.clear();
    saveStation(account, data);
  });
  afterEach(() => sessionStorage.clear());

  it.each([true, false])("возвращает только ручной ввод после согласия, изменение существующей чаши %s", async editing => {
    const original = saved();
    await start(editing);
    const text = JSON.stringify(sessionStorage);
    expect(text).not.toMatch(/46001|Мастер|Проверочная станция|Лайм|Утро|79000000000|auth_date|initData/);
    await reload();
    await restore();
    expect(screen.queryByPlaceholderText("Например, Тёплый вечер")).toBeNull();
    click("Восстановить черновик");
    expect(name()).toHaveValue("Закат");
    expect(screen.getByLabelText(/^Цена продажи/)).toHaveValue("1150,5");
    expect(saved()).toEqual(original);
    click(editing ? "Сохранить изменения" : "Сохранить чашу");
    expect(saved().menuRecipes).toHaveLength(editing ? 1 : 2);
    expect(saved().menuRecipes[0]).toMatchObject({ name: "Закат", price: "1150.5", parts });
    expect(draft()).toHaveLength(0);
    await reload();
    expect(screen.queryByText("Восстановить черновик")).toBeNull();
  });

  it("отказ удаляет только черновик, отмена не воскрешает отложенную запись", async () => {
    await start();
    await reload();
    await restore();
    click("Удалить черновик");
    expect(draft()).toHaveLength(0);
    click("Меню чаш · 1");
    click("Открыть чашу Утро");
    click("Изменить название и цену");
    change(/^Название чаши/, "Другая чаша");
    click("Отменить");
    await reload();
    expect(draft()).toHaveLength(0);
    expect(saved().menuRecipes).toEqual(data.menuRecipes);
  });

  it.each(["другая учётная запись", "другая точка", "изменённый рецепт", "другой состав", "другая цена", "повреждение", "подмена"])
  ("не предлагает устаревшие поля после перезапуска, %s", async reason => {
    await start(!["другой состав", "другая цена"].includes(reason));
    cleanup();
    if (reason === "другая учётная запись") { saveStation(other, data); launch(other); }
    if (reason === "другая точка") saveStation(account, { ...data, venueId: "two" });
    if (reason === "изменённый рецепт") saveStation(account, { ...data,
      menuRecipes: [{ ...data.menuRecipes[0], price: "700" }] });
    if (reason === "другой состав") saveStation(account, { ...data, mixQuote: [{ ...parts[0], grams: "18" }] });
    if (reason === "другая цена") saveStation(account, { ...data, price: "1270" });
    if (reason === "повреждение") sessionStorage.setItem(draft()[0], "broken");
    if (reason === "подмена") sessionStorage.setItem(draft()[0], sessionStorage.getItem(draft()[0]).replace("Закат", "Другое"));
    await boot();
    await waitFor(() => expect(draft()).toHaveLength(0));
    expect(screen.queryByText("Восстановить черновик")).toBeNull();
    expect(screen.queryByDisplayValue("Закат")).toBeNull();
  });

  it("подтверждённая смена точки очищает черновик, отказ сохраняет", async () => {
    await start();
    telegram.showConfirm = (_, done) => done(false);
    click("Сменить заведение");
    await act(async () => click("Открыть Парк"));
    expect(draft()).toHaveLength(1);
    telegram.showConfirm = (_, done) => done(true);
    await act(async () => click("Открыть Парк"));
    expect(draft()).toHaveLength(0);
    expect(saved().venueId).toBe("two");
    click("Сменить заведение");
    click("Открыть " + profile.venue);
    expect(saved().profile.venue).toBe(profile.venue);
    expect(draft()).toHaveLength(0);
  });

  it("сброс расчётов очищает черновик новой чаши", async () => {
    await start(false);
    telegram.showConfirm = (_, done) => done(true);
    click("4 Отчёт");
    await act(async () => click("Очистить расчёты"));
    expect(draft()).toHaveLength(0);
    expect(saved().menuRecipes).toEqual([]);
  });

  it.each([false, true])("удаление другой чаши сохраняет черновик, ответ с задержкой %s", async late => {
    await start();
    cleanup();
    const second = { id: "two", name: "Ночь", price: "750", parts };
    saveStation(account, { ...data, menuRecipes: [...data.menuRecipes, second] });
    await boot();
    await restore();
    click("Меню чаш · 2");
    click("Открыть чашу Ночь");
    let answer;
    telegram.showConfirm = (_, done) => { answer = done; };
    click("Убрать из меню");
    if (late) click("Восстановить черновик");
    await act(async () => answer(true));
    if (!late) click("Восстановить черновик");
    expect(draft()).toHaveLength(1);
    expect(name()).toHaveValue("Закат");
    expect(saved().menuRecipes).toHaveLength(late ? 2 : 1);
    click("Сохранить изменения");
    expect(saved().menuRecipes[0]).toMatchObject({ id: "one", name: "Закат" });
    expect(draft()).toHaveLength(0);
  });

  it("запоздалое согласие на удаление не стирает свежую цену в открытом черновике", async () => {
    await start();
    let answer;
    telegram.showConfirm = (_, done) => { answer = done; };
    click("Убрать из меню");
    change(/^Цена продажи/, "1320");
    await act(async () => answer(true));
    expect(saved().menuRecipes).toEqual(data.menuRecipes);
    await waitFor(() => expect(JSON.parse(sessionStorage.getItem(draft()[0])).price).toBe("1320"));
    await reload();
    await restore();
    click("Восстановить черновик");
    expect(screen.getByLabelText(/^Цена продажи/)).toHaveValue("1320");
  });

  it("при отказе хранилища позволяет вручную сохранить изменения", async () => {
    const blocked = vi.spyOn(window, "sessionStorage", "get").mockImplementation(() => { throw new Error("blocked"); });
    try {
      await boot();
      click("Меню чаш · 1");
      click("Открыть чашу Утро");
      click("Изменить название и цену");
      blocked.mockClear();
      change(/^Название чаши/, "Закат");
      await waitFor(() => expect(blocked).toHaveBeenCalled());
      expect(name()).toHaveValue("Закат");
      click("Сохранить изменения");
      expect(saved().menuRecipes[0].name).toBe("Закат");
    } finally { blocked.mockRestore(); }
  });

  it("не оставляет в черновике название с контактом и не изменяет меню", async () => {
    await start();
    change(/^Название чаши/, "Заказ +7 000 000-00-00");
    expect(draft()).toHaveLength(0);
    change(/^Название чаши/, "user@example.test");
    await reload();
    expect(draft()).toHaveLength(0);
    expect(saved().menuRecipes).toEqual(data.menuRecipes);
  });

  it("подтверждённое удаление профиля очищает черновик, ошибка оставляет ввод", async () => {
    await start();
    const admin = vi.fn().mockResolvedValueOnce(response({ ok: false })).mockResolvedValueOnce(response({ ok: true }));
    vi.stubGlobal("fetch", admin);
    telegram.showConfirm = (_, done) => done(true);
    click("Профиль");
    await act(async () => click("Удалить профиль и данные"));
    expect(draft()).toHaveLength(1);
    await act(async () => click("Удалить профиль и данные"));
    await screen.findByRole("button", { name: "Начать считать" });
    expect(draft()).toHaveLength(0);
    expect(saved().profile).toBeNull();
    expect(JSON.stringify(admin.mock.calls)).not.toContain("Закат");
  });

  it("отмена одной из двух восстановленных форм оставляет вторую до сохранения", async () => {
    await start();
    click("Себестоимость микса");
    click("Сохранить чашу в меню");
    const region = () => within(screen.getByRole("region", { name: "Себестоимость микса" }));
    change(/^Название чаши/, "Летний вечер", region());
    await waitFor(() => expect(draft()).toHaveLength(2));
    await reload();
    fireEvent.click(await restore());
    fireEvent.click(await restore());
    expect(region().getByLabelText(/^Название чаши/)).toHaveValue("Летний вечер");
    click("Отменить", region());
    expect(draft()).toHaveLength(1);
    expect(name()).toHaveValue("Закат");
    click("Сохранить изменения");
    expect(draft()).toHaveLength(0);
    expect(saved().menuRecipes).toHaveLength(1);
    expect(saved().menuRecipes[0].name).toBe("Закат");
  });
});

async function openConflict() {
  const key = `foodcost:station:v3:${account}`;
  saveStation(account, { seenDemo: true, inv: { Лайм: { end: "50" } },
    arrivals: [{ id: "local", name: "Лайм", grams: "200", price: "900" }] });
  const local = JSON.parse(localStorage.getItem(key)).data;
  localStorage.setItem(key, JSON.stringify({ data: local, dirty: true, base: "old", known: true }));
  const remote = { ...local, inv: { Лайм: { end: "15" } } };
  const getItem = vi.fn((name, done) => done(null, JSON.stringify(name === "foodcost_station_v4"
    ? { revision: "new", count: 1 } : remote)));
  telegram.CloudStorage = { getItem, setItem: vi.fn() };
  const dialogs = [];
  telegram.showConfirm = (message, done) => dialogs.push({ message, done });
  await boot();
  await screen.findByText(/Есть две версии расчётов/);
  getItem.mockClear();
  return {
    stored: () => JSON.parse(localStorage.getItem(key)).data,
    confirm: (button = "Открыть копию Telegram") => {
      click(button);
      const { message, done } = dialogs.shift();
      return { message, reply: (ok = true) => act(async () => done(ok)) };
    },
    delay: () => {
      let finish;
      getItem.mockImplementationOnce((name, done) => done(null, JSON.stringify({ revision: "new", count: 1 })))
        .mockImplementationOnce((name, done) => { finish = () => done(null, JSON.stringify(remote)); });
      return () => act(async () => finish());
    },
  };
}

it("копия Telegram не заменяет свежий замер по старому подтверждению после возврата", async () => {
  const { stored, confirm } = await openConflict();
  click("2 Остатки");
  const request = confirm();
  await act(async () => window.dispatchEvent(new Event("pageshow")));
  change("Лайм: осталось", "42,5");
  await request.reply();
  expect(stored().inv.Лайм.end).toBe("42,5");
  expect(screen.getByLabelText("Лайм: осталось")).toHaveValue("42,5");
  expect(telegram.CloudStorage.getItem).not.toHaveBeenCalled();
  expect(telegram.CloudStorage.setItem).not.toHaveBeenCalled();
});

it("копия Telegram не стирает правку поставки, начатую во время чтения", async () => {
  const { stored, confirm, delay } = await openConflict();
  click("1 Приход");
  const finish = delay();
  await confirm().reply();
  click("Исправить поставку Лайм");
  change(/^Сумма поставки/, "810,05");
  await finish();
  expect(stored().inv.Лайм.end).toBe("50");
  expect(screen.getByLabelText(/^Сумма поставки/)).toHaveValue("810,05");
  click("Сохранить поставку");
  expect(stored().arrivals[0].price).toBe("810.05");
  expect(telegram.CloudStorage.setItem).not.toHaveBeenCalled();
});

it("копия Telegram оставляет на сверке замеры, загруженные после согласия", async () => {
  const { stored, confirm, delay } = await openConflict();
  click("2 Остатки");
  const finish = delay();
  await confirm().reply();
  const bytes = new TextEncoder().encode("Аромат;Ед.;Остаток\nЛайм;кг;0,04125");
  const file = new File([bytes], "замеры.csv", { type: "text/csv" });
  file.arrayBuffer = async () => bytes.buffer;
  fireEvent.change(screen.getByLabelText("Файл замеров"), { target: { files: [file] } });
  await screen.findByText("Будет обновлено");
  await finish();
  expect(stored().inv.Лайм.end).toBe("50");
  expect(screen.getByText(/Завершите ввод перед заменой копии/)).toHaveTextContent("Замеры из файла не запишутся");
  click("Применить замеры");
  expect(stored().inv.Лайм.end).toBe("41.25");
  expect(telegram.CloudStorage.setItem).not.toHaveBeenCalled();
});

it("копия Telegram не отменяет более позднее решение закрыть период", async () => {
  const { stored, confirm, delay } = await openConflict();
  click("2 Остатки");
  const finish = delay();
  await confirm().reply();
  const close = confirm("Закрыть период и начать новый");
  await finish();
  await close.reply();
  expect(stored()).toMatchObject({
    history: [{ stockG: 50, stockRub: 225, usedG: 150, usedRub: 675 }],
    inv: { Лайм: { start: "50" } }, prices: { Лайм: "4.5" },
    periodUndo: { before: { inv: { Лайм: { end: "50" } } } },
  });
  expect(telegram.CloudStorage.setItem).not.toHaveBeenCalled();
});

it("копия Telegram предупреждает о черновике, сохраняет его при отказе и открывается по новому согласию", async () => {
  const { stored, confirm } = await openConflict();
  click("1 Приход");
  const input = screen.getByPlaceholderText("Название аромата");
  fireEvent.change(input, { target: { value: "Манго" } });
  const request = confirm();
  expect(screen.getByText(/Есть две версии расчётов/)).toHaveTextContent("В файл войдут только сохранённые данные");
  expect(request.message).toContain("Строка не добавится");
  await request.reply(false);
  expect(input).toHaveValue("Манго");
  expect(stored().inv.Лайм.end).toBe("50");
  await confirm().reply();
  expect(stored().inv.Лайм.end).toBe("15");
  expect(screen.getByPlaceholderText("Название аромата")).toHaveValue("");
  expect(screen.queryByText(/Есть две версии расчётов/)).not.toBeInTheDocument();
  expect(telegram.CloudStorage.setItem).not.toHaveBeenCalled();
});

it("показывает другой профиль при возврате из фона и не отдаёт ему незавершённую правку", async () => {
  const values = new Map();
  const setItem = vi.fn((key, value, done) => { values.set(key, value); done(null, true); });
  telegram.CloudStorage = { getItem: (key, done) => done(null, values.get(key) ?? null), setItem };
  saveStation(account, { seenDemo: true });
  saveStation(other, { seenDemo: true, manualGram: "14" });
  await boot();
  change(/Сколько стоит грамм/, "9,75");
  launch(other);
  await act(async () => window.dispatchEvent(new Event("pageshow")));
  await waitFor(() => expect(screen.getByLabelText(/Сколько стоит грамм/)).toHaveValue("14"));
  await act(async () => new Promise(resolve => setTimeout(resolve, 750)));
  expect(setItem).not.toHaveBeenCalled();
  expect(requests(calculation)).toHaveLength(0);

  launch(account, "new-session");
  await act(async () => window.dispatchEvent(new Event("focus")));
  await waitFor(() => expect(screen.getByLabelText(/Сколько стоит грамм/)).toHaveValue("9,75"));
});

it("не записывает данные другого сеанса под прежним ключом после позднего ответа Telegram", async () => {
  saveStation(account, { manualGram: "8" });
  saveStation(other, { manualGram: "14" });
  const old = localStorage.getItem(`foodcost:station:v3:${account}`);
  const second = JSON.parse(localStorage.getItem(`foodcost:station:v3:${other}`)).data;
  let finish;
  const getItem = (key, done) => {
    if (telegram.initDataUnsafe.user.id === account) {
      finish = () => done(null, JSON.stringify({ revision: "a1", count: 1 }));
      return;
    }
    const parts = {
      foodcost_station_v4: JSON.stringify({ revision: "b2", count: 1 }),
      foodcost_station_v4_b2_0: JSON.stringify(second),
    };
    done(null, parts[key] ?? null);
  };
  telegram.CloudStorage = { getItem, setItem: vi.fn() };
  render(<App />);
  launch(other);
  await act(async () => finish());
  await waitFor(() => expect(screen.getByLabelText(/Сколько стоит грамм/)).toHaveValue("14"));
  expect(localStorage.getItem(`foodcost:station:v3:${account}`)).toEqual(old);
  expect(telegram.CloudStorage.setItem).not.toHaveBeenCalled();
});

it("запоздавшая проверка версии не начинает запись под другим профилем даже без события активации", async () => {
  const online = vi.spyOn(window.navigator, "onLine", "get").mockReturnValue(false);
  const getItem = vi.fn();
  const setItem = vi.fn((_key, _value, done) => done(null, true));
  telegram.CloudStorage = { getItem, setItem };
  saveStation();
  saveStation(other, { manualGram: "14" });
  await boot();
  online.mockReturnValue(true);
  change(/Сколько стоит грамм/, "10,25");
  await waitFor(() => expect(getItem).toHaveBeenCalled(), { timeout: 2000 });
  launch(other);
  await act(async () => getItem.mock.calls[0][1](null, null));
  expect(setItem).not.toHaveBeenCalled();
  expect(JSON.parse(localStorage.getItem(`foodcost:station:v3:${account}`)).data.manualGram).toBe("10,25");
});

it("проверяет данные входа при смене аккаунта и не открывает прежний или анонимный профиль", async () => {
  saveStation(account);
  saveStation(other, { manualGram: "14" });
  window.history.replaceState(null, "", "/#" + new URLSearchParams({ tgWebAppData: telegram.initData }));
  await boot();
  launch(other);
  await act(async () => document.dispatchEvent(new Event("visibilitychange")));
  expect(screen.queryByLabelText(/Сколько стоит грамм/)).not.toBeInTheDocument();
  expect(screen.getByText(/Сеанс изменился/)).toBeVisible();

  window.history.replaceState(null, "", "/");
  launch(account);
  await act(async () => window.dispatchEvent(new Event("pageshow")));
  expect(await screen.findByLabelText(/Сколько стоит грамм/)).toHaveValue("8");
  telegram.initData = "";
  telegram.initDataUnsafe = {};
  await act(async () => window.dispatchEvent(new Event("focus")));
  expect(screen.getByText(/Сеанс изменился/)).toBeVisible();
  expect(screen.queryByLabelText(/Сколько стоит грамм/)).not.toBeInTheDocument();
});

it("не открывает локальную копию чужого владельца, даже когда ключ указывает на текущий аккаунт", async () => {
  saveStation(account, { profile: { ...profile, tgId: other }, manualGram: "14" });
  render(<App />);
  expect(await screen.findByRole("button", { name: "Начать считать" })).toBeVisible();
  expect(screen.queryByLabelText(/Сколько стоит грамм/)).not.toBeInTheDocument();
});

it("открывает расчёт без ожидания сети и сохраняет дробные правки во время повторной загрузки", async () => {
  const online = vi.spyOn(window.navigator, "onLine", "get").mockReturnValue(false);
  const getItem = vi.fn();
  telegram.CloudStorage = { getItem, setItem: vi.fn() };
  saveStation(account, { seenDemo: true });
  await boot();
  expect(getItem).not.toHaveBeenCalled();

  online.mockReturnValue(true);
  click("Повторить");
  expect(getItem).toHaveBeenCalledTimes(1);
  change(/Сколько стоит грамм/, "9,75");
  change(/Кладу в чашу/, "20,5");
  await act(async () => getItem.mock.calls[0][1]("OFFLINE"));
  click("2 Остатки");
  click("3 Расчёт");
  expect(screen.getByLabelText(/Сколько стоит грамм/)).toHaveValue("9,75");
  expect(screen.getByLabelText(/Кладу в чашу/)).toHaveValue("20,5");
  expect(JSON.parse(localStorage.getItem(`foodcost:station:v3:${account}`)).data)
    .toMatchObject({ manualGram: "9,75", gramsPerBowl: "20,5" });
});

it("одним повтором создаёт недостающую копию Telegram после возврата сети без события online", async () => {
  const online = vi.spyOn(window.navigator, "onLine", "get").mockReturnValue(false);
  const cloud = new Map();
  const getItem = vi.fn((key, done) => done(null, cloud.get(key) ?? null));
  const setItem = vi.fn((key, value, done) => { cloud.set(key, value); done(null, true); });
  telegram.CloudStorage = { getItem, setItem };
  saveStation(account, { seenDemo: true, manualGram: "9,75", gramsPerBowl: "20,5" });
  await boot();
  expect(getItem).not.toHaveBeenCalled();
  expect(setItem).not.toHaveBeenCalled();

  online.mockReturnValue(true);
  click("Повторить");
  await waitFor(() => expect(cloud.has("foodcost_station_v4")).toBe(true));
  const { revision, count } = JSON.parse(cloud.get("foodcost_station_v4"));
  const parts = Array.from({ length: count }, (_, i) => cloud.get(`foodcost_station_v4_${revision}_${i}`));
  expect(JSON.parse(parts.join(""))).toMatchObject({
    manualGram: "9,75", gramsPerBowl: "20,5", profile: { tgId: account },
  });
  expect(setItem).toHaveBeenCalledTimes(count + 1);
  expect(screen.queryByText(/ждёт синхронизации/)).not.toBeInTheDocument();
  expect(requests(calculation)).toHaveLength(0);
});

it("при повторе не перезаписывает появившуюся на другом устройстве версию", async () => {
  const online = vi.spyOn(window.navigator, "onLine", "get").mockReturnValue(false);
  let manifests = 0;
  const getItem = (key, done) => done(null, key === "foodcost_station_v4" && ++manifests > 1
    ? JSON.stringify({ revision: "other", count: 1 }) : null);
  const setItem = vi.fn();
  telegram.CloudStorage = { getItem, setItem };
  saveStation();
  await boot();

  online.mockReturnValue(true);
  click("Повторить");
  expect(await screen.findByText(/Есть две версии расчётов/)).toBeVisible();
  expect(setItem).not.toHaveBeenCalled();
});

it("при повторе после смены сеанса не отправляет предыдущий профиль в Telegram", async () => {
  const online = vi.spyOn(window.navigator, "onLine", "get").mockReturnValue(false);
  const getItem = vi.fn((key, done) => { launch(other); done(null, null); });
  const setItem = vi.fn();
  telegram.CloudStorage = { getItem, setItem };
  saveStation();
  await boot();

  online.mockReturnValue(true);
  await act(async () => click("Повторить"));
  expect(getItem).toHaveBeenCalled();
  expect(setItem).not.toHaveBeenCalled();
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
  expect(requests(calculation)).toHaveLength(0);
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
  click("Далее: собрать отчёт");
  click("3 Расчёт");
  click("2 Остатки");
  click("Далее: проверить расчёт");
  expect(requests(calculation)).toHaveLength(1);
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
  expect(requests(calculation)).toHaveLength(0);
});

it("не считает калькуляцию с временной ценой при выбранном расчёте с полки", async () => {
  saveStation(account, { gramSource: "auto" });
  await boot();
  edit(/Кладу в чашу/, "20");
  expect(screen.getByText(/Пока берём ручную цену/)).toBeVisible();
  expect(requests(first)).toHaveLength(0);
  expect(requests(calculation)).toHaveLength(0);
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
  expect(requests(calculation)).toHaveLength(0);
  const grams = screen.getByLabelText(/^Мята/);
  fireEvent.keyDown(grams, { key: "Enter" });
  fireEvent.blur(grams);
  click("Свернуть расчёт микса");
  expect(requests(calculation)).toHaveLength(1);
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

it("одна завершённая правка отправляет один обезличенный ключ даже после Enter и blur", async () => {
  saveStation();
  await boot();
  click("Понятно");
  click("3 Расчёт");
  edit(/Сколько стоит грамм/, "8,0");
  edit(/Сколько стоит грамм/, "0");
  edit(/Сколько стоит грамм/, "-7");
  edit(/Сколько стоит грамм/, "8");
  change(/Продаём за/, "991");
  change(/Целевой food cost/, "28");
  const price = screen.getByLabelText(/Сколько стоит грамм/);
  const weight = screen.getByLabelText(/Кладу в чашу/);
  for (const value of ["1", "12", "12,5"]) fireEvent.change(price, { target: { value } });
  fireEvent.blur(price, { relatedTarget: weight });
  fireEvent.change(weight, { target: { value: "25" } });
  expect(requests(calculation)).toHaveLength(0);
  fireEvent.keyDown(weight, { key: "Enter" });
  fireEvent.blur(weight);
  edit(/Кладу в чашу/, "25,00");
  click("4 Отчёт");
  click("3 Расчёт");
  expect(requests(calculation, "POST")).toHaveLength(1);
  const [, options] = requests(calculation)[0];
  const body = JSON.parse(options.body);
  expect(body).toEqual({ action: expect.stringMatching(/^[a-f0-9]{12}4[a-f0-9]{3}[89ab][a-f0-9]{15}$/) });
  expect(options).toMatchObject({ headers: { "X-Telegram-Init-Data": telegram.initData },
    credentials: "omit", redirect: "error", referrerPolicy: "no-referrer" });
  edit(/Сколько стоит грамм/, "15");
  expect(requests(first)).toHaveLength(1);
  expect(requests(calculation)).toHaveLength(2);
  expect(JSON.parse(requests(calculation)[1][1].body).action).not.toBe(body.action);
});

it("после сбоя повторяет исходный ключ только под тем же аккаунтом", async () => {
  requestCalculation = () => response({ ok: false });
  saveStation();
  saveStation(other);
  const app = await boot();
  await act(async () => edit(/Сколько стоит грамм/, "11,23"));
  const body = requests(calculation)[0][1].body;
  const key = "foodcost:activity:calculation:v1:" + account + ":" + JSON.parse(body).action;
  expect(localStorage.getItem(key)).toBe("pending");
  launch(other);
  app.rerender(<StrictMode><App /></StrictMode>);
  await screen.findByRole("button", { name: "Профиль" });
  window.dispatchEvent(new Event("online"));
  expect(requests(calculation)).toHaveLength(1);

  requestCalculation = () => response({ ok: true });
  launch(account, "new-session");
  app.rerender(<StrictMode><App /></StrictMode>);
  await waitFor(() => expect(localStorage.getItem(key)).toBeNull());
  await act(async () => window.dispatchEvent(new Event("online")));
  expect(requests(calculation)).toHaveLength(2);
  expect(requests(calculation)[1][1].body).toBe(body);
  expect(requests(calculation)[1][1].headers["X-Telegram-Init-Data"]).toBe(telegram.initData);
});

it("не переносит расчёт в новый Telegram-сеанс при смене аккаунта до завершения правки", async () => {
  saveStation();
  await boot();
  change(/Сколько стоит грамм/, "17");
  launch(other);
  fireEvent.blur(screen.getByLabelText(/Сколько стоит грамм/));
  expect(requests(calculation)).toHaveLength(0);
});

it("находит скрытую ошибку по бренду и аромату и возвращает фокус на нужный замер", async () => {
  saveStation(account, {
    arrivals: [
      ...Array.from({ length: 60 }, (_, i) => ({ id: String(i), name: "Аромат " + i, brand: "Север", grams: "90", price: "750" })),
      { id: "apple", name: "Яблоко зелёное", brand: "Юг", grams: "100", price: "880" },
    ],
  });
  await boot();
  click("2 Остатки");
  change("Найти аромат или бренд", "Юг зеленое");
  expect(screen.getAllByLabelText(/: осталось$/)).toHaveLength(1);
  change("Яблоко зелёное: осталось", "110");
  change("Найти аромат или бренд", "Север");
  expect(screen.queryByLabelText("Яблоко зелёное: осталось")).toBeNull();
  click("4 Отчёт");
  click("Проверить остатки");
  expect(screen.getByLabelText("Яблоко зелёное: осталось")).toHaveFocus();
  change("Яблоко зелёное: осталось", "60");
  click("Сбросить поиск · 1 из 61");
  expect(screen.getAllByLabelText(/: осталось$/)).toHaveLength(50);
  expect(requests(calculation)).toHaveLength(0);
});

it("не считает открытие отчёта с ранее загруженной полкой новым расчётом", async () => {
  saveStation(account, { gramSource: "auto", arrivals: [{ id: "row", name: "Ягоды", grams: "80", price: "900" }] });
  await boot();
  click("Далее: собрать отчёт");
  click("3 Расчёт");
  click("3 Расчёт");
  expect(requests(calculation)).toHaveLength(0);
});

it("не дублирует ещё не подтверждённое действие и не зависит от доступности локального хранилища", async () => {
  saveStation();
  await boot();
  let resolve;
  requestCalculation = () => new Promise(done => { resolve = done; });
  vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new Error("storage disabled"); });
  edit(/Сколько стоит грамм/, "11");
  window.dispatchEvent(new Event("online"));
  document.dispatchEvent(new Event("visibilitychange"));
  expect(requests(calculation)).toHaveLength(1);
  await act(async () => resolve(response({ ok: true })));
  await act(async () => window.dispatchEvent(new Event("online")));
  expect(requests(calculation)).toHaveLength(1);
  verifyCost("328,5 ₽");
});

it("помнит восстановление сети до завершения зависшего расчёта и повторяет тот же ключ один раз", async () => {
  saveStation();
  await boot();
  let disconnect;
  requestCalculation = () => new Promise((_, reject) => { disconnect = reject; });
  edit(/Сколько стоит грамм/, "11");
  const body = requests(calculation)[0][1].body;
  const key = "foodcost:activity:calculation:v1:" + account + ":" + JSON.parse(body).action;
  window.dispatchEvent(new Event("online"));
  document.dispatchEvent(new Event("visibilitychange"));
  expect(requests(calculation)).toHaveLength(1);
  requestCalculation = () => response({ ok: true });
  await act(async () => disconnect(new TypeError("disconnected")));
  expect(requests(calculation)).toHaveLength(2);
  expect(requests(calculation)[1][1].body).toBe(body);
  expect(requests(calculation)[1][1].headers["X-Telegram-Init-Data"]).toBe(telegram.initData);
  expect(localStorage.getItem(key)).toBeNull();
  await act(async () => window.dispatchEvent(new Event("online")));
  expect(requests(calculation)).toHaveLength(2);
});

it.each(["другая учётка", "закрытие", "401", "429", "без восстановления", "повторный обрыв"])(
  "ограничивает досылку расчёта после обрыва (%s)", async mode => {
    saveStation();
    const app = await boot();
    let finish;
    requestCalculation = () => new Promise((resolve, reject) => {
      finish = () => Number(mode) ? resolve({ ok: false, status: Number(mode) }) :
        reject(new DOMException("Aborted", "AbortError"));
    });
    edit(/Сколько стоит грамм/, "11");
    if (mode !== "без восстановления") window.dispatchEvent(new Event("online"));
    if (mode === "другая учётка") launch(other);
    if (mode === "закрытие") app.unmount();
    requestCalculation = () => { throw new TypeError("still offline"); };
    await act(async () => finish());
    expect(requests(calculation)).toHaveLength(mode === "повторный обрыв" ? 2 : 1);
    const action = JSON.parse(requests(calculation)[0][1].body).action;
    expect(localStorage.getItem("foodcost:activity:calculation:v1:" + account + ":" + action)).toBe("pending");
  },
);

it.each(["в фоне", "при возврате", "после обратной смены"])(
  "отбрасывает запоздалое подтверждение удаления из прошлого сеанса (%s)", async mode => {
    saveStation(account, { manualGram: "10" });
    saveStation(other, { manualGram: "14" });
    let finish;
    telegram.showConfirm = (_, done) => { finish = done; };
    try {
      await boot();
      click("Профиль");
      click("Удалить профиль и данные");
      expect(finish).toBeTypeOf("function");
      launch(other);
      if (mode !== "в фоне") await act(async () => window.dispatchEvent(new Event("pageshow")));
      if (mode === "после обратной смены") {
        launch(account);
        await act(async () => window.dispatchEvent(new Event("focus")));
      }
      await act(async () => finish(true));
      expect(fetch.mock.calls.filter(([, options]) => options.body && JSON.parse(options.body).type === "delete")).toHaveLength(0);
      for (const [id, value] of [[account, "10"], [other, "14"]]) {
        const station = JSON.parse(localStorage.getItem("foodcost:station:v3:" + id));
        expect(station.data.manualGram).toBe(value);
      }
    } finally { delete telegram.showConfirm; }
  },
);

it("не передаёт отчёт старой станции при смене аккаунта до события активации", async () => {
  saveStation(account, {
    days: "30", gramSource: "auto", factHookahs: "40",
    arrivals: [{ id: "a1", name: "Лайм", brand: "", grams: "1000", price: "8000" }],
    inv: { Лайм: { start: "0", end: "400" } },
  });
  saveStation(other, { manualGram: "14" });
  await boot();
  click("4 Отчёт");
  launch(other);
  click("Отправить отчёт");
  expect(fetch.mock.calls.filter(([, options]) => options.body && JSON.parse(options.body).type === "report")).toHaveLength(0);
  expect(await screen.findByLabelText(/Сколько стоит грамм/)).toHaveValue("14");
});

it("проверяет стоимость коробки до отчёта, быстрый выбор фасовки сохраняет точную долю угля", async () => {
  saveStation(account, { seenDemo: true, hookahs: "10", bowls: [], supplies: [] });
  await boot();
  change(/Знаю цену/, "box");
  expect(screen.queryByText("Один кальян стоит")).toBeNull();
  click("4 Отчёт");
  expect(screen.getByRole("button", { name: "Отправить отчёт" })).toBeDisabled();
  click("3 Расчёт");
  edit(/Цена коробки/, "1200");
  edit(/Кубиков в коробке/, "0,5");
  expect(screen.queryByText("Один кальян стоит")).toBeNull();
  expect(requests(calculation)).toHaveLength(0);
  const preset = screen.getByRole("radio", { name: "72 шт." });
  fireEvent.click(preset);
  fireEvent.blur(preset);
  verifyCost("308,67 ₽");
  expect(screen.getByLabelText(/Кубиков в коробке/)).toHaveValue("72");
  expect(screen.getAllByText("1 200 ₽ ÷ 72 × 7")).toHaveLength(2);
  expect(requests(calculation)).toHaveLength(1);
  fireEvent.click(screen.getByText("Сколько коробок на месяц"));
  expect(screen.getByText("Останется целых кубиков").closest(".row")).toHaveTextContent("2");
  change(/Знаю цену/, "unit");
  expect(screen.queryByText("Сколько коробок на месяц")).toBeNull();
  verifyCost("248,0 ₽");
  change(/Знаю цену/, "box");
  expect(screen.getByRole("radio", { name: "72 шт." })).toBeChecked();
  expect(screen.getByLabelText(/Цена коробки/)).toHaveValue("1200");
  verifyCost("308,67 ₽");
  click("4 Отчёт");
  expect(screen.getByRole("button", { name: "Отправить отчёт" })).toBeEnabled();
  expect(requests(calculation)).toHaveLength(1);
});
