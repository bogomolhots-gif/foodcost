import React, { useMemo, useRef, useState } from 'react';
import { groupedDecimal, r2 } from './calc.js';
import { inventoryLabelKey } from './measurement.js';
import { postTransfer, previewTransfer, reverseTransfer, validTransferJournal } from './stock-transfers.js';
import './stock-transfer.css';

const decimal = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 2 });
const rate = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 6 });
const stamp = new Intl.DateTimeFormat('ru-RU', { day: '2-digit', month: '2-digit', year: 'numeric',
  hour: '2-digit', minute: '2-digit' });
const label = product => product.name + (product.brand ? ' · ' + product.brand : '');
const weight = value => decimal.format(groupedDecimal(value) ?? 0) + '\u00a0г';
const price = value => {
  const raw = groupedDecimal(value);
  return (raw > 0 && raw < 0.000001 ? '< 0,000001' : rate.format(raw)) + '\u00a0₽/г';
};
const value = move => {
  const rubles = r2(move.grams * groupedDecimal(move.from.price));
  return (rubles ? decimal.format(rubles) : '< 0,01') + '\u00a0₽';
};

function Review({ move, undo, onAccept, onEdit, blocked }) {
  return <section className="st-card" aria-label="Проверка операции">
    <h3>{undo ? 'Вернуть остатки' : 'Проверьте перемещение'}</h3>
    <p><b>{label(move)}</b></p>
    <p>{weight(move.grams)} × {price(move.from.price)} · <b>{value(move)}</b></p>
    {(undo ? [move.to, move.from] : [move.from, move.to]).map((side, index) => <div className="st-balance" key={side.id}>
      <small>{index ? 'Куда' : 'Откуда'}</small>
      <b>{side.name}</b>
      <div>{weight(undo ? side.nextStart : side.start)} → {weight(undo ? side.start : side.nextStart)}</div>
      {side === move.to && <small>{undo && side.start === null ? 'Добавленная строка будет убрана.'
        : 'Цена после операции · ' + (undo && side.price === null ? 'без цены' : price(undo ? side.price : side.nextPrice))}</small>}
    </div>)}
    <p>Меняется только начальный остаток и его цена. Среднюю цену считаем по весу без округления до копеек.</p>
    <button className="st-action" type="button" disabled={!!blocked} onClick={onAccept}>
      {undo ? 'Подтвердить отмену' : 'Подтвердить перемещение'}
    </button>
    <button type="button" onClick={onEdit}>{undo ? 'Оставить как есть' : 'Изменить'}</button>
  </section>;
}

function Journal({ station, review, blocked }) {
  const [limit, setLimit] = useState(8);
  const moves = station.stockMoves ?? [];
  const head = moves.find(move => move.id === station.transferHead);
  const lock = head && reverseTransfer(station, head, head.at).issue;
  return <section aria-label="История перемещений" className="st-history">
    <h3>История перемещений · {moves.length}</h3>
    {!moves.length ? <p>У этой точки пока нет перемещений.</p> : <>
      <small>Отмена идёт с последней операции в обеих точках. После изменения данных периода она недоступна.</small>
      <ol>{moves.slice(0, limit).map(move => <li key={move.id}>
        <small>{stamp.format(new Date(move.at))}</small>
        <b>{move.from.name} → {move.to.name}</b>
        <span>{label(move)}</span>
        <span>{weight(move.grams)} · {value(move)}</span>
        {move.cancelledAt ? <small>Отменено · {stamp.format(new Date(move.cancelledAt))}</small>
          : move !== head ? <small>Проведено · для просмотра</small>
          : lock ? <small>{lock}</small>
          : <button type="button" disabled={!!blocked} onClick={() => review({ move, undo: true })}>Отменить перемещение</button>}
      </li>)}</ol>
      {limit < moves.length && <button type="button" onClick={() => setLimit(limit + 8)}>Ещё операции</button>}
    </>}
  </section>;
}

