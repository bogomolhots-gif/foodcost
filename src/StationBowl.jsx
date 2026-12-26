import React, { useEffect, useId, useMemo, useRef, useState } from "react";
import { computeMixQuote, nonnegativeDecimal } from "./calc.js";
import { Finder, Notice } from "./StationCatalog.jsx";
import {
  acceptsGrams, bowlShapes, capacityText, fetchBowls, findBowls, gramsText, initialGrams, readBowl, weighRecipe,
} from "./station-catalog.js";

const rubles = new Intl.NumberFormat("ru-RU", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const palettes = {
  phunnel: ["#87c6ef", "#3479bc", "#184c8d"],
  killer: ["#e6ab83", "#aa573a", "#782e20"],
  turkish: ["#efce97", "#c18144", "#83431b"],
  alien: ["#cebbf6", "#8771bc", "#513c85"],
  classic: ["#7cd6cb", "#379f93", "#105968"],
};

// Profiles illustrate the geometry only. Catalogue ranges come exclusively from
// the shared specification, not from a guessed capacity or a colour variation.
export function BowlGlyph({ shape = "phunnel", size = 68 }) {
  const id = useId().replaceAll(":", "");
  const [light, base, deep] = palettes[shape] || palettes.classic;
  const flat = shape === "alien";
  const straight = ["killer", "egyptian"].includes(shape);
  const funnel = ["phunnel", "alien", "vortex"].includes(shape);
  const cup = flat ? "M9 29Q15 49 43 51L57 51Q85 49 91 29Z"
    : straight ? "M13 29L15 51Q17 61 43 64H57Q83 61 85 51L87 29Z"
    : "M10 29Q14 56 41 61H59Q86 56 90 29Z";
  const radius = flat ? 41 : straight ? 37 : 40;
  return <svg viewBox="0 0 100 112" width={size} height={size * 1.12}
    className="fc-bowl-glaze" aria-hidden="true" focusable="false">
    <defs>
      <linearGradient id={id + "clay"} x1="0" x2="1" y1="0" y2=".18">
        <stop stopColor={deep}/><stop offset=".24" stopColor={base}/><stop offset=".48" stopColor={light}/>
        <stop offset=".74" stopColor={base}/><stop offset="1" stopColor={deep}/>
      </linearGradient>
      <linearGradient id={id + "inside"} x1="0" x2=".2" y1="0" y2="1">
        <stop stopColor={deep}/><stop offset="1" stopColor={base}/>
      </linearGradient>
      <clipPath id={id + "cup"}><path d={cup}/></clipPath>
    </defs>
    <ellipse cx="50" cy="99" rx="26" ry="5.6" fill="#152342" opacity=".14"/>
    <path d="M37 46H63Q57 64 62 76L69 94Q69 101 50 101Q31 101 31 94L38 76Q43 64 37 46"
      fill={'url(#' + id + 'clay)'}/>
    <path d="M36 82Q50 91 64 82 M34 89Q50 98 66 89" fill="none" stroke="#fff" opacity=".28" strokeWidth="1.6"/>
    <path d="M37 49H63L60 66Q50 70 40 66Z" fill={deep} opacity=".35"/>
    <path d={cup} fill={'url(#' + id + 'clay)'}/>
    <g clipPath={'url(#' + id + 'cup)'}>
      <path d="M9 34C17 48 78 54 93 34V22H9Z" fill={deep} opacity=".46"/>
      <path d="M7 39Q50 65 93 39" stroke={light} strokeWidth="2" fill="none" opacity=".6"/>
      <path d="M23 39Q23 50 35 55" stroke="white" opacity=".4" strokeWidth="3" strokeLinecap="round" fill="none"/>
      <path d="M61 38V47M68 38V53M75 36V46" stroke={deep} opacity=".26" strokeWidth="3" strokeLinecap="round"/>
    </g>
    <ellipse cx="50" cy="28" rx={radius} ry="15" fill={light}/>
    <ellipse cx="50" cy="28" rx={radius - 5} ry="11" fill={'url(#' + id + 'inside)'}/>
    {funnel ? <>
      <path d="M36 32L40 24H60L64 32Q53 41 36 32" fill={base}/>
      <ellipse cx="50" cy="25" rx="11" ry="5" fill={light}/>
      <ellipse cx="50" cy="25" rx="6" ry="2.8" fill={deep}/>
    </> : <g fill="#1e1515" opacity=".55">
      <ellipse cx="50" cy="27" rx="4" ry="2"/><ellipse cx="38" cy="30" rx="4" ry="2"/>
      <ellipse cx="62" cy="30" rx="4" ry="2"/><ellipse cx="50" cy="34" rx="4" ry="2"/>
    </g>}
    <path d="M22 20Q34 14 56 15" stroke="#fff" strokeWidth="2" strokeLinecap="round" opacity=".75" fill="none"/>
  </svg>;
}

function WeightForm({ model, preferred, cost, draft, shelf, onAccept, onBack }) {
  const [text, setText] = useState(() => String(initialGrams(model, preferred)).replace(".", ","));
  const [equal, setEqual] = useState(false);
  const value = nonnegativeDecimal(text);
  const ok = acceptsGrams(model, text);
  const fixed = model.min === model.max;
  const blank = draft?.length && draft.every(part => !String(part.grams ?? "").trim());
  const parts = draft && ok ? weighRecipe(draft, value, equal || blank) : null;
  const total = ok && cost && (draft ? (parts ? computeMixQuote(parts, shelf, cost).total : null) :
    cost.avgGram * value + cost.coal + cost.bowls + cost.supplies);
  const previous = cost && (draft ? computeMixQuote(draft, shelf, cost).total : cost.total);
  const delta = Number.isFinite(previous) && Number.isFinite(total) ? total - previous : null;
  const range = [model.min, initialGrams(model), model.max];
  const submit = ok && (!draft || parts);
  const step = by => setText(String(Math.round(value * 10 + by) / 10).replace(".", ","));
  return <form className="fc-weigh" onSubmit={event => {
    event.preventDefault();
    if (submit) onAccept(readBowl(model), String(value), parts);
  }}>
    <button className="fc-back" type="button" onClick={onBack}>‹ Все чаши</button>
    <div className="fc-model">
      <BowlGlyph size={94} shape={model.shape}/>
      <div className="fc-detail-title">
        <small>{model.brand}</small>
        <strong>{model.model}</strong>
        <span>{bowlShapes[model.shape]} · {capacityText(model)}</span>
        {model.material && <small>{model.material}</small>}
      </div>
    </div>
    {!fixed && <>
      <label htmlFor="fc-scale" className="fc-caption">Вес на одну чашу</label>
      <div className="fc-counter">
        <button type="button" aria-label="Уменьшить вес на 0,1 г" onClick={() => step(-1)}
          disabled={!ok || value <= model.min}>−</button>
        <div><input id="fc-scale" maxLength={7} inputMode="decimal" value={text} aria-invalid={!ok}
          onChange={event => setText(event.target.value)} /><span>г</span></div>
        <button type="button" aria-label="Увеличить вес на 0,1 г" onClick={() => step(1)}
          disabled={!ok || value >= model.max}>+</button>
      </div>
      <div className="fc-stops">
        {[...new Set(range)].map(amount => <button key={amount} type="button" aria-pressed={value === amount}
          onClick={() => setText(String(amount).replace(".", ","))}>{gramsText(amount)}</button>)}
      </div>
      {!ok && <p className="fc-hint fc-error" role="alert">Укажите от {model.min} до {model.max} г с точностью до 0,1 г.</p>}
    </>}
    {draft && draft.length > 1 && <div className="fc-distribute">
      {!blank && <label><input type="checkbox" checked={equal} onChange={event => setEqual(event.target.checked)} />
        Разделить поровну</label>}
      <p className="fc-hint">{equal || blank ? "Разделим вес поровну с округлением до 0,1 г." :
        "Сохраним пропорции состава с точностью до 0,1 г."}</p>
    </div>}
    {draft && ok && !parts && <p className="fc-hint fc-error" role="alert">Укажите вес каждого аромата или разделите вес поровну.</p>}
    {parts && <ul className="fc-allocation">{parts.map(part => <li key={part.key}>
      <span>{part.label}</span><b>{gramsText(Number(part.grams))}</b></li>)}</ul>}
    {Number.isFinite(total) && <div className="fc-preview" aria-live="polite">
      <span>{draft ? "Себестоимость микса" : "Себестоимость чаши"}
        {delta !== null && Math.abs(delta) >= .005 && <small>{delta > 0 ? "+" : "−"}{rubles.format(Math.abs(delta))} ₽ к текущей</small>}</span>
      <b>{rubles.format(total)} ₽</b>
    </div>}
    <button type="submit" className="fc-submit" disabled={!submit}>
      {draft ? "Пересчитать микс" : "Установить вес"}{ok && " · " + gramsText(value)}
    </button>
    <p className="fc-hint">{draft ? "Изменится только этот состав." :
      "Это норма для текущего заведения. Цены закупки чаш и составы в меню сохранятся."}
      {model.source && <> {model.official ? "Производитель" : "Источник"} — {model.source}.</>}</p>
  </form>;
}

export default function StationBowl({ preferred, selected, draft, cost, shelf, onAccept }) {
  const [query, setQuery] = useState("");
  const [shape, setShape] = useState("");
  const [weight, setWeight] = useState("");
  const [page, setPage] = useState(12);
  const [model, setModel] = useState(null);
  const [items, setItems] = useState([]);
  const [retry, setRetry] = useState(0);
  const [busy, setBusy] = useState(true);
  const panel = useRef(null);

  useEffect(() => {
    const controller = new AbortController();
    fetchBowls(controller.signal)
      .then(rows => { if (!controller.signal.aborted) setItems(rows); })
      .catch(() => { if (!controller.signal.aborted) setItems([]); })
      .finally(() => { if (!controller.signal.aborted) setBusy(false); });
    return () => controller.abort();
  }, [retry]);

  const results = useMemo(() => findBowls(items, query, shape, weight), [items, query, shape, weight]);
  const featured = !weight && !shape && !query && items.find(item => item.id === selected?.id);
  const models = featured ? [featured, ...results.filter(item => item !== featured)] : results;
  const invalid = !!weight && !/^(?:\d{1,3}(?:[.,]\d?)?)$/u.test(weight);
  function open(item) {
    setModel(item);
    requestAnimationFrame(() => {
      const dialog = panel.current?.closest(".sheet");
      if (dialog) dialog.scrollTop = 0;
      panel.current?.querySelector(item ? ".fc-back" : ".fc-search input")?.focus({ preventScroll: true });
    });
  }

  return <div className="fc-pane" ref={panel}>
    {model ? <WeightForm model={model} preferred={weight || preferred} draft={draft} cost={cost}
      shelf={shelf} onAccept={onAccept} onBack={() => open(null)}/>
    : busy ? <Notice>Загружаем чаши из Миксолога…</Notice>
    : !items.length ? <Notice retry={() => { setBusy(true); setRetry(value => value + 1); }}>
      Каталог чаш не загрузился. Введите вес вручную в расчёте или повторите поиск.
    </Notice>
    : <>
      <Finder label="Поиск чаши" placeholder="Например, Облако или UPG" value={query} onChange={value => {
        setQuery(value); setPage(12);
      }}/>
      <div className="fc-filters">
        <select aria-label="Форма чаши" value={shape} onChange={event => { setShape(event.target.value); setPage(12); }}>
          <option value="">Любая форма</option>
          {Object.entries(bowlShapes).filter(([id]) => items.some(item => item.shape === id)).map(([id, title]) =>
            <option key={id} value={id}>{title}</option>)}
        </select>
        <input aria-label="Вместимость в граммах" placeholder="Вес, г" maxLength={6} inputMode="decimal"
          aria-invalid={invalid} value={weight} onChange={event => { setWeight(event.target.value); setPage(12); }}/>
      </div>
      {invalid ? <Notice>Введите вес в граммах с точностью до 0,1 г.</Notice>
      : !models.length ? <Notice>Нет подходящей чаши. Измените форму, вес или запрос.</Notice>
      : <>
        <div className="fc-match"><small>Найдено {models.length}</small><small>Вес по спецификации</small></div>
        <div className="fc-results">
          {models.slice(0, page).map(item => <button key={item.id} className="fc-variant" type="button"
            onClick={() => open(item)}>
            <BowlGlyph shape={item.shape} size={38}/>
            <span className="fc-copy">
              <small>{item.brand}</small><strong>{item.model}</strong>
              <small>{bowlShapes[item.shape]}{item.id === selected?.id && " · Выбрана"}</small>
            </span>
            <b className="fc-capacity">{capacityText(item)}</b>
          </button>)}
        </div>
        {page < models.length && <button type="button" className="fc-more" onClick={() => setPage(count => count + 12)}>
          Показать ещё {Math.min(12, models.length - page)}
        </button>}
        <p className="fc-hint">Рисунки показывают форму. Фактический вес можно уточнить при выборе.</p>
      </>}
    </>}
  </div>;
}
