import React, { useEffect, useMemo, useRef, useState } from "react";
/* вся арифметика живёт в отдельном модуле — её покрывают тесты в src/calc.test.js */
import { n, r2, filled, unitMargin, nonnegativeDecimal, receiptFlavor, computeShelf, computeCost, priceRecipe, priceCoverage, DEFAULTS, invalidCostInputs, supplyInputIssue, tobaccoInputIssues, coalInputIssues, coalPurchasePlan } from "./calc.js";
import { readBowl, readReceiptAmount, receiptTotals, acceptsGrams } from "./station-catalog.js";
import { AromaFinder, CatalogButton } from "./StationCatalog.jsx";
import StationBowl, { BowlGlyph } from "./StationBowl.jsx";
import { canOpenStation } from "./food-start.js";
import { createStationStorage } from "./storage.js";
import StorageReview from "./StorageReview.jsx";
import { appendVenueCalculations, canReopen, exportCalculations, lastClosure, PERIOD_FIELDS, rememberInvoiceFiles, previousInvoiceMatch, readCalculations, restoreCalculations, switchVenue,
  venueComparison, venueComparisonCsv } from "./stations.js";
import { compareInvoiceImport, inferInvoiceColumns, invoiceCsvText, invoiceFingerprint, invoicePackUnit, invoicePriceBasis, invoiceUnit, invoiceUsesPacks, invoiceUsesPortions, readSpreadsheet } from "./invoice.js";
import InvoiceTable, { SheetPicker } from "./InvoiceTable.jsx";
import { chooseTableHeader, inferTableColumns, previewTableInvoice, tableOptions, tableUnit } from "./invoice-table.js";
import { previewMeasurements, stockMeasurementCsv, updateMeasurements } from "./measurement.js";
import { addOpeningStock, OPENING_HEADERS, openingStockCsv, previewOpeningStock } from "./opening-stock.js";
import { reviewMixRecipe } from "./recipe-paste.js";
import { recipeBatch } from "./recipe-batch.js";
import RecipeBatch from "./RecipeBatch.jsx";
import { readRecipeLink } from "./recipe-link.js";
import RecipeScan from "./RecipeScan.jsx";
import VenueHelp from "./VenueHelp.jsx";
import { computeMenuRecipes, menuNameKey, menuRecipe, readMenuRecipes } from "./menu.js";
import { menuReport, menuReportLines, menuTotals } from "./menu-report.js";
import MenuReport from "./MenuReport.jsx";
import { menuBasis, lossBasis } from "./menu-basis.js";
import { MenuPeriods, WorkForecast, VenueReport, PrepareReports } from "./DeferredReport.jsx";
import { useRecipeSession } from "./recipe-session.js";
import { compareCostPeriods } from "./cost-changes.js";
import { queuedReportsCsv } from "./queued-reports.js";
import { hasTelegramLaunch, openTelegramSurface } from "./telegram-surface.js";
import { interstitialBlockId, openAdsgram } from "./adsgram.js";
import { buildPurchasePlan, collectSupplierPrices, dateForPurchaseForm, supplierName, supplierOrderEstimate } from "./supplier-prices.js";
import SupplierBaskets, { shiftPricing } from "./SupplierBaskets.jsx";
import { savedSchedule, workSnapshot } from "./work-observations.js";
import GettingStarted, { GUIDE_REGION, GUIDE_TITLE, guideLaunch, guidePreferenceKey,
  guideSteps, guideTargets, readGuideProgress, saveGuideProgress } from "./GettingStarted.jsx";
import { recordFoodActivity, useFoodReward } from "./food-reward.js";
import { foodPilotLaunch, useCalculationActivity, useFirstCost, useReportInterest } from "./food-pilot.js";
import SalesPlan from "./SalesPlan.jsx";
import StockReview from "./StockReview.jsx";
import PhotoInvoice from "./PhotoInvoice.jsx";
import StationDigest from "./StationDigest.jsx";
import ClosedPeriod, { periodLabels } from "./ClosedPeriod.jsx";
import StockTransfer from "./StockTransfer.jsx";
import CountSheets from "./CountSheets.jsx";
import { trackCountEdits } from "./count-sheets.js";
import ActivityLog from "./ActivityLog.jsx";
import { measurementAction, receiptAction, withAction, withSheetAction } from "./activity-log.js";
import { closingDay } from "./closing-day.js";
import { readMenuSales, reconcileMenu } from "./stock-review.js";
import { readDraftTable } from "./draft-table.js";

/* ══════════════════════════════════════════════════════════
   FOOD COST · СТАНЦИЯ
   Профиль → 1 Приход → 2 Остатки → 3 Расчёт → 4 Отчёт

   ⚙️  ПЕРЕД ЗАПУСКОМ: впишите сюда адрес своей админки
   (Google Apps Script Web App — см. инструкцию).
   Пока пусто — отчёты копятся в очереди на устройстве.
   ══════════════════════════════════════════════════════════ */
const ADMIN_ENDPOINT = "https://script.google.com/macros/s/AKfycbyq0if9oSyRE-QgweSNNOsOcj4Fr1FpXKqkvQnPe58bXYoKG995p32duMtQ8vv_tUda/exec";   // Google Apps Script Web App — приём отчётов
const PRIVACY_URL    = "https://bogomolhots-gif.github.io/foodcost/privacy.html";   // ссылка на политику конфиденциальности

/* На устройстве читаем обычные CSV сразу, для Excel и сложных CSV
   подключаем SheetJS, для PDF используем pdf.js. */
const TBF = {
  bot: "https://t.me/tbfapp_bot?startapp",
  channel: "https://t.me/tabakbezfiltra",
};

/* Видна в профиле — по ней понятно, какая сборка открыта на устройстве */
const APP_VERSION = "44 · 26 декабря 2026";
const STOCK_PAGE_SIZE = 50;
const SUMMARY_PAGE_SIZE = 20;
const RECEIPT_PAGE_SIZE = 60;
const INVOICE_PAGE_SIZE = 40;
const MAX_IMPORT_BYTES = 15_000_000;
const exampleCost = computeCost(DEFAULTS, computeShelf(DEFAULTS));
const costComponents = ["tobacco", "coal", "bowls", "supplies"];
const NEW_RECEIPT = { brand: "", packG: "250", packPrice: "", name: "", packs: "1", supplier: "", purchaseDate: "" };
const receiptChanged = (draft, original) => Object.keys(original).some(key => {
  if (String(draft[key] ?? "").trim() === String(original[key] ?? "").trim()) return false;
  if (!["grams", "price", "packG", "packPrice", "packs"].includes(key)) return true;
  const previous = readReceiptAmount(original[key]);
  return previous === null || previous !== readReceiptAmount(draft[key]);
});

/* ── формат ────────────────────────────────────────────── */
// Inventory rows use the same few precisions hundreds of times per render.
const rubleFormats = new Map();
const f = (v, d = 0) => {
  if (!rubleFormats.has(d)) rubleFormats.set(d, new Intl.NumberFormat("ru-RU", {
    minimumFractionDigits: d, maximumFractionDigits: d,
  }));
  return rubleFormats.get(d).format(isFinite(v) ? v : 0);
};
// Keep the familiar one-digit cost where exact, but never drop a kopeck.
const money = (value, min = 0) => {
  const rounded = r2(value) || 0;
  if (Number.isInteger(rounded)) return f(rounded, min);
  return f(rounded, min === 1 && Number.isInteger(rounded * 10) ? 1 : 2);
};
const metricFormat = new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 2 });
const weight = value => metricFormat.format(value);
const usageAmount = row => !row.hasPrice ? "нет цены" : `${row.missingOpeningPrice ? "≈" : ""}${money(row.usedRub)} ₽`;
const coverageNote = part => [
  part?.unknownG > 0 && `Без цены ${weight(part.unknownG)} г`,
  part?.estimatedG > 0 && `Оценка по поставкам для ${weight(part.estimatedG)} г`,
].filter(Boolean).join(". ");
function reportAmount(grams, rubles, part) {
  const amount = `${weight(grams)} г / `;
  if (part?.unknownG > 0 && !part.pricedG) return amount + "нет цены";
  const note = coverageNote(part);
  return amount + (part?.estimatedG > 0 ? "≈" : "") + money(rubles) + " ₽"
    + (part?.unknownG > 0 ? ` за ${weight(part.pricedG)} г` : "") + (note ? ". " + note + "." : "");
}
const dose = value => f(r2(value) || 0, Number.isInteger(r2(value) * 10) ? 1 : 2);
const plurality = new Intl.PluralRules("ru-RU");
const aromas = count => count + " " + ({ one: "аромат", few: "аромата" }[plurality.select(count)] || "ароматов");
const positions = count => count + " " + ({ one: "позиция", few: "позиции" }[plurality.select(count)] || "позиций");
const bowlCount = count => weight(count) + " " + ({one:"чашу", many:"чаш"}[plurality.select(r2(count))] || "чаши");
const portion = (part, total) => !total || !part ? "0%" : part < total / 100 ? "<1%" : f(part / total * 100) + "%";
const rubleChange = value => `${value > 0 ? "+" : value < 0 ? "−" : ""}${f(Math.abs(value), 2)} ₽`;
const uid = () => Math.random().toString(36).slice(2, 9);
const uniqueId = () => globalThis.crypto?.randomUUID?.() ?? `${Date.now().toString(36)}-${uid()}-${uid()}`;
const reportId = () => `r_${uniqueId()}`;
const receiptSearchText = value => String(value ?? "").toLocaleLowerCase("ru").replaceAll("ё", "е");

/* ── PDF: текстовый слой читаем на устройстве ─────────── */
const COL_GAP = 5;            // разрыв больше — значит, соседняя колонка
const IS_NUM = /^-?\d[\d\s\u00A0]*(?:[.,]\d+)?$/;
const JUNK = /^(итого|всего|ндс|инн|кпп|бик|р\/с|к\/с|сч[её]т|накладн|поставщик|покупател|подпис|дата|отпуск|груз)/i;
const HEAD_WORDS = ["наимен", "товар", "кол-во", "количест", "цена", "сумма", "вес", "ед."];

const isNum = (c) => IS_NUM.test(String(c).trim());
const letters = (c) => String(c).replace(/[^A-Za-zА-Яа-яЁё]/g, "").length;

/* Куски текста на одной высоте склеиваем в ячейки по горизонтальным разрывам */
function splitCells(items) {
  const out = [];
  let cur = null;
  items.sort((a, b) => a.x - b.x).forEach((it) => {
    const gap = cur ? it.x - (cur.x + cur.w) : 0;
    if (cur && gap < COL_GAP) {
      cur.s += (gap > 0.6 ? " " : "") + it.s;
      cur.w = it.x + it.w - cur.x;
    } else {
      if (cur) out.push(cur);
      cur = { x: it.x, w: it.w, s: it.s };
    }
  });
  if (cur) out.push(cur);
  return out;
}

const pdfValues = cells => cells.map(cell => cell.s.trim());

// An empty PDF cell has no text item. Appending blanks at the end can move
// VAT into the amount column. Keep only unambiguous horizontal matches.
function pdfRow(cells, width, references) {
  if (cells.length === width) return pdfValues(cells);
  const values = Array(width).fill("");
  let previous = -1;
  for (const [i, cell] of cells.entries()) {
    let column = -1;
    for (let j = previous + 1; j <= i + width - cells.length; j++) {
      const aligned = references.some(row => {
        const other = row[j];
        const overlap = Math.min(cell.x + cell.w, other.x + other.w) - Math.max(cell.x, other.x);
        const shorter = Math.min(cell.w, other.w);
        return shorter > 0 ? overlap >= shorter / 2 : Math.abs(cell.x - other.x) < COL_GAP;
      });
      if (!aligned) continue;
      if (column !== -1) throw new Error("pdf-columns");
      column = j;
    }
    if (column === -1) throw new Error("pdf-columns");
    values[column] = cell.s.trim();
    previous = column;
  }
  return values;
}

/* Строка накладной: есть название и минимум два числа, нет реквизитов и итогов */
function isItemRow(r) {
  if (r.length < 3) return false;
  const name = r.find((c) => !isNum(c) && letters(c) >= 3);
  if (!name || JUNK.test(name)) return false;
  const nums = r.filter(isNum);
  if (nums.length < 2) return false;
  // ИНН, расчётные счета и прочие длинные идентификаторы
  if (nums.some((c) => !/[.,]/.test(c) && c.replace(/\D/g, "").length >= 9)) return false;
  return true;
}

async function pdfToGrid(buffer, cancelled) {
  const { openPdf } = await import("./pdf-engine.js").catch(() => { throw new Error("pdf-module"); });
  if (cancelled()) return null;
  const task = openPdf(buffer);
  const items = [];
  let head;
  try {
    const doc = await task.promise;
    if (doc.numPages > 50) throw new Error("pages");
    for (let p = 1; p <= doc.numPages; p++) {
      if (cancelled()) return null;
      const page = await doc.getPage(p);
      if (cancelled()) return null;
      const tc = await page.getTextContent();
      if (cancelled()) return null;
      const byLine = new Map();
      tc.items.forEach((it) => {
        if (typeof it.str !== "string" || !it.str.trim()) return;
        const y = Math.round(it.transform[5]);
        const arr = byLine.get(y) || [];
        arr.push({ x: it.transform[4], w: it.width || 0, s: it.str });
        byLine.set(y, arr);
      });
      for (const [, fragments] of [...byLine].sort((a, b) => b[0] - a[0])) {
        const cells = splitCells(fragments);
        if (cells.length < 3) continue;
        const values = pdfValues(cells);
        if (!head && values.filter(c => HEAD_WORDS.some(w => c.toLowerCase().includes(w))).length >= 2) head = cells;
        if (isItemRow(values)) items.push(cells);
      }
    }
  } finally {
    await task.destroy();
  }

  if (!items.length) throw new Error("empty");

  // The missing cell can also be a heading above a fully populated row.
  const widest = items.reduce((best, row) => row.length > best.length ? row : best);
  const width = Math.max(widest.length, head?.length ?? 0);
  const references = [head, widest].filter(row => row?.length === width);
  const titles = head && head.length >= width - 1 ? pdfRow(head, width, references) : [];
  const headers = Array.from({ length: width }, (_, k) => titles[k] || `Колонка ${k + 1}`);
  return { headers, grid: [headers, ...items.map(row => pdfRow(row, width, references))] };
}

/* ── Telegram ──────────────────────────────────────────── */
const currentTelegram = () => typeof window !== "undefined" ? window.Telegram?.WebApp : null;

const systemColorScheme = "(prefers-color-scheme: dark)";

function foodTheme(media, tg) {
  if (tg?.initData || (tg?.platform && tg.platform !== "unknown")) {
    if (tg.colorScheme === "dark" || tg.colorScheme === "light") return tg.colorScheme;
  }
  return media?.matches ? "dark" : "light";
}

function useFoodTheme(tg) {
  const [theme, setTheme] = useState(() => foodTheme(window.matchMedia?.(systemColorScheme), tg));
  useEffect(() => {
    const media = window.matchMedia?.(systemColorScheme);
    const refresh = () => setTheme(foodTheme(media, tg));
    tg?.onEvent?.("themeChanged", refresh);
    media?.addEventListener?.("change", refresh);
    refresh();
    return () => {
      tg?.offEvent?.("themeChanged", refresh);
      media?.removeEventListener?.("change", refresh);
    };
  }, [tg]);
  useEffect(() => {
    if (hasTelegramLaunch(tg) && tg.isVersionAtLeast?.("6.9")) {
      tg.setHeaderColor?.(theme === "dark" ? "#101820" : "#f1f5f8");
    }
  }, [theme, tg]);
  return theme;
}

function useFoodCostSupport(tg) {
  const id = hasTelegramLaunch(tg) && interstitialBlockId(import.meta.env.VITE_FOODCOST_ADSGRAM_INTERSTITIAL_BLOCK_ID);
  const controller = useRef(null);
  const showing = useRef(false);
  const [status, setStatus] = useState("");

  async function show() {
    if (!id || showing.current) return;
    showing.current = true;
    setStatus("loading");
    try {
      controller.current ??= await openAdsgram(id);
      await controller.current.show();
      setStatus("");
    } catch (result) {
      setStatus(result?.error === false ? "" : "unavailable");
    } finally {
      showing.current = false;
    }
  }

  return id ? { status, show } : null;
}

const openTg = (url) => {
  const tg = currentTelegram();
  if (tg?.openTelegramLink) tg.openTelegramLink(url);
  else window.open(url, "_blank", "noopener");
};

/* Подтверждение: нативный диалог Telegram, где он есть.
   window.confirm в iOS-клиенте Telegram молча гасится — поэтому фолбэк только вне Telegram. */
const requestConfirmation = (msg) => new Promise((res) => {
  const tg = currentTelegram();
  if (tg?.showConfirm) {
    try { tg.showConfirm(msg, (ok) => res(!!ok)); return; } catch (e) { /* старый клиент */ }
  }
  res(window.confirm(msg));
});

const buzz = (kind) => {
  const tg = currentTelegram();
  try {
    if (kind === "success") tg?.HapticFeedback?.notificationOccurred?.("success");
    else tg?.HapticFeedback?.impactOccurred?.(kind || "light");
  } catch (e) { /* без хаптики */ }
};

/* ── отправка в админку ────────────────────────────────── */
async function postToAdmin(payload) {
  if (!ADMIN_ENDPOINT) return { ok: false, reason: "no-endpoint" };
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12000);
  try {
    const response = await fetch(ADMIN_ENDPOINT, {
      method: "POST",
      credentials: "omit", referrerPolicy: "no-referrer",
      headers: { "Content-Type": "text/plain;charset=utf-8" }, // простой запрос — без preflight
      body: JSON.stringify(payload),
      signal: controller.signal,
    });
    return response.ok && (await response.json())?.ok === true ? { ok: true } : { ok: false, reason: "reply" };
  } catch {
    return { ok: false, reason: "network" };
  } finally {
    clearTimeout(timer);
  }
}

/* ── блоки интерфейса ──────────────────────────────────── */
const Section = ({ id, label, title, footer, children }) => (
  <section id={id} className={id ? "sect food-guide-target" : "sect"} tabIndex={id ? -1 : undefined}
    aria-label={label} aria-labelledby={id && title ? `${id}-title` : undefined}>
    {title && <h2 id={id ? `${id}-title` : undefined} className="hd">{title}</h2>}
    <div className="card">{children}</div>
    {footer && <p className="ft">{footer}</p>}
  </section>
);

const Step = ({ num, title, text, status }) => (
  <div className="step">
    <div className="step-n">{num}</div>
    <div className="step-b">
      <b>{title}</b>
      <p>{text}</p>
      {status && <span className="step-s">{status}</span>}
    </div>
  </div>
);

const Field = ({ label, hint, unit, value, onChange, readOnly, placeholder, type, inputMode, invalid, describedBy, inputRef, inputId }) => (
  <label className="row">
    <span className="lb">{label}{hint && <small>{hint}</small>}</span>
    <span className={"val" + (readOnly ? "" : " pill")}>
      <input ref={inputRef} id={inputId} className="num" inputMode={inputMode || (type === "tel" ? "tel" : "decimal")} type={type || "text"}
        aria-invalid={invalid || undefined} aria-describedby={describedBy}
        value={value} readOnly={readOnly} placeholder={placeholder}
        onChange={(e) => onChange && onChange(e.target.value)} />
      {unit && <em>{unit}</em>}
    </span>
  </label>
);

function ReceiptAmountField({ amount, example, ...field }) {
  const issueId = React.useId();
  const invalid = amount === null;
  return <>
    <Field {...field} invalid={invalid} describedBy={invalid ? issueId : undefined} />
    {invalid && <div className="row alert" role="status" id={issueId}>
      <small className="warn">{/\s/u.test(field.value.trim())
        ? "Пробел отделяет тысячи. Для дроби нужна запятая или точка."
        : "Введите число больше нуля, до двух знаков после запятой."} Например, {example} {field.unit}.</small>
    </div>}
  </>;
}

const Text = ({ label, hint, value, onChange, placeholder, maxLength }) => (
  <label className="row">
    <span className="lb">{label}{hint && <small>{hint}</small>}</span>
    <span className="val pill">
      <input value={value} placeholder={placeholder} maxLength={maxLength} onChange={(e) => onChange(e.target.value)} />
    </span>
  </label>
);

function purchaseSource({ supplier: name, purchaseDate }, dateByDefault = true) {
  return { supplier: supplierName(name), purchaseDate: purchaseDate || (dateByDefault ? dateForPurchaseForm() : "") };
}

function InvoiceWarning({ match, grams, rub }) {
  if (match.previous) return <div className="row alert" role="status">
    <span className="lb invoice-name">
      <b>{match.sameFile ? "Этот файл уже был в прошлом периоде." : "Такие же позиции были в прошлом периоде."}</b>
      <small>Остатки уже перенесены. Добавляйте накладную, только если товар поступил снова.</small>
    </span>
  </div>;
  const { invoice, sameRows, sameFile } = match;
  const deltaG = r2(grams - invoice.grams), deltaRub = r2(rub - invoice.rub);
  const changes = [];
  if (deltaG) changes.push((deltaG > 0 ? "+" : "") + weight(deltaG) + " г");
  if (deltaRub) changes.push(rubleChange(deltaRub));
  const date = String(invoice.purchaseDate || "").replace(/^(\d{4})-(\d{2})-(\d{2})$/, "$3.$2.$1");
  const title = sameRows ? "Накладная с таким содержимым уже есть в этом периоде."
    : sameFile ? "Этот файл уже загружен. Строки отличаются." : "Похожая накладная уже есть в этом периоде.";
  return <div className="row alert" role="status">
    <span className="lb invoice-name">
      <b>{title}</b>
      <small>{[invoice.name, invoice.supplier, date].filter(Boolean).join(" · ")}</small>
      <small>Уже учтено {weight(invoice.grams)} г · {money(invoice.rub)} ₽</small>
      {!sameRows && <small>{changes.length ? "Разница " + changes.join(" · ")
        : "Итоги совпадают, но строки отличаются."}</small>}
      <small>При добавлении учтутся обе накладные.</small>
    </span>
  </div>;
}

function InvoiceWeightWarning({ rows, accepted, onChange }) {
  const issue = row => <small key={row.position}>
    {row.position}. {row.name} · расчёт {weight(row.computed)} г, в файле {weight(row.declared)} г
  </small>;
  return <>
    <div className="row alert" role="status">
      <div className="lb invoice-name">
        <b>Вес не совпадает</b>
        {issue(rows[0])}
        {rows.length > 1 && <details>
          <summary>Другие позиции · {rows.length - 1}</summary>
          {rows.slice(1).map(issue)}
        </details>}
        <small>Проверьте колонки или подтвердите вес по количеству.</small>
      </div>
    </div>
    <button type="button" className="row check" role="checkbox" aria-checked={accepted} onClick={onChange}>
      <span aria-hidden="true" className={"box-c" + (accepted ? " on" : "")}>{accepted ? "✓" : ""}</span>
      <span className="lb">Использовать рассчитанный вес</span>
    </button>
  </>;
}

function PurchaseSource({ value, onChange }) {
  return <>
    <Text label="Поставщик" value={value.supplier ?? ""} placeholder="Необязательно" maxLength={80}
      onChange={supplier => onChange({ supplier })} />
    {(supplierName(value.supplier) || value.purchaseDate) && <label className="row purchase-source-date">
      <span className="lb">Дата закупки{!value.purchaseDate && <small>По умолчанию сегодня</small>}</span>
      <input type="date" aria-label="Дата закупки" value={value.purchaseDate ?? ""}
        onChange={event => onChange({ purchaseDate: event.target.value })} />
    </label>}
  </>;
}

function invoicePriceOptions(header) {
  const { mode, quantity } = invoicePriceBasis(header);
  if (mode === "check") return [["check", "Уточните цену"]];
  if (mode !== "mass" && mode !== "batch") return [];
  return [[mode, `За ${quantity.toLocaleString("ru-RU", { maximumSignificantDigits: 15 })} ${mode === "mass" ? "г" : "шт."}`]];
}

const Pick = ({ label, hint, value, onChange, options, disabled, inputRef }) => (
  <label className="row">
    <span className="lb">{label}{hint && <small>{hint}</small>}</span>
    <span className="val sel">
      <select ref={inputRef} value={value} disabled={disabled} onChange={(e) => onChange(e.target.value)}>
        {options.map(([v, t]) => <option key={v} value={v}>{t}</option>)}
      </select>
    </span>
  </label>
);

const Stat = ({ label, note, value, tone, strong, stacked }) => (
  <div className={"row" + (strong ? " strong" : "") + (stacked ? " stat-stacked" : "")}>
    <span className="lb">{label}{note && <small>{note}</small>}</span>
    <span className={"out " + (tone || "")}>{value}</span>
  </div>
);

const Tap = ({ children, onClick, tone, disabled }) => (
  <button type="button" className={"row tap " + (tone || "")} onClick={onClick} disabled={disabled}>
    <span>{children}</span></button>
);

// Keep the full set of suggestions without rebuilding it on every keystroke.
const FlavorSuggestions = React.memo(function FlavorSuggestions({ rows }) {
  return <datalist id="flavor-list">
    {[...new Set(rows.map(r => r.name))].map(name => <option key={name} value={name} />)}
  </datalist>;
});

// Paging and filtering only affect the preview. Commit and duplicate checks
// always use the full, ordered list and the original weight warnings.
const InvoiceItems = React.memo(function InvoiceItems({ items, showPacks, review }) {
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(0);
  const selector = useRef(null);
  const labels = useMemo(() => items.length > INVOICE_PAGE_SIZE
    ? items.map(item => receiptSearchText(`${item.name} ${item.brand}`)) : null, [items]);
  const filter = receiptSearchText(query.trim());
  const matches = useMemo(() => {
    if (!filter || !labels) return items;
    const terms = filter.split(/\s+/);
    return items.filter((_, i) => terms.every(term => labels[i].includes(term)));
  }, [items, labels, filter]);
  const start = page * INVOICE_PAGE_SIZE;
  const pages = Math.ceil(matches.length / INVOICE_PAGE_SIZE);
  const range = i => {
    const first = i * INVOICE_PAGE_SIZE + 1;
    const last = Math.min(matches.length, (i + 1) * INVOICE_PAGE_SIZE);
    return first === last ? String(first) : `${first}–${last}`;
  };
  const next = matches.length === start + INVOICE_PAGE_SIZE + 1 ? "позиция" : "позиции";
  const search = text => { setQuery(text); setPage(0); };
  const advance = () => {
    setPage((page + 1) % pages);
    selector.current?.focus({ preventScroll: true });
    selector.current?.scrollIntoView?.({ block: "center" });
  };
  return <>
    {labels && <Text label="Найти в накладной" value={query} onChange={search} placeholder="Аромат или бренд" />}
    {filter && <div className="row">
      <span className="lb" aria-live="polite">{matches.length ? `Найдено ${matches.length} из ${items.length}` : "Нет совпадений"}</span>
      <button className="mini" type="button" onClick={() => search("")}>Сбросить поиск</button>
    </div>}
    {pages > 1 && <Pick label="Показать позиции" inputRef={selector} value={String(page)} onChange={v => setPage(Number(v))}
      options={Array.from({ length: pages }, (_, i) => [String(i), `${range(i)} из ${matches.length}`])} />}
    {matches.slice(start, start + INVOICE_PAGE_SIZE).map(x => (
      <div className="row" key={x.id}>
        <span className="lb two invoice-name"><b>{x.name}</b>
          {x.brand && <small>{x.brand}</small>}
          {review && <small>{review.info[x.id]}</small>}
          {showPacks && x.packG && <small>{weight(n(x.grams) / n(x.packG))} × {weight(n(x.packG))} г</small>}
          <small>{weight(n(x.grams))} г · {weight(n(x.price))} ₽</small></span>
        <span className="out">{f(n(x.price) / n(x.grams), 2)} ₽/г</span>
      </div>
    ))}
    {pages > 1 && <Tap onClick={advance}>{page + 1 < pages ? `Дальше · ${next} ${range(page + 1)}` : "К началу списка"}</Tap>}
    {labels && <div className="row"><span className="lb"><small>
      {filter && "Поиск только для сверки. "}К приходу — {positions(items.length)}.
    </small></span></div>}
  </>;
});

// Show the entered operands. A rounded price per cube times the count
// can differ from the actual cost by several kopecks.
const coalFactor = new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 20 });
function coalFormula(d) {
  const perBowl = coalFactor.format(n(d.coalsPerBowl));
  if (d.coalMode === "box") {
    if (!n(d.boxCoals)) return n(d.coalsPerBowl) ? "Бесплатный уголь" : "0 шт";
    return `${coalFactor.format(n(d.boxPrice))} ₽ ÷ ${weight(n(d.boxCoals))} × ${perBowl}`;
  }
  return `${perBowl} шт × ${coalFactor.format(n(d.coalPrice))} ₽`;
}

function CoalSection({ d, cost, set, updateCost }) {
  const box = d.coalMode === "box";
  const issues = coalInputIssues(d);
  const plan = coalPurchasePlan(d);
  const message = issues.amount ? "Укажите расход на чашу. Если уголь не нужен, введите 0."
    : issues.price ? "Укажите цену. Если уголь бесплатный, введите 0."
    : issues.size ? "Укажите целое число кубиков в коробке от 1." : null;
  return <Section title="Уголь">
    <Pick label="Знаю цену" value={d.coalMode} onChange={v => set({ coalMode: v })}
      options={[["unit", "За один кубик"], ["box", "За коробку"]]} />
    {box ? <>
      <Field label="Цена коробки" unit="₽" value={d.boxPrice} placeholder="1200"
        invalid={!!issues.price} onChange={v => updateCost({ boxPrice: v }, v)} />
      <Field label="Кубиков в коробке" unit="шт" value={d.boxCoals} placeholder="96"
        inputMode="numeric" invalid={!!issues.size} onChange={v => updateCost({ boxCoals: v }, v)} />
      <div className="coal-sizes" role="radiogroup" aria-label="Быстрый выбор фасовки угля">
        {["54", "64", "72", "96"].map(size => <label key={size}>
          <input type="radio" name="coal-size" value={size} checked={nonnegativeDecimal(d.boxCoals) === Number(size)}
            onChange={() => updateCost({ boxCoals: size }, size)} />
          <span>{size} шт.</span>
        </label>)}
      </div>
      {!issues.price && !issues.size && n(d.boxCoals) > 0 && n(d.boxPrice) > 0 &&
        <Stat label="Один кубик выходит в" note={`${coalFactor.format(n(d.boxPrice))} ₽ ÷ ${weight(n(d.boxCoals))} шт`}
          value={`${money(cost.coalUnit, 2)} ₽`} />}
    </> : <Field label="Цена одного кубика" unit="₽" value={d.coalPrice}
      invalid={!!issues.price} onChange={v => updateCost({ coalPrice: v }, v)} />}
    <Field label="Кубиков на чашу" unit="шт" value={d.coalsPerBowl} invalid={!!issues.amount}
      onChange={v => updateCost({ coalsPerBowl: v }, v)} />
    {message ? <div className="row coal-hint" role="status">{message}</div>
      : <Stat label="Уголь на кальян" note={coalFormula(d)} value={`${money(cost.coal, 1)} ₽`} strong />}
    {plan && <details className="coal-plan">
      <summary>Сколько коробок на месяц</summary>
      <p>На {weight(cost.hookahs)} {({ one: "кальян", few: "кальяна" }[plurality.select(cost.hookahs)] || "кальянов")} без начального запаса</p>
      <Stat label="Нужно кубиков" note="Округляем вверх" value={weight(plan.required)} />
      <Stat label="Целых коробок" value={weight(plan.boxes)} />
      <Stat label="Останется целых кубиков" value={weight(plan.left)} />
      <Stat label="На закупку" note="В себестоимость входит только расход" value={`${money(plan.cash)} ₽`} strong />
    </details>}
  </Section>;
}

function ReportQueue({ entries, currentVenue, downloading, busy, onRetry }) {
  const [position, setPosition] = useState(0);
  const index = Math.min(position, entries.length - 1);
  const selected = entries[index];
  const labels = entries.map((entry, i) => {
    const moment = new Date(entry.ts);
    const date = Number.isNaN(moment.getTime()) ? "" : moment.toLocaleString("ru-RU", {
      day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit",
    });
    const cost = Number.isFinite(entry.total) ? `${money(entry.total, 1)} ₽` : "";
    return [String(i), [entry.venue || "Заведение", date, cost].filter(Boolean).join(" · ")];
  });
  return <>
    <Stat label="Ждут отправки" value={String(entries.length)}
      note={entries.length === 1 && selected.venue && selected.venue !== currentVenue ? selected.venue : undefined} />
    {entries.length > 1 && <Pick label="Выбрать отчёт" options={labels} value={String(index)}
      onChange={value => setPosition(Number(value))} disabled={busy} />}
    <Tap onClick={() => onRetry(selected)} disabled={busy}>Повторить из очереди</Tap>
    {downloading && <a className="row tap" href={downloading} download="foodcost-очередь.csv">Скачать очередь CSV</a>}
  </>;
}

function InventoryInputNotice({ onEdit }) {
  return <Section>
    <div className="row alert" role="alert"><span className="lb two"><b>Где-то ошибка в цифрах</b>
      <small>Введите число от нуля. Конечный остаток не может превышать начальный вес и приходы.</small></span></div>
    {onEdit && <Tap onClick={onEdit}>Проверить остатки</Tap>}
  </Section>;
}

