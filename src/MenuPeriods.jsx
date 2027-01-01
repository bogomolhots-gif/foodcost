import React, { useMemo, useState } from 'react';
import { compareMenuPeriods, factors, menuPeriodCsv, menuPeriodNames } from './menu-periods.js';
export { default as css } from './menu-periods.css?inline';

const rubles = new Intl.NumberFormat('ru-RU', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const money = amount => rubles.format((amount || 0) / 100) + ' ₽';
const signed = amount => (amount > 0 ? '+' : '') + money(amount);
const tone = amount => amount > 0 ? 'mp-growth' : amount < 0 ? 'mp-loss' : '';
const count = n => n.toLocaleString('ru-RU');
const page = 8;

function Change({ label, amount }) {
  return <div className="mp-line"><span>{label}</span><b className={tone(amount)}>{signed(amount)}</b></div>;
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
    {report.note ? <p className="mp-notice">{report.note}</p> :
      <Positions report={report} menu={menu} first={first} second={second}/>}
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

export default function MenuPeriods({ venue, name, history, labels, menu }) {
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
      <Comparison key={from + '-' + to} report={report} menu={menu} first={caption(from)} second={caption(to)}/>
      {!report.rows && <Instructions/>}
    </>}
  </div>;
}
