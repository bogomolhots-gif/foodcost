import { describe, expect, it } from 'vitest';
import { receiptFlavor } from './calc.js';
import { collectSupplierPrices, dateForPurchaseForm, purchasePlanCsv, supplierOrderEstimate } from './supplier-prices.js';

const receipt = (patch) => ({ id: 'one', name: 'Mint', brand: 'B1', grams: '200', price: '2000', packG: '100', ...patch });
const stored = (patch) => ({ key: receiptFlavor(receipt()).key, name: 'Mint', brand: 'B1', supplier: 'Склад Север',
  date: '2026-10-25', grams: 200, rubles: 2000, packG: 100, ...patch });


describe('цены поставщиков', () => {
  it('оставляет последнюю дату покупки для каждого поставщика, бренда и фасовки', () => {
    const arrivals = [
      receipt({ id: 'old-entered-last', supplier: 'СКЛАД   СЕВЕР', purchaseDate: '2026-09-10', price: '900' }),
      receipt({ id: 'latest', supplier: 'Склад Север', purchaseDate: '2026-11-19', price: '2300' }),
      receipt({ id: 'another-pack', supplier: 'Склад Север', purchaseDate: '2026-11-20', packG: '200', price: '2150' }),
      receipt({ id: 'another-brand', brand: 'B2', supplier: 'Склад Север', purchaseDate: '2026-11-20', price: '2400' }),
      receipt({ id: 'provider-b', supplier: 'Склад Восток', purchaseDate: '2026-11-20', price: '2200' }),
      receipt({ id: 'invalid-date', supplier: 'Проверка', purchaseDate: '2026-11-31', price: '100' }),
      receipt({ id: 'anonymous', purchaseDate: '2026-11-20', price: '100' }),
    ];
    const prices = collectSupplierPrices([stored()], arrivals, []);
    expect(prices).toHaveLength(4);
    expect(prices.find(row => row.brand === 'B1' && row.supplier === 'Склад Север' && row.packG === 100))
      .toMatchObject({ date: '2026-11-19', rubles: 2300 });
    const later = collectSupplierPrices(prices, [], []);
    expect(later).toEqual(prices);
    expect(arrivals[0].supplier).toBe('СКЛАД   СЕВЕР');
  });

  it('складывает строки одной накладной и отделяет цену целой пачки от цены за грамм', () => {
    const arrivals = [
      receipt({ id: 'x1', invoiceId: 'invoice', grams: '100', price: '800' }),
      receipt({ id: 'x2', invoiceId: 'invoice', grams: '200', price: '1900' }),
      receipt({ id: 'x3', invoiceId: 'invoice', grams: '175', price: '1750' }),
    ];
    const prices = collectSupplierPrices([], arrivals, [{ id: 'invoice', supplier: 'Склад Восток', purchaseDate: '2026-11-19' }]);
    expect(prices).toEqual([
      stored({ supplier: 'Склад Восток', date: '2026-11-19', grams: 300, rubles: 2700 }),
      stored({ supplier: 'Склад Восток', date: '2026-11-19', grams: 175, rubles: 1750, packG: null }),
    ]);
    expect(supplierOrderEstimate(prices[0], 100.01)).toEqual({ packs: 2, grams: 200, rubles: 1800 });
    expect(supplierOrderEstimate(prices[1], 100.01)).toBeNull();
    expect(supplierOrderEstimate(prices[0], 100)).toEqual({ packs: 1, grams: 100, rubles: 900 });
  });

  it('использует календарную дату устройства', () => {
    expect(dateForPurchaseForm(new Date(2026, 10, 29, 0, 10))).toBe('2026-11-29');
  });
});


it('выгружает нужный вес, целые пачки, конечную сумму и дату цены', () => {
  const csv = purchasePlanCsv([
    {name:'Mint',brand:'Sebero',stockNow:150,perDay:10,toOrder:200,orderG:200,orderPacks:2,orderRub:1800,
      latest:{packG:100,supplier:'Склад; Восток', date:'2026-11-25'}},
    {name:'Лайм',brand:'',stockNow:0,perDay:2.5,toOrder:87.5,orderG:87.5,orderPacks:null,orderRub:null},
  ],35);
  expect(csv.startsWith('\uFEFFАромат;Бренд')).toBe(true);
  expect(csv.split('\n').slice(1)).toEqual([
    'Mint;Sebero;150;10;35;200;200;2;100;1800;"Склад; Восток";2026-11-25',
    'Лайм;;0;2,5;35;87,5;87,5;;;;;',
  ]);
});
