import { stubFoodFetch } from "./food-fetch.fixture.js";
import { afterEach, describe, expect, it, vi } from "vitest";
import { computeCost, computeMixQuote, computeShelf, DEFAULTS, invalidCostInputs } from "./calc.js";
import {
  acceptsGrams, bowlCatalogUrl, capacityText, fetchBowls, findBowls, initialGrams, readBowl,
  readBowls, readFlavorPage, receiptTotals, searchFlavors, shelfMatch, weighRecipe,
} from "./station-catalog.js";
import { exportCalculations, readCalculations, restoreCalculations, switchVenue } from "./stations.js";
import { readMixRecipe } from "./recipe-paste.js";

const bowl = { id: "oblako-basic-phunnel-m", brand: "Oblako", model: "Basic Phunnel M",
  min: 18, max: 23, shape: "phunnel" };
const small = { ...bowl, id: "test-small", model: "Small", min: 9.5, max: 12.5 };
const other = { ...bowl, id: "test-fixed", brand: "Upgrade Form (UPG)", model: "Test", shape: "turkish", min: 15, max: 15 };
const flavor = (line, id) => ({ brand: "element", brand_name: "Element", line, flavor: "Киви",
  url: "https://htreviews.org/tobaccos/element/" + id + "/kivi" });
const variants = { offset: 0, total: 2, items: [flavor("Вода", "voda"), flavor("Земля", "zemlya")] };
const weights = values => values.map((value, i) => ({ key: String(i), grams: String(value) }));
afterEach(() => vi.unstubAllGlobals());

describe("Поставки", () => {
  const purchase = { packG: "100,5", packPrice: "1 000,25", packs: "2" };
  it("считает в копейках, отличает граммы и пачки", () => {
    expect(receiptTotals(purchase)).toEqual({ grams: 201, price: 2000.5, packG: 100.5, count: 2, pricePerG: 1000.25 / 100.5 });
    expect(receiptTotals({ packG: "0,1", packPrice: "0,2", packs: "3" })).toMatchObject({ grams: .3, price: .6 });
  });
  it("отделяет тысячи пробелами и не склеивает части десятичной дроби", () => {
    expect(receiptTotals({ packG: ".7", packPrice: ",05", packs: 1 })).toMatchObject({ grams: 0.7, price: 0.05 });
    for (const space of [" ", "\u00a0", "\u202f"]) {
      expect(receiptTotals({ packG: " 1" + space + "250,50 ", packPrice: "10" + space + "004.15", packs: 1 }))
        .toMatchObject({ grams: 1250.5, price: 10004.15 });
    }
    for (const input of ["75 50", "604 00", "6\u00a004", "1\u202f25,50", "1\t000", "60,4 0", "604,005", "1,2.3", "1e2", "99999999999999"]) {
      expect(receiptTotals({ ...purchase, packG: input })).toBeNull();
      expect(receiptTotals({ ...purchase, packPrice: input })).toBeNull();
    }
  });
  it("не подменяет ошибочное количество одной пачкой", () => {
    for (const packs of ["0", "", "2,1", "-1", "3шт", "1 4", "1e2", true, [1]]) {
      expect(receiptTotals({ ...purchase, packs })).toBeNull();
    }
    for (const packG of ["0", "-1", "1.011", "50kg", "Infinity", 1e17]) {
      expect(receiptTotals({ ...purchase, packG })).toBeNull();
    }
  });
  it("в замерах не создаёт фантомную недостачу при сложении 0,1 + 0,7", () => {
    const shelf = computeShelf({ arrivals: [{ name: "А", grams: ".7", price: "7" }],
      inv: { А: { start: "0,1 г", end: "0,8 г" } }, prices: { А: "10" } });
    expect(shelf.hasNegative).toBe(false);
    expect(shelf.usedG).toBe(0);
  });
  it("не отбрасывает хвосты после цифр произвольных полей", () => {
    const data = { ...DEFAULTS, gramsPerBowl: "12,5 г", price: "750 ₽", coalPrice: "8 ₽ - 10", manualGram: "12 000 руб." };
    expect(invalidCostInputs(data, {})).toEqual(["Цена одного кубика"]);
  });
});

