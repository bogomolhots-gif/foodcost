import { describe, expect, it } from 'vitest';
import { DEFAULTS, computeShelf, receiptFlavor } from './calc.js';
import { appendVenueCalculations, exportCalculations, readCalculations, restoreCalculations, switchVenue } from './stations.js';
import { postTransfer, previewTransfer, reverseTransfer } from './stock-transfers.js';
import { acceptCountSheet, countFile, countOptions, issueCountSheet, MAX_SHEET_BYTES, readCountFile, readGrams,
  reviewCountSheet, SHEET_SIZE, trackCountEdits, validCountJournal, withdrawCountSheet } from './count-sheets.js';

const at = '2027-01-01T10:00:00.000Z';
const key = receiptFlavor({ name: 'Мята', brand: 'A' }).key;
const sibling = receiptFlavor({ name: 'Мята', brand: 'B' }).key;
const other = { ...DEFAULTS, inv: { [key]: { start: '30' } }, prices: { [key]: '6' } };
const station = { ...DEFAULTS, venueId: 'private-store', seenDemo: true,
  profile: { consent: true, name: 'Мастер', venue: 'Север', phone: '+79876541234' },
  inv: { [key]: { start: '123.45', end: '' }, [sibling]: { start: '70' }, Лимон: { start: '40', end: '0' } },
  prices: { [key]: '11.53', [sibling]: '9' }, menuSales: { private: 12 }, factHookahs: '12',
  arrivals: [{ name: 'Лайм', grams: '28.15', price: '380.9', supplier: 'Не раскрывать' }],
  queue: [{ id: 'report' }], venueArchives: [{ id: 'b', name: 'Юг', data: other }] };
let n = 0;
const newId = () => 'private-free-' + String(++n).padStart(6, '0');
const issue = (keys = [key, sibling, 'Лайм'], state = station) => issueCountSheet(state, keys, newId, at);
const copy = value => JSON.parse(JSON.stringify(value));
const all = file => file.rows.map(row => row.id);
const answer = sheet => countFile(sheet, ['30,5', '0', '']);
const change = (state, patch) => trackCountEdits(state, { ...state, ...patch });

