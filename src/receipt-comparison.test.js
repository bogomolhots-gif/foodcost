import { describe, expect, it } from 'vitest';
import { computeShelf, DEFAULTS, receiptFlavor } from './calc.js';
import { receiptTotals } from './station-catalog.js';
import { exportCalculations, readCalculations, restoreCalculations, switchVenue } from './stations.js';
import { compareReceipt, receiptBenchmarks } from './receipt-comparison.js';

const item = receiptFlavor({ name: 'Мята', brand: 'Сад · Первая' });
const other = receiptFlavor({ name: 'Мята', brand: 'Сад · Вторая' });
const receipt = { ...item, id: 'one', grams: '100', price: '800', packG: '100', purchaseDate: '2026-12-29' };
const station = { ...DEFAULTS, profile: { venue: 'Север', consent: true }, seenDemo: true,
  arrivals: [receipt], inv: { [item.key]: { start: '100', end: '73' } }, prices: { [item.key]: '6' } };
const total = receiptTotals({ packG: '125', packPrice: '937,50', packs: '2' });
const find = (data, aroma = item) => receiptBenchmarks(aroma, computeShelf(data), data);

describe('Сравнение в форме поставки', () => {
  it('сопоставляет одни и те же граммы, разделяет среднюю цену полки и последнюю покупку', () => {
    const before = JSON.stringify(station);
    const ref = find(station);
    expect(ref.shelf.rate).toBe(7);
    expect(ref.purchase).toMatchObject({ rate: 8, date: '2026-12-29' });
    expect(compareReceipt(total, ref.shelf, ref.bowlG)).toEqual({
      batch: { before: 1750, next: 1875, delta: 125 }, bowl: { before: 168, next: 180, delta: 12 },
    });
    expect(compareReceipt(total, ref.purchase, ref.bowlG)).toEqual({
      batch: { before: 2000, next: 1875, delta: -125 }, bowl: { before: 192, next: 180, delta: -12 },
    });
    expect(JSON.stringify(station)).toBe(before);
  });

  it('не округляет ставку до умножения, вычитает округлённые суммы в копейках', () => {
    const one = receiptTotals({ packs: '1', packG: '3', packPrice: '1' });
    expect(compareReceipt(one, { rate: 0.335 }, 3)).toEqual({
      batch: { before: 1.01, next: 1, delta: -0.01 }, bowl: { before: 1.01, next: 1, delta: -0.01 },
    });
    const fractional = receiptTotals({ packs: '3', packG: '0,1', packPrice: '0,51' });
    expect(compareReceipt(fractional, { rate: 5.01 }, 13.5)).toEqual({
      batch: { before: 1.5, next: 1.53, delta: 0.03 }, bowl: { before: 67.64, next: 68.85, delta: 1.21 },
    });
    expect(compareReceipt(total, { rate: 7.5 }, 24).batch.delta).toBe(0);
  });

  it('объединяет оплаченные строки одного документа, включая другую фасовку, пропускает бесплатные образцы', () => {
    const data = { ...DEFAULTS, arrivals: [
      { ...receipt, invoiceId: 'inv' }, { ...receipt, id: 'two', invoiceId: 'inv', grams: '50', packG: '50', price: '250' },
      { ...receipt, id: 'sample', invoiceId: 'inv', price: '0' }, { ...receipt, id: 'second', price: '300' },
    ], invoices: [{ id: 'inv', purchaseDate: '2026-12-31', importedAt: '2027-01-03T00:00:00Z' }] };
    expect(find(data).purchase).toMatchObject({ rate: 7, date: '2026-12-31' });
    expect(find(data).shelf.rate).toBeCloseTo(1350 / 350);
  });

  it('не использует дату загрузки, исправления, закрытия или записи журнала как дату закупки', () => {
    const data = { ...station, arrivals: [{ ...receipt, invoiceId: 'old', correctedAt: '2026-12-31T12:56:00Z' }],
      invoices: [{ id: 'old', importedAt: '2026-12-30T12:00:00Z' }],
      history: [{ closedAt: '2027-01-01', avgGram: 144 }],
      actionLog: [{ kind: 'removed', product: item.name, cost: 33 }] };
    expect(find(data).purchase).toEqual({ rate: 8, date: null, carried: false });
    expect(find({ ...data, arrivals: [] }).purchase).toBeNull();
  });

  it('берёт последнюю по дате, при равенстве первую в списке, предупреждает о строках без даты', () => {
    const data = { ...station, arrivals: [{ ...receipt, purchaseDate: '2026-02-29', price: '1200' },
      receipt, { ...receipt, id: 'today', price: '500' }, { ...receipt, id: 'next', price: '1900', purchaseDate: '2026-01-10' }] };
    expect(find(data)).toMatchObject({ hasUndated: true, purchase: { rate: 8, date: '2026-12-29' } });
    data.purchaseTerms = { [item.key]: { pricePerG: '7,3', date: '2026-12-31' } };
    expect(find(data).purchase).toMatchObject({ rate: 7.3, date: '2026-12-31', carried: true });
  });

  it('учитывает сохранённые закупки после смены периода, восстановления и переключения точек', () => {
    const archived = { ...station, arrivals: [], purchaseTerms: { [item.key]: { pricePerG: 8, date: '2026-11-01' } },
      supplierPrices: [{ ...item, grams: 100, rubles: 750, date: '2026-12-01', supplier: 'Склад' }],
      venueArchives: [{ id: 'south', name: 'Юг', data: { ...DEFAULTS, arrivals: [{ ...receipt, price: '9900' }] } }] };
    const restored = restoreCalculations(station, readCalculations(JSON.parse(JSON.stringify(exportCalculations(archived)))));
    expect(find(restored).purchase).toEqual({ rate: 7.5, date: '2026-12-01', carried: true });
    const switched = switchVenue(restored, 'south');
    expect(find(switched).purchase?.rate).toBe(99);
    expect(find(switchVenue(switched, station.venueId))).toEqual(find(restored));
    expect(find({ ...station, arrivals: [], inv: {}, purchaseTerms: { [item.key]: { pricePerG: 5 } } }).purchase)
      .toEqual({ rate: 5, date: null, carried: true });
  });

  it('не подменяет линейку совпадающим названием, подложенным ключом или ценой из карточки каталога', () => {
    const data = { ...station, purchaseTerms: { Мята: { date: '2027-01-01', pricePerG: 24 } },
      supplierPrices: [{ ...other, key: item.key, date: '2027-01-01', grams: 200, rubles: 500 }] };
    const ref = find(data, { ...other, key: item.key, pricePerG: 9, latest: { pricePerG: 5 } });
    expect(ref.shelf.rate).toBeUndefined();
    expect(ref.purchase).toBeNull();
    expect(find(data).purchase.rate).toBe(8);
  });

  it('различает старые остатки без бренда, неполное начало и действительно нулевую цену', () => {
    const old = find({ ...station, inv: { Мята: { start: '100' } }, prices: { Мята: '5' } });
    expect(old.shelf.issue).toMatch(/линейка/u);
    expect(old.purchase.rate).toBe(8);
    expect(find({ ...station, prices: {} }).shelf.issue).toMatch(/остатка/u);
    const free = find({ ...station, arrivals: [{ ...receipt, price: '0' }], prices: { [item.key]: '0' } });
    expect(free.shelf.rate).toBe(0);
    expect(free.purchase).toBeNull();
    expect(compareReceipt(total, free.shelf, 24).bowl.delta).toBe(180);
  });

  it.each(['', '8 00', '10x', '-7', 'Infinity', '1e100', null])('не считает повреждённую сумму %s нулём или скидкой', price => {
    const data = { ...station, arrivals: [{ ...receipt, invoiceId: 'a', price }, { ...receipt, id: 'row', invoiceId: 'a' }] };
    const ref = find(data);
    expect(ref.damaged).toBe(true);
    expect(ref.purchase).toBeNull();
    expect(ref.shelf.rate).toBeUndefined();
  });

  it.each(['', '0', '-1', '1 8', '15/2', '999999999999999'])('при неизвестной закладке %s оставляет только партию', gramsPerBowl => {
    const ref = find({ ...station, gramsPerBowl });
    expect(ref.bowlG).toBeNull();
    expect(compareReceipt(total, ref.shelf, ref.bowlG)).toMatchObject({ bowl: null, batch: { delta: 125 } });
  });

  it('не возвращает ложную разницу при переполнении, ошибке или нулевой цене новой партии', () => {
    expect(find({ ...station, gramsPerBowl: '24,5 гр.' }).bowlG).toBe(24.5);
    expect(compareReceipt(total, { rate: Infinity }, 24)).toBeNull();
    expect(compareReceipt(total, { rate: 1e13 }, 24)).toBeNull();
    expect(compareReceipt(null, { rate: 2 }, 24)).toBeNull();
    expect(compareReceipt({ ...total, price: 0 }, { rate: 2 }, 24)).toBeNull();
  });
});
