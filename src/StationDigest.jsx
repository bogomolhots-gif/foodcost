import React, { useRef, useState } from 'react';
import { ownerSummary, shiftSummary } from './owner-summary.js';

function DigestActions({ text, owner }) {
  const [notice, setNotice] = useState('');
  const [pending, setPending] = useState(false);
  const preview = useRef(null);
  const canShare = typeof navigator.share === 'function';

  const copy = async () => {
    setPending(true);
    try {
      await navigator.clipboard.writeText(text);
      setNotice('Сводка скопирована. Вставьте её в выбранный чат.');
    } catch {
      const selection = window.getSelection?.();
      if (preview.current) selection?.selectAllChildren?.(preview.current);
      setNotice('Автоматическое копирование недоступно. Скопируйте текст выше вручную.');
    } finally {
      setPending(false);
    }
  };
  const share = async () => {
    setPending(true);
    setNotice('');
    try {
      await navigator.share({ text });
    } catch (error) {
      if (error?.name !== 'AbortError') setNotice('Системное меню недоступно. Скопируйте текст для Telegram.');
    } finally {
      setPending(false);
    }
  };

  return <>
    <div ref={preview} style={{ whiteSpace:'pre-line', padding:'10px 0', userSelect:'text', WebkitUserSelect:'text' }}>{text}</div>
    <p>{canShare ? 'Нажмите «Поделиться» и выберите чат в Telegram.' : 'Скопируйте текст и вставьте в нужный чат Telegram.'}</p>
    {canShare && <button className="sr-primary" disabled={pending} onClick={share}>Поделиться</button>}
    <button disabled={pending} onClick={copy}>Скопировать сводку</button>
    <a download={owner ? 'foodcost-сводка.txt' : 'foodcost-смена.txt'}
      href={'data:text/plain;charset=utf-8,' + encodeURIComponent(text)}>Скачать сводку TXT</a>
    {notice && <p role="status">{notice}</p>}
  </>;
}

export default function StationDigest({ station, shelf, cost, menu }) {
  const [opened, setOpened] = useState(false);
  const [owner, setOwner] = useState(true);
  const text = opened && (owner ? ownerSummary(station, shelf, cost, menu) : shiftSummary(station, shelf, menu));
  return <details className="stock-review" onToggle={event => setOpened(event.currentTarget.open)}>
    <summary>Сводка для Telegram</summary>
    {opened && <>
      <div className="sr-options" role="group" aria-label="Состав сводки">
        <button aria-pressed={owner} onClick={() => setOwner(true)}>Владелец</button>
        <button aria-pressed={!owner} onClick={() => setOwner(false)}>Сотрудник</button>
      </div>
      <p>Выбор меняет только текст сводки. Доступ к расчётам остаётся прежним.</p>
      <DigestActions key={text} owner={owner} text={text} />
    </>}
  </details>;
}
