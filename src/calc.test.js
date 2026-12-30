import { describe, it, expect } from "vitest";
import { computeShelf, computeCost, computeMixQuote, priceCoverage, DEFAULTS, n, r2 } from "./calc.js";

/* Каждый тест собирает состояние приложения так же, как это делает интерфейс:
   все поля — строки, потому что приходят из <input>. */
const state = (patch) => ({ ...DEFAULTS, ...patch });
const both = (patch) => {
  const d = state(patch);
  const shelf = computeShelf(d);
  return { d, shelf, c: computeCost(d, shelf) };
};
const row = (shelf, name) => shelf.rows.find((r) => r.name === name);

describe("себестоимость микса", () => {
  it("считает два одноимённых вкуса по их собственной цене и общей цели меню", () => {
    const { shelf, c } = both({ manualGram: "800", gramsPerBowl: "100", arrivals: [
      { name: "Груша", brand: "Первый", grams: "300", price: "3000" },
      { name: "Груша", brand: "Второй", grams: "200", price: "4000" },
    ] });
    const parts = shelf.rows.map(({ key }) => ({ key, grams: "12,0" }));
    const quote = computeMixQuote(parts, shelf, c);
    expect(quote).toMatchObject({ grams: 24, tobacco: 360, extras: 64.5, total: 424.5, targetPrice: 1415 });
    expect(quote.foodCost).toBeCloseTo(424.5 / 9, 8);
  });

  it("сохраняет известную цену ноль и не подставляет среднюю цену для пропавшего аромата", () => {
    const { shelf, c } = both({ inv: { Мята: { start: "200" }, Лайм: { start: "50" } }, prices: { Лайм: "0" } });
    expect(computeMixQuote([{ key: "Лайм", grams: "12" }], shelf, c).total).toBe(64.5);
    expect(computeMixQuote([{ key: "Мята", grams: "12" }], shelf, c).total).toBeNull();
    expect(computeMixQuote([{ key: "Убрали", grams: "12" }], shelf, c).total).toBeNull();
    expect(computeMixQuote([{ key: "Лайм", grams: "12 без веса" }], shelf, c).total).toBeNull();
  });
});

/* ═══════════════════ 1. Значения по умолчанию ═══════════════════ */

describe("значения по умолчанию", () => {
  it("дают 256,5 ₽ за кальян", () => {
    const { c } = both({});
    expect(c.tobacco).toBeCloseTo(192, 9);   // 24 г × 8 ₽
    expect(c.coal).toBeCloseTo(56, 9);       // 7 кубиков × 8 ₽
    expect(c.bowls).toBeCloseTo(7.5, 9);     // 30 000 ₽ ÷ 2 мес ÷ 2000 кальянов
    expect(c.supplies).toBeCloseTo(1, 9);    // 2000 ₽ ÷ 2000 кальянов
    expect(c.total).toBeCloseTo(256.5, 9);
  });

  it("считает food cost и маржу от цены 900 ₽", () => {
    const { c } = both({});
    expect(c.margin).toBeCloseTo(643.5, 9);
    expect(c.fc).toBeCloseTo((256.5 / 900) * 100, 9);   // 28,5 %
    expect(c.markup).toBeCloseTo((900 / 256.5 - 1) * 100, 9);
  });

  it("округляет цену для цели вверх до рубля и показывает доступный бюджет на чашу", () => {
    const { c } = both({ targetFoodCost: "22" });
    expect(c.targetPrice).toBe(1166);
    expect((100 * c.total) / c.targetPrice).toBeLessThanOrEqual(22);
    expect(c.costBudget).toBe(198);
    expect(both({ targetFoodCost: "101" }).c.targetPrice).toBeNull();
  });

  it("умножает на месяц без сюрпризов", () => {
    const { c } = both({});
    expect(c.monthTobaccoG).toBe(48000);          // 2000 × 24 г
    expect(c.monthTotal).toBeCloseTo(513000, 6);  // 2000 × 256,5
    expect(c.monthRevenue).toBe(1800000);
    expect(c.monthProfit).toBeCloseTo(1287000, 6);
  });
});

/* ═══════════════════ 2. Цена грамма ═══════════════════ */

