import { expect, it } from "vitest";
import { computeCost, computeShelf, computeMixQuote, DEFAULTS, invalidCostInputs, coalPurchasePlan, r2 } from "./calc.js";
import { computeMenuRecipes } from "./menu.js";
import { previewInvoice } from "./invoice.js";
import { venueComparison, venueComparisonCsv } from "./stations.js";
import { purchasePlanCsv } from "./supplier-prices.js";

it("округляет строку накладной до копеек после умножения веса на цену", () => {
  const { items } = previewInvoice({
    headerRow: 0, colName: "0", colQty: "1", colSum: "2", unit: "g", priceMode: "unit",
    grid: [["Аромат", "Вес, г", "Цена"], ["Лайм", "13,5", "5,01"], ["Груша", "17,5", "5,39"]],
  }, () => "row");
  expect(items.map(row => row.price)).toEqual(["67.64", "94.33"]);
  expect(computeShelf({ arrivals: items }).inRub).toBe(161.97);
  expect(r2(67.6349999)).toBe(67.63);
  expect(r2(1.005)).toBe(1.01);
});

it("замер равного остатка не означает перерасход при дробных поставках", () => {
  const arrivals = Array.from({length: 23}, () => ({ name: "Лайм", grams: "125,1", price: "750,01" }));
  const measure = end => computeShelf({ arrivals, inv: { Лайм: { end } } });
  expect(measure("2877,3")).toMatchObject({ hasNegative: false, usedG: 0, usedRub: 0, stockG: 2877.3 });
  expect(measure("2877,31").hasNegative).toBe(true);
  expect(measure("2877,29").usedG).toBe(.01);
});

it("ровно 0,01 г дефицита попадает в заказ и CSV, меньший дефицит остаётся за порогом", () => {
  const order = grams => computeShelf({ days: "1", purchaseDays: "1", purchaseMode: "packs",
    arrivals: [{ name: "Лайм", grams, price: "799,92", packG: "33,33" }], inv: { Лайм: { end: "49,99" } } });
  const result = order("99,99");
  expect(result.rows[0]).toMatchObject({ toOrder: .01, orderPacks: 1, orderG: 33.33 });
  expect(result.purchaseRub).toBeCloseTo(266.64, 9);
  expect(purchasePlanCsv(result.rows, 1)).toContain(";0,01;33,33;1;33,33;266,64;");
  expect(order("99,9899").purchaseRub).toBe(0);
});

it("оценивает вес из заказа и складывает экспортируемые суммы строк без потери точности прогноза", () => {
  const arrivals = ["A", "B", "C"].map(name => ({ name, grams: "100", price: "1000" }));
  const inv = Object.fromEntries(arrivals.map(({name}) => [name, {end:"0"}]));
  const shelf = computeShelf({arrivals, inv, days:"3", purchaseDays:"1"});
  const csv = purchasePlanCsv(shelf.rows, 1).split("\n").slice(1);
  expect(shelf.rows[0].toOrder).toBeCloseTo(100 / 3, 10);
  expect(shelf.rows[0].orderG).toBe(33.33);
  expect(csv.map(line => line.split(";")[9])).toEqual(["333,3", "333,3", "333,3"]);
  expect(shelf.purchaseRub).toBe(999.90);
});

it("себестоимость и остаток в меню и сравнении дают ровно цену, месяц сохраняет полную точность", () => {
  const state = { ...DEFAULTS, profile:{ venue:"Зал" }, seenDemo:true, price:"1000", manualGram:"7,01",
    hookahs:"2000", gramsPerBowl:"13,5", arrivals:[{ name:"Лайм", grams:"100", price:"701" }] };
  const shelf=computeShelf(state), cost=computeCost(state,shelf);
  const parts=[{key:"Лайм",grams:"13,5"}];
  const quote=computeMixQuote(parts,shelf,cost);
  expect(quote.total).toBeCloseTo(159.135,9);
  expect(cost.monthTotal).toBeCloseTo(318270,8);
  expect(cost.monthProfit).toBeCloseTo(1681730,8);
  const dish = computeMenuRecipes([{price:state.price,parts}],shelf,cost)[0];
  expect(dish).toMatchObject({cost:159.14,remaining:840.86});
  expect(r2(cost.margin)).toBe(840.86);
  const comparison=venueComparison(state);
  expect(venueComparisonCsv(comparison)).toContain("Зал;159,14;1000;15,91;840,86;");
});

it("делители проверяются только в активных статьях расчёта", () => {
  const issues = patch => {
    const d = { ...DEFAULTS, ...patch };
    return invalidCostInputs(d, computeCost(d, computeShelf(d)));
  };
  for (const value of ["", "0", "0,5"]) expect(issues({ hookahs: value })).not.toHaveLength(0);
  for (const value of ["", "0"]) {
    expect(issues({ coalMode: "box", boxPrice: "1200", boxCoals: value })).not.toHaveLength(0);
    expect(issues({ bowls: [{ sum: "100", months: value }] })).not.toHaveLength(0);
  }
  expect(issues({ coalMode: "unit", boxPrice: "1200", boxCoals: "" })).toEqual([]);
  expect(issues({ coalMode: "box", boxPrice: "1200", coalsPerBowl: "0" })).toEqual([]);
  expect(issues({ bowls: [{ sum: "1200", months: "0,5" }, { sum: "", months: "" }] })).toEqual([]);
});

