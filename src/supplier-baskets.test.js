import { describe, expect, it } from 'vitest';
import { computeShelf, DEFAULTS } from './calc.js';
import { buildPurchasePlan, collectSupplierPrices } from './supplier-prices.js';
import { basketCsv, basketLineKey, basketOptions, compareBaskets, readSupplierConditions } from './supplier-baskets.js';
import { exportCalculations, readCalculations, restoreCalculations, switchVenue } from './stations.js';
import { inspectStation } from './station-recovery.js';

const receipt = (supplier, name, packG, rubles, patch = {}) =>
  ({ name, supplier, grams: packG, packG, rubles, date: '2026-12-29', ...patch });
const base = {
  ...DEFAULTS, days: '10', profile: { venue: 'Зал', consent: true },
  inv: { Мята: { start: '250', end: '50' }, Лайм: { start: '100', end: '20' } },
  supplierPrices: [
    receipt('Север', 'Мята', 100, 550), receipt('СЕВЕР', 'Мята', 150, 1200), receipt('Север', 'Лайм', 70, 400),
    receipt('Юг', 'Мята', 150, 1150), receipt('Юг', 'Лайм', 100, 500),
  ],
};
const empty = { delivery: '0', minimum: '0', freeFrom: '' };
const north = { delivery: '250', minimum: '1 400', freeFrom: '1600' };
const terms = { север: north, юг: empty };

function offers(values = {}) {
  const station = { ...base, ...values };
  return basketOptions(buildPurchasePlan(computeShelf(station)),
    collectSupplierPrices(station.supplierPrices, station.arrivals, station.invoices));
}
const northRow = (conditions, basket = offers()) =>
  compareBaskets(basket, { север: conditions }).rows.find(row => row.id === 'север');