describe("цена грамма", () => {
  it("берёт цену прихода как оценку для неизвестной цены начального остатка", () => {
    const inputs = { gramSource: "auto", inv: { Mint: { start: "200", end: "150" } },
      arrivals: [{ name: "Mint", grams: "100", price: "1000" }] };
    const estimate = both(inputs);
    expect(estimate.shelf.rows[0].perG).toBe(10);
    expect(estimate.shelf.openingPricesMissing).toBe(1);
    expect(estimate.c.avgGram).toBe(10);
    const exact = both({ ...inputs, prices: { Mint: "6" } });
    expect(exact.c.avgGram).toBeCloseTo(22 / 3, 8);
    expect(exact.shelf.openingPricesMissing).toBe(0);
  });

  it("показывает покрытие цены вместо бесплатного табака по строкам без цены", () => {
    const { c, shelf } = both({ gramSource: "auto", manualGram: "9", inv: { Mint: { start: "200", end: "150" } } });
    expect(shelf.usedG).toBe(50);
    expect(shelf.pricedUsedG).toBe(0);
    expect(c.avgGram).toBe(9);
  });

  it("проверяет группировку цены остатка и сохраняет дробную цену без округления", () => {
    const stock = price => computeShelf({ inv: { Мята: { start: "100", end: "25" } }, prices: { Мята: price } });
    for (const price of ["8 50", " 8 50 ", "8,5 0"]) {
      expect(stock(price).rows[0]).toMatchObject({ openingPrice: price, missingOpeningPrice: true, hasPrice: false });
    }
    expect(stock("8,50").usedRub).toBe(637.5);
    for (const space of [" ", "\u00a0", "\u202f"]) {
      expect(stock(`1${space}000,12345`).usedRub).toBeCloseTo(75009.25875, 8);
    }
  });

  it("различает вес без цены, оценку по поставкам и бесплатный остаток в каждом итоге", () => {
    const shelf = computeShelf({ arrivals: [{ name: "Лайм", grams: "20", price: "180" }],
      inv: { Лайм: { start: "40", end: "10,25" }, Мята: { start: "30,30", end: "10,10" },
        Яблоко: { start: "5", end: "0" }, Лимон: { start: "1,20", end: "" } },
      prices: { Яблоко: "0" } });
    expect(priceCoverage(shelf)).toEqual({
      used: { pricedG: 54.75, unknownG: 20.2, estimatedG: 49.75 },
      stock: { pricedG: 10.25, unknownG: 11.3, estimatedG: 10.25 },
    });
    expect(shelf.usedRub).toBe(447.75);
    expect(shelf.stockRub).toBe(92.25);
  });

  it("не включает пропущенные и ошибочные замеры в расход без цены", () => {
    const shelf = computeShelf({ inv: { Мята: { start: "50", end: "65" }, Лайм: { start: "50" },
      Яблоко: { start: "10", end: "0" } }, prices: { Яблоко: "2" } });
    expect(priceCoverage(shelf)).toEqual({
      used: { pricedG: 10, unknownG: 0, estimatedG: 0 },
      stock: { pricedG: 0, unknownG: 100, estimatedG: 0 },
    });
  });

  it("разделяет одинаковые названия разных брендов без распределения старого остатка наугад", () => {
    const { shelf } = both({
      arrivals: [
        { name: "Mint", brand: "Север", grams: "100", price: "900" },
        { name: "Mint", brand: "Юг", grams: "100", price: "1400" },
      ],
      inv: { Mint: { start: "50" } }, prices: { Mint: "7" },
    });
    expect(shelf.rows).toHaveLength(3);
    expect(shelf.rows.find(r => r.brand === "Север")).toMatchObject({ perG: 9, stockNow: 100 });
    expect(shelf.rows.find(r => r.brand === "Юг")).toMatchObject({ perG: 14, stockNow: 100 });
    expect(shelf.rows.find(r => r.brand === "")).toMatchObject({ perG: 7, stockNow: 50 });
    expect(shelf.stockRub).toBe(2650);
  });

  it("использует цену оставшейся полки после закрытия периода без новых приходов", () => {
    const { c } = both({ gramSource: "auto", prices: { Mint: "7.456789" }, inv: { Mint: { start: "50" } } });
    expect(c.avgGram).toBeCloseTo(7.456789, 8);
  });

  it("по двум приходам одного аромата — средневзвешенная, а не средняя арифметическая", () => {
    const { shelf } = both({
      arrivals: [
        { id: "a1", name: "Grape", grams: "250", price: "1900" },  // 7,60 ₽/г
        { id: "a2", name: "Grape", grams: "750", price: "6000" },  // 8,00 ₽/г
      ],
    });
    const r = row(shelf, "Grape");
    expect(shelf.rows).toHaveLength(1);           // склеились в один аромат
    expect(r.inG).toBe(1000);
    expect(r.inRub).toBe(7900);
    expect(r.perG).toBeCloseTo(7.9, 9);           // 7900 ÷ 1000
    expect(r.perG).not.toBeCloseTo(7.8, 3);       // а не (7,60 + 8,00) ÷ 2
  });

  it("остаток с прошлого периода идёт по прошлой цене — скользящее среднее", () => {
    const { shelf } = both({
      prices: { Grape: "10" },                                       // прошлая цена грамма
      inv: { Grape: { start: "100" } },                              // 100 г осталось с прошлого раза
      arrivals: [{ id: "a1", name: "Grape", grams: "100", price: "600" }], // новый приход по 6 ₽/г
    });
    // (100 г × 10 ₽ + 600 ₽) ÷ 200 г = 8 ₽
    expect(row(shelf, "Grape").perG).toBeCloseTo(8, 9);
  });

  it("без прихода держит прошлую цену, а не обнуляет её", () => {
    const { shelf } = both({
      prices: { Grape: "12" },
      inv: { Grape: { start: "300", end: "200" } },
    });
    const r = row(shelf, "Grape");
    expect(r.perG).toBeCloseTo(12, 9);
    expect(r.usedRub).toBeCloseTo(100 * 12, 9);
  });

  it("переносит цену через закрытие периода (два круга скользящего среднего)", () => {
    // круг 1: пусто + 1000 г за 8000 ₽ → 8 ₽/г, выкурили 600, осталось 400
    const p1 = both({
      days: "30",
      arrivals: [{ id: "a1", name: "Sebero", grams: "1000", price: "8000" }],
      inv: { Sebero: { start: "0", end: "400" } },
    });
    const r1 = row(p1.shelf, "Sebero");
    expect(r1.perG).toBeCloseTo(8, 9);
    expect(r1.stockNow).toBe(400);

    // круг 2: «осталось» стало «было», цена сохранилась, пришло 600 г за 6000 ₽ (10 ₽/г)
    const p2 = both({
      days: "30",
      prices: { Sebero: String(r1.perG) },
      inv: { Sebero: { start: String(r1.stockNow), end: "" } },
      arrivals: [{ id: "a2", name: "Sebero", grams: "600", price: "6000" }],
    });
    // (400 × 8 + 6000) ÷ 1000 = 9,2 ₽
    expect(row(p2.shelf, "Sebero").perG).toBeCloseTo(9.2, 9);
  });
});

