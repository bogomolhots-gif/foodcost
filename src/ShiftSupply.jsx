import React, { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { dateForPurchaseForm } from './supplier-prices.js';
import { shiftOrder } from './shift-order.js';
import { shiftNeeds, shiftOffer, shiftMarket, priceShift, shiftSupplyCsv } from './shift-supply.js';

const page = 5;
const empty = new Map();
const blank = { delivery: '', minimum: '', freeFrom: '' };
const source = custom => custom ? 'Предложение' : 'Покупка';
const date = value => value.split('-').reverse().join('.');
const caption = option => option.groups.map(group => group.name).join(' + ');

function OfferForm({ needs, seed, pricing, today, cancel, submit, market, grams, chosen }) {
  const [form, set] = useState({ key: seed, supplier: '', date: '', packG: '', rubles: '', max: '', step: '' });
  const [tried, setTried] = useState(false);
  const field = key => ({ value: form[key], onChange: event => set({ ...form, [key]: event.target.value }) });
  const proposal = shiftOffer(needs, form, today, pricing);
  const old = market.quotes.get(proposal.code);
  const replaced = chosen.length === 2 && proposal.id && !chosen.includes(proposal.id)
    ? market.suppliers.find(row => row.id === chosen[1]) : null;
  return <form className="sp-row sp-supply-entry" noValidate onSubmit={event => {
    event.preventDefault();
    if (proposal.issue) setTried(true);
    else submit(proposal);
  }}>
    <b>Предложение на эту смену</b>
    <p>Введите условия, которые узнали у поставщика. Они останутся в плане до закрытия окна.</p>
    <label>Позиция<span className="sb-size"><select aria-label="Позиция предложения" {...field('key')}>
      {needs.items.map(item => <option key={item.key} value={item.key}>{item.label} · {grams(item.gap / 1e6)}</option>)}
    </select></span></label>
    <label>Поставщик<input type="text" autoComplete="off" maxLength={80} {...field('supplier')} /></label>
    <label>Дата предложения<input type="date" max={today} {...field('date')} /></label>
    <div className="sp-pair">
      <label>Пачка, г<input inputMode="decimal" autoComplete="off" maxLength={20} {...field('packG')}/></label>
      <label>Цена пачки, ₽<input inputMode="decimal" autoComplete="off" maxLength={20} {...field('rubles')}/></label>
      <label>Есть, пач.<input inputMode="numeric" autoComplete="off" maxLength={7} {...field('max')}/></label>
      <label>Партия, пач.<input inputMode="numeric" autoComplete="off" maxLength={7} placeholder="1" {...field('step')}/></label>
    </div>
    {old && <p className="sp-warn">В подборе уже есть цена от {date(old.date)} на эту фасовку. Новая заменит её только здесь.</p>}
    {replaced && <p className="sp-warn">Вторым для сравнения выберем «{proposal.price.supplier}». Вернуть «{replaced.name}» можно в списке.</p>}
    {tried && proposal.issue && <p role="alert" className="sp-alert">{proposal.issue}</p>}
    <button className="sp-primary" type="submit">{old ? 'Заменить в подборе' : 'Учесть в подборе'}</button>
    <button type="button" onClick={cancel}>Отменить ввод</button>
  </form>;
}

function Packed({ option, grams, money, queue }) {
  const [limit, setLimit] = useState(page);
  const csv = useMemo(() => encodeURIComponent(shiftSupplyCsv(option).replace(/[\uD800-\uDFFF]/gu, '\uFFFD')), [option]);
  const history = option.items.some(row => row.lines.some(line => !line.custom));
  return <>
    <div className="sb-total">
      <b>{caption(option)}</b>
      <strong>{money(option.total)}</strong>
      <div className="sb-label"><span>Товары</span> <span>{money(option.goods)}</span></div>
      <div className="sb-label"><span>Доставка</span> <span>{money(option.fees)}</span></div>
      <small>{option.packs} пач. · {grams(option.weight / 100)} · сверх нехватки {grams(option.leftG)}</small>
      <b>С пополнением · {queue.planned} из {queue.planned} (+{queue.missing})</b>
      <small>{history ? 'В расчёте есть цены прошлых закупок.' : 'Все цены введены для смены.'}</small>
      {!!option.unverified && <small className="warn">Без данных о наличии · {option.unverified}. Уточните до покупки.</small>}
    </div>
    {option.groups.map(group => <div key={group.index} className="mb-group">
      <div className="sb-label"><b>{group.name}</b><b>{money(group.goods + group.delivery)}</b></div>
      <small className="sp-price-parts"><span>Товары {money(group.goods)}</span>{' '}<span>+ доставка {money(group.delivery)}</span></small>
      {group.condition.delivery > 0 && !group.delivery && <small className="ok">Бесплатно при покупке от {money(group.condition.freeFrom)}</small>}
    </div>)}
    <a className="mb-csv" href={'data:text/csv;charset=utf-8,' + csv} download="foodcost-докупка-на-смену.csv">Скачать оценку CSV</a>
    {option.items.slice(0, limit).map(({ item, lines, weight, afterG }) => <article key={item.key} className="mb-product">
      <b>{item.label}</b>
      <small>Не хватает {grams(item.gap / 1e6)} · в пачках {grams(weight / 100)}</small>
      {lines.map(({ offer, count, cents, custom }) => <div key={offer.key} className="mb-pack">
        <b>{option.groups.find(group => group.index === offer.index).name}</b>
        <div className="sb-label">{count} × {grams(offer.weight / 100)}<b>{money(cents)}</b></div>
        <small>{source(custom)} от {date(offer.date)} · партия {offer.batch} пач.</small>
        <small>{offer.count === null ? 'Наличие не указано' : 'По вводу есть ' + offer.count + ' пач.'}</small>
      </div>)}
      <small className="ok">После смены останется {grams(afterG)}</small>
    </article>)}
    {option.items.length > limit && <button type="button" onClick={() => setLimit(limit + page)}>Ещё в расчёте</button>}
  </>;
}

function Comparison({ result, queue, grams, money, revise }) {
  const [index, setIndex] = useState(0);
  const [limit, setLimit] = useState(page);
  const head = useRef(null);
  useLayoutEffect(() => {
    head.current.focus({ preventScroll: true });
    head.current.scrollIntoView?.({ block: 'start' });
  }, [result]);
  const { issue, gaps, options, blocked } = result;
  const choice = options?.[index];
  return <section className="sp-row sp-supply-result" role="region" aria-label="Оценка докупки" ref={head} tabIndex={-1}>
    {issue && <p role="alert" className="warn">{issue}</p>}
    {gaps && <>
      <b>Целого комплекта нет</b>
      {gaps.slice(0, limit).map(({ item, gapG }) => <div className="sp-line" key={item.key}>
        <span>{item.label}</span><b className="sp-alert">Не хватает {grams(gapG)}</b>
      </div>)}
      {gaps.length > limit && <button type="button" onClick={() => setLimit(limit + page)}>Ещё пропуски</button>}
      <p>Проверьте цены, наличие и кратность партий или смените поставщика.</p>
    </>}
    {choice && <>
      <b>Оценка на все чаши с доставкой</b>
      {options.length > 1 && <>
        {options.map((option, i) => <button key={option.mask} type="button" className="mb-choice" aria-pressed={i === index}
          aria-label={caption(option) + ' · ' + money(option.total)}
          onClick={() => setIndex(i)}><span className="sb-label"><span>{caption(option)}</span><b>{money(option.total)}</b></span></button>)}
        <small>{options[1].total === options[0].total ? 'Есть варианты с равной суммой.'
          : 'Разница первых двух · ' + money(options[1].total - options[0].total)}</small>
      </>}
      <Packed key={choice.mask} option={choice} grams={grams} money={money} queue={queue}/>
    </>}
    {!!blocked?.length && <>
      <b className="sp-alert">Не проходят по минимуму товаров</b>
      {blocked.map(row => <small key={row.groups.map(group => group.index).join(',')}>{caption(row)} · не хватает {money(row.gap)}</small>)}
    </>}
    <button type="button" onClick={revise}>Изменить условия</button>
  </section>;
}

function Buying({ needs, queue, station, prices, pricing, draft, setDraft, grams, money }) {
  const { Vendor, Lot, Conditions, mixedCatalog } = pricing;
  const { temporary = empty, rates = empty, limits = empty, strict = false, only = false } = draft;
  const [seed, setSeed] = useState('');
  const [result, setResult] = useState(null);
  const [limit, setLimit] = useState(page);
  const start = useRef(null);
  const today = dateForPurchaseForm();
  const market = useMemo(() => shiftMarket(needs, only ? [] : prices, temporary, today, pricing), [needs, prices, temporary, today, pricing, only]);
  const { suppliers } = market;
  const chosen = useMemo(() => {
    const valid = draft.ids?.filter(id => suppliers.some(row => row.id === id));
    return valid?.length ? valid : market.initial;
  }, [market, draft.ids]);
  const catalog = useMemo(() => mixedCatalog(market, market.prices, chosen), [market, chosen, mixedCatalog]);
  const inputs = new Map(suppliers.map(({ id }) => {
    const saved = Object.hasOwn(station.supplierConditions ?? {}, id) && station.supplierConditions[id];
    return [id, rates.get(id) ?? (pricing.validSupplierConditions(saved, id) ? saved : blank)];
  }));
  const controls = { choices: suppliers, inputs, Conditions, update: (id, patch) => update({ rates: new Map(rates).set(id, patch) }) };
  const top = () => {
    start.current.focus({ preventScroll: true });
    start.current.scrollIntoView?.({ block: 'start' });
  };
  const firstRender = useRef(true);
  useLayoutEffect(() => {
    if (!firstRender.current) top();
    firstRender.current = false;
  }, [seed]);
  function update(patch) {
    setDraft({ ...draft, ...patch });
    setResult(null);
  }
  function changeLimit(key, patch) {
    const next = new Map(limits);
    if (patch.max || patch.step) next.set(key, patch);
    else next.delete(key);
    update({ limits: next });
  }
  function add(row) {
    const ids = chosen.includes(row.id) ? chosen : [...chosen.slice(0, 1), row.id];
    const prior = temporary.has(row.code) ? temporary.get(row.code).prior : limits.get(row.code);
    update({ ids, temporary: new Map(temporary).set(row.code, { ...row, prior }), limits: new Map(limits).set(row.code, row.limit) });
    setSeed('');
  }
  function remove(key) {
    const next = new Map(temporary), values = new Map(limits);
    const { prior } = next.get(key);
    next.delete(key);
    if (prior) values.set(key, prior);
    else values.delete(key);
    update({ temporary: next, limits: values });
  }
  function calculate() {
    const calculation = priceShift(catalog, inputs, limits, strict || only, temporary, pricing);
    if (calculation.key) {
      const item = catalog.items.find(row => row.key === calculation.key);
      if (item) calculation.issue = item.label + '. ' + calculation.issue;
    }
    setResult({ catalog, calculation });
  }
  const products = catalog.items ?? needs.items;
  const uncovered = products.filter(item => !item.offers?.length);
  const first = uncovered[0] ?? products[0];
  const arrange = uncovered.length ? [...uncovered, ...products.filter(item => item.offers?.length)] : products;
  return <div className="sp-buy" ref={start} tabIndex={-1}>
    {seed ? <OfferForm seed={seed} market={market} pricing={pricing} needs={needs} today={today} grams={grams} chosen={chosen}
      submit={add} cancel={() => setSeed('')}/> : <>
      <div className="sp-row">
        <div className="sp-line"><b>Не хватает {grams(needs.shortG)}</b><b>Позиций · {needs.items.length}</b></div>
        <small>Сейчас {queue.ready} из {queue.planned} по очереди. Считаем докупку табака на все чаши за вычетом замеров.</small>
        <details><summary>Как получился дефицит</summary>
          {needs.items.slice(0, limit).map(item => <div key={item.key} className="sp-step-stock">
            <b>{item.label}</b><small>План {grams(item.need / 1e6)} − замер {grams(item.stockG)} = {grams(item.gap / 1e6)}</small>
          </div>)}
          {needs.items.length > limit && <button type="button" onClick={() => setLimit(limit + page)}>Ещё в плане</button>}
        </details>
      </div>
      {!station.seenDemo && <small className="sp-warn">Проверьте исходные цифры из примера.</small>}
      {(only || (temporary.size > 0 && prices.length > 0)) && <label className="mb-strict">
        <input type="checkbox" checked={only} onChange={event => update({ only: event.target.checked })}/>
        Только мои предложения с наличием</label>}
      {only ? <p>Цены прошлых закупок исключены. Для каждой пачки нужно указать наличие.</p>
        : suppliers.length ? <p>Цены прошлых закупок и ваш ввод. Сверьте наличие и цену до покупки.</p>
        : <p>Нет закупок с датой, ценой и фасовкой для этих позиций. Можно ввести предложение вручную.</p>}
      <button type="button" className="sp-check" onClick={() => { setResult(null); setSeed(first.key); }}>Добавить предложение<span aria-hidden="true">＋</span></button>
      {suppliers.length > 0 && <div className="sp-row">
        <b>Подбор с доставкой</b>
        {suppliers.length > 2 && <small>В списке · {suppliers.length}. Начальная пара подобрана по числу нужных позиций. Сравниваем только выбранных.</small>}
        <Vendor {...controls} first current={chosen[0]} onPick={id => update({ ids: chosen.length === 2
          ? [id, chosen[1] === id ? chosen[0] : chosen[1]] : [id] })}/>
        {suppliers.length > 1 && <Vendor {...controls} choices={suppliers.filter(row => row.id !== chosen[0])}
          current={chosen[1] ?? ''} onPick={id => update({ ids: id ? [chosen[0], id] : [chosen[0]] })}/>}
        {catalog.issue ? <p className="warn">{catalog.issue}</p> : <>
          {uncovered.length > 0 && <small className="warn">Нет подходящей цены · {uncovered.length}. Проверьте {first.label}.</small>}
          <details className="mb-limits">
            <summary>Цены, наличие и партии</summary>
            <p>Укажите 0, если пачек нет. Пустое поле оставляет наличие неизвестным. Партия 2 означает покупку по 2, 4, 6 пачек.</p>
            {arrange.slice(0, limit).map(item => <div key={item.key} className="mb-product">
              <div className="sb-label"><b>{item.label}</b><span>Нужно {grams(item.gap / 1e6)}</span></div>
              {!item.offers.length && <small className="warn">Нет цены выбранных поставщиков.</small>}
              {item.offers.map(offer => <React.Fragment key={offer.key}>
                <Lot item={item} offer={offer} source={source(temporary.has(offer.key))}
                  supplier={catalog.suppliers[offer.index]} value={limits.get(offer.key) ?? {}} onChange={changeLimit}/>
                {temporary.has(offer.key) && <button type="button" onClick={() => remove(offer.key)}>Убрать предложение</button>}
              </React.Fragment>)}
              <button type="button" onClick={() => { setResult(null); setSeed(item.key); }}>Ввести цену · {item.label}</button>
            </div>)}
            {arrange.length > limit && <button type="button" onClick={() => setLimit(limit + page)}>Ещё позиции</button>}
          </details>
          {!only && <label className="mb-strict"><input type="checkbox" checked={strict} onChange={event => update({ strict: event.target.checked })}/>
            Только с указанным наличием</label>}
          <button type="button" className="mb-run" onClick={calculate}>Рассчитать докупку</button>
        </>}
      </div>}
      {result?.catalog === catalog && <Comparison result={result.calculation} queue={queue} grams={grams} money={money} revise={top}/>}
      {!!(market.ignored + (catalog.ignored ?? 0)) && <small className="warn">Пропущено закупок без точных цен, дат или фасовок · {market.ignored + (catalog.ignored ?? 0)}</small>}
      <details className="sp-help"><summary>Как считаем покупку</summary>
        <p>Берём точный дефицит табака по каждому аромату на весь план. Дни запаса и прогноз не добавляем. Остаток после смены показан только для докупаемых позиций.</p>
        <p>Сравниваем полные комплекты целых партий. Считаем цену по каждой фасовке один раз. Минимум, скидку и доставку проверяем отдельно для каждого поставщика. Лишнюю партию ради порога не добавляем.</p>
        <p>Берём последнюю датированную покупку в этой точке для поставщика, позиции и фасовки. Предложение на ту же пачку заменяет прошлую цену в этом подборе. Без строгого отбора неизвестное наличие допускаем без ограничения.</p>
      </details>
      {Object.keys(draft).length > 0 && <button type="button" onClick={() => { setDraft({}); setResult(null); }}>Сбросить условия подбора</button>}
    </>}
  </div>;
}

export default function ShiftSupply({ plan, inputs, queue, back, measure, grams, money, station, checkFresh, ...props }) {
  const needs = useMemo(() => shiftNeeds(plan), [plan]);
  const order = useMemo(() => shiftOrder(plan, inputs), [plan, inputs]);
  const gate = event => {
    if (!checkFresh()) { event.preventDefault(); event.stopPropagation(); }
  };
  return <section className="sp-supply supplier-baskets mb-form" aria-label="Докупить к смене"
    onClickCapture={gate} onChangeCapture={gate} onSubmitCapture={gate}>
    <div className="sp-line sp-order-nav">
      <button type="button" onClick={back}>{queue ? '← К очереди' : '← К плану'}</button>
      <small>{station.profile.venue || 'Заведение'}</small>
    </div>
    <strong className="sb-title">Докупить к смене</strong>
    <small>Без заказа и списаний. Ввод действует до закрытия окна плана.</small>
    {needs.issue ? <p role="alert">{needs.issue}</p> : needs.unknown ? <div className="sp-row">
      <b>Сначала проверьте остатки</b>
      <p>Без точных замеров нельзя определить, сколько докупать на всю смену.</p>
      {needs.unknown.some(item => item.issue) && <p>Сверьте название, бренд и линейку в составе чаши и на полке.</p>}
      {needs.unknown.map(item => <div key={item.key}>
        <small className="warn">{item.label} · {item.problem}</small>
        {['unmeasured', 'invalid'].includes(item.stockIssue) &&
          <button type="button" onClick={() => measure(item.key)}>К замеру · {item.label}</button>}
      </div>)}
    </div> : <Buying {...props} needs={needs} queue={order} grams={grams} money={money} station={station}/>}
  </section>;
}
