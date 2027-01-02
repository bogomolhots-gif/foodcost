import { webcrypto } from 'node:crypto';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { DEFAULTS, receiptFlavor } from './calc.js';
import { changeLoss } from './shift-losses.js';
import { makeLossCopy, MAX_LOSS_BYTES, previewLossCopy, restoreLossCopy } from './loss-copy.js';

const mint = brand => receiptFlavor({ name: 'Мята', brand }).key;
const [red, blue] = ['Лёд', 'Снег'].map(mint);
const empty = { ...DEFAULTS, days: '7', venueId: 'private-store', seenDemo: true,
  profile: { venue: 'Зал', consent: true, name: 'Тест', createdAt: '2027-01-02T00:00:00.000Z' },
  inv: { [red]: { start: '100', end: '55' }, [blue]: { start: '40', end: '0' }, Лайм: { start: '10' } },
  prices: { [red]: '10', [blue]: '0' }, factHookahs: '3', menuSales: { example: '3' },
  history: [{ id: 'previous', closedAt: '2027-01-01T10:00:00.000Z' }],
  actionLog: [{ kind: 'accepted', code: 'A001B2', at: '2027-01-02T01:00:00.000Z' }],
  venueArchives: [{ id: 's', name: 'Чужая точка', data: DEFAULTS }] };
const put = (station, key, day, grams) => changeLoss(station, { key, day, shift: '2', grams }).next;
const original = put(put(put(empty, blue, '7', '0'), red, '3', '4,05'), red, '5', '0.01');
beforeEach(() => vi.stubGlobal('crypto', webcrypto));
afterEach(() => vi.unstubAllGlobals());

it('копирует только данные потерь без имён, цен, кодов точек или соседей', async () => {
  const before = structuredClone(original);
  const result = await makeLossCopy(original);
  expect(result).toMatchObject({ count: 3, total: 4.06 });
  const file = JSON.parse(result.text);
  expect(Object.keys(file)).toEqual(['format', 'version', 'rows', 'stamp']);
  expect(file.rows.map(row => row.slice(1))).toEqual([[7, 2, 0], [3, 2, 405], [5, 2, 1]]);
  expect(file.rows[0][0]).not.toBe(file.rows[2][0]);
  expect(result.text).not.toMatch(/Зал|Тест|Чужая|private-store|previous|Мята|Лёд|Снег|A001B2|example|2027-|price|grams|owner|stock/u);
  expect(result.code).toHaveLength(8);
  expect(original).toEqual(before);
});

it('сверяет независимые бренды, сохраняет ноль, восстанавливает только ведомость и запрещает повтор', async () => {
  const { text } = await makeLossCopy(original);
  const station = { ...empty, inv: Object.fromEntries(Object.entries(empty.inv).reverse()) };
  const preview = await previewLossCopy(station, text);
  expect(preview.total).toBe(4.06);
  expect(preview.entries.map(row => [row.brand, row.grams])).toEqual([['Лёд', 4.05], ['Лёд', 0.01], ['Снег', 0]]);
  preview.entries[0].grams = 99;
  const { next } = await restoreLossCopy(station, preview, true);
  expect(next.shiftLosses).toEqual(original.shiftLosses);
  for (const key of Object.keys(station)) if (key !== 'shiftLosses') expect(next[key]).toBe(station[key]);
  expect((await previewLossCopy(next, text)).issue).toMatch(/уже есть/);
  expect((await restoreLossCopy(next, preview, true)).issue).toBeTruthy();
  expect((await previewLossCopy({ ...station, shiftLosses: {} }, text)).issue).toBeTruthy();
});

it('не записывает без явного подтверждения, при замене данных и при подмене файла после проверки', async () => {
  const { text } = await makeLossCopy(original);
  const preview = await previewLossCopy(empty, text);
  for (const answer of [undefined, false, 1, 'true', 'подтверждаю']) {
    expect((await restoreLossCopy(empty, preview, answer)).issue).toMatch(/подтвердите/);
  }
  expect((await restoreLossCopy({ ...empty }, preview, true)).issue).toMatch(/изменились/);
  const other = await makeLossCopy(put(empty, red, '5', '1'));
  expect((await restoreLossCopy(empty, { ...preview, raw: other.text }, true)).issue).toBeTruthy();
  const changed = structuredClone(empty);
  const stale = await previewLossCopy(changed, text);
  changed.inv[red].end = '54';
  expect((await restoreLossCopy(changed, stale, true)).issue).toBeTruthy();
});