describe('Распределение полки и обмен листами', () => {
  it('передаёт только случайные коды, названия и бренды, в ответе добавляет только замеры', () => {
    const { sheet, next } = issue();
    const file = countFile(sheet);
    expect(file.rows[0]).toEqual({ name: 'Мята', brand: 'A', id: sheet.rows[0].id });
    expect(file.rows[1].brand).toBe('B');
    expect(Object.keys(file).sort()).toEqual(['format', 'id', 'kind', 'rows', 'version']);
    const result = answer(file);
    for (const payload of [file, result]) {
      const raw = JSON.stringify(payload);
      expect(raw).not.toMatch(/Мастер|Север|Юг|798765|123.45|11.53|380.9|поставщик|раскрывать|report|private-store|sales|venue|key|start|end"|price|baseG|2027/iu);
      expect(readCountFile(raw).file).toEqual(payload);
    }
    expect(result.rows.map(row => row.grams)).toEqual(['30,5', '0', '']);
    expect(next.inv).toBe(station.inv);
    expect(next.prices).toBe(station.prices);
    expect(next.periodUndo).toBe(station.periodUndo);
  });

  it('делит полку без пересечений, не выдаёт измеренные или неоднозначные строки', () => {
    expect(countOptions(station).choices.map(row => row.key).sort()).toEqual([key, sibling, 'Лайм'].sort());
    const first = issue([key]);
    expect(issue([key, sibling], first.next).next).toBeUndefined();
    expect(issue([key, key]).next).toBeUndefined();
    expect(issue(['Лимон']).next).toBeUndefined();
    const second = issue([sibling, 'Лайм'], first.next);
    expect(countOptions(second.next).choices).toHaveLength(0);
    expect(countOptions(second.next).pending).toHaveLength(2);
    const broken = { ...station, inv: { Мята: { start: '80' }, мята: { start: '10' }, Банан: { start: '8 50' } },
      arrivals: [{ name: 'Яблоко', grams: '8foo', price: '4' }] };
    expect(countOptions(broken).choices).toHaveLength(0);
  });

  it('проверяет предел размера, уникальность кодов и структуру журнала', () => {
    const inv = Object.fromEntries(Array.from({ length: SHEET_SIZE + 1 }, (_, i) => ['Позиция ' + i, { start: '5' }]));
    expect(issue(Object.keys(inv), { ...station, inv }).next).toBeUndefined();
    expect(issueCountSheet(station, [key, sibling], () => 'duplicate-key', at).next).toBeUndefined();
    expect(readCountFile(' '.repeat(MAX_SHEET_BYTES + 1)).file).toBeUndefined();
    for (const countSheets of [true, [{}], [{ ...issue().sheet, rows: [null], size: 1 }]]) {
      expect(validCountJournal({ countSheets })).toBe(false);
      expect(countOptions({ ...station, countSheets }).choices).toHaveLength(0);
    }
  });

  it.each(['-1', '1e1', '1 0', '1.000', '0,001', '5 г', 'Infinity', '12.', '', 0, null, [], {}, '9007199254740991'])(
    'отклоняет значение %j и не принимает его за ноль', raw => expect(readGrams(raw)).toBeNull());

  it('поддерживает явный ноль и частичный ответ, не создаёт полностью пустой или ошибочный', () => {
    const { sheet } = issue();
    expect(countFile(sheet, ['', '', ''])).toBeNull();
    expect(countFile(sheet, ['25', '1,234', '0'])).toBeNull();
    const draft = answer(sheet);
    const final = countFile(draft, draft.rows.map(row => row.grams || '10'));
    expect(final.rows.map(row => row.grams)).toEqual(['30,5', '0', '10']);
  });

  it.each([
    file => { file.kind = 'other'; }, file => { file.version = 2; }, file => { file.venueId = 'b'; },
    file => { file.rows[0].key = 'Лимон'; }, file => { file.rows[0].grams = '-10'; },
    file => { file.rows[0].id = file.rows[1].id; }, file => { file.rows[0] = null; },
    file => { file.rows[0].brand = 'B'; }, file => { file.rows = []; },
  ])('не принимает изменённую структуру файла %#', damage => {
    const { sheet, next } = issue();
    const file = answer(sheet);
    damage(file);
    expect(readCountFile(JSON.stringify(file)).issue).toBeTruthy();
    expect(reviewCountSheet(next, file).issue).toBeTruthy();
  });
});

describe('Сверка ответа', () => {
  it('отклоняет другой адрес, замену идентификатора на другой лист, потерю строки и подмену бренда', () => {
    const one = issue([key]);
    const two = issue([sibling], one.next);
    const response = answer(one.sheet);
    expect(reviewCountSheet(switchVenue(two.next, 'b'), response).issue).toMatch(/не выдавался/u);
    expect(reviewCountSheet({ ...two.next, venueId: 'b' }, response).issue).toMatch(/заведение/u);
    expect(reviewCountSheet(two.next, { ...response, id: two.sheet.id }).issue).toBeTruthy();
    expect(reviewCountSheet(two.next, countFile(one.sheet)).issue).toMatch(/задание/u);
    const multi = issue();
    for (const modify of [file => file.rows.pop(), file => file.rows.reverse(),
      file => { file.rows[0].brand = 'Другой'; }, file => { file.rows[0].id = newId(); }]) {
      const file = answer(multi.sheet);
      modify(file);
      expect(acceptCountSheet(multi.next, file, all(file)).next).toBeUndefined();
    }
  });

  it('принимает только явно выбранные строки, сохраняет ноль и оставляет пропуски незаполненными', () => {
    const data = { ...station, transferHead: 'id-1', periodUndo: { id: 'old' } };
    const { sheet, next } = issue(undefined, data);
    const response = answer(sheet);
    expect(reviewCountSheet(next, response).available).toBe(2);
    expect(acceptCountSheet(next, response, all(response)).next).toBeUndefined();
    expect(acceptCountSheet(next, response, []).next).toBeUndefined();
    const written = acceptCountSheet(next, response, all(response).slice(0, 2));
    expect(written.count).toBe(2);
    expect(written.next.inv).toEqual({ ...station.inv, [key]: { start: '123.45', end: '30.5' }, [sibling]: { start: '70', end: '0' } });
    expect(written.next.transferHead).toBeNull();
    expect(written.next.periodUndo).toBeNull();
    for (const field of ['prices', 'arrivals', 'queue', 'menuSales', 'profile', 'venueArchives', 'history']) {
      expect(written.next[field]).toBe(station[field]);
    }
    expect(next.inv).toBe(station.inv);
    expect(countOptions(written.next).choices.map(row => row.key)).toEqual(['Лайм']);
    expect(reviewCountSheet(copy(written.next), response).issue).toMatch(/уже принят/u);
    expect(acceptCountSheet(written.next, countFile(sheet, ['7', '1', '0']), all(response)).next).toBeUndefined();
  });

  it('не заменяет ручной результат и ранее очищенное поле, защищает от устаревшего просмотра', () => {
    const { sheet, next } = issue();
    const file = countFile(sheet, ['10', '30', '12']);
    const edited = change(next, { inv: { ...next.inv, [key]: { ...next.inv[key], end: '0' } } });
    expect(reviewCountSheet(edited, file).rows[0].reason).toMatch(/свой замер/u);
    const cleared = change(edited, { inv: next.inv });
    expect(reviewCountSheet(cleared, file).rows[0].reason).toMatch(/менялась/u);
    expect(acceptCountSheet(cleared, file, all(file)).next).toBeUndefined();
    const applied = acceptCountSheet(cleared, file, [file.rows[1].id]);
    expect(applied.next.inv[key].end).toBe('');
    expect(applied.next.inv[sibling].end).toBe('30');
    expect(applied.next.inv.Лайм).toBeUndefined();
  });

  it('отделяет превышение в сотую грамма от изменённых приходов и состава полки', () => {
    const { sheet, next } = issue();
    const response = countFile(sheet, ['123,46', '70', '28.15']);
    const edited = change(next, { arrivals: [{ ...station.arrivals[0], grams: '30' }] });
    const review = reviewCountSheet(edited, response);
    expect(review.rows.map(row => row.reason)).toEqual(['Больше доступного веса', '', 'Позиция менялась после выдачи']);
    expect(acceptCountSheet(edited, response, [response.rows[0].id]).next).toBeUndefined();
    const ambiguous = { ...next, arrivals: [...next.arrivals, { name: 'лайм', grams: '5', price: '1' }] };
    expect(reviewCountSheet(ambiguous, response).rows[2].reason).toBeTruthy();
  });

  it('сохраняет старый ключ остатков при единственном совпадении с брендовым приходом', () => {
    const data = { ...station, inv: { Мята: { start: '20' } }, prices: { Мята: '5' },
      arrivals: [{ name: 'Мята', brand: 'A', grams: '50', price: '250' }] };
    const { sheet, next } = issue([key], data);
    const file = answer(sheet);
    const written = acceptCountSheet(next, file, all(file)).next;
    expect(written.inv).toEqual({ Мята: { start: '20', end: '30.5' } });
    expect(computeShelf(written).usedG).toBe(39.5);
    expect(written.prices).toBe(data.prices);
  });

  it('переживает переключение, но закрытие, отзыв, изменение срока и импорт копии гасят старые ответы', () => {
    const { sheet, next } = issue();
    const file = answer(sheet);
    const switched = switchVenue(switchVenue(next, 'b'), station.venueId);
    expect(reviewCountSheet(switched, file).available).toBe(2);
    const backup = exportCalculations(next);
    expect(JSON.stringify(backup)).not.toContain(file.rows[0].id);
    const imported = readCalculations(copy(backup));
    const app = appendVenueCalculations(next, imported, 'copy');
    for (const state of [change(next, { days: '10' }), change(next, { history: [{ id: 'close' }] }),
      withdrawCountSheet(next, sheet).next, restoreCalculations(station, imported), switchVenue(app, 'copy_1')]) {
      expect(reviewCountSheet(state, file).issue).toBeTruthy();
      expect(countOptions(state).pending).toHaveLength(0);
    }
    expect(reviewCountSheet(app, file).available).toBe(2);
  });

  it('перемещение и обратная операция не оживляют листы ни отправителя, ни получателя', () => {
    const one = issue([key], { ...station, menuSales: {}, factHookahs: '', inv: { [key]: { start: '123.45' } } });
    const two = issue([key], switchVenue(one.next, 'b'));
    const source = switchVenue(two.next, station.venueId);
    const plan = previewTransfer(source, { key, toId: 'b', grams: '25' });
    const moved = postTransfer(source, plan.move, 'record', at);
    const reversed = reverseTransfer(moved.next, moved.record, at).next;
    expect(reviewCountSheet(reversed, answer(one.sheet)).available).toBe(0);
    expect(reviewCountSheet(switchVenue(reversed, 'b'), answer(two.sheet)).available).toBe(0);
  });
});
