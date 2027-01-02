import React, { useEffect, useMemo, useRef, useState } from 'react';
import { deliveryTerms } from './supplier-baskets.js';
import { lotTerms, mixedBasket, mixedCatalog, mixedCsv } from './mixed-basket.js';
import './mixed-basket.css';

const decimal = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 2 });
const grams = ticks => decimal.format(ticks / 100) + '\u00a0г';
const money = cents => decimal.format(cents / 100) + '\u00a0₽';
const title = item => [item.name, item.brand].filter(Boolean).join(' · ');
const caption = option => option.groups.map(group => group.name).join(' + ');
const date = offer => offer.date.split('-').reverse().join('.');
const page = 5;

export function Vendor({ first, choices, current, onPick, inputs, update, Conditions }) {
  const row = choices.find(item => item.id === current);
  const input = inputs.get(current);
  const terms = row && deliveryTerms(input);
  const label = first ? 'Первый поставщик' : 'Второй поставщик';
  return <div className="mb-vendor">
    <small>{label}</small>
    <div className="sb-size">
      <select aria-label={label} value={current} onChange={event => onPick(event.target.value)}>
        {!first && <option value="">Только первый</option>}
        {choices.map(option => <option key={option.id} value={option.id}>{option.name}</option>)}
      </select>
    </div>
    {row && <details key={row.id}>
      <summary>{terms.ready ? <>Доставка {money(terms.delivery)} · минимум {money(terms.minimum)}
        {!!terms.freeFrom && <> · бесплатно от {money(terms.freeFrom)}</>}</> : 'Задать доставку и минимум'}</summary>
      <Conditions row={{ id: row.id, name: row.name, input, terms }} temporary onChange={update}/>
    </details>}
  </div>;
}

export function Lot({ item, offer, supplier, value, onChange, source }) {
  const { invalidMax, invalidStep } = lotTerms(value);
  const suffix = [supplier.name, title(item), grams(offer.weight)].join(' · ');
  return <div className="mb-lot">
    <div className="sb-label"><b>{supplier.name}</b><b>{grams(offer.weight)}</b></div>
    <small>{source && source + ' · '}{date(offer)} · {offer.paidPacks} пач. за {money(offer.paidCents)}</small>
    <div className="mb-fields">
      {[['max', 'Есть, пач.', 'Неизвестно', invalidMax], ['step', 'Партия, пач.', '1', invalidStep]]
        .map(([key, name, placeholder, invalid]) => <label key={key}>{name}
          <input inputMode="numeric" autoComplete="off" maxLength={7} placeholder={placeholder}
            aria-label={name + ' · ' + suffix} aria-invalid={invalid} value={value[key] ?? ''}
            onChange={event => onChange(offer.key, { ...value, [key]: event.target.value })}/>
        </label>)}
    </div>
    {(invalidMax || invalidStep) && <small className="warn">Укажите целые пачки. Наличие от нуля, партия от одной.</small>}
  </div>;
}

function Limits({ catalog, limits, update, clear }) {
  const [query, setQuery] = useState('');
  const [limit, setLimit] = useState(page);
  const norm = text => text.trim().toLowerCase().replace(/ё/g, 'е');
  const term = norm(query);
  const rows = term ? catalog.items.filter(item => norm(title(item)).includes(term)) : catalog.items;
  return <details className="mb-limits">
    <summary>Наличие и партии{limits.size > 0 && ' · задано ' + limits.size}</summary>
    <p>Пустое наличие оставляет количество без ограничений. Введите 0, если пачек нет. Партия 3 означает покупку по 3, 6, 9 пачек.</p>
    <input className="mb-search" type="search" aria-label="Поиск по фасовкам" placeholder="Аромат или бренд"
      value={query} onChange={event => { setQuery(event.target.value); setLimit(page); }}/>
    {!rows.length && <small>Нет совпадений. Измените поиск.</small>}
    {rows.slice(0, limit).map(item => <div key={item.key} className="mb-product">
      <div className="sb-label"><b>{title(item)}</b><span>Нужно {grams(item.required)}</span></div>
      {!item.offers.length && <small className="warn">Нет цены с подходящей фасовкой.</small>}
      {item.offers.map(offer => <Lot key={offer.key} offer={offer} item={item} supplier={catalog.suppliers[offer.index]}
        value={limits.get(offer.key) ?? {}} onChange={update}/>)}
    </div>)}
    {rows.length > limit && <button type="button" onClick={() => setLimit(limit + page)}>
      Показать ещё · {Math.min(page, rows.length - limit)}</button>}
    {limits.size > 0 && <button type="button" onClick={clear}>Сбросить наличие и партии</button>}
  </details>;
}

