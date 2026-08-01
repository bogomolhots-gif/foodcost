/* ══════════════════════════════════════════════════════════
   FOOD COST · чистая математика
   Ни React, ни DOM, ни Telegram — только числа.
   Вынесено из App.jsx как есть, чтобы можно было тестировать.
   ══════════════════════════════════════════════════════════ */

export const n = (v) => {
  const x = parseFloat(String(v ?? "").replace(",", ".").replace(/\s/g, ""));
  return isFinite(x) ? x : 0;
};
export const filled = (v) => v !== undefined && v !== null && String(v).trim() !== "";
export const r2 = (x) => Math.round((isFinite(x) ? x : 0) * 100) / 100;

/* Полка: по каждому аромату — цена грамма, реализация, остаток, запас в днях.
   Цена грамма — скользящее среднее:
   (остаток на начало × прошлая цена + сумма приходов) / (остаток на начало + вес приходов) */
export function computeShelf(d) {
  const inMap = new Map();
  (d.arrivals || []).forEach((a) => {
    const name = String(a.name || "").trim() || "—";
    const cur = inMap.get(name) || { g: 0, rub: 0, brand: "" };
    cur.g += n(a.grams);
    cur.rub += n(a.price);
    if (a.brand) cur.brand = a.brand;
    inMap.set(name, cur);
  });

  const names = new Set([...inMap.keys(), ...Object.keys(d.inv || {})]);
  const days = Math.max(n(d.days), 1);

  const rows = [...names].map((name) => {
    const a = inMap.get(name) || { g: 0, rub: 0, brand: "" };
    const iv = (d.inv || {})[name] || {};
    const prevPrice = n((d.prices || {})[name]);
    const startG = n(iv.start);
    const endG = n(iv.end);
    const counted = filled(iv.end);

    const baseG = startG + a.g;
    const perG = baseG > 0 ? (startG * prevPrice + a.rub) / baseG : prevPrice;

    const used = counted ? startG + a.g - endG : 0;
    const stockNow = counted ? endG : startG + a.g;
    const perDay = counted && used > 0 ? used / days : 0;

    return {
      name, brand: a.brand, inG: a.g, inRub: a.rub, startG, endG, counted,
      perG, used, usedRub: used * perG,
      stockNow, stockRub: stockNow * perG,
      perDay,
      daysLeft: perDay > 0 ? stockNow / perDay : null,
      toOrder: perDay > 0 ? Math.max(perDay * days - stockNow, 0) : 0,
    };
  });

  rows.sort((x, y) => (y.used - x.used) || (y.inG - x.inG) || x.name.localeCompare(y.name));

  const countedRows = rows.filter((r) => r.counted);
  const usedG = countedRows.reduce((s, r) => s + r.used, 0);
  const usedRub = countedRows.reduce((s, r) => s + r.usedRub, 0);
  const inG = rows.reduce((s, r) => s + r.inG, 0);
  const inRub = rows.reduce((s, r) => s + r.inRub, 0);

  return {
    rows,
    anyCounted: countedRows.length > 0,
    hasNegative: rows.some((r) => r.counted && r.used < 0),
    inG, inRub,
    stockG: rows.reduce((s, r) => s + r.stockNow, 0),
    stockRub: rows.reduce((s, r) => s + r.stockRub, 0),
    usedG, usedRub,
    avgSold: usedG > 0 ? usedRub / usedG : 0,
    avgStock: inG > 0 ? inRub / inG : 0,
  };
}

/* Себестоимость одного кальяна */
export function computeCost(d, shelf) {
  const hookahs = Math.max(n(d.hookahs), 1);
  const gramsPerBowl = n(d.gramsPerBowl);

  const avgAuto = shelf.anyCounted ? shelf.avgSold : shelf.avgStock;
  const avgGram = d.gramSource === "auto" ? avgAuto : n(d.manualGram);

  const coalUnit = d.coalMode === "box"
    ? (n(d.boxCoals) > 0 ? n(d.boxPrice) / n(d.boxCoals) : 0)
    : n(d.coalPrice);

  const bowlSum = (d.bowls || []).reduce((s, b) => s + n(b.sum), 0);
  const bowlQty = (d.bowls || []).reduce((s, b) => s + n(b.qty), 0);
  const bowlUnit = bowlQty > 0 ? bowlSum / bowlQty : 0;
  const bowlsPlanned = (d.bowls || []).reduce(
    (s, b) => s + (n(b.months) > 0 ? n(b.sum) / n(b.months) : 0), 0);
  const breakMonthly = n(d.breakQty) * bowlUnit;
  const bowlsMonthly = bowlsPlanned + breakMonthly;

  const suppliesMonthly = (d.supplies || []).reduce((s, x) => s + n(x.cost), 0);

  const tobacco = avgGram * gramsPerBowl;
  const coal = n(d.coalsPerBowl) * coalUnit;
  const bowls = bowlsMonthly / hookahs;
  const supplies = suppliesMonthly / hookahs;
  const total = tobacco + coal + bowls + supplies;

  const price = n(d.price);
  const factHookahs = n(d.factHookahs);
  const factGrams = factHookahs > 0 && shelf.anyCounted ? shelf.usedG / factHookahs : 0;
  const deltaG = factGrams > 0 ? factGrams - gramsPerBowl : 0;

  return {
    hookahs, gramsPerBowl, avgGram, avgAuto, coalUnit, bowlUnit,
    bowlsPlanned, breakMonthly, bowlsMonthly, suppliesMonthly,
    tobacco, coal, bowls, supplies, total,
    price,
    margin: price - total,
    fc: price > 0 ? (total / price) * 100 : 0,
    markup: total > 0 && price > 0 ? (price / total - 1) * 100 : 0,
    factHookahs, factGrams, deltaG,
    deltaRub: deltaG * factHookahs * avgGram,
    hookahsByTobacco: gramsPerBowl > 0 ? shelf.usedG / gramsPerBowl : 0,
    monthTobaccoG: hookahs * gramsPerBowl,
    monthTobaccoRub: hookahs * tobacco,
    monthCoal: hookahs * coal,
    monthTotal: hookahs * total,
    monthRevenue: hookahs * price,
    monthProfit: hookahs * (price - total),
  };
}

/* Значения по умолчанию — то, что приложение показывает на старте */
export const DEFAULTS = {
  profile: null,          // {venue, role, name, phone, consent, tgId, tgUser, createdAt}
  arrivals: [], inv: {}, prices: {},
  days: "30",
  gramSource: "manual", manualGram: "8",
  gramsPerBowl: "24",
  coalMode: "unit", coalPrice: "8", boxPrice: "", boxCoals: "", coalsPerBowl: "7",
  hookahs: "2000", factHookahs: "",
  bowls: [{ id: "b1", name: "Чаши", sum: "30000", qty: "", months: "2" }],
  breakQty: "0",
  supplies: [
    { id: "s1", name: "Моющее средство", cost: "1000" },
    { id: "s2", name: "Ершики", cost: "1000" },
  ],
  price: "900",
  seenDemo: false,
  history: [],            // закрытые периоды, свежие сверху
  queue: [],              // отчёты, которые не ушли в админку
};
