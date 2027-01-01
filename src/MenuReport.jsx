import React, { useMemo, useState } from 'react';
import { menuReportCsv } from './menu-report.js';
import './menu-report.css';

const number = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 2 });
const format = value => number.format(value);
const money = value => format(value) + ' ₽';
const signed = value => (value > 0 ? '+' : '') + money(value);
const page = 8;
const actions = {
  sales: 'Сверить продажи с кассой', measure: 'К первому замеру', receipt: 'Проверить приход',
  menu: 'Открыть рецепт', price: 'К начальным ценам', mix: 'Создать рецепт',
};

function Resolve({ problem, onFix }) {
  return <>
    <p>{problem.issue}</p>
    <button type="button" onClick={() => onFix(problem)}>{actions[problem.action]}</button>
  </>;
}

function Amount({ title, value, delta = false }) {
  return <div className="mr-amount"><span>{title}</span>
    <b>{delta ? signed(value) : money(value)}</b></div>;
}

const normalize = text => text.trim().toLowerCase().replace(/ё/g, 'е');
const weight = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 8 });
const grams = value => value !== 0 && Math.abs(value) < 1e-8
  ? value.toLocaleString('ru-RU', { notation: 'scientific' }) + ' г' : weight.format(value) + ' г';

// Use the very same reconciled weights and rounded line amounts as the
// period total. Recipe links explain the plan only, never allocate losses.
function Deviations({ review, sales, menu, onFix }) {
  const [query, setQuery] = useState('');
  const [kind, setKind] = useState('all');
  const [limit, setLimit] = useState(page);
  const rows = useMemo(() => {
    const sold = new Map(sales.map(row => [row.id, row.count]));
    const recipes = new Map();
    for (const { id, name, parts } of menu) {
      if (!sold.has(id)) continue;
      for (const part of parts) {
        if (!recipes.has(part.key)) recipes.set(part.key, []);
        recipes.get(part.key).push({ id, name, count: sold.get(id), dose: Number(part.grams) });
      }
    }
    return review.rows.filter(row => row.delta !== 0).map(row => {
      const { name, brand, key, label } = row.product;
      const title = brand ? name + ' · ' + brand : label;
      const plan = recipes.get(key) ?? [];
      return { ...row, title, recipes: plan, search: normalize([title, ...plan.map(item => item.name)].join(' ')) };
    }).sort((a, b) => Math.abs(b.rubles) - Math.abs(a.rubles) || Math.abs(b.delta) - Math.abs(a.delta));
  }, [review, sales, menu]);
  const terms = normalize(query).split(/\s+/);
  const filtered = rows.filter(row => (kind === 'all' || (kind === 'extra' && row.delta > 0) ||
    (kind === 'less' && row.delta < 0) || (kind === 'outside' && !row.plan)) &&
    terms.every(term => row.search.includes(term)));
  const sum = filtered.reduce((total, row) => total + Math.round(row.rubles * 100), 0);
  return <div className="mr-variance" role="group" aria-label="Отклонения по ароматам">
    <input type="search" value={query} aria-label="Поиск отклонений" placeholder="Аромат, бренд или рецепт"
      onChange={event => { setQuery(event.target.value); setLimit(page); }} />
    <select value={kind} aria-label="Вид отклонения"
      onChange={event => { setKind(event.target.value); setLimit(page); }}>
      <option value="all">Все отклонения</option>
      <option value="extra">Сверх нормы</option>
      <option value="less">Ниже нормы</option>
      <option value="outside">Вне рецептов</option>
    </select>
    <p role="status">{filtered.length ? <>Найдено {filtered.length} из {rows.length} · {signed(sum / 100)}</>
      : 'Совпадений нет. Измените поиск или фильтр.'}</p>
    {filtered.length > 0 && <small>Сначала самые крупные суммы. Общая поправка за округление не входит.</small>}
    {filtered.slice(0, limit).map(({ product, title, plan, delta, rubles, recipes }) =>
      <details key={product.key}>
        <summary>{title}
          <strong>{delta > 0 ? '+' : ''}{grams(delta)} · {signed(rubles || 0)}</strong>
        </summary>
        <p>По рецептам {grams(plan)} · Расход {grams(product.used)}</p>
        <small>Начало {grams(product.startG)} + приход {grams(product.inG)} − остаток {grams(product.endG)}</small>
        {recipes.length ? <>
          {recipes.map(({ id, name, count, dose }) =>
            <button type="button" className="mr-recipe" key={id}
              onClick={() => onFix({ action: 'menu', id })}>
              {name} · {format(count)} × {grams(dose)} = {grams(count * dose)}
            </button>)}
          <p>Проверьте вес в рецепте, продажи и замер.</p>
        </> : <p>Расход вне проданных рецептов. Сверьте списания, продажи и замер.</p>}
        <button type="button" onClick={() => onFix({ action: 'measure', key: product.key })}>
          Проверить замер · {title}
        </button>
      </details>)}
    {filtered.length > limit && <button type="button" onClick={() => setLimit(limit + page)}>
      Ещё отклонения · {Math.min(page, filtered.length - limit)}
    </button>}
  </div>;
}

