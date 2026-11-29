import { expect, it } from 'vitest';
import { compareCostPeriods } from './cost-changes.js';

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
