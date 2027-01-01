import React, { useMemo, useState } from 'react';
import { activityEntries, filterActivity, groups, LOG_LIMIT } from './activity-log.js';
import './activity-log.css';

const initial = { group: '', from: '', until: '', query: '', pending: false };
const pageSize = 10;

function Activity({ entry, viewPeriod, resume }) {
  const hasMore = entry.lines.length > 1 || entry.openSheet || entry.periodIndex !== undefined;
  const heading = <>
    <small>{entry.stamp}</small>
    <b>{entry.title}</b>
    {entry.subject && <span>{entry.subject}</span>}
    {entry.lines.length === 1 && <span>{entry.lines[0]}</span>}
  </>;
  return <li>
    {hasMore ? <details>
      <summary>{heading}</summary>
      {entry.lines.length > 1 && <div className="al-lines">
        {entry.lines.map(line => <span key={line}>{line}</span>)}
      </div>}
      {entry.openSheet && <button type="button" onClick={() => resume(entry.openSheet)}>Открыть лист {entry.subject}</button>}
      {entry.periodIndex !== undefined && <button type="button" onClick={() => viewPeriod(entry.periodIndex)}>Посмотреть итоги периода</button>}
    </details> : <div className="al-item">{heading}</div>}
  </li>;
}

export default function ActivityLog({ station, viewPeriod, resume }) {
  const [filters, setFilters] = useState(initial);
  const [limit, setLimit] = useState(pageSize);
  const entries = useMemo(() => activityEntries(station), [station]);
  const pending = entries.filter(row => row.openSheet).length;
  const matches = useMemo(() => filterActivity(entries, filters), [entries, filters]);
  const update = patch => { setFilters({ ...filters, ...patch }); setLimit(pageSize); };
  const invalid = filters.from && filters.until && filters.from > filters.until;
  const active = Object.values(filters).some(Boolean);
  return <div className="activity-log">
    <div className="al-header">
      <small>Текущая точка</small>
      <h3>{station.profile.venue || 'Заведение'}</h3>
      <button type="button" aria-pressed={filters.pending} disabled={!pending} onClick={() =>
        update({ ...initial, pending: !filters.pending })}>Открытые листы · {pending}</button>
    </div>
    {!!entries.length && <>
      <div className="al-filter">
        <label className="al-group">
          <select aria-label="Вид действия" value={filters.group}
            onChange={event => update({ group: event.target.value, pending: false })}>
            <option value="">Все действия</option>
            {Object.entries(groups).map(([id, name]) => <option key={id} value={id}>{name}</option>)}
          </select>
        </label>
        <input aria-label="Поиск по журналу" type="search" placeholder="Аромат, чаша или код листа" value={filters.query}
          onChange={event => update({ query: event.target.value })} />
        <details>
          <summary>Даты{(filters.from || filters.until) && ' · выбран период'}</summary>
          <div className="al-range">
            <label>С<input type="date" aria-label="Начало отбора" value={filters.from}
              onChange={event => update({ from: event.target.value })} /></label>
            <label>По<input type="date" aria-label="Конец отбора" value={filters.until}
              onChange={event => update({ until: event.target.value })} /></label>
          </div>
          <small>Обе даты включены. Время на этом устройстве.</small>
        </details>
      </div>
      <div className="al-result">
        <b role="status">Найдено · {matches.length} из {entries.length}</b>
        {active && <button type="button" onClick={() => update(initial)}>Сбросить</button>}
      </div>
    </>}
    {invalid ? <p role="alert">Конец периода раньше начала. Проверьте даты.</p>
      : matches.length ? <>
        <ol aria-label="Действия заведения">
          {matches.slice(0, limit).map(entry => <Activity key={entry.key} entry={entry} viewPeriod={viewPeriod} resume={resume} />)}
        </ol>
        {limit < matches.length && <button type="button" onClick={() => setLimit(limit + pageSize)}>
          Ещё действия · {Math.min(pageSize, matches.length - limit)}</button>}
      </> : <p>{entries.length ? 'По этому запросу действий нет.' :
        'Пока нет записей. Здесь появятся поставки, замеры, перемещения, изменения меню и итоги периодов.'}</p>}
    <details className="al-about">
      <summary>Какие действия сохранены</summary>
      <p>Показаны данные текущего заведения. Время берём с устройства. Личность исполнителя не фиксируется.</p>
      <p>Журнал хранит до {LOG_LIMIT} последних записей. Отдельно видны сохранившиеся периоды, перемещения,
        листы и даты загрузки или исправления поставок. Дата закупки не заменяет время ввода.</p>
      <p>В старых листах может быть только дата выдачи. Текущий статус показан в деталях.
        Замены копии и очистка расчётов меняют историю этой точки.</p>
    </details>
  </div>;
}
