import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { foodPilotLaunch } from "./food-pilot.js";
import { receiptTotals, searchFlavors, shelfMatch } from "./station-catalog.js";
import { compareReceipt, receiptBenchmarks } from "./receipt-comparison.js";
import "./station-catalog.css";

const rubles = new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 2 });
const rate = new Intl.NumberFormat("ru-RU", { minimumFractionDigits: 2, maximumFractionDigits: 5 });
const cents = new Intl.NumberFormat("ru-RU", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const doseFormat = new Intl.NumberFormat("ru-RU", { maximumSignificantDigits: 15 });
const gramPrice = value => value > 0 && value < 0.00001 ? "<0,00001" : rate.format(value);

export function CatalogIcon({ bowl = false }) {
  return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round"
    strokeLinejoin="round" width="22" height="22" aria-hidden="true">
    {bowl ? <>
      <ellipse cx="12" cy="5.5" rx="8.5" ry="3" />
      <path d="M3.5 5.5c0 3.8 2 6.7 6.5 7.7l-2 7.3q4 1.8 8 0l-2-7.3c4.5-1 6.5-3.9 6.5-7.7" />
    </> : <>
      <circle cx="10.5" cy="10.5" r="7" /><path d="M16 16l5 5M8 11l2 2 3.5-4" />
    </>}
  </svg>;
}

export function CatalogButton({ title, note, onClick, bowl, quiet }) {
  return <button type="button" className={"fc-lookup" + (quiet ? " fc-lookup-quiet" : "")}
    onClick={onClick} aria-haspopup="dialog" aria-label={title}>
    <CatalogIcon bowl={bowl} />
    <span><strong>{title}</strong>{note && <small>{note}</small>}</span>
    <svg viewBox="0 0 12 20" fill="none" stroke="currentColor" width="10" height="15" aria-hidden="true">
      <path d="M2 2l8 8-8 8" strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" />
    </svg>
  </button>;
}

export function Finder({ label, placeholder, onChange, value }) {
  const box = useRef(null);
  return <label className="fc-search">
    <CatalogIcon />
    <input ref={box} type="search" aria-label={label} autoComplete="off" autoCorrect="off" maxLength={80}
      placeholder={placeholder} value={value} onChange={event => onChange(event.target.value)} />
    {value && <button type="button" aria-label="Очистить поиск" onClick={event => {
      event.preventDefault();
      onChange("");
      box.current?.focus();
    }}>×</button>}
  </label>;
}

export function Notice({ children, retry }) {
  return <div className="fc-notice" role="status">
    <p>{children}</p>
    {retry && <button type="button" className="fc-back" onClick={retry}>Повторить поиск</button>}
  </div>;
}

function Change({ label, delta }) {
  const sign = delta < 0 ? "−" : delta > 0 ? "+" : "";
  return <div><small>{label}</small>
    <b className={delta < 0 ? "fc-saving" : delta > 0 ? "fc-increase" : ""}>
      {sign}{cents.format(Math.abs(delta))} ₽
    </b></div>;
}

function Benchmark({ title, reference, result, dose }) {
  return <div className="fc-benchmark">
    <div className="fc-benchmark-title"><strong>{title}</strong>
      {result && <b>{gramPrice(reference.rate)} ₽/г</b>}
    </div>
    {reference?.date && <small>{reference.carried ? "Дата в истории" : "Дата закупки"} · {reference.date.split("-").reverse().join(".")}</small>}
    {result ? <div className="fc-changes">
      <Change label="На партию" delta={result.batch.delta} />
      {result.bowl && <Change label={"Чаша · " + dose + " г"} delta={result.bowl.delta} />}
    </div> : <small>{reference?.issue || (reference ? "Слишком большая сумма для сравнения." : "Нет сохранённой цены покупки.")}</small>}
  </div>;
}

function PriceComparison({ reference, total, purchaseDate }) {
  const { shelf, purchase, bowlG, hasUndated, damaged } = reference;
  const current = compareReceipt(total, shelf, bowlG);
  const previous = compareReceipt(total, purchase, bowlG);
  const dose = bowlG ? doseFormat.format(bowlG) : "";
  const costs = result => cents.format(result.before) + " → " + cents.format(result.next) + " ₽";
  if (!current && !previous) return <p className="fc-hint">
    {shelf.issue || "Не удалось сравнить цены."} {purchase || damaged ? "Проверьте данные закупок." : "Цены прошлых закупок не найдены."}
  </p>;
  return <section className="fc-comparison" aria-label="Сравнение цены">
    <h3>Разница при новой цене</h3>
    <Benchmark title="Цена полки" reference={shelf} result={current} dose={dose} />
    <Benchmark title={purchase && !purchase.date ? "Покупка без даты" : purchase ? "Последняя с датой" : "Прошлая покупка"}
      reference={purchase} result={previous} dose={dose} />
    {hasUndated && <p>{purchase?.date ? "Есть и закупки без даты." : "Порядок закупок по датам неизвестен."}</p>}
    {purchase?.date && purchaseDate && purchase.date > purchaseDate && <p>У новой партии указана более ранняя дата.</p>}
    {damaged && <p>Неполные данные о закупках исключены.</p>}
    <p>{current?.bowl || previous?.bowl ? "В чаше только этот аромат. Плюс означает удорожание." :
      "Для сравнения на чашу проверьте вес закладки в расчёте."}</p>
    <details>
      <summary>Как посчитано</summary>
      <p>Сравниваем одинаковый вес. Стоимость округляем до копеек перед вычитанием.</p>
      {[[current, "Полка"], [previous, "Закупка"]].map(([value, name]) => value && <div key={name}>
        <b>{name}</b>
        <span>Партия · {costs(value.batch)}</span>
        {value.bowl && <span>Чаша · {costs(value.bowl)}</span>}
      </div>)}
      <p>Цена полки учитывает начальный остаток и приход. Для закупки берём оплаченные строки одного аромата и линейки.
        При равных датах используем первую запись. Доставку и расходники не добавляем.</p>
    </details>
  </section>;
}

function Receipt({ flavor, initial, onSave, onBack, PurchaseSource, forMix, shelf, comparison }) {
  const reference = useMemo(() => receiptBenchmarks(flavor, shelf, comparison), [flavor, shelf, comparison]);
  const [values, setValues] = useState(() => ({
    name: flavor.name, brand: flavor.brand, packs: "1",
    packG: initial?.packG || "", packPrice: initial?.brand === flavor.brand ? initial.packPrice : "",
    supplier: initial?.supplier || "", purchaseDate: initial?.purchaseDate || "",
  }));
  const change = patch => setValues(old => ({ ...old, ...patch }));
  const total = receiptTotals(values);
  const fields = [["packG", "В пачке, г", "100"], ["packPrice", "Цена, ₽", "950"], ["packs", "Пачек", "1"]];
  const invalid = fields.some(([key]) => !values[key].trim()) ? "" : total ? ""
    : "Укажите вес и цену больше нуля с точностью до сотых, а число пачек целым числом.";
  return <form className="fc-receipt" onSubmit={event => {
    event.preventDefault();
    if (total) onSave(values);
  }}>
    <button className="fc-back" type="button" onClick={onBack}>‹ К результатам</button>
    <div className="fc-detail-title">
      <small>{flavor.brand}</small>
      <strong>{flavor.name}</strong>
    </div>
    <p className="fc-hint">{forMix ? "На полке этой позиции нет. Добавьте фактическую поставку." :
      "Укажите закупочную цену одной пачки."}</p>
    <div className="fc-amounts">
      {fields.map(([name, label, placeholder]) => <label key={name}>
        <span>{label}</span>
        <input aria-label={label} value={values[name]} placeholder={placeholder} maxLength={14}
          inputMode={name === "packs" ? "numeric" : "decimal"} onChange={event => change({ [name]: event.target.value })} />
      </label>)}
    </div>
    <div className="fc-supplier"><PurchaseSource value={values} onChange={change} /></div>
    {invalid && <p className="fc-hint fc-error" role="alert">{invalid}</p>}
    {total && <div className="fc-preview" aria-live="polite">
      <span>{rubles.format(total.grams)} г за {rubles.format(total.price)} ₽</span>
      <b>{gramPrice(total.pricePerG)} ₽/г</b>
    </div>}
    {total && <PriceComparison total={total} reference={reference} purchaseDate={values.purchaseDate} />}
    <p className="fc-receipt-note">Полка изменится только после добавления фактической поставки.</p>
    <button className="fc-submit" type="submit" disabled={!total}>
      {forMix ? "Добавить в приход и в микс" : "Добавить в приход"}
    </button>
  </form>;
}

// Move focus as the new form is committed. A later animation frame can
// steal focus back from a field the user has already started editing.
export function useCatalogPanel(choice) {
  const panel = useRef(null);
  const previous = useRef(choice);
  useLayoutEffect(() => {
    if (previous.current === choice) return;
    previous.current = choice;
    const dialog = panel.current?.closest(".sheet");
    if (dialog) dialog.scrollTop = 0;
    panel.current?.querySelector(choice ? ".fc-back" : ".fc-search input")?.focus({ preventScroll: true });
  }, [choice]);
  return panel;
}

const emptyPage = { items: [], total: 0, offset: 0 };

export function AromaFinder({ telegram, shelf, selected, initial, onPurchase, onPick, PurchaseSource, comparison }) {
  const launch = foodPilotLaunch(telegram);
  const signed = launch?.raw;
  const [text, setText] = useState("");
  const [page, setPage] = useState(emptyPage);
  const [offset, setOffset] = useState(0);
  const [state, setState] = useState("idle");
  const [retry, setRetry] = useState(0);
  const [choice, setChoice] = useState(null);
  const panel = useCatalogPanel(choice);
  const query = text.trim();
  const ready = query.replace(/[^\p{L}\d]/gu, "").length >= 2;

  useEffect(() => {
    if (!signed || !ready) return;
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const response = await searchFlavors({ raw: signed, userId: launch.userId }, query, offset, controller.signal);
        if (controller.signal.aborted) return;
        setPage(previous => {
          if (!offset) return response;
          const listed = new Set(previous.items.map(x => x.url));
          return { ...response, items: previous.items.concat(response.items.filter(x => !listed.has(x.url))) };
        });
        setState("ok");
      } catch (error) {
        if (!controller.signal.aborted) setState(
          [401, 403].includes(error.status) ? "auth" : error.status === 429 ? "limited" : "error");
      }
    }, offset ? 0 : 280);
    return () => { controller.abort(); clearTimeout(timer); };
  }, [ready, signed, launch?.userId, query, offset, retry]);

  if (!signed || state === "auth") return <Notice>
    Поиск ароматов доступен в Telegram. Откройте Food Cost заново через бота или внесите поставку вручную.
  </Notice>;

  return <div className="fc-pane" ref={panel}>
    {choice ? <Receipt flavor={choice} initial={initial} PurchaseSource={PurchaseSource} shelf={shelf} comparison={comparison}
      onSave={onPurchase} onBack={() => setChoice(null)} forMix={!!onPick} />
    : <>
      <Finder label="Поиск по Миксологу" placeholder="Бренд, линейка или аромат" value={text} onChange={value => {
        setText(value);
        if (value.trim() !== query) {
          setOffset(0);
          setState("loading");
          setPage(emptyPage);
        }
      }} />
      {!ready ? <Notice>Введите хотя бы два символа. Например, «Элемент киви» или «Дарксайд космо».</Notice>
      : <>
        {page.items.length > 0 && <div className="fc-match">
          <small>Найдено {page.total}</small><small>Только актуальные</small>
        </div>}
        <div className="fc-results">
          {page.items.map(flavor => {
            const found = shelfMatch(flavor, shelf.rows);
            const used = found && selected?.some(part => part.key === found.key);
            const fromShelf = !!onPick && found;
            return <button type="button" key={flavor.url} disabled={used} className="fc-variant"
              onClick={() => fromShelf ? onPick(found) : setChoice(found || flavor)}>
              <span className="fc-copy">
                <small>{flavor.brandName}{flavor.line && " · " + flavor.line}</small>
                <strong>{flavor.name}</strong>
              </span>
              <span className="fc-where">{used ? "В миксе" : found ? "На полке" : "В приход"}</span>
            </button>;
          })}
        </div>
        {state === "loading" && <Notice>Ищем в Миксологе…</Notice>}
        {state === "ok" && !page.total && <Notice>Совпадений нет. Проверьте написание или внесите аромат вручную.</Notice>}
        {state === "ok" && offset + 12 < page.total && <button type="button" className="fc-more" onClick={() => {
          setState("loading");
          setOffset(offset + 12);
        }}>Показать ещё {Math.min(12, page.total - offset - 12)}</button>}
        {["error", "limited"].includes(state) && <Notice retry={() => { setState("loading"); setRetry(v => v + 1); }}>
          {state === "limited" ? "Повторите через минуту. Ручной ввод доступен." :
            "Не удалось загрузить ароматы. Поставку можно внести вручную."}
        </Notice>}
      </>}
    </>}
  </div>;
}
