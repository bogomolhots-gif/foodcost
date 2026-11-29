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
  return { before, now, delta, changes, complete, remainder };
}
