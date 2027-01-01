import React from "react";

const labels = {
  metadata: "Сведения о сохранении", profile: "Поля профиля",
  arrivals: "Приход", invoices: "Накладные", inv: "Остатки", prices: "Цены", menuRecipes: "Рецепты",
  mixQuote: "Состав микса", menuSales: "Продажи", bowls: "Чаши", supplies: "Расходники", history: "Периоды",
  purchaseTerms: "Условия закупки", supplierPrices: "Цены поставщиков", queue: "Отчёты", venueArchives: "Заведения",
  supplierConditions: "Доставка поставщиков",
};

export default function StorageReview({ store, status, hasProfile, onDownload, onRetry, onOpen, onConfirm, onCloud, message }) {
  const { recovery, deviceIssue } = store;
  const changed = deviceIssue === "changed";
  const quota = deviceIssue === "quota";
  const skipped = recovery?.skipped && !recovery.fromCloud && !changed ? Object.entries(recovery.skipped) : null;
  const title = changed ? "На устройстве другая версия"
    : quota ? "Не хватает места"
    : recovery?.foreign ? "На устройстве другой профиль"
    : recovery?.fromCloud ? "Открыта копия Telegram"
    : skipped ? "Сверьте восстановленные данные" : "Не удалось прочитать запись";
  const note = changed ? "Сохранённую версию не заменили. Скачайте свои правки перед переходом."
    : quota ? "Скачайте копию или освободите место и повторите сохранение."
    : recovery?.foreign ? "Чужая запись не изменена. Ваши правки останутся только в этом окне."
    : skipped ? "Открыли целые строки. Проверьте остатки и рецепты перед сохранением."
    : "Запись на устройстве не изменена. Новые правки останутся только в этом окне.";
  return <section className="storage-notice storage-review" aria-label="Данные на устройстве">
    <div role="status">
      <h2>{title}</h2>
      {status === "failed" && !changed && <p>Не удалось сохранить последние правки.</p>}
      <p>{note}</p>
      {skipped && <p className="storage-skipped">Пропущено · {skipped.map(([key, count]) => labels[key] + " " + count).join(" · ")}</p>}
      {message && <p className="warn">{message}</p>}
    </div>
    {hasProfile && <button type="button" className="storage-download" onClick={onDownload}>Скачать копию расчётов</button>}
    {changed ? <button type="button" onClick={onOpen}>Открыть сохранённую версию</button>
      : recovery ? <>
        {hasProfile && recovery.skipped && <button type="button" onClick={onConfirm}>Сохранить проверенные данные</button>}
        {store.canReadCloud && !recovery.fromCloud && <button type="button" onClick={onCloud}>Открыть копию Telegram</button>}
      </> : <button type="button" onClick={onRetry}>Повторить</button>}
  </section>;
}