function Order({ option, days }) {
  const [limit, setLimit] = useState(page);
  const csv = useMemo(() => encodeURIComponent(mixedCsv(option, days)
    .replace(/[\uD800-\uDFFF]/gu, '\uFFFD')), [option, days]);
  return <>
    <div className="sb-total">
      <b>{caption(option)}</b>
      <strong>{money(option.total)}</strong>
      <span>Товары {money(option.goods)} · доставка {money(option.fees)}</span>
      <small>{option.packs} пач. · {grams(option.weight)} · сверх плана {grams(option.weight - option.required)}</small>
      {!!option.unverified && <small className="warn">Строк без данных о наличии · {option.unverified}. Уточните перед заказом.</small>}
    </div>
    {option.groups.map(group => <div className="mb-group" key={group.index}>
      <div className="sb-label"><b>{group.name}</b><b>{money(group.goods + group.delivery)}</b></div>
      <small>Товары {money(group.goods)} + доставка {money(group.delivery)}</small>
      {group.condition.delivery > 0 && !group.delivery && <small className="ok">Достигнут порог бесплатной доставки.</small>}
    </div>)}
    <a className="mb-csv" href={'data:text/csv;charset=utf-8,' + csv}
      download="foodcost-подбор-фасовок.csv">Скачать подбор CSV</a>
    {option.items.slice(0, limit).map(({ item, lines, weight }) => <div key={item.key} className="mb-product">
      <b>{title(item)}</b>
      <small>Нужно {grams(item.required)} · в пачках {grams(weight)}</small>
      {lines.map(({ offer, count, cents }) => <div key={offer.key} className="mb-pack">
        <span>{option.groups.find(group => group.index === offer.index).name}</span>
        <div className="sb-label"><b>{count} × {grams(offer.weight)}</b><b>{money(cents)}</b></div>
        <small>Цена от {date(offer)} · партия {offer.batch} пач.</small>
        <small>{offer.count === null ? 'Наличие не указано' : 'Доступно по вводу · ' + offer.count + ' пач.'}</small>
      </div>)}
    </div>)}
    {option.items.length > limit && <button type="button" onClick={() => setLimit(limit + page)}>
      Ещё в подборе · {Math.min(page, option.items.length - limit)}</button>}
  </>;
}

function Results({ result, catalog, days }) {
  const [selected, setSelected] = useState(0);
  const [limit, setLimit] = useState(page);
  const root = useRef(null);
  useEffect(() => {
    root.current?.focus({ preventScroll: true });
    root.current?.scrollIntoView?.({ block: 'start' });
  }, [result]);
  const { issue, gaps, options, blocked } = result;
  const item = result.key && catalog.items.find(row => row.key === result.key);
  const choice = options?.[selected];
  return <div ref={root} tabIndex={-1} role="group" aria-label="Подбор с доставкой" className="mb-results">
    {issue && <p role="alert" className="warn">{item && title(item) + '. '}{issue}</p>}
    {gaps && <>
      <p className="warn" role="status">Не хватает позиций · {gaps.length}. Неполный комплект не сравниваем.</p>
      {gaps.slice(0, limit).map(({ item, missing }) => <div key={item.key} className="mb-group">
        <div className="sb-label"><b>{title(item)}</b><b>Не хватает {grams(missing)}</b></div>
        <small>{!item.offers.length ? 'Нет цены с подтверждённой фасовкой.'
          : 'Нужно ' + grams(item.required) + ' · проверьте наличие и размер партии.'}</small>
      </div>)}
      {gaps.length > limit && <button type="button" onClick={() => setLimit(limit + page)}>
        Ещё пропуски · {Math.min(page, gaps.length - limit)}</button>}
    </>}
    {choice && <>
      {options.length > 1 ? <>
        <small>Лучший полный комплект для каждого сочетания поставщиков</small>
        {options.map((option, index) => <button type="button" className="mb-choice" key={option.mask}
          aria-label={caption(option) + ' · ' + money(option.total)}
          aria-pressed={selected === index} onClick={() => setSelected(index)}>
          <span className="sb-label"><span>{caption(option)}</span><b>{money(option.total)}</b></span>
        </button>)}
        <small>{options[0].total === options[1].total ? 'Есть варианты с равной суммой.'
          : 'Первый дешевле следующего на ' + money(options[1].total - options[0].total) + '.'}</small>
      </> : <small>Условия проходят у одного сочетания поставщиков.</small>}
      <Order key={choice.mask} option={choice} days={days}/>
    </>}
    {blocked?.length > 0 && <>
      <p className="warn">Не проходят по минимуму товаров</p>
      {blocked.map(row => <small key={row.groups.map(group => group.index).join(',')}>{caption(row)} · не хватает {money(row.gap)}
        {row.groups.length > 1 && ' (' + row.groups.filter(group => group.missing)
          .map(group => group.name + ' ' + money(group.missing)).join(', ') + ')'}</small>)}
    </>}
  </div>;
}

