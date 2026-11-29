import React, { useState } from "react";
import { nonnegativeDecimal } from "./calc.js";
import "./sales-plan.css";

const numberFormat = new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 2 });
const moscowTime = new Intl.DateTimeFormat("ru-RU", { timeZone: "Europe/Moscow", hour: "2-digit", minute: "2-digit" });
const rubles = amount => `${numberFormat.format(amount)} ₽`;

function Projection({ cost, menuPrice, example }) {
  const [quantity, setQuantity] = useState("20");
  const [scenarioPrice, setScenarioPrice] = useState("");
  const [extras, setExtras] = useState("");
  const count = nonnegativeDecimal(quantity);
  const proposed = scenarioPrice.trim() ? nonnegativeDecimal(scenarioPrice) : menuPrice;
  const fixed = extras.trim() ? nonnegativeDecimal(extras) : 0;
  const baseRevenue = menuPrice * count;
  const proposedRevenue = proposed * count;
  const spending = cost * count + fixed;
  const valid = Number.isSafeInteger(count) && proposed > 0 && fixed !== null &&
    [baseRevenue, proposedRevenue, spending].every(Number.isFinite);

  return <>
    <p className="sales-plan-copy">Себестоимость одной чаши по текущему расчёту {rubles(cost)}. Это прогноз для смены. Введённые числа используются только в этом сценарии.</p>
    {example && <p className="sales-plan-copy">Если в расчёте ещё стоят цифры из примера, подставьте свои данные перед планированием.</p>}
    <div className="sales-plan-fields">
      <label>Кальянов за смену<input inputMode="numeric" value={quantity} onChange={event => setQuantity(event.target.value)} /></label>
      <label>Цена в сценарии, ₽<input inputMode="decimal" value={scenarioPrice} placeholder={String(menuPrice)}
        onChange={event => setScenarioPrice(event.target.value)} /></label>
      <label>Прочие расходы смены, ₽<input inputMode="decimal" value={extras} placeholder="0" onChange={event => setExtras(event.target.value)} /></label>
    </div>
    {valid ? <>
      <table className="sales-plan-table" aria-label="Сравнение цен за смену">
        <thead><tr><th scope="col">За смену</th><th scope="col">Текущая цена</th><th scope="col">Сценарий</th></tr></thead>
        <tbody>
          <tr><th scope="row">Цена чаши</th><td>{rubles(menuPrice)}</td><td>{rubles(proposed)}</td></tr>
          <tr><th scope="row">Выручка</th><td>{rubles(baseRevenue)}</td><td>{rubles(proposedRevenue)}</td></tr>
          <tr><th scope="row">Остаток за смену</th><td>{rubles(baseRevenue - spending)}</td><td>{rubles(proposedRevenue - spending)}</td></tr>
        </tbody>
      </table>
      <p className="sales-plan-copy">Из выручки вычтены себестоимость всех чаш и прочие расходы, которые вы указали.</p>
    </> : <p className="sales-plan-copy" role="status">Проверьте количество, цену и расходы. Количество должно быть целым, цена выше нуля, расходы от нуля.</p>}
  </>;
}

function RewardControls({ reward, valid }) {
  const { info, busy, notice, canWatch, refresh, watch } = reward;
  const pending = info?.status === "pending" && Date.parse(info.expiresAt) > Date.now();
  const retryAt = Date.parse(info?.retryAt);
  let status;
  if (notice) status = notice;
  else if (busy) status = "Проверяем доступ к плану продаж…";
  else if (pending) status = "Текущая попытка ждёт подтверждения. Можно проверить её статус.";
  else if (retryAt > Date.now()) status = `Повторный просмотр будет доступен после ${moscowTime.format(retryAt)} по Москве.`;
  else if (info?.status === "confirmed") status = "Срок доступа закончился. Проверьте доступность нового просмотра.";
  else if (info?.status === "expired" && canWatch) status = "Можно начать новый просмотр.";
  else if (info?.status === "expired" || info?.status === "pending") status = "Срок попытки истёк. Проверьте доступность нового просмотра.";
  else if (!canWatch && info) status = "Реклама сейчас недоступна. Попробуйте позже.";

  return <>
    <p className="sales-plan-copy">Один просмотр рекламы открывает план до конца текущего дня по Москве. Доступ появится после подтверждения.</p>
    {!valid && <p className="sales-plan-copy">Проверьте себестоимость и укажите цену в меню, чтобы рассчитать план.</p>}
    {status && <p className="sales-plan-copy" role="status">{status}</p>}
    {notice && pending && !info.browserDone && <p className="sales-plan-copy">Следующий просмотр станет доступен после завершения текущей попытки.</p>}
    {canWatch ? <button type="button" className="sales-plan-watch" onClick={watch} disabled={busy || !valid}>
      Посмотреть рекламу и открыть
    </button> : <button type="button" className="sales-plan-button" onClick={refresh} disabled={busy}>
      {pending ? "Проверить подтверждение" : "Проверить доступность"}
    </button>}
  </>;
}

export default function SalesPlan({ id, reward, cost, menuPrice, example }) {
  const [open, setOpen] = useState(false);
  const valid = Number.isFinite(cost) && cost >= 0 && Number.isFinite(menuPrice) && menuPrice > 0;
  const titleId = `${id}-title`;

  const toggle = () => {
    if (!open && reward.signed) void reward.refresh();
    setOpen(!open);
  };

  return <section id={id} className="sect food-guide-target" aria-labelledby={titleId} tabIndex={-1}>
    <h2 id={titleId} className="hd">План продаж</h2>
    <div className="card sales-plan">
      <p className="sales-plan-copy">Сравните выручку и остаток за смену при двух ценах продажи.</p>
      <button type="button" className="sales-plan-button" aria-expanded={open} onClick={toggle}>
        {open ? "Свернуть план продаж" : "Открыть план продаж"}
      </button>
      {open && (!reward.signed ? <p className="sales-plan-copy">Откройте Food Cost в Telegram, чтобы получить доступ к плану продаж.</p>
        : reward.unlocked ? <>
          <p className="sales-plan-copy" role="status">План открыт до полуночи по Москве.</p>
          {valid ? <Projection cost={cost} menuPrice={menuPrice} example={example} />
            : <p className="sales-plan-copy">Проверьте себестоимость и укажите цену в меню, чтобы рассчитать план.</p>}
        </> : <RewardControls reward={reward} valid={valid} />)}
    </div>
  </section>;
}
