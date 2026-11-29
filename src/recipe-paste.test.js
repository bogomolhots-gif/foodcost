import { expect, it } from "vitest";
import { readMixRecipe } from "./recipe-paste.js";

const copied = `Лето\nОбщий вес 24,0 г\nМята · Север · Core — 12,0 г\nhttps://htreviews.org/mint\nГруша · Юг — 12,0 г\nhttps://htreviews.org/pear`;
const inventory = [{ key: "mint", name: "Мята", brand: "Север" }, { key: "pear", name: "Груша", brand: "Юг" }];

it("читает текст из Миксолога и показывает совпавшие позиции с исходными линейками", () => {
  expect(readMixRecipe(copied, inventory)).toEqual({
    total: 24,
    lines: [
      { key: "mint", label: "Север · Мята", copiedLabel: "Мята · Север · Core", grams: "12" },
      { key: "pear", label: "Юг · Груша", copiedLabel: "Груша · Юг", grams: "12" },
    ],
    missing: [],
  });
});

it("проверяет общий вес, совпадение бренда и дублирующиеся позиции", () => {
  expect(readMixRecipe(copied.replace("Общий вес 24,0", "Общий вес 30,0"), inventory).error).toMatch(/общий вес/u);
  expect(readMixRecipe(copied.replace("Груша · Юг", "Груша · Север"), inventory).missing).toEqual(["Груша · Север"]);
  expect(readMixRecipe(copied.replace("Груша · Юг", "Мята · Север · Light"), inventory).missing).toEqual(["Мята · Север · Light"]);
  expect(readMixRecipe("https://t.me/tbfapp_bot", inventory).error).toMatch(/«Копировать граммы»/u);
});

it("выбирает точную линейку, даже если на полке есть аромат без линейки", () => {
  const shelf = [...inventory, { key: "mint-core", name: "Мята", brand: "Север · Core" },
    { key: "mint-light", name: "Мята", brand: "Север · Light" }];
  const both = copied.replace("Груша · Юг", "Мята · Север · Light");
  expect(readMixRecipe(both, shelf)).toMatchObject({
    lines: [{ key: "mint-core", grams: "12" }, { key: "mint-light", grams: "12" }], missing: [],
  });
  const duplicate = { key: "other-core", name: "Мята", brand: "СЕВЕР · Core" };
  expect(readMixRecipe(copied, [...shelf, duplicate]).missing).toEqual(["Мята · Север · Core"]);
});
