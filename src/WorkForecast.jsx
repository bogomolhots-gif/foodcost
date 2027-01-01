import React, { useMemo, useState } from 'react';
import { savedSchedule, workForecast, workForecastCsv } from './work-forecast.js';
export { default as css } from './work-forecast.css?inline';

const number = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 6 });
const rubles = new Intl.NumberFormat('ru-RU', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const money = amount => rubles.format(amount / 100) + ' ₽';
const format = value => value > 0 && value < 0.000001 ? '<0,000001' : number.format(value);
const grams = value => format(value) + ' г';
const limitStep = 8;

function Item({ row, report, days, value, onChange, onMeasure }) {
  const wants = row.orderG > 0;
  return <details>
    <summary>
      <span className="wf-line"><b>{row.label}</b>
        <b>{report.issue ? 'Проверьте дни' : row.excluded ? 'Нет расчёта' : wants ? grams(row.orderG) : 'Без закупки'}</b></span>
      <small>
        {row.stockG != null && <>Замер {grams(row.stockG)} · </>}
        {!report.issue && !row.excluded && <>{format(row.perDay)} г/день{wants && row.cents !== null ? ' · ' + money(row.cents) : ''}</>}
        {(report.issue || row.excluded) && 'Проверить'}
      </small>
      {row.reason && !report.issue && <small className="wf-warning">{!row.excluded && 'Только история. '}{row.reason}</small>}
      {wants && row.cents === null && <small className="wf-warning">Нет цены закупки</small>}
    </summary>
    <div className="wf-detail">
      {row.canSpecify ? <>
        <label className="wf-line"><span>Дни наличия</span>
          <input inputMode="numeric" aria-label={'Дни наличия · ' + row.label} value={value}
            placeholder={row.needsDays ? 'Уточнить' : days || 'Все'}
            onChange={event => onChange(event.target.value)} />
        </label>
        <p>Сколько рабочих дней аромат был в наличии. {row.needsDays
          ? 'На одной из границ запас был нулевым. Укажите число дней явно.'
          : 'Пусто означает все рабочие дни периода.'}</p>
      </> : <button type="button" onClick={onMeasure}>К замеру позиции</button>}
      {row.sample && <p>Сейчас · было {grams(row.sample[2] / 1e6)}, пришло {grams(row.sample[3] / 1e6)}, осталось {grams(row.stockG)}.</p>}
      {!row.excluded && !report.issue && <>
        <p>Замеров за периоды · {row.intervals}. Ушло {grams(row.usedG)} за {row.days} дн. наличия.</p>
        {row.sources.map((source, i) => <small key={i}>{source.label} · {grams(source.amount / 1e6)} за {source.days} дн.</small>)}
        <p>{row.intervals === 1 ? 'По одному замеру разброс неизвестен.'
          : 'Темп в разных периодах от ' + format(row.low) + ' до ' + format(row.high) + ' г/день.'}</p>
        <div className="wf-line"><span>Расход на {report.horizon} дн.</span><b>{grams(row.demandG)}</b></div>
        <div className="wf-line"><span>Не хватает</span><b>{grams(row.needG)}</b></div>
        {wants && <>
          {row.packageCount ? <p>{row.packageCount} × {grams(row.packG)} · всего {grams(row.orderG)}</p>
            : report.packs && <p>Нет точной фасовки. Расчёт в граммах.</p>}
          <p>{row.source}{row.rate !== null && <> · {format(row.rate)} ₽/г</>} {row.date && ' · ' + row.date.split('-').reverse().join('.')}</p>
        </>}
      </>}
    </div>
  </details>;
}

export default function WorkForecast({ station, shelf, onSave, onMeasure }) {
  const saved = savedSchedule(station);
  const [days, setDays] = useState(String(saved?.count ?? ''));
  const [verified, setVerified] = useState(!!saved?.verified);
  const [availability, setAvailability] = useState(() => new Map(saved?.availability));
  const [horizon, setHorizon] = useState('7');
  const [depth, setDepth] = useState(3);
  const [packs, setPacks] = useState(station.purchaseMode === 'packs');
  const [limit, setLimit] = useState(limitStep);
  const report = useMemo(() => workForecast(station, shelf, { days, horizon, depth, packs, verified,
    availability: [...availability] }), [station, shelf, days, availability, horizon, depth, packs, verified]);
  const csv = useMemo(() => encodeURIComponent(workForecastCsv(report).replace(/[\uD800-\uDFFF]/gu, '\uFFFD')), [report]);
  const current = report.rows?.filter(row => row.sample).length || 0;
  const confirmed = !!report.plan && JSON.stringify(saved) === JSON.stringify(report.plan);
  const update = (key, value) => {
    const next = new Map(availability);
    if (value) next.set(key, value);
    else next.delete(key);
    setAvailability(next);
  };
  return <div className="work-forecast">
    <b>{station.profile?.venue || 'Заведение'}</b>
    <p>Укажите реальные рабочие дни между замерами и сколько дней точка будет открыта до следующего пополнения.</p>
    <div className="wf-fields">
      <label>Работали, дней<input inputMode="numeric" aria-label="Работали, дней" value={days}
        placeholder="Указать" onChange={event => setDays(event.target.value)} /></label>
      <label>Вперёд, дней<input inputMode="numeric" aria-label="Вперёд, дней" value={horizon}
        onChange={event => setHorizon(event.target.value)} /></label>
    </div>
    {station.history?.[0]?.unmeasuredCount > 0 && <label className="wf-packs">
      <input type="checkbox" checked={verified} onChange={event => setVerified(event.target.checked)} />
      Начальные веса сверены после неполного замера</label>}
    <select aria-label="Периоды прогноза" value={depth} onChange={event => setDepth(Number(event.target.value))}>
      <option value="0">Только этот период</option>
      <option value="3">Этот и 3 закрытия</option>
      <option value="6">Этот и 6 закрытий</option>
    </select>
    <label className="wf-packs"><input type="checkbox" checked={packs} onChange={event => setPacks(event.target.checked)} />
      Целые пачки, если известны</label>
    {report.error ? <p role="alert" className="wf-warning">{report.error}</p> : <>
      {report.issue ? <p role="alert" className="wf-warning">{report.issue}</p> :
        <div className="wf-card wf-total" role="status">
          {report.included ? <>
            <small>К закупке на {report.horizon} рабочих дн.</small>
            <strong>{grams(report.totalG)}</strong>
            <div>Позиций · {report.orders}{report.orders > 0 && <> · {report.cents === null ? 'Нет цен'
              : (report.missing ? 'По известным ценам ' : 'Около ') + money(report.cents)}</>}</div>
          </> : <b>Пока нет данных для прогноза</b>}
          {report.missing > 0 && <p className="wf-warning">Без цены · {report.missing}</p>}
          {report.included < report.rows.length && <p className="wf-warning">Неполный расчёт. Учтено {report.included} из {report.rows.length} позиций.</p>}
          <p>Позиций с замерами за период · {current}. Прошлых закрытий с данными · {report.available} из {report.periods}.</p>
        </div>}
      <p>Откройте аромат, чтобы уточнить дни наличия. При нулевом запасе на начало или конец периода их нужно указать вручную.</p>
      <div className="wf-card wf-list">
        {report.rows.slice(0, limit).map(row => <Item key={row.key} row={row} days={days} report={report}
          value={availability.get(row.key) ?? ''} onChange={value => update(row.key, value)} onMeasure={() => onMeasure(row.key)} />)}
        {report.rows.length > limit && <button type="button" onClick={() => setLimit(limit + limitStep)}>
          Ещё позиций · {Math.min(limitStep, report.rows.length - limit)}</button>}
      </div>
      {csv && <a download="foodcost-прогноз.csv" href={'data:text/csv;charset=utf-8,' + csv}>Скачать прогноз CSV</a>}
      <p>Прогноз не меняет календарный расчёт и не отправляет заказ. CSV включает пропуски с причинами.</p>
      <div className="wf-card wf-save">
        <b>История расхода</b>
        <p>Сверьте начальные остатки. В историю попадут только замеры с сохранёнными днями. Горизонт и фасовка действуют только здесь.</p>
        <button type="button" disabled={confirmed || !current || !report.plan} onClick={() => onSave(report.plan)}>
          {confirmed ? 'Дни сохранены для закрытия' : 'Сохранить дни для закрытия'}
        </button>
        {station.workSchedule && <button type="button" onClick={() => {
          onSave(null); setDays(''); setAvailability(new Map()); setVerified(false);
        }}>Убрать сохранённые дни</button>}
      </div>
      <details className="wf-method">
        <summary>Как посчитано</summary>
        <p>Берём начальный вес и приход за вычетом конечного замера. Делим общий расход по позиции на сумму дней её наличия. Интервалы без данных пропускаем. История только этой точки.</p>
        <p>Умножаем темп на будущие рабочие дни, вычитаем текущий замер и округляем нехватку вверх до 0,01 г или целой пачки. Последняя цена закупки или средняя цена полки дают оценку без доставки.</p>
        <p>Расход может включать списания. Дни отсутствия, сезонность и будущие изменения спроса могут влиять на точность. Разброс прошлых темпов дан для ориентира.</p>
      </details>
    </>}
  </div>;
}
