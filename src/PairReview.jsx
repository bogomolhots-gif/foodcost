import React, { useState } from 'react';
import { readGrams } from './count-sheets.js';

const label = item => [item.name, item.brand].filter(Boolean).join(' · ');
const weight = value => value === null ? 'пропуск' : value.toLocaleString('ru-RU') + '\u00a0г';
const groups = {
  different: 'Расхождения', missing: 'Пропуски', equal: 'Совпали', blocked: 'Недоступны',
};

export default function PairReview({ rows, blocked, accept, top }) {
  const [filter, setFilter] = useState('');
  const [excluded, setExcluded] = useState([]);
  const [repeats, setRepeats] = useState({});
  const [confirm, setConfirm] = useState(false);
  const decisions = [];
  const invalid = new Set();
  for (const { status, item } of rows) {
    const id = item.id;
    if (status === 'blocked') continue;
    if (status === 'equal') {
      if (!excluded.includes(id)) decisions.push({ id });
      continue;
    }
    const repeat = repeats[id];
    if (!repeat) continue;
    const value = readGrams(repeat);
    if (value === null || value > item.baseG) invalid.add(id);
    else decisions.push({ id, repeat });
  }
  const total = decisions.length;
  const disabled = !total || !!invalid.size || !!blocked;
  if (confirm) return <section className="cs-card">
    <h3>На полку · {total} из {rows.length}</h3>
    {rows.map(({ item, a }) => {
      const decision = decisions.find(d => d.id === item.id);
      return decision && <div className="cs-skipped" key={item.id}>
        <b>{label(item)}</b>
        <small>{decision.repeat ? 'Повторный замер · ' + weight(readGrams(decision.repeat)) : 'Совпали · ' + weight(a)}</small>
      </div>;
    })}
    <p>Заполним только перечисленные пустые поля «Осталось». Оба листа закроются. Пропущено · {rows.length - total}.
      Для них можно выдать новые листы.</p>
    <button className="cs-action" type="button" disabled={disabled} onClick={() => accept(decisions)}>
      Подтвердить сверку · {total}</button>
    <button type="button" onClick={() => { setConfirm(false); top(); }}>Вернуться к сравнению</button>
  </section>;

  return <>
    <div className="cs-filters" role="group" aria-label="Строки сверки">
      {Object.entries(groups).map(([key, name]) => {
        const n = rows.filter(row => row.status === key).length;
        return <button type="button" key={key} disabled={!n} aria-pressed={filter === key}
          onClick={() => setFilter(filter === key ? '' : key)}>{name} · {n}</button>;
      })}
    </div>
    {filter && <button type="button" onClick={() => setFilter('')}>Все позиции · {rows.length}</button>}
    <p>Совпадения отмечены. При расхождении или пропуске взвесьте снова. Пустое поле оставит позицию без записи.
      Ноль означает пустую упаковку.</p>
    {rows.filter(row => !filter || row.status === filter).map(({ item, a, b, delta, status, reason }) =>
      <article key={item.id} className={'cs-card cs-result cs-' + status}>
        <b>{label(item)}</b>
        <div className="cs-values"><span>А · {weight(a)}</span><span>Б · {weight(b)}</span></div>
        {status === 'blocked' ? <strong>{reason}</strong> :
          status === 'equal' ? <label className="cs-check">
            <input type="checkbox" aria-label={'Принять · ' + label(item)} checked={!excluded.includes(item.id)}
              onChange={event => setExcluded(event.target.checked ? excluded.filter(id => id !== item.id) : [...excluded, item.id])} />
            <span>Совпали · принять</span>
          </label> : <>
            <strong>{status === 'missing' ? 'Пропуск' : 'Б − А · ' + (delta > 0 ? '+' : '') + weight(delta)}</strong>
            <label className="cs-reading">
              <span>Повторный замер</span>
              <input aria-label={'Повторный замер · ' + label(item)} inputMode="decimal" maxLength={19}
                placeholder="г" value={repeats[item.id] ?? ''} aria-invalid={invalid.has(item.id)}
                onChange={event => setRepeats({ ...repeats, [item.id]: event.target.value })} />
            </label>
            {invalid.has(item.id) && <small role="alert">Введите от 0 до {weight(item.baseG)} с точностью до 0,01 г.</small>}
          </>}
      </article>)}
    {!!invalid.size && <p role="alert">Исправьте повторные замеры во всех группах · {invalid.size}</p>}
    {filter && <small>Выбор во всех группах сохранён.</small>}
    <button type="button" className="cs-action" disabled={disabled} onClick={() => { setConfirm(true); top(); }}>
      Проверить выбранные · {total}</button>
  </>;
}