/* ═══════════════════ 3. Реализация ═══════════════════ */

describe("реализация", () => {
  it("считается как было + пришло − осталось", () => {
    const { shelf } = both({
      inv: { Grape: { start: "100", end: "40" } },
      arrivals: [{ id: "a1", name: "Grape", grams: "100", price: "800" }],
    });
    const r = row(shelf, "Grape");
    expect(r.used).toBe(160);          // 100 + 100 − 40
    expect(r.stockNow).toBe(40);
    expect(shelf.anyCounted).toBe(true);
  });

  it("не считает аромат, пока не вписан остаток", () => {
    const { shelf } = both({
      inv: { Grape: { start: "100" } },   // «осталось» пустое
      arrivals: [{ id: "a1", name: "Grape", grams: "100", price: "800" }],
    });
    const r = row(shelf, "Grape");
    expect(r.counted).toBe(false);
    expect(r.used).toBe(0);
    expect(r.stockNow).toBe(200);       // на полке всё, что было и пришло
    expect(shelf.anyCounted).toBe(false);
  });

  it("остаток «0» — это пересчёт, а не пустое поле", () => {
    const { shelf } = both({
      inv: { Grape: { start: "100", end: "0" } },
      arrivals: [],
    });
    expect(row(shelf, "Grape").counted).toBe(true);
    expect(row(shelf, "Grape").used).toBe(100);
  });
});

/* ═══════════════════ 4. Средний грамм: склад против реализации ═══════════════════ */

