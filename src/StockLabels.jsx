import React, { useEffect, useRef, useState } from 'react';
import { QRCodeCanvas } from 'qrcode.react';

const labelFor = item => [item.name, item.brand].filter(Boolean).join(' · ');
const tag = key => 'TBF-FC1:' + key;

// Only an inventory identity goes on a label, never a price, count or profile.
// Treat scanned text as opaque data. It cannot change a count or open a URL.
export function matchStockTag(text, items) {
  return items.find(item => tag(item.key) === text) ?? null;
}

async function readTag(file) {
  if (file.size > 15_000_000) throw new Error('Подойдёт фото до 15 МБ.');
  const url = URL.createObjectURL(file);
  const image = new Image();
  try {
    image.src = url;
    await image.decode();
    const scale = Math.min(1, 1500 / Math.max(image.naturalWidth, image.naturalHeight));
    const canvas = document.createElement('canvas');
    const width = canvas.width = Math.round(image.naturalWidth * scale);
    const height = canvas.height = Math.round(image.naturalHeight * scale);
    const context = canvas.getContext('2d');
    context.drawImage(image, 0, 0, width, height);
    const { default: jsQR } = await import('jsqr');
    return jsQR(context.getImageData(0, 0, width, height).data, width, height, { inversionAttempts: 'dontInvert' })?.data;
  } finally {
    URL.revokeObjectURL(url);
  }
}

function LabelImage({ item }) {
  const ref = useRef(null);
  const [href, setHref] = useState('');
  const value = tag(item.key);
  const long = new TextEncoder().encode(value).length > 1200;
  useEffect(() => {
    if (!long && ref.current) setHref(ref.current.toDataURL('image/png'));
  }, [long, value]);
  if (long) return <p>Название слишком длинное для этикетки.</p>;
  return <div style={{ textAlign: 'center', marginTop: 10 }}>
    <QRCodeCanvas ref={ref} size={480} marginSize={4} level="M" value={value}
      style={{ display: 'block', width: 'min(210px, 100%)', height: 'auto', margin: 'auto' }} />
    <b>{labelFor(item)}</b>
    <div>{href && <a download={'QR-' + labelFor(item).replace(/[/\\]/g, '-') + '.png'} href={href}>Скачать QR в PNG</a>}</div>
  </div>;
}

export default function StockLabels({ items, onMeasure }) {
  const [result, setResult] = useState(null);
  const [selected, setSelected] = useState('');
  const selectedItem = items.find(row => row.key === selected) ?? items[0];
  const photo = useRef(null);
  const request = useRef(0);
  const scan = async event => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    const id = ++request.current;
    setResult({ loading: true });
    try {
      const code = await readTag(file);
      if (id === request.current) setResult(code ? { code } : { error: 'Код не виден. Снимите одну этикетку целиком при хорошем освещении.' });
    } catch {
      if (id === request.current) setResult({ error: file.size > 15_000_000 ? 'Подойдёт фото до 15 МБ.' : 'Не удалось прочитать фото. Попробуйте PNG или JPEG.' });
    }
  };
  const found = result?.code && matchStockTag(result.code, items);
  return <>
    <p>Сфотографируйте этикетку Food Cost. Фото останется на устройстве. После проверки названия внесите вес вручную.</p>
    <input ref={photo} type="file" hidden accept="image/*" onChange={scan} />
    <button className="sr-primary" onClick={() => photo.current.click()}>Снять или выбрать фото QR</button>
    {result?.loading && <p role="status">Ищем этикетку…</p>}
    {result?.error && <p role="alert">{result.error}</p>}
    {result?.code && !found && <p role="alert">Этикетка не совпадает с полкой этого заведения. Проверьте аромат и бренд.</p>}
    {found && <div className="sr-summary">
      <span>Сверьте с упаковкой</span><strong>{labelFor(found)}</strong>
      <button onClick={() => { setResult(null); onMeasure(found.key); }}>Верно, перейти к замеру</button>
      <button onClick={() => setResult(null)}>Отмена</button>
    </div>}
    <details className="sr-details">
      <summary>Создать этикетку для печати</summary>
      <p>В коде только название и бренд. Цены и остатки в него не попадут.</p>
      <label>Аромат
        <select value={selectedItem.key} onChange={e => setSelected(e.target.value)}
          style={{ width:'100%', minWidth:0, minHeight:44, fontSize:16 }}>
          {items.map(item => <option key={item.key} value={item.key}>{labelFor(item)}</option>)}
        </select>
      </label>
      <LabelImage item={selectedItem} key={selectedItem.key} />
    </details>
  </>;
}
