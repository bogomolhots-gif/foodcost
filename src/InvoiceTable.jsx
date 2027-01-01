import React, { useState } from 'react';
import { chooseTableHeader } from './invoice-table.js';
import './invoice-table.css';

const cell = value => String(value ?? '').trim();

export default function InvoiceTable({ draft, change }) {
  const { grid, file, headerRow, headers } = draft;
  const [sample, setSample] = useState(String(headerRow + 2));
  const [expanded, setExpanded] = useState(false);
  const index = Number(sample) - 1;
  const row = Number.isInteger(index) && grid[index];
  const options = Array.from({ length: Math.min(60, grid.length - 1) }, (_, i) => i);
  if (headerRow >= options.length) options.push(headerRow);
  const choose = next => {
    const mapped = chooseTableHeader(grid, file, next);
    setSample(String(next + 2));
    change({ ...mapped, supplier: draft.supplier, purchaseDate: draft.purchaseDate });
  };
  return <div className="invoice-table">
    <label>Строка заголовка
      <select value={headerRow} onChange={event => choose(Number(event.target.value))}>
        <option value="-1">Без заголовка</option>
        {options.map(i => <option key={i} value={i}>
          {i + 1} · {grid[i].map(cell).filter(Boolean).join(' · ').slice(0, 100)}
        </option>)}
      </select>
    </label>
    <p>{headerRow < 0 ? 'Проверьте, где начинаются товары. Сейчас учтены все строки.' :
      'Данные со строки ' + (headerRow + 2) + '. При смене заголовка колонки подберём заново.'}</p>
    <details onToggle={event => setExpanded(event.currentTarget.open)}>
      <summary>Посмотреть строки файла</summary>
      {expanded && <>
        <p>Первый лист. Считаем непустые строки, начиная с 1.</p>
        <label>Строка из {grid.length}
          <input type="number" min="1" max={grid.length} inputMode="numeric" value={sample}
            onChange={event => setSample(event.target.value)} />
        </label>
        {row ? <>
          <dl>{headers.map((title, i) => <div key={i}><dt>{i + 1} · {title}</dt><dd>{cell(row[i]) || 'Пусто'}</dd></div>)}</dl>
          {index < grid.length - 1 && <button type="button" onClick={() => choose(index)}>Это заголовок</button>}
        </> : <p>Такой строки нет.</p>}
      </>}
    </details>
  </div>;
}