function CostInputNotice({ fields, onEdit, onSupplies }) {
  if (!fields.length) return null;
  return <Section>
    <div className="row alert" role="alert"><span className="lb two"><b>Проверьте поля расчёта</b>
      <small>{fields.slice(0, 4).join(" · ")}{fields.length > 4 && ` · ещё ${fields.length - 4}`}</small>
      <small>Введите числа от нуля с учётом подсказок в списке.</small></span></div>
    {onSupplies ? <Tap onClick={onSupplies}>Проверить расходники</Tap>
      : onEdit && <Tap onClick={onEdit}>Перейти к расчёту</Tap>}
  </Section>;
}

function CostChanges({ comparison, previous, preliminary }) {
  if (!comparison) return null;
  const tone = value => value > 0 ? "warn" : value < 0 ? "ok" : undefined;
  return <Section title="Разница с последним периодом">
    <Stat label={`Было ${f(comparison.before, 2)} ₽ · сейчас ${f(comparison.now, 2)} ₽`}
      note={previous?.closedAt ? `Предыдущий период закрыт ${shortDate(previous.closedAt)}` : undefined}
      value={rubleChange(comparison.delta)} tone={tone(comparison.delta)} strong />
    {comparison.changes.map(row => <Stat key={row.key} label={row.label}
      note={`${f(row.before, 2)} ₽ → ${f(row.now, 2)} ₽`} value={rubleChange(row.delta)} tone={tone(row.delta)} />)}
    {comparison.remainder !== null && comparison.remainder !== 0 && <Stat
      label={Math.abs(comparison.remainder) <= .04 ? "Разница в округлении" : "Прочая разница в итогах"}
      value={rubleChange(comparison.remainder)} />}
    {!!comparison.factors?.length && <details className="coal-plan">
      <summary>Что повлияло на стоимость чаши</summary>
      <p>План на одну чашу. Сначала меняем цены и расходы, затем закладку, расход угля и число чаш в месяц.
        Перерасход по замерам сюда не входит.</p>
      {(preliminary || previous?.preliminary) && <p className="warn">В сравнении есть предварительные расчёты.</p>}
      {comparison.factors.map(row => <Stat key={row.label} label={row.label} note={row.note}
        value={rubleChange(row.delta)} tone={tone(row.delta)} />)}
      {comparison.remainder !== 0 && <Stat label="Округление" value={rubleChange(comparison.remainder)} />}
    </details>}
  </Section>;
}

function SupplierComparison({ prices, shelfRows, children }) {
  const [query, setQuery] = useState("");
  const [picked, setPicked] = useState("");
  const [limit, setLimit] = useState(SUMMARY_PAGE_SIZE);
  const byFlavor = useMemo(() => {
    const groups = new Map();
    for (const offer of prices) {
      if (!groups.has(offer.key)) groups.set(offer.key, { ...offer, label: mixFlavorLabel(offer), offers: [] });
      groups.get(offer.key).offers.push(offer);
    }
    return groups;
  }, [prices]);
  const filter = receiptSearchText(query.trim());
  const matches = [...byFlavor.values()].filter(row => receiptSearchText(row.label).includes(filter))
    .sort((left, right) => right.offers.length - left.offers.length || left.label.localeCompare(right.label, "ru"));
  const active = byFlavor.get(picked) ?? (byFlavor.size === 1 ? matches[0] : null);
  const wanted = active ? shelfRows.find(row => row.key === active.key)?.toOrder ?? 0 : 0;
  const offers = active ? active.offers.map(offer => ({ ...offer, estimate: supplierOrderEstimate(offer, wanted) }))
    .sort((a, b) => (a.estimate?.rubles ?? Infinity) - (b.estimate?.rubles ?? Infinity) || a.rubles / a.grams - b.rubles / b.grams) : [];
  const items = active ? offers : matches;
  const changeFlavor = key => { setPicked(key); setLimit(SUMMARY_PAGE_SIZE); };

  return <Section id={guideTargets.suppliers.id} title="Цены поставщиков">
    <details className="supplier-prices">
      <summary className="row block">Сравнить прошлые закупки</summary>
      {active ? <>
        <div className="row"><span className="lb two"><strong>{active.label}</strong>
          {wanted >= .01 && <small>В план закупки нужно {weight(wanted)} г</small>}</span></div>
        {offers.slice(0, limit).map(offer => (
          <div className="row supplier-offer" key={JSON.stringify([offer.supplier, offer.packG])}>
            <span className="lb two"><strong>{offer.supplier}</strong>
              <small>{offer.date.split("-").reverse().join(".")}{offer.packG &&
                ` · ${weight(offer.packG)} г за ${f(offer.packG * offer.rubles / offer.grams, 2)} ₽`}</small>
              {offer.estimate && <small>{f(offer.estimate.packs)} пач. · {weight(offer.estimate.grams)} г за {f(offer.estimate.rubles, 2)} ₽</small>}</span>
            <span className="out">{f(offer.rubles / offer.grams, 2)} ₽/г</span>
          </div>
        ))}
      </> : <>
        <Text label="Аромат для сравнения" placeholder="Название или бренд" value={query}
          onChange={value => { setQuery(value); setLimit(SUMMARY_PAGE_SIZE); }} />
        {matches.slice(0, limit).map(row => <Tap key={row.key} onClick={() => changeFlavor(row.key)}>{row.label}</Tap>)}
        {!matches.length && <div className="empty">Совпадений нет</div>}
      </>}
      {items.length > limit && <Tap onClick={() => setLimit(current => current + SUMMARY_PAGE_SIZE)}>
        Ещё {Math.min(SUMMARY_PAGE_SIZE, items.length - limit)} {active ? "цен" : "ароматов"}
      </Tap>}
      {active && byFlavor.size > 1 && <Tap onClick={() => changeFlavor("")}>Выбрать другой аромат</Tap>}
      <p className="ft supplier-note">Последние внесённые цены по каждому поставщику и фасовке.</p>
    </details>
    {children}
  </Section>;
}

/* ── динамика ──────────────────────────────────────────── */
const METRICS = [
  ["total", "Себестоимость", "₽", 2],
  ["fc", "Food cost", "%", 1],
  ["usedG", "Реализация", "г", 2],
  ["factGrams", "Закладка", "г", 2],
];

const shortDate = (iso) =>
  new Date(iso).toLocaleDateString("ru-RU", { day: "numeric", month: "short" });

// A partial count is useful in the ledger, but cannot stand in for the
// whole period in a comparison or be divided by all sales from the till.
const countNote = h => h.unmeasuredCount > 0 ? `Без замера ещё ${aromas(h.unmeasuredCount)}` : "";
const doseNote = h => countNote(h) || (h.factHookahs === 0 ? "Для расчёта нужны продажи по кассе"
  : nonnegativeDecimal(h.factGrams) === null ? "Нет данных о закладке" : "");

const periodMetrics = h => [
  !coverageNote(h.priceCoverage?.used) && Number.isFinite(h.usedG) &&
    `${countNote(h) ? "По замерам" : "реализация"} ${weight(h.usedG)} г`,
  h.price !== 0 && Number.isFinite(h.fc) && `food cost ${f(h.fc, 1)}%`,
  h.factGrams > 0 && !doseNote(h) && `закладка ${dose(h.factGrams)} г`,
].filter(Boolean).join(" · ");

function Chart({ points }) {
  const vs = points.filter(p => !p.gap).map(p => p.v);
  if (vs.length < 2 && vs.length !== points.length) return null;
  if (points.length < 2) {
    return <div className="empty">Нужно два закрытых периода, чтобы было что сравнивать.<br />
      Сейчас закрыт {points.length === 1 ? "один" : "ни один"}.</div>;
  }
  const W = 320, H = 128, P = 10;
  const max = Math.max(...vs), min = Math.min(...vs);
  const span = (max - min) || Math.max(Math.abs(max), 1) * 0.2;
  const lo = min - span * 0.2, hi = max + span * 0.2;
  const x = (i) => P + (i * (W - P * 2)) / (points.length - 1);
  const y = (v) => H - P - ((v - lo) / (hi - lo)) * (H - P * 2);
  // Keep the original dates on the x-axis. A missing count breaks the line.
  const runs = [];
  points.forEach((point, i) => {
    if (point.gap) return;
    if (!i || points[i - 1].gap) runs.push([]);
    runs.at(-1).push(i);
  });
  const last = points[points.length - 1];

  return (
    <div className="chart">
      <svg viewBox={`0 0 ${W} ${H}`} width="100%" role="img"
        aria-label={`Динамика: ${points.map((p) => p.label + " " + (p.gap || p.v)).join(", ")}`}>
        {runs.map(run => {
          if (run.length < 2) return null;
          const line = run.map(i => `${x(i)},${y(points[i].v)}`).join(" ");
          return <g key={run[0]}>
            <polygon points={`${x(run[0])},${H - P} ${line} ${x(run.at(-1))},${H - P}`} fill="var(--blue)" opacity="0.10" />
            <polyline points={line} fill="none" stroke="var(--blue)" strokeWidth="2"
              strokeLinejoin="round" strokeLinecap="round" />
          </g>;
        })}
        {points.map((p, i) => !p.gap && (
          <circle key={i} cx={x(i)} cy={y(p.v)} r={i === points.length - 1 ? 4.5 : 2.5}
            fill={i === points.length - 1 ? "var(--blue)" : "var(--group)"}
            stroke="var(--blue)" strokeWidth="2" />
        ))}
      </svg>
      <div className="chart-x">
        <span>{points[0].label}</span>
        <span>{last.label}</span>
      </div>
    </div>
  );
}

/* ── реклама проектов TBF ──────────────────────────────── */
const Promo = ({ support, id }) => (
  <Section id={id} title="Табак без фильтра">
    <button type="button" className="promo" onClick={() => openTg(TBF.bot)}>
      <span className="promo-i mix" aria-hidden="true"><b>TBF</b></span>
      <span className="promo-b"><b>ТБФ App</b><small>Миксолог и «Ключи от ночи»</small></span>
      <span className="promo-go" aria-hidden="true">›</span>
    </button>
    <button type="button" className="promo" onClick={() => openTg(TBF.channel)}>
      <span className="promo-i ch" aria-hidden="true"><b>ТБФ</b></span>
      <span className="promo-b"><b>Канал сообщества</b><small>Разборы табака и работа заведений</small></span>
      <span className="promo-go" aria-hidden="true">›</span>
    </button>
    {support && <>
      <button type="button" className="promo" onClick={support.show} disabled={support.status === "loading"}>
        <span className="promo-b"><b>Поддержать Food Cost</b><small>
          {support.status === "loading" ? "Загружаем рекламу…" : "Посмотреть рекламу"}
        </small></span>
        <span className="promo-go" aria-hidden="true">›</span>
      </button>
      {support.status === "unavailable" && <p className="row promo-status" role="status">Реклама сейчас недоступна.</p>}
    </>}
  </Section>
);

function CostExample() {
  const [open, setOpen] = useState(false);
  const [example, setExample] = useState({ manualGram: DEFAULTS.manualGram, gramsPerBowl: DEFAULTS.gramsPerBowl, price: DEFAULTS.price });
  const change = (key, value) => setExample(previous => ({ ...previous, [key]: value }));
  const input = { ...DEFAULTS, ...example };
  const cost = computeCost(input, computeShelf(DEFAULTS));
  const issues = invalidCostInputs(input, cost);
  return (
    <Section title={open ? "Пример расчёта" : undefined}>
      {open ? <>
        <Stat label="Себестоимость примера" value={issues.length ? "—" : `${money(cost.total, 1)} ₽`} strong />
        <Field label="Цена грамма в примере" unit="₽" value={example.manualGram} onChange={value => change("manualGram", value)} />
        <Field label="Закладка в примере" unit="г" value={example.gramsPerBowl} onChange={value => change("gramsPerBowl", value)} />
        <Field label="Цена меню в примере" unit="₽" value={example.price} onChange={value => change("price", value)} />
        {issues.length > 0 && <div className="row alert" role="alert">Проверьте поля примера · {issues.join(" · ")}</div>}
        <Stat label="Food cost в примере" value={!issues.length && cost.price > 0 ? `${f(cost.fc, 1)}%` : "—"} />
        <Tap onClick={() => setOpen(false)}>Свернуть пример</Tap>
      </> : <Tap onClick={() => setOpen(true)}>Попробовать расчёт</Tap>}
    </Section>
  );
}

function mixFlavorLabel(row) {
  return row.brand ? `${row.brand} · ${row.name}` : row.name;
}

// The menu editor, new cup and pasted recipe can all be open at once.
function useRecipeDraft(changed, setPendingRecipes) {
  React.useLayoutEffect(() => {
    if (!changed) return;
    setPendingRecipes(count => count + 1);
    return () => setPendingRecipes(count => count - 1);
  }, [changed, setPendingRecipes]);
}

function MenuFields({ initial = {}, usedNames, onSave, onClose, submit, setPendingRecipes, session }) {
  const original = useRef({ name: initial.name ?? "", price: initial.price ?? "" }).current;
  const [name, setName] = useState(session.resumed?.name ?? original.name);
  const [price, setPrice] = useState(session.resumed?.price ?? original.price);
  const changed = (title, sale) => title.trim() !== original.name || sale !== original.price;
  useRecipeDraft(changed(name, price), setPendingRecipes);
  const update = (title, sale) => {
    setName(title);
    setPrice(sale);
    if (changed(title, sale)) session.remember(initial.id ?? null, title, sale);
    else session.clear();
  };
  const duplicate = usedNames.has(menuNameKey(name));
  const roundedPrice = r2(nonnegativeDecimal(price));
  const valid = !!menuNameKey(name) && !duplicate && (!price.trim() || (Number.isFinite(roundedPrice) && roundedPrice > 0));
  return <form onSubmit={event => { event.preventDefault(); if (valid) onSave({ name, price }); }}>
    <Text label="Название чаши" value={name} maxLength={60} placeholder="Например, Тёплый вечер" onChange={value => update(value, price)} />
    <Field label="Цена продажи" unit="₽" value={price} placeholder="Необязательно" onChange={value => update(name, value)} />
    {duplicate && <div className="row alert" role="status">Чаша с таким названием уже есть</div>}
    <button type="submit" className="row tap" disabled={!valid}>{submit}</button>
    <Tap tone="sub" onClick={onClose}>Отменить</Tap>
  </form>;
}

function recipeIssue(line) {
  if (line.missing) return "Позиции нет на полке";
  if (line.invalidStart) return "Проверьте вес на начало";
  if (line.price === null) return "Нужна цена остатка";
}

function menuAmount(row, invalidCost) {
  if (invalidCost) return "Проверьте расчёт";
  if (row.cost !== null) return `${f(row.cost, 2)} ₽`;
  return row.lines.some(line => line.missing || line.invalidStart) ? "—" : "Цена нужна";
}

function capacityLabel({ issue, count }) {
  if (issue === "missing") return "Нет на полке";
  if (issue === "invalid") return "Ошибка замера";
  if (issue === "unmeasured") return "Нет замера";
  return count ? "Хватит на " + bowlCount(count) : "Не хватит на чашу";
}

const capacityTone = stock => stock.issue === "unmeasured" ? "pending-stock" : stock.count ? "ok" : "warn";

function RecipeStock({ capacity, onMeasure }) {
  if (!capacity) return null;
  const { label, issue, stockG, grams, count, key } = capacity;
  const format = value => value > 0 && value < 0.01 ? "<0,01" : value.toLocaleString("ru-RU", { maximumFractionDigits: 8 });
  const details = issue === "missing" ? "добавьте аромат в приход"
    : issue === "invalid" ? "проверьте вес на полке"
    : issue === "unmeasured" ? "укажите, сколько осталось"
    : `по замеру ${format(stockG)} г, ` + (count ? `${format(grams)} г на чашу` : `не хватает ${format(grams - stockG)} г`);
  return <>
    <div className="row recipe-stock" role="status">
      <span className="lb"><strong className={capacityTone(capacity)}>{capacityLabel(capacity)}</strong>
        <small>{label} · {details}</small></span>
    </div>
    {onMeasure && (issue === "unmeasured" || issue === "invalid") &&
      <Tap onClick={() => onMeasure(key)}>К замеру ингредиента</Tap>}
  </>;
}

function RecipeMenu({ entries, onShift, shelf, cost, invalidCost, onChange, onRemove, onMeasure, setPendingRecipes, session, initialRecipe }) {
  const [open, setOpen] = useState(Boolean(initialRecipe));
  const [selected, setSelected] = useState(initialRecipe ?? null);
  const [editing, setEditing] = useState(false);
  const [query, setQuery] = useState("");
  const [limit, setLimit] = useState(SUMMARY_PAGE_SIZE);
  const [reviewOnly, setReviewOnly] = useState(false);
  const priced = useMemo(() => open ? computeMenuRecipes(entries, shelf, cost) : [], [entries, shelf, cost, open]);
  const review = useMemo(() => priced.length > SUMMARY_PAGE_SIZE ? priced.filter(row => !row.capacity?.count) : [], [priced]);
  const canFilter = review.length > 0 && review.length < priced.length;
  const choices = canFilter && reviewOnly ? review : priced;
  const chosen = priced.find(row => row.id === selected);
  const search = menuNameKey(query);
  const matching = search ? choices.filter(row => menuNameKey(row.name).includes(search)) : choices;
  React.useLayoutEffect(() => {
    if (!session.resumed) return;
    setOpen(true);
    setSelected(session.resumed.id);
    setEditing(true);
  }, [session.resumed]);
  const finish = () => { session.clear(); setEditing(false); };
  const select = id => { setSelected(id); if (editing) finish(); };
  return <Section id={guideTargets.menu.id} label="Меню чаш">
    <Tap onClick={() => { setOpen(value => !value); select(null); }}>
      {open ? "Свернуть меню" : `Меню чаш · ${entries.length}`}
    </Tap>
    {open && (chosen ? <>
      <div className="row recipe-menu-title"><strong>{chosen.name}</strong></div>
      {chosen.lines.map(line => <Stat key={line.key} label={line.label} value={`${weight(line.weight)} г`} note={recipeIssue(line)} />)}
      <RecipeStock capacity={chosen.capacity} onMeasure={!editing && onMeasure} />
      {!editing && <Tap onClick={event => onShift(event, { menuId: chosen.id })}>В план смены</Tap>}
      <Stat label="Себестоимость чаши" note="Табак, уголь, чаши и расходники" strong
        value={menuAmount(chosen, invalidCost)} />
      {chosen.menuPrice !== null && <Stat label="Цена продажи" value={`${f(chosen.menuPrice, 2)} ₽`} />}
      {!invalidCost && chosen.remaining !== null && <Stat label="Остаётся после себестоимости" value={`${f(chosen.remaining, 2)} ₽`}
        tone={chosen.remaining < 0 ? "warn" : undefined} />}
      {!invalidCost && chosen.foodCost !== null && <Stat label="Food cost" value={`${f(chosen.foodCost, 1)}%`} />}
      {!invalidCost && chosen.targetPrice !== null && <Stat label={`Цена при цели ${f(cost.targetFoodCost, 1)}%`} value={`${f(chosen.targetPrice)} ₽`} />}
      {editing ? <MenuFields key={chosen.id} initial={chosen} submit="Сохранить изменения" setPendingRecipes={setPendingRecipes} session={session}
        usedNames={new Set(entries.filter(row => row.id !== chosen.id).map(row => menuNameKey(row.name)))}
        onSave={fields => { if (onChange(fields, chosen.id)) finish(); }} onClose={finish} />
        : <Tap disabled={!!session.offer} onClick={() => setEditing(true)}>Изменить название и цену</Tap>}
      <Tap tone="red" onClick={() => onRemove(chosen)}>Убрать из меню</Tap>
      <Tap tone="sub" onClick={() => select(null)}>Вернуться к списку чаш</Tap>
    </> : <>
      <div className="row"><small>{canFilter && reviewOnly ? "Здесь только рецепты, для которых нужно проверить запас."
        : "Запас табака по замерам. Каждый рецепт рассчитан отдельно."}</small></div>
      {canFilter && <Tap onClick={() => { setReviewOnly(!reviewOnly); setQuery(""); setLimit(SUMMARY_PAGE_SIZE); }}>
        {reviewOnly ? `Все рецепты · ${priced.length}` : `Проверить запас · ${review.length}`}
      </Tap>}
      {(entries.length > SUMMARY_PAGE_SIZE || query) && <Text label="Найти чашу" value={query} placeholder="Название"
        onChange={value => { setQuery(value); setLimit(SUMMARY_PAGE_SIZE); }} />}
      {matching.slice(0, limit).map(row => <button type="button" key={row.id} className="row tap quote-choice"
        aria-label={`Открыть чашу ${row.name}`} aria-describedby={row.capacity ? `menu-stock-${row.id}` : undefined}
        onClick={() => select(row.id)}>
        <span className="lb"><strong>{row.name}</strong><small>{weight(row.grams)} г</small>
          {row.capacity && <small id={`menu-stock-${row.id}`} className={capacityTone(row.capacity)}>
            {capacityLabel(row.capacity)}
          </small>}</span>
        <span className="out">{menuAmount(row, invalidCost)}</span>
      </button>)}
      {!matching.length && <div className="empty">С таким названием чаш нет</div>}
      {matching.length > limit && <Tap onClick={() => setLimit(current => current + SUMMARY_PAGE_SIZE)}>
        Ещё чаши · {Math.min(matching.length - limit, SUMMARY_PAGE_SIZE)}
      </Tap>}
    </>)}
  </Section>;
}

function MixQuote({ incoming, onDismissIncoming, onShift, draft, shelf, arrivals, cost, priceMix, menu, onMenuAdd, onChange, onFinish, onStock, onArrival, onFind, onBowl, model, invalidCost, onMeasure, setPendingRecipes, session }) {
  const [expanded, setExpanded] = useState(!!incoming);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [search, setSearch] = useState("");
  const [shown, setShown] = useState(6);
  const [pasteOpen, setPasteOpen] = useState(!!incoming);
  const [pasted, setPasted] = useState(incoming || "");
  const [batchSize, setBatchSize] = useState("1");
  const [fromGuest, setFromGuest] = useState(false);
  const [addingToMenu, setAddingToMenu] = useState(false);
  const [menuNotice, setMenuNotice] = useState("");
  useRecipeDraft(pasteOpen && !!pasted.trim() && pasted !== incoming, setPendingRecipes);
  React.useLayoutEffect(() => {
    if (!session.resumed) return;
    setExpanded(true);
    setAddingToMenu(true);
  }, [session.resumed]);
  const finish = () => { session.clear(); setAddingToMenu(false); };
  if (!expanded) return <Section id={guideTargets.mix.id} label="Себестоимость микса">
    <button className="fc-recipe-open" type="button" aria-label="Себестоимость микса" onClick={() => setExpanded(true)}>
      <span>Себестоимость микса</span>
      <small>{draft.length ? "Вернуться к составу" : "С полки, из каталога или по готовому рецепту"}</small>
    </button>
  </Section>;

  const quote = priceMix(draft, cost);
  const selected = new Set(draft.map(line => line.key));
  const choosing = !pasteOpen && (pickerOpen || draft.length === 0);
  const available = choosing ? shelf.rows.filter(row => !selected.has(row.key)) : [];
  const canAdd = !choosing && !pasteOpen && shelf.rows.some(row => !selected.has(row.key));
  const pastedRecipe = pasteOpen && pasted.trim() ? reviewMixRecipe(pasted, shelf.rows) : null;
  const batch = pastedRecipe?.lines
    ? recipeBatch(pastedRecipe, priceMix(pastedRecipe.lines, cost), arrivals, batchSize, invalidCost)
    : null;
  const terms = search.toLocaleLowerCase("ru").replaceAll("ё", "е").trim().split(/\s+/).filter(Boolean);
  const choices = choosing ? available.filter((row) => {
    const label = mixFlavorLabel(row).toLocaleLowerCase("ru").replaceAll("ё", "е");
    return terms.every(term => label.includes(term));
  }) : [];

  function add(row) {
    onChange([...draft, { key: row.key, label: mixFlavorLabel(row), grams: "" }]);
    setSearch("");
    setShown(6);
    setPickerOpen(false);
  }

  function closePaste() {
    if (incoming) onDismissIncoming();
    setFromGuest(false);
    setBatchSize("1");
    setPasted("");
    setPasteOpen(false);
  }

  return (
    <Section id={guideTargets.mix.id} title="Себестоимость микса">
      {!pasteOpen && <RecipeScan onRead={text => {
        setPasted(text);
        setFromGuest(true);
        setPasteOpen(true);
      }}/>}
      {!pasteOpen && quote.lines.map(line => (
        <div className="quote-ingredient" key={line.key}>
          <Field label={line.label} hint={recipeIssue(line) ?? `${f(line.price, 2)} ₽/г`}
            unit="г" value={line.grams} placeholder="0"
            onChange={grams => onChange(draft.map(part => part.key === line.key ? { ...part, grams } : part))} />
          <button type="button" className="del quote-remove" aria-label={`Убрать ${line.label} из микса`}
            onClick={() => onChange(draft.filter(part => part.key !== line.key))}>✕</button>
        </div>
      ))}
      {choosing && available.length > 0 && <>
        <label className="row quote-search">
          <span>Найти на полке</span>
          <input className="grow" type="search" aria-label="Поиск аромата для микса" value={search}
            placeholder="Аромат или бренд" onChange={event => { setShown(6); setSearch(event.target.value); }} />
        </label>
        {choices.slice(0, shown).map(row => <button key={row.key} type="button" className="row tap quote-choice"
          onClick={() => add(row)} aria-label={`Добавить ${mixFlavorLabel(row)}`}>{mixFlavorLabel(row)}<span aria-hidden="true">＋</span></button>)}
        {shown < choices.length && <Tap onClick={() => setShown(n => n + 6)}>Показать ещё {Math.min(6, choices.length - shown)}</Tap>}
        {choices.length === 0 && <div className="empty">Ничего не найдено</div>}
      </>}
      {canAdd && <Tap onClick={() => setPickerOpen(true)}>Добавить аромат</Tap>}
      {!pasteOpen && <CatalogButton title="Найти аромат в Миксологе" quiet
        note="Выберите линейку и укажите цену закупки" onClick={onFind} />}
      {shelf.rows.length === 0 && <Tap onClick={onArrival}>Добавить ароматы в приход</Tap>}
      {!pasteOpen && draft.length > 0 && <CatalogButton bowl title="Пересчитать микс на чашу" onClick={onBowl}
        note={model ? `${model.brand} ${model.model} · ${weight(quote.grams)}\u00a0г` : "Вес по модели и пересчёт пропорций"} />}
      {shelf.rows.length > 0 && !pasteOpen && <Tap onClick={() => setPasteOpen(true)}>Вставить рецепт из Миксолога</Tap>}
      {pasteOpen && <>
        {incoming && <div className="row block" role="status">Из Миксолога · сверьте ароматы и вес. Цены возьмём с вашей полки. Остатки не изменятся.</div>}
        {fromGuest && <div className="row block" role="status">Рецепт гостя · проверьте состав и вес. Перенос в расчёт не списывает остатки.</div>}
        <label className="row block quote-paste">
          <span>Рецепт в граммах</span>
          <textarea aria-label="Рецепт в граммах" value={pasted} maxLength={6000} onChange={event => setPasted(event.target.value)}
            placeholder="Вставьте текст с кнопки «Копировать граммы»" />
        </label>
        {pastedRecipe?.error && <div className="row alert" role="status">{pastedRecipe.error}</div>}
        {pastedRecipe && !pastedRecipe.error && <>
          <Stat label="Общий вес рецепта" value={`${pastedRecipe.total.toLocaleString("ru-RU", { maximumFractionDigits: 6 })} г`} />
          <RecipeBatch value={batchSize} onChange={setBatchSize} plan={batch} replace={draft.length > 0} />
          <Tap disabled={!batch || !!batch.error || pastedRecipe.review.some(part => part.issue)}
            onClick={event => onShift(event, { guest: true, quantity: batchSize,
              parts: pastedRecipe.lines.map(({ key, label, grams }) => ({ key, label, grams })) })}>
            Добавить в план смены
          </Tap>
          {pastedRecipe.review.some(part => part.issue === "line") && <div className="row block alert">
            В план смены можно добавить только рецепт с подтверждённой линейкой.
          </div>}
          {pastedRecipe.missing.length > 0 && <div className="row block alert" role="status">
            Сверьте позиции с вашей полкой или добавьте их вручную.
          </div>}
        </>}
        <Tap disabled={!batch || !!batch.error || pastedRecipe.missing.length > 0} onClick={() => {
          const next = pastedRecipe.lines.map(({ key, label, grams }) => ({ key, label, grams }));
          onChange(next, null, true);
          setPickerOpen(false);
          closePaste();
        }}>{draft.length ? "Заменить состав" : "Перенести состав"}</Tap>
        <Tap tone="sub" onClick={closePaste}>Отменить вставку</Tap>
      </>}
      {!pasteOpen && <RecipeStock capacity={quote.capacity} onMeasure={!addingToMenu && onMeasure} />}
      {!pasteOpen && !!draft.length && <Tap disabled={quote.lines.some(line => line.missing || !(line.weight > 0))}
        onClick={event => onShift(event, { guest: false, quantity: "1", parts: draft })}>В план смены с этим миксом</Tap>}
      {!pasteOpen && quote.lines.some(line => line.price === null && !line.missing && !line.invalidStart) &&
        <Tap onClick={onStock}>Уточнить цены остатков</Tap>}
      {pasteOpen ? null : invalidCost && draft.length > 0 ? <div className="empty" role="status">Исправьте параметры расчёта, чтобы увидеть стоимость микса.</div>
      : quote.total !== null ? <>
        <Stat label={`Табак · ${weight(quote.grams)} г`} value={`${money(quote.tobacco, 1)} ₽`} />
        <Stat label="Уголь, чаши, расходники" value={`${money(quote.extras, 1)} ₽`} />
        <Stat label="Один такой кальян" value={`${money(quote.total, 1)} ₽`} strong />
        {quote.foodCost !== null && <Stat label={`Food cost при цене ${money(cost.price)} ₽`} value={`${f(quote.foodCost, 1)} %`} />}
        {quote.targetPrice !== null && <Stat label={`Цена в меню при цели ${f(cost.targetFoodCost, 1)}%`} value={`${f(quote.targetPrice)} ₽`} />}
      </> : quote.lines.length > 0 && <div className="empty" role="status">
        {quote.lines.some(line => line.missing || line.invalidStart) ? "Для расчёта проверьте остатки на полке."
          : "Для расчёта укажите вес и цену каждого аромата."}</div>}
      {(!pasteOpen || addingToMenu) && quote.lines.length > 0 && quote.lines.every(line => line.weight > 0) && (addingToMenu ?
        <MenuFields initial={{ price: cost.price > 0 ? String(cost.price) : "" }} submit="Сохранить чашу" setPendingRecipes={setPendingRecipes}
          session={session} usedNames={new Set(menu.map(row => menuNameKey(row.name)))} onClose={finish}
          onSave={fields => { if (onMenuAdd(fields)) { finish(); setMenuNotice("Чаша сохранена в меню"); } }} />
        : <Tap disabled={!!session.offer} onClick={() => { setMenuNotice(""); setAddingToMenu(true); }}>Сохранить чашу в меню</Tap>)}
      {menuNotice && <div className="row" role="status">{menuNotice}</div>}
      <Tap tone="sub" onClick={() => { onFinish(); setPickerOpen(false); setSearch(""); closePaste(); if (addingToMenu) finish(); setMenuNotice(""); setExpanded(false); }}>
        Свернуть расчёт микса
      </Tap>
    </Section>
  );
}

function ModalSheet({ label, close, children, catalog = false }) {
  const dialog = useRef(null);
  const heading = useRef(null);
  useEffect(() => { heading.current?.focus({ preventScroll: true }); }, []);

  function onKey(event) {
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      close();
      return;
    }
    if (event.key !== "Tab") return;
    const controls = [...dialog.current.querySelectorAll("button:not(:disabled), a[href], input:not(:disabled), select:not(:disabled), textarea:not(:disabled), summary")]
      .filter(control => control.getClientRects().length > 0 && control.tabIndex >= 0);
    const first = controls[0], last = controls.at(-1);
    if (!first) return;
    const active = dialog.current.ownerDocument.activeElement;
    const wrapBack = event.shiftKey && (active === first || active === heading.current);
    const wrapForward = !event.shiftKey && active === last;
    if (wrapBack || wrapForward) {
      event.preventDefault();
      (wrapBack ? last : first).focus();
    }
  }

  return <div className="overlay" onClick={event => { if (event.target === event.currentTarget) close(); }}>
    <div className={catalog ? "sheet fc-sheet" : "sheet"} ref={dialog} role="dialog" aria-modal="true" aria-labelledby="foodcost-sheet-title" onKeyDown={onKey}>
      <div className="sheet-hd"><b id="foodcost-sheet-title" role="heading" aria-level="2" ref={heading} tabIndex={-1}>{label}</b>
        <button type="button" className="sheet-x" onClick={close}>{catalog ? "Закрыть" : "Готово"}</button></div>
      {children}
    </div>
  </div>;
}

