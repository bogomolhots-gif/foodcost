import React, { useMemo, useRef, useState } from 'react';
import { basketCsv, basketLineKey, basketOptions, compareBaskets, supplierId, validSupplierConditions } from './supplier-baskets.js';
import { mixedCatalog, mixedBasket, offerKey, lotTerms } from './mixed-basket.js';
import MixedBasket, { Vendor, Lot } from './MixedBasket.jsx';
import './supplier-baskets.css';

const decimal = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 2 });
const quantity = value => decimal.format(value);
const money = cents => quantity(cents / 100) + ' ₽';
const weight = value => quantity(value) + ' г';
const title = item => [item.name, item.brand].filter(Boolean).join(' · ');
const page = 8;

function description(row, count) {
  if (row.status === 'range') return 'Проверьте суммы и вес';
  if (row.status === 'partial') return 'С ценой и фасовкой · ' + row.count + ' из ' + count;
  if (row.status === 'minimum') return 'До минимума не хватает ' + money(row.gapCents);
  if (row.status === 'terms') return row.terms.errors.length ? 'Проверьте условия' : 'Укажите доставку и минимум';
  return 'Товары ' + money(row.goodsCents) + ' · доставка ' + money(row.deliveryCents);
}

function Ranking({ comparison, count, onOpen, onMixed }) {
  const [limit, setLimit] = useState(page);
  const { rows, ready, differenceCents } = comparison;
  return <>
    <div className="sb-total">
      <span>Полный расчёт · {ready} из {rows.length}</span>
      {ready > 0 && <strong>{money(rows[0].totalCents)}</strong>}
      {differenceCents === 0 ? <span>Одинаковый итог у нескольких поставщиков.</span>
        : ready > 1 ? <span>{rows[0].name} · на {money(differenceCents)} дешевле следующего варианта</span>
        : ready === 1 ? <span>{rows[0].name} · пока единственный вариант</span>
        : <span>Откройте поставщика и задайте условия.</span>}
    </div>
    <p>По выбранным фасовкам и последним закупкам. Уточните цены и наличие перед заказом.</p>
    <button className="mb-launch" type="button" onClick={onMixed}>Сочетать фасовки и поставщиков</button>
    {rows.slice(0, limit).map(row => <button key={row.id} type="button" className="sb-link"
      aria-label={'Условия поставщика «' + row.name + '»'} onClick={() => onOpen(row.id)}>
      <span className="sb-label">{row.name}
        {row.totalCents !== null && <b>{money(row.totalCents)}</b>}</span>
      <small>{description(row, count)}</small>
      {row.suggestion && <small className="ok">Есть вариант другой фасовки · {money(row.suggestion.totalCents)}</small>}
    </button>)}
    {rows.length > limit && <button type="button" onClick={() => setLimit(limit + page)}>
      Ещё поставщики · {Math.min(page, rows.length - limit)}
    </button>}
  </>;
}

function Conditions({ row, onChange, temporary = false }) {
  const labels = [['delivery', 'Доставка, ₽'], ['minimum', 'Минимум товаров, ₽'], ['freeFrom', 'Бесплатно от, ₽']];
  const { input, terms } = row;
  return <div className="sb-terms">
    {labels.map(([key, label]) => <label key={key}>{label}
      <input inputMode="decimal" value={input[key]} maxLength={24} autoComplete="off"
        aria-label={temporary ? label + ' · ' + row.name : undefined}
        placeholder={key === 'freeFrom' ? 'Нет порога' : 'Укажите'}
        aria-invalid={terms.errors.includes(key)}
        onChange={event => onChange(row.id, { ...input, [key]: event.target.value })} />
    </label>)}
    {terms.errors.length > 0 && <p className="warn" role="alert">Укажите сумму от нуля с точностью до копейки.
      Порог бесплатной доставки должен быть больше нуля. Если его нет, оставьте поле пустым.</p>}
    <p>Введите 0, если доставка бесплатная или нет минимума.
      {temporary ? ' Изменения только для подбора.' : ' Условия сохраняются для этого заведения.'}</p>
    {!input.delivery && !input.minimum && !input.freeFrom && <button type="button"
      aria-label={temporary ? 'Без доставки и минимума · ' + row.name : undefined}
      onClick={() => onChange(row.id, { delivery: '0', minimum: '0', freeFrom: '' })}>
      Доставка 0 ₽, без минимума
    </button>}
  </div>;
}

// Pass the already loaded pack solver and controls into the deferred shift
// screen. That module must never import the station entry or boot it again.
export const shiftPricing = { mixedCatalog, mixedBasket, offerKey, lotTerms, supplierId, validSupplierConditions, Vendor, Lot, Conditions };

function Item({ item, line, onChoose }) {
  const chosen = line?.selected;
  return <li>
    <div className="sb-label"><b>{title(item)}</b>{chosen && <b>{money(chosen.costCents)}</b>}</div>
    <small>Нужно {weight(item.grams)}{chosen && <> · в пачках {weight(chosen.grams)}</>}</small>
    {!chosen ? <small className="warn">{line?.reason ?? 'Нет цены поставщика'}</small> : <>
      {line.choices.length === 1 ? <span>{chosen.packs} × {weight(chosen.packG)}</span>
        : <div className="sb-size">
          <select aria-label={'Фасовка · ' + title(item)} value={chosen.packG}
            onChange={event => onChoose(item.key, Number(event.target.value))}>
            {line.choices.map(option => <option key={option.packG} value={option.packG}>
              {option.packs} × {weight(option.packG)} · {money(option.costCents)}
            </option>)}
          </select>
        </div>}
      <small>Цена закупки от {chosen.date.split('-').reverse().join('.')}</small>
    </>}
  </li>;
}