describe("Норма заведения и пересчёт", () => {
  it("учитывает десятые, оба края, форму, псевдонимы и размер", () => {
    const items = readBowls([bowl, small, other, bowl]);
    expect(items.map(x => x.id)).toEqual([bowl.id, other.id, small.id]);
    expect(findBowls(items, "облако м фанел", "", "18")).toMatchObject([bowl]);
    expect(findBowls(items, "УПГ", "turkish", "15")).toMatchObject([other]);
    expect(findBowls(items, "", "phunnel", "9,5")).toMatchObject([small]);
    expect(findBowls(items, "", "", "12,6")).toEqual([]);
    expect(capacityText(small)).toBe("9,5–12,5 г");
    expect(capacityText(other)).toBe("15 г");
    expect(initialGrams(bowl, "18,4")).toBe(18.4);
    expect(initialGrams(bowl, "17")).toBe(21);
    expect(acceptsGrams(bowl, "19.04")).toBe(false);
    expect(acceptsGrams(other, "15.1")).toBe(false);
  });
  it("отбрасывает неподтверждённую форму, повреждённый диапазон и лишние поля", () => {
    for (const bad of [{ min: 24 }, { min: 0 }, { min: 10.01 }, { max: Infinity }, { shape: "constructor" }, { id: "../test" }]) {
      expect(readBowl({ ...bowl, ...bad })).toBeNull();
    }
    expect(readBowl({ ...bowl, userId: 1, url: "javascript:void(0)" })).toEqual(bowl);
    expect(() => readBowls([])).toThrow();
  });
  it("пересчитывает без потери веса и изменения источника", () => {
    const original = weights([40, 40, 20]);
    expect(weighRecipe(original, "17,5")).toEqual(weights([7, 7, 3.5]));
    expect(weighRecipe(original, "12,5", true)).toEqual(weights([4.2, 4.2, 4.1]));
    for (let tenths = 10; tenths <= 450; tenths++) {
      const result = weighRecipe(original, tenths / 10);
      expect(result.reduce((sum, part) => sum + Number(part.grams) * 10, 0)).toBe(tenths);
    }
    expect(original).toEqual(weights([40, 40, 20]));
  });
  it("отклоняет одинаковые строки, нули, неподдерживаемые доли и потерю компонента", () => {
    for (const entries of [[], weights([1, 0]), weights([-2, 6]), weights([1, 500]), weights(["", "2"]),
      [{ key: "a", grams: 4 }, { key: "a", grams: 6 }]]) expect(weighRecipe(entries, 12)).toBeNull();
    expect(weighRecipe(weights([5, 5]), 12.45)).toBeNull();
  });
  it("при переключении точек, экспорте и восстановлении разделяет норму и черновик", () => {
    const active = { ...DEFAULTS, profile: { venue: "Первое" }, gramsPerBowl: "22.3", bowlModel: bowl,
      mixBowlModel: small, mixQuote: [{ key: "a", label: "А", grams: "10" }] };
    const next = switchVenue(active, "second", "Второе");
    expect(next.bowlModel).toBeNull();
    expect(next.mixBowlModel).toBeNull();
    const backup = exportCalculations(next);
    const restored = restoreCalculations(next, readCalculations(backup));
    const first = switchVenue(restored, active.venueId);
    expect(first).toMatchObject({ bowlModel: bowl, mixBowlModel: small, gramsPerBowl: "22.3" });
    backup.venues.others[0].data.bowlModel = { ...bowl, shape: "malformed" };
    expect(readCalculations(backup).venues.others[0].data.bowlModel).toBeNull();
  });
});