describe("средний грамм", () => {
  /* Дешёвый аромат выкурили весь, дорогой почти не трогали.
     Склад считает по закупке, реализация — по тому, что реально ушло. */
  const smokeCheap = {
    days: "30",
    gramSource: "auto",
    arrivals: [
      { id: "a1", name: "Дешёвый", grams: "1000", price: "5000" },   // 5 ₽/г
      { id: "a2", name: "Премиум", grams: "1000", price: "15000" },  // 15 ₽/г
    ],
    inv: {
      "Дешёвый": { start: "0", end: "0" },     // ушло 1000 г
      "Премиум": { start: "0", end: "900" },   // ушло 100 г
    },
  };

  it("по складу — 10 ₽, по реализации — 5,91 ₽", () => {
    const { shelf } = both(smokeCheap);
    expect(shelf.avgStock).toBeCloseTo(10, 9);            // 20 000 ₽ ÷ 2000 г
    expect(shelf.usedG).toBe(1100);
    expect(shelf.usedRub).toBeCloseTo(6500, 9);           // 1000×5 + 100×15
    expect(shelf.avgSold).toBeCloseTo(6500 / 1100, 9);    // ≈ 5,909
    expect(shelf.avgSold).toBeLessThan(shelf.avgStock);
  });

  it("в чашу идёт грамм по реализации, как только сделан пересчёт", () => {
    const { c, shelf } = both(smokeCheap);
    expect(c.avgGram).toBeCloseTo(shelf.avgSold, 9);
    expect(c.tobacco).toBeCloseTo(shelf.avgSold * 24, 9);
  });

  it("до пересчёта берётся средний по складу", () => {
    const { c, shelf } = both({ ...smokeCheap, inv: {} });
    expect(shelf.anyCounted).toBe(false);
    expect(c.avgGram).toBeCloseTo(10, 9);
  });

  it("ручной режим игнорирует и склад, и реализацию", () => {
    const { c } = both({ ...smokeCheap, gramSource: "manual", manualGram: "8" });
    expect(c.avgGram).toBe(8);
  });
});

/* ═══════════════════ 5. Контроль закладки ═══════════════════ */

describe("контроль закладки", () => {
  const control = {
    days: "30",
    gramSource: "auto",
    gramsPerBowl: "24",
    factHookahs: "40",
    arrivals: [{ id: "a1", name: "Sebero", grams: "1000", price: "8000" }],  // 8 ₽/г
    inv: { Sebero: { start: "0", end: "0" } },                               // ушло 1000 г
  };

  it("не сравнивает неполный расход со всей кассой и отличает пустую строку от нуля", () => {
    const data = { factHookahs: "10", gramsPerBowl: "20", gramSource: "manual", manualGram: "10",
      arrivals: [{ name: "Лайм", grams: "100,25", price: "1002,50" }] };
    const count = end => both({ ...data, inv: { Лайм: { end: "50,25" }, Мята: { start: "150", end },
      Пусто: { start: "0", end: "" } }, prices: { Мята: "10" } });
    const partial = count("");
    expect(partial.shelf).toMatchObject({ unmeasuredCount: 1, usedG: 50, usedRub: 500, stockG: 200.25 });
    expect(partial.c).toMatchObject({ factGrams: 0, deltaG: 0, deltaRub: 0 });
    expect(count("151").c).toMatchObject({ factGrams: 0, deltaG: 0, deltaRub: 0 });
    expect(count("0").c).toMatchObject({ factGrams: 20, deltaG: 0, deltaRub: 0 });
    expect(count("50").c).toMatchObject({ factGrams: 15, deltaG: -5, deltaRub: -500 });
  });

  it("1000 г на 40 кальянов при норме 24 г даёт +1 г", () => {
    const { c } = both(control);
    expect(c.factGrams).toBeCloseTo(25, 9);     // 1000 ÷ 40
    expect(c.deltaG).toBeCloseTo(1, 9);         // 25 − 24
  });

  it("переводит перевес в деньги за период", () => {
    const { c } = both(control);
    expect(c.avgGram).toBeCloseTo(8, 9);
    expect(c.deltaRub).toBeCloseTo(320, 9);     // 1 г × 40 кальянов × 8 ₽
  });

  it("недосып даёт минус", () => {
    const { c } = both({ ...control, gramsPerBowl: "30" });
    expect(c.factGrams).toBeCloseTo(25, 9);
    expect(c.deltaG).toBeCloseTo(-5, 9);
    expect(c.deltaRub).toBeCloseTo(-1600, 9);   // −5 × 40 × 8
  });

  it("показывает, на сколько чаш хватило табака", () => {
    const { c } = both(control);
    expect(c.hookahsByTobacco).toBeCloseTo(1000 / 24, 9);
  });

  it("молчит, пока не введены кальяны по кассе", () => {
    const { c } = both({ ...control, factHookahs: "" });
    expect(c.factGrams).toBe(0);
    expect(c.deltaG).toBe(0);
    expect(c.deltaRub).toBe(0);
  });
});

