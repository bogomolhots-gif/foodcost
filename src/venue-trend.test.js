import { expect, it } from 'vitest';
import { r2 } from './calc.js';
import { venuePeriods } from './venue-report.js';
import { earlierGroups, gapDays, venueTrend, venueTrendCsv } from './venue-trend.js';

const earlier = '2026-12-22', now = '2026-12-29';
const closed = (id, closedAt, factHookahs, revenue, cost, measured) => ({
  id, closedAt, factHookahs, days: 7, preliminary: false, unmeasuredCount: 0, salesRecorded: true,
  soldMenu: { revenue, cost, remaining: r2(revenue - cost), afterCount: r2(revenue - measured),
    foodCost: r2(cost * 100 / revenue) },
});
const north = [closed('n2', now, 12, 12600, 3900, 4250), closed('n1', earlier, 10, 10000, 3000, 3200)];
const south = [closed('s2', now, 18, 17100, 3600, 4100), closed('s1', earlier, 20, 20000, 4000, 3800)];
const extra = closed('private-id', now, 80, 99999, 10000, 12000);
const archive = (name, history) => ({ name, data: { history } });
const station = { profile: { venue: 'Север', name: 'Личные данные' }, history: north,
  venueArchives: [archive('Юг', south), archive('Новая', [extra])] };
const compare = (data, excluded) => {
  const ledger = venuePeriods(data);
  return venueTrend(ledger, ledger.groups[1], ledger.groups[0], excluded);
};

it('сравнивает одинаковый состав без новой точки и суммирует факторы по точкам, без усреднения процентов', () => {
  const before = JSON.stringify(station);
  const result = compare(station);
  expect(result.included.map(row => [row.name, row.delta])).toEqual([['Юг', -320000], ['Север', 155000]]);
  expect(result.skipped).toEqual([{ name: 'Новая', index: 2, reason: expect.stringContaining('Ранее') }]);
  expect(result.totals).toMatchObject({
    before: { count: 30, revenue: 3000000, remaining: 2300000, measuredRate: 23.33 },
    after: { count: 30, revenue: 2970000, remaining: 2135000, measuredRate: 28.11 },
    factors: { volume: -26000, menu: -30000, recipe: -30000, stock: -79000 }, delta: -165000,
  });
  expect(JSON.stringify(station)).toBe(before);
});

it('не смешивает одноимённые точки и сохраняет отрицательный вклад', () => {
  const loss = [closed('bad', now, 1, 200, 300, 450), south[1]];
  const report = compare({ ...station, venueArchives: [archive('Север', loss)] });
  expect(report.included.map(row => row.after.remaining)).toEqual([-25000, 835000]);
  expect(report.totals.after.remaining).toBe(810000);
});

it('не выбирает перекрывающиеся периоды, не принимает чужую группу и сообщает о разрыве календаря', () => {
  const ledger = venuePeriods({ history: [north[0], { ...north[0], closedAt: '2026-12-23' },
    { ...north[0], days: 1, closedAt: earlier }, north[1], { ...north[1], closedAt: '2026-12-12' }] });
  const [last, overlap, first, shorter, old] = ledger.groups;
  expect(earlierGroups(ledger, last)).toEqual([first, old]);
  expect(gapDays(first, last)).toBe(0);
  expect(gapDays(old, last)).toBe(10);
  for (const bad of [overlap, shorter, last, { ...first }, undefined]) {
    expect(venueTrend(ledger, bad, last).issue).toContain('непересекающихся');
  }
  expect(venueTrend(ledger, last, first).totals).toBeNull();
  expect(gapDays({ day: '2024-02-25' }, { day: '2024-03-03', days: 7 })).toBe(0);
});