describe("Связь с Миксологом", () => {
  it("оценивает одноимённые ароматы и вставленный рецепт по линейкам", () => {
    const { items } = readFlavorPage(variants, 0);
    const data = { ...DEFAULTS, arrivals: items.map((item, index) => ({ ...item, grams: 100, price: index ? 1000 : 800 })) };
    const shelf = computeShelf(data);
    expect(shelfMatch(items[0], shelf.rows).perG).toBe(8);
    expect(shelfMatch(items[1], shelf.rows).perG).toBe(10);
    expect(shelfMatch(items[0], [{ name: "Киви", brand: "Element" }])).toBeNull();
    expect(shelfMatch(items[0], [{ name: "КИВИ", brand: "Element · Вода" }])).toBeNull();
    const recipe = readMixRecipe("Общий вес 20 г\nКиви · element · Вода — 12,0 г\nКиви · element · Земля — 8,0 г", shelf.rows);
    expect(recipe.missing).toEqual([]);
    const c = computeCost(data, shelf);
    expect(computeMixQuote(recipe.lines, shelf, c)).toMatchObject({ grams: 20, tobacco: 176, extras: 64.5, total: 240.5 });
    expect(computeMixQuote(recipe.lines, shelf, { ...c, bowls: -1 }).total).toBeNull();
  });
  it("не принимает другой источник, повреждённый ответ или ошибочную страницу", () => {
    expect(() => readFlavorPage(variants, 12)).toThrow();
    expect(() => readFlavorPage({ ...variants, total: 1 }, 0)).toThrow();
    const bad = { ...variants.items[0], url: "https://htreviews.org.invalid/tobaccos/aaa/bbb/ccc" };
    expect(() => readFlavorPage({ ...variants, items: [bad] }, 0)).toThrow();
  });
  it("статический файл получает без подписи, запрос только адресно и с подписью", async () => {
    const requests = stubFoodFetch(async url => ({ ok: true, json: async () => url === bowlCatalogUrl ? [bowl] : variants }));
    await fetchBowls();
    await expect(searchFlavors(null, "Киви", 0)).rejects.toThrow();
    await searchFlavors({ raw: "fiction", userId: 1 }, "Киви", 0);
    expect(requests).toHaveBeenCalledTimes(2);
    expect(requests.mock.calls[0][1].headers).toBeUndefined();
    const [url, options] = requests.mock.calls[1];
    expect(new URL(url).pathname).toBe("/food/catalog/flavors");
    expect([...new URL(url).searchParams.entries()]).toEqual([["q", "Киви"], ["limit", "12"], ["offset", "0"]]);
    expect(options).toMatchObject({ method: "GET", headers: { "X-Telegram-Init-Data": "fiction" },
      credentials: "omit", redirect: "error", cache: "no-store" });
    expect(options.body).toBeUndefined();
  });
});

it("accepts only exact manufacturer listing URLs for the matching brand", () => {
  const page = (brand, url) => ({ total:1, offset:0, items:[{brand, url, line:"Основная", flavor:"Груша"}] });
  const pear = "https://bonche.ru/core/grusha";
  const fresh = "https://sebero.ru/jent/classic#tbf-1234567890abcdef";
  expect(readFlavorPage(page("bonche", pear),0).items[0].url).toBe(pear);
  expect(readFlavorPage(page("jent", fresh),0).items[0].url).toBe(fresh);
  expect(() => readFlavorPage(page("sebero", fresh),0)).toThrow();
  expect(() => readFlavorPage(page("bonche", pear+"?test"),0)).toThrow();
});

it("only accepts verified brand and path pairs for new daily sources", () => {
  const page = (brand, url) => ({ total:1, offset:0, items:[{brand, url, line:"Основная", flavor:"Груша"}] });
  for (const [brand, url] of [
    ["brusko","https://www.brusko.ru/catalog/hookah#tbf-1234567890abcdef"],
    ["lirra","https://www.lirratobacco.com/product.html?id=102"],
    ["banger","https://www.bangertobacco.com/menu#tbf-1234567890abcdef"],
    ["jam","https://jamtobacco.ru/jam#tbf-1234567890abcdef"],
    ["chabacco","https://chabacco.ru/product/chabacco#tbf-1234567890abcdef"],
    ["chabacco","https://chabacco.ru/product/chabacco_mix#tbf-1234567890abcdef"],
    ["chaba","https://chabacco.ru/product/chaba#tbf-1234567890abcdef"],
    ["hook-by-chabacco","https://chabacco.ru/hook#tbf-1234567890abcdef"],
    ["element","https://element-tobacco.ru/earth/tproduct/123456789-123456789012-pear"]
  ]) {
    expect(readFlavorPage(page(brand, url),0).items[0].url).toBe(url);
    expect(() => readFlavorPage(page(brand === "chaba" ? "chabacco" : "chaba", url),0)).toThrow();
    for (const bad of [url.replace("://","://invalid."), url + "?x", url + "/..", url.replace("https:", "http:")])
      expect(() => readFlavorPage(page(brand, bad),0)).toThrow();
  }
});

it("различает номер переиздания и произвольную часть ссылки", () => {
  const page = fragment => ({total:1,offset:0,items:[{brand:"sarma",line:"Классическая",
    flavor:"Черная смородина",url:"https://htreviews.org/tobaccos/sarma/klassicheskaya/chernaya-smorodina"+fragment}]});
  expect(readFlavorPage(page("#htr200370"),0).items[0].url).toMatch(/#htr200370$/);
  for (const fragment of ["#","?htr200370","#htr","#htr1234a","#htr200370/..","#htr200370#htr23456"])
    expect(() => readFlavorPage(page(fragment),0)).toThrow();
});