/* ═══════════════════ 6. Прогноз закупки ═══════════════════ */

describe("прогноз закупки", () => {
  const forecast = {
    days: "30",
    arrivals: [{ id: "a1", name: "Sebero", grams: "1000", price: "8000" }],
    inv: { Sebero: { start: "0", end: "400" } },   // ушло 600 г
  };

  it("считает расход в день, запас в днях и объём заказа", () => {
    const r = row(computeShelf(state(forecast)), "Sebero");
    expect(r.used).toBe(600);
    expect(r.perDay).toBeCloseTo(20, 9);        // 600 ÷ 30
    expect(r.stockNow).toBe(400);
    expect(r.daysLeft).toBeCloseTo(20, 9);      // 400 ÷ 20
    expect(r.toOrder).toBeCloseTo(200, 9);      // 20 × 30 − 400
  });

  it("планирует закупку на заданный срок и суммирует её по текущим ценам", () => {
    const { shelf } = both({ ...forecast, purchaseDays: "40" });
    expect(shelf.purchaseDays).toBe(40);
    expect(row(shelf, "Sebero").toOrder).toBe(400);
    expect(shelf.purchaseRub).toBe(3200);
    expect(both({ ...forecast, purchaseDays: "7" }).shelf.purchaseRub).toBe(0);
  });

  it("берёт цену свежей поставки и округляет заказ только при выборе целых пачек", () => {
    const incoming = { ...forecast, purchaseDays: "42", arrivals: [
      { id: "latest", name: "Sebero", grams: "100", price: "1200", packG: "50" },
      { id: "earlier", name: "Sebero", grams: "900", price: "5400", packG: "150" },
    ] };
    const byWeight = both(incoming).shelf;
    expect(row(byWeight, "Sebero")).toMatchObject({ perG: 6.6, toOrder: 440, orderG: 440, orderPacks: null, orderRub: 5280 });
    const packed = both({ ...incoming, purchaseMode: "packs" }).shelf;
    expect(row(packed, "Sebero")).toMatchObject({ toOrder: 440, orderG: 450, orderPacks: 9, orderRub: 5400 });
    expect(packed.purchaseRub).toBe(5400);
  });

  it("для закупки сравнивает даты накладных, включая внесённые задним числом", () => {
    const station = { days: "30", purchaseDays: "35", purchaseMode: "packs", inv: { Mint: { end: "150" } },
      arrivals: [
        { id: "entered-late", name: "Mint", brand: "Sebero", grams: "100", price: "600", packG: "100",
          purchaseDate: "2026-11-14", supplier: "Склад Восток" },
        { id: "from-invoice", invoiceId: "later", name: "Mint", brand: "Sebero", grams: "100", price: "900", packG: "100" },
        { id: "earlier", name: "Mint", brand: "Sebero", grams: "250", price: "2000", packG: "250",
          purchaseDate: "2026-11-19", supplier: "Склад Север" },
      ], invoices: [{ id: "later", purchaseDate: "2026-11-25", supplier: "Склад Восток" }] };
    const { shelf } = both(station);
    const mint = row(shelf, "Mint");
    expect(mint).toMatchObject({ latest: { pricePerG: 9, packG: 100, date: "2026-11-25", supplier: "Склад Восток" },
      toOrder: 200, orderPacks: 2, orderRub: 1800 });
    expect(mint.perG).toBeCloseTo(3500 / 450, 6);
    const reopened = both({ ...station, arrivals: station.arrivals.slice(0, 1), invoices: [],
      inv: { Mint: { start: "450", end: "150" } }, purchaseTerms: { [mint.key]: mint.latest }, prices: { Mint: "8" } }).shelf;
    expect(row(reopened, "Mint").latest).toEqual(mint.latest);
  });

  it("держит последнюю цену и фасовку после закрытия и отмечает отсутствие цены у других позиций", () => {
    const { shelf } = both({ purchaseMode: "packs", inv: {
      Sebero: { start: "400", end: "100" }, Лайм: { start: "100", end: "20" },
    }, prices: { Sebero: "6.6" }, purchaseTerms: { Sebero: { pricePerG: 12, packG: 50 } } });
    expect(row(shelf, "Sebero")).toMatchObject({ perG: 6.6, orderPacks: 4, orderRub: 2400 });
    expect(row(shelf, "Лайм")).toMatchObject({ orderG: 60, orderRub: null });
    expect(shelf).toMatchObject({ purchaseRub: 2400, purchaseQuoteMissing: 1 });
  });

  it("не просит заказывать, если полки хватает с запасом", () => {
    const r = row(computeShelf(state({ ...forecast, inv: { Sebero: { start: "0", end: "900" } } })), "Sebero");
    expect(r.used).toBe(100);
    expect(r.perDay).toBeCloseTo(100 / 30, 9);
    expect(r.toOrder).toBe(0);                  // 100 − 900 < 0 → 0, а не минус
  });

  it("без расхода не прогнозирует", () => {
    const r = row(computeShelf(state({ ...forecast, inv: { Sebero: { start: "0", end: "1000" } } })), "Sebero");
    expect(r.perDay).toBe(0);
    expect(r.daysLeft).toBe(null);
    expect(r.toOrder).toBe(0);
  });

  it("период меньше суток считает как сутки", () => {
    const r = row(computeShelf(state({ ...forecast, days: "0" })), "Sebero");
    expect(r.perDay).toBeCloseTo(600, 9);       // делим на 1 день, а не на 0
    expect(Number.isFinite(r.daysLeft)).toBe(true);
  });
});

