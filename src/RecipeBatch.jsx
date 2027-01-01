import React from "react";
import "./recipe-batch.css";

const format = new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 6 });
const rubles = new Intl.NumberFormat("ru-RU", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const grams = amount => format.format(amount) + " г";
const money = cents => cents === null ? "—" : rubles.format(cents / 100) + " ₽";
const issues = {
  missing: "Нет совпадения. Проверьте название, бренд и линейку.",
  ambiguous: "Несколько совпадений. Уточните позицию на полке.",
  duplicate: "Одна позиция выбрана дважды. Сверьте строки рецепта.",
  line: "Линейка не подтверждена. Сверьте вручную перед переносом.",
  start: "Проверьте начальный вес в остатках.",
  weight: "Проверьте вес в приходе.",
  legacy: "Замер без бренда. Уточните позицию.",
  unmeasured: "Нет замера. Введите вес в остатках.",
  invalid: "Проверьте замер в остатках.",
  legacyPrice: "Начальный остаток без бренда. Уточните линейку.",
  opening: "Нужна цена на начало периода.",
  receipt: "Проверьте стоимость прихода.",
  price: "Проверьте цену на полке.",
};

function BatchItem({ item }) {
  return <li>
    <div className="rb-pair"><b>{item.label}</b>{item.cents !== null && <b>{money(item.cents)}</b>}</div>
    {item.issue === "line" && <div>На полке {item.shelfLabel}</div>}
    <div>{grams(item.grams)} на чашу · нужно <b>{grams(item.requiredG)}</b></div>
    {item.price !== null && <div>Цена полки · {item.price > 0 && item.price < 0.000001
      ? "<0,000001" : format.format(item.price)} ₽/г</div>}
    {item.stockG !== null && <div>Замер {grams(item.stockG)} · чаш по замеру {format.format(item.capacity)}</div>}
    {item.shortG > 0 && <strong className="rb-short">Не хватает {grams(item.shortG)}</strong>}
    {[item.issue, item.stockIssue, item.priceIssue].filter(Boolean).map(reason =>
      <div className="rb-warning" key={reason}>{issues[reason]}</div>)}
  </li>;
}

export default function RecipeBatch({ plan, value, onChange, replace }) {
  const capacityKnown = plan.capacity !== null;
  const short = plan.knownShortG > 0;
  const canFill = plan.capacity > 0 && plan.capacity <= 999 && plan.capacity !== plan.count;
  return <section className="recipe-batch" aria-label="Сверка партии">
    <div className="rb-pair">
      <b>Сколько чаш</b>
      <div className="rb-stepper">
        <button type="button" aria-label="На чашу меньше" disabled={plan.count === 1}
          onClick={() => onChange(String(plan.count ? plan.count - 1 : 1))}>−</button>
        <input aria-label="Количество чаш для сверки" inputMode="numeric" autoComplete="off" value={value}
          onChange={event => onChange(event.target.value)} aria-invalid={!!plan.error} />
        <button type="button" aria-label="На чашу больше" disabled={plan.count === 999}
          onClick={() => onChange(String(plan.count ? plan.count + 1 : 1))}>+</button>
      </div>
    </div>
    {plan.error ? <div role="alert" className="rb-short">{plan.error}</div> : <>
      <div className="rb-summary" role="status">
        <strong className={short ? "rb-short" : capacityKnown ? "rb-ok" : "rb-warning"}>
          {short ? "Не хватает " + (capacityKnown ? "" : "минимум ") + grams(plan.knownShortG)
            : capacityKnown ? "По замерам хватит" : "Запас не подтверждён"}
        </strong>
        <div>{capacityKnown ? "Максимум чаш по табаку · " + format.format(plan.capacity)
          : "Проверены замеры · " + plan.measured + " из " + plan.items.length}</div>
        <div className="rb-pair"><span>Табак · {grams(plan.requiredG)}</span><b>{money(plan.tobaccoCents)}</b></div>
        <div className="rb-pair"><span>Уголь, чаши и расходники</span><b>{money(plan.extrasCents)}</b></div>
        <div className="rb-pair rb-total"><b>План на партию</b><b>{money(plan.totalCents)}</b></div>
        {plan.totalCents === null && <div className="rb-warning">{plan.extrasCents === null
          ? "Проверьте параметры расчёта." : "Для итога проверьте состав и цены ниже."}</div>}
      </div>
      {canFill && <button className="rb-max" type="button" onClick={() => onChange(String(plan.capacity))}>
        Взять максимум · {plan.capacity}
      </button>}
      <ol>{plan.items.map((item, index) => <BatchItem key={index} item={item}/>)}</ol>
      <details>
        <summary>Как посчитано</summary>
        <p>Потребность равна весу на чашу, умноженному на число чаш. Запас берём из замеров этой точки.
          Излишки одного аромата не покрывают нехватку другого.</p>
        <p>Для табака берём среднюю цену полки. Остальные затраты берём из расчёта заведения.
          Итог округляем один раз на всю партию. Разницу в копейках распределяем между строками.</p>
      </details>
      <p>{replace ? "Заменится состав в расчёте одной чаши." : "Перенос сохранит в расчёте только одну чашу."}
        {" "}Остатки и продажи не изменятся.</p>
    </>}
  </section>;
}
