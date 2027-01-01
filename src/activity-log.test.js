import { describe, expect, it } from 'vitest';
import { DEFAULTS, computeShelf } from './calc.js';
import { acceptCountSheet, countFile, issueCountSheet, withdrawCountSheet } from './count-sheets.js';
import { previewTransfer, postTransfer, reverseTransfer } from './stock-transfers.js';
import { exportCalculations, readCalculations, restoreCalculations, switchVenue } from './stations.js';
import { activityEntries, filterActivity, LOG_LIMIT, measurementAction, readActionLog, receiptAction,
  withAction, withSheetAction } from './activity-log.js';

const at = '2027-01-01T10:00:00.000Z';
const then = '2027-01-01T11:00:00.000Z';
const station = { ...DEFAULTS, profile: { consent: true, name: 'Мастер', venue: 'Север', phone: '89990000000' },
  inv: { Мята: { start: '100' } }, prices: { Мята: '5' }, queue: [{ id: 'report', venue: 'Любое' }],
  venueArchives: [{ id: 'other', name: 'Секретная точка',
    data: { ...DEFAULTS, inv: { Мята: { start: '873' } }, prices: { Мята: '80' } } }] };
let seq = 0;
const issue = data => issueCountSheet(data, ['Мята'], () => 'opaque-test-' + (++seq), at);

describe('Изоляция и сохранение фактов', () => {
  it('показывает только свою сторону и оба реальных времени отменённого перемещения', () => {
    const { move } = previewTransfer(station, { toId: 'other', key: 'Мята', grams: '25' });
    const moved = postTransfer(station, move, 'transfer-one', at);
    const reversed = reverseTransfer(moved.next, moved.record, then).next;
    const entries = activityEntries(reversed);
    expect(entries.map(row => row.title)).toEqual(['Перемещение отменено', 'Передано с полки']);
    expect(entries.map(row => row.epoch)).toEqual([Date.parse(then), Date.parse(at)]);
    expect(entries[1].lines[1]).toMatch(/100.*75/u);
    expect(JSON.stringify(entries)).not.toMatch(/873|Секретная|Мастер|899900|Любое|transfer-one/u);
    const other = activityEntries(switchVenue(reversed, 'other'));
    expect(other[1].title).toBe('Получено на полку');
    expect(other[1].lines[1]).toMatch(/873.*898/u);
    expect(activityEntries({ ...reversed, venueId: 'copy' })).toEqual([]);
  });

  it('после переключения точки и восстановления копии не переносит записи между заведениями', () => {
    const first = withAction(station, { kind: 'newRecipe', product: 'Северная чаша', cost: 800, at });
    const second = withAction(switchVenue(first, 'other'), { kind: 'sales', count: 18, at: then });
    const raw = JSON.stringify(exportCalculations(second));
    expect(raw).not.toMatch(/Мастер|89990000000|Любое/u);
    const restored = restoreCalculations(station, readCalculations(JSON.parse(raw)));
    expect(activityEntries(restored).map(row => row.title)).toEqual(['Приняты продажи из файла']);
    expect(JSON.stringify(activityEntries(restored))).not.toContain('Северная чаша');
    expect(activityEntries(switchVenue(restored, 'primary'))).toEqual(activityEntries(first));
    expect(computeShelf(first)).toEqual(computeShelf(station));
    expect(station.actionLog).toEqual([]);
  });

  it('хранит только последние 200 записей и не меняет остальную станцию', () => {
    let next = station;
    for (let i = 1; i <= LOG_LIMIT + 10; i++) next = withAction(next, { kind: 'opening', count: i, at });
    expect(next.actionLog).toHaveLength(200);
    expect(next.actionLog.at(-1).count).toBe(11);
    expect(next.inv).toBe(station.inv);
    expect(next.venueArchives).toBe(station.venueArchives);
    expect(next.queue).toBe(station.queue);
  });

  it('из старого файла без журнала берёт только явные даты загрузки и исправления', () => {
    const old = exportCalculations(station);
    delete old.data.actionLog;
    old.data.invoices = [{ id: 'i', importedAt: at, name: 'закрытый файл.xlsx', supplier: 'Закрытый поставщик' }];
    old.data.arrivals = [{ id: 'a', purchaseDate: '2006-12-01', name: 'Нет даты', grams: '30', price: '7' },
      { id: 'b', name: 'Вишня', correctedAt: then, grams: '30', price: '7' }];
    const state = restoreCalculations(station, readCalculations(old));
    expect(activityEntries(state).map(row => row.title)).toEqual(['Исправлена поставка', 'Загружена накладная']);
    expect(JSON.stringify(activityEntries(state))).not.toMatch(/закрыт|xlsx|2006|Нет даты/iu);
  });

  it('не удваивает новые записи и не теряет другую накладную в ту же миллисекунду', () => {
    const data = { ...station, invoices: [{ importedAt: at }, { importedAt: at }],
      arrivals: [{ name: 'Вишня', correctedAt: then }], history: [{ days: 7, closedAt: at }],
      actionLog: [{ kind: 'invoice', at, count: 2 }, { kind: 'corrected', at: then, product: 'Вишня' }, { kind: 'closed', at }] };
    expect(activityEntries(data)).toHaveLength(4);
    expect(activityEntries({ ...data, history: [] }).find(entry => entry.group === 'period').periodIndex).toBeUndefined();
  });

  it('не пишет неизвестные действия, неподтверждённое время, поля профиля и недопустимые значения', () => {
    expect(readActionLog([null, { kind: 'sales', at: '2027-02-29' }, { kind: 'toString', at },
      { kind: 'measurements', at, count: -1, profile: station.profile, phone: 'secret' }, { kind: 'measurement', at }]))
      .toEqual([{ kind: 'measurements', at }]);
    expect(readActionLog({})).toEqual([]);
    expect(activityEntries({ stockMoves: [null], countSheets: [{}], actionLog: 12, history: [null] })).toEqual([]);
  });
});

