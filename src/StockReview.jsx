import React, { useMemo, useRef, useState } from 'react';
import { readWholeCount } from './calc.js';
import { menuNameKey } from './menu.js';
import { readDraftTable } from './draft-table.js';
import { SheetPicker } from './InvoiceTable.jsx';
import { salesColumns, salesPoints } from './sales-table.js';
import { dateForPurchaseForm, supplierChanges } from './supplier-prices.js';
import { forecastStock, menuSalesTemplate, previewMenuSales, readMenuSales, reconcileMenu, varianceCsv } from './stock-review.js';
import './stock-review.css';

const Labels = React.lazy(() => import('./StockLabels.jsx').catch(() => ({
  default: () => <p role="alert">Не удалось загрузить QR. Перезапустите приложение при доступном интернете.</p>,
})));
const decimal = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 4 });
const number = value => decimal.format(value);
const plurality = new Intl.PluralRules('ru');
const rowsText = value => number(value) + ' ' + ({ one: 'строка', few: 'строки' }[plurality.select(value)] || 'строк');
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

const SALES_PAGE = 12;

// Only the visible choices are mounted. Decisions stay with the imported file,
// so hiding a line or changing pages never changes the till reconciliation.
function SalesPositions({ manual, exact, render }) {
  const [query, setQuery] = useState('');
  const [unresolved, setUnresolved] = useState(false);
  const [offset, setOffset] = useState(0);
  const head = useRef(null);
  const term = menuNameKey(query);
  const pending = manual.filter(group => group.recipeId === undefined);
  const pool = unresolved ? pending : manual.concat(exact);
  const rows = term ? pool.filter(group => menuNameKey(group.title + ' ' + group.code).includes(term)) : pool;
  const last = Math.max(0, Math.ceil(rows.length / SALES_PAGE) - 1) * SALES_PAGE;
  const start = Math.min(offset, last);
  const page = rows.slice(start, start + SALES_PAGE);
  const move = next => {
    setOffset(next);
    head.current?.scrollIntoView?.({ block: 'start' });
  };
  const filter = value => { setUnresolved(value); setOffset(0); };
  return <div className="sr-find" ref={head}>
    <input type="search" aria-label="Найти в выгрузке" placeholder="Найти в выгрузке" autoComplete="off"
      value={query} onChange={event => { setQuery(event.target.value); setOffset(0); }} />
    <div className="sr-options" role="group" aria-label="Отбор позиций">
      <button type="button" aria-pressed={!unresolved} onClick={() => filter(false)}>
        Все · {number(manual.length + exact.length)}
      </button>
      <button type="button" aria-pressed={unresolved} onClick={() => filter(true)}>
        Без выбора · {number(pending.length)}
      </button>
    </div>
    {!page.length ? <>
      <p role="status">{unresolved && !pending.length ? 'Все позиции разобраны' : 'Ничего не найдено'}</p>
      <button type="button" onClick={() => { setQuery(''); filter(false); }}>Сбросить фильтры</button>
    </> : <>
      <div className="sr-pager">
        {last > 0 && <button type="button" disabled={!start} onClick={() => move(start-SALES_PAGE)}>Назад</button>}
        <small role="status">{number(start+1)}–{number(start+page.length)} из {number(rows.length)}</small>
        {last > 0 && <button type="button" disabled={start === last} onClick={() => move(start+SALES_PAGE)}>Далее</button>}
      </div>
      <ul className="sr-products">{page.map(render)}</ul>
      {start < last && <button type="button" onClick={() => move(start+SALES_PAGE)}>
        Следующие позиции · {number(Math.min(SALES_PAGE, rows.length-start-SALES_PAGE))}
      </button>}
    </>}
  </div>;
}

