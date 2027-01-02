import React, { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { lossBasis } from './menu-basis.js';
import { changeLoss, closedShiftReport, shiftCsv, shiftReport, undoLoss } from './shift-losses.js';
import LossCopy from './LossCopy.jsx';
import LossPeriods from './LossPeriods.jsx';

const money = new Intl.NumberFormat('ru-RU', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const quantity = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 8 });
const rub = n => n === null ? 'нет цены' : money.format(n / 100) + ' ₽';
const grams = n => n === null ? 'нет замера' : (n && Math.abs(n) < 1e-8
  ? n.toLocaleString('ru-RU', { notation: 'scientific' }) : quantity.format(n)) + ' г';
const pair = (weight, cost) => grams(weight) + ' · ' + rub(cost);
const name = row => [row.name, row.brand].filter(Boolean).join(' · ');
const shiftName = row => 'День ' + row.day + ' · смена ' + row.shift;
const page = 8;
const oldWindows = 'До первого замера обновите старые окна Food Cost. В них при смене заведения могут пропасть записи о потерях.';

function Line({ title, children }) {
  return <div className="sl-line"><span>{title}</span><b>{children}</b></div>;
}

function Balance({ data, sales }) {
  const b = data.balance;
  return <section className="sl-card">
    <h3>Сверка с меню</h3>
    {b ? <>
      <Line title="Выручка по меню">{rub(b.revenue)}</Line>
      <Line title="Затраты по рецептам">{rub(b.cost)}</Line>
      <Line title="После себестоимости">{rub(b.remaining)}</Line>
      <h4>Изменение затрат</h4>
      <Line title="Измеренные потери">{data.entries.length ? rub(b.logged) : 'нет записей'}</Line>
      <Line title="Не объяснено">{rub(b.unexplained)}</Line>
      {b.rounding !== 0 && <Line title="Округление">{rub(b.rounding)}</Line>}
      <div className="sl-final"><Line title="С учётом замеров табака">{rub(b.after)}</Line></div>
      <p>Плюс увеличивает затраты, минус уменьшает. Потери уже учтены в расходе по полке. Второго вычета нет.</p>
    </> : <>
      {Number.isFinite(sales?.revenue) && <Line title="Выручка по меню">{rub(Math.round(sales.revenue * 100))}</Line>}
      <p>Нет полной сверки. Проверьте вес на начало, замеры, цены, продажи по рецептам и итог кассы за этот период.</p>
    </>}
    <small>Цены меню без скидок. Уголь, чаши и расходники по плану. Аренда, налоги и зарплаты не учтены.</small>
  </section>;
}

function Products({ data, add, measure }) {
  const [query, setQuery] = useState('');
  const [limit, setLimit] = useState(page);
  const filtered = data.rows.filter(row => name(row).toLowerCase().includes(query.trim().toLowerCase()));
  return <>
    {data.rows.length > page && <input type="search" aria-label="Поиск потерь по позиции" placeholder="Аромат или бренд"
      value={query} onChange={event => { setQuery(event.target.value); setLimit(page); }} />}
    {!data.rows.length ? <p>Добавьте на полку начальные остатки или приход.</p> : !filtered.length && <p>Нет совпадений</p>}
    {filtered.slice(0, limit).map(row => <article key={row.key} className="sl-card">
      <h3>{name(row)}</h3>
      <Line title="Расход по полке">{grams(row.used)}</Line>
      <Line title="По рецептам">{row.plan === null ? 'нет сверки' : grams(row.plan)}</Line>
      <Line title="Потери">{row.logged === null ? 'нет записей' : row.problem
        ? grams(row.logged) + ' · проверить' : pair(row.logged, row.loggedCost)}</Line>
      {row.rest !== null && <div className="sl-final">
        <Line title="Не объяснено">{pair(row.rest, row.restCost)}</Line>
      </div>}
      {row.problem && <p role="alert">{row.problem}. {row.logged !== null && 'Проверьте вкладку «Смены».'}</p>}
      {row.rate === null && <small>Стоимость неизвестна. Проверьте цены поступлений и остатка на начало.</small>}
      {!row.problem && add && <button type="button" onClick={() => add(row)}
        aria-label={'Внести потери · ' + name(row)}>Внести потери</button>}
      {row.problem && !row.removed && measure && <button type="button"
        onClick={() => measure(row.key)}>Проверить замер · {name(row)}</button>}
    </article>)}
    {limit < filtered.length && <button type="button" onClick={() => setLimit(limit + page)}>Ещё позиции</button>}
  </>;
}