/* ═══════════════════ 7. Уголь и чаши ═══════════════════ */

describe("уголь", () => {
  it("коробкой: цена коробки ÷ кубиков", () => {
    const { c } = both({ coalMode: "box", boxPrice: "1200", boxCoals: "96", coalsPerBowl: "7" });
    expect(c.coalUnit).toBeCloseTo(12.5, 9);
    expect(c.coal).toBeCloseTo(87.5, 9);
  });

  it("коробка без числа кубиков не роняет расчёт в бесконечность", () => {
    const { c } = both({ coalMode: "box", boxPrice: "1200", boxCoals: "", coalsPerBowl: "7" });
    expect(c.coalUnit).toBe(0);
    expect(c.coal).toBe(0);
    expect(Number.isFinite(c.total)).toBe(true);
  });

  it("поштучно берёт цену кубика как есть", () => {
    const { c } = both({ coalMode: "unit", coalPrice: "8,5", coalsPerBowl: "7" });
    expect(c.coalUnit).toBeCloseTo(8.5, 9);     // запятая как разделитель
    expect(c.coal).toBeCloseTo(59.5, 9);
  });
});

describe("чаши", () => {
  const bowls = [{ id: "b1", name: "Чаши", sum: "30000", qty: "60", months: "2" }];

  it("бой считается по цене одной чаши и добавляется к месячным", () => {
    const { c } = both({ bowls, breakQty: "4", hookahs: "2000" });
    expect(c.bowlUnit).toBeCloseTo(500, 9);        // 30 000 ÷ 60
    expect(c.bowlsPlanned).toBeCloseTo(15000, 9);  // 30 000 ÷ 2 мес
    expect(c.breakMonthly).toBeCloseTo(2000, 9);   // 4 × 500
    expect(c.bowlsMonthly).toBeCloseTo(17000, 9);
    expect(c.bowls).toBeCloseTo(8.5, 9);           // 17 000 ÷ 2000
  });

  it("без числа штук бой не считается, но партия — считается", () => {
    const { c } = both({
      bowls: [{ id: "b1", name: "Чаши", sum: "30000", qty: "", months: "2" }],
      breakQty: "4", hookahs: "2000",
    });
    expect(c.bowlUnit).toBe(0);
    expect(c.breakMonthly).toBe(0);
    expect(c.bowlsMonthly).toBeCloseTo(15000, 9);
  });

  it("складывает несколько видов чаш", () => {
    const { c } = both({
      bowls: [
        { id: "b1", name: "Глина", sum: "30000", qty: "60", months: "2" },
        { id: "b2", name: "Фанел", sum: "12000", qty: "20", months: "3" },
      ],
      breakQty: "0", hookahs: "2000",
    });
    expect(c.bowlsPlanned).toBeCloseTo(15000 + 4000, 9);
    expect(c.bowlUnit).toBeCloseTo(42000 / 80, 9);   // общая сумма ÷ общее число штук
  });

  it("партия без срока не размазывается по месяцам", () => {
    const { c } = both({ bowls: [{ id: "b1", sum: "30000", qty: "60", months: "" }], breakQty: "0" });
    expect(c.bowlsPlanned).toBe(0);
    expect(Number.isFinite(c.total)).toBe(true);
  });
});

/* ═══════════════════ 8. Пустое, нули и мусор ═══════════════════ */