function SalesPreview({ menu, station, file, preview, patch, apply }) {
  const [showExact, setShowExact] = useState(false);
  const manual = preview.groups.filter(group => !group.exact);
  const exact = preview.groups.filter(group => group.exact);
  const position = group => <li key={group.key} className="sr-choice">
    <label>
      <span>{group.title}{group.code && <small>Код · {group.code}</small>}</span>
      <b>{number(group.count)} шт.</b>
      {group.rowCount > 1 && <small>В файле {rowsText(group.rowCount)}</small>}
      <select aria-label={'Рецепт для «' + group.title + '»' + (group.code ? ' · ' + group.code : '')}
        value={group.recipeId === null ? ':skip' : group.recipeId ?? ''}
        onChange={event => {
          const value = event.target.value;
          patch({ decisions: new Map(file.decisions).set(group.key, value === ':skip' ? null : value) });
        }}>
        {!group.exact && <option value="">Выберите рецепт</option>}
        <option value=":skip">Пропустить · не чаша</option>
        {menu.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
      </select>
    </label>
  </li>;
  const till = readWholeCount(file.till);
  const previous = readWholeCount(station.factHookahs);
  const before = readMenuSales(menu, station.menuSales);
  const changes = preview.sales ? menu.flatMap(({ id, name }) => {
    const from = readWholeCount(Object.hasOwn(before, id) ? before[id] : '');
    const to = Object.hasOwn(preview.sales, id) ? Number(preview.sales[id]) : 0;
    return from === 0 && to === 0 ? [] : [{ id, name, from, to }];
  }) : [];
  const matches = preview.sales && till === preview.total;
  const unchanged = matches && previous === till && changes.every(row => row.from === row.to);
  const resetCount = changes.filter(row => row.to === 0).length;
  return <div>
    <b>{file.name}</b>
    <small>{station.profile?.venue || 'Текущая точка'} · {station.days} дн.</small>
    {file.mapped && <small>Вне выборки · другие точки {rowsText(preview.otherRows)}, вес и объём {rowsText(preview.measured.length)}.</small>}
    {manual.length > 0 && <p>Выберите рецепт или пропустите позицию. Выбор действует на повторы с тем же названием и кодом.</p>}
    {preview.groups.length > SALES_PAGE
      ? <SalesPositions manual={manual} exact={exact} render={position} />
      : <>
        {manual.length > 0 && <ProductList items={manual} render={position} />}
        {exact.length > 0 && <>
          <button aria-expanded={showExact} onClick={() => setShowExact(!showExact)}>
            {showExact ? 'Скрыть совпадения' : 'Проверить совпадения'} · {exact.length}
          </button>
          {showExact && <ProductList items={exact} render={position} />}
        </>}
      </>}
    <div className="sr-summary" aria-live="polite">
      <span>{file.mapped ? 'В выборке' : 'В файле'} · {number(preview.fileTotal)} шт. ({rowsText(preview.rowCount)})</span>
      <strong>По рецептам · {number(preview.total)} шт.</strong>
      <small>Пропущено · {number(preview.excluded)} шт. ({rowsText(preview.excludedRows)})</small>
      {preview.pendingRows > 0 && <small>Без выбора · {number(preview.pending)} шт. ({rowsText(preview.pendingRows)})</small>}
    </div>
    {preview.error ? <p role="alert">{preview.error}</p> : <>
      <label>Чаш по кассе
        <input inputMode="numeric" placeholder="0" value={file.till} aria-invalid={!matches}
          onChange={event => patch({ till: event.target.value })} />
      </label>
      {!till ? <p role="status">Введите итог по чашам за этот период, без еды и напитков.</p>
        : !matches ? <p role="alert">Расхождение с кассой · {signed(preview.total - till)} шт. Проверьте рецепты и итог.</p>
        : unchanged ? <p role="status">Продажи уже совпадают. Повторная запись не нужна.</p>
        : <p role="status">Итог совпадает. Заменим продажи за период.</p>}
      {!unchanged && <>
        {resetCount > 0 && <p className="sr-high">Обнулим продажи по рецептам · {resetCount}</p>}
        <small>Было → станет, шт.</small>
        <ProductList items={changes} render={({ id, name, from, to }) =>
          <li key={id}><span>{name}</span><b className={!to ? 'sr-high' : ''}>{from === null ? '?' : number(from)} → {number(to)}</b></li>} />
      </>}
      {matches && previous !== till && <small>Итог кассы · {previous ? number(previous) + ' → ' : ''}{number(till)} шт.</small>}
    </>}
    <button className="sr-primary" disabled={!matches || unchanged}
      onClick={() => apply(preview.sales, String(till))}>Применить продажи</button>
  </div>;
}

const columnFields = { name: 'Рецепт', count: 'Продано', venue: 'Заведение', code: 'Код позиции',
  unit: 'Единица', refund: 'Возврат', operation: 'Тип операции' };

function SalesColumns({ file, preview, target, patch }) {
  const { table, mapping: m } = file;
  const header = table[m.header];
  const initiallyOpen = useRef(!m.name || !m.count);
  const points = salesPoints(table, m);
  const update = changes => patch({ mapping: { ...m, skipMass: false, ignored: null, ...changes }, decisions: new Map(), till: '' });
  return <section className="sr-source sr-choice">
    <strong>Сверка таблицы</strong>
    <small>{file.name}</small>
    <p>Проверьте, что в файле один нужный период. Укажите все столбцы точек, кодов, единиц и возвратов, если они есть.</p>
    <details open={initiallyOpen.current}>
      <summary>Заголовок и колонки · строка {m.header + 1}</summary>
      <label>Строка заголовков
        <select aria-label="Строка заголовков продаж" value={m.header}
          onChange={event => update(salesColumns(table, Number(event.target.value)))}>
          {table.slice(0, 20).map((cells, i) => <option key={i} value={i}>
            Строка {i + 1}{i === m.header && ' · ' + cells.filter(Boolean).slice(0, 3).join(' · ').slice(0, 60)}
          </option>)}
        </select>
      </label>
      {Object.entries(columnFields).map(([field, title]) => <label key={field}>{title}
        <select aria-label={'Столбец · ' + title} value={m[field]}
          onChange={event => update({ [field]: event.target.value, ...(field === 'venue' && { point: '' }) })}>
          <option value="">{field === 'name' || field === 'count' ? 'Выберите колонку' : 'Нет в таблице'}</option>
          {header.map((name, i) => String(name ?? '').trim() &&
            <option key={i} value={i}>{i + 1} · {String(name).slice(0, 65)}</option>)}
        </select>
      </label>)}
    </details>
    <small>{Object.entries(columnFields).filter(([field]) => m[field])
      .map(([field, title]) => title + ' №' + (Number(m[field]) + 1)).join(' · ')}</small>
    {m.venue ? <label>Точка в файле · нужна «{target}»
      <select aria-label="Точка в файле" value={m.point} onChange={event => update({ point: event.target.value })}>
        <option value="">Выберите заведение</option>
        {points.map(point => <option key={point} value={point} disabled={point !== target}>{point}</option>)}
      </select>
    </label> : <p>Без колонки точки все строки относятся к «{target}». Проверьте выгрузку.</p>}
    {m.venue && !points.includes(target) && <small>Совпадения нет. Выберите другую выгрузку или проверьте название точки.</small>}
    {(preview.unused || m.ignored) && <label className="sr-mass">
      <input type="checkbox" checked={!!m.ignored}
        onChange={event => update({ ignored: event.target.checked ? preview.unused : null })}/>
      <span>Пропустить «{(preview.unused || m.ignored).join('», «')}». Здесь нет точек, кодов, единиц или возвратов.</span>
    </label>}
    {!!preview.measured?.length && <>
      <b>Вес или объём · {rowsText(preview.measured.length)}</b>
      <ProductList items={preview.measured} render={row => <li key={row.line}>
        <span>Стр. {row.line} · {row.title}</span><b>{row.amount} {row.unit}</b>
      </li>}/>
      <label className="sr-mass">
        <input type="checkbox" checked={m.skipMass} onChange={event => update({ skipMass: event.target.checked, ignored: m.ignored })}/>
        <span>Исключить эти строки из продаж чаш</span>
      </label>
    </>}
    {preview.groups ? <>
      <div className="sr-summary">
        <span>{target} · {rowsText(preview.rowCount)}</span>
        <strong>К сверке · {number(preview.fileTotal)} шт.</strong>
        <small>Другие точки · {rowsText(preview.otherRows)}. Вес и объём · {rowsText(preview.measured.length)}.</small>
      </div>
      <button type="button" className="sr-primary" onClick={() => patch({ mappingOpen: false, mapped: true, previous: null })}>
        Проверить позиции
      </button>
    </> : <p role="alert">{preview.error}</p>}
  </section>;
}

function SalesFile({ menu, station, onSales, salesImport, scope, children }) {
  const local = useState(null);
  const [file, setFile] = salesImport ?? local;
  const [applied, setApplied] = useState('');
  const [opened, setOpened] = useState(false);
  const input = useRef(null);
  const reviewing = !!(file?.table || file?.sheets);
  const changed = reviewing && file.scope !== scope;
  const target = String(station.profile?.venue ?? '').trim();
  const preview = useMemo(() => !changed && file?.table && previewMenuSales(menu, file.table, file.decisions,
    { ...file.mapping, target, ignoreExtra: !!file.mapping.ignored }), [changed, menu, file?.table, file?.decisions, file?.mapping, target]);
  const pending = Boolean(file?.loading || file?.previous || file?.retry || reviewing);
  const read = async event => {
    const source = event.target.files?.[0];
    event.target.value = '';
    await load(source);
  };
  const load = async source => {
    if (!source) return;
    setApplied('');
    const previous = file?.previous ?? (reviewing ? file : null);
    if (source.size > 5_000_000) return setFile({ previous, error: 'Подойдёт файл до 5 МБ.' });
    // Identity survives navigation within this station. Clearing, replacing
    // or switching stations invalidates even a read from an unmounted tab.
    const request = { loading: true, previous };
    const finish = next => setFile(current => current === request ? next : current);
    setFile(request);
    const { table, error, retry } = await readDraftTable(source, { menuSales: true, pickSheet: true });
    if (error) return finish({ error, retry, previous, scope });
    const draft = { scope, venueId: station.venueId, name: source.name, previous };
    finish(table.sheets ? { ...draft, sheets: table.sheets } : prepare(table, draft));
  };
  const prepare = (table, draft) => {
    if (table.length < 2 || table.length > 4116 || table.some(row => row.length > 64)) {
      return { ...draft, error: 'Нужны заголовки, до 64 колонок и от 1 до 4096 строк продаж.' };
    }
    const mapping = salesColumns(table);
    const mappingOpen = !!(mapping.header || !mapping.name || !mapping.count || table[0].length > 2);
    if (!mappingOpen) {
      const check = previewMenuSales(menu, table);
      if (!check.groups) return { ...draft, error: check.error };
    }
    return { ...draft, table, mapping, mappingOpen, previous: mappingOpen ? draft.previous : null,
      till: draft.sheets ? '' : station.factHookahs ?? '', decisions: new Map() };
  };
  const pickSheet = selected => {
    const { sheets, name, venueId, previous } = file;
    const draft = { sheets, name, venueId, previous, scope, selected };
    let next;
    try {
      next = prepare(sheets[selected].read(), draft);
    } catch {
      next = { ...draft, error: 'Не удалось прочитать лист. Выберите другой лист или файл.' };
    }
    setFile(current => current === file ? next : current);
  };
  const patch = changes => setFile(current => current === file ? { ...current, ...changes } : current);
  if (reviewing && file.venueId !== station.venueId) return <>
    <p role="alert">Точка изменилась. Выберите файл заново в нужной точке.</p>
    <button type="button" onClick={() => setFile(null)}>Отменить импорт</button>
  </>;
  const apply = (sales, till) => {
    onSales(sales, till);
    setFile(null);
    setApplied('Записано · ' + number(preview.total) + ' шт. Пропущено · ' + number(preview.excluded) + ' шт.');
  };
  return <>
    <details className="sr-details" onToggle={event => setOpened(event.currentTarget.open)}>
      <summary>Загрузить продажи из кассы</summary>
      {!reviewing && <>
        <p>Выберите обезличенную выгрузку из 1С или iiko за один период. Нужны названия и число продаж без итогов. Если листов несколько, укажите нужный.</p>
        {opened && <a download="foodcost-продажи.csv" href={'data:text/csv;charset=utf-8,' + encodeURIComponent(menuSalesTemplate(menu))}>
          Шаблон CSV из меню</a>}
      </>}
      <input type="file" hidden ref={input} accept=".csv,.xls,.xlsx" onChange={read} />
      <button onClick={() => input.current.click()}>{reviewing ? 'Выбрать другой файл' : 'Выбрать Excel или CSV'}</button>
    </details>
    {file?.loading && <p role="status">Читаем таблицу…</p>}
    {applied && <p role="status">{applied}</p>}
    {changed && <>
      <p role="alert">Изменился период, меню или итог продаж. Верните прежние значения или сверьте файл заново.
        При новой сверке прежние сопоставления и введённый итог сбросятся.</p>
      <button type="button" onClick={() => patch(file.table ? { scope, decisions: new Map(), till: file.sheets ? '' : station.factHookahs ?? '',
        mapping: salesColumns(file.table), mappingOpen: file.mappingOpen || file.mapped } : { scope })}>
        Сверить файл заново
      </button>
    </>}
    {!changed && file?.sheets && <SheetPicker draft={file} onPick={pickSheet} />}
    {preview && file.mappingOpen ? <SalesColumns key={file.selected} file={file} preview={preview} target={target} patch={patch}/>
      : preview?.groups ? <>
        <button type="button" onClick={() => patch({ mappingOpen: true })}>Настроить колонки продаж</button>
        <SalesPreview menu={menu} station={station} file={file} preview={preview} patch={patch} apply={apply}/>
      </> : (file?.error || preview?.error) && <p role="alert">{file.error || preview.error}</p>}
    {file?.retry && (file.scope === scope
      ? <button type="button" onClick={() => load(file.retry)}>Повторить чтение продаж</button>
      : <p role="alert">Изменился период, меню или итог продаж. Выберите файл заново.</p>)}
    {file?.previous && <>
      <p>Прежние сопоставления и итог сохранены в этом окне.</p>
      <button type="button" onClick={() => setFile(file.previous)}>Вернуться к прежней сверке</button>
    </>}
    {file && <button onClick={() => setFile(null)}>Отменить импорт</button>}
    {!pending && children}
  </>;
}

function Variance({ onMenu, salesImport, ...props }) {
  const { station, menu } = props;
  if ((!menu.length || !props.shelf.rows.length) && salesImport?.[0]) return <>
    <p role="alert">Для продолжения сверки нужны полка и рецепты этой точки. Черновик остался в этом окне.</p>
    <button type="button" onClick={() => salesImport[1](null)}>Отменить импорт</button>
  </>;
  if (!menu.length) return <>
    <p>Сохраните рецепты в меню на шаге «3 Расчёт». После ввода продаж сравним расход каждого аромата с нормой.</p>
    <button onClick={onMenu}>К расчёту чаши</button>
  </>;
  const context = JSON.stringify([station.venueId, station.profile?.venue, station.history?.[0]?.id, station.days, menu]);
  // Editing cash totals in the normal form must not remount its input.
  const scope = JSON.stringify([context, station.factHookahs, station.menuSales]);
  return <SalesFile key={context} scope={scope} menu={menu} station={station} onSales={props.onSales} salesImport={salesImport}>
    <CurrentVariance {...props} />
  </SalesFile>;
}

function CurrentVariance({ station, shelf, menu, onSales, onTill, onMeasure }) {
  const sales = readMenuSales(menu, station.menuSales);
  const result = reconcileMenu(menu, sales, station.factHookahs, shelf, station.arrivals);
  return <>
    <p>Введите количество проданных чаш по каждому рецепту за период. Пустое поле означает 0.</p>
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
  const file = props.salesImport?.[0];
  const [screen, setScreen] = useState(props.openSales || file ? 'variance' : '');
  React.useEffect(() => { if (props.openSales) setScreen('variance'); }, [props.openSales]);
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