describe('Статус и время совместных замеров', () => {
  it('старая квитанция показывает дату выдачи, без вымышленного времени приёма', () => {
    const { sheet, next } = issue(station);
    const file = countFile(sheet, ['30']);
    const accepted = acceptCountSheet(next, file, [file.rows[0].id]).next;
    const rows = activityEntries(accepted);
    expect(rows).toHaveLength(1);
    expect(rows[0].title).toBe('Выдан лист');
    expect(rows[0].epoch).toBe(Date.parse(at));
    expect(rows[0].lines.join(' ')).toContain('относится к выдаче');
    expect(rows[0].openSheet).toBeUndefined();
  });

  it('различает выдачу, фактическое принятие и отзыв, не выдаёт чужое задание', () => {
    const { sheet, next } = issue(station);
    const logged = withSheetAction(station, next, then);
    expect(filterActivity(activityEntries(logged), { pending: true })).toHaveLength(1);
    expect(activityEntries(logged)[0].epoch).toBe(Date.parse(at));
    expect(filterActivity(activityEntries({ ...logged, venueId: 'foreign' }), { pending: true })).toEqual([]);
    const file = countFile(sheet, ['0']);
    const result = acceptCountSheet(logged, file, [file.rows[0].id]);
    const accepted = withSheetAction(logged, result.next, then);
    expect(activityEntries(accepted).map(row => row.title)).toEqual(['Принят ответ', 'Выдан лист']);
    expect(activityEntries(accepted)[0].epoch).toBe(Date.parse(then));
    expect(filterActivity(activityEntries(accepted), { pending: true })).toEqual([]);
    const withdrawn = withSheetAction(logged, withdrawCountSheet(logged, sheet).next, then);
    expect(activityEntries(withdrawn)[0].title).toBe('Лист отозван');
    expect(withSheetAction(accepted, accepted, then)).toBe(accepted);
  });
});

describe('Изменения и фильтры', () => {
  it('хранит старый и новый вес и стоимость поставки без сведений документа', () => {
    const row = { name: 'Лимон', brand: 'А', grams: '90,5', price: '650', supplier: 'Чужой поставщик', invoiceId: 'raw-file' };
    const action = receiptAction('corrected', row, { grams: '120', price: '780' });
    const [entry] = activityEntries(withAction(station, { ...action, at }));
    expect(entry.lines.join(' ')).toMatch(/120.*90,5.*780.*650/u);
    expect(JSON.stringify(entry)).not.toMatch(/поставщик|raw-file/u);
    expect(entry.subject).toBe('Лимон · А');
  });

  it('объединяет ввод одного поля, хранит явный ноль отдельно от очистки и ошибки', () => {
    const row = computeShelf(station).rows[0];
    const record = (data, old, input, edit) => withAction(data, { ...measurementAction({ ...row, endValue: old }, input, edit), at });
    const one = record(station, '', '2', 'session');
    const two = record(one, '2', '25,01', 'session');
    expect(two.actionLog).toHaveLength(1);
    expect(two.actionLog[0]).toMatchObject({ was: null, now: 25.01 });
    expect(record(two, '25,01', '', 'session').actionLog).toEqual([]);
    const zero = record(two, '25,01', '0', 'second');
    expect(zero.actionLog).toHaveLength(2);
    expect(zero.actionLog[0]).toMatchObject({ was: 25.01, now: 0 });
    expect(record(zero, '0', '', 'third').actionLog[0]).toMatchObject({ was: 0, now: null });
    expect(record(two, '25,01', '999', 'next').actionLog[0].now).toBe('invalid');
    expect(record(one, '2', '6 г', 'session').actionLog[0].now).toBe(6);
  });

  it('использует календарный день без времени и локальную дату полного времени, фильтры включают границы', () => {
    const local = new Date(2027, 0, 3, 0, 1).toISOString();
    const rows = activityEntries({ ...station, history: [{ days: 1, closedAt: '2026-02-29' },
      { days: 2, closedAt: '2027-01-01', salesRecorded: true, factHookahs: 0 }, { days: 3, closedAt: local }],
      actionLog: [{ kind: 'newRecipe', product: 'Ёлка', at }] });
    const periods = filterActivity(rows, { group: 'period' });
    expect(periods.map(row => row.day)).toEqual(['2027-01-03', '2027-01-01', '']);
    expect(periods[1].stamp).toBe('01.01.2027');
    expect(periods[1].lines).toContain('По кассе · 0 шт.');
    expect(periods[2].stamp).toBe('Дата не сохранена');
    expect(filterActivity(periods, { from: '2027-01-01', until: '2027-01-03' })).toHaveLength(2);
    expect(filterActivity(periods, { until: '2027-01-02' })).toHaveLength(1);
    expect(filterActivity(rows, { query: ' елка ', group: 'menu' })).toHaveLength(1);
    expect(filterActivity(rows, { query: 'елка', group: 'stock' })).toEqual([]);
  });
});
