import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { addShiftRecipe, shiftMenu, shiftPlan, shiftSheetCsv } from './shift-prep.js';
import styles from './shift-plan.css?inline';
import ShiftOrder from './ShiftOrder.jsx';
import ShiftSupply from './ShiftSupply.jsx';

const weight = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 6 });
const rubles = new Intl.NumberFormat('ru-RU', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const grams = amount => weight.format(amount) + ' г';
const money = cents => cents == null ? '—' : rubles.format(cents / 100) + ' ₽';
const pageSize = 8;
const normalize = text => text.normalize('NFKC').toLocaleLowerCase('ru').replaceAll('ё', 'е').trim();

function Summary({ plan, example, openOrder, openSupply }) {
  if (plan.error) return <p className="sp-alert" role="alert">{plan.error}</p>;
  if (plan.empty) return null;
  const full = plan.shortG !== null;
  return <section className="sp-summary" role="status" aria-label="Потребность за смену">
    <strong className={plan.knownShortG ? 'sp-alert' : full ? 'sp-ok' : 'sp-warn'}>
      {plan.knownShortG ? 'Не хватает ' + (full ? '' : 'минимум ') + grams(plan.knownShortG)
        : full ? 'По замерам хватает' : 'Запас не подтверждён'}
    </strong>
    <div className="sp-line"><b>Чаш · {plan.bowls}</b><b>{grams(plan.requiredG)}</b></div>
    {!full && <small className="sp-warn">Замеры · {plan.measured} из {plan.items.length} позиций</small>}
    <details>
      <summary>Себестоимость · {money(plan.totalCents)}</summary>
      <div className="sp-line">Табак<b>{money(plan.tobaccoCents)}</b></div>
      <div className="sp-line">Уголь, чаши и расходники<b>{money(plan.extrasCents)}</b></div>
      {plan.totalCents === null && <small className="sp-warn">{plan.tobaccoCents === null
        ? 'Сверьте состав и цены на вкладке «Полка».' : 'Проверьте параметры расчёта.'}</small>}
      <p>Оценка на все выбранные чаши, включая недостающий табак. Берём средние цены полки и затраты точки на чашу. Округляем итог за всю смену.</p>
    </details>
    <button className="sp-check" type="button" onClick={openOrder}>
      Сколько чаш получится<span aria-hidden="true">→</span>
    </button>
    {plan.shortG !== 0 && <button className="sp-check" type="button" onClick={openSupply}>
      Докупить к смене<span aria-hidden="true">→</span>
    </button>}
    {example && <small className="sp-warn">Проверьте исходные цифры из примера.</small>}
  </section>;
}

function Picker({ menu, rows, choose, done }) {
  const [query, setQuery] = useState('');
  const [limit, setLimit] = useState(pageSize);
  const picked = new Set(rows.map(row => row.menuId));
  const options = [...menu.values()].filter(item => !picked.has(item.id));
  const search = normalize(query);
  const visible = search ? options.filter(item => normalize(item.name).includes(search)) : options;
  return <section className="sp-chooser" aria-label="Добавить из меню">
    <div className="sp-line"><b>Чаши заведения</b>{!!rows.length && <button type="button" onClick={done}>К плану</button>}</div>
    {options.length > pageSize && <input type="search" aria-label="Поиск чаши в меню" placeholder="Найти чашу"
      value={query} onChange={event => { setQuery(event.target.value); setLimit(pageSize); }} />}
    {!visible.length && <p>{options.length ? 'Проверьте название чаши.' : !menu.size
      ? 'В меню пока нет чаш. Добавьте микс или рецепт гостя на вкладке «Расчёт».' : 'Все чаши меню уже в плане.'}</p>}
    {visible.slice(0, limit).map(item => <div key={item.id}>
      <button type="button" disabled={!!item.problem} onClick={() => choose(item.id)}
        aria-label={'Добавить в план · ' + item.name}>{item.name}<span aria-hidden="true">＋</span></button>
      {item.problem && <small className="sp-warn">{item.problem}</small>}
    </div>)}
    {visible.length > limit && <button type="button" onClick={() => setLimit(limit + pageSize)}>Ещё чаши</button>}
  </section>;
}

function Cup({ row, result, invalid, update, remove }) {
  const count = Number(row.quantity);
  const change = delta => update(String(count + delta));
  return <article className="sp-row" aria-label={row.title}>
    <b>{row.title}</b>
    <div className="sp-line">
      <div className="sp-step">
        <button type="button" aria-label={'Меньше · ' + row.title} disabled={invalid || count <= 1} onClick={() => change(-1)}>−</button>
        <input aria-label={'Чаш · ' + row.title} inputMode="numeric" autoComplete="off" aria-invalid={invalid}
          value={row.quantity} onChange={event => update(event.target.value)} />
        <button type="button" aria-label={'Больше · ' + row.title} disabled={invalid || count >= 999} onClick={() => change(1)}>+</button>
      </div>
      <button type="button" aria-label={'Убрать из плана · ' + row.title} onClick={remove}>Убрать</button>
    </div>
    {result?.capacity != null && (result.capacity < count
      ? result.capacity > 0
        ? <button className="sp-adjust" type="button" onClick={() => update(String(result.capacity))}
          aria-label={'Снизить до ' + result.capacity + ' · ' + row.title}>Снизить количество до {result.capacity}</button>
        : <small className="sp-warn">Если оставить остальные чаши, на эту позицию не хватит.</small>
      : <small>При том же составе плана · до {weight.format(result.capacity)} шт.</small>)}
    <details><summary>Состав{result && ' · ' + grams(result.grams) + ' на чашу'}</summary>
      {row.parts.map(part => <div key={part.key} className="sp-line">{part.label}<b>{grams(part.dose / 1e6)}</b></div>)}
    </details>
  </article>;
}

function Ingredient({ item, measure }) {
  return <article className="sp-row" aria-label={item.label}>
    <div className="sp-line"><b>{item.label}</b>{item.cents !== null && <b>{money(item.cents)}</b>}</div>
    <div className="sp-line">Нужно {grams(item.requiredG)}{item.stockG !== null && <span>Замер {grams(item.stockG)}</span>}</div>
    {item.shortG > 0 && <b className="sp-alert">Не хватает {grams(item.shortG)}</b>}
    {item.remaining !== null && <b className="sp-ok">Останется {grams(item.remaining)}</b>}
    {item.problem && <small className="sp-warn">{item.problem}</small>}
    {item.priceProblem && <small className="sp-warn">{item.priceProblem}</small>}
    <ul>{item.uses.map((use, i) => <li key={i}>{use.title} · {use.count} × {grams(use.doseG)} = {grams(use.grams)}</li>)}</ul>
    {['unmeasured', 'invalid'].includes(item.stockIssue) &&
      <button type="button" onClick={() => measure(item.key)}>К замеру · {item.label}</button>}
  </article>;
}

export default function ShiftPlan({ shift, updateDraft, station, entries, shelf, cost, invalidCost, batch, isFresh, measure, pricing, supplierPrices }) {
  const box = useRef(null);
  const menu = useMemo(() => shiftMenu(entries, station.menuRecipes), [entries, station.menuRecipes]);
  const [selection, setSelection] = useState(() => addShiftRecipe(shift.rows, menu, shift.seed));
  const { rows, notice, error } = selection;
  const [mode, setMode] = useState('cups');
  const [supply, setSupply] = useState({});
  const [limit, setLimit] = useState(pageSize);
  const [stale, setStale] = useState(() => !isFresh());
  const inputs = useMemo(() => ({ menu, shelf, cost, arrivals: station.arrivals, invalidCost, batch }),
    [menu, shelf, cost, station.arrivals, invalidCost, batch]);
  const plan = useMemo(() => shiftPlan(rows, inputs), [rows, inputs]);
  const csv = useMemo(() => ['cups', 'stock'].includes(mode) ? encodeURIComponent(shiftSheetCsv(plan).replace(/[\uD800-\uDFFF]/gu, '\uFFFD')) : '', [plan, mode]);
  const enough = rows.length > 0 && !plan.error;
  const choosing = mode === 'choose' || !rows.length;
  const ingredients = mode === 'stock' && enough;
  const display = ingredients ? plan.items : rows;

  // Keep the draft in this venue's open tab only. Give it back to the host
  // so an explicit trip to the measurement screen does not lose quantities.
  useLayoutEffect(() => {
    if (!stale && shift.rows !== rows) updateDraft(rows);
  }, [stale, shift.rows, rows, updateDraft]);
  useEffect(() => {
    const check = () => { if (!isFresh()) setStale(true); };
    const events = ['storage', 'focus', 'pageshow'];
    events.forEach(event => window.addEventListener(event, check));
    check();
    return () => events.forEach(event => window.removeEventListener(event, check));
  }, [isFresh]);

  function checkFresh() {
    if (isFresh()) return true;
    setStale(true);
    return false;
  }
  function change(next) {
    if (checkFresh()) setSelection(next);
  }
  function show(next) {
    if (!checkFresh()) return;
    setMode(next);
    setLimit(pageSize);
    const sheet = box.current.closest('.sheet');
    sheet.scrollTop = 0;
    box.current.focus({ preventScroll: true });
  }
  const choose = menuId => {
    change(addShiftRecipe(rows, menu, { menuId }));
    show('cups');
    setLimit(Math.max(pageSize, rows.length + 1));
  };
  if (stale) return <p role="alert">Расчёты на устройстве изменились. Обновите станцию и соберите план заново.</p>;
  const toMeasurement = key => { if (checkFresh()) measure(key); };
  if ((mode === 'supply' || mode === 'queueSupply') && enough) return <section className="shift-prep" aria-label="Подготовка смены" ref={box} tabIndex={-1}>
    <style>{styles}</style>
    <ShiftSupply plan={plan} inputs={inputs} station={station} pricing={pricing} prices={supplierPrices}
      draft={supply} setDraft={setSupply} checkFresh={checkFresh} grams={grams} money={money} measure={toMeasurement}
      queue={mode === 'queueSupply'} back={() => show(mode === 'queueSupply' ? 'order' : 'cups')} />
  </section>;
  if (mode === 'order' && enough) return <section className="shift-prep" aria-label="Подготовка смены" ref={box} tabIndex={-1}>
    <style>{styles}</style>
    <ShiftOrder rows={rows} plan={plan} inputs={inputs} change={change} back={() => show('cups')} measure={toMeasurement} supply={() => show('queueSupply')}
      checkFresh={checkFresh} grams={grams} money={money} station={station} />
  </section>;
  return <section className="shift-prep" aria-label="Подготовка смены" ref={box} tabIndex={-1}>
    <style>{styles}</style>
    <b>{station.profile.venue || 'Заведение'} · черновик</b>
    <p>Без продаж и списаний. План остаётся в этом окне до смены заведения, периода или перезапуска.</p>
    {notice && <p role="status">{notice}</p>}
    {error && <p role="alert" className="sp-alert">{error}</p>}
    {!choosing && <Summary plan={plan} example={!station.seenDemo} openOrder={() => show('order')} openSupply={() => show('supply')} />}
    {choosing ? <Picker menu={menu} rows={rows} choose={choose} done={() => show('cups')} /> : <>
      <div className="sp-tabs" role="group" aria-label="Показать в плане">
        <button type="button" aria-pressed={!ingredients} onClick={() => show('cups')}>Рецепты · {rows.length}</button>
        <button type="button" aria-pressed={ingredients} disabled={!enough} onClick={() => show('stock')}>
          Полка{enough && ' · ' + plan.items.length}</button>
      </div>
      {!ingredients && menu.size > rows.filter(row => row.menuId).length &&
        <button type="button" className="sp-primary" onClick={() => show('choose')}>Добавить из меню</button>}
      {display.slice(0, limit).map((row, i) => ingredients
        ? <Ingredient key={row.key} item={row} measure={toMeasurement} />
        : <Cup key={row.id} row={row} result={plan.recipes?.[i]} invalid={plan.rowId === row.id}
          remove={() => change({ rows: rows.filter(r => r !== row) })}
          update={quantity => change({ rows: rows.map(r => r === row ? { ...r, quantity } : r) })} />)}
      {display.length > limit && <button type="button" onClick={() => setLimit(limit + pageSize)}>
        Ещё позиций · {Math.min(pageSize, display.length - limit)}</button>}
      {csv && <a className="sp-primary" download="foodcost-план-смены.csv" href={'data:text/csv;charset=utf-8,' + csv}
        onClick={event => { if (!checkFresh()) event.preventDefault(); }}>Скачать лист CSV</a>}
      {csv && <small>В листе есть названия из меню, состав и замеры. Цены не включены.</small>}
    </>}
    <details className="sp-help"><summary>Как готовить по плану</summary>
      <p>Добавьте рецепты меню или откройте гостевую карточку в расчёте микса. Для другого состава вернитесь к вставке. Повторный выбор не добавляет чаши сам.</p>
      <p>Каждый аромат с тем же брендом и линейкой считаем один раз на все чаши. Сравниваем с полем «Осталось» этой точки. Сверьте замеры перед подготовкой.</p>
      <p>Снизить количество предлагаем, когда одной правкой можно покрыть весь дефицит. После замера вернитесь к плану на вкладке «Остатки».</p>
    </details>
  </section>;
}
