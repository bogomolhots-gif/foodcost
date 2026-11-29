import { expect, it } from 'vitest';
import { DEFAULTS, computeCost, computeShelf } from './calc.js';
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
