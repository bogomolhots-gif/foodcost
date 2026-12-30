import React, { useMemo, useRef, useState } from 'react';
import { readWholeCount } from './calc.js';
import { readSpreadsheet } from './invoice.js';
import { dateForPurchaseForm, supplierChanges } from './supplier-prices.js';
import { forecastStock, previewMenuSales, readMenuSales, reconcileMenu, varianceCsv } from './stock-review.js';
import './stock-review.css';

const Labels = React.lazy(() => import('./StockLabels.jsx').catch(() => ({
  default: () => <p role="alert">Не удалось загрузить QR. Перезапустите приложение при доступном интернете.</p>,
})));
const decimal = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 4 });
const number = value => decimal.format(value);
const signed = value => (value > 0 ? '+' : '') + number(value);
const dateText = value => value.split('-').reverse().join('.');
const productName = product => [product.name, product.brand].filter(Boolean).join(' · ');
const pages = [['variance', 'План и факт'], ['forecast', 'Когда заказать'], ['prices', 'История цен'], ['qr', 'QR-этикетки']];

function ProductList({ items, render }) {
  const [limit, setLimit] = useState(12);
  return <>
    <ul className="sr-products">{items.slice(0, limit).map(render)}</ul>
    {items.length > limit && <button onClick={() => setLimit(limit + 12)}>Показать ещё · {items.length - limit}</button>}
  </>;
}

function SalesFile({ menu, onSales }) {
  const [file, setFile] = useState(null);
  const input = useRef(null);
  const request = useRef(0);
  const preview = useMemo(() => file?.table && previewMenuSales(menu, file.table), [menu, file]);
  const read = async event => {
    const source = event.target.files?.[0];
    event.target.value = '';
    if (!source) return;
    const id = ++request.current;
    if (source.size > 5_000_000) return setFile({ error: 'Подойдёт файл до 5 МБ.' });
    setFile({ loading: true });
    try {
      const table = await readSpreadsheet(await source.arrayBuffer(), source.name);
      if (id === request.current) setFile({ table });
    } catch {
      if (id === request.current) setFile({ error: 'Не удалось прочитать файл. Сохраните таблицу в CSV или Excel.' });
    }
  };
  return <details className="sr-details">
    <summary>Загрузить продажи из кассы</summary>
    <p>Выгрузите из 1С или iiko первый лист с колонками «Рецепт» и «Продано». Названия должны совпадать с меню. Повторы сложим.</p>
    <input type="file" hidden ref={input} accept=".csv,.xls,.xlsx" onChange={read} />
    <button onClick={() => input.current.click()}>Выбрать Excel или CSV</button>
    {file?.loading && <p role="status">Читаем таблицу…</p>}
    {(file?.error || preview?.error) && <p role="alert">{file.error || preview.error}</p>}
    {preview?.sales && <div>
      <p>Проверьте продажи · {number(preview.total)} шт. Будут заменены количества всех рецептов, пропущенные обнулятся. Итог кассы сохранится.</p>
      <ul className="sr-products">{menu.map(recipe => <li key={recipe.id}>{recipe.name}
        <b>{Object.hasOwn(preview.sales, recipe.id) ? preview.sales[recipe.id] : '0'} шт.</b></li>)}</ul>
      <button className="sr-primary" onClick={() => { onSales(preview.sales); setFile(null); }}>Применить продажи</button>
      <button onClick={() => setFile(null)}>Отменить импорт</button>
    </div>}
  </details>;
}

function Variance({ station, shelf, menu, onSales, onTill, onMeasure, onMenu }) {
  const sales = readMenuSales(menu, station.menuSales);
  const result = reconcileMenu(menu, sales, station.factHookahs, shelf, station.arrivals);
  if (!menu.length) return <>
    <p>Сохраните рецепты в меню на шаге «3 Расчёт». После ввода продаж сравним расход каждого аромата с нормой.</p>
    <button onClick={onMenu}>К расчёту чаши</button>
  </>;
  return <>
    <p>Введите количество проданных чаш по каждому рецепту за период. Пустое поле означает 0.</p>
    <SalesFile menu={menu} onSales={onSales} />
    {menu.map(item => {
      const value = Object.hasOwn(sales, item.id) ? sales[item.id] : '';
      return <label key={item.id}>{item.name}
        <input aria-label={'Продано · ' + item.name} inputMode="numeric" placeholder="0" value={value}
          aria-invalid={readWholeCount(value) === null} onChange={e => onSales({ ...sales, [item.id]: e.target.value })} />
      </label>;
    })}
    <label>Итого по кассе, шт.
      <input inputMode="numeric" placeholder="0" value={station.factHookahs}
        aria-invalid={readWholeCount(station.factHookahs) === null} onChange={e => onTill(e.target.value)} />
    </label>
    {result.error ? <p role="status">{result.error}</p> : <>
      {result.pending.length ? <div className="sr-summary">
        <b>Не хватает замеров · {result.pending.length}</b>
        <button onClick={() => onMeasure(result.pending[0].key)}>Проверить · {productName(result.pending[0])}</button>
      </div> : <div className="sr-summary">
        <span>Сверх рецептов за период</span>
        <strong>{number(result.overG)} г · {result.overRub === null ? 'не хватает цен' : number(result.overRub) + ' ₽'}</strong>
        <small>Ниже нормы · {number(result.underG)} г. Эти граммы не вычитаем из превышений.</small>
      </div>}
      {result.rows.length > 0 && <>
        <p>Факт по замерам минус норма по рецептам. Разница может включать списания и другие расходы. Оценка по средней цене с учётом начального остатка.</p>
        <ProductList items={result.rows} render={({ product, plan, delta, rubles }) =>
          <li key={product.key}>
            <span>{productName(product)}<small>План {number(plan)} г · факт {number(product.used)} г</small></span>
            <b className={delta > 0 ? 'sr-high' : ''}>{signed(delta)} г
              <small>{rubles === null ? 'Нет цены' : signed(rubles) + ' ₽'}</small>
            </b>
          </li>} />
      </>}
      {!result.pending.length && <a download="foodcost-сверка.csv"
        href={'data:text/csv;charset=utf-8,' + encodeURIComponent(varianceCsv(result))}>Скачать сверку CSV</a>}
    </>}
  </>;
}

