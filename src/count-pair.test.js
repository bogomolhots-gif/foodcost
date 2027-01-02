import { expect, it } from 'vitest';
import { DEFAULTS, receiptFlavor } from './calc.js';
import { activityEntries, withSheetAction } from './activity-log.js';
import { exportCalculations, switchVenue } from './stations.js';
import { acceptCountPair, acceptCountSheet, countFile, countOptions, countPair, expireCountSheets,
  issueCountPair, issueCountSheet, pairFile, reviewCountPair, reviewCountSheet, trackCountEdits,
  undoCountPair, validCountJournal, withdrawCountPair, withdrawCountSheet } from './count-sheets.js';

const mint = brand => receiptFlavor({ name: 'Мята', brand }).key;
const keys = [mint('Лёд'), mint('Снег'), 'Лайм', 'Киви', 'Яблоко'];
const at = '2027-01-02T00:00:00.000Z';
const station = { ...DEFAULTS, venueId: 'owner-private', profile: { venue: 'Точка' }, prices: { [keys[0]]: '9.02' },
  inv: Object.fromEntries([...keys, 'Персик'].map(k => [k, { start: '100' }])),
  venueArchives: [{ id: 'other', data: DEFAULTS }] };
let serial = 0;
const random = () => 'synthetic-' + String(serial++).padStart(6, '0');
const copy = data => JSON.parse(JSON.stringify(data));

function example() {
  const { next, pair } = issueCountPair(station, keys, random, at);
  const files = [countFile(pair[0], ['10,25', '20', '', '0', '200']),
    countFile(pair[1], ['29', '0', '0', '20.01', '10.25'])];
  const [equal, different, missing, zero, blocked] = pair[0].rows.map(row => ({ id: row.id }));
  return { next, pair, files, equal, different, missing, zero, blocked };
}

it('выдаёт два независимых v1, узнаёт их после перезапуска и исключает одиночное принятие', () => {
  const { next, pair, files, equal } = example();
  const restored = copy(next);
  expect(validCountJournal(restored)).toBe(true);
  expect(countPair(restored.countSheets, restored.countSheets[1])).toEqual(pair);
  expect(JSON.stringify(files)).not.toMatch(/owner-private|inventoryKey|baseG|prices|venue/);
  expect(new Set(pair.flatMap(s => [s.id, ...s.rows.map(r => r.id)])).size).toBe(12);
  expect(issueCountSheet(next, keys, random, at).issue).toBeTruthy();
  expect(issueCountPair(next, keys, random, at).issue).toBeTruthy();
  expect(countOptions(next).choices.map(row => row.key)).toEqual(['Персик']);
  expect(acceptCountSheet(next, files[0], [equal.id]).issue).toMatch(/два листа/);
  expect(reviewCountSheet(next, files[1]).issue).toMatch(/два листа/);
  expect(withdrawCountSheet(next, pair[0]).issue).toMatch(/два листа/);
  const single = issueCountSheet(next, ['Персик'], random, at);
  expect(reviewCountSheet(single.next, countFile(single.sheet, ['15'])).available).toBe(1);
  const withdrawn = withdrawCountPair(single.next, pair).next;
  expect(countOptions(withdrawn).choices).toHaveLength(5);
  expect(countOptions(withdrawn).pending).toEqual([single.sheet]);
  expect(reviewCountPair(withdrawn, pair, files).issue).toBeTruthy();
});

it('при коллизии кодов или неоднозначной паре отказывает до записи', () => {
  let i = 0;
  expect(issueCountPair(station, keys, () => 'synthetic-412' + (i++ % 6), at).issue).toBeTruthy();
  const { next, pair, files } = example();
  pair[1].rows[0].baseG = 80;
  expect(countPair(next.countSheets, pair[0])).toBeNull();
  expect(reviewCountPair(next, pair, files).issue).toBeTruthy();
  expect(reviewCountSheet(next, files[0]).issue).toBeTruthy();
});

it('после одиночного отзыва в прежнем клиенте второй ответ по-прежнему недействителен', () => {
  const { next, pair, files, equal } = example();
  for (const sheet of pair) {
    for (const item of sheet.rows) {
      expect(item.inventoryKey).not.toBe(item.key);
      expect(Object.hasOwn(station.inv, item.inventoryKey)).toBe(false);
    }
  }
  const remaining = { ...next, countSheets: [pair[0]] };
  expect(acceptCountSheet(remaining, files[0], [equal.id]).issue).toBeTruthy();
  expect(withdrawCountSheet(remaining, pair[0]).next.inv).toEqual(next.inv);
});

it('сверяет по кодам и точным брендам, с любым порядком, без превращения пропуска в ноль', () => {
  const { next, pair, files } = example();
  files[0].rows.reverse();
  const { rows } = reviewCountPair(next, pair, files);
  expect(rows.map(r => [r.item.key, r.a, r.b, r.delta, r.status])).toEqual([
    [keys[0], 10.25, 10.25, 0, 'equal'], [keys[1], 20, 20.01, 0.01, 'different'],
    ['Лайм', null, 0, null, 'missing'], ['Киви', 0, 0, 0, 'equal'], ['Яблоко', 200, 29, -171, 'blocked'],
  ]);
  files[1].rows.splice(2, 1);
  expect(reviewCountPair(next, pair, files).rows[2]).toMatchObject({ a: null, b: null, status: 'missing' });
});

