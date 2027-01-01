import React, { useState } from "react";
import "./closed-period.css";

const number = new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 2 });
const rubles = value => number.format(value) + " ₽";
const date = new Intl.DateTimeFormat("ru-RU", { day: "2-digit", month: "2-digit", year: "numeric" });
const time = new Intl.DateTimeFormat("ru-RU", { hour: "2-digit", minute: "2-digit" });

function closedStamp(period) {
  const raw = period.closedAt;
  if (typeof raw !== "string") return "Дата не указана";
  // Old entries may contain only a calendar date, with no closing time.
  const dayOnly = /^\d{4}-\d\d-\d\d$/.test(raw);
  const moment = new Date(dayOnly ? raw + "T12:00:00" : raw);
  if (!Number.isFinite(moment.getTime())) return "Дата не указана";
  return date.format(moment) + (dayOnly ? "" : " · " + time.format(moment));
}

export function periodLabels(history) {
  const stamps = history.map(closedStamp);
  const seen = new Set(), repeated = new Set();
  for (const stamp of stamps) {
    if (seen.has(stamp)) repeated.add(stamp);
    seen.add(stamp);
  }
  // Several closures in one minute or older entries with dates only.
  return stamps.map((stamp, i) => repeated.has(stamp) ? stamp + " №" + (i + 1) : stamp);
}

function CopyTotals({ text }) {
  const [notice, setNotice] = useState("");
  const copy = async () => {
    setNotice("pending");
    try {
      await navigator.clipboard.writeText(text);
      setNotice("copied");
    } catch { setNotice("manual"); }
  };
  return <>
    <button type="button" className="period-copy" disabled={notice === "pending"} onClick={copy}>
      {notice === "copied" ? "Скопировано ✓" : "Скопировать итоги"}
    </button>
    {notice === "manual" && <>
      <p role="status">Буфер недоступен. Выделите текст и скопируйте вручную.</p>
      <textarea aria-label="Текст итогов" className="ta" rows={6} value={text} readOnly onFocus={e => e.target.select()} />
    </>}
  </>;
}

// Use only the selected snapshot. The live shelf, prices and till belong
// to the next period, and older backups may lack some of these aggregates.
export default function ClosedPeriod({ history, labels, start, venue, reportAmount }) {
  const [selection, select] = useState(start);
  const index = Math.min(selection, history.length - 1);
  const h = history[index];
  const rows = [];
  const add = (label, value) => rows.push([label, value]);
  const amount = (grams, rub, part) => Number.isFinite(rub)
    ? reportAmount(grams, rub, part) : number.format(grams) + " г";
  const partial = h.unmeasuredCount > 0;
  if (Number.isFinite(h.total)) add("Себестоимость чаши", rubles(h.total));
  if (Number.isFinite(h.price) && h.price > 0) {
    add("Цена в меню", rubles(h.price));
    if (Number.isFinite(h.fc)) add("Food cost", number.format(h.fc) + "%");
  }
  // Earlier snapshots used zero for both an empty field and a real zero.
  if (Number.isSafeInteger(h.factHookahs) && (h.factHookahs > 0 || h.salesRecorded)) {
    add("По кассе", number.format(h.factHookahs) + " шт.");
  }
  if (!partial && h.factHookahs > 0 && Number.isFinite(h.factGrams)) {
    add("Закладка", number.format(h.factGrams) + " г");
  }
  if (Number.isFinite(h.usedG)) {
    add(partial ? "По замерам" : "Расход", amount(h.usedG, h.usedRub, h.priceCoverage?.used));
  }
  if (Number.isFinite(h.stockG)) {
    add(partial ? "Расчётный остаток" : "Остаток", amount(h.stockG, h.stockRub, h.priceCoverage?.stock));
  }
  if (Number.isFinite(h.menuOver?.grams)) {
    add("Сверх рецептов", number.format(h.menuOver.grams) + " г / " +
      (Number.isFinite(h.menuOver.rubles) ? rubles(h.menuOver.rubles) : "нет цены"));
  }
  const sold = h.soldMenu;
  const menuAvailable = sold && [sold.revenue, sold.cost, sold.remaining, sold.foodCost].every(Number.isFinite);
  if (menuAvailable) {
    add("Выручка по меню", rubles(sold.revenue));
    add("Затраты по рецептам", rubles(sold.cost));
    add("Food cost меню", number.format(sold.foodCost) + "%");
    add("После себестоимости", rubles(sold.remaining));
    if (Number.isFinite(sold.afterCount)) add("С учётом замеров табака", rubles(sold.afterCount));
  }
  const notes = [
    menuAvailable && "Меню по ценам на момент закрытия, без скидок. Уголь, чаши и расходники по плану. Аренда, зарплаты и налоги не учтены.",
    partial && "Без замера · " + number.format(h.unmeasuredCount) + " поз.",
    h.preliminary && "Себестоимость предварительная.",
    !rows.length && "Нет сохранённых показателей.",
  ].filter(Boolean);
  const duration = Number.isFinite(h.days) && h.days > 0 ? " · " + number.format(h.days) + " дн." : "";
  const text = ["FOOD COST · " + venue, "Закрыт " + labels[index] + duration,
    ...rows.map(([label, value]) => label + " · " + value), ...notes].join("\n");
  return <div className="period-report">
    <div className="period-place"><b>{venue}</b><span>{index + 1} из {history.length}</span></div>
    {history.length > 1 ? <div className="period-nav">
      <button type="button" aria-label="Предыдущий период" disabled={index === history.length - 1}
        onClick={() => select(index + 1)}>‹</button>
      <label className="period-picker">
        <span aria-hidden="true">{closedStamp(h)}</span>
        <select aria-label="Выбрать период" value={index} onChange={event => select(Number(event.target.value))}>
          {labels.map((stamp, i) => <option key={i} value={i}>{stamp}</option>)}
        </select>
      </label>
      <button type="button" aria-label="Следующий период" disabled={index === 0}
        onClick={() => select(index - 1)}>›</button>
    </div> : <div className="period-date">{labels[index]}</div>}
    <div aria-live="polite" aria-atomic="true">
      <p>{duration ? "Длительность" : "Период закрыт"}{duration}</p>
      <dl className="card">
        {rows.map(([label, value]) => <div key={label} className="row"><dt>{label}</dt><dd>{value}</dd></div>)}
      </dl>
      {notes.map(note => <p key={note} className="warn">{note}</p>)}
    </div>
    {!!rows.length && <CopyTotals key={index} text={text} />}
  </div>;
}