function Shifts({ data, edit }) {
  const [limit, setLimit] = useState(page);
  const csv = useMemo(() => shiftCsv(data), [data]);
  return <>
    {csv && <a className="sl-download" download="foodcost-потери.csv"
      href={'data:text/csv;charset=utf-8,' + encodeURIComponent(csv.replace(/[\uD800-\uDFFF]/gu, '\uFFFD'))}>
      Скачать потери CSV</a>}
    {!data.shifts.length && <p>Смены появятся после ввода замеров потерь по позициям. Даты и номера смен по остаткам определить нельзя.</p>}
    {data.shifts.slice(0, limit).map(shift => <section key={shift.day + '-' + shift.shift} className="sl-card">
      <h3>{shiftName(shift)}</h3>
      {shift.problem ? <p role="alert">Уточните записи этой смены.</p> : <strong>{pair(shift.grams, shift.cost)}</strong>}
      {shift.entries.map(entry => <div className="sl-entry" key={entry.key}>
        <b>{name(entry)}</b>
        <small>{entry.problem ? grams(entry.grams) + ' · ' + entry.problem : pair(entry.grams, entry.cost)}</small>
        {edit && <div className="sl-actions">
          {!entry.problem && <button type="button" aria-label={'Исправить · ' + name(entry) + ' · ' + shiftName(entry)}
            onClick={() => edit(entry, false)}>Исправить</button>}
          <button type="button" aria-label={'Удалить · ' + name(entry) + ' · ' + shiftName(entry)}
            onClick={() => edit(entry, true)}>Удалить</button>
        </div>}
      </div>)}
    </section>)}
    {limit < data.shifts.length && <button type="button" onClick={() => setLimit(limit + page)}>Ещё смены</button>}
    {!!data.entries.length && <small>Только внесённые смены. Суммы по позиции округляются нарастающим итогом до копейки. Пустая сумма в CSV означает отсутствие цены.</small>}
  </>;
}

function Editor({ draft, days, save, cancel, blocked, top }) {
  const { row, entry, remove, before } = draft;
  const [input, set] = useState(() => ({ key: row.key, day: String(entry?.day ?? ''),
    shift: String(entry?.shift ?? ''), grams: String(entry?.grams ?? '') }));
  const [confirm, setConfirm] = useState(!!remove);
  const full = input.day && input.shift && input.grams;
  const result = useMemo(() => remove || full ? changeLoss(before, remove ? null : input, entry?.index) : null,
    [before, input, entry, full, remove]);
  const field = (key, title, placeholder) => <label>{title}
    <input aria-label={title} inputMode={key === 'grams' ? 'decimal' : 'numeric'}
      value={input[key]} maxLength={18} placeholder={placeholder}
      onChange={event => set({ ...input, [key]: event.target.value })} />
  </label>;
  return <section className="sl-card">
    <h3>{name(row)}</h3>
    {confirm ? <>
      <h4>{remove ? 'Удалить запись о потерях?' : 'Проверьте измеренный вес'}</h4>
      <Line title={shiftName(input)}>{grams(Number(input.grams.replace(',', '.')))}</Line>
      {entry && !remove && <p>Заменит прежнюю запись · {shiftName(entry)} · {grams(entry.grams)}.</p>}
      <p>Остатки и суммы продаж не изменятся.</p>
      <button className="sl-primary" type="button" disabled={!!blocked || !result?.next} onClick={() => save(result)}>
        {remove ? 'Подтвердить удаление' : 'Подтвердить потери'}</button>
      {!remove && <button type="button" onClick={() => setConfirm(false)}>Вернуться к вводу</button>}
    </> : <>
      {!before.shiftLosses && <p className="sl-warning">{oldWindows}</p>}
      <p>Внесите общий вес измеренных потерь этой позиции за одну смену. Для подтверждённого отсутствия потерь введите 0.</p>
      <Line title="Расход за период">{grams(row.used)}</Line>
      <Line title="Потери уже внесены">{row.logged === null ? 'нет записей' : grams(row.logged)}</Line>
      <div className="sl-fields">
        {field('day', 'День периода', '1–' + days)}
        {field('shift', '№ смены за день', '№')}
      </div>
      {field('grams', 'Потери за смену, г', '0,00')}
      <button type="button" className="sl-primary" disabled={!!blocked || !result?.next}
        onClick={() => { setConfirm(true); top(); }}>Проверить запись</button>
    </>}
    {result?.issue && <p role="alert">{result.issue}</p>}
    <button type="button" onClick={cancel}>Отменить ввод</button>
  </section>;
}

