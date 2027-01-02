import React, { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { moveShiftRecipe, shiftOrder, shiftOrderCsv } from './shift-order.js';

const pageSize = 8;

function Result({ queue, grams, money }) {
  const { ready, pending, missing, planned, initial } = queue;
  const delta = initial && !initial.pending && !pending ? ready - initial.ready : null;
  return <section className="sp-order-result" role="status" aria-label="Чаши по приоритету" aria-atomic="true">
    <div className="sp-line">
      <strong>{pending ? 'Подтверждено' : 'Хватит на'} {ready} из {planned}</strong>
      {!!delta && <b className={delta > 0 ? 'sp-ok' : 'sp-alert'}>{delta > 0 ? '+' : '−'}{Math.abs(delta)} шт.</b>}
    </div>
    <div className="sp-meter" aria-hidden="true">
      <i style={{ flex: ready }} /><i style={{ flex: pending }} /><i style={{ flex: missing }} />
    </div>
    <div className="sp-line">
      {!!ready && <span>{grams(queue.grams)} · {money(queue.cents)}</span>}
      {!!pending && <b className="sp-warn">Уточнить · {pending}</b>}
      {!!missing && <b className="sp-alert">Не хватит · {missing}</b>}
    </div>
  </section>;
}

function QueueRecipe({ row, position, total, move, grams }) {
  const { ready, count, pending, missing } = row;
  const subtitle = pending ? 'Подтверждено' : 'Хватит на';
  const gaps = row.ingredients.filter(item => item.gapG > 0);
  return <article className="sp-row sp-priority" aria-label={row.title} tabIndex={-1}>
    <div className="sp-rank">
      <span>{position}</span><b>{row.title}</b>
      <b className={pending ? 'sp-warn' : missing ? 'sp-alert' : 'sp-ok'} aria-label={subtitle + ' ' + ready + ' из ' + count}>
        {ready} из {count}
      </b>
    </div>
    {!!pending && <small className="sp-warn">Уточнить · {pending}{!!missing && ' · Не хватит · ' + missing}</small>}
    {row.ingredients.map(item => <React.Fragment key={item.key}>
      {item.problem && <small className="sp-warn">{item.label} · {item.problem}</small>}
      {item.waitingFor && <small className="sp-warn">{item.label} · зависит от «{item.waitingFor}».</small>}
    </React.Fragment>)}
    {!!gaps.length && <div className="sp-gaps">
      <small>{pending ? 'Для чаши №' + (ready + pending + 1) : 'Для следующей чаши'} не хватает</small>
      {gaps.map(item => <div className="sp-line" key={item.key}>
        <span>{item.label}</span>
        <b className="sp-alert">{item.beforeG === null && 'минимум '}{grams(item.gapG)}</b>
      </div>)}
    </div>}
    {total > 1 && <div className="sp-reorder" role="group" aria-label={'Приоритет · ' + row.title}>
      <button type="button" disabled={position === 1} onClick={() => move('up')}
        aria-label={'Выше · ' + row.title}>↑ Выше</button>
      <button type="button" disabled={position === total} onClick={() => move('down')}
        aria-label={'Ниже · ' + row.title}>↓ Ниже</button>
      {total > 2 && <button type="button" disabled={position === 1} onClick={() => move('first')}
        aria-label={'В начало · ' + row.title}>В начало</button>}
    </div>}
    <details>
      <summary>Раскладка по ароматам</summary>
      {row.ingredients.map(item => <div key={item.key} className="sp-step-stock">
        <b>{item.label}</b>
        {item.earlierG > 0 && <small>На предыдущие чаши · {grams(item.earlierG)} из {grams(item.stockG)}</small>}
        {item.beforeG !== null && <small>Перед рецептом · {grams(item.beforeG)}</small>}
        <small>{ready ? ready + ' × ' + grams(item.doseG) + ' = ' + grams(item.usedG)
          : 'На одну чашу · ' + grams(item.doseG)}</small>
        {item.afterG !== null && <small>Останется · {grams(item.afterG)}</small>}
        {!item.problem && item.afterG === null && <small>Остаток уточним после замеров.</small>}
      </div>)}
    </details>
  </article>;
}

export default function ShiftOrder({ rows, plan, inputs, change, back, measure, checkFresh, grams, money, station, supply }) {
  const queue = useMemo(() => shiftOrder(plan, inputs), [plan, inputs]);
  const csv = useMemo(() => encodeURIComponent(shiftOrderCsv(queue).replace(/[\uD800-\uDFFF]/gu, '\uFFFD')), [queue]);
  const [limit, setLimit] = useState(pageSize);
  const list = useRef(null), focusRow = useRef();
  const { initial, unknown } = queue;
  const toMeasure = unknown.find(item => ['invalid', 'unmeasured'].includes(item.stockIssue));

  function move(id, action, index) {
    focusRow.current = id;
    if (action === 'down' && index + 1 === limit) setLimit(limit + pageSize);
    change({ rows: moveShiftRecipe(rows, id, action) });
  }

  // Follow the same recipe when the list moves, also across page boundaries.
  useLayoutEffect(() => {
    const id = focusRow.current;
    if (id === undefined) return;
    focusRow.current = undefined;
    if (id === null) {
      list.current.closest('.shift-prep').focus({ preventScroll: true });
      list.current.closest('.sheet').scrollTop = 0;
      return;
    }
    const target = list.current.children[queue.rows.findIndex(row => row.id === id)];
    target?.focus({ preventScroll: true });
    target?.scrollIntoView?.({ block: 'nearest' });
  }, [queue]);

  return <div className="sp-order" role="region" aria-label="Очередь приготовления">
    <div className="sp-line sp-order-nav">
      <button type="button" onClick={back}>← К плану</button><small>{station.profile.venue || 'Заведение'} · без списания</small>
    </div>
    <Result queue={queue} grams={grams} money={money} />
    {!station.seenDemo && <small className="sp-warn">Проверьте исходные цифры из примера.</small>}
    {!!queue.ready && queue.cents === null && <small className="sp-warn">Для оценки себестоимости проверьте цены и параметры расчёта.</small>}
    <p>Считаем целые чаши сверху вниз по замерам табака. Вес и себестоимость показаны для доступных чаш.</p>
    {plan.shortG > 0 && <button className="sp-check" type="button" onClick={supply}>
      Докупить к смене<span aria-hidden="true">→</span>
    </button>}
    {!!unknown.length && <div className="sp-order-note">
      <small>Позиции без точного замера · {unknown.length}. На следующие рецепты берём только то, что точно останется после предыдущих.</small>
      {toMeasure && <button type="button" onClick={() => measure(toMeasure.key)}>К замеру · {toMeasure.label}</button>}
    </div>}
    {rows.length > 1 && <div className="sp-line sp-order-nav">
      <small>{initial ? <>Сначала · {initial.ready} из {queue.planned}
        {!!initial.ready && <small>{grams(initial.grams)} · {money(initial.cents)}</small>}</> : 'В порядке добавления'}</small>
      <button type="button" disabled={!initial} aria-label="Вернуть порядок добавления"
        onClick={() => move(null, 'reset')}>Вернуть порядок</button>
    </div>}
    <div ref={list}>
      {queue.rows.slice(0, limit).map((row, i) => <QueueRecipe key={row.id} row={row} position={i + 1}
        total={queue.rows.length} move={action => move(row.id, action, i)} grams={grams} />)}
    </div>
    {queue.rows.length > limit && <button type="button" onClick={() => { if (checkFresh()) setLimit(limit + pageSize); }}>
      Ещё рецептов · {Math.min(pageSize, queue.rows.length - limit)}</button>}
    <a className="sp-primary" download="foodcost-очередь.csv" href={'data:text/csv;charset=utf-8,' + csv}
      onClick={event => { if (!checkFresh()) event.preventDefault(); }}>Скачать очередь CSV</a>
    <small>В листе есть названия рецептов и расход в граммах только на подтверждённые чаши. Цены не включены.</small>
    <details className="sp-help"><summary>Как читать результат</summary>
      <p>Делим остаток каждого аромата на вес в одной чаше. Берём наименьшее целое число в пределах плана. Оставшиеся граммы переходят к следующему рецепту. Порядок выбираете вы. Другая очередь может дать больше чаш.</p>
      <p>Вес и оценка себестоимости относятся только к доступным чашам. В сумму включены уголь, чаши и расходники. Их наличие проверьте отдельно.</p>
      {!!unknown.length && <p>Для каждого рецепта показываем, на сколько чаш хватит табака при любом результате пропущенных замеров. Часть чаш может остаться неподтверждённой сразу в нескольких строках из-за одного аромата.</p>}
      {initial && <p>Сравниваем с порядком добавления при тех же замерах. Возврат порядка сохранит состав и количество.</p>}
    </details>
  </div>;
}
