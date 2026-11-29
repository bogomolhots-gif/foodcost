import { r2 } from './calc.js';
import { invoiceCsvText } from './invoice.js';

const reportMetrics = ['days', 'total', 'price', 'fc', 'tobacco', 'coal', 'bowls', 'supplies', 'usedG', 'usedRub', 'stockG'];

export function queuedReportsCsv(reports) {
  const title = 'Дата отчёта;Заведение;Период дней;Себестоимость ₽;Цена ₽;Food cost %;Табак ₽;Уголь ₽;Чаши ₽;Расходники ₽;Расход г;Расход ₽;Остаток г;ID отправки';
  const number = value => Number.isFinite(value) ? String(r2(value)).replace('.', ',') : '';
  const lines = reports.map(report => [invoiceCsvText(report.ts), invoiceCsvText(report.venue),
    ...reportMetrics.map(key => number(report[key])), invoiceCsvText(report.requestId)].join(';'));
  return '\uFEFF' + [title, ...lines].join('\n');
}
