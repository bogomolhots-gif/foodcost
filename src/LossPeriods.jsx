import React, { useMemo, useState } from 'react';
import { compareLossPeriods, lossPeriodsCsv } from './loss-periods.js';

const number = new Intl.NumberFormat('ru-RU', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const money = value => value === null ? 'нет суммы' : number.format(value / 100) + ' ₽';
const grams = value => value.toLocaleString('ru-RU', { maximumFractionDigits: 2 }) + ' г';
const signed = (value, format = money) => (value > 0 ? '+' : '') + format(value);
const rate = value => value === null ? 'нет цены' : value.toLocaleString('ru-RU',
  value && value < 1e-6 ? { notation: 'scientific' } : { maximumFractionDigits: 6 }) + ' ₽/г';
const label = row => [row.name, row.brand].filter(Boolean).join(' · ');
const page = 8;

function Effects({ data, split = true }) {
  return <>
    {split && data.volume !== undefined && <>
      <div className="sl-line"><span>Влияние веса</span><b>{signed(data.volume)}</b></div>
      <div className="sl-line"><span>Влияние цены</span><b>{signed(data.price)}</b></div>
    </>}
    {data.unresolved !== undefined && data.unsplit !== 0 &&
      <div className="sl-line"><span>Без разделения</span><b>{signed(data.unresolved)}</b></div>}
  </>;
}

function Summary({ report }) {
  const { totals, first, second, weight, common, compared, rows } = report;
  return <>
    <section className="sl-card sl-head" role="status">
      <small>Стоимость потерь · позиций {compared} из {rows.length}</small>
      {totals ? <>
        <strong>{signed(totals.delta)}</strong>
        <div>{money(totals.before)} → {money(totals.after)}</div>
        <div className="sl-final"><Effects data={totals} split={compared > totals.unsplit}/></div>
        {!!totals.unsplit && <small>Позиций без прежней цены · {totals.unsplit}.</small>}
      </> : <b>Нет сопоставимых сумм</b>}
      {weight ? <div className="sl-final">
        <small>Вес по общим позициям · {common} из {rows.length}</small>
        <b>{grams(weight.before)} → {grams(weight.after)} ({signed(weight.delta, grams)})</b>
      </div> : <p>Нет позиций с записями в обоих периодах.</p>}
      {common > compared && <small>Только вес, без суммы · {common - compared}.</small>}
      {common < rows.length && <small>Запись только в одном периоде · {rows.length - common}.</small>}
    </section>
    {report.preliminary && <p className="sl-warning">Есть предварительный расчёт. Проверьте цены и исходные данные.</p>}
    <p className={first.days !== second.days || first.shifts !== second.shifts ? 'sl-warning' : undefined}>
      Смен с записями · {first.shifts} → {second.shifts}. {first.days !== second.days && 'Сроки различаются. '}
      Сравниваем внесённые потери за целые периоды. Пропуск не означает ноль.
    </p>
  </>;
}

function Record({ title, row }) {
  return <div className="sl-entry">
    <b>{title} · {row ? grams(row.grams) + ' · ' + money(row.cost) : 'нет записи'}</b>
    {row && <small>{rate(row.rate)} · смен с записью {row.shifts}</small>}
  </div>;
}

function Positions({ rows, title, priced }) {
  const [limit, setLimit] = useState(page);
  if (!rows.length) return null;
  return <section className="sl-card">
    <h3>{title} · {rows.length}</h3>
    {priced && <small>Сначала самые большие изменения в рублях. Плюс означает рост затрат.</small>}
    {rows.slice(0, limit).map(row => <details className="sl-entry" key={row.key}>
      <summary>
        <span className="sl-line"><b>{label(row)}</b>{priced && <b>{signed(row.delta)}</b>}</span>
        <small>{row.before ? grams(row.before.grams) : 'нет записи'} → {row.after ? grams(row.after.grams) : 'нет записи'}</small>
        {row.reason && <small>{row.reason}</small>}
      </summary>
      <Effects data={row}/>
      <Record title="Было" row={row.before}/>
      <Record title="Стало" row={row.after}/>
    </details>)}
    {limit < rows.length && <button type="button" onClick={() => setLimit(limit + page)}>Ещё позиции</button>}
  </section>;
}

function Comparison({ report, first, second, inspect }) {
  const csv = useMemo(() => encodeURIComponent(lossPeriodsCsv(report, first, second)
    .replace(/[\uD800-\uDFFF]/gu, '\uFFFD')), [report, first, second]);
  if (report.issue) return <p className="sl-warning" role="status">{report.issue}</p>;
  return <>
    <Summary report={report}/>
    <Positions title="Вклад позиций" rows={report.rows.slice(0, report.compared)} priced/>
    <Positions title="Что не вошло в сумму" rows={report.rows.slice(report.compared)}/>
    <details className="sl-card">
      <summary>Как сравниваем потери</summary>
      <p>Из всех позиций с записями выбираем те, что есть в обеих ведомостях. Сравниваем их вес. Для сравнения сумм нужна стоимость в обоих периодах. При 0 г она равна нулю даже без цены.</p>
      <p>Умножаем новый вес на прежнюю цену полки. Разница с прежней суммой показывает вклад веса. Остальное изменение даёт цена. Сумму позиции округляем до копейки. Цены показаны сокращённо.</p>
      <p>Все записи первого периода · {grams(report.first.grams)} · {money(report.first.cost)}.</p>
      <p>Все записи второго периода · {grams(report.second.grams)} · {money(report.second.cost)}.</p>
      <p>Число внесённых смен может влиять на разницу. Потери уже входят в расход по полке.</p>
    </details>
    <div className="sl-actions">
      <button type="button" onClick={() => inspect(true)}>Смены первого периода</button>
      <button type="button" onClick={() => inspect(false)}>Смены второго периода</button>
    </div>
    <a className="sl-download" download="foodcost-потери-периоды.csv"
      href={'data:text/csv;charset=utf-8,' + csv}>Скачать сравнение потерь CSV</a>
  </>;
}

export default function LossPeriods({ history, venue, labels, selected, pair, back, inspect }) {
  const [from, setFrom] = useState(pair?.[0] ?? Math.min(labels.length - 1, Math.max(1, selected + 1)));
  const [to, setTo] = useState(pair?.[1] ?? Math.max(0, Math.min(selected, labels.length - 2)));
  const report = useMemo(() => compareLossPeriods(history, venue, from, to), [history, venue, from, to]);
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
  return <div className="sl-compare">
    <button className="sl-back" type="button" onClick={back}>К потерям</button>
    {labels.length < 2 ? <p>Для сравнения нужны два закрытых периода этой точки с записями потерь.</p> : <>
      {[true, false].map(first => <label key={String(first)}>
        {first ? 'Было' : 'Стало'}
        <span className="sl-period">
          <select aria-label={first ? 'Первое закрытие по потерям' : 'Второе закрытие по потерям'} value={first ? from : to}
            onChange={event => choose(first, Number(event.target.value))}>
            {labels.map((_, index) => (first ? index > 0 : index < labels.length - 1) &&
              <option key={index} value={index}>{caption(index)}</option>)}
          </select>
        </span>
      </label>)}
      <Comparison key={from + '-' + to} report={report} first={caption(from)} second={caption(to)}
        inspect={first => inspect(first ? from : to, [from, to])}/>
    </>}
  </div>;
}
