import React, { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { acceptCountPair, acceptCountSheet, countFile, countOptions, countPair, issueCountPair, issueCountSheet,
  MAX_SHEET_BYTES, pairedSheet, pairFile, readCountFile, readGrams, reviewCountPair, reviewCountSheet, SHEET_SIZE,
  undoCountPair, withdrawCountPair, withdrawCountSheet } from './count-sheets.js';
import PairReview from './PairReview.jsx';
import { inventoryLabelKey } from './measurement.js';
import './count-sheets.css';

const label = row => row.name + (row.brand ? ' · ' + row.brand : '');
const code = sheet => sheet.id.slice(-6).toUpperCase();
const stamp = new Intl.DateTimeFormat('ru-RU', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
const weight = value => value === null ? '—' : value.toLocaleString('ru-RU') + '\u00a0г';

function Download({ file, slot = '' }) {
  const raw = JSON.stringify(file);
  const task = file.kind === 'task';
  return <>
    <a className="cs-action" href={'data:application/json;charset=utf-8,' + encodeURIComponent(raw)}
      download={'foodcost-' + (task ? 'list-' : 'otvet-') + code(file) + '.json'}>
      {slot ? 'Скачать лист ' + slot + ' JSON' : task ? 'Скачать лист JSON' : 'Скачать ответ JSON'}
    </a>
    <details>
      <summary>Передать текстом</summary>
      <p>Скопируйте текст целиком. Получатель сможет вставить его вместо файла.</p>
      <textarea readOnly aria-label={'Текст для передачи' + (slot ? ' · ' + slot : '')} rows={3}
        onFocus={e => e.currentTarget.select()} value={raw} />
    </details>
  </>;
}

function Receive({ answer, open, slot = '' }) {
  const suffix = slot ? ' · ' + slot : '';
  const [raw, setRaw] = useState('');
  const [error, setError] = useState('');
  const request = useRef(0);
  useLayoutEffect(() => () => { request.current++; }, []);
  const parse = text => {
    const { issue, file } = readCountFile(text);
    setError(issue || open(file) || '');
  };
  const upload = async event => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    const seq = ++request.current;
    if (file.size > MAX_SHEET_BYTES) return setError('Размер листа превышает 512 КБ.');
    try {
      const text = await file.text();
      if (request.current === seq) parse(text);
    } catch { if (request.current === seq) setError('Не удалось прочитать файл. Попробуйте вставить текст.'); }
  };
  return <section className={slot ? 'cs-import' : 'cs-card'}>
    {!slot && <><h3>{answer ? 'Сверить ответ' : 'Заполнить лист коллеги'}</h3>
    <p>{answer ? 'Откройте ответ в заведении, где выдали лист. Сначала покажем, какие строки можно принять.'
      : 'Откройте полученный лист или свой частичный ответ. Ввод не меняет полку этого устройства.'}</p></>}
    <label className="cs-action cs-picker">
      {slot ? 'Загрузить ответ ' + slot : 'Выбрать файл JSON'}
      <input type="file" aria-label={'Файл совместного замера' + suffix} accept=".json,application/json" onChange={upload} />
    </label>
    <details>
      <summary>Вставить текст вместо файла</summary>
      <textarea aria-label={'Полученный текст' + suffix} placeholder="Вставьте весь текст" rows={4} maxLength={MAX_SHEET_BYTES}
        value={raw} onChange={event => { request.current++; setRaw(event.target.value); setError(''); }} />
      <button type="button" disabled={!raw.trim()} onClick={() => { request.current++; parse(raw); }}>Прочитать текст{suffix}</button>
    </details>
    {error && <p role="alert">{error}</p>}
  </section>;
}

function ChooseRows({ choices, create, createPair, blocked }) {
  const [query, setQuery] = useState('');
  const [chosen, setChosen] = useState([]);
  const [limit, setLimit] = useState(10);
  const found = choices.filter(row => inventoryLabelKey(label(row)).includes(inventoryLabelKey(query)));
  const add = found.filter(row => !chosen.includes(row.key)).slice(0, SHEET_SIZE - chosen.length);
  return <section className="cs-card">
    <h3>Разделить полку</h3>
    <p>В лист попадут названия, бренды и случайные коды. Проверьте сами названия. Цены, исходный вес, заведение и профиль не передаются.</p>
    {choices.length > 8 && <input type="search" aria-label="Отфильтровать позиции" placeholder="Аромат или бренд"
      value={query} onChange={e => { setQuery(e.target.value); setLimit(10); }} />}
    <div className="cs-pair">
      <button type="button" disabled={!add.length} onClick={() => setChosen([...chosen, ...add.map(row => row.key)])}>
        Добавить · {add.length}</button>
      <button type="button" disabled={!chosen.length} onClick={() => setChosen([])}>Снять все</button>
    </div>
    {found.slice(0, limit).map(row => <label className="cs-check" key={row.key}>
      <input type="checkbox" checked={chosen.includes(row.key)} disabled={!chosen.includes(row.key) && chosen.length >= SHEET_SIZE}
        onChange={e => setChosen(e.target.checked ? [...chosen, row.key] : chosen.filter(key => key !== row.key))} />
      <span>{label(row)}</span>
    </label>)}
    {!found.length && <p>Нет совпадений</p>}
    {limit < found.length && <button type="button" onClick={() => setLimit(limit + 10)}>Показать ещё</button>}
    <small>Выбрано · {chosen.length} из {SHEET_SIZE} возможных. Для следующего листа эти позиции будут заняты.</small>
    <button className="cs-action" type="button" onClick={() => create(chosen)} disabled={!!blocked || !chosen.length}>
      Создать лист · {chosen.length}
    </button>
    <h4>Двойной замер</h4>
    <p>Дайте двум коллегам по листу на одни позиции. Сверьте ответы до записи на полку.</p>
    <button className="cs-secondary" type="button" onClick={() => createPair(chosen)} disabled={!!blocked || !chosen.length}>
      Создать два листа · {chosen.length}
    </button>
  </section>;
}

function Delivery({ sheet, withdraw, blocked }) {
  const [confirm, setConfirm] = useState(false);
  return <section className="cs-card">
    <h3>Лист {code(sheet)} · {sheet.size} поз.</h3>
    {pairedSheet(sheet) ? <p role="alert">Второго листа нет. Отзовите оставшийся лист и выдайте новую пару.</p> : <>
    <p>Передайте файл коллеге. В Food Cost он откроет «2 Остатки → Совместная инвентаризация → Заполнить лист коллеги».</p>
    <Download file={countFile(sheet)} />
    <details>
      <summary>Что в листе</summary>
      <ul>{sheet.rows.map(row => <li key={row.id}>{label(row)}</li>)}</ul>
    </details>
    <p>Сверьте код с коллегой и откройте его ответ в исходной точке. После смены срока или закрытия периода потребуется новый лист.</p>
    </>}
    {confirm ? <>
      <p>Лист перестанет принимать ответы. Позиции снова можно будет распределить.</p>
      <button type="button" onClick={withdraw} disabled={!!blocked}>Подтвердить отзыв</button>
      <button type="button" onClick={() => setConfirm(false)}>Оставить открытым</button>
    </> : <button type="button" onClick={() => setConfirm(true)} disabled={!!blocked}>Отозвать лист</button>}
  </section>;
}

function Fill({ file, edited }) {
  const [answers, setAnswers] = useState(() => file.rows.map(row => row.grams ?? ''));
  const ready = answers.filter(input => readGrams(input) !== null).length;
  const response = countFile(file, answers);
  return <section className="cs-card">
    <h3>Лист {code(file)} · {ready} из {file.rows.length}</h3>
    <p>Сверьте код и взвесьте каждую позицию. Пустое поле пропустим. Введите 0, если ничего не осталось.</p>
    {file.rows.map((row, i) => <label className="cs-reading" key={row.id}>
      <span>{label(row)}</span>
      <input inputMode="decimal" aria-label={'Осталось г · ' + label(row)} placeholder="г" value={answers[i]} maxLength={19}
        aria-invalid={!!answers[i] && readGrams(answers[i]) === null}
        onChange={e => { const next = answers.slice(); next[i] = e.target.value; setAnswers(next); edited(); }} />
    </label>)}
    {answers.some(input => input && readGrams(input) === null) && <p role="alert">Укажите вес от 0 г с точностью до 0,01 г.</p>}
    <p>Передайте ответ выдавшему лист. Чтобы продолжить позже, сохраните частичный ответ и откройте его здесь же.</p>
    {response && <Download file={response} />}
  </section>;
}

function Review({ review, confirm, blocked }) {
  const safe = review.rows.filter(row => !row.reason);
  const [chosen, setChosen] = useState(() => safe.map(({ item }) => item.id));
  return <section className="cs-card">
    <h3>Ответ {code(review.sheet)} · {review.rows.length} поз.</h3>
    <p>Сверьте код и вес с коллегой. Файл не подтверждает личность отправителя. Снимите отметки у сомнительных замеров.</p>
    {safe.map(({ item, grams }) => <label className="cs-check" key={item.id}>
      <input type="checkbox" aria-label={'Принять · ' + label(item)} checked={chosen.includes(item.id)} onChange={e =>
        setChosen(e.target.checked ? [...chosen, item.id] : chosen.filter(key => key !== item.id))} />
      <span>{label(item)}</span><b>{weight(grams)}</b>
    </label>)}
    {review.rows.length > safe.length && <>
      <h4>Пропустим · {review.rows.length - safe.length}</h4>
      {review.rows.filter(row => row.reason).map(({ item, grams, reason }) => <div className="cs-skipped" key={item.id}>
        <span>{label(item)} · {weight(grams)}</span><small>{reason}</small>
      </div>)}
    </>}
    {safe.length ? <>
      <p>Заполним только отмеченные пустые поля «Осталось». Лист закроется. Для пропущенных позиций можно выдать новый.</p>
      <button type="button" className="cs-action" disabled={!chosen.length || !!blocked}
        onClick={() => confirm(chosen)}>Подтвердить замеры · {chosen.length}</button>
    </> : <p>Нет доступных замеров. Проверьте ответ или отзовите лист.</p>}
  </section>;
}

function PairDelivery({ pair, station, withdraw, accept, blocked, edited, top }) {
  const [files, setFiles] = useState([null, null]);
  const [revoke, setRevoke] = useState(false);
  const [replace, setReplace] = useState(false);
  const review = useMemo(() => files.every(Boolean) && reviewCountPair(station, pair, files), [station, pair, files]);
  const load = (i, file) => {
    const { issue } = pairFile(pair[i], file);
    if (issue) return issue;
    setFiles(previous => previous.map((value, j) => i === j ? file : value));
    edited(true);
    top();
  };
  return <>
    <small>Двойной замер · {station.profile.venue || 'Заведение'}</small>
    {review ? <>
      <h3>А · {code(pair[0])}　Б · {code(pair[1])}</h3>
      {review.issue ? <p role="alert">{review.issue}</p> :
        <PairReview rows={review.rows} blocked={blocked} top={top} accept={decisions => accept(files, decisions)} />}
      {replace ? <section className="cs-card">
        <p>Оба ответа и повторные замеры будут убраны из окна. Листы останутся открытыми.</p>
        <button type="button" onClick={() => { setFiles([null, null]); edited(false); setReplace(false); top(); }}>
          Убрать ответы</button>
        <button type="button" onClick={() => setReplace(false)}>Оставить ответы</button>
      </section> : <button type="button" onClick={() => setReplace(true)}>Загрузить другие ответы</button>}
    </> : <>
      <h3>Два листа · по {pair[0].size} поз.</h3>
      <p>Передайте каждому свой лист. В «Совместной инвентаризации» коллеги выбирают «Заполнить лист коллеги».
        Сверьте коды лично. Файлы не подтверждают личность.</p>
      {pair.map((sheet, i) => {
        const slot = i ? 'Б' : 'А';
        return <section className="cs-card" key={sheet.id}>
          <h3>Лист {slot} · {code(sheet)}</h3>
          {files[i] ? <>
            <p className="cs-success">Ответ {slot} загружен</p>
            <button type="button" onClick={() => { setFiles([null, null]); edited(false); }}>Заменить ответ {slot}</button>
          </> : <>
            <Download file={countFile(sheet)} slot={slot} />
            <Receive slot={slot} open={file => load(i, file)} />
          </>}
        </section>;
      })}
      <details>
        <summary>Позиции в обоих листах</summary>
        <ul>{pair[0].rows.map(item => <li key={item.id}>{label(item)}</li>)}</ul>
      </details>
    </>}
    {revoke ? <section className="cs-card">
      <p>Оба ответа перестанут действовать. Позиции снова можно будет распределить.</p>
      <button type="button" onClick={withdraw} disabled={!!blocked}>Подтвердить отзыв двух листов</button>
      <button type="button" onClick={() => setRevoke(false)}>Оставить открытыми</button>
    </section> : <button type="button" onClick={() => setRevoke(true)} disabled={!!blocked}>Отозвать оба листа</button>}
  </>;
}

const statuses = { withdrawn: 'Отозван', expired: 'Срок изменился', closed: 'Принят' };
export default function CountSheets({ station, shelf, save, newId, blocked, closeGuard, initialSheetId }) {
  const { choices, pending, issue } = useMemo(() => countOptions(station, shelf), [station, shelf]);
  const [page, setPage] = useState(() => {
    const sheet = pending.find(item => item.id === initialSheetId && item.venueId === station.venueId);
    return sheet ? { mode: 'send', sheet } : { mode: 'home' };
  });
  const [error, setError] = useState('');
  const [dirty, setDirty] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const pair = useMemo(() => countPair(pending, page.sheet), [pending, page.sheet]);
  const root = useRef(null);
  const top = () => {
    root.current.closest('.sheet').scrollTop = 0;
    root.current.focus({ preventScroll: true });
  };
  const go = (mode, props) => {
    setPage({ mode, ...props });
    setLeaving(false);
    setError('');
    setDirty(false);
    top();
  };
  useLayoutEffect(() => {
    closeGuard.current = () => {
      if (!dirty) return false;
      setLeaving(true);
      top();
      return true;
    };
    return () => { closeGuard.current = null; };
  }, [dirty, closeGuard]);

  const commit = (result, done) => {
    const reason = result.issue || save(station, result.next);
    if (reason) { setError(reason); top(); return; }
    done(result);
  };
  const open = file => {
    if (page.mode === 'receive') { go('fill', { file }); return; }
    const review = reviewCountSheet(station, file);
    if (review.issue) return review.issue;
    go('review', { review, file, before: station });
  };
  const accept = chosen => {
    if (page.before !== station) { setError('Полка изменилась. Откройте ответ ещё раз.'); top(); return; }
    commit(acceptCountSheet(station, page.file, chosen), result => go('home', {
      notice: 'Лист ' + code(page.file) + ' закрыт. Записано замеров · ' + result.count,
    }));
  };
  const create = keys => commit(issueCountSheet(station, keys, newId, new Date().toISOString()),
    result => go('send', { sheet: result.sheet }));
  const createPair = keys => commit(issueCountPair(station, keys, newId, new Date().toISOString()),
    result => go('send', { sheet: result.pair[0] }));
  const acceptPair = (files, decisions) => commit(acceptCountPair(station, pair, files, decisions),
    result => go('home', { notice: 'Оба листа закрыты. Записано замеров · ' + result.count +
      '. Вторая ведомость служит для сверки и не добавляет записей.', undo: result.undo }));
  const withdraw = () => commit(withdrawCountSheet(station, page.sheet), () => go('home', { notice: 'Лист отозван.' }));
  const home = page.mode === 'home';
  const warning = error || (!['receive', 'fill'].includes(page.mode) && (issue || blocked));
  return <div ref={root} className="count-sheets" tabIndex={-1}>
    {leaving && <section className="cs-card">
      {pair ? <><b>Выйти из сверки?</b><p>Ответы и повторные замеры в окне не сохранятся. Листы останутся открытыми.</p></>
        : <><b>Ответ сохранён у вас?</b>
          <p>Введённые веса хранятся только в этом окне. Скачайте ответ перед выходом.</p></>}
      <button type="button" onClick={() => setLeaving(false)}>Продолжить заполнение</button>
      <button type="button" onClick={() => go('home')}>Завершить ввод и выйти</button>
    </section>}
    {warning && <p role="alert">{warning}</p>}
    {page.notice && <p className="cs-success" role="status">{page.notice}</p>}
    {home && <>
      {page.undo && <section className="cs-card">
        <p>До выхода с этого экрана можно вернуть прежние остатки. При отмене оба листа будут отозваны.</p>
        {page.confirmUndo ? <>
          <button type="button" disabled={!!blocked} onClick={() => commit(undoCountPair(station, page.undo),
            () => go('home', { notice: 'Сверка отменена. Прежние остатки восстановлены.' }))}>Вернуть прежние остатки</button>
          <button type="button" onClick={() => setPage({ ...page, confirmUndo: false })}>Оставить замеры</button>
        </> : <button type="button" onClick={() => setPage({ ...page, confirmUndo: true })}>Отменить сверку</button>}
      </section>}
      <section className="cs-card">
        <small>Текущая точка</small>
        <h3>{station.profile.venue || 'Заведение'}</h3>
        <p>Свободно для выдачи · {choices.length}<br />Открытых листов · {pending.length}</p>
        <button type="button" className="cs-action" disabled={!choices.length || !!warning} onClick={() => go('create')}>
          Выдать лист замеров</button>
        {!choices.length && !issue && <small>Нужны позиции с доступным весом, без замера и другого открытого листа.</small>}
        <button type="button" onClick={() => go('return')}>Сверить ответ</button>
      </section>
      <button type="button" className="cs-secondary" onClick={() => go('receive')}>Заполнить лист коллеги</button>
      <p>Обмен файлами вручную. Исходные веса и цены не входят в лист. Закрывайте листы до смены периода.</p>
      {!!pending.length && <section className="cs-card">
        <h3>Открытые листы</h3>
        {pending.map(sheet => {
          const group = countPair(pending, sheet);
          if (group && group[0] !== sheet) return null;
          return <button type="button" key={sheet.id} onClick={() => go('send', { sheet })}>
            {group ? 'Сверить два листа · ' + group.map(code).join(' и ') : 'Лист ' + code(sheet)} · {sheet.size} поз.
            <small>{stamp.format(new Date(sheet.at))} · скачать или отозвать</small>
          </button>;
        })}
      </section>}
      {!issue && (station.countSheets?.length > pending.length) && <details>
        <summary>Завершённые листы</summary>
        {(station.countSheets ?? []).filter(sheet => sheet.status !== 'open').map(sheet =>
          <p key={sheet.id}>{code(sheet)} · {statuses[sheet.status]} · записано {sheet.applied} из {sheet.size}</p>)}
      </details>}
    </>}
    {page.mode === 'create' && <ChooseRows choices={choices} create={create} createPair={createPair} blocked={blocked} />}
    {page.mode === 'send' && (pair ? <PairDelivery pair={pair} station={station} blocked={blocked} top={top}
      edited={setDirty} accept={acceptPair} withdraw={() => commit(withdrawCountPair(station, pair),
        () => go('home', { notice: 'Оба листа отозваны.' }))} />
      : pending.includes(page.sheet) ? <Delivery sheet={page.sheet} withdraw={withdraw} blocked={blocked} />
      : <p role="alert">Лист изменился. Вернитесь к списку.</p>)}
    {['receive', 'return'].includes(page.mode) && <Receive answer={page.mode === 'return'} open={open} />}
    {page.mode === 'fill' && <Fill file={page.file} edited={() => setDirty(true)} />}
    {page.mode === 'review' && <>
      <small>Приём в «{station.profile.venue || 'Заведение'}»</small>
      <Review review={page.review} confirm={accept} blocked={blocked} />
    </>}
    {!home && <button type="button" onClick={() => { if (!closeGuard.current?.()) go('home'); }}>К списку листов</button>}
  </div>;
}