it('отказывает при другой точке, периоде, продажах, замерах, цене, составе или новом акте приёмки', async () => {
  const { text } = await makeLossCopy(original);
  for (const patch of [
    { venueId: 'south' }, { profile: { ...empty.profile, venue: 'Парк' } },
    { profile: { ...empty.profile, createdAt: '2027-01-02T00:00:01.000Z' } }, { days: '8' },
    { history: [] }, { history: [{ ...empty.history[0], id: 'next' }] },
    { actionLog: [] }, { actionLog: [{ ...empty.actionLog[0], code: 'F001B2' }] },
    { factHookahs: '0' }, { menuSales: { example: '2' } }, { prices: { [red]: '10' } },
    { inv: { ...empty.inv, [red]: { start: '101', end: '56' } } },
    { inv: { ...empty.inv, [blue]: { start: '40', end: '' } } },
    { inv: { ...empty.inv, Лайм: { start: '10', end: '0' } } },
    { inv: { ...empty.inv, Тмин: { start: '1', end: '1' } } },
    { arrivals: [{ name: 'Мята', brand: 'Лёд', grams: '10', price: '70' }] },
  ]) expect((await previewLossCopy({ ...empty, ...patch }, text)).issue).toBeTruthy();
});

it('не обращается к чужому профилю и отделяет аккаунты, не копируя их реквизиты', async () => {
  const signed = { ...original, profile: { ...original.profile, tgId: 123 },
    get venueArchives() { throw new Error('нельзя читать'); } };
  expect((await makeLossCopy(signed, 124)).issue).toBeTruthy();
  expect((await makeLossCopy(signed)).issue).toBeTruthy();
  const file = await makeLossCopy(signed, 123);
  expect(file.count).toBe(3);
  expect((await previewLossCopy(empty, file.text)).issue).toBeTruthy();
  expect((await previewLossCopy(empty, file.text, 124)).issue).toBeTruthy();
  expect((await previewLossCopy(empty, file.text, 123)).entries).toHaveLength(3);
});

it('блокирует повреждённый или чрезмерный файл, неизвестные поля, дробные значения и потерянный ноль', async () => {
  const { text } = await makeLossCopy(original);
  for (const malformed of [null, '', 'not json', 'день;вес', ' '.repeat(MAX_LOSS_BYTES + 1), '{}',
    text.replace('405', '404'), text.replace('"version":1', '"version":0,"version":1')]) {
    expect((await previewLossCopy(empty, malformed)).issue).toBeTruthy();
  }
  for (const alter of [f => { f.more = 1; }, f => { f.rows = []; }, f => f.rows.shift(),
    f => { f.rows[0][3] = null; }, f => { f.rows[0][3] = 0.01; }, f => { f.rows[0][2] = 0; },
    f => { f.rows[0][0] = '__proto__'; }, f => { f.rows[0][3] = -1; }, f => { f.rows.push(f.rows[0]); }]) {
    const file = JSON.parse(text);
    alter(file);
    expect((await previewLossCopy(empty, JSON.stringify(file))).issue).toBeTruthy();
  }
});

it('не выдаёт копию при спорных, чужих, дублирующихся или недоступных замерах', async () => {
  const book = original.shiftLosses;
  for (const d of [empty, { ...original, inv: {} }, { ...original, days: '3' },
    { ...original, inv: { ...original.inv, [red]: { start: '100', end: '99' } } },
    { ...original, shiftLosses: { ...book, venue: 'other' } },
    { ...original, shiftLosses: { ...book, entries: [...book.entries, book.entries[0]] } }]) {
    expect((await makeLossCopy(d)).issue).toBeTruthy();
  }
});

it('сохраняет подтверждённые нули в первом периоде без истории и не требует цены для измеренного веса', async () => {
  const first = { ...empty, history: [], prices: {}, actionLog: [] };
  const record = put(first, red, '1', '0');
  const file = await makeLossCopy(record);
  const preview = await previewLossCopy(first, file.text);
  expect(preview.total).toBe(0);
  expect((await restoreLossCopy(first, preview, true)).next.shiftLosses).toEqual(record.shiftLosses);
  expect((await previewLossCopy({ ...first, history: [{ id: 'new-period' }] }, file.text)).issue).toBeTruthy();
});

it('при недоступной проверке браузера не даёт файл и не проводит просмотр', async () => {
  const { text } = await makeLossCopy(original);
  vi.stubGlobal('crypto', {});
  expect((await makeLossCopy(original)).issue).toMatch(/Браузер/);
  expect((await previewLossCopy(empty, text)).issue).toMatch(/Браузер/);
});
