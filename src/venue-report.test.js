import { describe, expect, it } from 'vitest';
import { DEFAULTS } from './calc.js';
import { appendVenueCalculations, exportCalculations, readCalculations, switchVenue } from './stations.js';
import { closingDay, venuePeriods, venueReport, venueReportCsv } from './venue-report.js';

const north = {
  id: 'a', closedAt: '2026-12-29T18:00:00', days: 7, salesRecorded: true, factHookahs: 10,
  unmeasuredCount: 0, preliminary: false,
  soldMenu: { revenue: 10000, cost: 3000, remaining: 7000, foodCost: 30, afterCount: 6800 },
};
const south = { ...north, id: 'b', closedAt: '2026-12-29', factHookahs: 30,
  soldMenu: { revenue: 30000, cost: 6000, remaining: 24000, foodCost: 20, afterCount: 24100 } };
const archive = (name, ...history) => ({ id: 'park', name, data: { ...DEFAULTS, history } });
const station = { ...DEFAULTS, profile: { venue: 'Север', name: 'Мастер', phone: '00000000' },
  history: [north], venueArchives: [archive('Юг', south)] };

describe('Закрытые периоды одной длины и даты', () => {
  it('сопоставляет локальные даты без сдвига, а даты со смещением переводит во время устройства', () => {
    expect(closingDay('2024-02-29')).toBe('2024-02-29');
    const local = new Date(2026, 11, 29, 0, 3);
    expect(closingDay(local.toISOString())).toBe('2026-12-29');
    expect(closingDay('2026-12-29T00:03:00')).toBe('2026-12-29');
    for (const bad of [false, null, {}, '2026-02-29', '2026-02-29T01:02Z', '2026-12-29T24:00', '2026-12-29T20:31+35:00', '2026-12-29?']) {
      expect(closingDay(bad)).toBeNull();
    }
  });

  it('берёт последнюю общую группу, даже если у одной точки уже было новое закрытие', () => {
    const ledger = venuePeriods({ ...station, history: [north, { ...north, closedAt: '2026-12-31' }],
      venueArchives: [archive('Юг', south), archive('Парк', { ...south, days: 5 }),
        archive('Пример', { ...south, closedAt: '2026-12-28' }), archive('Дубль', south, south),
        archive('Без дат', { ...south, days: 7.5 }), archive('Новая')] });
    expect(ledger.groups.map(g => [g.key, g.available])).toEqual([
      ['2026-12-31/7', 1], ['2026-12-29/7', 2], ['2026-12-29/5', 1], ['2026-12-28/7', 1],
    ]);
    const result = venueReport(ledger);
    expect(result.group.label).toBe('29.12.2026 · 7 дн.');
    expect(result.skipped.map(row => row.reason)).toEqual([
      expect.stringContaining('5 дн.'), expect.stringContaining('28.12.2026'), expect.stringContaining('несколько'),
      expect.stringContaining('дата закрытия'), expect.stringContaining('Нет закрытых'),
    ]);
    expect(venueReport(ledger, ledger.groups[0]).totals).toBeNull();
  });

  it('при пустой или непригодной истории не берёт текущую продажу или план вместо отчёта', () => {
    const result = venueReport(venuePeriods({ ...station, history: [], factHookahs: 100,
      venueArchives: [archive('Юг', null, { days: 0, closedAt: '2026-12-29' })] }));
    expect(result.group).toBeUndefined();
    expect(result.skipped).toHaveLength(2);
    expect(venueReportCsv(result)).toBe('');
  });

  it('исключает обе копии периода из резервной копии и позволяет выбрать одну', () => {
    const copy = readCalculations(exportCalculations({ ...station, venueArchives: [] }));
    const saved = appendVenueCalculations(station, copy, 'import');
    const ledger = venuePeriods(saved);
    expect(ledger.preferred.available).toBe(1);
    expect(venueReport(ledger).skipped.map(v => v.name)).toEqual(['Север', 'Север · копия']);
    expect(venueReport(ledger, ledger.preferred, new Set([0])).totals).toEqual(venueReport(venuePeriods(station)).totals);
    expect(venueReport(ledger).totals).toBeNull();
    expect(venueReport(venuePeriods({ ...station, history: [{ ...north, id: south.id }] })).included).toHaveLength(2);
  });
});

