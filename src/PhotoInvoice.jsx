import React, { useEffect, useRef, useState } from 'react';
import { previewPhotoInvoice } from './photo-invoice.js';
import './stock-review.css';

export default function PhotoInvoice({ draft, patch, nextId, preview, close }) {
  const [url, setUrl] = useState('');
  const [opened, setOpened] = useState(false);
  const [busy, setBusy] = useState('');
  const [notice, setNotice] = useState('');
  const [zoom, setZoom] = useState(false);
  const image = useRef(null);
  const request = useRef(null);

  useEffect(() => {
    const local = URL.createObjectURL(draft.photo);
    setUrl(local);
    return () => {
      request.current?.abort();
      URL.revokeObjectURL(local);
    };
  }, [draft.photo]);

  const stop = () => {
    request.current?.abort();
    request.current = null;
    setBusy('');
  };
  const recognize = async () => {
    if (request.current) return;
    const run = new AbortController();
    request.current = run;
    const timeout = setTimeout(() => {
      if (request.current === run) {
        stop();
        setNotice('Распознавание заняло больше минуты. Можно внести строки вручную.');
      }
    }, 60_000);
    run.signal.addEventListener('abort', () => clearTimeout(timeout), { once: true });
    setBusy('Загружаем движок и словари…');
    setNotice('');
    try {
      const { readPhoto } = await import('./photo-ocr.js');
      if (run.signal.aborted) return;
      const text = await readPhoto(image.current, run.signal, percent => setBusy('Распознаём · ' + percent + '%'));
      if (run.signal.aborted) return;
      if (text) patch({ text });
      setNotice(text ? 'Проверьте цифры и названия. Уберите заголовки, итоги и лишние колонки.' :
        'Не удалось прочитать строки. Внесите их вручную или выберите другое фото.');
    } catch {
      if (!run.signal.aborted) setNotice('Не удалось запустить распознавание. Можно внести строки по фото вручную.');
    } finally {
      clearTimeout(timeout);
      if (request.current === run) stop();
    }
  };
  const check = () => {
    const result = previewPhotoInvoice(draft.text, draft.control, nextId);
    if (result.error) setNotice(result.error);
    else preview(result);
  };

  return <div className="stock-review">
    <div style={{ overflow:'auto', maxHeight:'36vh', borderRadius:10 }}>
      {url && <img src={url} ref={image} alt="Фото для сверки" style={{ display:'block', width:zoom ? '220%' : '100%', maxWidth:'none' }}
        onLoad={() => setOpened(true)} onError={() => setNotice('Фото недоступно. Попробуйте PNG или JPEG.')} />}
    </div>
    {opened && <button aria-pressed={zoom} onClick={() => setZoom(!zoom)}>{zoom ? 'Уменьшить фото' : 'Увеличить фото'}</button>}
    {busy ? <>
      <p role="status">{busy}</p>
      <button onClick={stop}>Остановить распознавание</button>
    </> : !draft.text && <>
      <p>Фото и черновой текст обрабатываются на устройстве. Для распознавания загрузятся модули и словари, около 10 МБ.</p>
      <button className="sr-primary" disabled={!opened} onClick={recognize}>Распознать на устройстве</button>
    </>}
    <p>Одна строка на товар. Общий вес и стоимость всей строки после скидки. Бренд в конце по желанию.</p>
    <textarea className="ta" rows={6} disabled={!!busy} value={draft.text} aria-label="Строки фото накладной"
      placeholder="Мята; 100; 950; Бренд" style={{ width:'100%', fontSize:16 }}
      onChange={event => { patch({ text:event.target.value }); setNotice(''); }} />
    <label>Сумма товаров по документу, ₽
      <input inputMode="decimal" disabled={!!busy} value={draft.control} placeholder="Без доставки"
        onChange={event => { patch({ control:event.target.value }); setNotice(''); }} />
    </label>
    {notice && <p role="status">{notice}</p>}
    <button className="sr-primary" disabled={!!busy} onClick={check}>Сверить и посмотреть приход</button>
    <button onClick={close}>Убрать фото и строки</button>
  </div>;
}
