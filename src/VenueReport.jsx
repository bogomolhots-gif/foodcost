import React, { useMemo, useState } from 'react';
import { venuePeriods, venueReport, venueReportCsv } from './venue-report.js';
export { default as css } from './venue-report.css?inline';

const format = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 2 });
const number = value => format.format(value === 0 ? 0 : value);
const money = cents => number(cents / 100) + '\u00a0₽';
const sign = value => value > 0 ? '+' : '';
const diff = cents => sign(cents) + money(cents);
const points = value => sign(value) + number(value) + '\u00a0п. п.';

function Figures({ values }) {
  return <dl>
    <div><dt>Продано по кассе</dt><dd>{number(values.count)} шт.</dd></div>
    <div><dt>Выручка по меню</dt><dd>{money(values.revenue)}</dd></div>
    <div><dt>Затраты по рецептам</dt><dd>{money(values.recipe)}</dd></div>
    <div><dt>Затраты с замерами</dt><dd>{money(values.measured)}</dd></div>
    <div><dt>Разница затрат</dt><dd className={values.variance > 0 ? 'warn' : ''}>{diff(values.variance)}</dd></div>
    <div><dt>После себестоимости</dt><dd className={values.remaining < 0 ? 'warn' : ''}>{money(values.remaining)}</dd></div>
  </dl>;
}

function Summary({ report }) {
  const { totals, included, rows, group } = report;
  return <section className="vr-summary" aria-label="Общий результат" aria-live="polite">
    <small>Учтено заведений · {included.length} из {rows.length}</small>
    {!totals ? <p>{report.issue || (group
      ? 'Для общей суммы нужны хотя бы две точки с полными итогами за один срок.'
      : 'Нет закрытых периодов с датой и длительностью.')}</p> : <>
      <div className="vr-rate">
        <span>Food cost с замерами табака</span>
        <strong>{number(totals.measuredRate)}%</strong>
        <span>По рецептам {number(totals.recipeRate)}% · {points(totals.change)}</span>
      </div>
      <Figures values={totals} />
    </>}
  </section>;
}

function VenueResults({ report }) {
  const [limit, setLimit] = useState(8);
  if (!report.totals) return null;
  return <>
    <h3>Влияние замеров на сеть</h3>
    <p>Плюс увеличивает затраты, минус уменьшает. В разницу могут входить списания и погрешности пересчёта.</p>
    <div className="vr-contributions">
      {report.included.slice(0, limit).map(({ index, name, values, contribution, share }) => (
        <details key={index}>
          <summary>
            <span className="vr-line"><b>{name}</b>
              <b className={values.variance > 0 ? 'warn' : ''}>{diff(values.variance)}</b></span>
            <small>Вклад в изменение по сети · {points(contribution)}</small>
          </summary>
          <div className="vr-breakdown">
            <small>Доля выручки · {number(share)}%</small>
            <p>Food cost точки · {number(values.recipeRate)}% по рецептам и {number(values.measuredRate)}% с замерами.</p>
            <Figures values={values} />
          </div>
        </details>
      ))}
    </div>
    {report.included.length > limit && <button type="button" onClick={() => setLimit(limit + 8)}>
      Ещё точки · {Math.min(8, report.included.length - limit)}
    </button>}
  </>;
}

function PeriodReport({ ledger, group }) {
  const [excluded, setExcluded] = useState(new Set());
  const report = useMemo(() => venueReport(ledger, group, excluded), [ledger, group, excluded]);
  const eligible = report.rows.filter(row => row.values);
  const toggle = index => {
    const updated = new Set(excluded);
    if (updated.has(index)) updated.delete(index);
    else updated.add(index);
    setExcluded(updated);
  };
  return <>
    <Summary report={report} />
    {eligible.length > 0 && <details className="vr-selection">
      <summary>Отбор точек</summary>
      <p>Снимите отметку, если границы смен расходятся или вы загрузили копию точки. Выбор действует только в этой сводке.</p>
      {eligible.map(({ index, name, reason }) => <label key={index}>
        <input type="checkbox" checked={!excluded.has(index)} onChange={() => toggle(index)}
          aria-label={'Учитывать «' + name + '»'} />
        <span>{name}{reason && <small>{reason}</small>}</span>
      </label>)}
      {excluded.size > 0 && <button type="button" onClick={() => setExcluded(new Set())}>Вернуть все отметки</button>}
    </details>}
    {report.totals && <>
      <p>Оценка по меню на момент закрытия без скидок. Уголь, чаши и расходники по плану.
        Аренда, зарплаты и налоги не учтены.</p>
      <VenueResults report={report} />
    </>}
    {report.skipped.length > 0 && <>
      <h3>Вне расчёта · {report.skipped.length}</h3>
      <ul className="vr-skipped">{report.skipped.map(row => <li key={row.index}>
        <b>{row.name}</b><small>{row.reason}</small>
      </li>)}</ul>
    </>}
    {report.totals ? <>
      <a download={'foodcost-сеть-' + group.day + '-' + group.days + '.csv'}
        href={'data:text/csv;charset=utf-8,' + encodeURIComponent(venueReportCsv(report).replace(/[\uD800-\uDFFF]/gu, '\uFFFD'))}>
        Скачать сводку сети CSV
      </a>
      <small>В файле одна строка на заведение. У пропущенных точек указана причина, суммы пустые.</small>
      <details className="vr-method">
        <summary>Как посчитали разницу</summary>
        <p>Food cost сети равен затратам всех учтённых точек, делённым на их общую выручку.
          Выручка рассчитана по продажам и ценам меню.</p>
        <p>В затратах по рецептам заменяем норму табака расходом по замерам.
          Вклад точки в процентных пунктах равен изменению её затрат, делённому на выручку всей выборки и умноженному на 100.
          Проценты округляем после расчёта.</p>
      </details>
    </> : <p>Для следующего сравнения внесите продажи по рецептам и итог кассы, проверьте цены и замеры всей полки.
      Закройте периоды одинаковой длины в один день на каждой точке.</p>}
  </>;
}

export default function VenueReport({ station }) {
  const ledger = useMemo(() => venuePeriods(station), [station]);
  const [key, setKey] = useState(ledger.preferred?.key);
  const group = ledger.groups.find(entry => entry.key === key) ?? ledger.preferred;
  return <div className="venue-report">
    {group && <label className="vr-period">День закрытия и длительность
      <select aria-label="Период для сводки сети" value={group.key} onChange={event => setKey(event.target.value)}>
        {ledger.groups.map(entry => <option key={entry.key} value={entry.key}>{entry.label}</option>)}
      </select>
    </label>}
    <p>Только сохранённые итоги этой станции. Даты по времени устройства. Сверьте границы смен по кассе.</p>
    <PeriodReport key={group?.key} ledger={ledger} group={group} />
  </div>;
}