it('блокирует чужую точку, повтор одного файла, замену строки или смену периода', () => {
  const { next, pair, files } = example();
  expect(reviewCountPair({ ...next, venueId: 'other' }, pair, files).issue).toBeTruthy();
  expect(countOptions({ ...next, venueId: 'other' }).pending).toHaveLength(0);
  expect(withdrawCountPair({ ...next, venueId: 'other' }, pair).issue).toBeTruthy();
  expect(reviewCountPair(next, pair, [files[0], files[0]]).issue).toMatch(/Код другого/);
  expect(pairFile(pair[0], countFile(pair[0])).issue).toMatch(/задание/);
  for (const change of [{ id: random() }, { name: 'Перец' }, { brand: 'Лимон' }, { grams: '-1' }]) {
    const invalid = copy(files);
    Object.assign(invalid[0].rows[0], change);
    expect(reviewCountPair(next, pair, invalid).issue).toBeTruthy();
  }
  expect(reviewCountPair(expireCountSheets(next), pair, files).issue).toBeTruthy();
  expect(reviewCountPair(trackCountEdits(next, { ...next, days: 999 }), pair, files).issue).toBeTruthy();
});

it('пара остаётся в исходной точке, экспорт копии гасит оба кода во всех точках', () => {
  const { next, pair, files } = example();
  const foreign = switchVenue({ ...next, venueArchives: [{ id: 'other', name: 'Зал', data: DEFAULTS }] }, 'other');
  expect(countOptions(foreign).pending).toEqual([]);
  expect(reviewCountPair(foreign, pair, files).issue).toBeTruthy();
  const restored = switchVenue(copy(foreign), next.venueId);
  expect(reviewCountPair(restored, countPair(restored.countSheets, restored.countSheets[0]), files).rows).toHaveLength(5);
  for (const data of [exportCalculations(restored).data, exportCalculations(foreign).venues.others[0].data]) {
    expect(data.countSheets.map(s => s.status)).toEqual(['expired', 'expired']);
    expect(JSON.stringify(data.countSheets)).not.toContain(pair[0].rows[0].id);
  }
});

it('сохраняет вмешательство на полке даже после очистки ручного замера', () => {
  const { next, files, zero } = example();
  const withManual = trackCountEdits(next, { ...next, inv: { ...next.inv, Киви: { start: '100', end: '10' } } });
  const clear = trackCountEdits(withManual, { ...withManual, inv: next.inv });
  for (const data of [withManual, clear]) {
    expect(reviewCountPair(data, data.countSheets, files).rows[3].status).toBe('blocked');
    expect(acceptCountPair(data, data.countSheets, files, [zero]).issue).toBeTruthy();
  }
});

it('не принимает сомнительные строки и не подменяет совпадение произвольным числом', () => {
  const { next, pair, files, equal, different, missing, blocked } = example();
  for (const decisions of [[], [different], [missing], [blocked], [equal, equal], [{ id: random() }],
    [{ ...equal, repeat: '15' }], [{ ...blocked, repeat: '0' }], [{ ...equal, inventoryKey: 'Яблоко' }],
    ...['', '101', '-0.5', '20.001', '5 кг'].map(repeat => [equal, { ...different, repeat }])]) {
    expect(acceptCountPair(next, pair, files, decisions).issue).toBeTruthy();
  }
});

it('записывает только выбранные один раз, откатывает без повторного открытия и не затирает более поздние изменения', () => {
  const { next, pair, files, equal, different, missing, zero } = example();
  const before = withSheetAction(station, next, at);
  const original = copy(before);
  const decisions = [equal, { ...different, repeat: '21,09' }, { ...missing, repeat: '0' }, zero];
  const result = acceptCountPair(before, pair, files, decisions);
  const saved = withSheetAction(before, result.next, at);
  expect(saved.countSheets.map(s => s.applied)).toEqual([4, 0]);
  expect(keys.map(key => saved.inv[key].end)).toEqual(['10.25', '21.09', '0', '0', undefined]);
  expect(saved.venueArchives).toBe(station.venueArchives);
  expect(saved.prices).toBe(station.prices);
  expect(copy(before)).toEqual(original);
  expect(acceptCountPair(saved, pair, files, decisions).issue).toBeTruthy();
  expect(undoCountPair({ ...saved, inv: { ...saved.inv } }, result.undo).issue).toBeTruthy();
  expect(undoCountPair({ ...saved, venueId: 'foreign' }, result.undo).issue).toBeTruthy();
  const undone = withSheetAction(saved, undoCountPair(saved, result.undo).next, at);
  expect(undone.inv).toEqual(before.inv);
  expect(undone.countSheets.map(s => s.status)).toEqual(['withdrawn', 'withdrawn']);
  expect(undoCountPair(undone, result.undo).issue).toBeTruthy();
  expect(reviewCountPair(undone, pair, files).issue).toBeTruthy();
  expect(activityEntries(undone).map(event => event.title)).toEqual([
    'Сверка двух листов отменена', 'Принят ответ', 'Выдан лист', 'Выдан лист',
  ]);
});
