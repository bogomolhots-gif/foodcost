import { nonnegativeDecimal, r2 } from './calc.js';

const parts = [
  ['tobacco','Табак'], ['coal','Уголь'], ['bowls','Чаши'], ['supplies','Расходники'],
];

function amount(value) {
  const number = nonnegativeDecimal(value);
  if (number === null) return null;
  const rounded = r2(number);
  return Number.isFinite(rounded) ? rounded : null;
}

// Change one assumption at a time. Price effects use the former quantities.
// The volume effect uses today's monthly spend split over the two volumes.
// Round each intermediate line like the two visible snapshots. This avoids
// reconstructing the previous inputs from a rounded average price.
function explainCosts(previous, current, compared) {
  const grams = nonnegativeDecimal(previous.gramsPerBowl);
  const volume = nonnegativeDecimal(previous.hookahs);
  const coals = nonnegativeDecimal(previous.coalsPerBowl);
  if (grams === null || !(volume >= 1) || !(current.hookahs >= 1) ||
      ![current.gramsPerBowl, current.avgGram, current.bowlsMonthly, current.suppliesMonthly]
        .every(value => Number.isFinite(value) && value >= 0)) return null;
  const { tobacco, coal, bowls, supplies } = Object.fromEntries(compared.map(row => [row.key, row]));
  const tobaccoAtOldWeight = amount(grams * current.avgGram);
  const bowlsAtOldVolume = amount(current.bowlsMonthly / volume);
  const suppliesAtOldVolume = amount(current.suppliesMonthly / volume);
  if ([tobaccoAtOldWeight, bowlsAtOldVolume, suppliesAtOldVolume].includes(null)) return null;
  const factors = [];
  const add = (label, change, note) => {
    const delta = r2(change);
    if (delta) factors.push({ label, delta, note });
  };
  const number = value => value.toLocaleString('ru-RU', { maximumFractionDigits: 4 });
  add('Цена грамма', tobaccoAtOldWeight - tobacco.before, 'При прежнем весе');
  add('Вес закладки', tobacco.now - tobaccoAtOldWeight, number(grams) + ' → ' + number(current.gramsPerBowl) + ' г');
  const coalAtOldCount = coals === null ? null : amount(coals * current.coalUnit);
  if (coalAtOldCount === null) add('Уголь суммарно', coal.delta, 'В прошлом периоде нет числа кубиков');
  else {
    add('Цена кубика', coalAtOldCount - coal.before, 'При прежнем расходе');
    add('Расход угля', coal.now - coalAtOldCount, 'При нынешней цене');
  }
  add('Чаши и расходники', (bowlsAtOldVolume - bowls.before) + (suppliesAtOldVolume - supplies.before),
    'Изменение месячных затрат при прежнем плане продаж');
  add('План продаж', (bowls.now - bowlsAtOldVolume) + (supplies.now - suppliesAtOldVolume),
    number(volume) + ' → ' + number(current.hookahs) + ' шт. в месяц');
  return factors.sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta));
}

export function compareCostPeriods(previous, current) {
  const before = amount(previous?.total);
  const now = amount(current?.total);
  if (before === null || now === null) return null;
  const delta = r2(now - before);
  const compared = parts.flatMap(([key,label]) => {
    const earlier = amount(previous[key]);
    const latest = amount(current[key]);
    return earlier === null || latest === null ? [] : [{ key, label, before:earlier, now:latest, delta:r2(latest-earlier) }];
  });
  const changes = compared.filter(row => row.delta !== 0);
  const complete = compared.length === parts.length;
  const remainder = complete ? r2(delta - changes.reduce((sum,row)=>sum+row.delta,0)) : null;
  const factors = complete && Math.abs(remainder) <= .04 ? explainCosts(previous, current, compared) : null;
  return { before, now, delta, changes, complete, remainder, factors };
}