describe('Итоги по сети', () => {
  it('считает проценты по выручке, вклад в п. п. и затраты в копейках, независимо от активной точки', () => {
    const report = venueReport(venuePeriods(station));
    expect(report.totals).toEqual({ count: 40, revenue: 4000000, recipe: 900000, measured: 910000,
      remaining: 3090000, variance: 10000, recipeRate: 22.5, measuredRate: 22.75, change: 0.25 });
    expect(report.included.map(row => [row.name, row.values.variance, row.contribution, row.share]))
      .toEqual([['Север', 20000, 0.5, 25], ['Юг', -10000, -0.25, 75]]);
    const switched = switchVenue(station, 'park');
    expect(venueReport(venuePeriods(switched)).totals).toEqual(report.totals);
    expect(switched.history).toEqual([south]);
  });

  it('учитывает отрицательный остаток, копейки и округляет только итоговые проценты', () => {
    const tiny = { ...north, factHookahs: 1, soldMenu: { revenue: 0.03, cost: 0.04, remaining: -0.01,
      foodCost: 133.33, afterCount: -0.02 } };
    const ledger = venuePeriods({ ...station, history: [tiny], venueArchives: [archive('Второй', { ...tiny, id: 'd' })] });
    expect(venueReport(ledger).totals).toEqual({ count: 2, revenue: 6, recipe: 8, measured: 10,
      remaining: -4, variance: 2, recipeRate: 133.33, measuredRate: 166.67, change: 33.33 });
  });

  it('при переполнении общей суммы не выдаёт неточный результат и CSV', () => {
    const large = { ...north, soldMenu: { revenue: 30000000000000, cost: 0, foodCost: 0,
      remaining: 30000000000000, afterCount: 0 } };
    const result = venueReport(venuePeriods({ ...station, history: [large], venueArchives: [archive('Юг', { ...large, id: 'b' })] }));
    expect(result.issue).toMatch(/слишком велики/u);
    expect(result.totals).toBeNull();
    expect(venueReportCsv(result)).toBe('');
  });

  it.each([
    [{ soldMenu: null }, 'не сохранён'],
    [{ unmeasuredCount: 1 }, 'замер'],
    [{ preliminary: true }, 'предварительная'],
    [{ preliminary: undefined }, 'предварительная'],
    [{ salesRecorded: false }, 'кассе'],
    [{ factHookahs: 0 }, 'кассе'],
    [{ factHookahs: 2.5 }, 'кассе'],
    [{ priceCoverage: { used: { unknownG: 1, estimatedG: 0 } } }, 'цены'],
    [{ priceCoverage: { used: { unknownG: 0, estimatedG: 2 } } }, 'цены'],
    [{ priceCoverage: {} }, 'цены'],
    [{ soldMenu: { ...north.soldMenu, afterCount: null } }, 'замеров'],
    ...[{ revenue: 0 }, { revenue: 10000.001 }, { afterCount: 10001 }, { remaining: Infinity },
      { cost: '3000' }, { remaining: 6000 }, { foodCost: 32 }].map(patch =>
      [{ soldMenu: { ...north.soldMenu, ...patch } }, 'не сходятся']),
  ])('не включает неполную или повреждённую запись %#', (patch, reason) => {
    const result = venueReport(venuePeriods({ ...station, history: [{ ...north, ...patch }] }));
    expect(result.skipped[0].reason).toContain(reason);
    expect(result.totals).toBeNull();
    expect(venueReportCsv(result)).toBe('');
  });

  it('в CSV одна строка на точку, без контактов, промежуточных итогов и сумм для пропущенных', () => {
    const result = venueReport(venuePeriods({ ...station, venueArchives: [archive('=Формула', south),
      archive('Улица; "Дом"', { ...south, days: 3 }), archive('Вне списка', { ...south, id: 'c' })] }),
    undefined, new Set([3]));
    const csv = venueReportCsv(result);
    expect(csv.startsWith('\uFEFFЗаведение;')).toBe(true);
    expect(csv).not.toMatch(/Мастер|00000000|Итого|park/u);
    const rows = csv.split('\r\n');
    expect(rows).toHaveLength(5);
    expect(rows[0].split(';')).toHaveLength(14);
    expect(rows[1]).toBe('Север;2026-12-29;7;Учтено;10;10000;3000;3200;6800;200;30;32;25;0,5');
    expect(rows[2]).toBe("'=Формула;2026-12-29;7;Учтено;30;30000;6000;5900;24100;-100;20;19,67;75;-0,25");
    expect(rows[3]).toMatch(/^"Улица; ""Дом""".*Другой срок.*;{10}$/u);
    expect(rows[4]).toMatch(/Снята отметка.*;{10}$/u);
  });
});
