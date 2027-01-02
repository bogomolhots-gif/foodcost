import React, { useMemo, useState } from 'react';
import { compareMenuPeriods, factors, menuPeriodCsv, menuPeriodNames } from './menu-periods.js';
import { menuCostChanges, menuCostCsv, planDrivers, stockDrivers } from './menu-costs.js';
import ShiftLosses from './ShiftLosses.jsx';
import menuCss from './menu-periods.css?inline';
import lossCss from './shift-losses.css?inline';
export const css = menuCss + lossCss;

const rubles = new Intl.NumberFormat('ru-RU', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const money = amount => rubles.format((amount || 0) / 100) + '\u00A0₽';
const signed = amount => (amount > 0 ? '+' : '') + money(amount);
const tone = amount => amount > 0 ? 'mp-growth' : amount < 0 ? 'mp-loss' : '';
const count = n => n.toLocaleString('ru-RU');
const page = 8;

function Change({ label, amount, expense }) {
  return <div className="mp-line"><span>{label}</span><b className={tone(expense ? -amount : amount)}>{signed(amount)}</b></div>;
}

const units = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 6 });
const quantity = value => value && value < 1e-6
  ? value.toLocaleString('ru-RU', { notation: 'scientific' }) : units.format(value);
const rate = value => value === undefined ? 'нет цены' : quantity(value) + ' ₽/г';

function CostEffects({ effects, stock }) {
  return Object.entries(stock ? stockDrivers : planDrivers).map(([key, title]) =>
    Object.hasOwn(effects, key) && <Change key={key} label={title} amount={effects[key]} expense/>);
}

function Product({ row, stock }) {
  return <>
    <small>{stock ? 'Расход' : 'На чашу'} · {quantity(row.oldG)} → {quantity(row.newG)} г</small>
    <small>Полка · {rate(row.oldRate)} → {rate(row.newRate)}</small>
    <CostEffects effects={row.effects} stock={stock}/>
    {row.oldRate === undefined && <small>Новый аромат без прежней цены. Его затраты не делим между весом и ценой.</small>}
  </>;
}

function RecipeCost({ row }) {
  const { before, after, parts } = row;
  return <>
    <small>Было · {before ? count(before.count) + ' шт. · ' + money(before.cost) : 'без продаж'}</small>
    <small>Стало · {after ? count(after.count) + ' шт. · ' + money(after.cost) : 'без продаж'}</small>
    <CostEffects effects={row.effects}/>
    {parts.length > 0 && <>
      <p>Разбор состава по ароматам на {count(after.count)} шт.</p>
      {parts.map(part => <div key={part.key} className="mp-product">
        <b>{part.name}</b>
        <Product row={part}/>
      </div>)}
    </>}
  </>;
}

function CostRows({ values, stock, names }) {
  const [query, setQuery] = useState('');
  const [limit, setLimit] = useState(page);
  const title = row => stock ? row.name : names.get(row.id);
  const search = text => text.trim().toLowerCase().replace(/ё/g, 'е');
  const term = search(query);
  const rows = term ? values.rows.filter(row => search(title(row)).includes(term) ||
    row.parts?.some(part => search(part.name).includes(term))) : values.rows;
  return <div className="mp-cost-rows">
    <h3>{stock ? 'Общие ароматы' : 'Затраты по позициям'} · {rows.length}</h3>
    <input type="search" aria-label="Поиск по себестоимости" value={query} placeholder={stock ? 'Аромат или бренд' : 'Рецепт или аромат'}
      onChange={event => { setQuery(event.target.value); setLimit(page); }}/>
    {!rows.length && <small>Совпадений нет. Измените поиск.</small>}
    {rows.slice(0, limit).map(row => <details key={row.id ?? row.key}>
      <summary><span className="mp-line"><b>{title(row)}</b><b className={tone(-row.delta)}>{signed(row.delta)}</b></span></summary>
      <div className="mp-item">{stock ? <Product row={row} stock/> : <RecipeCost row={row}/>}</div>
    </details>)}
    {rows.length > limit && <button type="button" onClick={() => setLimit(limit + page)}>
      Ещё строки · {Math.min(page, rows.length - limit)}</button>}
  </div>;
}