function Offer({ row, basket, days, onChange, onChoose, onReset, onBack }) {
  const [limit, setLimit] = useState(page);
  const { suggestion } = row;
  const chosenByHand = [...row.lines.values()].some(line => line.selected !== line.choices[0]);
  // Surface gaps first even when the missing flavour is on a later page.
  const items = row.status === 'partial' ? [...basket.items].sort((a, b) =>
    Number(!!row.lines.get(a.key)?.selected) - Number(!!row.lines.get(b.key)?.selected)) : basket.items;
  return <>
    <button type="button" onClick={onBack}>‹ К сравнению поставщиков</button>
    <strong className="sb-title">{row.name}</strong>
    {row.status !== 'partial' && row.status !== 'range' && <Conditions row={row} onChange={onChange} />}
    <div className="sb-total" aria-live="polite">
      {row.status === 'ready' ? <>
        <span>Весь заказ с доставкой</span><strong>{money(row.totalCents)}</strong>
        <span>{description(row, basket.items.length)}</span>
        {row.freeGapCents !== null && <small>До бесплатной доставки ещё {money(row.freeGapCents)}</small>}
        {row.deliveryCents === 0 && row.terms.delivery > 0 && <small>Достигнут порог бесплатной доставки.</small>}
      </> : <>
        <b>{description(row, basket.items.length)}</b>
        {row.count > 0 && row.goodsCents != null && <span>
          {row.status === 'partial' ? 'Часть товаров' : 'Товары'} · {money(row.goodsCents)}
        </span>}
        {row.status === 'partial' && <small>Неполный комплект исключён из сравнения сумм.</small>}
      </>}
      {row.packedG != null && <small>В пачках {weight(row.packedG)} · сверх плана {weight(row.surplusG)}</small>}
    </div>
    {suggestion && <div className="sb-suggestion">
      <b>Если сменить одну фасовку</b>
      <p>{title(suggestion.item)} · {suggestion.choice.packs} × {weight(suggestion.choice.packG)}.
        Итог с доставкой {money(suggestion.totalCents)}.
        {row.totalCents !== null && <> На {money(row.totalCents - suggestion.totalCents)} меньше.</>}</p>
      <button type="button" onClick={() => onChoose(suggestion.item.key, suggestion.choice.packG)}>Выбрать эту фасовку</button>
    </div>}
    <p>По умолчанию берём одну фасовку на аромат с наименьшей суммой за целые пачки.
      Доставку добавляем один раз после проверки минимума по товарам.</p>
    {chosenByHand && <button type="button" onClick={onReset}>Вернуть исходные фасовки</button>}
    <ul>{items.slice(0, limit).map(item =>
      <Item key={item.key} item={item} line={row.lines.get(item.key)} onChoose={onChoose} />)}</ul>
    {items.length > limit && <button type="button" onClick={() => setLimit(limit + page)}>
      Ещё позиции · {Math.min(page, items.length - limit)}
    </button>}
    {row.status === 'ready' && <a download="foodcost-расчёт-поставщика.csv"
      href={'data:text/csv;charset=utf-8,' + encodeURIComponent(basketCsv(row, days).replace(/[\uD800-\uDFFF]/gu, '\uFFFD'))}>
      Скачать расчёт поставщика CSV
    </a>}
    <p>Выбор фасовки действует до выхода с этой вкладки. Цены и приход остаются прежними.</p>
  </>;
}

export default function SupplierBaskets({ prices, plan, days, conditions, onChange, onReview }) {
  const [open, setOpen] = useState(false);
  const [selected, setSelected] = useState(null);
  const [mixing, setMixing] = useState(false);
  const [choices, setChoices] = useState(new Map());
  const head = useRef(null);
  const basket = useMemo(() => !open ? null : days === null
    ? { issue: 'Проверьте период и запас в днях.' } : basketOptions(plan, prices), [open, days, plan, prices]);
  const comparison = useMemo(() => basket && compareBaskets(basket, conditions, choices), [basket, conditions, choices]);
  const active = comparison?.rows.find(row => row.id === selected);
  const show = (id, mixed = false) => {
    setMixing(mixed);
    setSelected(id);
    head.current?.focus({ preventScroll: true });
    head.current?.scrollIntoView?.({ block: 'start' });
  };
  const reset = () => {
    const updated = new Map(choices);
    for (const key of active.lines.keys()) updated.delete(basketLineKey(active.id, key));
    setChoices(updated);
  };
  return <details className="supplier-baskets" onToggle={event => setOpen(event.currentTarget.open)}>
    <summary ref={head}>Сравнить заказ с доставкой</summary>
    {basket && (basket.issue ? <>
      <p>{basket.issue}</p>
      {basket.review && <button type="button" onClick={onReview}>Проверить замеры для сравнения</button>}
    </> : <>
      <small>План на {quantity(days)} дн. · {basket.items.length} поз. · {weight(basket.requiredG)}</small>
      {mixing ? <MixedBasket key={JSON.stringify([days, basket.items.map(item => [item.key, item.grams])])}
        basket={basket} suppliers={comparison.rows} prices={prices} days={days} Conditions={Conditions}
        onBack={() => show(null)}/> : active ? <Offer key={active.id} basket={basket} row={active} days={days} onChange={onChange}
        onChoose={(key, packG) => setChoices(new Map(choices).set(basketLineKey(active.id, key), packG))}
        onReset={reset} onBack={() => show(null)} />
        : <Ranking comparison={comparison} count={basket.items.length} onOpen={show} onMixed={() => show(null, true)} />}
    </>)}
  </details>;
}