export default function StockTransfer({ station, shelf, save, newId, blocked }) {
  const root = useRef(null);
  const [toId, setToId] = useState(station.venueArchives.length === 1 ? station.venueArchives[0].id : '');
  const [key, setKey] = useState('');
  const [grams, setGrams] = useState('');
  const [query, setQuery] = useState('');
  const [pending, setPending] = useState(null);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const stock = useMemo(() => shelf.rows.filter(row => row.startG > 0), [shelf]);
  const filtered = query ? stock.filter(row => inventoryLabelKey(label(row)).includes(inventoryLabelKey(query))) : stock;
  const product = stock.find(row => row.key === key);
  const plan = useMemo(() => toId && product ? previewTransfer(station, { toId, key, grams }) : {},
    [station, toId, product, key, grams]);
  const reset = () => { setError(''); setNotice(''); };
  const top = () => {
    root.current.closest('.sheet').scrollTop = 0;
    root.current.focus({ preventScroll: true });
  };
  const review = request => {
    reset();
    setPending(request && { ...request, before: station, id: request.move.id ?? newId() });
    top();
  };
  const accept = () => {
    if (pending.before !== station) return setError('Данные изменились. Проверьте вес и цену заново.');
    const at = new Date().toISOString();
    const result = pending.undo ? reverseTransfer(station, pending.move, at)
      : postTransfer(station, pending.move, pending.id, at);
    const problem = result.issue || save(station, result.next);
    if (problem) { setError(problem); top(); return; }
    setError('');
    setNotice((pending.undo ? 'Перемещение отменено' : 'Перемещение сохранено') + ' · ' +
      label(pending.move) + ' · ' + weight(pending.move.grams));
    setPending(null);
    setGrams('');
    setQuery('');
    setKey('');
    top();
  };

  if (!validTransferJournal(station)) return <p role="alert">Проверьте историю перемещений в копии расчётов.</p>;
  return <div className="stock-transfer" ref={root} tabIndex={-1}>
    {(error || blocked) && <p className="warn" role="alert">{error || blocked}</p>}
    {notice && <p className="st-message" role="status">{notice}</p>}
    {pending ? <Review {...pending} onAccept={accept} onEdit={() => review(null)} blocked={blocked} /> : <>
      <small>Только начальные остатки до продаж и замеров в обеих точках. Поставки и расход не меняются.</small>
      <div className="st-card">
        <small>Откуда</small>
        <b>{station.profile.venue || 'Заведение'}</b>
        {stock.length > 0 ? <>
          <label>Куда
            <select aria-label="Получатель" value={toId} onChange={event => { reset(); setToId(event.target.value); }}>
              <option value="" disabled>Выберите заведение</option>
              {station.venueArchives.map(venue => <option value={venue.id} key={venue.id}>{venue.name}</option>)}
            </select>
          </label>
          {stock.length > 8 && <label>Найти аромат или бренд
            <input type="search" value={query} onChange={event => { reset(); setQuery(event.target.value); setKey(''); }} />
          </label>}
          <label>Аромат и бренд
            <select aria-label="Аромат для перемещения" value={key} onChange={event => {
              reset(); setKey(event.target.value); setGrams('');
            }}>
              <option value="" disabled>{filtered.length ? 'Выберите аромат' : 'Нет совпадений'}</option>
              {filtered.map(row => <option key={row.key} value={row.key}>{label(row)}</option>)}
            </select>
          </label>
          {product && <small>На начало · {weight(product.startG)}{!product.missingOpeningPrice && ' по ' + price(product.openingPrice)}</small>}
          <label>Вес, г
            <input inputMode="decimal" placeholder="Например, 25" maxLength={24} value={grams}
              onChange={event => { reset(); setGrams(event.target.value); }} />
          </label>
          {plan.issue && <p className="warn" role="status">{plan.issue}</p>}
          <button type="button" className="st-action" disabled={!!blocked || !plan.move} onClick={() => review(plan)}>
            Проверить перемещение
          </button>
        </> : <p>Нет начальных остатков. Добавьте их с ценой или закройте период после пересчёта полки.</p>}
      </div>
      <Journal station={station} review={review} blocked={blocked} />
    </>}
    <details>
      <summary>Как меняется учёт</summary>
      <p>Остатки меняются в поле «Было». По этому названию не должно быть поставок в текущем периоде.
        Нужна положительная начальная цена. Для другого бренда создаётся отдельная строка.</p>
      <p>Проверьте физический вес и обе точки. Журнал сохраняется в расчётах заведений.
        Чтобы вернуть прошлый период, сначала отмените перемещения.</p>
    </details>
  </div>;
}
