import { expect, it } from 'vitest';
import { compareCostPeriods } from './cost-changes.js';
import { computeCost, computeShelf, DEFAULTS, r2 } from './calc.js';

it('разлагает изменение себестоимости между табаком и углём', () => {
  const previous = { total:256.5,tobacco:192,coal:56,bowls:7.5,supplies:1 };
  const current = { total:294.5,tobacco:216,coal:70,bowls:7.5,supplies:1 };
  expect(compareCostPeriods(previous,current)).toMatchObject({ before:256.5,now:294.5,delta:38,
    changes:[{key:'tobacco',label:'Табак',before:192,now:216,delta:24},{key:'coal',label:'Уголь',before:56,now:70,delta:14}],
    remainder:0,complete:true });
});

it('принимает старые периоды с общим итогом и сохраняет округления', () => {
  expect(compareCostPeriods({total:80},{total:70,coal:30})).toMatchObject({delta:-10,changes:[],complete:false,remainder:null});
  expect(compareCostPeriods({}, {total:70})).toBeNull();
  expect(compareCostPeriods({total:0,tobacco:0,coal:0,bowls:0,supplies:0},
    {total:4.09,tobacco:1.023,coal:1.023,bowls:1.023,supplies:1.023}).remainder).toBe(.01);
});

const planned = patch => {
  const state = { ...DEFAULTS, ...patch };
  return { ...computeCost(state, computeShelf(state)), coalsPerBowl: Number(state.coalsPerBowl) };
};

it('показывает отдельно цены, закладку, расход угля, месячный бюджет и влияние объёма', () => {
  const previous = planned({});
  const current = planned({ manualGram: '9', gramsPerBowl: '25', coalPrice: '9', coalsPerBowl: '6',
    supplies: [{ cost: '3000' }], hookahs: '1000' });
  const { factors, delta } = compareCostPeriods(previous, current);
  expect(Object.fromEntries(factors.map(row => [row.label, row.delta]))).toEqual({
    'Цена грамма': 24, 'Вес закладки': 9, 'Цена кубика': 7, 'Расход угля': -9,
    'Чаши и расходники': 0.5, 'План продаж': 9,
  });
  expect(factors[0].label).toBe('Цена грамма');
  expect(delta).toBe(40.5);
});

it('не прячет встречные изменения при прежнем итоге и не восстанавливает число кубиков из старой суммы', () => {
  const previous = planned({});
  delete previous.coalsPerBowl;
  const same = compareCostPeriods(previous, planned({ manualGram: '12', gramsPerBowl: '16' }));
  expect(same.delta).toBe(0);
  expect(same.factors.map(row => row.delta)).toEqual([96, -96]);
  const more = compareCostPeriods(previous, planned({ coalPrice: '9' }));
  expect(more.factors).toMatchObject([{ label: 'Уголь суммарно', delta: 7 }]);
  expect(compareCostPeriods({ ...previous, hookahs: 0 }, planned({})).factors).toBeNull();
  expect(compareCostPeriods({ ...previous, total: 1 }, planned({})).factors).toBeNull();
  expect(compareCostPeriods({ total: 10 }, planned({})).factors).toBeNull();
});

it('сходится до копейки с фактической разницей округлённых расчётов при дробных весах', () => {
  for (let i = 1; i < 80; i++) {
    const first = planned({ gramsPerBowl: 13.5, manualGram: 5.01, hookahs: i * 19 });
    const next = planned({ gramsPerBowl: 21.3, manualGram: 4.1234, hookahs: i * 21, coalPrice: 8.101 });
    const { factors, remainder, delta } = compareCostPeriods(first, next);
    expect(r2(factors.reduce((sum, item) => sum + item.delta, remainder))).toBe(delta);
  }
});
