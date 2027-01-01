import { filled, n, readWholeCount } from './calc.js';
import { reconcileMenu } from './stock-review.js';
import { menuReport, menuReportLines } from './menu-report.js';
import { supplierChanges } from './supplier-prices.js';

// Construct the local file from allowed aggregates. The detailed report has
// names, venue, flavours and other operational information; don't reuse it.
export function ownerSummary(station, shelf, cost, menu) {
  const format = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 2 });
  const number = value => Number.isFinite(value) ? format.format(value) : 'нет данных';
  const sales = filled(station.factHookahs) ? readWholeCount(station.factHookahs) : null;
  const variance = reconcileMenu(menu, station.menuSales, station.factHookahs, shelf, station.arrivals);
  const menuLines = variance.error ? [] : menuReportLines(menuReport(station, shelf, cost, menu, variance));
  const changes = supplierChanges(station.supplierPrices, station.arrivals, station.invoices ?? []);
  const counted = shelf.rows.filter(row => row.counted && !row.invalidCount);
  const estimate = !station.seenDemo || cost.autoPriceFallback || (station.gramSource === 'auto' && shelf.openingPricesMissing);
  const ordered = shelf.purchaseDays !== null && shelf.rows.filter(row =>
    row.counted && !row.invalidCount && row.toOrder >= 0.01);
  return [
    'FOOD COST · сводка владельцу',
    shelf.invalidDays ? 'Срок периода не указан' : 'Период · ' + number(n(station.days)) + ' дн.',
    'По кассе · ' + (sales === null ? 'нет данных' : number(sales) + ' шт.'),
    'Себестоимость чаши · ' + number(cost.total) + ' ₽' + (estimate ? ' (предварительно)' : ''),
    cost.price > 0 && 'Доля себестоимости в цене · ' + number(cost.fc) + '%',
    ...menuLines,
    'С замером · ' + counted.length + ' из ' + shelf.rows.length + ' поз.',
    counted.length > 0 && 'Израсходовано по замерам · ' + number(shelf.usedG) + ' г',
    counted.length > 0 && 'В наличии по замерам · ' + number(counted.reduce((sum, row) => sum + row.endG, 0)) + ' г',
    !variance.error && !variance.pending.length ? 'Сверх рецептов · ' + number(variance.overG) + ' г' +
      (variance.overRub === null ? ' (не хватает цен)' : ' · ' + number(variance.overRub) + ' ₽') : 'Сверка с меню не завершена',
    ordered && counted.length > 0 && 'Дозаказ по замерам на ' + number(shelf.purchaseDays) + ' дн. · ' + ordered.length + ' поз.',
    changes.length > 0 && 'Изменения закупочных цен · ' + changes.filter(row => row.difference > 0).length +
      ' вверх, ' + changes.filter(row => row.difference < 0).length + ' вниз',
  ].filter(Boolean).join('\n');
}

// A checklist for a shift, intentionally made from counts and weights.
// This export choice does not restrict access to the rest of the station.
export function shiftSummary(station, shelf, menu) {
  const format = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 2 });
  const number = value => format.format(value);
  const measured = shelf.rows.filter(row => row.counted && !row.invalidCount);
  const pending = shelf.rows.filter(row => row.needsMeasurement || row.invalidCount).length;
  const remaining = measured.reduce((total, row) => total + row.endG, 0);
  const empty = measured.filter(row => row.endG === 0 && row.used > 0).length;
  const soon = measured.filter(row => row.endG > 0 && row.perDay > 0 && row.daysLeft <= 1).length;
  const variance = reconcileMenu(menu, station.menuSales, station.factHookahs, shelf, station.arrivals);
  return [
    'FOOD COST · передача смены',
    !shelf.invalidDays && 'Период · ' + number(n(station.days)) + ' дн.',
    'С замером · ' + measured.length + ' из ' + shelf.rows.length + ' поз.',
    pending > 0 && 'Проверить остатки · ' + pending + ' поз.',
    measured.length > 0 && 'В наличии по замерам · ' + number(remaining) + ' г',
    empty > 0 && 'Закончились · ' + empty + ' поз.',
    !shelf.invalidDays && soon > 0 && 'По темпу расхода осталось до суток · ' + soon + ' поз.',
    !variance.error && !variance.pending.length && 'Сверх рецептов · ' + number(variance.overG) + ' г',
    !measured.length && 'Нужен пересчёт полки.',
  ].filter(Boolean).join('\n');
}