export default function MixedBasket({ basket, prices, suppliers, days, onBack, Conditions }) {
  const [ids, setIds] = useState(() => suppliers.slice(0, 2).map(row => row.id));
  const [inputs, setInputs] = useState(() => new Map(suppliers.map(row => [row.id, row.input])));
  const [limits, setLimits] = useState(new Map());
  const [strict, setStrict] = useState(false);
  const [result, setResult] = useState(null);
  const catalog = useMemo(() => mixedCatalog(basket, prices, ids), [basket, prices, ids]);
  const choose = next => { setIds(next); setResult(null); };
  const change = (id, value) => { setInputs(new Map(inputs).set(id, value)); setResult(null); };
  const update = (key, value) => {
    const next = new Map(limits);
    if (value.max || value.step) next.set(key, value);
    else next.delete(key);
    setLimits(next);
    setResult(null);
  };
  return <div className="mb-form">
    <button type="button" onClick={onBack}>‹ К сравнению поставщиков</button>
    <strong className="sb-title">Подбор целыми партиями</strong>
    <p>Подберём разные фасовки для одного аромата у одного или двух поставщиков. Возьмём цены прошлых закупок. Проверьте цену и наличие.</p>
    <Vendor first choices={suppliers} current={ids[0]} inputs={inputs} Conditions={Conditions} update={change}
      onPick={id => choose(ids.length === 2 ? [id, ids[1] === id ? ids[0] : ids[1]] : [id])}/>
    {suppliers.length > 1 && <Vendor choices={suppliers.filter(row => row.id !== ids[0])} current={ids[1] ?? ''}
      inputs={inputs} Conditions={Conditions} update={change} onPick={id => choose(id ? [ids[0], id] : [ids[0]])}/>}
    {catalog.issue ? <p className="warn">{catalog.issue}</p> : <>
      {catalog.ignored > 0 && <p>Без точной цены или фасовки · {catalog.ignored}. Эти строки пропущены.</p>}
      <Limits catalog={catalog} limits={limits} update={update} clear={() => { setLimits(new Map()); setResult(null); }}/>
      <label className="mb-strict"><input type="checkbox" checked={strict} onChange={event => {
        setStrict(event.target.checked); setResult(null);
      }}/>Только с указанным наличием</label>
      <button type="button" className="mb-run" onClick={() => setResult({
        catalog, calculation: mixedBasket(catalog, inputs, limits, strict),
      })}>Рассчитать варианты</button>
      {result?.catalog === catalog && <Results result={result.calculation} days={days} catalog={catalog}/>}
    </>}
    <details className="mb-help">
      <summary>Как подбираем пачки</summary>
      <p>Используем потребность за вычетом остатка с точностью до 0,01 г. Пачки и партии не делим. Целую лишнюю партию ради скидки или минимума не добавляем.</p>
      <p>Сумму по каждой фасовке округляем один раз после умножения. Минимум и порог проверяем по товарам каждого поставщика. Его доставку прибавляем один раз.</p>
      <p>Сравниваем полные комплекты. При равной сумме выбираем меньший излишек. Без указанного наличия лимита нет, пока не включён строгий отбор.</p>
    </details>
    <p>Правки действуют до выхода из подбора. Заказ не отправляется. Остатки, цены и тарифы заведения не меняются.</p>
  </div>;
}
