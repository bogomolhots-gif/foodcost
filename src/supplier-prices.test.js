import { describe, expect, it } from 'vitest';
import { computeShelf, receiptFlavor } from './calc.js';
import { buildPurchasePlan, collectSupplierPrices, dateForPurchaseForm, purchasePlanCsv, supplierOrderEstimate } from './supplier-prices.js';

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

  it('считает цену по всем строкам той же фасовки в свежей накладной, независимо от их порядка', () => {
    const invoices = ['new', 'other'].map(id => ({ id, supplier: 'Север', purchaseDate: '2026-11-25' }));
    const key = receiptFlavor(receipt()).key;
    const first = receipt({ invoiceId: 'new', grams: '100', price: '800' });
    const second = receipt({ id: 'two', invoiceId: 'new', grams: '200', price: '1900' });
    for (const [a, b] of [[first, second], [second, first]]) {
      const arrivals = [
        receipt({ id: 'older', purchaseDate: '2026-11-22', price: '750' }),
        a,
        receipt({ id: 'same-day', invoiceId: 'other', price: '4000' }),
        receipt({ id: 'other-brand', invoiceId: 'new', brand: 'B2', price: '2200' }),
        receipt({ id: 'other-pack', invoiceId: 'new', packG: '50', price: '500' }),
        receipt({ id: 'partial', invoiceId: 'new', grams: '175', price: '1750' }),
        b,
      ];
      const d = { invoices, arrivals, days: '30', inv: { [key]: { end: '450' } } };
      const shelf = computeShelf(d);
      const row = shelf.rows.find(item => item.key === key);
      expect(row).toMatchObject({ inG: 1075, inRub: 9700, orderG: 175, orderRub: 1575 });
      expect(row.latest).toEqual({ pricePerG: 9, packG: 100, date: '2026-11-25', supplier: 'Север' });
      const packed = computeShelf({ ...d, purchaseMode: 'packs' });
      const offer = collectSupplierPrices([], arrivals, invoices).find(o => o.key === key && o.packG === 100);
      const expected = supplierOrderEstimate(offer, row.toOrder);
      expect(packed.purchaseRub).toBe(expected.rubles);
      expect(packed.purchaseRub).toBe(1800);
    }
  });

  it('сохраняет приоритет отдельного ручного прихода и не угадывает фасовку при исправлении веса', () => {
    const d = { days: '30', purchaseMode: 'packs', inv: { Mint: { end: '50' } } };
    const separate = [receipt({ price: '1800' }), receipt({ id: 'two', price: '300' })];
    expect(computeShelf({ ...d, arrivals: separate }).purchaseRub).toBe(2700);
    const edited = receipt({ invoiceId: 'invoice', grams: '175', price: '1750' });
    const row = computeShelf({ ...d, arrivals: [edited] }).rows[0];
    expect(row).toMatchObject({ latest: { packG: null }, orderPacks: null, orderG: 75, orderRub: 750 });
    expect(edited.packG).toBe('100');
  });

  it('сводит длинную накладную до копейки перед расчётом цены за половину партии', () => {
    const arrivals = Array.from({ length: 18 }, (_, i) => receipt({ id: String(i), invoiceId: 'batch',
      grams: '62,5', packG: '62,5', price: i === 0 ? '199,98' : '199,97' }));
    const invoices = [{ id: 'batch', supplier: 'Север', purchaseDate: '2026-11-25' }];
    const [offer] = collectSupplierPrices([], arrivals, invoices);
    const shelf = computeShelf({ arrivals, invoices, days: '30', purchaseMode: 'packs', inv: { Mint: { end: '281,25' } } });
    expect(offer.rubles).toBe(3599.47);
    expect(supplierOrderEstimate(offer, 562.5).rubles).toBe(1799.74);
    expect(shelf).toMatchObject({ inRub: 3599.47, purchaseRub: 1799.74 });
  });

  it('учитывает бесплатный образец в остатках, но сохраняет цену оплаченных пачек для заказа', () => {
    const invoices = [{ id: 'batch', supplier: 'Север', purchaseDate: '2026-11-25' }];
    const sample = receipt({ invoiceId: 'batch', grams: '100', price: '0' });
    const paid = receipt({ id: 'two', invoiceId: 'batch', price: '1800' });
    const station = { invoices, days: '30', purchaseMode: 'packs', inv: { Mint: { end: '0' } } };
    for (const arrivals of [[sample, paid], [paid, sample]]) {
      const shelf = computeShelf({ ...station, arrivals });
      const [offer] = collectSupplierPrices([], arrivals, invoices);
      expect(shelf).toMatchObject({ inG: 300, inRub: 1800, avgStock: 6, purchaseRub: 2700 });
      expect(shelf.purchaseRub).toBe(supplierOrderEstimate(offer, 300).rubles);
    }
    expect(computeShelf({ ...station, arrivals: [sample] })).toMatchObject({ inG: 100, purchaseRub: 0 });
    expect(collectSupplierPrices([], [sample], invoices)).toEqual([]);
  });
});


it('проверка полноты заказа отделяет ошибки от пропущенных замеров и не считает пустые строки', () => {
  const shelf = computeShelf({days:'30', inv:{ Мята:{start:'100',end:'0'}, Лайм:{start:'5x'},
    Вишня:{start:'50'}, Пусто:{start:'0'}, Киви:{start:'5',end:'6'} }, prices:{Мята:'0'}});
  const plan = buildPurchasePlan(shelf);
  expect(plan.warning).toBe('Неполный заказ. С ошибкой веса — 2. Без замера — 1.');
  expect(plan.rows.map(row => row.name)).toEqual(['Мята']);
  const [header,line] = plan.csv.split('\n');
  expect(header.split(';').at(-1)).toBe('Проверка полки');
  expect(line.split(';')).toHaveLength(13);
  expect(line.split(';')[9]).toBe('0');
  expect(line.split(';')[12]).toBe(plan.warning);
});

it('проверка полноты заказа оставляет прежние 12 колонок при полном замере даже без цены', () => {
  const shelf = computeShelf({days:'3', purchaseDays:'1', inv:{Мята:{start:'5',end:'0'}, Лайм:{start:'45',end:'42'}}});
  const plan = buildPurchasePlan(shelf);
  expect(plan.warning).toBe('');
  expect(plan.csv).toBe(purchasePlanCsv(plan.rows,1));
  expect(plan.csv.split('\n')[1].split(';')).toEqual(['Мята','','0','1,67','1','1,67','1,67','','','','','']);
  expect(buildPurchasePlan(computeShelf({days:'', inv:{Мята:{start:'5',end:'0'}}})))
    .toMatchObject({ rows:[], csv:'' });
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
