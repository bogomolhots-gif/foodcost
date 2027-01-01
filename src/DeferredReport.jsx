import React, { useEffect, useState } from 'react';
import { loadWorkForecast, loadMenuPeriods, loadVenueReport } from './report-imports.js';

// Keep only code (including its styles) in memory. All station data and form
// state belong to the mounted screen. No station snapshots in the loader.
export function deferReport(importModule) {
  let ready, pending, attempt = 0;
  function prepare() {
    if (ready) return Promise.resolve(ready);
    if (pending) return pending;
    if (navigator.onLine === false) return Promise.reject(new Error('offline'));
    let timer;
    const timeout = new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error('timeout')), 12000);
    });
    const request = Promise.resolve().then(() => importModule(attempt++));
    pending = Promise.race([request, timeout]).then(module => {
      if (typeof module?.default !== 'function') throw new Error('incomplete report');
      ready = module;
      return ready;
    }).finally(() => {
      clearTimeout(timer);
      pending = undefined;
    });
    return pending;
  }

  function Report(props) {
    const [module, setModule] = useState(ready);
    const [failed, setFailed] = useState(false);
    const [retry, setRetry] = useState(0);
    useEffect(() => {
      if (module) return;
      let active = true;
      const start = () => {
        setFailed(false);
        prepare().then(result => { if (active) setModule(result); },
          () => { if (active) setFailed(true); });
      };
      start();
      window.addEventListener('online', start);
      return () => {
        active = false;
        window.removeEventListener('online', start);
      };
    }, [module, retry]);
    if (module) {
      const Screen = module.default;
      return <><style>{module.css}</style><Screen {...props} /></>;
    }
    if (!failed) return <div className="row" role="status">Открываем отчёт…</div>;
    return <>
      <div className="row block" role="alert">
        {navigator.onLine === false
          ? 'Нет связи. Когда сеть вернётся, попробуем загрузить отчёт ещё раз.'
          : 'Не удалось загрузить отчёт. Проверьте связь и повторите без перезапуска.'}
        {' '}Можно закрыть это окно и продолжить работу.
      </div>
      <button type="button" className="row tap" onClick={() => setRetry(n => n + 1)}>Повторить загрузку</button>
    </>;
  }
  Report.prepare = prepare;
  Report.ready = () => !!ready;
  return Report;
}

export const WorkForecast = deferReport(loadWorkForecast);
export const MenuPeriods = deferReport(loadMenuPeriods);
export const VenueReport = deferReport(loadVenueReport);
const reports = [WorkForecast, MenuPeriods, VenueReport];

export function PrepareReports() {
  const [status, setStatus] = useState('idle');
  const complete = reports.every(report => report.ready());
  const prepare = async () => {
    setStatus('busy');
    await Promise.allSettled(reports.map(report => report.prepare()));
    setStatus('done');
  };
  if (complete) return <div className="row" role="status">Все три отчёта готовы к работе без сети</div>;
  return <>
    <button className="row tap" type="button" disabled={status === 'busy'} onClick={prepare}>
      {status === 'busy' ? 'Загружаем отчёты…' : 'Подготовить отчёты без сети'}
    </button>
    {status === 'done' && <div className="row block" role="alert">Загружено отчётов · {reports.filter(r => r.ready()).length} из 3. Проверьте связь и повторите.</div>}
  </>;
}