it("делители боя учитывают каждую платную партию и обновляются при удалении строки", () => {
  const first = { name: "Первая", sum: "30000", qty: "", months: "2" };
  const last = { name: "Вторая", sum: "1200", qty: "3", months: "1" };
  const calc = bowls => {
    const d = { ...DEFAULTS, breakQty: "2", bowls };
    const cost = computeCost(d, computeShelf(d));
    return { errors: invalidCostInputs(d, cost), amount: cost.breakMonthly };
  };
  const partial = calc([first, last]);
  expect(partial.errors.join(" ")).toContain("Первая");
  expect(partial.amount).toBe(0);
  expect(calc([last])).toEqual({ errors: [], amount: 800 });
  expect(calc([{ ...first, qty: "49" }, last])).toEqual({ errors: [], amount: 1200 });
});

it("не превращает незаполненную закупку в бесплатный уголь", () => {
  const issues = patch => {
    const data = { ...DEFAULTS, coalMode: "box", ...patch };
    return invalidCostInputs(data, computeCost(data, computeShelf(data)));
  };
  expect(issues({})).toContain("Цена коробки");
  expect(issues({ boxCoals: "72" })).toEqual(["Цена коробки"]);
  expect(issues({ boxPrice: "950 ₽", boxCoals: "0,5" })).toEqual(["Кубиков в коробке (целое число от 1)"]);
  expect(issues({ coalMode: "unit", coalPrice: "" })).toEqual(["Цена одного кубика"]);
  expect(issues({ coalMode: "unit", coalsPerBowl: "" })).toEqual(["Кубиков на чашу"]);
  expect(issues({ coalMode: "unit", coalPrice: "0" })).toEqual([]);
  expect(issues({ coalsPerBowl: "0" })).toEqual([]);
  expect(issues({ boxPrice: "950 ₽", boxCoals: "72", coalsPerBowl: "3,5" })).toEqual([]);
});

it("отдельно считает расход и закупку целыми коробками без двойного округления", () => {
  const box = { ...DEFAULTS, coalMode: "box", boxCoals: "72", boxPrice: "1 200 ₽", hookahs: "10" };
  const cost = computeCost(box, computeShelf(box));
  expect(r2(cost.coal)).toBe(116.67);
  expect(r2(cost.monthCoal)).toBe(1166.67);
  expect(coalPurchasePlan(box)).toEqual({ required: 70, boxes: 1, left: 2, cash: 1200 });
  expect(coalPurchasePlan({ ...box, boxPrice: "950,05", coalsPerBowl: "7,25" }))
    .toEqual({ required: 73, boxes: 2, left: 71, cash: 1900.1 });
  expect(coalPurchasePlan({ ...box, boxCoals: "7", coalsPerBowl: "0,07", hookahs: "100" }).boxes).toBe(1);
  expect(coalPurchasePlan({ ...box, boxCoals: "7", coalsPerBowl: "0,070001", hookahs: "100" }).boxes).toBe(2);
  for (const patch of [{ boxPrice: "" }, { boxCoals: "0,5" }, { coalsPerBowl: "0" },
    { hookahs: "" }, { coalMode: "unit" }, { boxPrice: "1e10" }]) expect(coalPurchasePlan({ ...box, ...patch })).toBeNull();
});

it("отличает незавершённую закладку и цену от бесплатной партии и цены с полки", () => {
  const issues = patch => {
    const data = { ...DEFAULTS, ...patch };
    return invalidCostInputs(data, computeCost(data, computeShelf(data)));
  };
  for (const empty of ["", "  ", null]) {
    expect(issues({ manualGram: empty })).toEqual(["Цена грамма"]);
    expect(issues({ gramSource: "auto", manualGram: empty })).toEqual(["Цена грамма"]);
    expect(issues({ gramsPerBowl: empty })).toEqual(["Закладка в чашу"]);
  }
  expect(issues({ gramSource: "auto", manualGram: "", arrivals: [{ name: "Лайм", price: "0", grams: "50" }] })).toEqual([]);
  expect(issues({ manualGram: "0" })).toEqual([]);
  expect(issues({ manualGram: "8,50 ₽", gramsPerBowl: "19,5 г" })).toEqual([]);
  const state = { ...DEFAULTS, profile: { venue: "Проверка" }, seenDemo: true, gramsPerBowl: "" };
  expect(venueComparison(state)[0]).toMatchObject({ cost: null, margin: null, foodCost: null });
});

it("отличает расходник без цены от нулевой суммы и пустой новой строки", () => {
  const check = (name, cost) => {
    const data = { ...DEFAULTS, profile: { venue: "Проверка" }, seenDemo: true,
      supplies: [{ id: "s1", name, cost }] };
    return { issues: invalidCostInputs(data, computeCost(data, computeShelf(data))), result: venueComparison(data)[0] };
  };
  for (const cost of ["", "  ", null, undefined, "1 20,50 ₽", "1 2", "1 000,5о", "-10", "20 кг"]) {
    const { issues, result } = check("Фольга", cost);
    expect(issues.join(" "), String(cost)).toContain("Фольга");
    expect(result).toMatchObject({ cost: null, margin: null, foodCost: null });
  }
  for (const cost of ["0", 0, "0 ₽", "1 200,50 ₽", "1\u202f200.50 руб.", "1\u00a0200,50", "1200.5"]) {
    expect(check("Фольга", cost).issues, String(cost)).toEqual([]);
  }
  expect(check("", "").issues).toEqual([]);
  expect(check(" ", "   ").issues).toEqual([]);
  expect(check("", "1000").result.cost).toBe(256);
});

it("не склеивает части неверной суммы расходника пробелами", () => {
  for (const cost of ["1 20,50 ₽", "120 00", "1 200,5 0", "1\n200", "0 1"]) {
    const data = { ...DEFAULTS, supplies: [{ id: "s1", cost }] };
    expect(invalidCostInputs(data, computeCost(data, computeShelf(data))), cost).toHaveLength(1);
  }
});