describe('стоимость комплекта с доставкой', () => {
  it('учитывает целые пачки, одну доставку и порог бесплатной доставки включительно', () => {
    const basket = offers();
    expect(basket.requiredG).toBe(210);
    const comparison = compareBaskets(basket, terms);
    expect(comparison).toMatchObject({ ready: 2, differenceCents: 10000, rows: [
      { id: 'юг', goodsCents: 165000, totalCents: 165000, packedG: 250, surplusG: 40 },
      { id: 'север', goodsCents: 150000, deliveryCents: 25000, totalCents: 175000,
        packedG: 270, surplusG: 60, freeGapCents: 10000,
        suggestion: { item: { key: 'Мята' }, choice: { packG: 150 }, totalCents: 160000, deliveryCents: 0 } },
    ] });
    const switched = compareBaskets(basket, terms, new Map([[basketLineKey('север', 'Мята'), 150]]));
    expect(switched).toMatchObject({ ready: 2, differenceCents: 5000, rows: [
      { id: 'север', totalCents: 160000, deliveryCents: 0, surplusG: 10, suggestion: null },
      { id: 'юг', totalCents: 165000 },
    ] });
    expect(comparison.rows[1].lines.get('Мята').selected).toMatchObject({ packG: 100, packs: 2 });
    expect(compareBaskets(basket, terms).rows[0].id).toBe('юг');
  });

  it('не прибавляет доставку к минимуму и не дозаказывает товар', () => {
    const row = northRow({ ...north, minimum: '1 500,01' });
    expect(row).toMatchObject({ status: 'minimum', totalCents: null, gapCents: 1,
      suggestion: { totalCents: 160000 } });
    expect(basketCsv(row, 10)).toBe('');
    expect(northRow({ ...north, minimum: '1500' }).totalCents).toBe(175000);
    expect(northRow({ ...north, minimum: '1600,01' }).suggestion).toBeNull();
  });

  it('сравнивает все варианты по одним и тем же позициям, без автоматического выбора поставщика при равенстве', () => {
    const comparison = compareBaskets(offers(), { ...terms, север: { ...north, delivery: '150' } });
    expect(comparison).toMatchObject({ ready: 2, differenceCents: 0 });
    expect(compareBaskets(offers(), { юг: empty })).toMatchObject({ ready: 1, differenceCents: null });
  });

  it('берёт последнюю цену одной фасовки и при одинаковой сумме предпочитает меньший излишек', () => {
    const basket = offers({ supplierPrices: [...base.supplierPrices,
      receipt('Север', 'Мята', 150, 1100, { date: '2026-12-30' }),
      receipt('Север', 'Мята', 150, 90, { date: '2025-01-01' }),
      receipt('Север', 'Мята', 150, 30, { date: 'нет даты' }),
    ] });
    const row = northRow(empty, basket);
    expect(row.lines.get('Мята').choices).toHaveLength(2);
    expect(row.lines.get('Мята').selected).toMatchObject({ packG: 150, date: '2026-12-30', costCents: 110000 });
  });

  it('учитывает неполный ассортимент, неизвестную фасовку и разные бренды раздельно', () => {
    const basket = offers({ supplierPrices: [...base.supplierPrices,
      receipt('Восток', 'Мята', 250, 1),
      receipt('Восток', 'Лайм', 90, 50, { brand: 'Другой' }),
      receipt('Запад', 'Лайм', 70, 9), receipt('Запад', 'Мята', 250, 1, { grams: 145 }),
    ] });
    const result = compareBaskets(basket, { ...terms, восток: empty, запад: empty });
    expect(result.ready).toBe(2);
    expect(result.rows.slice(2)).toMatchObject([
      { id: 'восток', status: 'partial', totalCents: null, count: 1 },
      { id: 'запад', status: 'partial', totalCents: null, count: 1 },
    ]);
    expect(result.rows[2].lines.has('Лайм')).toBe(false);
    expect(result.rows[3].lines.get('Мята').reason).toBe('Нет фасовки');
    expect(basketCsv(result.rows[2], 10)).toBe('');
  });

  it('пересчитывает фасовку из потребности в граммах независимо от режима базового заказа', () => {
    const purchaseTerms = { Мята: { packG: 500, pricePerG: 1 } };
    const basket = offers({ purchaseTerms, purchaseMode: 'packs' });
    expect(northRow(north, basket).lines.get('Мята').selected).toMatchObject({ packs: 2, grams: 200 });
    expect(northRow(north, offers({ purchaseDays: '12' })).lines.get('Лайм').selected)
      .toMatchObject({ packs: 2, grams: 140 });
  });

  it('округляет сумму позиции один раз и отличает порог в одну копейку', () => {
    const basket = offers({ inv: { Мята: { start: '125', end: '0' } },
      supplierPrices: [receipt('Север', 'Мята', 62.5, 100.01, { grams: 250 })] });
    const row = northRow({ delivery: '0,01', minimum: '50,01', freeFrom: '50,02' }, basket);
    expect(row).toMatchObject({ goodsCents: 5001, deliveryCents: 1, totalCents: 5002, freeGapCents: 1 });
    expect(northRow({ delivery: ',5', minimum: '0', freeFrom: '50,01' }, basket).totalCents).toBe(5001);
  });

  it('блокирует сравнение при ошибках полки или пропущенном замере, не считает пустой план нулевым заказом', () => {
    for (const end of ['', '500', '1x']) {
      const basket = offers({ inv: { ...base.inv, Киви: { start: '100', end } } });
      expect(compareBaskets(basket, terms)).toMatchObject({ ready: 0, rows: [], review: true });
    }
    expect(offers({ inv: {} }).issue).toContain('нет позиций');
    expect(offers({ supplierPrices: [] }).issue).toContain('нет закупок');
  });

  it.each([{ delivery: '' }, { minimum: '' }, { minimum: '1 20' }, { delivery: '-10' }, { freeFrom: '0' },
    { freeFrom: '1e4' }, { minimum: '0.001' }, { delivery: '9999999999999999' }, { delivery: '300x' }])(
    'не считает пустое или ошибочное условие бесплатным №$#', patch => {
      const result = northRow({ ...north, ...patch });
      expect(result).toMatchObject({ status: 'terms', totalCents: null });
      expect(basketCsv(result, 10)).toBe('');
    });

  it('экранирует названия в CSV, включает доставку один раз и не дублирует сумму итогом', () => {
    const basket = offers({ inv: { '=2+2': { start: '10', end: '0' } },
      supplierPrices: [receipt('Склад; "А"', '=2+2', 20, 10.25)] });
    const row = compareBaskets(basket, { 'склад; "а"': { ...empty, delivery: '250' } }).rows[0];
    const lines = basketCsv(row, 10).split('\r\n');
    expect(lines[0].startsWith('\uFEFFПоставщик;')).toBe(true);
    expect(lines).toHaveLength(3);
    expect(lines[1]).toContain(`"Склад; ""А""";10;Товар;'=2+2;;2026-12-29;10;20;1;20;10,25`);
    expect(lines[2]).toContain(';Доставка;;;;;;;;250');
  });

  it('держит тарифы по заведениям и переносит в копию, не изменяя поставки', () => {
    const first = { ...base, supplierConditions: { север: north } };
    const second = switchVenue(first, 'two', 'Терраса');
    expect(second.supplierConditions).toEqual({});
    const restored = restoreCalculations(second,
      readCalculations(exportCalculations({ ...second, supplierConditions: { север: empty } })));
    expect(restored.supplierConditions.север).toEqual(empty);
    const previous = switchVenue(restored, base.venueId);
    expect(previous.supplierConditions.север).toEqual(north);
    expect(previous.supplierPrices).toHaveLength(base.supplierPrices.length);
    expect(compareBaskets(offers(previous), previous.supplierConditions).rows[0].totalCents).toBe(175000);
  });

  it('при восстановлении отличает незавершённое число от повреждённой записи условий', () => {
    const damaged = { ...base, supplierConditions: { север: { ...north, delivery: '1,' }, юг: { minimum: [] } } };
    expect(inspectStation(damaged).skipped).toEqual({ supplierConditions: 1 });
    expect(readSupplierConditions(damaged.supplierConditions)).toEqual({ север: { ...north, delivery: '1,' } });
    expect(readSupplierConditions(null)).toEqual({});
    expect(readSupplierConditions({ а: { ...empty, profile: { phone: '123' } } })).toEqual({});
  });
});