function Forecast({ shelf, date, delivery, onDate, onDelivery }) {
  const forecast = forecastStock(shelf, date, delivery);
  return <>
    <p>Остаток на начало выбранного дня делим на средний расход за период. Проверьте дату замера и укажите срок поставки.</p>
    <label>Дата замера<input type="date" value={date} onChange={e => onDate(e.target.value)} /></label>
    <label>Доставка, дней<input inputMode="numeric" value={delivery} onChange={e => onDelivery(e.target.value)} /></label>
    {forecast.error ? <p role="status">{forecast.error}</p> : <>
      <div className="sr-summary">
        <span>Заказать к дате замера или раньше</span>
        <strong>{forecast.rows.filter(row => row.due).length} из {forecast.rows.length} с прогнозом</strong>
        {(forecast.unchecked > 0 || forecast.idle > 0 || forecast.distant > 0) && <small>
          Нет точного замера · {forecast.unchecked}. Без расхода · {forecast.idle}.
          {forecast.distant > 0 && ' За пределами календаря · ' + forecast.distant + '.'}
        </small>}
      </div>
      <ProductList items={forecast.rows} render={({ product, days, empty, due, reorder }) =>
        <li key={product.key}>
          <span>{productName(product)}<small>{number(product.endG)} г · {number(product.perDay)} г/день</small>
            <small>Закончится ≈ {dateText(empty)}</small></span>
          <b className={due ? 'sr-high' : ''}>{days === 0 ? 'Менее дня' : days + ' дн.'}
            <small>{due ? 'Пора заказать' : 'Заказ до ' + dateText(reorder)}</small></b>
        </li>} />
    </>}
  </>;
}

function PriceChanges({ station }) {
  const changes = useMemo(() => supplierChanges(station.supplierPrices, station.arrivals, station.invoices ?? []),
    [station.supplierPrices, station.arrivals, station.invoices]);
  return <>
    <p>Сравниваем две последние даты у одного поставщика для одинаковой фасовки. Учитываем платные приходы и последнюю цену из прошлого периода.</p>
    {!changes.length && <p>Нет изменений для сравнения. Укажите поставщика и дату при добавлении прихода.</p>}
    <ProductList items={changes} render={row =>
      <li key={JSON.stringify([row.key, row.supplier, row.packG])}>
        <span>{productName(row)}
          <small>{row.supplier} · {row.packG ? number(row.packG) + ' г' : 'без фасовки'}</small>
          <small>{dateText(row.previousDate)} → {dateText(row.date)}</small>
          <small>{number(row.previous)} → {number(row.current)} ₽ за 100 г</small>
        </span>
        <b className={row.difference > 0 ? 'sr-high' : ''}>{signed(row.percent)}%<small>{signed(row.difference)} ₽</small></b>
      </li>} />
  </>;
}

export default function StockReview(props) {
  const [screen, setScreen] = useState('');
  const [date, setDate] = useState(() => dateForPurchaseForm());
  const [delivery, setDelivery] = useState('1');
  return <div className="stock-review">
    <div className="sr-options">
      {pages.map(([id, title]) => <button key={id} aria-expanded={screen === id}
        onClick={() => setScreen(screen === id ? '' : id)}>{title}</button>)}
    </div>
    {screen === 'variance' && <Variance {...props} />}
    {screen === 'forecast' && <Forecast shelf={props.shelf} date={date} delivery={delivery} onDate={setDate} onDelivery={setDelivery} />}
    {screen === 'prices' && <PriceChanges station={props.station} />}
    {screen === 'qr' && <React.Suspense fallback={<p role="status">Открываем этикетки…</p>}>
      <Labels items={props.shelf.rows} onMeasure={props.onMeasure} />
    </React.Suspense>}
  </div>;
}