function Measured({ measured, onFix, menu, sales, review }) {
  const [expanded, setExpanded] = useState(false);
  if (measured.issue) return <Resolve problem={measured} onFix={onFix} />;
  const count = review?.rows.filter(row => row.delta !== 0).length;
  return <details>
    <summary>С учётом замеров табака
      <strong className={measured.remaining < 0 ? 'warn' : ''}>{money(measured.remaining)}</strong>
    </summary>
    <Amount title="Сверх рецептов" value={measured.over} delta />
    <Amount title="Ниже нормы" value={-measured.under || 0} delta />
    {measured.rounding !== 0 && <Amount title="Округление" value={measured.rounding} delta />}
    <Amount title="Изменение затрат" value={measured.change} delta />
    <p>Сравнили расход по всей полке с рецептами. В разницу могут входить списания и ошибки замеров.
      На отдельные чаши её не распределяем.</p>
    {count > 0 && <>
      <button type="button" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
        {expanded ? 'Свернуть отклонения' : 'Разобрать отклонения'} · {count}
      </button>
      {expanded && <Deviations review={review} sales={sales} menu={menu} onFix={onFix} />}
    </>}
    {count === 0 && <p>Расход по ароматам совпал с нормой.</p>}
    <button type="button" onClick={() => onFix({ action: 'sales' })}>Проверить по ароматам</button>
  </details>;
}

function Advice({ row, target }) {
  return <>
    {row.remaining < 0 && <p className="warn">Цена ниже себестоимости. За период не хватило {money(-row.remaining)}.</p>}
    {row.excess > 0 && <p>При цели {format(target)}% затраты за период выше бюджета на {money(row.excess)}.
      {row.targetPrice !== null && <> Цена для этой цели · {money(row.targetPrice)} за чашу.</>}</p>}
  </>;
}

function Ranking({ report, onFix }) {
  const [checkOnly, setCheckOnly] = useState(false);
  const [limit, setLimit] = useState(page);
  const csv = useMemo(() => encodeURIComponent(menuReportCsv(report).replace(/[\uD800-\uDFFF]/gu, '\uFFFD')), [report]);
  const rows = checkOnly ? report.attention : report.rows;
  const select = filter => { setCheckOnly(filter); setLimit(page); };
  return <details className="mr-ranking">
    <summary>Вклад рецептов за период · {format(report.rows.length)}</summary>
    {report.attention.length > 0 && <div className="mr-tabs" role="group" aria-label="Рецепты для анализа">
      <button type="button" aria-pressed={!checkOnly} onClick={() => select(false)}>Все</button>
      <button type="button" aria-pressed={checkOnly} onClick={() => select(true)}>Проверить · {report.attention.length}</button>
    </div>}
    <p>{checkOnly ? 'Сначала продажи ниже себестоимости, затем превышения бюджета.' : 'Сначала наибольшая сумма после себестоимости.'}</p>
    <ol>
      {rows.slice(0, limit).map(row => <li key={row.id}>
        <div className="mr-amount"><strong>{row.name}</strong>
          <b className={row.remaining < 0 ? 'warn' : ''}>{money(row.remaining)}</b></div>
        <small>{format(row.count)} шт. × {money(row.price)} = {money(row.revenue)}</small>
        <small>Затраты · {money(row.cost)} · {format(row.foodCost)}%</small>
        <Advice row={row} target={report.target} />
        <button type="button" aria-label={'Открыть рецепт «' + row.name + '»'}
          onClick={() => onFix({ action: 'menu', id: row.id })}>Проверить рецепт и цену</button>
      </li>)}
    </ol>
    {limit < rows.length && <button type="button" onClick={() => setLimit(limit + page)}>
      Ещё рецепты · {Math.min(rows.length - limit, page)}
    </button>}
    <p>CSV включает все проданные рецепты. Стоимость каждой позиции округляем после умножения на количество.</p>
    <a download="foodcost-меню.csv" href={'data:text/csv;charset=utf-8,' + csv}>
      Скачать расчёт по меню CSV
    </a>
  </details>;
}

export default function MenuReport({ report, review, menu, example, onFix }) {
  const focus = report.attention?.[0];
  return <div className="menu-report">
    {report.issue ? <Resolve problem={report} onFix={onFix} /> : <>
      {example && <p className="warn">В расчёте могут оставаться примерные расходы. Уточните их в «3 Расчёт».</p>}
      <div className="mr-total">
        <small>После себестоимости по рецептам</small>
        <strong className={report.remaining < 0 ? 'warn' : ''}>{money(report.remaining)}</strong>
        <span>По кассе {format(report.count)} шт. · Food cost {format(report.foodCost)}%</span>
      </div>
      <Amount title="Выручка по меню" value={report.revenue} />
      <Amount title="Затраты по рецептам" value={report.cost} />
      <p>Оценка по текущим ценам без скидок. Уголь, чаши и расходники по плану на чашу.
        Аренда, зарплаты и налоги не учтены.</p>
      <Measured measured={report.measured} review={review} sales={report.rows} menu={menu} onFix={onFix} />
      {focus && <div className="mr-check">
        <strong>Проверьте «{focus.name}»</strong>
        <Advice row={focus} target={report.target} />
        <button type="button" onClick={() => onFix({ action: 'menu', id: focus.id })}>К цене в меню</button>
      </div>}
      <Ranking report={report} onFix={onFix} />
    </>}
  </div>;
}
