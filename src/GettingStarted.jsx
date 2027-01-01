import React from "react";
import "./getting-started.css";

export const GUIDE_TITLE = "foodcost-guide-title";
export const GUIDE_REGION = "foodcost-guide";

export const guideTargets = {
  invoice: { tab: "stock", id: "foodcost-invoice" },
  receipt: { tab: "stock", id: "foodcost-receipt" },
  opening: { tab: "inv", id: "foodcost-opening-stock" },
  inventory: { tab: "inv", id: "foodcost-inventory" },
  purchasing: { tab: "inv", id: "foodcost-purchasing", fallback: "foodcost-inventory" },
  suppliers: { tab: "inv", id: "foodcost-suppliers", fallback: "foodcost-inventory" },
  cost: { tab: "cost", id: "foodcost-cost" },
  target: { tab: "cost", id: "foodcost-target" },
  sales: { tab: "cost", id: "foodcost-sales-plan" },
  mix: { tab: "cost", id: "foodcost-mix" },
  menu: { tab: "cost", id: "foodcost-menu", fallback: "foodcost-mix" },
  report: { tab: "rep", id: "foodcost-report" },
  history: { tab: "rep", id: "foodcost-history" },
  closing: { tab: "inv", id: "foodcost-close-period", fallback: "foodcost-inventory" },
  venues: { sheet: "venues" },
  backups: { sheet: "profile", id: "foodcost-backups" },
  community: { tab: "rep", id: "foodcost-community" },
};

export const guideSteps = [
  {
    title: "Внесите закупки",
    tab: "stock",
    instructions: [
      "В «1 Приход» загрузите Excel, CSV или PDF с текстом. Сверьте колонки и строки в предпросмотре и добавьте поставку.",
      "В «Ароматы из Миксолога» найдите бренд и линейку или введите партию вручную. Укажите поставщика, вес, цену и число пачек.",
    ],
    actions: [["К загрузке накладной", "invoice"], ["К ручному приходу", "receipt"]],
  },
  {
    title: "Заведите и пересчитайте полку",
    tab: "inv",
    instructions: [
      "В «2 Остатки» внесите вес и цену табака, который уже был на полке в начале периода. Добавьте позиции вручную или загрузите таблицу.",
      "До замеров и продаж можно переместить часть начального остатка между своими заведениями. Проверьте бренд и обе точки перед подтверждением. История и отмена доступны в «Перемещениях».",
      "В «Совместной инвентаризации» разделите полку между коллегами. Каждый заполнит свой лист в Food Cost. Сверьте коды и примите только нужные замеры.",
      "Укажите длину периода и фактический вес каждого аромата. Для большой полки скачайте шаблон замеров и загрузите заполненный CSV. По разнице видно, сколько табака ушло.",
    ],
    actions: [["К начальным остаткам", "opening"], ["К остаткам по ароматам", "inventory"]],
  },
  {
    title: "Спланируйте закупку",
    tab: "inv",
    instructions: [
      "После замеров откройте «Что заказать» и задайте запас в днях. По расходу и остаткам Food Cost рассчитает вес, количество целых пачек при известной фасовке и стоимость по имеющимся ценам.",
      "В «Ценах поставщиков» сравните прошлые закупки по аромату и фасовке. Раздел появится, когда внесёте поставку с поставщиком и датой.",
      "Нажмите «Сравнить заказ с доставкой» и укажите условия поставщиков. Суммы можно сравнить, когда известны цены и фасовки всех позиций заказа.",
    ],
    actions: [["К плану закупки", "purchasing"], ["К ценам поставщиков", "suppliers"]],
  },
  {
    title: "Рассчитайте себестоимость чаши",
    tab: "cost",
    instructions: [
      "В «3 Расчёт» выберите модель чаши или введите вес вручную. Укажите цену грамма, уголь, расходы на чаши и расходники, число продаж за месяц.",
      "Введите цену продажи и целевой food cost. Сверьте долю себестоимости в цене, сумму, которая остаётся с чаши, и бюджет станции на месяц.",
    ],
    actions: [["К параметрам расчёта", "cost"], ["К цели по себестоимости", "target"], ["К плану продаж", "sales"]],
  },
  {
    title: "Соберите микс и меню чаш",
    tab: "cost",
    instructions: [
      "В «Себестоимости микса» добавьте ароматы с полки или вставьте рецепт в граммах из Миксолога. Введите вес каждого и нажмите «Пересчитать микс на чашу», чтобы сохранить пропорции.",
      "Сохраните чашу в меню с названием и ценой продажи. Food Cost пересчитает её себестоимость при изменении цен на полке.",
    ],
    actions: [["К расчёту микса", "mix"], ["К меню чаш", "menu"]],
  },
  {
    title: "Соберите отчёт и закройте период",
    tab: "rep",
    instructions: [
      "Если ведёте меню, внесите продажи в «2 Остатки → Контроль склада → План и факт». В «4 Отчёт» сравните вклад рецептов и проверьте, как замеры табака меняют результат.",
      "В «4 Отчёт» скопируйте текст для управляющего или скачайте CSV по ароматам. При необходимости отправьте итоги в базу ТБФ. Неподтверждённую отправку можно повторить из очереди.",
      "Когда сверите замеры и расчёт, закройте период в «2 Остатки». Фактические остатки станут начальными для нового периода, а итоги появятся в истории и динамике отчёта.",
      "В «4 Отчёт → Журнал действий» проверьте операции текущего заведения. Можно вернуться к открытому листу замеров или просмотреть итоги периода.",
    ],
    actions: [["К отчёту", "report"], ["К закрытию периода", "closing"], ["К динамике по периодам", "history"]],
  },
  {
    title: "Разделите заведения и сохраните копию",
    instructions: [
      "В «Профиль → Заведения» добавляйте и переключайте адреса. У каждого своя полка, меню и отчёты. Если площадок несколько, сравните их в одном списке.",
      "В «4 Отчёт → Сводка сети по периодам» выберите день закрытия и число дней. Для общего food cost нужны хотя бы две точки с продажами по меню, ценами и полными замерами.",
      "В «Расчёты и копии» проверьте статус хранения на устройстве и в Telegram. Здесь можно скачать копию всех заведений и позже открыть её с предпросмотром.",
    ],
    actions: [["К списку заведений", "venues"], ["К копиям расчётов", "backups"], ["К сообществу ТБФ", "community"]],
  },
];

