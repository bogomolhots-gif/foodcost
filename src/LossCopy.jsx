import React, { useLayoutEffect, useRef, useState } from 'react';
import { makeLossCopy, MAX_LOSS_BYTES, previewLossCopy, restoreLossCopy } from './loss-copy.js';

const weight = grams => grams.toLocaleString('ru-RU', { maximumFractionDigits: 2 }) + '\u00a0г';
const mismatch = 'Состояние точки изменилось. Вернитесь к потерям и откройте копию заново.';

function Export({ station, user }) {
  const [file, setFile] = useState(null);
  useLayoutEffect(() => {
    let active = true;
    makeLossCopy(station, user).then(result => { if (active) setFile(result); });
    return () => { active = false; };
  }, [station, user]);
  return <section className="sl-card sl-copy">
    <h3>Сохранить ведомость</h3>
    {!file ? <p role="status">Проверяем записи…</p> : file.issue ? <p role="alert">{file.issue}</p> : <>
      <strong>Код {file.code}</strong>
      <p>Записей · {file.count} · {weight(file.total)}</p>
      <a className="sl-download" download={'foodcost-loss-' + file.code + '.json'}
        href={'data:application/json;charset=utf-8,' + encodeURIComponent(file.text)}>Скачать ведомость JSON</a>
      <details>
        <summary>Скопировать текст ведомости</summary>
        <p>Скопируйте весь текст и сохраните его без изменений.</p>
        <textarea readOnly rows={4} aria-label="Текст ведомости для сохранения" value={file.text}
          onFocus={event => event.currentTarget.select()} />
      </details>
      <p>Файл содержит номера позиций, дни, смены, вес и контрольную сумму. В него не входят названия, профиль, остатки и цены.</p>
      <small>Сохраните копию у себя. После правок полки, продаж или потерь скачайте её заново. Восстановление возможно только в этой точке и периоде.</small>
    </>}
  </section>;
}

function Preview({ review, apply, blocked, busy }) {
  const [agreed, setAgreed] = useState(false);
  const [limit, setLimit] = useState(8);
  return <section className="sl-card sl-copy">
    <h3>Сверено · {review.code}</h3>
    <strong>{weight(review.total)} · смен {review.shifts}</strong>
    <p>Период · {review.days} дн. Записей · {review.entries.length}. Названия взяты с текущей полки.</p>
    {review.entries.slice(0, limit).map(entry => <div className="sl-entry" key={entry.index}>
      <b>{[entry.name, entry.brand].filter(Boolean).join(' · ')}</b>
      <div className="sl-line"><span>День {entry.day} · смена {entry.shift}</span><b>{weight(entry.grams)}</b></div>
    </div>)}
    {limit < review.entries.length && <button type="button" onClick={() => setLimit(limit + 8)}>Ещё записи</button>}
    <p>Проверьте код и последнюю версию файла. Приложение не определяет, почему исчезли записи. Остатки и продажи не изменятся.</p>
    <label className="sl-agree">
      <input type="checkbox" checked={agreed} disabled={busy} onChange={event => setAgreed(event.target.checked)} />
      <span>Подтверждаю, что ведомость потеряна и это её последняя копия</span>
    </label>
    <button className="sl-primary" type="button" disabled={busy || !agreed || !!blocked}
      onClick={() => apply(agreed)}>Восстановить записи · {review.entries.length}</button>
  </section>;
}

function Import({ station, user, blocked, commit, dirty, top }) {
  const [raw, setRaw] = useState('');
  const [review, setReview] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const sequence = useRef(0);
  const pendingWrite = useRef(false);
  const blockedNow = useRef(blocked);
  const preview = useRef(null);
  useLayoutEffect(() => () => { sequence.current++; }, []);
  useLayoutEffect(() => { blockedNow.current = blocked; }, [blocked]);
  useLayoutEffect(() => {
    if (review) {
      const el = preview.current;
      const sheet = el.closest('.sheet');
      if (sheet) sheet.scrollTop += el.getBoundingClientRect().top - sheet.getBoundingClientRect().top - 60;
      el.focus({ preventScroll: true });
    }
  }, [review]);

  function invalidate(text) {
    setReview(null);
    setError('');
    setRaw(text);
    setBusy(false);
    dirty(!!text);
    return ++sequence.current;
  }
  async function check(file) {
    if (pendingWrite.current) return;
    const request = invalidate(file ? '' : raw);
    if (file && file.size > MAX_LOSS_BYTES) { setError('Размер копии превышает 512 КБ.'); return; }
    setBusy(true);
    dirty(true);
    let result;
    try {
      const text = file ? await file.text() : raw;
      if (sequence.current !== request) return;
      result = await previewLossCopy(station, text, user);
    } catch { result = { issue: 'Не удалось прочитать файл. Попробуйте вставить текст.' }; }
    if (sequence.current !== request) return;
    setBusy(false);
    if (result.issue) {
      setError(result.issue);
      dirty(!file && !!raw);
    } else setReview({ ...result, request });
  }
  async function apply(agreed) {
    if (pendingWrite.current || blockedNow.current || !agreed || !review) return;
    const request = ++sequence.current;
    pendingWrite.current = true;
    setBusy(true);
    const result = await restoreLossCopy(station, review, agreed, user);
    if (sequence.current !== request) return;
    pendingWrite.current = false;
    setBusy(false);
    if (result.issue || blockedNow.current) {
      setReview(null);
      setError(result.issue || blockedNow.current);
      top();
    } else commit(result);
  }

  return <>
    <section className="sl-card sl-copy">
      <h3>Восстановить ведомость</h3>
      <p>Выберите свою копию JSON. Сначала сверим точку, период, замеры, позиции и продажи. CSV для этого не подходит.</p>
      <label className="sl-file">
        Выбрать копию JSON
        <input type="file" aria-label="Файл ведомости потерь" accept=".json,application/json"
          disabled={!!blocked || !!review && busy}
          onChange={event => {
            const file = event.target.files?.[0];
            event.target.value = '';
            if (file) void check(file);
          }} />
      </label>
      <details>
        <summary>Вставить текст копии</summary>
        <textarea rows={4} aria-label="Текст копии ведомости" value={raw} disabled={!!review && busy}
          autoCapitalize="off" spellCheck={false} onChange={event => invalidate(event.target.value)} />
        <button type="button" disabled={busy || !!blocked || !raw.trim()} onClick={() => check(null)}>Проверить копию</button>
      </details>
      {busy && <p role="status">Проверяем копию…</p>}
      {error && <p role="alert">{error}</p>}
    </section>
    {review && <div ref={preview} tabIndex={-1}>
      <Preview key={review.request} review={review} busy={busy} blocked={blocked} apply={apply} />
    </div>}
  </>;
}

export default function LossCopy(props) {
  const original = useRef({ station: props.station, user: props.user });
  if (original.current.station !== props.station || original.current.user !== props.user) return <p role="alert">{mismatch}</p>;
  return props.station.shiftLosses == null ? <Import {...props} /> : <Export {...props} />;
}