function CostSummary({ values, stock, names }) {
  if (values.issue) return <p className="mp-notice">{values.issue}</p>;
  return <>
    <small>{stock ? 'Вся полка и прочие расходы' : 'По проданным рецептам'} · {money(values.before)} → {money(values.after)}</small>
    <strong className={tone(-values.delta)}>{signed(values.delta)}</strong>
    {stock && <small>Ушло с полки · {quantity(values.oldG)} → {quantity(values.newG)} г</small>}
    <CostEffects effects={values.effects} stock={stock}/>
    {stock ? <>
      {values.note && <p className="mp-notice">{values.note}</p>}
      {values.outside && Object.hasOwn(values.effects, 'unresolved') &&
        <small>Без пары или вне проданных рецептов · {money(values.outside.before)} → {money(values.outside.after)}</small>}
      <p>Отклонение от норм по всей полке · {signed(values.oldVariance)} → {signed(values.newVariance)}.
        Изменение · {signed(values.variance)}. Учтено в итоге выше.</p>
    </> : <>
      {Object.hasOwn(values.effects, 'unresolved') && <p>У части новых ароматов нет прежней цены. Их стоимость вынесена отдельно.</p>}
      <p>Продажи только в одном периоде учитываем целиком. Названия из текущего меню, расчёты из закрытий.</p>
    </>}
    {values.rows.length > 0 && <CostRows key={String(stock)} values={values} names={names} stock={stock}/>}
  </>;
}

function CostComparison({ report, menu, first, second }) {
  const [stock, setStock] = useState(false);
  const changes = useMemo(() => menuCostChanges(report), [report]);
  const names = useMemo(() => menuPeriodNames(report.rows, menu), [report, menu]);
  const csv = useMemo(() => encodeURIComponent(menuCostCsv(changes.plan, names, first, second)
    .replace(/[\uD800-\uDFFF]/gu, '\uFFFD')), [changes, names, first, second]);
  return <div className="mp-card mp-cost" role="group" aria-label="Причины изменения себестоимости">
    <div className="mp-cost-tabs">
      <button type="button" aria-pressed={!stock} onClick={() => setStock(false)}>По рецептам</button>
      <button type="button" aria-pressed={stock} onClick={() => setStock(true)}>По замерам</button>
    </div>
    <p>Плюс означает рост затрат. Оба расчёта сравнивают те же периоды. Складывать их нельзя.</p>
    <CostSummary values={stock ? changes.stock : changes.plan} stock={stock} names={names}/>
    {!stock && csv && <a download="foodcost-себестоимость-меню.csv" href={'data:text/csv;charset=utf-8,' + csv}>
      Себестоимость всех позиций CSV
    </a>}
    <details className="mp-help">
      <summary>Как разделены затраты</summary>
      <p>По рецептам сначала меняем число продаж. Для нового количества меняем состав и вес по ценам первого периода, затем цены грамма. Отдельно учитываем уголь, чаши и прочие расходники по плану.</p>
      <p>По замерам сначала меняем вес расхода по прежней цене, затем цену при новом расходе. Учитываем среднюю цену полки. Изменение расхода включает объём продаж, списания и возможные ошибки. Его нельзя отнести к отдельным чашам.</p>
      <p>Для разбора расхода по ароматам нужны два полных замера с весом на начало и конец периода. Сравниваем ароматы из проданных рецептов обоих периодов. Остальную полку учитываем общей суммой.</p>
      <p>Цены и вес показываем до шести знаков. Считаем по исходным значениям. Здесь округляем по ароматам, в сравнении вклада — по рецептам. Из-за этого факторы могут отличаться на копейки. Поправку до суммы закрытия показываем отдельно.</p>
    </details>
  </div>;
}

function Costs(props) {
  const [open, setOpen] = useState(false);
  return <>
    <button type="button" className="mp-cost-open" aria-expanded={open} onClick={() => setOpen(!open)}>
      {open ? 'Свернуть разбор себестоимости' : 'Разобрать себестоимость'}
    </button>
    {open && <CostComparison {...props}/>}
  </>;
}

function Effects({ values }) {
  return <>
    {Object.entries(factors).map(([key, title]) => Object.hasOwn(values, key) &&
      <Change key={key} label={title} amount={values[key]}/>)}
    {Object.hasOwn(values, 'combined') && <p>Для нового состава нет всех прежних цен. Эти изменения показаны вместе.</p>}
  </>;
}

function Sales({ title, row }) {
  if (!row) return <p>{title} · без продаж</p>;
  return <div className="mp-entry">
    <div className="mp-line"><span>{title} · {count(row.count)} шт.</span><b>{money(row.balance)}</b></div>
    <small>Цена {money(row.price)} · затраты за период {money(row.cost)}</small>
  </div>;
}