export default function ShiftLosses({ station, shelf, labels, report, sales: currentSales, review, save, blocked, closeGuard, measure, user }) {
  const root = useRef(null);
  const [selected, select] = useState(-1);
  const [view, setView] = useState('products');
  const [undo, setUndo] = useState(null);
  const [draft, setDraft] = useState(null);
  const [leave, setLeave] = useState(false);
  const [error, setError] = useState('');
  const [clear, setClear] = useState(false);
  const [comparisonPair, setComparisonPair] = useState(null);
  const [compare, setCompare] = useState(false);
  const [copy, setCopy] = useState(false);
  const [copyDirty, setCopyDirty] = useState(false);
  const live = selected === -1;
  const period = station.history?.[selected];
  const basis = useMemo(() => live ? lossBasis(station, shelf, review, report) : period?.losses,
    [live, station, shelf, review, report, period]);
  const sales = live ? currentSales : period?.soldMenu;
  const data = useMemo(() => live ? shiftReport(station.venueId, basis, sales)
    : closedShiftReport(station.venueId, period), [station.venueId, basis, sales, live, period]);
  const top = () => {
    const sheet = root.current.closest('.sheet');
    if (sheet) sheet.scrollTop = 0;
    root.current.focus({ preventScroll: true });
  };
  function reset() {
    setCopy(false); setCopyDirty(false);
    setError(''); setLeave(false); setDraft(null); setClear(false); top();
  }
  useLayoutEffect(() => {
    closeGuard.current = () => {
      if (!draft && !copyDirty) return false;
      setLeave(true);
      top();
      return true;
    };
    return () => { closeGuard.current = null; };
  }, [closeGuard, draft, copyDirty]);
  const commit = (result, reverting = false) => {
    const message = (draft && draft.before !== station && 'Полка изменилась. Откройте запись заново.') ||
      blocked || result.issue || save(station, result.next);
    if (message) { setError(message); top(); return; }
    setUndo(reverting ? null : { before: station, after: result.next, restored: copy });
    if (copy && !reverting) setView('shifts');
    reset();
  };
  const edit = (entry, remove) => {
    setDraft({ before: station, row: data.rows.find(r => r.key === entry.key), entry, remove });
    top();
  };
  const add = row => { setDraft({ before: station, row }); top(); };
  if (compare) return <div className="shift-losses" tabIndex={-1} ref={root}>
    <small>{station.profile?.venue || 'Заведение'} · Сравнение потерь</small>
    <LossPeriods history={station.history} venue={station.venueId} labels={labels} selected={selected} pair={comparisonPair}
      back={() => { setCompare(false); top(); }}
      inspect={(index, pair) => { setComparisonPair(pair); setCompare(false); select(index); setView('shifts'); reset(); }} />
  </div>;
  return <div className="shift-losses" tabIndex={-1} ref={root}>
    <small>{station.profile?.venue || 'Заведение'} · {live ? 'Текущий период' : 'Закрытый период'}</small>
    {error && <p role="alert">{error}</p>}
    {live && blocked && <p role="alert">{blocked}</p>}
    {leave && <section className="sl-card">
      <b>Завершить без записи?</b>
      <button type="button" onClick={() => setLeave(false)}>Продолжить ввод</button>
      <button type="button" onClick={reset}>Выйти без сохранения</button>
    </section>}
    {copy ? <>
      <LossCopy station={station} user={user} blocked={blocked} commit={commit} top={top} dirty={setCopyDirty} />
      <button type="button" onClick={() => { if (!closeGuard.current?.()) reset(); }}>К потерям</button>
    </> : draft ? <Editor draft={draft} days={basis.days} save={commit} cancel={reset} blocked={blocked} top={top} /> : <>
      {!!labels.length && <label className="sl-period"><select aria-label="Период для потерь" value={selected}
        onChange={event => { setComparisonPair(null); select(Number(event.target.value)); setView('products'); reset(); }}>
        <option value={-1}>Текущий период</option>
        {labels.map((label, index) => <option value={index} key={index}>{label}</option>)}
      </select></label>}
      {!!labels.length && !clear && <button className="sl-undo" type="button"
        onClick={() => { setCompare(true); top(); }}>Сравнить потери за периоды</button>}
      {live && undo && undo.after === station && <>
        {undo.restored && <p role="status">Ведомость восстановлена. Остатки и продажи не изменились.</p>}
        <button className="sl-undo" type="button"
          disabled={!!blocked} onClick={() => commit(undoLoss(station, undo), true)}>Отменить последнее изменение</button>
      </>}
      {data.issue ? <section className="sl-card">
        <p>{data.issue}</p>
        {live && station.shiftLosses?.venue === station.venueId && (clear ? <>
          <p>Записи о потерях текущего периода будут удалены. Замеры и остатки сохранятся.</p>
          <button type="button" disabled={!!blocked} onClick={() => commit({ next: { ...station, shiftLosses: null } })}>
            Подтвердить очистку</button>
          <button type="button" onClick={() => setClear(false)}>Оставить записи</button>
        </> : <button type="button" onClick={() => setClear(true)}>Очистить ведомость</button>)}
      </section> : <>
        <section className="sl-card sl-head">
          <small>Потери по записям · смен {data.shifts.length}</small>
          <strong>{data.conflict ? 'Проверьте записи' : data.total === null ? 'Нет записей' : pair(data.total, data.cost)}</strong>
          <p>Только подтверждённые потери. Отсутствие записи не означает ноль.</p>
          {live && !data.entries.length && <p className="sl-warning">{oldWindows}</p>}
          {(live ? !station.seenDemo : period.preliminary) && <small>Предварительный расчёт.</small>}
          {live && <button className="sl-open-copy" type="button" onClick={() => { setCopy(true); top(); }}>
            {data.entries.length ? 'Сохранить ведомость' : 'Восстановить ведомость'}
          </button>}
        </section>
        <div className="sl-tabs" role="group" aria-label="Разбор потерь">
          {Object.entries({ products: 'Позиции', shifts: 'Смены', sales: 'Выручка' }).map(([id, title]) =>
            <button type="button" aria-pressed={view === id} key={id} onClick={() => setView(id)}>{title}</button>)}
        </div>
        {view === 'products' && <>
          <p>Из расхода вычитаем норму проданных рецептов и внесённые потери. Остаток разницы требует проверки. Минус означает расход ниже ожидаемого.</p>
          <Products data={data} add={live && add} measure={live && measure} />
        </>}
        {view === 'shifts' && <Shifts data={data} edit={live && edit} />}
        {view === 'sales' && <Balance data={data} sales={sales} />}
        {live && <small>Ведомость не списывает товар. Если внести потери, при закрытии сохранятся замеры по позициям и записи смен этого периода. После двух закрытий можно сравнить потери по весу и цене.</small>}
      </>}
    </>}
  </div>;
}