const storagePrefix = "foodcost:getting-started:v1:";
const guideStatuses = new Set(["offered", "active", "paused", "complete"]);

export function guidePreferenceKey(profile) {
  if (!profile?.consent) return null;
  return storagePrefix + (profile.tgId || profile.createdAt || "local");
}

export function readGuideProgress(key) {
  if (!key) return null;
  try {
    const progress = JSON.parse(window.localStorage.getItem(key));
    if (guideStatuses.has(progress?.status) && Number.isInteger(progress.step) &&
      progress.step >= 0 && progress.step <= guideSteps.length) return progress;
  } catch { /* Preferences storage is optional. */ }
  return null;
}

export function saveGuideProgress(key, progress) {
  if (!key) return;
  try {
    if (progress) window.localStorage.setItem(key, JSON.stringify(progress));
    else window.localStorage.removeItem(key);
  } catch { /* The guide is available for this session. */ }
}

export function guideLaunch(location, telegram) {
  const destination = Object.values(guideTargets).find(target => target.tab && location.hash === `#${target.id}`);
  const search = new URLSearchParams(location.search);
  const hash = new URLSearchParams(location.hash.slice(1));
  const start = telegram?.initDataUnsafe?.start_param || search.get("startapp") ||
    search.get("tgWebAppStartParam") || hash.get("tgWebAppStartParam");
  return { destination, direct: !!(destination || (start && start !== "pilot")) };
}

export default function GettingStarted({ index, demo, hasMeasurements, hasSupplierPrices, hasMenu, hasSalesPlan,
  supportAvailable, onStep, onPause, onFinish, onTarget }) {
  const step = guideSteps[index - 1];
  const final = index === guideSteps.length;
  const alternatives = {
    purchasing: hasMeasurements ? null : ["К замерам для закупки", "inventory"],
    closing: hasMeasurements ? null : ["К замерам для закрытия периода", "inventory"],
    suppliers: hasSupplierPrices ? null : ["К вводу поставщика", "receipt"],
  };

  return <section id={GUIDE_REGION} className="food-guide" aria-label="Знакомство с Food Cost">
    <div className="food-guide-heading">
      {step && <p className="food-guide-count">Шаг {index} из {guideSteps.length}</p>}
      <h2 id={GUIDE_TITLE} tabIndex={-1}>{step?.title ?? "Первое знакомство"}</h2>
    </div>
    {step ? <>
      {step.instructions.map(instruction => <p key={instruction}>{instruction}</p>)}
      {hasSalesPlan && step.actions.some(([, target]) => target === "sales") &&
        <p>В «Плане продаж» сравните цены и результат смены. В Telegram этот инструмент можно открыть до конца дня после подтверждённого просмотра рекламы.</p>}
      {final && <p>В разделе «Табак без фильтра» есть Миксолог и канал сообщества.
        {supportAvailable && " Кнопка «Поддержать Food Cost» открывает рекламный ролик по желанию."}</p>}
      <div className="food-guide-links">
        {step.actions.filter(([, target]) => (target !== "menu" || hasMenu) && (target !== "sales" || hasSalesPlan)).map(action => {
          const [label, target] = alternatives[action[1]] ?? action;
          return <button key={action[1]} type="button" className="food-guide-link"
            onClick={event => onTarget(event, guideTargets[target])}>{label}</button>;
        })}
      </div>
    </> : <>
      <p>Пройдите путь от первой накладной до отчёта. Попробуйте изменить цифры в учебном примере, чтобы увидеть, как меняется себестоимость. К шагам можно вернуться по кнопке «?» вверху.</p>
      {demo}
    </>}
    <div className="food-guide-controls">
      {step && <button type="button" className="food-guide-quiet" onClick={() => onStep(index - 1)}>Назад</button>}
      <button type="button" className="food-guide-quiet" onClick={onPause}>{step ? "Свернуть" : "Позже"}</button>
      <button type="button" className="food-guide-primary" onClick={final ? onFinish : () => onStep(index + 1)}>
        {final ? "Завершить знакомство" : step ? "Следующий шаг" : "Начать знакомство"}
      </button>
    </div>
  </section>;
}