function Positions({ report, menu, first, second }) {
  const [limit, setLimit] = useState(page);
  const names = useMemo(() => menuPeriodNames(report.rows, menu), [report, menu]);
  const csv = useMemo(() => encodeURIComponent(menuPeriodCsv(report, names, first, second)
    .replace(/[\uD800-\uDFFF]/gu, '\uFFFD')), [report, names, first, second]);
  return <>
    <h3>Вклад позиций · {report.rows.length}</h3>
    <p>Сначала самые большие изменения. Названия из текущего меню, совпадение по коду рецепта.</p>
    <div className="mp-card mp-items">
      {report.rows.slice(0, limit).map(row => <details key={row.id}>
        <summary>
          <span className="mp-line"><b>{names.get(row.id)}</b><b className={tone(row.delta)}>{signed(row.delta)}</b></span>
          <small>{row.before && row.after ? count(row.before.count) + ' → ' + count(row.after.count) + ' шт.'
            : row.before ? 'Продажи только в первом' : 'Продажи только во втором'}</small>
        </summary>
        <div className="mp-item">
          <Sales title="Было" row={row.before} />
          <Sales title="Стало" row={row.after} />
          {row.before && row.after && <Effects values={row.effects}/>}
        </div>
      </details>)}
      {limit < report.rows.length && <button type="button" onClick={() => setLimit(limit + page)}>
        Ещё позиции · {Math.min(page, report.rows.length - limit)}
      </button>}
    </div>
    <a download="foodcost-меню-периоды.csv" href={'data:text/csv;charset=utf-8,' + csv}>Скачать сравнение CSV</a>
  </>;
}

function Comparison({ report, menu, first, second }) {
  if (report.issue) return <p role="status" className="mp-notice">{report.issue}</p>;
  const { first: a, second: b, difference, totals } = report;
  return <>
    {report.differentDays && <p className="mp-notice">Сроки различаются. Сравниваем целые периоды, на число продаж влияет и длительность.</p>}
    <div className="mp-card" role="status">
      <small>Изменение вклада после себестоимости</small>
      <strong className={tone(difference)}>{signed(difference)}</strong>
      <div>{money(a.balance)} → {money(b.balance)}</div>
      <p>По кассе · {count(a.count)} → {count(b.count)} шт.</p>
      {totals ? <Effects values={totals}/> : <>
        <Change label="Выручка по меню" amount={b.revenue - a.revenue}/>
        <Change label="Влияние затрат" amount={a.cost - b.cost}/>
      </>}
    </div>
    <p>Оценка по ценам меню при закрытии без скидок. Фактическое число продаж, затраты по рецептам и плану. Аренда, зарплаты и налоги не учтены.</p>
    {report.note ? <p className="mp-notice">{report.note}</p> : <>
      <Costs report={report} menu={menu} first={first} second={second}/>
      <Positions report={report} menu={menu} first={first} second={second}/>
    </>}
    <details className="mp-help">
      <summary>Как рассчитан вклад</summary>
      <p>Из выручки по ценам меню вычитаем затраты на проданные чаши. Уголь, чаши и расходники берём из плана. Расхождения со складом не распределяем по рецептам.</p>
      {totals && <p>Сначала меняем количество по прежним условиям, затем цену меню, состав по старым ценам и в конце себестоимость. Сумму позиции округляем после умножения на количество.</p>}
      {totals && <p>Для продаж только в одном периоде берём весь вклад позиции со знаком плюс или минус. Новые рецепты с прежним названием учитываем отдельно.</p>}
    </details>
  </>;
}

function Instructions() {
  return <p>Сохраните рецепты с ценами в меню. В «2 Остатки» откройте «План и факт» и сверьте продажи по рецептам с числом чаш по кассе. При закрытии периода сохранятся суммы для сравнения.</p>;
}

export default function MenuPeriods(props) {
  return props.losses ? <ShiftLosses {...props} /> : <ComparePeriods {...props} />;
}

function ComparePeriods({ venue, name, history, labels, menu }) {
  const [from, setFrom] = useState(1);
  const [to, setTo] = useState(0);
  const report = useMemo(() => compareMenuPeriods(history, venue, from, to), [history, venue, from, to]);
  const caption = index => labels[index] + (Number.isSafeInteger(history[index]?.days) ? ' · ' + history[index].days + ' дн.' : '');
  function choose(first, index) {
    if (first) {
      setFrom(index);
      if (index <= to) setTo(index - 1);
    } else {
      setTo(index);
      if (index >= from) setFrom(index + 1);
    }
  }
  return <div className="menu-periods">
    <b>{name}</b>
    {history.length < 2 ? <>
      <p>Для сравнения нужны два закрытых периода этого заведения. Сейчас закрыто · {history.length}.</p>
      <Instructions/>
    </> : <>
      {[true, false].map(first => <label key={String(first)}>
        {first ? 'Первое закрытие' : 'Второе закрытие'}
        <select value={first ? from : to} aria-label={first ? 'Первое закрытие' : 'Второе закрытие'}
          onChange={event => choose(first, Number(event.target.value))}>
          {labels.map((_, index) => (first ? index > 0 : index < labels.length - 1) &&
            <option key={index} value={index}>{caption(index)}</option>)}
        </select>
      </label>)}
      <Comparison key={JSON.stringify([venue, history[from]?.id, history[to]?.id, from, to])}
        report={report} menu={menu} first={caption(from)} second={caption(to)}/>
      {!report.rows && <Instructions/>}
    </>}
  </div>;
}