function ReportInterest({ signed, interested, busy, error, request }) {
  const title = "Общий отчёт по точкам";

  return <Section label={title} title={title}>
    {!signed ? <div className="row block">Подать заявку на тест можно в Food Cost в Telegram.</div> : <>
      {interested === true ? <div className="row block" role="status">Заявка на тест принята.</div>
        : <div className="row block">Участвуйте в бесплатном тесте отчёта для нескольких заведений.</div>}
      {interested !== null && <Tap disabled={busy} onClick={() => void request(!interested)}>
        {interested ? "Отозвать заявку" : "Подать заявку на тест"}</Tap>}
      {interested === null && !error && <div className="row block" role="status">Проверяем заявку…</div>}
      {error && <div className="row block alert" role="status">{error}</div>}
      {interested === null && error && <Tap disabled={busy} onClick={() => void request()}>Проверить заявку</Tap>}
    </>}
  </Section>;
}

function VenueSheet({ station, onOpen, onCreate, onClose, onReport, onTransfer, busy, reportInterest, reviewMeasurements, reviewEntry, reviewDrafts }) {
  const [adding, setAdding] = useState(false);
  const [comparing, setComparing] = useState(false);
  const [name, setName] = useState("");
  const current = station.profile.venue;
  const others = station.venueArchives;
  const overview = useMemo(() => comparing ? venueComparison(station) : [], [comparing, station]);
  const cleanName = name.trim();
  const duplicate = [current, ...others.map(venue => venue.name)].some(label =>
    String(label ?? "").trim().toLocaleLowerCase("ru") === cleanName.toLocaleLowerCase("ru"));

  return <ModalSheet label="Заведения" close={onClose}>
    <Section>
      <Stat label={current || "Заведение"} note="Текущее заведение" />
      {reviewDrafts}
      {reviewMeasurements}
      {reviewEntry}
      {others.map(venue => <button key={venue.id} type="button" className="row tap venue-option" disabled={busy}
        aria-label={`Открыть ${venue.name}`} onClick={() => onOpen(venue.id)}>{venue.name}<span aria-hidden="true">›</span></button>)}
      {!adding && <Tap onClick={() => setAdding(true)} disabled={busy}>Добавить заведение</Tap>}
      {others.length > 0 && <Tap onClick={() => setComparing(value => !value)}>
        {comparing ? "Свернуть сравнение" : "Сравнить заведения"}</Tap>}
      {others.length > 0 && <Tap onClick={onReport}>Сводка сети по периодам</Tap>}
      {others.length > 0 && <Tap onClick={onTransfer}>Перемещения между заведениями</Tap>}
    </Section>
    {adding && <form onSubmit={event => { event.preventDefault(); if (cleanName && !duplicate && !busy) onCreate(cleanName); }}>
      <Section title="Новое заведение">
        <label className="row venue-input">
          <span>Название или адрес</span>
          <input value={name} onChange={event => setName(event.target.value)} placeholder="Например, Набережная, 12" />
        </label>
        {duplicate && cleanName && <div className="row alert" role="status">Такое название уже есть. Добавьте адрес.</div>}
        <button type="submit" className="row tap" disabled={!cleanName || duplicate || busy}>Создать заведение</button>
        <Tap tone="sub" onClick={() => setAdding(false)}>Отменить</Tap>
      </Section>
    </form>}
    {comparing && <div role="region" aria-label="Сравнение заведений">
      <Section title="Сравнение заведений">
        {overview.map(venue => <article key={venue.id} className="row block venue-summary">
          <h3>{venue.name}</h3>
          {venue.status !== "Текущий расчёт" && <p className="venue-summary-note">{venue.status}</p>}
          <dl>
            <div><dt>Себестоимость чаши</dt><dd>{venue.cost === null ? "—" : `${money(venue.cost, 1)} ₽`}</dd></div>
            <div><dt>Цена в меню</dt><dd>{venue.menuPrice === null ? "—" : `${money(venue.menuPrice)} ₽`}</dd></div>
            <div><dt>Food cost</dt><dd>{venue.foodCost === null ? "—" : `${f(venue.foodCost, 1)}%`}</dd></div>
          </dl>
          <p className="venue-summary-note">Полка {f(venue.flavors)} · замерено {f(venue.counted)}
            {venue.lastClosed && ` · период закрыт ${shortDate(venue.lastClosed + "T12:00:00")}`}</p>
        </article>)}
        <a className="row tap" download="foodcost-заведения.csv"
          href={"data:text/csv;charset=utf-8," + encodeURIComponent(venueComparisonCsv(overview))}>Скачать сравнение CSV</a>
      </Section>
    </div>}
    <ReportInterest {...reportInterest} />
    <VenueHelp />
  </ModalSheet>;
}

function stockWeightNote(plan, key, always = false) {
  if ((!always && !plan.byUnit) || !plan.changes.length) return;
  const total = plan.changes.reduce((sum, change) => sum + Number(change.quantities[key]), 0);
  return `Вес к записи · ${weight(r2(total))} г`;
}

const measurementIssue = {
  brand: "Укажите бренд для одноимённых ароматов.",
  duplicate: "Оставьте один замер на аромат и бренд.",
  exceeds: "Проверьте вес и учтённые поставки.",
  precision: "После округления вес превышает запас. Укажите точный вес вручную.",
  start: "Сначала исправьте вес на начало периода.",
  unknown: "Сначала добавьте аромат с этим брендом в полку.",
  unit: "Укажите г или кг и вес в этих единицах.",
  weight: "Введите вес от нуля.",
};

const emptyOpeningStock = { name: "", brand: "", weight: "", price: "" };
const openingProblem = {
  unit: measurementIssue.unit,
  name: "нет названия", duplicate: "строка повторяется", exists: "позиция уже на полке", weight: "проверьте вес",
  price: "проверьте цену за грамм, например 8,50",
};

// The inventory tab unmounts while a report is open. Keep the form and the
// optional grid with this station session only, never in the saved station.
function useOpeningStock(rows, scope) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState(emptyOpeningStock);
  const [file, setFile] = useState(null);
  const [message, setMessage] = useState("");
  const request = useRef(0);
  useEffect(() => () => { request.current++; }, []);
  const manual = useMemo(() => open ? previewOpeningStock(
    [OPENING_HEADERS, [draft.name, draft.brand, draft.weight, draft.price]], rows) : null, [open, draft, rows]);
  const stale = Boolean((file?.grid || file?.retry) && file.scope !== scope);
  const importPlan = useMemo(() => open && !stale && file?.grid ? previewOpeningStock(file.grid, rows) : null,
    [open, stale, file, rows]);
  const update = patch => { setDraft(current => ({ ...current, ...patch })); setMessage(""); };
  const dirty = Boolean(draft.name.trim() || draft.weight.trim() || draft.price.trim() ||
    draft.brand.trim() !== (draft.previousBrand || "").trim());
  const pending = dirty || Boolean(file?.loading || file?.grid || file?.previous || file?.retry);
  const cancelFile = () => { request.current++; setFile(null); };
  const restoreFile = () => { request.current++; setFile(file.previous); };
  const clear = () => {
    cancelFile();
    setOpen(false);
    setDraft(emptyOpeningStock);
    setMessage("");
  };

  async function readOpening(source) {
    if (!source) return;
    const id = ++request.current;
    const previous = file?.previous ?? (file?.grid ? file : null);
    setMessage("");
    if (source.size > MAX_IMPORT_BYTES) {
      return setFile({ previous, error: "Размер файла должен быть в пределах 15 МБ." });
    }
    setFile({ loading: true, previous });
    const { table: grid, error, retry } = await readDraftTable(source);
    if (id !== request.current) return;
    if (error) return setFile({ previous, error, retry, scope });
    if (previous) {
      const check = previewOpeningStock(grid, rows);
      if (!check.changes?.length) {
        const first = check.problems?.[0];
        const reason = first ? `Строка ${first.line}. ${openingProblem[first.reason]}` : "Нет новых позиций.";
        return setFile({ previous, error: check.error || reason });
      }
    }
    setFile({ grid, scope });
  }

  return { open, setOpen, draft, setDraft, file, message, setMessage, update, manual, importPlan,
    pending, dirty, stale, recheck: () => setFile({ ...file, scope }), readOpening, cancelFile, restoreFile, clear };
}

function OpeningStock({ session, apply }) {
  const { open, setOpen, draft, setDraft, file, message, setMessage, update, manual, importPlan,
    pending, dirty, readOpening, cancelFile } = session;
  function add(changes) {
    if (!changes.length) return;
    apply(changes);
    setMessage(`Добавлено позиций: ${changes.length}`);
  }

  return <Section id={guideTargets.opening.id} title="Начальные остатки">
    <button type="button" className="row tap" aria-expanded={open} onClick={() => setOpen(value => !value)}>
      {open ? "Свернуть начальные остатки" : "Добавить начальные остатки"}
    </button>
    {pending && <div className="row block"><small>Черновик только в этом окне. В расчёт попадут внесённые позиции.</small></div>}
    {open && <>
      <form onSubmit={event => {
        event.preventDefault();
        if (!manual.changes?.length) return;
        add(manual.changes);
        setDraft(current => ({ ...emptyOpeningStock, brand: current.brand, previousBrand: current.brand }));
      }}>
        <Text label="Аромат на полке" value={draft.name} onChange={name => update({ name })} placeholder="Например, Mint" />
        <Text label="Бренд аромата" value={draft.brand} onChange={brand => update({ brand })} placeholder="Необязательно" />
        <Field label="Вес на начало" unit="г" value={draft.weight} onChange={weight => update({ weight })} />
        <Field label="Цена на начало" unit="₽/г" value={draft.price} onChange={price => update({ price })} placeholder="Необязательно" />
        {draft.name.trim() && draft.weight.trim() && manual.problems[0] &&
          <div className="row alert" role="status">{openingProblem[manual.problems[0].reason]}</div>}
        <button type="submit" className="row tap" disabled={!manual.changes?.length}>Внести остаток</button>
        {dirty && <button type="button" className="row tap sub" onClick={() => {
          setDraft(emptyOpeningStock); setMessage("");
        }}>Очистить строку остатка</button>}
      </form>
      <a className="row tap sub" download="foodcost-начальные-остатки.csv"
        href={"data:text/csv;charset=utf-8," + encodeURIComponent(openingStockCsv)}>Скачать шаблон начальных остатков</a>
      <label className="row tap">
        <span>Загрузить начальные остатки Excel или CSV</span>
        <input type="file" accept=".xlsx,.xls,.csv" className="hidden" onChange={event => {
          void readOpening(event.target.files?.[0]); event.target.value = "";
        }} />
      </label>
      {file?.loading && <div className="row" role="status">Читаю начальные остатки…</div>}
      {(file?.error || importPlan?.error) && <div className="row alert" role="status">{file?.error || importPlan.error}</div>}
      {importPlan?.changes && <>
        <Stat label="Готово к добавлению" value={f(importPlan.changes.length)} note={stockWeightNote(importPlan, "start")} />
        {importPlan.problems.length > 0 && <div className="row block alert" role="status">
          Строк для проверки: {f(importPlan.problems.length)}
          <ul className="measurement-problems">{importPlan.problems.slice(0, 12).map(({ line, name, reason }) => (
            <li key={line}>{line}. {name ? `${name} · ` : ""}{openingProblem[reason]}</li>
          ))}</ul>
        </div>}
        <Tap disabled={!importPlan.changes.length} onClick={() => { add(importPlan.changes); cancelFile(); }}>
          Добавить начальные позиции
        </Tap>
      </>}
      {session.stale && <div className="row alert" role="alert">Изменился период. Сверьте дату остатков или выберите другой файл.</div>}
      {session.stale && file?.grid && <Tap onClick={session.recheck}>Сверить остатки заново</Tap>}
      {file?.retry && !session.stale && <Tap onClick={() => readOpening(file.retry)}>Повторить чтение остатков</Tap>}
      {file?.previous
        ? <Tap onClick={session.restoreFile}>Вернуть прежнюю таблицу остатков</Tap>
        : file && <Tap tone="sub" onClick={cancelFile}>Отменить загрузку остатков</Tap>}
    </>}
    {message && <div className="row" role="status">{message}</div>}
  </Section>;
}

function MeasurementCard({ csv, state, plan, onFile, onApply, onCancel }) {
  return <Section id="food-measurement-import" title="Импорт замеров" footer="Шаблон содержит названия и бренды из полки. Заполните столбец «Осталось г».">
    <a className="row tap" download="foodcost-остатки.csv" href={"data:text/csv;charset=utf-8," + encodeURIComponent(csv)}>
      Скачать шаблон остатков</a>
    <label className="row tap">
      <span>Загрузить замеры Excel или CSV</span>
      <input className="hidden" type="file" accept=".xlsx,.xls,.csv" aria-label="Файл замеров"
        onChange={event => { const file = event.target.files?.[0]; event.target.value = ""; void onFile(file); }} />
    </label>
    {state?.loading && <div className="row" role="status">Читаю таблицу замеров…</div>}
    {(state?.error || plan?.error) && <div className="row alert" role="alert">{state?.error || plan.error}</div>}
    {state?.applied > 0 && <div className="row" role="status"><span className="lb">
      Записано замеров: {f(state.applied)}
      {state.kept > 0 && <small>Сохранены ваши правки · {f(state.kept)}</small>}
    </span></div>}
    {plan && !plan.error && <>
      <Stat label="Будет обновлено" value={f(plan.changes.length)} note={stockWeightNote(plan, "end")} strong />
      {plan.unchanged > 0 && <Stat label="Совпало с полкой" value={f(plan.unchanged)} />}
      {plan.kept && <div className="row" role="status"><span className="lb measurement-kept">
        <b>Сохраним ваши правки · {f(plan.kept.length)}</b>
        <small>{plan.kept.slice(0, 4).join(", ")}{plan.kept.length > 4 ? "…" : ""}</small>
        <small>Чтобы заменить эти замеры данными из таблицы, выберите файл ещё раз.</small>
      </span></div>}
      {plan.changes.slice(0, 4).map(({ row, quantities }) => <Stat key={row.key} label={row.label}
        note={row.invalidEnd ? "Исправление ошибочного замера" : row.counted ? `Текущий замер ${weight(row.endG)} г` : "Первый замер"}
        value={`${weight(Number(quantities.end))} г`} />)}
      {plan.problems.length > 0 && <div className="row block alert">
        <b>Проверьте строки файла ({f(plan.problems.length)})</b>
        <ul className="measurement-problems">
          {plan.problems.slice(0, 6).map(problem => <li key={problem.line}>
            {problem.line}. {problem.name}. {measurementIssue[problem.reason]}</li>)}
        </ul>
      </div>}
      <Tap disabled={plan.changes.length === 0} onClick={onApply}>Применить замеры</Tap>
    </>}
    {state && !state.applied && <Tap tone="sub" onClick={onCancel}>Отменить импорт замеров</Tap>}
  </Section>;
}

/* ── экран знакомства ──────────────────────────────────── */
function Onboarding({ onDone, storageNotice, theme, tg, isActive }) {
  const [p, setP] = useState({
    venue: "", role: "Кальянный мастер", name: "",
    phone: tg?.initDataUnsafe?.user?.phone_number || "", consent: false,
  });
  const ok = p.venue.trim() && p.name.trim() && p.phone.trim().length >= 6 && p.consent;

  const askContact = () => {
    if (!tg?.requestContact || !isActive()) return;
    tg.requestContact((granted, res) => {
      const phone = res?.responseUnsafe?.contact?.phone_number;
      if (granted && phone && isActive()) setP((x) => ({ ...x, phone }));
    });
  };

  return (
    <div className="ios" data-theme={theme}>
      <style>{CSS}</style>
      <main className="page onb">
        <div className="onb-top">
          <div className="onb-badge">TBF</div>
          <h1>Food cost для кальянной</h1>
          <p>Считает реальную себестоимость чаши: табак, уголь, чаши, расходники.
            Перед началом — пара строк о вас.</p>
        </div>

        {storageNotice}
        <CostExample />

        <Section title="Кто вы">
          <Text label="Заведение" value={p.venue} placeholder="Например, Nebo Lounge"
            onChange={(v) => setP({ ...p, venue: v })} />
          <Pick label="Должность" value={p.role} onChange={(v) => setP({ ...p, role: v })}
            options={[["Кальянный мастер", "Кальянный мастер"], ["Старший мастер", "Старший мастер"],
            ["Управляющий", "Управляющий"], ["Владелец", "Владелец"], ["Другое", "Другое"]]} />
          <Text label="Как вас зовут" value={p.name} placeholder="Имя"
            onChange={(v) => setP({ ...p, name: v })} />
          <Field label="Телефон" type="tel" value={p.phone} placeholder="+7 900 000-00-00"
            onChange={(v) => setP({ ...p, phone: v })} />
          {tg?.requestContact && <Tap onClick={askContact}>Подставить номер из Telegram</Tap>}
        </Section>

        <Section footer={<>Расчёты хранятся на устройстве и в вашем хранилище Telegram. В общую базу уходит то, что
          перечислено выше, и итоги отчёта, когда вы нажимаете «Отправить».
          {PRIVACY_URL && <> <a href={PRIVACY_URL} target="_blank" rel="noopener noreferrer">Политика конфиденциальности</a>.</>}</>}>
          <button className="row check" onClick={() => setP({ ...p, consent: !p.consent })}>
            <span className={"box-c" + (p.consent ? " on" : "")}>{p.consent ? "✓" : ""}</span>
            <span className="lb">Согласен передать заведение, должность, имя и телефон
              команде «Табак без фильтра» и получать сообщения по проекту</span>
          </button>
        </Section>

        <button className="cta" disabled={!ok}
          onClick={() => onDone({ ...p, tgId: tg?.initDataUnsafe?.user?.id || null,
            tgUser: tg?.initDataUnsafe?.user?.username || null, createdAt: new Date().toISOString() })}>
          Начать считать
        </button>
        <p className="ft" style={{ textAlign: "center", marginTop: 12 }}>
          Без телефона не пустит — по нему мы связываемся, если в расчётах что-то поедет.
        </p>
      </main>
    </div>
  );
}

/* ══════════════════════════════════════════════════════════ */
export default function FoodCost() {
  const tg = currentTelegram();
  const raw = tg?.initData;
  const userId = tg?.initDataUnsafe?.user?.id;
  const [signed] = useState(() => !!foodPilotLaunch(tg));
  const [generation, restart] = useState(0);
  // A restored WebView can reuse the same SDK object for another account.
  // Retire the old station permanently, even if its user later returns.
  const current = useMemo(() => {
    let expired = false;
    return () => {
      if (!expired && (currentTelegram() !== tg || tg?.initData !== raw || tg?.initDataUnsafe?.user?.id !== userId)) {
        expired = true;
        restart(generation + 1);
      }
      return !expired;
    };
  }, [tg, raw, userId, generation]);
  useEffect(() => {
    window.addEventListener("pageshow", current);
    window.addEventListener("focus", current);
    document.addEventListener("visibilitychange", current);
    tg?.onEvent?.("activated", current);
    return () => {
      window.removeEventListener("pageshow", current);
      window.removeEventListener("focus", current);
      document.removeEventListener("visibilitychange", current);
      tg?.offEvent?.("activated", current);
    };
  }, [tg, current]);
  if (generation && ((signed && !foodPilotLaunch(tg)) || !canOpenStation())) {
    return <div id="food-start"><p role="status">Сеанс изменился. Откройте Food Cost заново через Telegram.</p>
      <button onClick={() => window.location.reload()}>Повторить</button></div>;
  }
  return <FoodCostStation key={generation + ":" + (userId ?? "browser")} tg={tg} current={current} />;
}