it.each([
  [{ id: '' }, 'отличить'],
  [{ id: north[0].id }, 'отличить'],
  [{ soldMenu: null }, 'не сохранён'],
  [{ salesRecorded: false }, 'кассе'],
  [{ unmeasuredCount: 1 }, 'замер'],
  [{ preliminary: true }, 'предварительная'],
  [{ priceCoverage: { used: { unknownG: 0, estimatedG: 3 } } }, 'оценочной'],
  [{ soldMenu: { ...north[1].soldMenu, remaining: 12 } }, 'сходятся'],
])('не подменяет сомнительное закрытие текущими данными или нулём %#', (patch, reason) => {
  const report = compare({ ...station, history: [north[0], { ...north[1], ...patch }] });
  expect(report.totals).toBeNull();
  expect(report.included.map(row => row.name)).toEqual(['Юг']);
  expect(report.skipped[0].reason).toContain(reason);
  expect(venueTrendCsv(report)).toBe('');
});

it('при дублировании старого закрытия исключает обе копии до явного выбора точки', () => {
  const data = { ...station, venueArchives: [archive('Юг', south), archive('Копия', [extra, north[1]])] };
  expect(compare(data).skipped.map(v => v.reason)).toEqual(Array(2).fill(expect.stringContaining('копией')));
  const fixed = compare(data, new Set([2]));
  expect(fixed.totals).toEqual(compare(station).totals);
  expect(fixed.skipped[0].reason).toContain('отметка');
  expect(compare(data, new Set([0, 2])).totals).toBeNull();
});

it('не допускает двойное закрытие одной даты, учитывает пропуск текущего периода', () => {
  const report = compare({ ...station, history: [...north, north[0]], venueArchives: [archive('Юг', [south[1]])] });
  expect(report.skipped[0].reason).toContain('несколько');
  expect(report.skipped[1].reason).toContain('Сейчас');
  expect(report.included).toHaveLength(0);
});

it('однократно округляет половину копейки и проверяет тождество суммы при разной структуре продаж', () => {
  const tiny = [closed('tiny2', now, 3, 0.06, 0.03, 0.05), closed('tiny1', earlier, 2, 0.03, 0.01, 0.02)];
  const row = compare({ history: tiny }).included[0];
  expect(row.factors).toEqual({ volume: 1, menu: 1, recipe: -1, stock: -1 });
  for (let n = 1; n <= 200; n++) {
    const history = [closed('q2', now, n, 33.44, 9.77, 9.11), closed('q1', earlier, 201 - n, 44.12, 35.01, 50.07)];
    const { totals } = compare({ ...station, history });
    expect(Object.values(totals.factors).reduce((a, b) => a + b)).toBe(totals.after.remaining - totals.before.remaining);
  }
});

it('исключает неточный пересчёт объёма и скрывает CSV при переполнении сети', () => {
  const big = [closed('big2', now, 1, 30000000000000, 0, 0), closed('big1', earlier, 1, 30000000000000, 0, 0)];
  const pair = compare({ ...station, history: [north[0], big[1]] });
  expect(pair.skipped[0].reason).toContain('большие суммы');
  const report = compare({ history: big, venueArchives: [archive('Точка', big.map(p => ({ ...p, id: p.id + 'x' })))] });
  expect(report.issue).toContain('большие суммы');
  expect(venueTrendCsv(report)).toBe('');
});

it('выгружает числовые строки только для сопоставимых пар, без профиля и промежуточных итогов', () => {
  const ledger = { ...station, profile: { ...station.profile, venue: '=Север' } };
  const csv = venueTrendCsv(compare(ledger));
  const lines = csv.split('\r\n');
  expect(lines).toHaveLength(4);
  expect(lines.every(line => line.split(';').length === 20)).toBe(true);
  expect(lines[1]).toBe('Юг;2026-12-22;2026-12-29;7;Учтено;20;20000;4000;3800;16200;18;17100;3600;4100;13000;-1620;-900;0;-680;-3200');
  expect(lines[2]).toMatch(/^'=Север;/);
  expect(lines[3]).toMatch(/Ранее.*;{15}$/);
  expect(csv).not.toMatch(/99999|private-id|Личные данные|Итого/);
});
