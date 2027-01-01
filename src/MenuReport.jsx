import React, { useMemo, useState } from 'react';
import { menuReportCsv } from './menu-report.js';
import './menu-report.css';

const number = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 2 });
const format = value => number.format(value);
const money = value => format(value) + ' ₽';
const signed = value => (value > 0 ? '+' : '') + money(value);
const page = 8;
const actions = {
  sales: 'Сверить продажи с кассой', measure: 'К первому замеру', receipt: 'Проверить приход',
  menu: 'Открыть рецепт', price: 'К начальным ценам', mix: 'Создать рецепт',
};

function Resolve({ problem, onFix }) {
  return <>
    <p>{problem.issue}</p>
    <button type="button" onClick={() => onFix(problem)}>{actions[problem.action]}</button>
  </>;
}

function Amount({ title, value, delta = false }) {
  return <div className="mr-amount"><span>{title}</span>
    <b>{delta ? signed(value) : money(value)}</b></div>;
}

function Measured({ measured, onFix }) {
  if (measured.issue) return <Resolve problem={measured} onFix={onFix} />;
  return <details>
    <summary>С учётом замеров табака
      <strong className={measured.remaining < 0 ? 'warn' : ''}>{money(measured.remaining)}</strong>
    </summary>
    <Amount title="Сверх рецептов" value={measured.over} delta />
    <Amount title="Ниже нормы" value={-measured.under || 0} delta />
    {measured.rounding !== 0 && <Amount title="Округление" value={measured.rounding} delta />}
    <Amount title="Изменение затрат" value={measured.change} delta />
    <p>Сравнили расход по всей полке с рецептами. В разницу могут входить списания и ошибки замеров.
      На отдельные чаши её не распределяем.</p>
    <button type="button" onClick={() => onFix({ action: 'sales' })}>Проверить по ароматам</button>
  </details>;
}

function Advice({ row, target }) {
  return <>
    {row.remaining < 0 && <p className="warn">Цена ниже себестоимости. За период не хватило {money(-row.remaining)}.</p>}
    {row.excess > 0 && <p>При цели {format(target)}% затраты за период выше бюджета на {money(row.excess)}.
      {row.targetPrice !== null && <> Цена для этой цели · {money(row.targetPrice)} за чашу.</>}</p>}
  </>;
}

function Ranking({ report, onFix }) {
  const [checkOnly, setCheckOnly] = useState(false);
  const [limit, setLimit] = useState(page);
  const csv = useMemo(() => encodeURIComponent(menuReportCsv(report).replace(/[\uD800-\uDFFF]/gu, '\uFFFD')), [report]);
  const rows = checkOnly ? report.attention : report.rows;
  const select = filter => { setCheckOnly(filter); setLimit(page); };
  return <details className="mr-ranking">
    <summary>Вклад рецептов за период · {format(report.rows.length)}</summary>
    {report.attention.length > 0 && <div className="mr-tabs" role="group" aria-label="Рецепты для анализа">
      <button type="button" aria-pressed={!checkOnly} onClick={() => select(false)}>Все</button>
      <button type="button" aria-pressed={checkOnly} onClick={() => select(true)}>Проверить · {report.attention.length}</button>
    </div>}
    <p>{checkOnly ? 'Сначала продажи ниже себестоимости, затем превышения бюджета.' : 'Сначала наибольшая сумма после себестоимости.'}</p>
    <ol>
      {rows.slice(0, limit).map(row => <li key={row.id}>
        <div className="mr-amount"><strong>{row.name}</strong>
          <b className={row.remaining < 0 ? 'warn' : ''}>{money(row.remaining)}</b></div>
        <small>{format(row.count)} шт. × {money(row.price)} = {money(row.revenue)}</small>
        <small>Затраты · {money(row.cost)} · {format(row.foodCost)}%</small>
        <Advice row={row} target={report.target} />
        <button type="button" aria-label={'Открыть рецепт «' + row.name + '»'}
          onClick={() => onFix({ action: 'menu', id: row.id })}>Проверить рецепт и цену</button>
      </li>)}
    </ol>
    {limit < rows.length && <button type="button" onClick={() => setLimit(limit + page)}>
      Ещё рецепты · {Math.min(rows.length - limit, page)}
    </button>}
    <p>CSV включает все проданные рецепты. Стоимость каждой позиции округляем после умножения на количество.</p>
    <a download="foodcost-меню.csv" href={'data:text/csv;charset=utf-8,' + csv}>
      Скачать расчёт по меню CSV
    </a>
  </details>;
}

export default function MenuReport({ report, example, onFix }) {
  const focus = report.attention?.[0];
  return <div className="menu-report">
    {report.issue ? <Resolve problem={report} onFix={onFix} /> : <>
      {example && <p className="warn">В расчёте могут оставаться примерные расходы. Уточните их в «3 Расчёт».</p>}
      <div className="mr-total">
        <small>После себестоимости по рецептам</small>
        <strong className={report.remaining < 0 ? 'warn' : ''}>{money(report.remaining)}</strong>
        <span>По кассе {format(report.count)} шт. · Food cost {format(report.foodCost)}%</span>
      </div>
      <Amount title="Выручка по меню" value={report.revenue} />
      <Amount title="Затраты по рецептам" value={report.cost} />
      <p>Оценка по текущим ценам без скидок. Уголь, чаши и расходники по плану на чашу.
        Аренда, зарплаты и налоги не учтены.</p>
      <Measured measured={report.measured} onFix={onFix} />
      {focus && <div className="mr-check">
        <strong>Проверьте «{focus.name}»</strong>
        <Advice row={focus} target={report.target} />
        <button type="button" onClick={() => onFix({ action: 'menu', id: focus.id })}>К цене в меню</button>
      </div>}
      <Ranking report={report} onFix={onFix} />
    </>}
  </div>;
}