function FoodCostStation({ tg, current }) {
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  const isActive = () => mounted.current && current();
  // Telegram can answer a native dialog after the original station has closed.
  const ask = async message => isActive() && await requestConfirmation(message) && isActive();
  const theme = useFoodTheme(tg);
  const support = useFoodCostSupport(tg);
  const salesReward = useFoodReward(tg);
  const pilotLaunch = foodPilotLaunch(tg);
  const recordFirstCost = useFirstCost(pilotLaunch);
  const recordCalculation = useCalculationActivity(pilotLaunch);
  const surfaceOpened = useRef(false);
  const store = useMemo(() => createStationStorage(tg, undefined, current), [tg, current]);
  const savedState = useRef(null);
  const savedOperation = useRef(null);
  const countCloseGuard = useRef(null);
  const measurementEdit = useRef(null);
  const [resumeSheetId, setResumeSheetId] = useState(null);
  const costEdit = useRef(null);
  const mixEdit = useRef(null);
  const lastResult = useRef({});
  const adminBusy = useRef(false);
  const invoiceRead = useRef(0);
  const measurementRead = useRef(0);
  const backupRead = useRef(0);
  const committingInvoice = useRef(null);
  const [d, setStation] = useState(DEFAULTS);
  const [tab, setTab] = useState("cost");
  const [ready, setReady] = useState(false);
  const [{ status: storageStatus }, setStorage] = useState({ status: "device", issue: null });
  const setStorageStatus = status => {
    const issue = store.deviceIssue;
    setStorage(previous => previous.status === status && previous.issue === issue ? previous : { status, issue });
  };
  const [recoveryMessage, setRecoveryMessage] = useState("");
  const [backupMessage, setBackupMessage] = useState("");
  const [backupPreview, setBackupPreview] = useState(null);
  const [copyReceipt, setCopyReceipt] = useState(null);
  const copyAttempt = useRef(0);
  const copied = copyReceipt?.ok ? copyReceipt.target : null;
  const [scrolled, setScrolled] = useState(false);
  const [sheet, setSheet] = useState(null);
  const [periodStart, setPeriodStart] = useState(0);
  const bowlOpen = sheet === "station-bowl" || sheet === "mix-bowl";
  const flavorOpen = sheet === "receipt-flavor" || sheet === "mix-flavor";
  const reportInterest = useReportInterest(pilotLaunch, sheet === "venues");
  const sheetOpener = useRef(null);
  const profileButton = useRef(null);
  const helpButton = useRef(null);
  const [guideSession, setGuideSession] = useState(null);
  const [guideTarget, setGuideTarget] = useState(null);
  const [recipePreview, setRecipePreview] = useState(null);
  const [imp, setImp] = useState(null);         // состояние импорта накладной
  const showInvoicePacks = useMemo(() => imp?.stage === "map" && invoiceUsesPacks(imp),
    [imp?.stage, imp?.grid, imp?.headerRow, imp?.unit, imp?.colUnit]);
  const showInvoicePortions = useMemo(() => imp?.stage === "map" && invoiceUsesPortions(imp),
    [imp?.stage, imp?.grid, imp?.headerRow, imp?.unit, imp?.colUnit]);
  const invoiceOptions = useMemo(() => imp?.stage === "map" ? tableOptions(imp) : [],
    [imp?.stage, imp?.headers, imp?.grid, imp?.headerRow]);
  const [sent, setSent] = useState("");
  const [deleting, setDeleting] = useState(false);
  const [accountMessage, setAccountMessage] = useState("");
  const [metric, setMetric] = useState("total");
  const [shelfQuery, setShelfQuery] = useState("");
  const [shelfLimit, setShelfLimit] = useState(STOCK_PAGE_SIZE);
  const [usageLimit, setUsageLimit] = useState(SUMMARY_PAGE_SIZE);
  const [purchaseLimit, setPurchaseLimit] = useState(SUMMARY_PAGE_SIZE);
  const [measurements, setMeasurements] = useState(null);
  const salesImport = useState(null);
  const [salesFile, setSalesFile] = salesImport;
  const pendingSales = Boolean(salesFile?.loading || salesFile?.sheets || salesFile?.table || salesFile?.previous || salesFile?.retry);
  const [pendingRecipes, setPendingRecipes] = useState(0);
  const [recipeSession, setRecipeSession] = useState(0);
  const editDraft = useRecipeSession(true, d, pilotLaunch?.userId, current);
  const newDraft = useRecipeSession(false, d, pilotLaunch?.userId, current);
  const recovery = editDraft.offer ? editDraft : newDraft.offer ? newDraft : null;
  const [arrivalShelfQuery, setArrivalShelfQuery] = useState("");
  const [arrivalShelfLimit, setArrivalShelfLimit] = useState(SUMMARY_PAGE_SIZE);
  const [invoiceQuery, setInvoiceQuery] = useState("");
  const [invoiceLimit, setInvoiceLimit] = useState(SUMMARY_PAGE_SIZE);
  const [receiptQuery, setReceiptQuery] = useState("");
  const [receiptLimit, setReceiptLimit] = useState(RECEIPT_PAGE_SIZE);
  const [receiptDraft, setReceiptDraft] = useState(null);
  const [receiptNote, setReceiptNote] = useState("");
  const [openingPriceKey, setOpeningPriceKey] = useState(null);
  const setD = (update) => setStation((current) => {
    let next = typeof update === "function" ? update(current) : update;
    if (current.venueId === next.venueId && current !== next) next = trackCountEdits(current, next);
    if (current.transferHead && next.venueId === current.venueId && next.stockMoves === current.stockMoves &&
        next.transferHead === current.transferHead &&
        PERIOD_FIELDS.some(field => next[field] !== current[field])) {
      next = { ...next, transferHead: null };
    }
    if (!current.periodUndo || next.periodUndo !== current.periodUndo) return next;
    if (lastClosure(next) && PERIOD_FIELDS.every((field) => next[field] === current[field])) return next;
    return { ...next, periodUndo: null };
  });
  const set = (patch) => setD((p) => ({ ...p, ...patch }));
  const recordEdit = (update, event) => {
    const at = event.at ?? new Date().toISOString();
    setD(current => {
      const next = update(current);
      if (next === current || next.venueId !== current.venueId) return next;
      return withAction(next, { ...event, at });
    });
  };
  /* каждый шаг открывается с начала — как отдельный экран */
  const go = (k) => { setTab(k); window.scrollTo(0, 0); };
  const openSheet = (event, name) => { sheetOpener.current = event.currentTarget; setSheet(name); };
  const dismissSheet = () => { if (!countCloseGuard.current?.()) setSheet(null); };
  const showPeriod = (event, index) => {
    setPeriodStart(index);
    openSheet(event, "period");
  };
  useEffect(() => {
    if (!bowlOpen && !flavorOpen && !["period", "venue-report", "menu-periods", "shift-losses", "transfer", "counts", "activity", "resume-count", "work-forecast", "shift-plan"].includes(sheet)) return;
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const button = tg?.BackButton;
    const close = dismissSheet;
    if (button && tg.isVersionAtLeast?.("6.1") !== false) {
      button.onClick?.(close);
      button.show?.();
    }
    return () => {
      document.body.style.overflow = previous;
      if (button && tg.isVersionAtLeast?.("6.1") !== false) {
        button.offClick?.(close);
        button.hide?.();
      }
    };
  }, [tg, bowlOpen, flavorOpen, sheet]);
  const guideKey = guidePreferenceKey(d.profile);
  const guide = guideSession?.key === guideKey ? guideSession : null;

  const updateGuide = (progress, visible, key = guideKey) => {
    saveGuideProgress(key, progress);
    setGuideSession({ key, progress, visible });
  };

  const showGuideStep = (step) => {
    updateGuide({ status: "active", step }, true);
    const nextTab = guideSteps[step - 1]?.tab;
    if (nextTab) go(nextTab);
    setGuideTarget({ id: GUIDE_TITLE });
  };

  const reopenGuide = () => {
    const progress = guide?.progress ?? readGuideProgress(guideKey);
    sheetOpener.current = null;
    setSheet(null);
    showGuideStep(progress?.status === "complete" ? 0 : progress?.step ?? 0);
  };

  const hideGuide = status => {
    updateGuide({ status, step: guide.progress.step }, false);
    helpButton.current?.focus({ preventScroll: true });
  };

  const openGuideTarget = (event, target) => {
    if (target.tab) go(target.tab);
    if (target.sheet) openSheet(event, target.sheet);
    if (target.id) setGuideTarget({ ...target });
  };

  useEffect(() => {
    const followFragment = () => {
      const { destination } = guideLaunch(window.location, tg);
      if (!destination) return;
      setTab(destination.tab);
      setGuideSession(current => current?.visible ? { ...current, visible: false } : current);
      setSheet(null);
      setGuideTarget({ ...destination });
    };
    window.addEventListener("hashchange", followFragment);
    return () => window.removeEventListener("hashchange", followFragment);
  }, [tg]);

  useEffect(() => {
    if (sheet || !sheetOpener.current) return;
    const focus = sheetOpener.current.isConnected ? sheetOpener.current : profileButton.current;
    sheetOpener.current = null;
    focus?.focus({ preventScroll: true });
  }, [sheet]);

  useEffect(() => {
    if (!ready || !d.profile?.consent || !guideTarget) return;
    const target = document.getElementById(guideTarget.id) ||
      (guideTarget.fallback && document.getElementById(guideTarget.fallback));
    target?.focus({ preventScroll: true });
    target?.scrollIntoView?.({ block: guideTarget.block ?? "start" });
    setGuideTarget(null);
  }, [d.profile?.consent, guideTarget, ready]);

  useEffect(() => {
    if (surfaceOpened.current) return;
    surfaceOpened.current = true;
    recordFoodActivity(tg);
    openTelegramSurface(tg);
  }, [tg]);

  useEffect(() => {
    let active = true;
    (async () => {
      const loaded = await store.load({ preferDevice: navigator.onLine === false });
      if (!active || loaded.superseded) return;
      const next = { ...DEFAULTS, ...loaded.data };
      savedState.current = next;
      setD(next);
      const launch = guideLaunch(window.location, tg);
      const recipeText = readRecipeLink(window.location, tg);
      if (recipeText) {
        setRecipePreview({ text:recipeText, venue:next.venueId });
        setTab(guideTargets.mix.tab);
        setGuideTarget(guideTargets.mix);
      } else if (launch.destination) {
        setTab(launch.destination.tab);
        setGuideTarget(launch.destination);
      }
      const key = guidePreferenceKey(next.profile);
      const progress = readGuideProgress(key);
      if (progress) {
        const visible = !launch.direct && (progress.status === "offered" || progress.status === "active");
        setGuideSession({ key, progress, visible });
        const resumeTab = guideSteps[progress.step - 1]?.tab;
        if (visible && resumeTab) setTab(resumeTab);
      }
      setStorageStatus(loaded.status);
      setReady(true);
    })();
    return () => { active = false; };
  }, [store, tg]);

  useEffect(() => {
    if (!ready || d === savedState.current) return;
    savedState.current = d;
    const localStatus = savedOperation.current?.data === d ? savedOperation.current.status : store.saveLocal(d);
    savedOperation.current = null;
    setStorageStatus(localStatus === "pending" ? "saving" : localStatus);
    if (!store.canSync) return;
    let active = true;
    const timer = setTimeout(async () => {
      const status = await store.sync();
      if (active) setStorageStatus(status);
    }, 700);
    return () => { active = false; clearTimeout(timer); };
  }, [d, ready, store]);

  useEffect(() => {
    if (storageStatus !== "failed" && storageStatus !== "unsaved-conflict") return;
    // Resume only the latest local write. A visibility event must never upload a report or resolve a conflict.
    const recover = () => {
      if (current()) setStorageStatus(store.retryDevice());
    };
    document.addEventListener("visibilitychange", recover);
    window.addEventListener("pageshow", recover);
    tg?.onEvent?.("activated", recover);
    return () => {
      document.removeEventListener("visibilitychange", recover);
      window.removeEventListener("pageshow", recover);
      tg?.offEvent?.("activated", recover);
    };
  }, [storageStatus, store, current, tg]);

  useEffect(() => {
    const onScroll = () => setScrolled((window.scrollY || 0) > 110);
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  const { arrivals, inv, prices, purchaseTerms, purchaseMode, days, purchaseDays } = d;
  const shelf = useMemo(() => computeShelf({ arrivals, invoices: d.invoices, inv, prices, purchaseTerms, purchaseMode, days, purchaseDays }),
    [arrivals, d.invoices, inv, prices, purchaseTerms, purchaseMode, days, purchaseDays]);
  const coverage = useMemo(() => shelf.openingPricesMissing && (tab === "inv" || tab === "rep")
    ? priceCoverage(shelf) : null, [shelf, tab]);
  const supplierPrices = useMemo(() => collectSupplierPrices(d.supplierPrices, d.arrivals, d.invoices),
    [d.supplierPrices, d.arrivals, d.invoices]);
  const c = useMemo(() => computeCost(d, shelf), [d, shelf]);
  const priceMix = useMemo(() => {
    // Index the shelf only on the first quote, then reuse it across keystrokes.
    let products;
    return (parts, cost) => {
      products ??= new Map(shelf.rows.map(row => [row.key, row]));
      return priceRecipe(parts, products, cost);
    };
  }, [shelf.rows]);
  const costInputIssues = useMemo(() => invalidCostInputs(d, c), [d, c]);
  const supplyIssues = useMemo(() => (d.supplies ?? []).map(supplyInputIssue), [d.supplies]);
  const firstSupplyIssue = supplyIssues.findIndex(Boolean);
  const reviewSupplies = firstSupplyIssue < 0 ? null : () => {
    setGuideTarget({ id: `food-supply-cost-${firstSupplyIssue}` });
    setTab("cost");
  };
  const tobaccoIssues = tobaccoInputIssues(d, c);
  const needsCostFix = costInputIssues.length > 0;
  const needsReportFix = needsCostFix || shelf.hasNegative || shelf.invalidDays || c.invalidFactHookahs;

  const usableStationCost = (station, cost) => Number.isFinite(cost.total) && cost.total > 0 &&
    invalidCostInputs(station, cost).length === 0 &&
    (station.gramSource !== "auto" ||
      (!cost.autoPriceFallback && !shelf.hasNegative && shelf.openingPricesMissing === 0));

  useEffect(() => {
    costEdit.current = null;
    mixEdit.current = null;
  }, [tab, d.venueId]);
  useEffect(() => { lastResult.current = {}; }, [d.venueId]);

  // Compare the actual result in this mounted station only. Neither the
  // ingredients nor these values are stored in the delivery queue or sent.
  const complete = (kind, values) => {
    const previous = lastResult.current[kind];
    if (previous?.length === values.length && previous.every((value, i) => value === values[i])) return;
    lastResult.current[kind] = values;
    recordCalculation();
  };
  const completeStation = cost => {
    if (shelf.hasNegative || cost.avgGram <= 0 || cost.gramsPerBowl <= 0 || !(n(d.hookahs) > 0)) return;
    complete("station", [cost.avgGram, cost.gramsPerBowl, cost.coal, cost.bowls, cost.supplies]);
  };
  const completeMix = (parts, quote) => {
    const before = mixEdit.current;
    mixEdit.current = null;
    if (!before || needsCostFix || shelf.hasNegative) return;
    const result = quote ?? priceMix(parts, c);
    if (!Number.isFinite(result.total) || result.total <= 0) return;
    if (parts.length === before.length && result.lines.every((line, i) =>
      line.key === before[i].key && line.weight === nonnegativeDecimal(before[i].grams))) return;
    complete("mix", [result.extras, ...result.lines.flatMap(line => [line.key, line.weight, line.price])]);
  };

  const updateCost = (patch, value) => {
    set(patch);
    if (!pilotLaunch) return;
    costEdit.current ??= { before: c };
    costEdit.current.valid = nonnegativeDecimal(value) !== null;
  };

  // The totals and the notice above this section change height when a
  // required number is cleared. Keep that input in place above the keyboard.
  const costAnchor = useRef(null);
  const editSupply = (item, key, value) => {
    const field = document.activeElement;
    const edited = { ...item, [key]: value };
    const previousError = supplyInputIssue(item);
    if ((previousError !== supplyInputIssue(edited) || (previousError && key === "name")) && field?.closest(".supply-row")) {
      costAnchor.current = { field, top: field.getBoundingClientRect().top };
    }
    const supplies = d.supplies.map(row => row === item ? edited : row);
    if (key === "cost") updateCost({ supplies }, value);
    else set({ supplies });
  };
  const editTobacco = (patch, value) => {
    const field = document.activeElement;
    const next = tobaccoInputIssues({ ...d, ...patch }, c);
    if ((next.price !== tobaccoIssues.price || next.weight !== tobaccoIssues.weight) &&
        field?.closest("#" + guideTargets.cost.id)) {
      costAnchor.current = { field, top: field.getBoundingClientRect().top };
    }
    updateCost(patch, value);
  };
  React.useLayoutEffect(() => {
    const anchor = costAnchor.current;
    costAnchor.current = null;
    if (!anchor || anchor.field !== document.activeElement) return;
    const delta = anchor.field.getBoundingClientRect().top - anchor.top;
    if (Math.abs(delta) > 1) window.scrollBy(0, delta);
  }, [d.manualGram, d.gramsPerBowl, d.supplies]);

  const commitCostEdit = event => {
    const edit = costEdit.current;
    const changed = edit?.valid && usableStationCost(d, c) &&
      costComponents.some(key => c[key] !== edit.before[key] && c[key] !== exampleCost[key]);
    if (changed) recordFirstCost();

    // Tabbing through related fields is still one calculation. Enter and
    // deliberate navigation commit the last valid result immediately.
    const next = event?.relatedTarget;
    if (next?.matches?.("input:not([readonly])") && event.currentTarget.contains(next)) return;
    costEdit.current = null;
    if (changed) completeStation(c);
    if (mixEdit.current && !next?.closest?.("#" + guideTargets.mix.id)) completeMix(d.mixQuote);
  };

  const reviewShelfCost = (station, cost, completed = true) => {
    if (pilotLaunch && station.gramSource === "auto" &&
      nonnegativeDecimal(station.gramsPerBowl) > 0 && cost.avgGram > 0 && usableStationCost(station, cost)) {
      recordFirstCost();
      if (completed) completeStation(cost);
    }
  };

  const openCalculation = () => {
    commitCostEdit();
    reviewShelfCost(d, c, tab === "inv" || tab === "stock");
    go("cost");
  };

  const selectGramSource = gramSource => {
    set({ gramSource });
    if (pilotLaunch && gramSource === "auto") {
      const next = { ...d, gramSource };
      reviewShelfCost(next, computeCost(next, shelf), gramSource !== d.gramSource);
    }
  };

  const changeMix = (mixQuote, mixBowlModel = null, confirmed = false) => {
    set({ mixQuote, mixBowlModel });
    if (!pilotLaunch || needsCostFix) return;
    mixEdit.current ??= d.mixQuote;
    const quote = priceMix(mixQuote, c);
    if (Number.isFinite(quote.total) && quote.total > 0) recordFirstCost();
    if (confirmed) completeMix(mixQuote, quote);
  };

  const stationModel = readBowl(d.bowlModel);
  const currentBowl = acceptsGrams(stationModel, d.gramsPerBowl) ? stationModel : null;
  const mixModel = readBowl(d.mixBowlModel);
  const acceptBowl = (model, grams, parts) => {
    if (!acceptsGrams(model, grams)) return;
    if (sheet === "mix-bowl") {
      if (!parts) return;
      changeMix(parts, model, true);
    } else {
      const patch = { gramsPerBowl: grams, bowlModel: model };
      set(patch);
      if (pilotLaunch && Number(grams) !== c.gramsPerBowl) {
        const next = { ...d, ...patch };
        const cost = computeCost(next, shelf);
        if (usableStationCost(next, cost) && cost.tobacco > 0 && cost.tobacco !== exampleCost.tobacco) {
          recordFirstCost();
          completeStation(cost);
        }
      }
    }
    setSheet(null);
    buzz("light");
  };

  const menu = useMemo(() => readMenuRecipes(d.menuRecipes), [d.menuRecipes]);
  const periodScope = JSON.stringify([d.venueId, d.history?.[0]?.id, d.days]);
  const opening = useOpeningStock(shelf.rows, periodScope);
  // A preparation list is a transient view, separate from the station and till.
  const shiftScope = useMemo(() => ({}), [d.venueId, d.profile?.tgId, d.history?.[0], recipeSession]);
  const [shiftDraft, setShiftDraft] = useState(null);
  const shift = shiftDraft?.scope === shiftScope ? shiftDraft : null;
  const hasShift = !!shift?.rows.length;
  const openShift = (event, seed) => {
    setShiftDraft({ scope: shiftScope, rows: shift?.rows ?? [], seed });
    openSheet(event, "shift-plan");
  };
  const saveMenuRecipe = (fields, id) => {
    const previous = id ? menu.find(row => row.id === id) : null;
    const entry = menuRecipe({ ...fields, id: id ?? uniqueId(), parts: previous?.parts ?? d.mixQuote });
    if (!entry || (id && !previous) || menu.some(row => row.id !== id && menuNameKey(row.name) === menuNameKey(entry.name))) return false;
    if (!previous) commitCostEdit();
    recordEdit(current => {
      if (current.venueId !== d.venueId) return current;
      const rows = readMenuRecipes(current.menuRecipes);
      if (rows.some(row => row.id !== id && menuNameKey(row.name) === menuNameKey(entry.name))) return current;
      return { ...current, menuRecipes: id ? rows.map(row => row.id === id ? entry : row) : [entry, ...rows] };
    }, { kind: previous ? "editRecipe" : "newRecipe", product: entry.name, cost: nonnegativeDecimal(entry.price),
      previousCost: nonnegativeDecimal(previous?.price) });
    return true;
  };
  const removeMenuRecipe = async (entry) => {
    if (!(await confirmDiscard(`Убрать чашу «${entry.name}» из меню?`, ""))) return;
    editDraft.forget(entry.id);
    recordEdit(current => {
      if (current.venueId !== d.venueId) return current;
      const menuRecipes = readMenuRecipes(current.menuRecipes).filter(row => row.id !== entry.id);
      return { ...current, menuRecipes, menuSales: readMenuSales(menuRecipes, current.menuSales) };
    }, { kind: "dropRecipe", product: entry.name });
  };
  const autoPriceNote = shelf.pricedUsedG > 0 ? "Цена грамма по учтённой реализации на шаге 2."
    : shelf.pricedAvailableG > 0 ? "Средняя цена грамма с учётом начального остатка и поставок." : undefined;
  const invoices = useMemo(() => {
    const totals = new Map();
    for (const row of d.arrivals) {
      if (!row.invoiceId) continue;
      const entry = totals.get(row.invoiceId) ?? { rows: 0, grams: 0, rub: 0 };
      entry.rows++;
      entry.grams += n(row.grams);
      entry.rub += n(row.price);
      totals.set(row.invoiceId, entry);
    }
    return (d.invoices || []).filter(invoice => totals.has(invoice.id))
      .map(invoice => ({ ...invoice, ...totals.get(invoice.id) }));
  }, [d.arrivals, d.invoices]);
  const invoicesById = useMemo(() => new Map(invoices.map(invoice => [invoice.id, invoice])), [invoices]);
  const invoiceResults = useMemo(() => {
    const filter = receiptSearchText(invoiceQuery.trim());
    return filter ? invoices.filter(invoice => receiptSearchText(`${invoice.name} ${invoice.supplier ?? ""}`).includes(filter)) : invoices;
  }, [invoices, invoiceQuery]);
  const arrivalShelfRows = useMemo(() => {
    const filter = receiptSearchText(arrivalShelfQuery.trim());
    return filter ? shelf.rows.filter(row => receiptSearchText(`${row.name} ${row.brand}`).includes(filter)) : shelf.rows;
  }, [shelf.rows, arrivalShelfQuery]);
  const receiptRows = useMemo(() => {
    const terms = receiptSearchText(receiptQuery).trim().split(/\s+/).filter(Boolean);
    if (!terms.length) return d.arrivals;
    return d.arrivals.filter(row => {
      const invoice = invoicesById.get(row.invoiceId);
      const text = receiptSearchText([row.name, row.brand, invoice?.name, (invoice ?? row).supplier].join(" "));
      return terms.every(term => text.includes(term));
    });
  }, [d.arrivals, invoicesById, receiptQuery]);
  const draftGrams = readReceiptAmount(receiptDraft?.grams);
  const draftPrice = readReceiptAmount(receiptDraft?.price);
  const canSaveReceipt = draftGrams !== null && draftPrice !== null;
  const stagedRows = imp?.items, stagedFile = imp?.mapping?.file;
  const duplicateInvoice = useMemo(() => compareInvoiceImport(stagedRows, stagedFile, invoices, d.arrivals)
    ?? previousInvoiceMatch(d, stagedRows, stagedFile),
    [stagedRows, stagedFile, invoices, d.arrivals, d.history, d.periodUndo, d.previousInvoiceFiles]);
  const stagedTotals = useMemo(() => stagedRows && ({
    grams: r2(stagedRows.reduce((total, row) => total + n(row.grams), 0)),
    rub: r2(stagedRows.reduce((total, row) => total + n(row.price), 0)),
  }), [stagedRows]);
  // An answer to a native dialog is only valid for the preview and shelf shown.
  React.useLayoutEffect(() => { committingInvoice.current = null; }, [imp, d.arrivals, d.invoices, d.venueId, tab]);
  // The confirmation belongs to this exact plan, including the venue and counts.
  const orderPlan = useMemo(() => tab === "inv" ? buildPurchasePlan(shelf) : null, [tab, shelf, d.venueId]);
  const purchase = orderPlan?.rows ?? [];
  const orderWarning = orderPlan?.warning;
  const consumption = useMemo(() => tab === "inv" ? shelf.rows.filter(row => row.used > 0 && !row.invalidCount) : [], [tab, shelf.rows]);
  const query = shelf.rows.length > 8 ? receiptSearchText(shelfQuery.trim()) : "";
  const inventoryOrder = useMemo(() => tab === "inv" ? [...shelf.rows].sort((a, b) => a.label.localeCompare(b.label, "ru")) : [], [tab, shelf.rows]);
  const measurementCsv = useMemo(() => tab === "inv" ? stockMeasurementCsv(inventoryOrder) : "", [tab, inventoryOrder]);
  const measurementPlan = useMemo(() => measurements?.grid ? previewMeasurements(measurements.grid, shelf.rows, measurements.edited) : null,
    [measurements, shelf.rows]);
  const inventoryRows = useMemo(() => {
    if (!query) return inventoryOrder;
    const terms = query.split(/\s+/);
    const matches = [];
    for (const row of inventoryOrder) {
      const label = receiptSearchText([row.name, row.brand].join(" ").trim());
      if (label === query) matches.unshift(row);
      else if (terms.every(term => label.includes(term))) matches.push(row);
    }
    return matches;
  }, [inventoryOrder, query]);
  const firstProblem = shelf.hasNegative && shelf.rows.find(row => row.invalidCount);
  const reviewTarget = firstProblem || (shelf.unmeasuredCount ? inventoryOrder.find(row => row.needsMeasurement) : null);
  const focusKey = guideTarget?.ingredient ?? reviewTarget?.key;
  const reviewPeriod = () => {
    setGuideTarget({ id: "food-period" });
    setTab("inv");
  };
  const focusInventory = (row, target) => {
    if (!row) return;
    // Search for the requested row instead of rendering an entire large
    // inventory or scrolling to a hidden row on a later page.
    setShelfQuery(shelf.rows.length > 8 ? [row.name, row.brand].join(" ").trim() : "");
    setShelfLimit(STOCK_PAGE_SIZE);
    setGuideTarget(target);
    setTab("inv");
  };
  const reviewInventory = () => focusInventory(reviewTarget, { id: "food-inventory-problem" });
  const measureIngredient = key => focusInventory(shelf.rows.find(row => row.key === key),
    { id: "food-inventory-problem", block: "center", ingredient: key });
  const reviewPrice = (key) => {
    if (firstProblem) return reviewInventory();
    const row = shelf.rows.find(item => item.key === key && item.missingOpeningPrice)
      ?? shelf.rows.find(item => item.missingOpeningPrice && !item.hasPrice)
      ?? shelf.rows.find(item => item.missingOpeningPrice);
    if (!row) return;
    setOpeningPriceKey(row.key);
    focusInventory(row, { id: "food-opening-price", block: "center" });
  };
  const prev = (d.history || [])[0] || null;
  const stamps = useMemo(() => tab === "rep" || sheet === "shift-losses" ? periodLabels(d.history || []) : [], [tab, sheet, d.history]);
  const costChanges = useMemo(() => compareCostPeriods(prev, c), [prev, c]);
  const dTotal = costChanges?.delta ?? 0;
  // Reconcile the displayed monthly amounts after scaling the unrounded costs.
  const monthRemaining = unitMargin(c.monthRevenue, c.monthTotal);

  const seg = [
    { k: "Табак", v: c.tobacco, col: "var(--blue)" },
    { k: "Уголь", v: c.coal, col: "var(--gray)" },
    { k: "Чаши", v: c.bowls, col: "var(--orange)" },
    { k: "Расходники", v: c.supplies, col: "var(--green)" },
  ];
  const verdict = needsCostFix || c.fc === 0 || c.targetFoodCost === null ? null
    : c.fc <= c.targetFoodCost ? { t: "в пределах цели", cl: "ok" }
      : { t: "выше цели", cl: "warn" };

  /* ── ручной приход ── */
  /* Ручной ввод по логике накладной: партия задаётся один раз,
     дальше добавляются только названия ароматов. */
  const nameRef = useRef(null);
  const receiptWeight = useRef(null);
  const [entry, setEntry] = useState(NEW_RECEIPT);
  const [savedBatch, setSavedBatch] = useState(NEW_RECEIPT);
  const pendingEntry = receiptChanged(entry, savedBatch) && receiptChanged(entry, NEW_RECEIPT);
  const changedReceipt = receiptDraft?.original && receiptChanged(receiptDraft, receiptDraft.original);
  const [session, setSession] = useState([]);

  const brands = useMemo(() => {
    const seen = new Set();
    for (const row of d.arrivals) {
      const brand = String(row.brand || "").trim();
      if (brand) seen.add(brand);
      if (seen.size === 8) break;
    }
    return [...seen];
  }, [d.arrivals]);

  const lineTotal = receiptTotals(entry);
  const pickShelfRow = row => {
    if (d.mixQuote.some(line => line.key === row.key)) return;
    changeMix([...d.mixQuote, { key: row.key, label: mixFlavorLabel(row), grams: "" }]);
    setSheet(null);
  };
  const recordArrival = (values, fromCatalog) => {
    const total = receiptTotals(values);
    if (!values.name.trim() || !total) return;
    const id = uniqueId();
    const item = receiptFlavor(values);
    const addToMix = sheet === "mix-flavor";
    if (addToMix && d.mixQuote.some(line => line.key === item.key)) return;
    const receipt = {
      id, name: item.name, brand: item.brand, grams: String(total.grams), price: String(total.price),
      packG: String(total.packG), ...purchaseSource(values),
    };
    recordEdit(current => current.venueId !== d.venueId ? current : {
      ...current, arrivals: [receipt, ...current.arrivals],
      gramSource: current.arrivals.length === 0 ? "auto" : current.gramSource,
      seenDemo: true,
      ...(addToMix && { mixBowlModel: null,
        mixQuote: [...current.mixQuote, { key: item.key, label: mixFlavorLabel(item), grams: "" }] }),
    }, receiptAction("received", receipt));
    setSession((x) => [id, ...x]);
    buzz("light");
    if (fromCatalog) {
      setSheet(null);
      return;
    }
    // The retained batch values are defaults for the next flavor, not a second order.
    const next = { ...values, name: "", packs: "1" };
    setEntry(next);
    setSavedBatch(next);
    requestAnimationFrame(() => nameRef.current && nameRef.current.focus());
  };
  const addLine = () => recordArrival(entry, false);

  const editReceipt = async (row) => {
    if (receiptDraft?.id === row.id) {
      receiptWeight.current?.focus();
      return;
    }
    if (changedReceipt && !(await confirmDiscard("Исправить другую поставку?", editWarning))) return;
    const invoice = invoicesById.get(row.invoiceId);
    const source = invoice ?? row;
    const original = { id: row.id, grams: String(row.grams), price: String(row.price), invoiceId: invoice?.id,
      supplier: source.supplier ?? "", purchaseDate: source.purchaseDate ||
        (invoice?.importedAt ? dateForPurchaseForm(new Date(invoice.importedAt)) : "") };
    setReceiptDraft({ ...original, original });
    setReceiptNote("");
  };

  const saveReceipt = () => {
    if (!receiptDraft || !canSaveReceipt) return;
    const correctedAt = new Date().toISOString();
    const source = purchaseSource(receiptDraft, !!supplierName(receiptDraft.supplier));
    const { id, invoiceId } = receiptDraft;
    const original = d.arrivals.find(row => row.id === id);
    recordEdit(p => p.venueId === d.venueId ? ({ ...p,
      arrivals: p.arrivals.map(row => row.id === id ? {
        ...row, grams: String(draftGrams), price: String(draftPrice), correctedAt, ...(!invoiceId ? source : {}),
      } : row),
      invoices: invoiceId ? p.invoices.map(invoice => invoice.id === invoiceId ? { ...invoice, ...source } : invoice) : p.invoices,
    }) : p, { ...receiptAction("corrected", { ...original, grams: draftGrams, price: draftPrice }, original), at: correctedAt });
    setReceiptDraft(null);
    setReceiptNote("Поставка исправлена");
    buzz("success");
  };

  const removeReceipt = async (id) => {
    const editing = receiptDraft?.id === id;
    if (editing && changedReceipt && !(await confirmDiscard("Убрать поставку из прихода?", editWarning))) return;
    const removed = d.arrivals.find(row => row.id === id);
    recordEdit(p => p === d && removed ? { ...p, arrivals: p.arrivals.filter(row => row.id !== id) } : p,
      receiptAction("removed", removed ?? {}));
    if (editing) setReceiptDraft(null);
    if (session.includes(id)) setSession(ids => ids.filter(item => item !== id));
    setReceiptNote("");
  };

  const sessionRows = useMemo(() => {
    const ids = new Set(session);
    return d.arrivals.filter(row => ids.has(row.id));
  }, [d.arrivals, session]);
  const sessionG = sessionRows.reduce((t, a) => t + n(a.grams), 0);
  const sessionRub = sessionRows.reduce((t, a) => t + n(a.price), 0);

  const updateInventory = (row, quantities, openingPrice) => {
    // A later manual count wins, including zero and an intentional clear.
    if ("end" in quantities) setMeasurements(current => {
      if ((!current?.loading && !current?.grid) || current.edited?.has(row.key)) return current;
      return { ...current, edited: new Set(current.edited).add(row.key) };
    });
    const edit = p => p.venueId === d.venueId ? updateMeasurements(p, [{ row, quantities, openingPrice }]) : p;
    if ("end" in quantities) recordEdit(edit, measurementAction(row, quantities.end, measurementEdit.current));
    else setD(edit);
  };
  const clearMeasurements = () => { measurementRead.current++; setMeasurements(null); };

  const clearPeriodDrafts = () => {
    setShiftDraft(null);
    opening.clear();
    setSalesFile(null);
    copyAttempt.current++;
    setCopyReceipt(null);
    invoiceRead.current++;
    setImp(null);
    clearMeasurements();
    setInvoiceQuery("");
    setInvoiceLimit(SUMMARY_PAGE_SIZE);
    setReceiptQuery("");
    setReceiptLimit(RECEIPT_PAGE_SIZE);
    setReceiptDraft(null);
    setReceiptNote("");
    setSession([]);
  };
  // A native confirmation may arrive after changing the form, file or venue.
  const discardRequest = useRef(null);
  React.useLayoutEffect(() => { discardRequest.current = null; },
    [d, tab, sheet, measurements, salesFile, opening.draft, opening.file, pendingRecipes, editDraft.offer, newDraft.offer, imp, entry, receiptDraft, backupPreview]);
  const reviewDraft = target => {
    sheetOpener.current = null;
    setSheet(null);
    setTab("inv");
    setGuideTarget({ id: target });
  };
  const reviewDrafts = (pendingSales || opening.pending) && <>
    <div className="row" role="status"><span className="lb">
      <b>Не внесено в расчёт</b>
      <small>При смене заведения, закрытии или возврате периода черновики удалятся. До этого можно вернуться к проверке.</small>
    </span></div>
    {opening.pending && <Tap onClick={() => {
      opening.setOpen(true);
      reviewDraft(guideTargets.opening.id);
    }}>Проверить начальные остатки</Tap>}
    {pendingSales && <Tap onClick={() => reviewDraft("food-stock-review")}>Продолжить сверку продаж</Tap>}
  </>;
  const pendingMeasurements = measurements?.loading ? "Файл замеров ещё читается"
    : measurementPlan?.changes?.length ? `Не записано замеров · ${f(measurementPlan.changes.length)}`
    : measurementPlan?.problems?.length ? `Строк для проверки · ${f(measurementPlan.problems.length)}` : "";
  const reviewMeasurements = pendingMeasurements && <>
    <div className="row" role="status" aria-atomic="true"><span className="lb">
      <b>{pendingMeasurements}</b>
      {sheet === "venues" && !!measurementPlan?.changes?.length &&
        <small>{stockWeightNote(measurementPlan, "end", true)}</small>}
      <small>При переходе файл закроется без записи.</small>
    </span></div>
    <Tap onClick={() => {
      setSheet(null);
      setGuideTarget({ id: "food-measurement-import" });
      setTab("inv");
    }}>Проверить замеры из файла</Tap>
  </>;
  const reviewEntry = pendingEntry && <>
    <div className="row" role="status" aria-atomic="true"><span className="lb invoice-name">
      <b>{entry.name.trim() || "Новая партия"}</b>
      {lineTotal && <small>{weight(lineTotal.grams)} г · {money(lineTotal.price)} ₽</small>}
      <small>При переходе строка не сохранится.</small>
    </span></div>
    <Tap onClick={() => {
      setSheet(null);
      setGuideTarget({ id: "food-receipt-name", block: "center" });
      setTab("stock");
    }}>Вернуться к приходу</Tap>
  </>;
  const editWarning = changedReceipt ? " Правки поставки не сохранятся." : "";
  const draftWarning = (pendingMeasurements ? " Замеры из файла не запишутся." : "")
    + (opening.pending ? " Начальные остатки из черновика не запишутся." : "")
    + (pendingSales ? " Продажи из файла не запишутся." : "")
    + (imp && imp.stage !== "error" ? " Открытая накладная не добавится." : "")
    + editWarning;
  const shiftWarning = hasShift ? " Черновик плана смены удалится." : "";
  const venueWarning = draftWarning + shiftWarning + (pendingEntry ? " Строка не добавится." : "")
    + (pendingRecipes || recovery ? " Правки рецептов не сохранятся." : "");
  const operationBlocked = deleting || sent === "wait" ? "Дождитесь завершения операции."
    : draftWarning || pendingEntry || backupPreview ? "Завершите ввод или проверку открытого файла."
    : store.recovery || ["failed", "conflict", "unsaved-conflict", "unavailable", "local-unavailable"].includes(storageStatus)
      ? "Сначала проверьте сохранение расчётов на устройстве." : "";
  const saveOperation = (before, next) => {
    if (!isActive() || adminBusy.current || operationBlocked || savedOperation.current || savedState.current !== before) {
      return "Данные изменились. Проверьте операцию заново.";
    }
    next = withSheetAction(before, next, new Date().toISOString());
    const status = store.saveLocal(next, { requireDevice: true });
    if (status !== "device" && status !== "pending") {
      if (store.deviceIssue === "changed") {
        setStorageStatus("failed");
        return "На устройстве другая версия. Закройте окно и сверьте расчёты.";
      }
      return "Не удалось записать операцию. Проверьте свободное место и доступ к хранилищу.";
    }
    // The operation has been persisted as one station record. Reuse its
    // verified status in the normal save effect without writing twice.
    savedOperation.current = { data: next, status };
    setStation(next);
  };
  const confirmDiscard = async (question, warning = draftWarning + shiftWarning, pending = {}) => {
    discardRequest.current = pending;
    const edit = editDraft.version(), adding = newDraft.version();
    return await ask(question + warning) && discardRequest.current === pending
      && edit === editDraft.version() && adding === newDraft.version();
  };

  const countNoteForClose = Array.isArray(d.countSheets) && d.countSheets.some(item => item?.status === "open")
    ? " Открытые листы совместной инвентаризации станут недействительны." : "";
  const closePeriod = async () => {
    if (needsReportFix) return;
    const missing = shelf.unmeasuredCount;
    const workUsage = workSnapshot(d, shelf);
    const workNote = workUsage ? ` Для прогноза сохраним расход по ${workUsage.rows.length} из ${shelf.rows.length} позиций.`
      : d.workSchedule ? " Рабочие дни или замеры не подтверждены. В прогноз этот период не войдёт." : "";
    const note = (missing ? ` Позиции без замера (${missing}) перейдут с расчётным остатком.` : "") +
      (shelf.openingPricesMissing ? ` Без начальной цены ещё ${aromas(shelf.openingPricesMissing)}.` : "");
    if (!(await confirmDiscard("Закрыть период? Перенесём остатки, обнулим поставки." + note + workNote + countNoteForClose))) return;
    const inv = Object.fromEntries(shelf.rows.map(r => [r.key, { start: String(r.stockNow), end: "" }]));
    const prices = Object.fromEntries(shelf.rows.filter(r => r.hasPrice && !r.missingOpeningPrice).map(r => [r.key, String(r.perG)]));
    const purchaseTerms = Object.fromEntries(shelf.rows.filter(r => r.latest).map(r => [r.key, r.latest]));
    const variance = reconcileMenu(menu, d.menuSales, d.factHookahs, shelf, d.arrivals);
    const closedSales = !variance.error && menuReport(d, shelf, c, menu, variance);
    const soldMenu = menuTotals(closedSales);
    const preliminary = !d.seenDemo || c.autoPriceFallback || (d.gramSource === "auto" && shelf.openingPricesMissing > 0);
    const basis = soldMenu && !preliminary && menuBasis(d, closedSales, menu, shelf, c);
    const periodId = uid();
    const snap = {
      ...(soldMenu && { soldMenu }),
      ...(basis && { menuBasis: basis }),
      ...(d.shiftLosses?.venue === d.venueId && { losses: { ...lossBasis(d, shelf, variance, closedSales), periodId } }),
      ...(workUsage && { workUsage }),
      ...(!variance.error && !variance.pending.length && { menuOver: { grams: variance.overG, rubles: variance.overRub } }),
      id: periodId, closedAt: new Date().toISOString(), days: n(d.days),
      unmeasuredCount: missing, salesRecorded: filled(d.factHookahs),
      preliminary,
      // The next period may start at zero and no longer carry the missing price.
      ...(coverage && { priceCoverage: coverage }),
      usedG: r2(shelf.usedG), usedRub: r2(shelf.usedRub), avgSold: r2(shelf.avgSold),
      stockG: r2(shelf.stockG), stockRub: r2(shelf.stockRub),
      avgGram: r2(c.avgGram), gramsPerBowl: c.gramsPerBowl,
      coalsPerBowl: n(d.coalsPerBowl),
      factHookahs: c.factHookahs, factGrams: r2(c.factGrams), deltaRub: r2(c.deltaRub),
      tobacco: r2(c.tobacco), coal: r2(c.coal), bowls: r2(c.bowls), supplies: r2(c.supplies),
      total: r2(c.total), price: c.price, fc: r2(c.fc), margin: r2(c.margin), hookahs: c.hookahs,
      top: shelf.rows.filter((r) => r.used > 0).slice(0, 5)
        .map((r) => ({ name: r.label, used: r2(r.used), rub: r2(r.usedRub) })),
    };
    recordEdit((p) => p === d ? ({
      ...p, inv, prices, purchaseTerms, supplierPrices, arrivals: [], invoices: [], factHookahs: "", menuSales: {}, workSchedule: null, shiftLosses: null,
      history: [snap, ...(p.history || [])].slice(0, 24),
      previousInvoiceFiles: rememberInvoiceFiles(snap.id, invoices),
      periodUndo: { id: snap.id, before: Object.fromEntries(PERIOD_FIELDS.map(field => [field, p[field]])),
        previousTail: p.history?.[23] ?? null },
    }) : p, { kind: "closed", at: snap.closedAt });
    clearPeriodDrafts();
    buzz("success");
    go("rep");
  };

  const removePeriod = async (period, index) => {
    const venue = (d.profile.venue || "Заведение").slice(0, 100);
    if (!(await confirmDiscard(`«${venue}» · ${stamps[index]}. Удалить период из истории?`, index === 0 ? shiftWarning : ""))) return;
    // A copy restored as a second venue can retain the original period IDs.
    recordEdit(current => current.venueId !== d.venueId || current.history[index] !== period ? current : {
      ...current, history: current.history.filter((_, i) => i !== index),
      previousInvoiceFiles: index === 0 && current.previousInvoiceFiles?.id === period.id ? null : current.previousInvoiceFiles,
      periodUndo: index === 0 ? null : current.periodUndo,
    }, { kind: "dropPeriod", day: closingDay(period.closedAt) });
  };

  const reopenPeriod = async () => {
    const closure = canReopen(d) && lastClosure(d);
    if (!closure || !(await confirmDiscard("Вернуть последний период? Его поставки, остатки и цены снова можно будет редактировать." + countNoteForClose))) return;
    recordEdit((current) => {
      if (!canReopen(current) || lastClosure(current) !== closure) return current;
      const history = current.history.slice(1);
      if (closure.previousTail) history.push(closure.previousTail);
      return { ...current, ...closure.before, periodUndo: null, history };
    }, { kind: "reopened", day: closingDay(d.history[0].closedAt) });
    clearPeriodDrafts();
    buzz("success");
    go("inv");
  };

  const openInvoice = (file, message) => {
    if (!file) return 0;
    const request = ++invoiceRead.current;
    setImp(file.size <= MAX_IMPORT_BYTES ? { stage: "loading", msg: message }
      : { stage: "error", msg: "Максимальный размер файла 15 МБ. Разделите накладную на части." });
    return file.size <= MAX_IMPORT_BYTES ? request : 0;
  };

  const onPhoto = async (photo) => {
    const request = openInvoice(photo, "Подготавливаем фото…");
    if (!request) return;
    try {
      const fingerprint = await invoiceFingerprint(await photo.arrayBuffer());
      if (request !== invoiceRead.current) return;
      setImp({ stage: "photo", photo, text: "", control: "", file: { name: "Фото накладной", fingerprint } });
      setGuideTarget({ id: "food-invoice-photo" });
    } catch {
      if (request === invoiceRead.current) setImp({ stage: "error", msg: "Не удалось открыть фото. Попробуйте PNG или JPEG." });
    }
  };

  /* ── импорт накладной: Excel / CSV ── */
  const onExcel = async (file) => {
    const request = openInvoice(file, "Читаю файл…");
    if (!request) return;
    try {
      const buf = await file.arrayBuffer();
      if (request !== invoiceRead.current) return;
      const [fingerprint, grid] = await Promise.all([invoiceFingerprint(buf), readSpreadsheet(buf, file.name, { pickSheet: true })]);
      if (request !== invoiceRead.current) return;
      const source = { name: file.name, fingerprint };
      setImp(grid.sheets ? { stage: "sheets", sheets: grid.sheets, file: source } : chooseTableHeader(grid, source));
      setGuideTarget({ id: grid.sheets ? "food-invoice-sheets" : "food-invoice-map" });
    } catch (e) {
      if (request !== invoiceRead.current) return;
      setImp({ stage: "error", msg: "Не смог прочитать файл. Нужен .xlsx, .xls или .csv с таблицей." });
    }
  };

  const pickInvoiceSheet = selected => {
    const { sheets, file } = imp;
    try {
      const mapping = chooseTableHeader(sheets[selected].read(), file);
      setImp({ ...mapping, sheets, selected });
    } catch {
      setImp({ stage: "sheets", sheets, file, selected, error: "Нужна таблица с названием, количеством и суммой. Выберите другой лист или файл." });
    }
  };

  const readMeasurements = async (file) => {
    if (!file) return;
    const request = ++measurementRead.current;
    if (file.size > MAX_IMPORT_BYTES) {
      setMeasurements({ error: "Для файла замеров доступно до 15 МБ. Разделите таблицу на части." });
      return;
    }
    setMeasurements({ loading: true });
    try {
      const grid = await readSpreadsheet(await file.arrayBuffer(), file.name);
      if (request === measurementRead.current) setMeasurements(current => ({ grid, edited: current?.edited }));
    } catch {
      if (request === measurementRead.current) setMeasurements({ error: "Загрузите замеры в формате .xlsx, .xls или .csv." });
    }
  };

  const applyMeasurements = () => {
    if (!measurementPlan?.changes.length) return;
    recordEdit(current => current.venueId === d.venueId ? updateMeasurements(current, measurementPlan.changes) : current,
      { kind: "measurements", count: measurementPlan.changes.length });
    setMeasurements({ applied: measurementPlan.changes.length, kept: measurementPlan.kept?.length });
    buzz("success");
  };

  /* ── импорт накладной: PDF ── */
  const onPdf = async (file) => {
    const request = openInvoice(file, "Читаю PDF…");
    if (!request) return;
    try {
      const buffer = await file.arrayBuffer();
      if (request !== invoiceRead.current) return;
      const fingerprint = await invoiceFingerprint(buffer);
      if (request !== invoiceRead.current) return;
      const g = await pdfToGrid(buffer, () => !mounted.current || request !== invoiceRead.current);
      if (!g || request !== invoiceRead.current) return;
      setImp({ stage: "map", grid: g.grid, headers: g.headers, headerRow: 0,
        file: { name: file.name, fingerprint },
        ...inferInvoiceColumns(g.headers, g.grid.slice(1, 26)) });
    } catch (e) {
      if (request !== invoiceRead.current) return;
      setImp({
        stage: "error",
        msg: e.message === "pdf-module"
          ? "Не загрузился модуль чтения PDF — проверьте интернет или загрузите Excel."
          : e.message === "pdf-columns" ? "Не удалось сопоставить колонки PDF. В строках есть пропуски. Загрузите Excel или CSV, чтобы суммы попали в нужные колонки."
          : e.message === "pages" ? "В PDF может быть до 50 страниц. Разделите документ на части."
            : e.message === "empty" ? "В этом PDF нет текста — похоже, это скан или фотография. Попросите накладную в Excel либо выгрузите её из учётной системы."
              : e.name === "PasswordException" ? "PDF защищён паролем. Попросите копию без пароля или накладную в Excel."
                : "Не удалось прочитать PDF. Проверьте, что файл открывается, или загрузите накладную в Excel.",
      });
    }
  };

  const needsWeightReview = !!imp?.weightWarnings?.length && !imp.weightAccepted;
  const commitImport = async () => {
    if (committingInvoice.current || needsWeightReview) return;
    const commit = {};
    committingInvoice.current = commit;
    const staged = imp;
    try {
      if (duplicateInvoice) {
        const { grams, rub } = stagedTotals;
        const reason = duplicateInvoice.previous ? "Такая накладная была в прошлом периоде. "
          : "Прежняя накладная останется в приходе. ";
        const confirmed = await ask(reason + "Добавить ещё " + weight(grams) + " г на " + money(rub) + " ₽ отдельной поставкой?");
        if (!confirmed || committingInvoice.current !== commit) return;
      }
      const invoice = { id: uid(), ...staged.mapping.file, ...purchaseSource(staged.mapping), importedAt: new Date().toISOString() };
      const items = staged.items.map(row => ({ ...row, invoiceId: invoice.id }));
      recordEdit(p => p.venueId === d.venueId ? ({ ...p, arrivals: [...items, ...p.arrivals], invoices: [invoice, ...(p.invoices || [])],
        gramSource: p.arrivals.length === 0 ? "auto" : p.gramSource, seenDemo: true }) : p,
      { kind: "invoice", at: invoice.importedAt, count: items.length, grams: stagedTotals.grams, cost: stagedTotals.rub });
      buzz("light");
      setImp(current => current === staged ? null : current);
    } finally {
      if (committingInvoice.current === commit) committingInvoice.current = null;
    }
  };

  const dirtyInvoiceId = changedReceipt ? receiptDraft.invoiceId : null;
  const removeInvoice = async (invoice) => {
    const editing = receiptDraft?.invoiceId === invoice.id;
    const name = String(invoice.name ?? "").replace(/\s+/g, " ").trim();
    const label = name && name.length <= 80 ? ` «${name}»` : "";
    const question = `Убрать накладную${label}?\n${positions(invoice.rows)} · ${weight(invoice.grams)} г · ${money(invoice.rub)} ₽.`;
    if (!(await confirmDiscard(question, editing ? editWarning : ""))) return;
    recordEdit(p => p === d ? ({ ...p, arrivals: p.arrivals.filter(row => row.invoiceId !== invoice.id),
      invoices: (p.invoices || []).filter(item => item.id !== invoice.id) }) : p,
    { kind: "dropInvoice", count: invoice.rows, grams: invoice.grams, cost: invoice.rub });
    if (editing) setReceiptDraft(null);
    setReceiptNote("");
  };

  /* ── отчёт ── */
  const review = useMemo(() => (tab === "rep" || sheet === "shift-losses") && !needsReportFix && (menu.length || c.factHookahs)
    ? reconcileMenu(menu, d.menuSales, d.factHookahs, shelf, d.arrivals) : null, [tab, sheet, needsReportFix, menu, d, shelf, c]);
  const soldMenu = useMemo(() => review ? menuReport(d, shelf, c, menu, review) : null, [review, d, shelf, c, menu]);
  const reviewMenu = ({ action, id, key }) => {
    if (action === "measure") return measureIngredient(key);
    if (action === "price") return reviewPrice(key);
    const target = action === "sales"
      ? (shelf.rows.length ? { tab: "inv", id: "food-stock-review" } : guideTargets.opening)
      : guideTargets[action];
    setGuideTarget({ ...target, recipeId: id });
    setTab(target.tab);
  };
  const report = useMemo(() => {
    if (tab !== "rep") return "";
    if (needsCostFix) return "Проверьте поля на вкладке «3 Расчёт». После исправления здесь появится готовый отчёт.";
    if (c.invalidFactHookahs) return "Проверьте количество кальянов по кассе на вкладке «2 Остатки».";
    if (shelf.invalidDays) return "Укажите, сколько дней прошло между пересчётами, на вкладке «2 Остатки».";
    if (shelf.hasNegative) return "Исправьте отмеченные веса на вкладке «2 Остатки», чтобы подготовить отчёт.";
    const top = shelf.rows.filter((r) => r.used > 0 && !r.invalidCount).slice(0, 5)
      .map((r, i) => `${i + 1}. ${r.label} — ${weight(r.used)} г / ${usageAmount(r)}`).join("\n");
    return [
      `FOOD COST · период ${weight(n(d.days))} дн.`,
      [d.profile?.venue, d.profile?.role, d.profile?.name].filter(Boolean).join(" · "),
      ``,
      `Себестоимость кальяна: ${money(c.total, 1)} ₽`,
      d.gramSource === "auto" && shelf.openingPricesMissing ? `Расчёт предварительный. Для ${shelf.openingPricesMissing} позиций нужна цена начального остатка.` : ``,
      c.autoPriceFallback ? `До первой учтённой цены используется ручная цена грамма.` : ``,
      `  табак ${money(c.tobacco, 1)} · уголь ${money(c.coal, 1)} · чаши ${money(c.bowls, 2)} · расходники ${money(c.supplies, 2)}`,
      `Цена грамма: ${money(c.avgGram, 2)} ₽ · в чашу ${weight(c.gramsPerBowl)} г`,
      c.price > 0 ? `Цена ${money(c.price)} ₽ · food cost ${f(c.fc, 1)}% · маржа ${money(c.margin, 1)} ₽` : `Цена не задана`,
      ``,
      shelf.anyCounted && shelf.unmeasuredCount ? `Без замера ещё ${aromas(shelf.unmeasuredCount)}. Расход указан по замерам, остальные остатки расчётные.` : "",
      shelf.anyCounted ? `Реализация: ${reportAmount(shelf.usedG, shelf.usedRub, coverage?.used)}` : `Инвентаризация не проведена`,
      shelf.anyCounted ? `Остаток полки: ${reportAmount(shelf.stockG, shelf.stockRub, coverage?.stock)}` : ``,
      c.factGrams > 0
        ? `Факт. закладка: ${dose(c.factGrams)} г при норме ${weight(c.gramsPerBowl)} г (${r2(c.deltaG) > 0 ? "+" : ""}${dose(c.deltaG)} г → ${r2(c.deltaRub) > 0 ? "+" : ""}${money(c.deltaRub)} ₽ за период)`
        : ``,
      ...menuReportLines(soldMenu),
      prev ? `\nПрошлый период: ${money(prev.total, 1)} ₽ · food cost ${f(prev.fc, 1)}% → сейчас ${money(c.total, 1)} ₽ · ${f(c.fc, 1)}%` : ``,
      costChanges?.changes.length ? `Разница по статьям · ${costChanges.changes.map(row => `${row.label} ${rubleChange(row.delta)}`).join(" · ")}` : ``,
      top ? `\nТоп реализации:\n${top}` : ``,
      ``,
      `План месяца (${weight(c.hookahs)} кальянов): бюджет ${money(c.monthTotal)} ₽` +
      (c.price > 0 ? ` · выручка ${money(c.monthRevenue)} ₽ · остаток после себестоимости ${money(monthRemaining)} ₽` : ``),
    ].filter((x) => x !== ``).join("\n");
  }, [tab, d, shelf, coverage, c, prev, costChanges, monthRemaining, needsCostFix, soldMenu]);

  const csv = useMemo(() => {
    if (tab !== "rep") return "";
    const head = "Аромат;Бренд;Приход г;Приход ₽;Было г;Осталось г;Ушло г;Цена грамма ₽;Сумма ₽;Хватит дней";
    const dec = (x, k = Number.isInteger(x) ? 0 : 2) => f(x, k).replace(/\s/g, "");
    const lines = shelf.rows.map((r) => [
      invoiceCsvText(r.name), invoiceCsvText(r.brand), dec(r.inG), dec(r.inRub), r.invalidStart ? "" : dec(r.startG),
      r.counted && !r.invalidCount ? dec(r.endG) : "", r.counted && !r.invalidCount ? dec(r.used) : "", r.hasPrice ? dec(r.perG, 2) : "",
      r.counted && !r.invalidCount && r.hasPrice ? dec(r2(r.usedRub)) : "",
      shelf.invalidDays || r.daysLeft === null ? "" : dec(r2(r.daysLeft)),
    ].join(";"));
    return "\uFEFF" + [head, ...lines].join("\n");
  }, [tab, shelf]);

  const pendingReportsHref = useMemo(() => d.queue?.length
    ? "data:text/csv;charset=utf-8," + encodeURIComponent(queuedReportsCsv(d.queue)) : "", [d.queue]);

  const historyCsv = useMemo(() => {
    if (tab !== "rep") return "";
    const head = "Дата;Дней;Себестоимость ₽;Табак ₽;Уголь ₽;Чаши ₽;Расходники ₽;Цена ₽;Food cost %;Маржа ₽;Цена грамма ₽;Норма г;Факт закладка г;Реализация г;Реализация ₽;Остаток г;Остаток ₽;Замеры";
    const dec = (x, k = 2) => f(x, k).replace(/\s/g, "");
    const periods = [...(d.history || [])].reverse();
    const extra = periods.some(h => h.priceCoverage);
    // Keep partial sums out of exact totals. A known zero still exports as 0,00.
    const amount = (rubles, part) => {
      const note = coverageNote(part);
      return { total: note ? "" : dec(rubles), partial: note && part.pricedG > 0 ? dec(rubles) : "", note };
    };
    const lines = periods.map(h => {
      const used = amount(h.usedRub, h.priceCoverage?.used);
      const stock = amount(h.stockRub, h.priceCoverage?.stock);
      return [
        new Date(h.closedAt).toLocaleDateString("ru-RU"), weight(n(h.days)).replace(/\s/g, ""),
        dec(h.total), dec(h.tobacco), dec(h.coal), dec(h.bowls), dec(h.supplies),
        dec(h.price), dec(h.fc), dec(h.margin), dec(h.avgGram),
        dec(h.gramsPerBowl), doseNote(h) ? "" : dec(h.factGrams),
        dec(h.usedG), used.total, dec(h.stockG), stock.total,
        h.unmeasuredCount == null ? "Нет отметки" : countNote(h) || "Полные",
        ...(extra ? [used.partial, stock.partial, invoiceCsvText(used.note), invoiceCsvText(stock.note)] : []),
      ].join(";");
    });
    const checks = extra ? ";Реализация к сверке ₽;Остаток к сверке ₽;Цены реализации;Цены остатка" : "";
    return "\uFEFF" + [head + checks, ...lines].join("\n");
  }, [tab, d.history]);

  const payload = useMemo(() => ({
    type: "report",
    ts: new Date().toISOString(),
    venue: d.profile?.venue || "", role: d.profile?.role || "",
    name: d.profile?.name || "", phone: d.profile?.phone || "",
    tgId: d.profile?.tgId || "", tgUser: d.profile?.tgUser || "",
    days: n(d.days), hookahsMonth: c.hookahs, hookahsFact: c.factHookahs,
    avgGram: r2(c.avgGram), gramsPerBowl: c.gramsPerBowl, factGrams: r2(c.factGrams),
    tobacco: r2(c.tobacco), coal: r2(c.coal), bowls: r2(c.bowls), supplies: r2(c.supplies),
    total: r2(c.total), price: c.price, fc: r2(c.fc), margin: r2(c.margin),
    usedG: r2(shelf.usedG), usedRub: r2(shelf.usedRub),
    stockG: r2(shelf.stockG), stockRub: r2(shelf.stockRub),
    flavors: shelf.rows.length,
    periods: (d.history || []).length,
    prevTotal: prev ? prev.total : "",
  }), [d, c, shelf, prev]);

  const sendReport = async (queued = null) => {
    if (!isActive() || adminBusy.current || (!queued && needsReportFix)) return;
    adminBusy.current = true;
    setSent("wait");
    try {
      const report = queued?.requestId ? queued : { ...(queued || payload), requestId: reportId() };
      const canQueue = !!queued || (d.queue || []).length < 100;
      if (canQueue && report !== queued) {
        const queue = queued ? d.queue.map(item => item === queued ? report : item) : [...(d.queue || []), report];
        const next = { ...d, queue };
        store.saveLocal(next);
        setD(next);
      }
      const res = await postToAdmin(report);
      if (!isActive()) return;
      if (res.ok) {
        if (canQueue) setD(current => ({ ...current, queue: (current.queue || []).filter(item => item.requestId !== report.requestId) }));
        setSent("ok");
        buzz("success");
      } else if (!canQueue) {
        setSent("full");
      } else {
        setSent("unconfirmed");
      }
    } finally {
      adminBusy.current = false;
    }
  };

  const copy = async (text, target) => {
    const attempt = ++copyAttempt.current;
    setCopyReceipt(null);
    let ok = false;
    try {
      await navigator.clipboard.writeText(text);
      ok = true;
    } catch { /* Report the failure next to the relevant export. */ }
    if (attempt !== copyAttempt.current) return;
    setCopyReceipt({ target, ok });
    setTimeout(() => {
      if (attempt === copyAttempt.current) setCopyReceipt(null);
    }, ok ? 1800 : 2500);
  };

  const reloadStation = async (useCloud = false) => {
    const request = {};
    if (useCloud) {
      const reports = d.queue?.length ? " Очередь отчётов тоже заменится." : "";
      const question = (store.recovery ? "Открыть копию Telegram вместо текущих правок? Запись на устройстве не изменится."
        : "Заменить расчёты на устройстве копией Telegram? Свою копию можно скачать.") + reports;
      if (!(await confirmDiscard(question, venueWarning, request))) return;
    }
    // A receipt draft can change while Telegram is reading the snapshot.
    // Cancel before the storage layer overwrites the device copy.
    const loaded = await store.load({ useCloud,
      shouldApply: () => !useCloud || (isActive() && discardRequest.current === request) });
    if (loaded.superseded) return;
    if (loaded.status === "unavailable" && store.recovery) {
      setRecoveryMessage("Целой копии в Telegram нет или она недоступна. Текущие данные оставили.");
      return;
    }
    setRecoveryMessage("");
    if (loaded.status !== "unavailable") {
      const next = { ...DEFAULTS, ...loaded.data };
      if (useCloud || next.venueId !== d.venueId) clearVenueView();
      savedState.current = next;
      setD(next);
    }
    setStorageStatus(loaded.status);
    return loaded;
  };

  const retryStorage = async () => {
    if (storageStatus === "local-unavailable") return reloadStation();
    if (!store.canSync || storageStatus === "unsaved-conflict") {
      setStorageStatus(store.retryDevice());
      return;
    }
    if (storageStatus === "cached" || storageStatus === "unavailable") {
      const loaded = await reloadStation();
      // An empty cloud can leave the local copy pending. Finish this explicit
      // retry only for the same Telegram session and its own confirmed profile.
      const owner = loaded?.data?.profile;
      if (loaded?.status !== "pending" || !owner?.consent || !pilotLaunch ||
        String(owner.tgId) !== String(pilotLaunch.userId) ||
        foodPilotLaunch(currentTelegram())?.raw !== pilotLaunch.raw) return;
    }
    setStorageStatus("saving");
    setStorageStatus(await store.sync());
  };

  const openSaved = async () => {
    if (!(await confirmDiscard("Открыть сохранённую версию? Правки в этом окне пропадут.", venueWarning))) return;
    const saved = store.openSaved();
    if (!saved) {
      setRecoveryMessage("Не удалось проверить сохранённую версию. Правки остались в этом окне.");
      return;
    }
    const next = { ...DEFAULTS, ...saved.data };
    clearVenueView();
    savedState.current = next;
    setD(next);
    setStorageStatus(saved.status);
    setRecoveryMessage("");
    go("cost");
  };

  const confirmRecovery = async () => {
    if (!(await confirmDiscard("Заменить повреждённую запись на устройстве? Сохранится только проверенная версия.", ""))) return;
    const result = store.confirmRecovery();
    setStorageStatus(result);
    setRecoveryMessage(result === "review-failed" && !["quota", "changed"].includes(store.deviceIssue)
      ? "Сохранить не удалось. Скачайте копию расчётов." : "");
  };

  const exportBackup = () => {
    const json = JSON.stringify(exportCalculations(d));
    const url = URL.createObjectURL(new Blob([json], { type: "application/json" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = `foodcost-${new Date().toISOString().slice(0, 10)}.json`;
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
  };

  const previewBackup = async (file) => {
    if (!file) return;
    const request = ++backupRead.current;
    setBackupMessage("");
    setBackupPreview(null);
    try {
      if (file.size > MAX_IMPORT_BYTES) throw new Error("file size");
      const restored = readCalculations(JSON.parse(await file.text()));
      if (request !== backupRead.current) return;
      const otherVenues = restored.venues?.others ?? [];
      const states = [restored.data, ...otherVenues.map(venue => venue.data)];
      setBackupPreview({ restored, request, venueId: d.venueId, count: states.length,
        losses: states.some(state => state.shiftLosses || state.periodUndo?.before?.shiftLosses || state.history.some(p => p.losses)),
        receipts: states.reduce((sum, state) => sum + state.arrivals.length, 0),
        periods: states.reduce((sum, state) => sum + state.history.length, 0) });
    } catch {
      if (request === backupRead.current) setBackupMessage("Не удалось открыть копию. Выберите файл Food Cost в формате JSON.");
    }
  };

  const applyBackup = async (asNew) => {
    const preview = backupPreview;
    if (!preview || preview.request !== backupRead.current || preview.venueId !== d.venueId) return;
    if (!asNew) {
      const question = preview.restored.venues ? `Заменить расчёты всех заведений? В копии заведений: ${preview.count}.`
        : `Заменить расчёты текущего заведения? В копии ${preview.receipts} поставок и ${preview.periods} периодов.`;
      if (!(await confirmDiscard(question, venueWarning)) || preview.request !== backupRead.current) return;
    }
    const prefix = `venue_${uniqueId()}`;
    setD(current => {
      if (current.venueId !== preview.venueId) return current;
      return asNew ? appendVenueCalculations(current, preview.restored, prefix) : restoreCalculations(current, preview.restored);
    });
    // Appending a separate venue leaves the active calculation and its drafts intact.
    if (asNew) {
      backupRead.current++;
      setBackupPreview(null);
    } else clearVenueView();
    setBackupMessage(asNew ? `Добавлено заведений: ${preview.count}` : "Расчёты восстановлены");
  };

  const clearVenueView = () => {
    clearPeriodDrafts();
    editDraft.clear();
    newDraft.clear();
    setRecipeSession(session => session + 1);
    backupRead.current++;
    setBackupPreview(null);
    setEntry(NEW_RECEIPT);
    setSavedBatch(NEW_RECEIPT);
    setArrivalShelfQuery("");
    setArrivalShelfLimit(SUMMARY_PAGE_SIZE);
    setShelfQuery("");
    setShelfLimit(STOCK_PAGE_SIZE);
    setUsageLimit(SUMMARY_PAGE_SIZE);
    setPurchaseLimit(SUMMARY_PAGE_SIZE);
    setOpeningPriceKey(null);
    setSent("");
  };

  const openVenue = async (id, name) => {
    if (adminBusy.current) return;
    if (venueWarning && !(await confirmDiscard(name ? "Создать заведение и перейти в него?" : "Сменить заведение?", venueWarning))) return;
    if (adminBusy.current) return;
    setD(current => switchVenue(current, id, name));
    clearVenueView();
    setBackupMessage("");
    setSheet(null);
    go(name ? "stock" : tab === "rep" ? "rep" : "cost");
  };

  const storageLabel = {
    cloud: "Копия в Telegram обновлена",
    device: "Расчёты хранятся на этом устройстве",
    saving: "Сохраняем в Telegram…",
    pending: "Расчёты сохранены на устройстве. Копия в Telegram ждёт синхронизации.",
    "too-large": "Расчёты сохранены на устройстве. Объём превышает лимит копии Telegram.",
    cached: "Открыта копия с устройства. Хранилище Telegram недоступно.",
    conflict: venueWarning
      ? "Есть две версии расчётов. В файл войдут только сохранённые данные."
      : "Есть две версии расчётов. Ваши правки сохранены на этом устройстве.",
    "unsaved-conflict": "В Telegram другая версия. Последние правки пока только в этом окне.",
    "local-unavailable": "Не удалось прочитать расчёты на устройстве. Проверьте доступ к хранилищу.",
    review: "Открыты уцелевшие строки. Сверьте данные перед сохранением.",
    "review-failed": "Проверенные данные пока только в этом окне.",
    protected: "Запись на устройстве не изменена. Правки пока только в этом окне.",
    unavailable: "Не удалось открыть копию из Telegram. Попробуйте снова.",
    failed: "Не удалось сохранить последние правки.",
  }[storageStatus];
  const reviewing = !!store.recovery || (storageStatus === "failed" && ["quota", "changed"].includes(store.deviceIssue));
  const storageNotice = reviewing ? <StorageReview store={store} status={storageStatus} hasProfile={!!d.profile?.consent}
    onDownload={exportBackup} onRetry={retryStorage} onOpen={openSaved} onConfirm={confirmRecovery}
    onCloud={() => reloadStation(true)} message={recoveryMessage} />
    : ["pending", "too-large", "cached", "conflict", "unsaved-conflict", "local-unavailable", "unavailable", "failed"].includes(storageStatus) && (
    <div className="storage-notice" role="status">
      <span>{storageLabel}</span>
      {storageStatus === "conflict" || storageStatus === "unsaved-conflict" ? <div className="storage-actions">
        {storageStatus === "unsaved-conflict" && <button type="button" onClick={retryStorage}>Сохранить на устройстве</button>}
        <button type="button" onClick={exportBackup}>Скачать свои расчёты</button>
        {venueWarning && <small>Завершите ввод перед заменой копии.{venueWarning}</small>}
        <button type="button" onClick={() => reloadStation(true)}>Открыть копию Telegram</button>
        {pendingReportsHref && <>
          <a href={pendingReportsHref} download="foodcost-очередь.csv">Скачать очередь CSV</a>
          <small>Неподтверждённых отчётов на устройстве: {d.queue.length}.</small>
        </>}
      </div> : ["too-large", "failed"].includes(storageStatus) ? <div className="storage-actions">
        <button type="button" onClick={exportBackup}>Скачать копию расчётов</button>
        {storageStatus === "failed" && <button type="button" onClick={retryStorage}>Повторить</button>}
      </div>
        : (store.canSync || storageStatus === "local-unavailable") && <button type="button" onClick={retryStorage}>Повторить</button>}
    </div>
  );

  const deleteProfile = async () => {
    if (adminBusy.current) return;
    if (!(await ask("Удалить профиль и все расчёты? Запрос на удаление ваших данных уйдёт в базу TBF."))) return;
    if (!isActive() || adminBusy.current) return;
    adminBusy.current = true;
    setDeleting(true);
    setAccountMessage("");
    try {
      const result = await postToAdmin({ ...payload, type: "delete" });
      if (!isActive()) return;
      if (!result.ok) {
        setAccountMessage("Запрос на удаление не подтверждён. Профиль и расчёты сохранены.");
        return;
      }
      store.saveLocal(DEFAULTS);
      setStorageStatus(await store.sync());
      if (!isActive()) return;
      store.clearLegacy();
      savedState.current = DEFAULTS;
      saveGuideProgress(guideKey, null);
      setGuideSession(null);
      clearVenueView();
      setD(DEFAULTS); setSheet(null); setTab("cost");
    } finally {
      setDeleting(false);
      adminBusy.current = false;
    }
  };

  const resetAll = async () => {
    if (!(await confirmDiscard("Очистить расчёты текущего заведения и вернуть значения по умолчанию?", venueWarning))) return;
    setD(current => current.venueId === d.venueId ? {
      ...DEFAULTS, profile: current.profile, queue: current.queue,
      venueId: current.venueId, venueArchives: current.venueArchives,
    } : current);
    clearVenueView();
    go("cost"); setSheet(null);
  };

  if (!ready) return <div className="ios" data-theme={theme}><style>{CSS}</style><div className="boot">Загружаю…</div></div>;
  if (!d.profile?.consent) return <Onboarding theme={theme} storageNotice={storageNotice} tg={tg} isActive={isActive} onDone={(p) => {
    if (!isActive()) return;
    const launch = guideLaunch(window.location, tg);
    const profile = { ...p, consent: true };
    set({ profile });
    updateGuide({ status: "offered", step: 0 }, !launch.direct, guidePreferenceKey(profile));
    go(launch.destination?.tab ?? "stock");
    if (launch.destination) setGuideTarget(launch.destination);
    else if (!launch.direct) setGuideTarget({ id: GUIDE_TITLE });
  }} />;

  const TABS = [["stock", "1 Приход"], ["inv", "2 Остатки"], ["cost", "3 Расчёт"], ["rep", "4 Отчёт"]];
  const initials = (d.profile.name || "?").trim().slice(0, 1).toUpperCase();

  return (
    <div className="ios" data-theme={theme}>
      <style>{CSS}</style>

      <header className="nav">
        <div className="nav-top">
          <span className="nav-t">Food Cost</span>
          <span className="nav-r">
            <span className={"nav-v" + (scrolled && !needsCostFix ? " on" : "")}
              aria-hidden={needsCostFix || !scrolled}>{!needsCostFix && `${money(c.total, 1)} ₽`}</span>
            <button ref={helpButton} type="button" className="food-guide-help" onClick={reopenGuide}
              aria-label="Знакомство с Food Cost" title="Знакомство с Food Cost"
              aria-controls={guide?.visible ? GUIDE_REGION : undefined} aria-expanded={!!guide?.visible}>?</button>
            <button className="ava" ref={profileButton} onClick={event => openSheet(event, "profile")} aria-label="Профиль">{initials}</button>
          </span>
        </div>
        <div className="segctl">
          {TABS.map(([k, t]) => (
            <button key={k} data-on={tab === k ? "1" : "0"}
              aria-current={tab === k ? "step" : undefined} onClick={k === "cost" ? openCalculation : () => { commitCostEdit(); go(k); }}>{t}</button>
          ))}
        </div>
      </header>

      <main className="page" onBlur={commitCostEdit} onKeyDown={event => {
        if (event.key === "Enter") commitCostEdit();
      }}>
        {reviewing && storageNotice}
        {recovery && <Section label="Черновик рецепта">
          <div className="row" role="status"><span className="lb">
            <b>{recovery === editDraft ? "Чаша не сохранена" : "Новая чаша не сохранена"}</b>
            <small>Вернём название и цену в форму. Меню изменится после сохранения.</small>
          </span></div>
          <Tap onClick={() => {
            if (!isActive()) return;
            recovery.restore();
            setTab("cost");
            setGuideTarget(recovery === editDraft ? guideTargets.menu : guideTargets.mix);
          }}>Восстановить черновик</Tap>
          <Tap tone="sub" onClick={recovery.clear}>Удалить черновик</Tap>
        </Section>}
        {guide?.visible && <GettingStarted index={guide.progress.step} demo={<CostExample />} supportAvailable={!!support}
          hasMeasurements={shelf.anyCounted} hasSupplierPrices={supplierPrices.length > 0} hasMenu={menu.length > 0}
          hasSalesPlan={salesReward.signed}
          onStep={showGuideStep} onPause={() => hideGuide("paused")} onFinish={() => hideGuide("complete")} onTarget={openGuideTarget} />}
        <div className="hero">
          {d.venueArchives.length > 0 && <button type="button" className="venue-picker"
            aria-label="Сменить заведение" onClick={event => openSheet(event, "venues")}>{d.profile.venue} <span aria-hidden="true">⌄</span></button>}
          <div className="fc-hero-head">
            <div>
              <div className="cap">Один кальян обходится вам в</div>
              <div className="big">{needsCostFix ? "—" : <>{money(c.total, 1)}<em>₽</em></>}</div>
              {currentBowl && <small className="fc-selected">{currentBowl.brand} {currentBowl.model}</small>}
            </div>
            <button type="button" className="fc-hero-model" aria-haspopup="dialog" aria-label="Изменить чашу заведения"
              onClick={event => openSheet(event, "station-bowl")}>
              <BowlGlyph size={72} shape={currentBowl?.shape}/>
              <span>{c.gramsPerBowl > 0 ? weight(c.gramsPerBowl) + " г" : "Чаша"} ›</span>
            </button>
          </div>
          <div className="meta">
            {needsCostFix ? "Проверьте параметры на вкладке «3 Расчёт»" : c.price > 0
              ? <>При цене {money(c.price)} ₽ остаётся <b>{money(c.margin, 1)} ₽</b> после себестоимости чаши</>
              : <>Укажите цену в меню на вкладке «3 Расчёт»</>}
          </div>
          <div className="pills">
            {verdict && <span className={"pill-fc " + verdict.cl}>Food cost {f(c.fc, 1)}% — {verdict.t}</span>}
            {prev && !needsCostFix && (
              <span className={"pill-fc " + (dTotal > 0 ? "warn" : dTotal < 0 ? "ok" : "")}>
                {dTotal > 0 ? "↑" : dTotal < 0 ? "↓" : "="} {money(Math.abs(dTotal), 1)} ₽ к прошлому периоду
              </span>
            )}
          </div>
          {!needsCostFix && <>
            <div className="storage" aria-hidden="true">
              {seg.filter(s => s.v > 0).map(s => <div key={s.k} style={{ flexGrow: s.v, background: s.col }} />)}
            </div>
            <div className="legend">
              {seg.map(s => <span key={s.k}><i style={{ background: s.col }} />{s.k} <b>{money(s.v, 1)} ₽</b>
                <em>{portion(s.v, c.total)}</em></span>)}
            </div>
          </>}
        </div>

        {!reviewing && storageNotice}

        {!d.seenDemo && (
          <div className="banner">
            <div>Исходные цифры приведены для примера. Введите свои цены, вес чаши и число продаж.</div>
            <button onClick={() => set({ seenDemo: true })}>Понятно</button>
          </div>
        )}

        {/* ═══════ 1 · ПРИХОД ═══════ */}
        {tab === "stock" && (
          <>
            <Step num="1" title="Внесите накладные"
              text="Найдите аромат в каталоге, загрузите накладную или заполните партию вручную."
              status={d.arrivals.length ? `Внесено позиций: ${d.arrivals.length}` : "Пока ничего не внесено"} />
            <CatalogButton title="Ароматы из Миксолога" note="Добавить поставку по бренду и линейке"
              onClick={event => openSheet(event, "receipt-flavor")} />

            {/* импорт файлом */}
            <Section id={guideTargets.invoice.id} title="Загрузить накладную файлом"
              footer="Для выгрузки из 1С или iiko выберите Excel или CSV. В книге с несколькими листами укажите нужный лист. PDF нужен с текстовым слоем, для скана выберите фото.">
              <label className="row tap">
                <span>Выбрать Excel или CSV</span>
                <input type="file" accept=".xlsx,.xls,.csv" className="hidden"
                  onChange={(e) => { onExcel(e.target.files?.[0]); e.target.value = ""; }} />
              </label>
              <label className="row tap">
                <span>Выбрать PDF</span>
                <input type="file" accept="application/pdf" className="hidden"
                  onChange={(e) => { onPdf(e.target.files?.[0]); e.target.value = ""; }} />
              </label>
              <label className="row tap">
                <span>Выбрать фото накладной</span>
                <input type="file" accept="image/*" className="hidden"
                  onChange={event => { onPhoto(event.target.files?.[0]); event.target.value = ""; }} />
              </label>
              <a className="row tap sub" download="shablon-nakladnoy.csv"
                href={"data:text/csv;charset=utf-8," + encodeURIComponent("\uFEFFНаименование;Вес г;Сумма ₽\nGrape;250;1900\nMint;250;1750\n")}>
                <span>Скачать шаблон таблицы</span></a>
            </Section>

            {imp?.stage === "photo" && <Section id="food-invoice-photo" title="Сверка с фото">
              <PhotoInvoice key={invoiceRead.current} draft={imp} nextId={uid} close={() => setImp(null)}
                patch={patch => setImp(current => current?.photo === imp.photo ? { ...current, ...patch } : current)}
                preview={result => {
                  setImp({ stage: "preview", ...result, mapping: imp });
                  setGuideTarget({ id: "food-invoice-preview" });
                }} />
            </Section>}

            {imp?.stage === "loading" && (
              <Section>
                <div className="empty">{imp.msg}</div>
                <Tap onClick={() => { invoiceRead.current++; setImp(null); }}>Отменить</Tap>
              </Section>
            )}

            {imp?.stage === "error" && (
              <Section>
                <div className="row alert"><span className="lb two"><b>Не вышло</b><small>{imp.msg}</small></span></div>
                <Tap onClick={() => setImp(null)}>Закрыть</Tap>
              </Section>
            )}

            {imp?.sheets && (
              <Section id="food-invoice-sheets" title="Откуда взять товары">
                <SheetPicker draft={imp} onPick={pickInvoiceSheet} />
                {imp.stage === "sheets" && <>
                  {imp.error && <div className="row alert" role="alert">{imp.error}</div>}
                  <Tap tone="red" onClick={() => setImp(null)}>Отменить</Tap>
                </>}
              </Section>
            )}

            {imp?.stage === "map" && (
              <Section id="food-invoice-map" title="Что в каких колонках"
                footer={imp.unit === "row"
                  ? "Переведём килограммы в граммы. У штучных товаров умножим количество на вес пачки."
                  : "Сверьте колонки с накладной. Если выбрана фасовка, вес пачки из этой колонки умножается на количество."}>
                {imp.table && <InvoiceTable key={invoiceRead.current + "-" + imp.selected} draft={imp} change={setImp} />}
                <Pick label="Название" value={imp.colName} onChange={(v) => setImp({ ...imp, colName: v, error: null })}
                  options={[["", "Выберите колонку"], ...invoiceOptions]} />
                <Pick label="Бренд" value={imp.colBrand} onChange={(v) => setImp({ ...imp, colBrand: v, error: null })}
                  options={[["", "Нет колонки"], ...invoiceOptions]} />
                <Pick label="Вес или количество" value={imp.colQty}
                  onChange={(v) => setImp({ ...imp, manualQty: true, colQty: v, unit: imp.table
                    ? tableUnit(imp.headers[v], invoiceUnit(imp.headers[v], !!imp.colPack), imp.colUnit)
                    : invoiceUnit(imp.headers[v], imp.colPack !== "", imp.colUnit), error: null })}
                  options={[["", "Выберите колонку"], ...invoiceOptions]} />
                <Pick label="Сумма или цена" value={imp.colSum} hint={imp.hasDiscount ? "после скидки" : undefined}
                  onChange={(colSum) => {
                    const samples = imp.grid.slice(imp.headerRow + 1, imp.headerRow + 26);
                    const infer = imp.table ? inferTableColumns : inferInvoiceColumns;
                    const { colQty, unit, priceMode } = infer(imp.headers, samples, colSum);
                    setImp({ ...imp, colSum, priceMode, priceG: "",
                      ...(imp.manualQty || (imp.table && !imp.colQty) ? {} : { colQty, unit }), error: null });
                  }}
                  options={[["", "Выберите колонку"], ...invoiceOptions]} />
                {imp.table && <Pick label="Колонка единиц" value={imp.colUnit} onChange={colUnit =>
                  setImp({ ...imp, colUnit, manualQty: true, unit: colUnit ? "row" : "", error: null })}
                  options={[["", "Нет колонки"], ...invoiceOptions]} />}
                <Pick label="Единицы" hint={!imp.table && imp.unit === "row" ? imp.headers[imp.colUnit] : undefined}
                  value={imp.unit} onChange={(v) => setImp({ ...imp, manualQty: true, unit: v, error: null })}
                  options={[...(!imp.unit ? [["", "Выберите"]] : []), ...(imp.colUnit ? [["row", "По строкам"]] : []),
                    ["g", "Граммы"], ["kg", "Килограммы"], ["pcs", "Пачки"], ...(imp.table ? [["portion", "Порции"]] : [])]} />
                {showInvoicePortions && <>
                  <Pick label="Вес порции, г" value={imp.colPortion} onChange={colPortion => setImp({ ...imp, colPortion, error: null })}
                    options={[["", "Ввести вес"], ...invoiceOptions]} />
                  {!imp.colPortion && <Field label="Одна порция" unit="г" value={imp.portionG} placeholder="25"
                    onChange={portionG => setImp({ ...imp, portionG, error: null })} />}
                </>}
                <Pick label="Как указана цена" value={imp.priceMode === "unit" && imp.unit !== "row" ? imp.unit : imp.priceMode}
                  onChange={(v) => setImp({ ...imp, priceMode: v, error: null })}
                  options={[...(!imp.priceMode || (imp.priceMode === "unit" && !imp.unit) ? [["", "Выберите"]] : []), ...invoicePriceOptions(imp.headers[imp.colSum]),
                    ...(imp.priceMode === "check" && invoicePriceBasis(imp.headers[imp.colSum]).mode !== "check" ? [["check", "Уточните цену"]] : []),
                    ...(imp.table ? [["portion", "За порцию"]] : []), ["total", "За строку"], ...(imp.unit === "row" ? [["unit", "За единицу"]] : []),
                    ["pcs", "За пачку"], ["g", "За грамм"], ["100g", "За 100 г"], ["kg", "За кг"], ["customMass", "За другой вес"]]} />
                {imp.priceMode === "customMass" && <Field label="Вес для цены" hint="за сколько граммов" unit="г"
                  placeholder="50" value={imp.priceG ?? ""} onChange={priceG => setImp({ ...imp, priceG, error: null })} />}
                {showInvoicePacks && <>
                  <Pick label="Фасовка" value={imp.colPack ?? "choose"}
                    onChange={(v) => v !== "choose" && setImp({ ...imp, colPack: v, packUnit: invoicePackUnit(imp.headers[v]), error: null })}
                    options={[...(imp.colPack === null ? [["choose", "Выберите"]] : []), ["", "Из названия"],
                      ...invoiceOptions]} />
                  {imp.colPack ? <Pick label="Вес пачки" hint="для чисел без единиц" value={imp.packUnit}
                    onChange={(v) => setImp({ ...imp, packUnit: v, error: null })}
                    options={[["g", "Граммы"], ["kg", "Килограммы"]]} />
                    : imp.colPack === "" && <Field label="Вес одной пачки" hint="если его нет в названии" unit="г" value={imp.packG}
                      onChange={(v) => setImp({ ...imp, packG: v, error: null })} />}
                </>}
                {imp.table && <Field label="Сумма по документу" unit="₽" value={imp.control} placeholder="Для сверки"
                  hint="товары без доставки" onChange={control => setImp({ ...imp, control, error: null })} />}
                {imp.error && <div id="food-invoice-error" className="row alert food-guide-target" tabIndex={-1} role="status">{imp.error}</div>}
                <Tap onClick={() => {
                  const result = previewTableInvoice(imp, uid);
                  if (result.error || !result.items?.length) {
                    setImp({ ...imp, error: result.error || "Для добавления нужны название, положительный вес и сумма. Проверьте колонки и вес пачек." });
                    setGuideTarget({ id: "food-invoice-error" });
                    return;
                  }
                  setImp({ stage: "preview", ...result, mapping: imp });
                  setGuideTarget({ id: "food-invoice-preview" });
                }}>Показать, что получилось</Tap>
                <Tap tone="red" onClick={() => setImp(null)}>Отменить</Tap>
              </Section>
            )}

            {imp?.stage === "preview" && (
              <Section id="food-invoice-preview" title={`Нашлось позиций: ${imp.items.length}`}
                footer="Сверьте общий вес и сумму с накладной перед добавлением.">
                <div className="row strong stat-stacked invoice-total">
                  <span className="lb">Всего к приходу</span>
                  <span className="out">
                    <span>{f(stagedTotals.grams, 2)} г</span>
                    <span>{f(stagedTotals.rub, 2)} ₽</span>
                  </span>
                </div>
                {(imp.mapping.hasDiscount || ["mass", "batch", "customMass"].includes(imp.mapping.priceMode)) && <div className="row">
                  <span className="lb invoice-name">
                    <b>По колонке «{imp.mapping.headers[imp.mapping.colSum]}»</b>
                    {imp.mapping.priceMode === "customMass" && <small>Цена за {imp.mapping.priceG.trim()} г · вручную</small>}
                    <small>{imp.mapping.hasDiscount ? "Скидку отдельно не вычитаем. Сверьте итог с накладной."
                      : "Округляем сумму каждой позиции до копеек."}</small>
                  </span>
                </div>}
                {imp.weightWarnings && <InvoiceWeightWarning rows={imp.weightWarnings}
                  accepted={!!imp.weightAccepted}
                  onChange={() => setImp(current => ({ ...current, weightAccepted: !current.weightAccepted }))} />}
                {duplicateInvoice && <InvoiceWarning match={duplicateInvoice} {...stagedTotals} />}
                {imp.skipped > 0 && <div className="row alert" role="status">
                  {`Пропущено строк: ${imp.skipped}.`}
                  {imp.missingPackWeight > 0 && ` Для ${imp.missingPackWeight} строк укажите вес пачки.`}
                </div>}
                {imp.review && <div className="row"><span className="lb invoice-name">
                  <b>{imp.review.checked ? "Сумма совпала с документом" : "Сверьте сумму с документом"}</b>
                  {imp.mapping.sheets && <small>Лист «{imp.mapping.sheets[imp.mapping.selected].name}»</small>}
                  <small>{imp.mapping.headerRow < 0 ? "Без заголовка" : "Данные со строки " + (imp.mapping.headerRow + 2)}
                    {" · "}{imp.mapping.headers[imp.mapping.colQty]} · {imp.mapping.headers[imp.mapping.colSum]}</small>
                  {imp.review.excluded > 0 && <small>Строк итогов и услуг вне прихода · {imp.review.excluded}</small>}
                </span></div>}
                <InvoiceItems items={imp.items} review={imp.review} showPacks={!!imp.mapping.colPack || imp.mapping.unit === "row"} />
                <PurchaseSource value={imp.mapping} onChange={patch =>
                  setImp(current => ({ ...current, mapping: { ...current.mapping, ...patch } }))} />
                <Tap onClick={() => {
                  setImp(imp.mapping);
                  setGuideTarget({ id: imp.mapping.photo ? "food-invoice-photo" : imp.mapping.sheets ? "food-invoice-sheets" : "food-invoice-map" });
                }}>{imp.mapping.photo ? "Вернуться к фото и строкам" : "Изменить колонки"}</Tap>
                <Tap onClick={commitImport} disabled={needsWeightReview}>{!duplicateInvoice ? "Добавить всё в приход"
                  : duplicateInvoice.previous ? "Добавить новую поставку"
                  : duplicateInvoice.sameRows ? "Добавить повторно" : "Добавить отдельно"}</Tap>
                <Tap tone="red" onClick={() => setImp(null)}>Отменить</Tap>
              </Section>
            )}

            {invoices.length > 0 && <Section title={`Накладные за период · ${invoices.length}`}>
              {invoices.length > SUMMARY_PAGE_SIZE && <Text label="Найти накладную" placeholder="Файл или поставщик" value={invoiceQuery}
                onChange={value => { setInvoiceQuery(value); setInvoiceLimit(SUMMARY_PAGE_SIZE); }} />}
              {!invoiceResults.length && <div className="empty">Накладных по запросу нет</div>}
              {invoiceResults.slice(0, invoiceLimit).map(invoice => (
                <div className="row" key={invoice.id}>
                  <span className="lb two invoice-name"><b>{invoice.name}</b>
                    <small>{invoice.rows} поз. · {weight(invoice.grams)} г · {money(invoice.rub, 1)} ₽</small>
                    {invoice.supplier && <small>{invoice.supplier}</small>}
                    {invoice.id === dirtyInvoiceId && <small className="warn" id="food-invoice-draft">Есть несохранённые правки</small>}</span>
                  <button className="del" aria-label={`Убрать накладную ${invoice.name}`}
                    aria-describedby={invoice.id === dirtyInvoiceId ? "food-invoice-draft" : undefined}
                    onClick={() => removeInvoice(invoice)}>✕</button>
                </div>
              ))}
              {invoiceResults.length > invoiceLimit && <Tap onClick={() => setInvoiceLimit(current => current + SUMMARY_PAGE_SIZE)}>
                Ещё {Math.min(SUMMARY_PAGE_SIZE, invoiceResults.length - invoiceLimit)} накладных
              </Tap>}
            </Section>}

            <Section id={guideTargets.receipt.id} title="Или впишите руками · партия"
              footer="Данные партии заполняются один раз. Укажите поставщика, чтобы сравнить цены закупок.">
              <Text label="Бренд" hint="не обязательно" value={entry.brand} placeholder="Darkside"
                onChange={(v) => setEntry({ ...entry, brand: v })} />
              {brands.length > 0 && (
                <div className="chips">
                  {brands.map((b) => (
                    <button key={b} className={"chip" + (entry.brand === b ? " on" : "")}
                      onClick={() => setEntry({ ...entry, brand: b })}>{b}</button>
                  ))}
                </div>
              )}
              <Field label="Вес пачки" unit="г" value={entry.packG}
                onChange={(v) => setEntry({ ...entry, packG: v })} />
              <div className="chips">
                {["40", "100", "125", "200", "250"].map((w) => (
                  <button key={w} className={"chip" + (entry.packG === w ? " on" : "")}
                    onClick={() => setEntry({ ...entry, packG: w })}>{w} г</button>
                ))}
              </div>
              <Field label="Цена пачки" unit="₽" value={entry.packPrice} placeholder="475"
                onChange={(v) => setEntry({ ...entry, packPrice: v })} />
              <PurchaseSource value={entry} onChange={patch => setEntry(current => ({ ...current, ...patch }))} />
              {lineTotal && (
                <Stat label="Грамм выходит" note={`${weight(n(entry.packPrice))} ₽ ÷ ${weight(lineTotal.packG)} г`}
                  value={`${f(lineTotal.pricePerG, 2)} ₽`} />
              )}
            </Section>

            <Section title="Ароматы"
              footer="Вводите название и жмите плюс. Если пачек больше одной — поставьте количество.">
              <div className="row addline">
                <input className="grow" id="food-receipt-name" aria-label="Аромат в строке поставки"
                  ref={nameRef} value={entry.name} placeholder="Название аромата"
                  list="flavor-list" enterKeyHint="done"
                  onChange={(e) => setEntry({ ...entry, name: e.target.value })}
                  onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); addLine(); } }} />
                <FlavorSuggestions rows={shelf.rows} />
                <input className="num packs" inputMode="numeric" value={entry.packs} aria-label="Пачек"
                  onChange={(e) => setEntry({ ...entry, packs: e.target.value })} />
                <button className="plus" onClick={addLine} aria-label="Добавить аромат"
                  disabled={!entry.name.trim() || !lineTotal}>+</button>
              </div>
              {!lineTotal && entry.packPrice && <div className="row alert" role="status">
                Укажите положительные вес и цену до сотых, количество пачек — целым числом.
              </div>}
              {lineTotal && (
                <div className="row"><span className="lb"><small>
                  {f(lineTotal.count)} × {weight(lineTotal.packG)} г = {weight(lineTotal.grams)} г · {weight(lineTotal.price)} ₽
                </small></span></div>
              )}
              {sessionRows.length > 0 && (
                <>
                  {sessionRows.map((a) => (
                    <div className="row" key={a.id}>
                      <span className="lb two"><b>{a.name}</b>
                        <small>{a.brand ? a.brand + " · " : ""}{weight(n(a.grams))} г · {weight(n(a.price))} ₽</small></span>
                      <button className="del" aria-label="Убрать" onClick={() => removeReceipt(a.id)}>✕</button>
                    </div>
                  ))}
                  <Stat label={`Внесено сейчас · ${sessionRows.length}`}
                    value={`${weight(sessionG)} г · ${weight(sessionRub)} ₽`} strong stacked />
                </>
              )}
            </Section>

            <Section title={`Полка · ${aromas(shelf.rows.length)}`}
              footer={shelf.rows.length ? "После замера Food Cost рассчитает цену грамма по фактическому расходу." : null}>
              {shelf.rows.length === 0 ? (
                <>
                  <div className="empty">Пока пусто.<br />Загрузите накладную или впишите поставку.</div>
                  <Tap onClick={() => go("inv")}>Уже есть остатки на полке</Tap>
                </>
              ) : (
                <>
                  {shelf.rows.length > SUMMARY_PAGE_SIZE && <Text label="Найти на полке" placeholder="Аромат или бренд" value={arrivalShelfQuery}
                    onChange={value => { setArrivalShelfQuery(value); setArrivalShelfLimit(SUMMARY_PAGE_SIZE); }} />}
                  {!arrivalShelfRows.length && <div className="empty">Ароматов по запросу нет</div>}
                  {arrivalShelfRows.slice(0, arrivalShelfLimit).map((r) => (
                    <div className="row" key={r.key}>
                      <span className="lb two"><b>{r.name}</b>
                        <small>{r.brand ? r.brand + " · " : ""}на полке {weight(r.stockNow)} г</small></span>
                      <span className="out two"><b>{r.hasPrice ? `${f(r.perG, 2)} ₽/г` : "Цена требуется"}</b>
                        <small>пришло {weight(r.inG)} г</small></span>
                    </div>
                  ))}
                  {arrivalShelfRows.length > arrivalShelfLimit && <Tap onClick={() => setArrivalShelfLimit(current => current + SUMMARY_PAGE_SIZE)}>
                    Ещё {aromas(Math.min(SUMMARY_PAGE_SIZE, arrivalShelfRows.length - arrivalShelfLimit))} на полке
                  </Tap>}
                  <Stat label="Всего на полке" value={shelf.openingPricesMissing ? `${weight(shelf.stockG)} г`
                    : `${weight(shelf.stockG)} г · ${money(shelf.stockRub)} ₽`} />
                  <Stat label="Средний грамм по складу"
                    note={shelf.openingPricesMissing ? "Укажите цену начального остатка" : "С учётом начального остатка и всех поставок"}
                    value={shelf.pricedAvailableG > 0 && !shelf.openingPricesMissing ? `${f(shelf.avgAvailable, 2)} ₽` : "—"} strong />
                </>
              )}
            </Section>

            {d.arrivals.length > 0 && (
              <Section title={`Поставки за период · ${d.arrivals.length}`}>
                <Text label="Найти поставку" value={receiptQuery} placeholder="Аромат, бренд, поставщик, файл"
                  onChange={value => { setReceiptQuery(value); setReceiptLimit(RECEIPT_PAGE_SIZE); }} />
                {receiptNote && <div className="row" role="status">{receiptNote}</div>}
                {receiptRows.slice(0, receiptLimit).map((a) => {
                  const invoice = invoicesById.get(a.invoiceId);
                  const details = [a.brand, invoice?.name, (invoice ?? a).supplier, a.correctedAt && "Исправлено"].filter(Boolean);
                  return <React.Fragment key={a.id}>
                      <div className="row receipt-row">
                        <span className="lb two"><b>{a.name}</b>
                          <small>{weight(n(a.grams))} г · {weight(n(a.price))} ₽ · {f(n(a.price) / n(a.grams), 2)} ₽/г</small>
                          {details.length > 0 && <small>{details.join(" · ")}</small>}
                        </span>
                        <button type="button" className="mini receipt-action" aria-label={`Исправить поставку ${a.name}`}
                          aria-expanded={receiptDraft?.id === a.id} onClick={() => editReceipt(a)}>Исправить</button>
                        <button type="button" className="del receipt-action" aria-label="Удалить поставку"
                          onClick={() => removeReceipt(a.id)}>✕</button>
                      </div>
                      {receiptDraft?.id === a.id && <>
                        <ReceiptAmountField label="Вес поставки" unit="г" value={receiptDraft.grams} inputRef={receiptWeight}
                          amount={draftGrams} example="75,50"
                          onChange={grams => setReceiptDraft(draft => ({ ...draft, grams }))} />
                        <ReceiptAmountField label="Сумма поставки" unit="₽" value={receiptDraft.price}
                          amount={draftPrice} example="1 250,50"
                          onChange={price => setReceiptDraft(draft => ({ ...draft, price }))} />
                        {invoice && <div className="row"><span className="lb"><small>Поставщик и дата относятся ко всей накладной.</small></span></div>}
                        <PurchaseSource value={receiptDraft} onChange={patch => setReceiptDraft(draft => ({ ...draft, ...patch }))} />
                        <Tap disabled={!canSaveReceipt} onClick={saveReceipt}>Сохранить поставку</Tap>
                        <Tap tone="sub" onClick={() => setReceiptDraft(null)}>Отменить исправление</Tap>
                      </>}
                  </React.Fragment>;
                })}
                {receiptRows.length === 0 && <div className="empty">Попробуйте другое название, бренд, поставщика или накладную.</div>}
                {receiptRows.length > receiptLimit && <Tap onClick={() => setReceiptLimit(limit => limit + RECEIPT_PAGE_SIZE)}>
                  Ещё {Math.min(RECEIPT_PAGE_SIZE, receiptRows.length - receiptLimit)} поставок
                </Tap>}
                <Stat label="Всего закуплено" value={`${weight(shelf.inG)} г · ${money(shelf.inRub)} ₽`} strong stacked />
              </Section>
            )}
            <button className="cta go" onClick={() => go("inv")}>Далее: пересчитать полку</button>
          </>
        )}

        {/* ═══════ 2 · ОСТАТКИ ═══════ */}
        {tab === "inv" && (
          <>
            <Step num="2" title="Пересчитайте полку"
              text="Впишите по каждому аромату: сколько было в начале периода и сколько осталось сейчас. Разницу с учётом поставок приложение посчитает само."
              status={shelf.anyCounted ? `Пересчитано ароматов: ${shelf.rows.filter((r) => r.counted && !r.invalidCount).length} из ${shelf.rows.length}` : "Пересчёт ещё не начат"} />

            <OpeningStock key={`opening-${d.venueId}`} session={opening} apply={changes =>
              recordEdit(current => current.venueId === d.venueId ? addOpeningStock(current, changes) : current,
                { kind: "opening", count: changes.length })} />
            <Section>
              {hasShift && <Tap onClick={event => openShift(event)}>Вернуться к плану смены</Tap>}
              <Tap onClick={event => openSheet(event, "counts")}>Совместная инвентаризация</Tap>
              <Tap onClick={event => openSheet(event, "shift-losses")}>Потери по сменам</Tap>
              {d.venueArchives.length > 0 && <Tap onClick={event => openSheet(event, "transfer")}>Перемещения между заведениями</Tap>}
            </Section>

            <Section id="food-period" title="Период">
              <Field label="Сколько дней прошло" hint="между двумя пересчётами" unit="дней"
                value={d.days} invalid={shelf.invalidDays} onChange={(v) => set({ days: v })} />
              {shelf.invalidDays && <div className="row alert" role="alert">
                Укажите срок от одного дня для расчёта закупки и закрытия периода.
              </div>}
              {shelf.rows.length > 0 && <Tap onClick={event => openSheet(event, "work-forecast")}>Прогноз по рабочим дням</Tap>}
              {d.workSchedule && <div className="row block">{savedSchedule(d)
                ? `В прогнозе · рабочих дней ${d.workSchedule.count}`
                : "Период изменился. Уточните дни работы в прогнозе."}</div>}
            </Section>

            {shelf.rows.length > 0 && <MeasurementCard csv={measurementCsv} state={measurements} plan={measurementPlan}
              onFile={readMeasurements} onApply={applyMeasurements} onCancel={clearMeasurements} />}

            {(shelf.rows.length > 0 || pendingSales) && <Section id="food-stock-review" title="Контроль склада">
              <StockReview key={d.venueId} station={d} shelf={shelf} menu={menu} onMeasure={measureIngredient}
                openSales={guideTarget?.id === "food-stock-review"}
                salesImport={salesImport}
                onSales={(input, till) => {
                  const edit = current => current === d
                    ? { ...current, menuSales: readMenuSales(menu, input), factHookahs: till ?? d.factHookahs } : current;
                  if (till === undefined) setD(edit);
                  else recordEdit(edit, { kind: "sales", count: Number(till) });
                }}
                onTill={factHookahs => set({ factHookahs })} onMenu={() => go("cost")} />
            </Section>}

            <Section id={guideTargets.inventory.id} title="Остатки по ароматам" footer="Ушло = было + пришло − осталось.">
              {shelf.rows.length === 0 ? (
                <div className="empty">Добавьте начальные остатки или поставку на вкладке «1 Приход».</div>
              ) : (
                <>
                  {shelf.rows.length > 8 && <Text label="Найти аромат или бренд" value={shelfQuery}
                    onChange={(value) => { setShelfQuery(value); setShelfLimit(STOCK_PAGE_SIZE); }} placeholder="Название" />}
                  {query && <Tap tone="sub" onClick={() => { setShelfQuery(""); setShelfLimit(STOCK_PAGE_SIZE); }}>
                    Сбросить поиск · {inventoryRows.length} из {shelf.rows.length}
                  </Tap>}
                  {firstProblem ? <Tap onClick={reviewInventory}>Перейти к ошибке в остатках</Tap>
                    : reviewTarget && <Tap onClick={reviewInventory}>К замеру · осталось {shelf.unmeasuredCount}</Tap>}
                  <div className="row heads"><span className="lb">Аромат</span>
                    <span className="pair"><em>было</em><em>осталось</em></span></div>
                  {!inventoryRows.length && <div className="empty">По этому запросу ничего не найдено.</div>}
                  {inventoryRows.slice(0, shelfLimit).map((r) => (
                    <React.Fragment key={r.key}>
                    <div className="row">
                      <span className="lb two"><b>{r.name}</b>
                        {r.label !== r.name && <small>{r.brand || "Бренд не указан"}</small>}
                        <small className={r.invalidCount ? "warn" : ""}>
                          {r.invalidCount ? "Проверьте вес" : r.counted ? `пришло ${weight(r.inG)}\u00a0г · ушло\u00a0${weight(r.used)}\u00a0г`
                            : `пришло ${weight(r.inG)}\u00a0г · впишите остаток`}</small>
                        {r.startG > 0 && <button className="mini" aria-expanded={openingPriceKey === r.key}
                          aria-label={`Цена на начало периода · ${r.label}`}
                          onClick={() => setOpeningPriceKey(current => current === r.key ? null : r.key)}>
                          {r.missingOpeningPrice ? "Указать цену остатка" : "Цена начального остатка"}
                        </button>}
                        {r.inG === 0 && (
                          <button className="mini" onClick={() => recordEdit((p) => {
                            const inv = { ...p.inv }, prices = { ...p.prices };
                            delete inv[r.inventoryKey]; delete prices[r.inventoryKey];
                            return { ...p, inv, prices };
                          }, { kind: "dropStock", product: r.label })}>убрать аромат</button>
                        )}
                      </span>
                      <span className="pair">
                        <input className="num box" inputMode="decimal" placeholder="0" aria-label={`${r.label}: было`}
                          id={r.key === focusKey && r.invalidStart ? "food-inventory-problem" : undefined}
                          aria-invalid={r.invalidStart || undefined} value={r.startValue}
                          onChange={(e) => updateInventory(r, { start: e.target.value })} />
                        <input className="num box" inputMode="decimal" placeholder="—" aria-label={`${r.label}: осталось`}
                          id={r.key === focusKey && !r.invalidStart ? "food-inventory-problem" : undefined}
                          aria-invalid={r.invalidEnd || undefined} value={r.endValue}
                          onFocus={() => { measurementEdit.current = uniqueId(); }}
                          onBlur={() => { measurementEdit.current = null; }}
                          onChange={(e) => updateInventory(r, { end: e.target.value })} />
                      </span>
                    </div>
                    {openingPriceKey === r.key && r.startG > 0 && <>
                      <Field label="Цена начального остатка" inputId="food-opening-price" hint={r.label} unit="₽/г" value={r.openingPrice}
                        invalid={r.missingOpeningPrice && !!r.openingPrice.trim()}
                        describedBy={r.missingOpeningPrice ? "food-price-hint" : undefined}
                        onChange={value => updateInventory(r, {}, value)} />
                      {r.missingOpeningPrice && <div className="row" id="food-price-hint">
                        {r.openingPrice.trim()
                          ? <small className="warn">Проверьте цену грамма. Пример — 8,50. Пробел отделяет только тысячи.</small>
                          : <small>Укажите цену грамма, например 6,25. Для бесплатного остатка введите 0.</small>}
                      </div>}
                    </>}
                    </React.Fragment>
                  ))}
                  {inventoryRows.length > shelfLimit && <>
                    <Stat label="Показано позиций" value={`${f(shelfLimit)} из ${f(inventoryRows.length)}`} />
                    <Tap onClick={() => setShelfLimit(limit => limit + STOCK_PAGE_SIZE)}>
                      {`Показать ещё ${Math.min(STOCK_PAGE_SIZE, inventoryRows.length - shelfLimit)}`}</Tap>
                  </>}
                </>
              )}
            </Section>

            {shelf.hasNegative && <InventoryInputNotice />}

            <CostInputNotice fields={costInputIssues} onSupplies={reviewSupplies} onEdit={() => go("cost")} />

            {shelf.anyCounted && (
                <Section title="Сколько выкурили">
                  {consumption.slice(0, usageLimit).map((r) => (
                    <div className="row bar" key={r.key}>
                      <div className="bar-top"><span>{r.label}</span>
                        <span className="out">{weight(r.used)} г · {usageAmount(r)}</span></div>
                      <div className="track">
                        <i style={{ width: `${shelf.usedG > 0 ? (r.used / shelf.usedG) * 100 : 0}%` }} /></div>
                    </div>
                  ))}
                  {consumption.length > usageLimit && <Tap onClick={() => setUsageLimit(limit => limit + SUMMARY_PAGE_SIZE)}>
                    Ещё {aromas(Math.min(SUMMARY_PAGE_SIZE, consumption.length - usageLimit))} по расходу
                  </Tap>}
                  <Stat label="Всего ушло табака" note={shelf.unmeasuredCount ? "Только по замеренным позициям" : undefined}
                    value={`${weight(shelf.usedG)} г`} />
                  <Stat label="В деньгах" note={coverageNote(coverage?.used)}
                    value={shelf.pricedUsedG > 0 ? `${coverage?.used.estimatedG ? "≈" : ""}${money(shelf.usedRub)} ₽` : "—"} />
                  <Stat label="Грамм по реализации" note={coverage?.used.unknownG && shelf.pricedUsedG
                    ? `По ${weight(shelf.pricedUsedG)} г с ценой` : "По учтённой стоимости и весу"}
                    value={shelf.pricedUsedG > 0 ? `${coverage?.used.estimatedG ? "≈" : ""}${f(shelf.avgSold, 2)} ₽` : "—"} strong />
                  {coverage && !shelf.hasNegative && <Tap onClick={reviewPrice}>Уточнить цену остатка</Tap>}
                </Section>
            )}

            {(shelf.rows.length > 0 || !!d.factHookahs) && (
                <Section id="food-sales-count" title="Сколько реально кладёте в чашу"
                  footer={c.invalidFactHookahs ? null : !shelf.anyCounted || shelf.unmeasuredCount || shelf.hasNegative
                    ? "Фактическую закладку и разницу в рублях покажем после пересчёта всей полки. Если ничего не осталось, введите 0."
                    : tobaccoIssues.weight ? "Укажите закладку в разделе «3 Расчёт», чтобы сравнить её с фактическим расходом."
                    : c.factGrams > 0
                    ? "Плюс — кладёте больше нормы и платите за это. Минус — кладёте меньше, и это уже вопрос к гостю."
                    : "Введите количество кальянов по кассе — покажу, сколько граммов уходит на один кальян на самом деле."}>
                  <Field label="Кальянов продано за период" hint="по кассе" unit="шт" value={d.factHookahs}
                    inputMode="numeric" invalid={c.invalidFactHookahs} placeholder="0" onChange={(v) => set({ factHookahs: v })} />
                  {c.invalidFactHookahs && <div className="row alert" role="alert">
                    Введите целое число от 0 или оставьте поле пустым.
                  </div>}
                  {shelf.anyCounted && !tobaccoIssues.weight && <Stat label="Табака хватило бы на" note={`${weight(shelf.usedG)} г ÷ ${weight(c.gramsPerBowl)} г`}
                    value={bowlCount(c.hookahsByTobacco)} />}
                  {c.factGrams > 0 && (
                    <>
                      <Stat label="Реально кладёте" note={`${weight(shelf.usedG)} г ÷ ${f(c.factHookahs)} кальянов`}
                        value={`${dose(c.factGrams)} г`} tone={tobaccoIssues.weight ? undefined : Math.abs(c.deltaG) > 1 ? "warn" : "ok"} />
                      {!tobaccoIssues.weight && <Stat label={`Норма — ${weight(c.gramsPerBowl)} г, разница`}
                        value={`${r2(c.deltaG) > 0 ? "+" : ""}${dose(c.deltaG)} г`}
                        tone={c.deltaG > 0 ? "warn" : "ok"} />}
                      {!tobaccoIssues.weight && !tobaccoIssues.price && <Stat label="За период это" strong
                        note={r2(c.excessG) === c.excessG && r2(c.avgGram) === c.avgGram
                          ? `${weight(c.excessG)} г × ${f(c.avgGram, 2)} ₽/г`
                          : "По общему расходу без округления на чашу"}
                        tone={c.deltaRub > 0 ? "warn" : "ok"}
                        value={`${r2(c.deltaRub) > 0 ? "+" : ""}${money(c.deltaRub)} ₽`} />}
                    </>
                  )}
                </Section>
            )}

            {shelf.anyCounted && (
              <>
                <Section id={guideTargets.purchasing.id} title="Что заказать"
                  footer={shelf.purchaseDays !== null && "Закупка рассчитана по расходу и цене самой свежей поставки. Для поставок без даты учитывается порядок внесения."}>
                  <Field label="Запас на" unit="дней" value={d.purchaseDays} invalid={shelf.invalidPurchaseDays}
                    placeholder={shelf.invalidDays ? "—" : weight(n(d.days))} onChange={(v) => set({ purchaseDays: v })} />
                  {shelf.invalidDays && <>
                    <div className="row alert" role="alert">Уточните, сколько дней прошло между пересчётами.</div>
                    <Tap onClick={reviewPeriod}>Проверить период</Tap>
                  </>}
                  {!shelf.invalidDays && shelf.invalidPurchaseDays && <>
                    <div className="row alert" role="alert">Укажите запас от одного дня или возьмите срок между пересчётами.</div>
                    <Tap onClick={() => set({ purchaseDays: "" })}>Взять период · {weight(n(d.days))} дн.</Tap>
                  </>}
                  {orderWarning && <>
                    <div className="row warn" role="status" style={{ textWrap: "balance" }}>{orderWarning}</div>
                    <Tap onClick={reviewInventory}>{firstProblem ? "Исправить вес на полке" : "К пропущенному замеру"}</Tap>
                  </>}
                  {purchase.some(row => row.latest?.packG) && <Pick label="Формат заказа" value={d.purchaseMode}
                    onChange={purchaseMode => set({ purchaseMode })} options={[["grams", "Нужный вес"], ["packs", "Целые пачки"]]} />}
                  {purchase.slice(0, purchaseLimit).map((r) => (
                    <div className="row" key={r.key}>
                      <span className="lb two"><b>{r.label}</b>
                        <small>осталось {weight(r.stockNow)} г · уходит {dose(r.perDay)} г в день</small>
                        {r.priceBasis && <small>По накладной {weight(r.priceBasis.grams)}&nbsp;г за {money(r.priceBasis.rubles)}&nbsp;₽</small>}
                        {r.packMismatch && <small className="warn">Вес поставки не кратен пачке. Заказ в граммах.</small>}
                        {r.orderRub === null && <small className="warn">Цена закупки неизвестна</small>}</span>
                      <span className="out two">
                        <b className={r.daysLeft !== null && r.daysLeft < 7 ? "warn" : ""}>
                          {r.daysLeft === null ? "—" : `хватит на ${weight(r.daysLeft)} дн.`}</b>
                        <small>{r.orderPacks === null ? `заказать ${weight(r.orderG)} г`
                          : `${f(r.orderPacks)} × ${weight(r.latest.packG)} г · ${weight(r.orderG)} г`}</small>
                        {purchase.length > 1 && r.orderRub !== null && <small>на {money(r.orderRub)} ₽</small>}</span>
                    </div>
                  ))}
                  {purchase.length > purchaseLimit && <Tap onClick={() => setPurchaseLimit(limit => limit + SUMMARY_PAGE_SIZE)}>
                    Ещё {Math.min(SUMMARY_PAGE_SIZE, purchase.length - purchaseLimit)} позиций заказа
                  </Tap>}
                  {shelf.purchaseDays === null ? null : purchase.length ? <>
                    <Stat label={orderWarning ? "Бюджет неполного заказа" : shelf.purchaseQuoteMissing ? "Бюджет по известным ценам" : "Ориентир бюджета"}
                      note={shelf.purchaseQuoteMissing ? `Без цены в заказе · ${aromas(shelf.purchaseQuoteMissing)}` : undefined}
                      value={shelf.purchaseQuoteMissing === purchase.length ? "—" : `${money(shelf.purchaseRub)} ₽`} strong />
                    <Tap onClick={() => copy(`${orderWarning ? orderWarning + "\n" : ""}Заказ на ${weight(shelf.purchaseDays)} дн.\n${purchase
                      .map(row => `${mixFlavorLabel(row)} — ${row.orderPacks === null ? `${weight(row.orderG)} г`
                        : `${f(row.orderPacks)} × ${weight(row.latest.packG)} г (${weight(row.orderG)} г)`}`).join("\n")}`,
                    orderPlan)}>{copied === orderPlan ? "Список скопирован" : orderWarning ? "Скопировать неполный заказ" : "Скопировать список закупки"}</Tap>
                    {copyReceipt?.target === orderPlan && !copyReceipt.ok && <div className="row warn" role="alert">
                      Не удалось скопировать заказ. Скачайте CSV или повторите попытку.
                    </div>}
                    <a className="row tap" download={orderWarning ? "foodcost-закупка-неполная.csv" : "foodcost-закупка.csv"}
                      href={"data:text/csv;charset=utf-8," + encodeURIComponent(orderPlan.csv)}>
                      {orderWarning ? "Скачать неполный заказ CSV" : "Скачать закупку CSV"}</a>
                  </> : <div className="empty">{shelf.unmeasuredCount || shelf.hasNegative
                    ? "Завершите замеры, чтобы проверить запас по всей полке."
                    : shelf.usedG > 0 ? `Полки хватает на ${weight(shelf.purchaseDays)} дн.`
                    : "Внесите фактические остатки, чтобы рассчитать заказ."}</div>}
                </Section>

                <Section id={guideTargets.closing.id} label="Закрытие периода"
                  footer="Остаток «осталось» станет новым «было», поставки обнулятся, цена грамма сохранится.">
                  {sheet !== "venues" && reviewMeasurements}
                  {sheet !== "venues" && reviewDrafts}
                  <Tap onClick={closePeriod} disabled={needsReportFix}>Закрыть период и начать новый</Tap>
                </Section>
              </>
            )}
            {supplierPrices.length > 0 && <SupplierComparison key={`suppliers-${d.venueId}`} prices={supplierPrices} shelfRows={shelf.rows}>
              <SupplierBaskets prices={supplierPrices} plan={orderPlan} days={shelf.purchaseDays}
                conditions={d.supplierConditions} onReview={reviewInventory}
                onChange={(id, input) => setD(current => current.venueId === d.venueId
                  ? { ...current, supplierConditions: { ...current.supplierConditions, [id]: input } } : current)} />
            </SupplierComparison>}
            <button className="cta go" onClick={openCalculation}>Далее: проверить расчёт</button>
          </>
        )}

        {/* ═══════ 3 · РАСЧЁТ ═══════ */}
        {tab === "cost" && (
          <>
            <Step num="3" title="Проверьте параметры станции"
              text="Четыре блока ниже — всё, из чего складывается кальян. Меняете цифру — сумма наверху пересчитывается сразу."
              status={needsCostFix ? "Проверьте значения" : `Сейчас: ${money(c.total, 1)} ₽ за кальян`} />

            <CostInputNotice fields={costInputIssues} onSupplies={reviewSupplies} />

            <Section id={guideTargets.cost.id} title="Табак"
              footer={d.gramSource === "auto"
                ? autoPriceNote
                : "Если не знаете цифру — внесите поставки на шаге 1 и переключите на «Считать из таблицы»."}>
              {d.gramSource === "auto" && shelf.openingPricesMissing > 0 && <>
                <div className="row alert" role="status">Расчёт предварительный. Для {shelf.openingPricesMissing} позиций нужна цена начального остатка.</div>
                <Tap onClick={reviewPrice}>Уточнить цены остатков</Tap>
              </>}
              {c.autoPriceFallback && shelf.openingPricesMissing === 0 && <>
                <div className="row alert" role="status">{tobaccoIssues.price
                  ? "Пока нет цены на полке. Укажите временную цену ниже или внесите поставку."
                  : `Пока берём ручную цену ${money(c.avgGram, 2)} ₽/г. Она заменится после прихода или оценки остатка.`}</div>
                <Tap onClick={() => go("stock")}>Перейти к приходу</Tap>
              </>}
              <Pick label="Цена грамма" value={d.gramSource} onChange={selectGramSource}
                options={[["manual", "Вписываю сам"], ["auto", "Считать из таблицы"]]} />
              {d.gramSource === "manual" || c.autoPriceFallback
                ? <Field label="Сколько стоит грамм" hint={c.autoPriceFallback ? "временная ручная цена" : undefined}
                  unit="₽" value={d.manualGram} invalid={!!tobaccoIssues.price} onChange={v => editTobacco({ manualGram: v }, v)} />
                : <Field label="Сколько стоит грамм" hint="посчитано автоматически"
                  unit="₽" value={money(c.avgGram, 2)} readOnly />}
              <CatalogButton title="Выбрать чашу" bowl onClick={event => openSheet(event, "station-bowl")}
                note={currentBowl ? `${currentBowl.brand} ${currentBowl.model} · ${weight(c.gramsPerBowl)} г` : "Установить вес по модели"} />
              <Field label="Кладу в чашу" unit="г" value={d.gramsPerBowl} invalid={!!tobaccoIssues.weight}
                onChange={v => editTobacco({ gramsPerBowl: v, bowlModel: null }, v)} />
              {tobaccoIssues.weight || tobaccoIssues.price
                ? <div className="row coal-hint" role="status">{tobaccoIssues.weight
                  ? "Укажите вес в граммах или выберите чашу."
                  : "Укажите цену грамма. Если партия бесплатная, введите 0."}</div>
                : <Stat label="Табак на кальян" note={`${weight(c.gramsPerBowl)} г × ${money(c.avgGram, 2)} ₽`}
                  value={`${money(c.tobacco, 1)} ₽`} strong />}
            </Section>
          </>
        )}

        {/* Keep unsaved recipe fields while checking receipts or shelf stock. */}
        {(tab === "cost" || pendingRecipes > 0) && (
          <div key={recipeSession} hidden={tab !== "cost"}>
            {(menu.length > 0 || hasShift) && <Section label="Планирование">
              <Tap onClick={event => openShift(event)}>{hasShift ? "Продолжить план смены" : "Собрать план смены"}</Tap>
            </Section>}
            <MixQuote key={`mix-${d.venueId}`} onShift={openShift} incoming={recipePreview && recipePreview.venue === d.venueId ? recipePreview.text : ""}
              onDismissIncoming={()=>setRecipePreview(null)} draft={d.mixQuote} shelf={shelf} arrivals={d.arrivals} cost={c} onChange={changeMix}
              priceMix={priceMix} onFinish={commitCostEdit} setPendingRecipes={setPendingRecipes} session={newDraft}
              onFind={event => openSheet(event, "mix-flavor")} onBowl={event => openSheet(event, "mix-bowl")}
              model={mixModel} invalidCost={needsCostFix} onMeasure={measureIngredient}
              menu={menu} onMenuAdd={saveMenuRecipe} onStock={() => go("inv")} onArrival={() => go("stock")} />
            {menu.length > 0 && <RecipeMenu key={`menu-${d.venueId}`} onShift={openShift} entries={menu} shelf={shelf} cost={c} invalidCost={needsCostFix}
              initialRecipe={guideTarget?.recipeId}
              onChange={saveMenuRecipe} onRemove={removeMenuRecipe} onMeasure={measureIngredient} setPendingRecipes={setPendingRecipes} session={editDraft} />}
          </div>
        )}

        {tab === "cost" && (
          <>
            <CoalSection key={`coal-${d.venueId}`} d={d} cost={c} set={set} updateCost={updateCost} />

            <Section title="Сколько кальянов делаете">
              <Field label="Кальянов за месяц" hint="на это число делятся чаши и расходники" unit="шт"
                value={d.hookahs} onChange={v => updateCost({ hookahs: v }, v)} />
            </Section>

            <h2 className="hd">Чаши</h2>
            {d.bowls.map((b, i) => (
              <Section key={b.id}>
                <Text label="Название" value={b.name} placeholder={`Чаши ${i + 1}`}
                  onChange={(v) => set({ bowls: d.bowls.map((x) => x.id === b.id ? { ...x, name: v } : x) })} />
                <Field label="Сколько стоила партия" unit="₽" value={b.sum} placeholder="0"
                  onChange={v => updateCost({ bowls: d.bowls.map(x => x.id === b.id ? { ...x, sum: v } : x) }, v)} />
                <Field label="Штук в партии" hint="нужно только для расчёта боя" unit="шт" value={b.qty} placeholder="—"
                  onChange={v => updateCost({ bowls: d.bowls.map(x => x.id === b.id ? { ...x, qty: v } : x) }, v)} />
                <Field label="Партии хватает на" unit="мес" value={b.months} placeholder="1"
                  onChange={v => updateCost({ bowls: d.bowls.map(x => x.id === b.id ? { ...x, months: v } : x) }, v)} />
                {n(b.sum) > 0 && n(b.months) > 0 && (
                  <Stat label="В месяц это" note={`${money(n(b.sum))} ₽ ÷ ${weight(n(b.months))} мес`}
                    value={`${money(n(b.sum) / n(b.months))} ₽`} />
                )}
                {d.bowls.length > 1 && (
                  <Tap tone="red" onClick={() => set({ bowls: d.bowls.filter((x) => x.id !== b.id) })}>
                    Удалить эти чаши</Tap>
                )}
              </Section>
            ))}
            <Section footer="Бой считается по цене одной чаши — для этого нужно указать, сколько штук было в партии.">
              <Tap onClick={() => set({ bowls: [...d.bowls, { id: uid(), name: "", sum: "", qty: "", months: "" }] })}>
                Добавить ещё один вид чаш</Tap>
              <Field label="Бьётся за месяц" unit="шт" value={d.breakQty} onChange={v => updateCost({ breakQty: v }, v)} />
              {n(d.breakQty) > 0 && (c.bowlUnit > 0
                ? <Stat label="Бой в деньгах" note={`${weight(n(d.breakQty))} шт × ${money(c.bowlUnit)} ₽`}
                    value={`${money(c.breakMonthly)} ₽`} tone="warn" />
                : <Stat label="Бой не считается" value="нет числа штук" tone="warn" />)}
              {!needsCostFix && <>
                <Stat label="Все чаши в месяц" value={`${money(c.bowlsMonthly)} ₽`} />
                <Stat label="Чаши на кальян" note={`${money(c.bowlsMonthly)} ₽ ÷ ${weight(c.hookahs)} кальянов`}
                  value={`${money(c.bowls, 2)} ₽`} strong />
              </>}
            </Section>

            <Section id="food-supplies" title="Расходники" footer="Месячные расходы делятся на число кальянов. Если трат нет, укажите 0 или удалите строку.">
              {d.supplies.map((s, i) => {
                const title = String(s.name ?? "").trim() || `Расходник ${i + 1}`;
                const error = supplyIssues[i];
                return <div className="row supply-row" key={s.id}>
                  <input className="grow" id={`food-supply-name-${i}`} aria-label={`Название расходника ${i + 1}`}
                    value={s.name ?? ""} placeholder="Название расходника" onChange={e => editSupply(s, "name", e.target.value)} />
                  <label htmlFor={`food-supply-cost-${i}`}>За месяц</label>
                  <span className="val pill">
                    <input className="num" id={`food-supply-cost-${i}`} inputMode="decimal" value={s.cost ?? ""} placeholder="—"
                      aria-label={`${title} · сумма за месяц`} aria-invalid={!!error || undefined}
                      aria-describedby={error ? `food-supply-issue-${i}` : undefined}
                      onChange={e => editSupply(s, "cost", e.target.value)} />
                    {!/(?:₽|руб\.?)\s*$/iu.test(s.cost) && <em>₽</em>}
                  </span>
                  <button className="del" aria-label="Удалить строку"
                    onClick={() => set({ supplies: d.supplies.filter(row => row !== s) })}>✕</button>
                  {error && <small className="warn" role="status" id={`food-supply-issue-${i}`}>{error}</small>}
                </div>;
              })}
              <Tap onClick={() => {
                setGuideTarget({ id: `food-supply-name-${d.supplies.length}` });
                set({ supplies: [...d.supplies, { id: uid(), name: "", cost: "" }] });
              }}>Добавить расходник</Tap>
              {firstSupplyIssue < 0 && <>
                <Stat label="Всего за месяц" value={`${money(c.suppliesMonthly)} ₽`} />
                {n(d.hookahs) >= 1 && <Stat label="Расходники на кальян" note={`${money(c.suppliesMonthly)} ₽ ÷ ${weight(c.hookahs)} кальянов`}
                  value={`${money(c.supplies, 2)} ₽`} strong />}
              </>}
            </Section>

            {!needsCostFix && <Section title="Сложили всё вместе">
              <Stat label="Табак" note={`${weight(c.gramsPerBowl)} г × ${money(c.avgGram, 2)} ₽`} value={`${money(c.tobacco, 1)} ₽`} />
              <Stat label="Уголь" note={coalFormula(d)} value={`${money(c.coal, 1)} ₽`} />
              <Stat label="Чаши" note={`${money(c.bowlsMonthly)} ₽ ÷ ${weight(c.hookahs)}`} value={`${money(c.bowls, 2)} ₽`} />
              <Stat label="Расходники" note={`${money(c.suppliesMonthly)} ₽ ÷ ${weight(c.hookahs)}`} value={`${money(c.supplies, 2)} ₽`} />
              <Stat label="Один кальян стоит" value={`${money(c.total, 1)} ₽`} strong />
            </Section>}

            <Section title="Цена в меню"
              footer="Food cost показывает, какую долю цены занимает себестоимость чаши.">
              <Field label="Продаём за" unit="₽" value={d.price} onChange={(v) => set({ price: v })} />
              {!needsCostFix && <>
                <Stat label="Остаётся с кальяна" note={`${money(c.price)} ₽ − ${money(c.total, 1)} ₽`}
                  value={`${money(c.margin, 1)} ₽`} tone={c.margin >= 0 ? "ok" : "warn"} />
                <Stat label="Food cost" note="себестоимость ÷ цена" value={`${f(c.fc, 1)} %`}
                  tone={verdict?.cl} />
                <Stat label="Наценка" value={`${f(c.markup)} %`} />
              </>}
            </Section>

            <Section id={guideTargets.target.id} title="Цель по себестоимости">
              <Field label="Целевой food cost" unit="%" value={d.targetFoodCost}
                onChange={(v) => set({ targetFoodCost: v })} />
              {c.targetFoodCost === null ? <div className="row alert">Укажите долю больше 0 и не выше 100%.</div> : <>
                {!needsCostFix && <Stat label="Цена в меню для этой цели" value={c.targetPrice === null ? "—" : `${f(c.targetPrice)} ₽`} strong />}
                <Stat label="Допустимая себестоимость при текущей цене"
                  value={c.costBudget === null ? "—" : `${money(c.costBudget, 1)} ₽`} />
              </>}
            </Section>

            {!needsCostFix && <Section title={`План на месяц · ${weight(c.hookahs)} кальянов`}
              footer="В учтённых расходах табак, уголь, амортизация чаш и расходники. Остаток покрывает аренду, зарплаты и другие затраты заведения.">
              <Stat label="Табака уйдёт" value={`${f(c.monthTobaccoG / 1000, 1)} кг · ${money(c.monthTobaccoRub)} ₽`} />
              <Stat label="Уголь" value={`${money(c.monthCoal)} ₽`} />
              <Stat label="Чаши" value={`${money(c.bowlsMonthly)} ₽`} />
              <Stat label="Расходники" value={`${money(c.suppliesMonthly)} ₽`} />
              <Stat label="Нужно денег на станцию" value={`${money(c.monthTotal)} ₽`} strong />
              {c.price > 0 && (<>
                <Stat label="Выручка" value={`${money(c.monthRevenue)} ₽`} />
                <Stat label="Остаток после себестоимости" value={`${money(monthRemaining)} ₽`} tone={monthRemaining >= 0 ? "ok" : "warn"} />
              </>)}
            </Section>}
            <SalesPlan key={d.venueId} id={guideTargets.sales.id} reward={salesReward} cost={needsCostFix ? null : c.total}
              menuPrice={c.price} example={!d.seenDemo} />
            <button className="cta go" onClick={() => { commitCostEdit(); reviewShelfCost(d, c, false); go("rep"); }}>Далее: собрать отчёт</button>
          </>
        )}

        {/* ═══════ 4 · ОТЧЁТ ═══════ */}
        {tab === "rep" && (
          <>
            {prev && <button type="button" className="row tap period-open" aria-haspopup="dialog"
              aria-labelledby="closed-report-action" aria-describedby="closed-report-stamp" onClick={event => showPeriod(event, 0)}>
              <span className="lb"><span id="closed-report-action">Итоги закрытого периода</span>
                <small id="closed-report-stamp">{stamps[0]}</small></span>
              <span aria-hidden="true">›</span>
            </button>}
            <Section>
              <Tap onClick={event => openSheet(event, "activity")}>Журнал действий</Tap>
              <Tap onClick={event => openSheet(event, "shift-losses")}>Потери по сменам</Tap>
              {(prev || menu.length > 0) && <Tap onClick={event => openSheet(event, "menu-periods")}>Сравнить продажи меню</Tap>}
              {d.venueArchives.length > 0 && <Tap onClick={event => openSheet(event, "venue-report")}>Сводка сети по периодам</Tap>}
              {sheet !== "venues" && reviewDrafts}
            </Section>
            <Step num="4" title="Отчитайтесь" text={prev ? "Текст, таблица и отправка в базу относятся к текущему периоду."
              : "Готовый текст управляющему, таблица для Excel и отправка итогов в общую базу."} />

            <CostInputNotice fields={costInputIssues} onSupplies={reviewSupplies} onEdit={() => go("cost")} />
            {shelf.hasNegative && <InventoryInputNotice onEdit={reviewInventory} />}
            {c.invalidFactHookahs && <Section>
              <div className="row alert" role="alert">Укажите целое число кальянов по кассе или оставьте поле пустым.</div>
              <Tap onClick={() => { setGuideTarget({ id: "food-sales-count" }); setTab("inv"); }}>Проверить продажи</Tap>
            </Section>}
            {shelf.invalidDays && <Section>
              <div className="row alert" role="alert">Проверьте число дней между пересчётами.</div>
              <Tap onClick={reviewPeriod}>Проверить период</Tap>
            </Section>}
            {soldMenu && <Section id="food-menu-report" title="Продажи и себестоимость меню">
              <MenuReport key={periodScope}
                report={soldMenu} menu={menu} review={review} example={!d.seenDemo} onFix={reviewMenu} />
            </Section>}
            {!needsReportFix && <CostChanges comparison={costChanges} previous={prev}
              preliminary={!d.seenDemo || c.autoPriceFallback || (d.gramSource === "auto" && !!shelf.openingPricesMissing)} />}

            {!needsReportFix && <Section title="Выгрузка без личных данных">
              <StationDigest key={d.venueId} station={d} shelf={shelf} cost={c} menu={menu} />
            </Section>}

            <Section id={guideTargets.report.id} title="Текст для управляющего">
              {coverage && !needsReportFix && <>
                <div className="row" role="status">Без начальной цены · {aromas(shelf.openingPricesMissing)}</div>
                <Tap onClick={reviewPrice}>Уточнить цену остатка</Tap>
              </>}
              <div className="row block"><textarea className="ta" readOnly value={report} rows={13} /></div>
              <Tap disabled={needsReportFix} onClick={() => copy(report, "rep")}>{copied === "rep" ? "Скопировано ✓" : "Скопировать текст"}</Tap>
            </Section>

            <Section title="Таблица по ароматам"
              footer={copyReceipt?.ok === false && typeof copyReceipt.target === "string"
                ? "Буфер обмена недоступен — выделите текст вручную."
                : "Файл открывается в Excel и Google Таблицах."}>
              <a className="row tap" href={"data:text/csv;charset=utf-8," + encodeURIComponent(csv)}
                download="foodcost.csv"><span>Скачать таблицу CSV</span></a>
              <Tap onClick={() => copy(csv, "csv")}>{copied === "csv" ? "Скопировано ✓" : "Скопировать таблицу"}</Tap>
            </Section>

            <Section title="Отправить итоги в базу TBF"
              footer="Уходят только итоговые цифры и ваши контакты — без списка ароматов и накладных.">
              {!needsReportFix && <>
                <Stat label="Себестоимость" value={`${money(c.total, 1)} ₽`} />
                <Stat label="Food cost" value={`${f(c.fc, 1)} %`} />
                <Stat label="Кальянов в месяц" value={weight(c.hookahs)} />
              </>}
              <Stat label="От кого" value={`${d.profile.venue} · ${d.profile.name}`} />
              <Tap onClick={() => sendReport()} disabled={sent === "wait" || deleting || needsReportFix}>
                {sent === "wait" ? "Отправляем…" : "Отправить отчёт"}</Tap>
              {sent === "ok" && <div className="row" role="status">Отправлено ✓</div>}
              {sent === "unconfirmed" && <div className="row alert" role="status">Отправка не подтверждена. Отчёт в очереди.</div>}
              {sent === "full" && <div className="row alert" role="status">Очередь заполнена. Скопируйте текущий отчёт или отправьте один из сохранённых.</div>}
              {d.queue?.length > 0 && <ReportQueue key={d.venueId} entries={d.queue} currentVenue={d.profile.venue}
                busy={sent === "wait" || deleting} onRetry={sendReport} downloading={storageStatus !== "conflict" && pendingReportsHref} />}
            </Section>

            <section id={guideTargets.history.id} className="sect food-guide-target" aria-label="Динамика по периодам" tabIndex={-1}>
              <h2 className="hd">Динамика по периодам</h2>
              <div className="card">
                <div className="segctl history-metrics" role="group" aria-label="Показатель графика">
                  {METRICS.map(([k, t]) => (
                    <button key={k} data-on={metric === k ? "1" : "0"} aria-pressed={metric === k}
                      onClick={() => setMetric(k)}>{t}</button>
                  ))}
                </div>
                {(() => {
                  const m = METRICS.find((x) => x[0] === metric);
                  const hist = [...(d.history || [])].reverse();
                  const points = hist.map(h => ({ label: shortDate(h.closedAt), v: n(h[metric]),
                    gap: metric === "usedG" ? countNote(h) : metric === "factGrams" ? doseNote(h) : "" }));
                  const cur = points[points.length - 1];
                  const before = points[points.length - 2];
                  return (
                    <>
                      {cur && !cur.gap && (
                        <div className="chart-hd">
                          <b>{f(cur.v, m[3])} {m[2]}</b>
                          {before && !before.gap && (
                            <em className={cur.v - before.v > 0 ? "up" : cur.v - before.v < 0 ? "down" : ""}>
                              {cur.v - before.v >= 0 ? "+" : "−"}{f(Math.abs(cur.v - before.v), m[3])} {m[2]} к прошлому
                            </em>
                          )}
                        </div>
                      )}
                      {cur?.gap ? <div className="row" role="status">
                        <span className="lb">{cur.gap}.
                          <small>{canReopen(d) ? "Верните последний период, чтобы дополнить данные."
                            : "В этом периоде не хватает данных для сравнения."}</small>
                        </span>
                      </div>
                        : before?.gap && <div className="row" role="status">Прошлый период пропущен. {before.gap}.</div>}
                      <Chart points={points} />
                    </>
                  );
                })()}
              </div>
            </section>

            {(d.history || []).length > 0 && (
              <Section title={`Закрытые периоды · ${d.history.length}`}>
                {canReopen(d) && <>
                  {sheet !== "venues" && reviewMeasurements}
                  <Tap onClick={reopenPeriod}>Вернуть последний период</Tap>
                </>}
                {d.history.map((h, i) => (
                  <div className="row period-entry" key={i}>
                    <button type="button" aria-haspopup="dialog" aria-label={`Итоги за ${stamps[i]}`}
                      onClick={event => showPeriod(event, i)}>
                      <span className="lb">
                        <b>{stamps[i]}{h.days > 0 && ` · ${weight(h.days)} дн.`}</b>
                        <small>{periodMetrics(h)}</small>
                        {Number.isFinite(h.menuOver?.grams) && <small>Сверх рецептов · {weight(h.menuOver.grams)} г
                          {Number.isFinite(h.menuOver.rubles) ? ' · ' + money(h.menuOver.rubles, 2) + ' ₽' : ' · нет цены'}</small>}
                        {countNote(h) && <small className="warn">{countNote(h)}</small>}
                      </span>
                      {Number.isFinite(h.total) && <span className="out two">{money(h.total, 1)} ₽
                        {h.priceCoverage && <small>за чашу</small>}</span>}
                    </button>
                    <button type="button" className="del" aria-label={d.history.length > 1 ? `Удалить период ${stamps[i]}` : "Удалить период"}
                      onClick={() => removePeriod(h, i)}>✕</button>
                    {h.priceCoverage && <div className="history-valuation">
                      {coverageNote(h.priceCoverage.used) && <div>
                        Реализация · {reportAmount(h.usedG, h.usedRub, h.priceCoverage.used)}
                      </div>}
                      {coverageNote(h.priceCoverage.stock) && <div>
                        Остаток · {reportAmount(h.stockG, h.stockRub, h.priceCoverage.stock)}
                      </div>}
                    </div>}
                  </div>
                ))}
                <a className="row tap" download="foodcost-history.csv"
                  href={"data:text/csv;charset=utf-8," + encodeURIComponent(historyCsv)}>
                  <span>Скачать историю CSV</span></a>
              </Section>
            )}

            <Section>
              <details className="formulas-pane">
                <summary className="row block">Как считаются показатели</summary>
                <div className="row block formulas">
                  <p><b>Цена грамма</b><br />(остаток на начало × прошлая цена + сумма поставок) ÷ (остаток + вес поставок)</p>
                  <p><b>Ушло за период</b><br />было + пришло − осталось</p>
                  <p><b>Грамм по реализации</b><br />деньги за выкуренный табак ÷ его вес</p>
                  <p><b>Себестоимость кальяна</b><br />грамм × закладка + кубики × цена кубика +
                    (чаши в месяц + бой) ÷ кальяны + расходники ÷ кальяны</p>
                  <p><b>Food cost</b><br />себестоимость ÷ цена в меню × 100%</p>
                </div>
              </details>
            </Section>
            <Promo id={guideTargets.community.id} support={sheet ? null : support} />
            <Section>
              <Tap tone="red" onClick={resetAll}>Очистить расчёты</Tap>
            </Section>
          </>
        )}
      </main>

      {/* ── профиль ── */}
      {sheet === "activity" && <ModalSheet label="Журнал действий" close={dismissSheet}>
        <ActivityLog key={d.venueId} station={d} viewPeriod={index => {
          if (!d.history?.[index]) return;
          setPeriodStart(index);
          setSheet("period");
        }} resume={id => {
          setResumeSheetId(id);
          setSheet("resume-count");
        }} />
      </ModalSheet>}
      {(sheet === "counts" || sheet === "resume-count") && <ModalSheet label="Совместная инвентаризация" close={dismissSheet}>
        <CountSheets key={d.venueId} station={d} shelf={shelf} save={saveOperation} newId={uniqueId}
          initialSheetId={sheet === "resume-count" ? resumeSheetId : null}
          blocked={operationBlocked} closeGuard={countCloseGuard} />
      </ModalSheet>}
      {sheet === "transfer" && d.venueArchives.length > 0 && <ModalSheet label="Перемещения" close={() => setSheet(null)}>
        <StockTransfer key={d.venueId} isFresh={store.deviceCurrent} station={d} shelf={shelf} save={saveOperation} newId={uniqueId} blocked={operationBlocked} />
      </ModalSheet>}
      {sheet === "venue-report" && d.venueArchives.length > 0 && <ModalSheet label="Сводка сети по периодам" close={() => setSheet(null)}>
        <VenueReport key={d.venueId} station={d} />
      </ModalSheet>}
      {sheet === "shift-plan" && <ModalSheet label="План смены" close={dismissSheet}>
        {shift ? <WorkForecast shift={shift} station={d} entries={menu} shelf={shelf} cost={c} invalidCost={needsCostFix}
          batch={recipeBatch} pricing={shiftPricing} supplierPrices={supplierPrices} isFresh={store.deviceCurrent}
          updateDraft={rows => setShiftDraft(previous => previous?.scope === shiftScope ? { scope: shiftScope, rows } : previous)}
          measure={key => { sheetOpener.current = null; setSheet(null); measureIngredient(key); }} />
          : <p role="alert">Точка или период изменились. Откройте план заново.</p>}
      </ModalSheet>}
      {sheet === "work-forecast" && <ModalSheet label="Прогноз закупки" close={dismissSheet}>
        <WorkForecast key={d.venueId} station={d} shelf={shelf}
          onSave={workSchedule => setD(current => current === d ? { ...current, workSchedule } : current)}
          onMeasure={key => { sheetOpener.current = null; setSheet(null); measureIngredient(key); }} />
      </ModalSheet>}
      {sheet === "menu-periods" && <ModalSheet label="Продажи по периодам" close={() => setSheet(null)}>
        <MenuPeriods key={d.venueId} venue={d.venueId} name={d.profile.venue || "Заведение"}
          history={d.history} labels={stamps} menu={menu} />
      </ModalSheet>}
      {sheet === "shift-losses" && <ModalSheet label="Потери по сменам" close={dismissSheet}>
        <MenuPeriods key={periodScope} losses station={d} user={pilotLaunch?.userId} labels={stamps} save={saveOperation} blocked={operationBlocked}
          shelf={shelf} review={review} report={soldMenu} sales={menuTotals(soldMenu)} closeGuard={countCloseGuard}
          measure={key => { sheetOpener.current = null; setSheet(null); measureIngredient(key); }} />
      </ModalSheet>}
      {sheet === "period" && prev && <ModalSheet label="Итоги периода" close={() => setSheet(null)}>
        <ClosedPeriod key={d.venueId} venue={d.profile.venue || "Заведение"} history={d.history}
          labels={stamps} start={periodStart} reportAmount={reportAmount} />
      </ModalSheet>}
      {bowlOpen && <ModalSheet catalog label={sheet === "mix-bowl" ? "Чаша для микса" : "Чаша заведения"}
        close={() => setSheet(null)}>
        <StationBowl key={d.venueId} preferred={sheet === "mix-bowl" && mixModel
          ? r2(d.mixQuote.reduce((sum, part) => sum + n(part.grams), 0)) : d.gramsPerBowl} shelf={shelf}
          selected={sheet === "mix-bowl" ? mixModel || currentBowl : currentBowl}
          cost={needsCostFix ? null : c} draft={sheet === "mix-bowl" ? d.mixQuote : null} onAccept={acceptBowl}/>
      </ModalSheet>}
      {flavorOpen && <ModalSheet catalog label="Ароматы Миксолога" close={() => setSheet(null)}>
        <AromaFinder key={d.venueId} telegram={tg} shelf={shelf} PurchaseSource={PurchaseSource}
          comparison={{ arrivals, invoices: d.invoices, purchaseTerms, supplierPrices: d.supplierPrices, gramsPerBowl: d.gramsPerBowl }}
          initial={sheet === "receipt-flavor" ? entry : null}
          selected={sheet === "mix-flavor" ? d.mixQuote : null}
          onPick={sheet === "mix-flavor" ? pickShelfRow : null}
          onPurchase={values => recordArrival(values, true)} />
      </ModalSheet>}
      {sheet === "profile" && (
        <ModalSheet label="Профиль" close={() => setSheet(null)}>
          <Section>
            <Tap onClick={() => setSheet("venues")}>Заведения</Tap>
            <Tap onClick={() => setSheet("activity")}>Журнал действий</Tap>
            <Tap onClick={reopenGuide}>Как пользоваться Food Cost</Tap>
            <Text label="Заведение" value={d.profile.venue}
              onChange={(v) => set({ profile: { ...d.profile, venue: v } })} />
            <Pick label="Должность" value={d.profile.role}
              onChange={(v) => set({ profile: { ...d.profile, role: v } })}
              options={[["Кальянный мастер", "Кальянный мастер"], ["Старший мастер", "Старший мастер"],
              ["Управляющий", "Управляющий"], ["Владелец", "Владелец"], ["Другое", "Другое"]]} />
            <Text label="Имя" value={d.profile.name}
              onChange={(v) => set({ profile: { ...d.profile, name: v } })} />
            <Field label="Телефон" type="tel" value={d.profile.phone}
              onChange={(v) => set({ profile: { ...d.profile, phone: v } })} />
          </Section>
          <Section title="Что уходит в базу"
            footer="Это ровно те поля, которые видит команда TBF. Всё остальное — накладные, ароматы, остатки — остаётся у вас.">
            <div className="row block formulas">
              <p>{Object.entries(payload).slice(0, 8).map(([k, v]) => `${k}: ${v}`).join("\n")}</p>
            </div>
            <Tap onClick={() => copy(JSON.stringify(payload, null, 2), "pl")}>
              {copied === "pl" ? "Скопировано ✓" : "Скопировать полностью"}</Tap>
          </Section>
          <Section title="Работа без сети" footer="План смены, прогноз закупки, продажи меню, потери по сменам и сводка сети будут доступны до закрытия или перезагрузки приложения.">
            <PrepareReports />
          </Section>
          <Section id={guideTargets.backups.id} title="Расчёты и копии" footer={storageLabel}>
            <Tap onClick={exportBackup}>Скачать копию расчётов</Tap>
            <label className="row tap sub">
              <span>Выбрать файл копии</span>
              <input type="file" accept=".json,application/json" className="hidden"
                onChange={event => { const file = event.target.files?.[0]; event.target.value = ""; void previewBackup(file); }} />
            </label>
            {backupPreview && <>
              {backupPreview.losses && <div className="row block">Ведомости потерь восстанавливаются только в исходной точке. При добавлении отдельной копии они останутся в файле.</div>}
              <Stat label={`Заведений в копии: ${f(backupPreview.count)}`} note={`Поставок: ${f(backupPreview.receipts)} · Периодов: ${f(backupPreview.periods)}`} />
              <Tap onClick={() => applyBackup(true)}>Добавить как отдельные заведения</Tap>
              <Tap tone="red" onClick={() => applyBackup(false)}>Заменить расчёты</Tap>
              <Tap tone="sub" onClick={() => setBackupPreview(null)}>Отменить импорт копии</Tap>
            </>}
            {backupMessage && <div className="row" role="status">{backupMessage}</div>}
          </Section>
          <Section footer="Профиль и расчёты сотрутся с устройства, а в базу TBF уйдёт запрос на удаление ваших данных.">
            <Tap tone="red" onClick={deleteProfile} disabled={deleting || sent === "wait"}>
              {deleting ? "Запрашиваем удаление…" : "Удалить профиль и данные"}</Tap>
            {accountMessage && <div className="row alert" role="status">{accountMessage}</div>}
          </Section>
          <Promo support={support} />
          <p className="ft" style={{ textAlign: "center" }}>
            Food cost · станция — версия {APP_VERSION}
          </p>
        </ModalSheet>
      )}
      {sheet === "venues" && <VenueSheet station={d} reportInterest={reportInterest}
        onReport={() => setSheet("venue-report")}
        onTransfer={() => setSheet("transfer")}
        reviewMeasurements={reviewMeasurements} reviewEntry={reviewEntry} reviewDrafts={reviewDrafts}
        busy={deleting || sent === "wait"} onOpen={openVenue}
        onCreate={name => openVenue(`venue_${uniqueId()}`, name)} onClose={() => setSheet(null)} />}
    </div>
  );
}

/* ── стиль: iOS ────────────────────────────────────────── */
const CSS = `
.ios * { box-sizing:border-box; -webkit-tap-highlight-color:transparent; }
.ios {
  --bg:#F2F2F7; --group:#FFFFFF; --sep:rgba(60,60,67,.20);
  --label:#000000; --sec:rgba(60,60,67,.79); --ter:rgba(60,60,67,.42);
  --blue:#005CC5; --action-blue:#005CC5; --green:#34C759; --orange:#FF9500; --gray:#8E8E93;
  --ok-text:#1C6B34; --mid-text:#7A4300; --warn-text:#AE1F22;
  --fill:rgba(118,118,128,.12); --segon:#FFFFFF;
  --shadow:0 1px 3px rgba(0,0,0,.08);
  --food-safe-top:calc(max(env(safe-area-inset-top, 0px), var(--tg-safe-area-inset-top, 0px)) + var(--tg-content-safe-area-inset-top, 0px));
  --food-safe-right:calc(max(env(safe-area-inset-right, 0px), var(--tg-safe-area-inset-right, 0px)) + var(--tg-content-safe-area-inset-right, 0px));
  --food-safe-bottom:calc(max(env(safe-area-inset-bottom, 0px), var(--tg-safe-area-inset-bottom, 0px)) + var(--tg-content-safe-area-inset-bottom, 0px));
  --food-safe-left:calc(max(env(safe-area-inset-left, 0px), var(--tg-safe-area-inset-left, 0px)) + var(--tg-content-safe-area-inset-left, 0px));
  background:var(--bg); color:var(--label); color-scheme:light; box-sizing:border-box; min-height:100vh;
  font-family:-apple-system,BlinkMacSystemFont,'SF Pro Text','Inter',system-ui,sans-serif;
  font-size:17px; line-height:1.29; letter-spacing:-.01em; -webkit-font-smoothing:antialiased;
  padding-bottom:calc(36px + var(--food-safe-bottom));
}
.ios[data-theme="dark"] {
  color-scheme:dark;
  --bg:#000000; --group:#1C1C1E; --sep:rgba(84,84,88,.6);
  --label:#FFFFFF; --sec:rgba(235,235,245,.76); --ter:rgba(235,235,245,.39);
  --blue:#5AADFF; --green:#30D158; --orange:#FF9F0A; --gray:#8E8E93;
  --ok-text:#58DB7E; --mid-text:#FFBD66; --warn-text:#FF8982;
  --fill:rgba(118,118,128,.24); --segon:#636366;
  --shadow:0 1px 3px rgba(0,0,0,.5);
}
:where(.ios input, .ios button, .ios select, .ios textarea) { font:inherit; color:inherit; }
.ios input::placeholder, .ios textarea::placeholder { color:var(--sec); opacity:1; }
.ios b { font-weight:590; }
.ios :focus-visible { outline:2px solid var(--blue); outline-offset:2px; }
.row:has(.hidden:focus-visible) { outline:2px solid var(--blue); outline-offset:-3px; }
.boot { padding:calc(60px + var(--food-safe-top)) calc(16px + var(--food-safe-right)) 60px calc(16px + var(--food-safe-left));
  text-align:center; color:var(--sec); font-size:15px; }
.storage-notice { margin:0 0 14px; padding:12px 14px; border-radius:12px; background:var(--fill);
  display:flex; flex-wrap:wrap; align-items:center; gap:8px 14px; color:var(--sec); font-size:14px; line-height:1.4; }
.storage-notice span { flex:1 1 205px; }
.storage-actions { display:flex; flex-wrap:wrap; gap:0 14px; }
.storage-actions small { flex:0 0 100%; }
.storage-notice button, .storage-actions a { min-height:44px; border:0; padding:0; background:transparent; color:var(--blue);
  font:inherit; font-weight:600; text-align:left; cursor:pointer; }
.storage-actions a { display:inline-flex; align-items:center; text-decoration:none; }
.storage-notice.storage-review { display:grid; grid-template-columns:minmax(0,1fr); gap:0; background:var(--group);
  border-radius:17px; box-shadow:var(--shadow); padding:16px 16px 4px; }
.storage-review h2 { font-size:18px; line-height:1.2; margin:0; color:var(--label); }
.storage-review p { margin:6px 0 0; }
.storage-review .storage-skipped { color:var(--mid-text); font-weight:550; }
.storage-review button { text-align:center; font-size:15px; }
.storage-review button + button { border-top:1px solid var(--sep); }
.storage-review .storage-download { color:#fff; background:var(--action-blue); margin-top:14px; padding:8px;
  border-radius:12px; font-weight:600; }
.storage-review .storage-download + button { border-top:0; }
.invoice-name { min-width:0; overflow-wrap:anywhere; }
#food-invoice-preview .lb.two b { white-space:normal; }
#food-invoice-preview .mini { min-height:44px; margin:0; }
.invoice-name summary { padding:12px 0; color:var(--blue); cursor:pointer; font-size:15px; }
.invoice-name details small { display:block; font-size:13px; margin-bottom:6px; }
.hidden { position:absolute; width:1px; height:1px; opacity:0; pointer-events:none; }

.nav { position:sticky; top:0; z-index:20; background:var(--bg); box-shadow:var(--shadow);
  border-bottom:.5px solid var(--sep);
  padding:calc(10px + var(--food-safe-top)) calc(16px + var(--food-safe-right)) 10px calc(16px + var(--food-safe-left)); }
.nav-top { display:flex; align-items:center; justify-content:space-between; gap:10px;
  max-width:620px; margin:0 auto 9px; }
.nav-t { font-size:17px; font-weight:590; letter-spacing:-.02em; }
.nav-r { display:flex; align-items:center; gap:10px; }
.nav-v { font-size:16px; font-weight:590; color:var(--sec); opacity:0; transform:translateY(-3px);
  transition:opacity .2s ease, transform .2s ease; font-variant-numeric:tabular-nums; white-space:nowrap; }
.nav-v.on { opacity:1; transform:none; }
.ava { width:44px; height:44px; border-radius:50%; border:0; background:var(--action-blue); color:#fff;
  font-size:14px; font-weight:590; cursor:pointer; flex:0 0 auto; }
.segctl { display:flex; gap:2px; background:var(--fill); border-radius:9px; padding:2px;
  max-width:620px; margin:0 auto; }
.segctl button { flex:1; min-width:0; min-height:44px; border:0; background:none; border-radius:7px; padding:6px 2px;
  font-size:13px; font-weight:500; color:var(--label); cursor:pointer; transition:background .18s ease; }
.segctl button[data-on="1"] { background:var(--segon); box-shadow:var(--shadow); font-weight:590; }

.page { max-width:620px; margin:0 auto; padding:16px calc(16px + var(--food-safe-right)) 0 calc(16px + var(--food-safe-left)); }
.onb { padding-top:calc(34px + var(--food-safe-top)); }
.onb-top { text-align:center; margin-bottom:26px; }
.onb-badge { width:56px; height:56px; border-radius:14px; margin:0 auto 14px;
  background:linear-gradient(145deg,#1C1C1E,#3A3A3C); color:#E9E2D5; font-size:15px; font-weight:700;
  display:flex; align-items:center; justify-content:center; letter-spacing:.04em; }
.onb-top h1 { font-size:26px; font-weight:700; letter-spacing:-.03em; margin:0 0 6px; }
.onb-top p { font-size:15px; color:var(--sec); line-height:1.4; margin:0; }
.cta { width:100%; min-height:44px; background:var(--action-blue); color:#fff; border:0; border-radius:14px; padding:15px;
  font-size:17px; font-weight:590; cursor:pointer; }
.cta:disabled { background:var(--fill); color:var(--ter); cursor:default; }
.cta.go { margin:0 0 26px; }
.cta:active { opacity:.85; }
.check { cursor:pointer; align-items:flex-start; }
.check .lb { font-size:15px; line-height:1.35; }
.box-c { flex:0 0 auto; width:24px; height:24px; border-radius:50%; border:1.5px solid var(--ter);
  display:flex; align-items:center; justify-content:center; font-size:13px; color:#fff; margin-top:1px; }
.box-c.on { background:var(--action-blue); border-color:var(--action-blue); }

.hero { background:var(--group); border-radius:14px; padding:16px; margin-bottom:16px; box-shadow:var(--shadow); }
.ios .venue-picker { display:inline-flex; align-items:center; gap:8px; max-width:100%; min-height:44px;
  margin:0 0 8px; padding:6px 12px; background:var(--fill); color:var(--blue); border:0; border-radius:12px;
  font-size:15px; font-weight:590; text-align:left; overflow-wrap:anywhere; cursor:pointer; }
.venue-picker span { flex:0 0 auto; }
.venue-option { justify-content:space-between; overflow-wrap:anywhere; }
.venue-input { display:grid; }
.venue-input input { min-height:44px; width:100%; min-width:0; padding:9px 10px; border:0; border-radius:10px; background:var(--fill); }
.venue-summary h3 { margin:0 0 8px; font-size:16px; overflow-wrap:anywhere; }
.venue-summary dl { display:grid; grid-template-columns:repeat(auto-fit,minmax(min(100%,72px),1fr)); gap:8px; margin:0; }
.venue-summary dt, .venue-summary .venue-summary-note { font-size:12px; color:var(--sec); line-height:1.3; }
.venue-summary dd { margin:3px 0 0; font-weight:590; font-variant-numeric:tabular-nums; }
.venue-summary .venue-summary-note { margin:7px 0 0; }
.purchase-source-date { min-width:0; }
.purchase-source-date input { min-width:0; max-width:100%; padding:6px; border:0; border-radius:8px; background:var(--fill); }
.supplier-prices summary { cursor:pointer; color:var(--blue); }
.supplier-offer .lb { overflow-wrap:anywhere; }
.supplier-offer .out { font-size:15px; }
.supplier-note { padding-bottom:12px; }
.measurement-problems { padding-left:18px; margin:7px 0 0; font-size:14px; color:var(--sec); }
.measurement-problems li { margin:5px 0; overflow-wrap:anywhere; }
.measurement-kept { overflow-wrap:anywhere; }
.receipt-row .lb { min-width:0; overflow-wrap:anywhere; }
.receipt-row .receipt-action { min-height:44px; min-width:44px; margin:0; flex:none; }
.hero .cap { font-size:13px; color:var(--sec); }
.hero .big { font-size:44px; font-weight:700; letter-spacing:-.03em; line-height:1.06; margin:2px 0 5px;
  font-variant-numeric:tabular-nums; }
.hero .big em { font-style:normal; font-size:22px; font-weight:590; color:var(--sec); margin-left:5px; }
.hero .meta { font-size:14px; color:var(--sec); line-height:1.35; }
.hero .meta b { color:var(--label); }
.pills { display:flex; flex-wrap:wrap; gap:6px; margin-top:9px; }
.pill-fc { display:inline-block; padding:4px 10px; border-radius:20px; font-size:13px;
  font-weight:500; background:var(--fill); color:var(--sec); }
.pill-fc.ok { background:rgba(52,199,89,.15); color:var(--ok-text); }
.pill-fc.mid { background:rgba(255,149,0,.16); color:var(--mid-text); }
.pill-fc.warn { background:rgba(255,59,48,.14); color:var(--warn-text); }
.segctl.history-metrics { display:grid; grid-template-columns:repeat(4,minmax(0,1fr)); margin:12px 16px 6px; }
.segctl.history-metrics button { font-size:13px; min-height:44px; overflow-wrap:anywhere; }
@media (max-width:500px) { .segctl.history-metrics { grid-template-columns:repeat(2,minmax(0,1fr)); } }
.chart { padding:2px 12px 12px; }
.chart svg { display:block; overflow:visible; }
.chart-x { display:flex; justify-content:space-between; font-size:11.5px; color:var(--sec);
  padding:6px 2px 0; }
.chart-hd { display:flex; align-items:baseline; gap:8px; padding:8px 16px 0; flex-wrap:wrap; }
.chart-hd b { font-size:26px; font-weight:700; letter-spacing:-.03em; font-variant-numeric:tabular-nums; }
.chart-hd em { font-style:normal; font-size:13px; color:var(--sec); font-variant-numeric:tabular-nums; }
.chart-hd em.up { color:var(--warn-text); }
.chart-hd em.down { color:var(--ok-text); }
.storage { display:flex; height:10px; border-radius:5px; overflow:hidden; gap:1.5px; margin:14px 0 10px; }
.storage div { transition:flex-grow .35s cubic-bezier(.25,.1,.25,1); min-width:2px; }
.legend { display:flex; flex-wrap:wrap; gap:5px 14px; font-size:12px; color:var(--sec);
  font-variant-numeric:tabular-nums; }
.legend span { display:flex; align-items:center; gap:5px; }
.legend i { width:8px; height:8px; border-radius:50%; }
.legend em { font-style:normal; color:var(--sec); }

.banner { display:flex; align-items:flex-start; gap:12px; background:var(--fill); border-radius:12px;
  padding:12px 14px; margin-bottom:22px; font-size:13.5px; line-height:1.4; color:var(--sec); }
.banner button { flex:0 0 auto; min-height:44px; background:none; border:0; color:var(--blue); font-size:14px;
  font-weight:590; cursor:pointer; padding:0; }

.step { display:flex; gap:12px; align-items:flex-start; margin-bottom:22px; padding:0 2px; }
.step-n { flex:0 0 26px; height:26px; border-radius:50%; background:var(--action-blue); color:#fff;
  font-size:14px; font-weight:590; display:flex; align-items:center; justify-content:center; margin-top:1px; }
.step-b b { font-size:17px; display:block; letter-spacing:-.02em; }
.step-b p { font-size:14px; color:var(--sec); line-height:1.38; margin:3px 0 0; }
.step-s { display:inline-block; margin-top:7px; font-size:12.5px; color:var(--sec);
  background:var(--fill); border-radius:20px; padding:3px 9px; font-variant-numeric:tabular-nums; }

.sect { margin-bottom:24px; }
.hd { font-size:13px; color:var(--sec); text-transform:uppercase; letter-spacing:.04em;
  font-weight:400; margin:0 0 7px 16px; }
.ft a { color:var(--blue); }
.ft { font-size:13px; color:var(--sec); line-height:1.38; margin:7px 16px 0; }
.card { background:var(--group); border-radius:14px; overflow:hidden; box-shadow:var(--shadow); }

.row { display:flex; align-items:center; gap:10px; min-height:48px; padding:9px 16px;
  position:relative; width:100%; text-align:left; background:none; border:0; }
.row + .row:before { content:""; position:absolute; left:16px; right:0; top:0; height:.5px; background:var(--sep); }
.history-valuation { flex-basis:100%; border-left:3px solid var(--orange); padding-left:9px;
  line-height:1.4; font-size:14px; text-wrap:pretty; font-variant-numeric:tabular-nums; }
.history-valuation div + div { margin-top:5px; }
.row.block { display:block; padding:12px 16px; }
.coal-hint { color:var(--warn-text); font-size:15px; }
.coal-sizes { display:grid; grid-template-columns:repeat(4, minmax(0,1fr)); gap:6px; padding:0 16px 10px; }
.coal-sizes label { display:grid; position:relative; }
.coal-sizes input { position:absolute; inset:0; width:100%; height:100%; opacity:0; cursor:pointer; margin:0; }
.coal-sizes span { min-height:44px; display:grid; place-items:center; background:var(--fill); color:var(--blue);
  border-radius:10px; font-size:14px; font-weight:590; }
.coal-sizes input:checked + span { background:var(--action-blue); color:white; }
.coal-sizes input:focus-visible + span { outline:2px solid var(--blue); outline-offset:2px; }
.coal-plan summary { padding:14px 16px; cursor:pointer; font-weight:590; color:var(--blue); font-size:16px; }
.coal-plan summary:focus-visible { outline-offset:-3px; }
.coal-plan p { margin:0 16px 6px; color:var(--sec); font-size:14px; }
.coal-plan .row { flex-wrap:wrap; }
.coal-plan .lb { flex:1 1 124px; }
.coal-plan .out { white-space:normal; overflow-wrap:anywhere; }
.lb { flex:1; min-width:0; font-size:17px; }
.lb > small { display:block; font-size:13px; color:var(--sec); line-height:1.3; margin-top:2px; }
.lb.two b { display:block; font-weight:400; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
.lb.two small, .out.two small { display:block; font-size:13px; color:var(--sec); font-weight:400; }
.val { display:flex; align-items:center; gap:4px; justify-content:flex-end; max-width:54%; }
.val.pill { background:var(--fill); border-radius:9px; padding:7px 10px; }
.val input { background:none; border:0; outline:none; text-align:right; font-size:17px;
  color:var(--label); min-width:0; width:100%; }
.val.pill:has(input[aria-invalid=true]) { box-shadow:inset 0 0 0 1px var(--warn-text); }
.val input[readonly] { color:var(--sec); }
.val em { font-style:normal; font-size:15px; color:var(--sec); white-space:nowrap; }
.val.sel { gap:3px; }
#foodcost-cost .val.sel { max-width:68%; }
.val.sel:after { content:"⌄"; font-size:14px; color:var(--sec); line-height:1; margin-top:-5px; }
.val select { min-width:0; max-width:100%; background:none; border:0; outline:none; color:var(--blue); font-size:17px;
  text-align:right; text-align-last:right; appearance:none; -webkit-appearance:none; cursor:pointer; }
.num { font-variant-numeric:tabular-nums; }
.out { font-size:17px; color:var(--sec); text-align:right; font-variant-numeric:tabular-nums; white-space:nowrap; }
.out.two b { display:block; color:var(--label); font-weight:400; }
.row.strong { min-height:54px; background:var(--fill); }
.row.strong .lb { font-weight:590; }
.row.strong .lb > small { font-weight:400; }
.row.strong .out { color:var(--label); font-size:21px; font-weight:590; letter-spacing:-.02em; }
.row.strong .out.warn { color:var(--warn-text); }
.row.strong .out.ok { color:var(--ok-text); }
.row.stat-stacked { flex-direction:column; align-items:stretch; gap:4px; }
.ios .row.stat-stacked .out { display:flex; flex-wrap:wrap; justify-content:space-between; gap:4px 10px; max-width:100%;
  text-align:left; white-space:normal; overflow-wrap:anywhere; font-size:clamp(17px,5vw,21px); }
#food-invoice-error { overflow-wrap:anywhere; }
.row.heads { min-height:30px; padding-top:9px; padding-bottom:3px; }
.row.heads .lb, .row.heads em { font-size:12px; color:var(--sec); text-transform:uppercase;
  letter-spacing:.03em; font-style:normal; }
.row.heads em { width:70px; text-align:center; }
.row.heads .pair { gap:8px; }

.chips { display:flex; flex-wrap:wrap; gap:8px; padding:4px 16px 14px; position:relative; }
.chips:before { content:""; position:absolute; left:16px; right:0; top:0; height:.5px; background:var(--sep); }
.chip { min-height:36px; border:0; background:var(--fill); color:var(--label); border-radius:16px; padding:7px 13px;
  font-size:14px; cursor:pointer; }
.chip.on { background:var(--action-blue); color:#fff; font-weight:500; }
.addline { gap:8px; }
.packs { width:52px; background:var(--fill); border:0; border-radius:9px; padding:9px 8px;
  text-align:center; font-size:17px; outline:none; color:var(--label); }
.plus { flex:0 0 auto; width:44px; height:44px; border-radius:22px; border:0; background:var(--action-blue);
  color:#fff; font-size:24px; line-height:1; cursor:pointer; padding-bottom:3px; }
.plus:disabled { background:var(--fill); color:var(--ter); cursor:default; }

.pair { display:flex; gap:8px; }
.box { width:70px; min-height:44px; background:var(--fill); border:0; border-radius:9px; padding:9px 6px;
  text-align:right; font-size:17px; outline:none; color:var(--label); }
.box:focus { box-shadow:inset 0 0 0 2px var(--blue); }
#food-inventory-problem { scroll-margin-top:calc(224px + var(--food-safe-top, 0px)); }
/* A hidden overflow clips the scroll margin of the first input in Chromium. */
#food-supplies > .card, #foodcost-inventory > .card { overflow:clip; }
.supply-row { display:grid; grid-template-columns:minmax(0,1fr) minmax(128px,36%) 44px; gap:4px 8px; }
.supply-row input { scroll-margin-top:calc(190px + var(--food-safe-top, 0px)); }
.supply-row .grow { width:100%; min-height:44px; border-radius:7px; }
.supply-row .val.pill { max-width:none; min-width:0; min-height:44px; }
.ios .supply-row .val.pill:focus-within input { outline:none; }
.supply-row > label { display:none; color:var(--sec); font-size:15px; }
.supply-row > small { grid-column:1/-1; font-size:14px; line-height:1.35; }
@media (max-width:460px) {
  .supply-row { grid-template-columns:minmax(0,1fr) 108px 44px; }
  .supply-row .grow { grid-column:1/3; }
  .supply-row .del { grid-area:1/3; }
  .supply-row > label { display:block; }
  .supply-row .val.pill { grid-column:2/-1; }
}
.grow { flex:1; min-width:0; background:none; border:0; outline:none; font-size:17px; padding:2px 0; }

.tap { color:var(--blue); font-size:17px; cursor:pointer; text-decoration:none; font-weight:500; }
.tap:active { background:var(--fill); }
.tap.red { color:var(--warn-text); }
.tap.sub { color:var(--sec); font-size:15px; font-weight:400; }
.tap:disabled { color:var(--ter); cursor:default; }
.del { min-width:44px; min-height:44px; background:none; border:0; color:var(--sec); font-size:15px; cursor:pointer; padding:4px 2px; }
.mini { display:inline-block; min-height:29px; margin-top:4px; background:none; border:0; padding:0; color:var(--blue);
  font-size:13px; cursor:pointer; }
.quote-ingredient { display:grid; grid-template-columns:minmax(0,1fr) 44px; gap:0; }
.quote-ingredient .lb { overflow-wrap:anywhere; }
.quote-remove { min-height:48px; width:44px; }
.quote-search { display:grid; gap:5px; color:var(--sec); font-size:13px; }
.quote-search input { min-height:36px; color:var(--label); }
.quote-paste textarea { display:block; width:100%; min-height:96px; margin-top:8px; padding:10px;
  border:0; border-radius:10px; background:var(--fill); resize:vertical; }
.quote-choice { justify-content:space-between; overflow-wrap:anywhere; }
.quote-choice > span:not(.lb) { flex:none; }
.recipe-menu-title, .quote-choice .lb, .recipe-stock .lb { overflow-wrap:anywhere; }
.recipe-stock { background:var(--fill); }
.recipe-stock .pending-stock, .lb > small.pending-stock { color:var(--mid-text); }
.quote-choice .lb > small.ok { color:var(--ok-text); }
.empty { padding:20px 16px; text-align:center; font-size:15px; color:var(--sec); line-height:1.5; }

.bar { display:block; padding:11px 16px; }
.bar-top { display:flex; flex-wrap:wrap; justify-content:space-between; gap:3px 12px; font-size:15px; margin-bottom:7px; overflow-wrap:anywhere; }
.bar-top .out { font-size:14px; margin-left:auto; white-space:normal; }
.track { height:5px; border-radius:3px; background:var(--fill); overflow:hidden; }
.track i { display:block; height:100%; border-radius:3px; background:var(--blue); }

.alert .lb b { color:var(--warn-text); }
.alert small { line-height:1.38; margin-top:3px; }
.ta { width:100%; background:none; border:0; outline:none; resize:vertical; color:var(--label);
  font-family:ui-monospace,SFMono-Regular,Menlo,monospace; font-size:13px; line-height:1.5; }
.formulas-pane summary { cursor:pointer; color:var(--blue); }
.formulas p { font-size:14px; line-height:1.45; color:var(--sec); margin:0 0 14px; white-space:pre-wrap;
  word-break:break-word; }
.formulas p:last-child { margin-bottom:0; }
.formulas b { color:var(--label); }
.warn, .lb > small.warn { color:var(--warn-text); }
.ok { color:var(--ok-text); }

/* реклама */
.promo { display:flex; align-items:center; gap:12px; width:100%; padding:12px 16px; background:none;
  border:0; text-align:left; cursor:pointer; position:relative; }
.promo + .promo:before { content:""; position:absolute; left:16px; right:0; top:0; height:.5px; background:var(--sep); }
.promo:active { background:var(--fill); }
.promo:disabled { color:var(--sec); cursor:default; }
.promo-status { margin:0; color:var(--sec); font-size:14px; }
.promo-i { flex:0 0 auto; width:40px; height:40px; border-radius:11px; display:flex; align-items:center;
  justify-content:center; color:#fff; font-size:13px; letter-spacing:.03em; }
.promo-i.mix { background:linear-gradient(145deg,#0A84FF,#5E5CE6); }
.promo-i.ch { background:linear-gradient(145deg,#1C1C1E,#4A4A4C); color:#C8A24A; }
.promo-b { flex:1; min-width:0; }
.promo-b b { display:block; font-size:16px; }
.promo-b small { display:block; font-size:12.5px; color:var(--sec); line-height:1.32; margin:2px 0 3px; }
.promo-go { flex:0 0 auto; color:var(--blue); font-size:22px; font-weight:590; padding:0 3px; }

/* профиль */
.overlay { position:fixed; inset:0; background:rgba(0,0,0,.4); z-index:40; display:flex;
  align-items:flex-end; justify-content:center;
  padding:calc(12px + var(--food-safe-top)) var(--food-safe-right) 0 var(--food-safe-left); }
.sheet { background:var(--bg); width:100%; max-width:620px; max-height:min(88vh, 100%); max-height:min(88dvh, 100%); overflow-y:auto;
  border-radius:14px 14px 0 0; padding:0 16px calc(24px + var(--food-safe-bottom)); }
.sheet-hd { position:sticky; top:0; background:var(--bg); display:flex; justify-content:space-between;
  align-items:center; padding:16px 0 12px; font-size:17px; }
.sheet-x { min-height:44px; padding:6px 10px; background:none; border:0; color:var(--blue);
  font-size:17px; font-weight:590; cursor:pointer; }
@media (prefers-reduced-motion:reduce) { .ios * { transition:none !important; } }
`;
