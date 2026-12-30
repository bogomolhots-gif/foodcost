import { expect, it } from 'vitest';
import { DEFAULTS, computeCost, computeShelf, computeMixQuote } from './calc.js';
import { computeMenuRecipes, menuRecipe, readMenuRecipes } from './menu.js';
import { exportCalculations, readCalculations, restoreCalculations, switchVenue } from './stations.js';

const original = { ...DEFAULTS, profile:{ venue:'Северная' }, arrivals:[
  {id:'m',name:'Mint',brand:'Sebero',grams:'200',price:'2000'},
  {id:'p',name:'Pinkman',brand:'Musthave',grams:'200',price:'4000'},
] };
const shelf = computeShelf(original);
const prices = computeCost(original,shelf);
const ingredients = shelf.rows.map(row => ({key:row.key,label:row.label,grams:row.name==='Mint'?'12,1':'12'}));
const bowl = menuRecipe({id:'known',name:'  Тёплый вечер  ',price:'1 000,00',parts:ingredients});

it('запас на рецепт учитывает ограничивающий аромат и целые чаши без округления веса', () => {
  const parts = [{key:'Лайм',grams:'12'}, {key:'Мята',grams:'8,3'}];
  const result = end => {
    const inventory = computeShelf({inv:{Лайм:{start:'100',end:'60'}, Мята:{start:'100',end}},
      prices:{Лайм:'6',Мята:'10'}});
    return computeMenuRecipes([{price:'600',parts}], inventory, prices)[0];
  };
  // 24.9 / 8.3 is 2.9999999999999996 in binary.
  expect(result('24,9')).toMatchObject({cost:219.5, remaining:380.5, capacity:{key:'Мята',count:3,stockG:24.9}});
  expect(result('24,899').capacity.count).toBe(2);
  expect(result('8,25')).toMatchObject({cost:219.5, capacity:{key:'Мята',count:0,stockG:8.25}});
  expect(result('0').capacity.count).toBe(0);
  expect(result('100').capacity).toMatchObject({key:'Лайм',count:5});
});

it('запас на рецепт не использует вместо замера расчётный остаток и не зависит от цены', () => {
  const parts = [{key:'Мята',label:'Мята',grams:'10'}];
  const quote = row => computeMixQuote(parts,computeShelf({inv:row ? {Мята:row} : {}}),prices);
  expect(quote({start:'100'}).capacity).toMatchObject({issue:'unmeasured',count:null});
  expect(quote({start:'100',end:'110'}).capacity).toMatchObject({issue:'invalid',count:null});
  expect(quote({start:'?',end:'0'}).capacity).toMatchObject({issue:'invalid',count:null});
  expect(quote(null).capacity).toMatchObject({issue:'missing',count:null});
  expect(quote({start:'100',end:'25'})).toMatchObject({total:null,capacity:{count:2}});
});

it('запас на рецепт не удваивает полку при повторе ингредиента в черновике', () => {
  const inventory = computeShelf({inv:{Мята:{start:'100',end:'18'}}});
  const mint = grams => ({key:'Мята',grams});
  expect(computeMixQuote([mint('5'),mint('4')],inventory,prices).capacity).toMatchObject({count:2,grams:9});
  expect(computeMixQuote([mint('')],inventory,prices).capacity).toBeNull();
  expect(computeMixQuote([],inventory,prices).capacity).toBeNull();
});

it('сохраняет точный рецепт и считает себестоимость по новой цене полки без изменения веса', () => {
  expect(bowl).toMatchObject({id:'known',name:'Тёплый вечер',price:'1000'});
  expect(computeMenuRecipes([bowl],shelf,prices)[0]).toMatchObject({ grams:24.1,cost:425.5,foodCost:42.55,remaining:574.5,menuPrice:1000 });
  const newShelf = computeShelf({ ...original, arrivals:[{ ...original.arrivals[0],id:'m2',price:'4000' },...original.arrivals] });
  expect(computeMenuRecipes([bowl],newShelf,prices)[0]).toMatchObject({ grams:24.1,cost:486,foodCost:48.6,remaining:514 });
  const missing = computeMenuRecipes([bowl],computeShelf({ ...original,arrivals:[] }),prices)[0];
  expect(missing).toMatchObject({ grams:24.1,cost:null,foodCost:null,remaining:null,menuPrice:1000 });
});

it('отбрасывает повреждённые составы и сохраняет меню в своём заведении и резервной копии', () => {
  expect(menuRecipe({...bowl,price:'-100'})).toBeNull();
  expect(menuRecipe({...bowl,parts:[ingredients[0],ingredients[0]]})).toBeNull();
  expect(menuRecipe({...bowl,parts:[{...ingredients[0],grams:'0'}]})).toBeNull();
  expect(menuRecipe({...bowl,price:''}).price).toBe('');
  expect(readMenuRecipes([bowl,{...bowl},{...bowl,id:'different',name:'тЁпЛый вечеР'}])).toEqual([bowl]);
  const second = switchVenue({...original,menuRecipes:[bowl]},'venue_two','Восточная');
  expect(second.menuRecipes).toEqual([]);
  const restored = restoreCalculations(second,readCalculations(exportCalculations(second)));
  expect(switchVenue(restored,'primary').menuRecipes).toEqual([bowl]);
});