const finiteEverywhere = (obj, label) => {
  Object.entries(obj).forEach(([k, v]) => {
    if (typeof v === "number") {
      expect(Number.isNaN(v), `${label}.${k} = NaN`).toBe(false);
      expect(Number.isFinite(v), `${label}.${k} = ${v}`).toBe(true);
    }
  });
};

describe("пустое и нулевое", () => {
  it("в автоматическом режиме до первой цены остатка использует ручную цену", () => {
    const { c } = both({ gramSource: "auto", manualGram: "7,5" });
    expect(c.avgGram).toBe(7.5);
    expect(c.autoPriceFallback).toBe(true);
    expect(c.total).toBe(244.5);
    const freeStock = both({ gramSource: "auto", inv: { Лайм: { start: "100" } }, prices: { Лайм: "0" } }).c;
    expect(freeStock.avgGram).toBe(0);
    expect(freeStock.autoPriceFallback).toBe(false);
  });

  it("совсем пустой объект не даёт NaN и Infinity", () => {
    const shelf = computeShelf({});
    const c = computeCost({}, shelf);
    finiteEverywhere(shelf, "shelf");
    finiteEverywhere(c, "cost");
    expect(shelf.rows).toEqual([]);
    expect(c.total).toBe(0);
    expect(c.fc).toBe(0);
    expect(c.markup).toBe(0);
  });

  it("все поля нулями не дают NaN и Infinity", () => {
    const zero = {
      days: "0", hookahs: "0", gramsPerBowl: "0", manualGram: "0", gramSource: "manual",
      coalMode: "box", boxPrice: "0", boxCoals: "0", coalPrice: "0", coalsPerBowl: "0",
      bowls: [{ id: "b1", sum: "0", qty: "0", months: "0" }],
      breakQty: "0", supplies: [{ id: "s1", cost: "0" }], price: "0",
      factHookahs: "0", arrivals: [], inv: {}, prices: {},
    };
    const shelf = computeShelf(zero);
    const c = computeCost(zero, shelf);
    finiteEverywhere(shelf, "shelf");
    finiteEverywhere(c, "cost");
    expect(c.hookahs).toBe(1);        // на ноль не делим
    expect(c.total).toBe(0);
  });

  it("пустые строки и мусор в полях читаются как ноль", () => {
    const junk = {
      days: "", hookahs: "abc", gramsPerBowl: "  ", manualGram: "—", gramSource: "manual",
      coalPrice: "не знаю", coalsPerBowl: null, price: undefined,
      bowls: [{ id: "b1", sum: "тридцать тысяч", qty: "-", months: "два" }],
      supplies: [{ id: "s1", cost: "" }],
      arrivals: [{ id: "a1", name: "  ", grams: "abc", price: "xyz" }],
      inv: {}, prices: {},
    };
    const shelf = computeShelf(junk);
    const c = computeCost(junk, shelf);
    finiteEverywhere(shelf, "shelf");
    finiteEverywhere(c, "cost");
    expect(c.total).toBe(0);
    expect(shelf.rows[0].name).toBe("—");   // безымянный приход не теряется
  });

  it("аромат без прихода и без пересчёта не ломает полку", () => {
    const shelf = computeShelf(state({ arrivals: [], inv: { Grape: {} }, prices: {} }));
    finiteEverywhere(shelf, "shelf");
    const r = row(shelf, "Grape");
    expect(r.perG).toBe(0);
    expect(r.stockNow).toBe(0);
    expect(r.daysLeft).toBe(null);
  });

  it("числа с запятой и пробелами разбираются", () => {
    expect(n("1 234,5")).toBeCloseTo(1234.5, 9);
    expect(n("8,5")).toBeCloseTo(8.5, 9);
    expect(n(null)).toBe(0);
    expect(n(undefined)).toBe(0);
    expect(n(NaN)).toBe(0);
    expect(n(Infinity)).toBe(0);
  });
});

/* ═══════════════════ 9. Ошибки в пересчёте ═══════════════════ */

describe("отрицательный расход", () => {
  it("исключает ошибочный замер из себестоимости и объёма реализации", () => {
    const { shelf } = both({
      arrivals: [{ name: "Mint", grams: "100", price: "1000" }, { name: "Melon", grams: "100", price: "1000" }],
      inv: { Mint: { end: "500" }, Melon: { end: "50" } },
    });
    expect(shelf.hasNegative).toBe(true);
    expect(shelf.usedG).toBe(50);
    expect(shelf.usedRub).toBe(500);
    expect(shelf.stockG).toBe(150);
  });

  it("поднимает флаг hasNegative", () => {
    const shelf = computeShelf(state({
      inv: { Grape: { start: "0", end: "500" } },                          // осталось больше, чем было
      arrivals: [{ id: "a1", name: "Grape", grams: "100", price: "800" }],
    }));
    expect(row(shelf, "Grape").used).toBe(-400);
    expect(shelf.hasNegative).toBe(true);
  });

  it("на нормальных цифрах флаг не поднимается", () => {
    const shelf = computeShelf(state({
      inv: { Grape: { start: "100", end: "40" } },
      arrivals: [{ id: "a1", name: "Grape", grams: "100", price: "800" }],
    }));
    expect(shelf.hasNegative).toBe(false);
  });

  it("не поднимается на непересчитанном аромате", () => {
    const shelf = computeShelf(state({
      inv: { Grape: { start: "0" } },
      arrivals: [{ id: "a1", name: "Grape", grams: "100", price: "800" }],
    }));
    expect(shelf.hasNegative).toBe(false);
  });
});

describe("длительность пересчёта и заказа", () => {
  const input = {
    days: "30", purchaseDays: "42", purchaseMode: "packs",
    arrivals: [{ name: "Лайм", grams: "1000", price: "8000", packG: "100" }],
    inv: { Лайм: { end: "400" } },
  };
  const measure = patch => computeShelf({ ...input, ...patch });

  it("не выдаёт однодневный прогноз за пустой или ошибочный период", () => {
    expect(measure({}).purchaseRub).toBe(4000);
    for (const days of ["", " ", "0", "0,5", "3о", "3,0,0", "-2"]) {
      const shelf = measure({ days });
      expect(shelf).toMatchObject({ invalidDays: true, usedG: 600, stockG: 400, purchaseRub: null });
      expect(shelf.rows[0]).toMatchObject({ toOrder: null, orderG: null, orderPacks: null, orderRub: null });
    }
  });

  it("отличает пустой срок заказа от ошибочного и учитывает дробные сутки", () => {
    for (const purchaseDays of ["-1", "0", "0,5", "2а", "4/2"]) {
      const shelf = measure({ purchaseDays });
      expect(shelf).toMatchObject({ invalidDays: false, invalidPurchaseDays: true, purchaseRub: null });
      expect(shelf.rows[0]).toMatchObject({ daysLeft: 20, toOrder: null });
    }
    expect(measure({ purchaseDays: "" })).toMatchObject({ purchaseDays: 30, purchaseRub: 1600 });
    expect(measure({ days: "30,5", purchaseDays: "" })).toMatchObject({ purchaseDays: 30.5, purchaseRub: 1600 });
    expect(measure({ purchaseDays: "45,5" })).toMatchObject({ purchaseDays: 45.5, purchaseRub: 4800 });
  });
});

describe("продажи по кассе", () => {
  const sold = (factHookahs, grams = "1000", manualGram = "8") => both({
    factHookahs, gramsPerBowl: "24", gramSource: "manual", manualGram,
    arrivals: [{ name: "Лайм", grams, price: "8000" }], inv: { Лайм: { end: "0" } },
  }).c;

  it("не считает по обрывку числа, долям кальяна или отрицательному количеству", () => {
    for (const raw of ["4о", "4/0", "40,5", "0,1", "-40", "4.4.4", "40 20", "9 007 199 254 740 992"]) {
      expect(sold(raw), raw).toMatchObject({ invalidFactHookahs: true, factHookahs: 0, factGrams: 0, deltaRub: 0 });
    }
  });

  it("разрешает пропуск, ноль и целое число из кассовой выгрузки", () => {
    for (const raw of [undefined, "", " ", 0, "0"]) {
      expect(sold(raw)).toMatchObject({ invalidFactHookahs: false, factHookahs: 0, factGrams: 0, deltaRub: 0 });
    }
    for (const raw of [40, "40", "40,00", "40 шт."]) {
      expect(sold(raw)).toMatchObject({ invalidFactHookahs: false, factHookahs: 40, factGrams: 25, deltaRub: 320 });
    }
    expect(sold("1 000 шт").factHookahs).toBe(1000);
  });

  it("сверяет с общей нормой до деления и сохраняет копейку при расхождении в обе стороны", () => {
    expect(r2(sold("2", "48,01", "8,50").deltaRub)).toBe(0.09);
    expect(r2(sold("2", "47,99", "8,50").deltaRub)).toBe(-0.09);
    expect(sold("2", "48,001", "8").deltaRub).toBeCloseTo(0.008, 10);
  });
});
