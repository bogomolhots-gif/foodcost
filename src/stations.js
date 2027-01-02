import { computeCost, computeShelf, DEFAULTS, invalidCostInputs, r2 } from "./calc.js";
import { compareInvoiceImport, invoiceCsvText } from "./invoice.js";
import { collectSupplierPrices } from "./supplier-prices.js";
import { readSupplierConditions } from "./supplier-baskets.js";
import { readMenuRecipes } from "./menu.js";
import { readMenuSales } from "./stock-review.js";
import { acceptsGrams, readBowl } from "./station-catalog.js";
import { detachedTransferHistory, validTransferJournal } from "./stock-transfers.js";
import { expireCountSheets, validCountJournal } from "./count-sheets.js";
import { readActionLog } from "./activity-log.js";

export const PERIOD_FIELDS = ["arrivals", "invoices", "previousInvoiceFiles", "inv", "prices", "purchaseTerms", "supplierPrices", "days", "factHookahs", "menuSales", "workSchedule", "shiftLosses"];

const ACCOUNT_FIELDS = ["profile", "queue", "venueId", "venueArchives"];
const CALCULATION_FIELDS = Object.keys(DEFAULTS).filter(key => !ACCOUNT_FIELDS.includes(key));
const records = value => value && typeof value === "object" && !Array.isArray(value);
const rowsOf = rows => Array.isArray(rows) && rows.every(records);

export const lastClosure = (station) => station.periodUndo?.id && station.history?.[0]?.id === station.periodUndo.id
  ? station.periodUndo : null;

// Keep the previous period available if all transfers are reversed. Never
// reopen it on one side while the other venue still owns transferred stock.
export const canReopen = station => !station.transferHead && !!lastClosure(station);

// Retain only the last period's file digests once the first new edit
// releases the detailed undo snapshot. A matching file is a warning, not a ban.
export function rememberInvoiceFiles(id, invoices) {
  const fingerprints = [...new Set(invoices.map(invoice => invoice.fingerprint)
    .filter(value => typeof value === "string" && /^[a-f0-9]{64}$/.test(value)))];
  return fingerprints.length ? { id, fingerprints } : null;
}

export function previousInvoiceMatch(station, rows, file) {
  if (!rows?.length || !file) return null;
  const previous = station.previousInvoiceFiles;
  if (file.fingerprint && previous?.id && station.history?.[0]?.id === previous.id &&
      Array.isArray(previous.fingerprints) && previous.fingerprints.includes(file.fingerprint)) {
    return { previous: true, sameFile: true };
  }
  const before = lastClosure(station)?.before;
  if (!Array.isArray(before?.arrivals) || !Array.isArray(before.invoices)) return null;
  const match = compareInvoiceImport(rows, file, before.invoices, before.arrivals);
  return match?.sameRows || match?.sameFile ? { previous: true, sameFile: match.sameFile } : null;
}

function calculationData(state) {
  const data = Object.fromEntries(CALCULATION_FIELDS.filter(key => Object.hasOwn(state, key)).map(key => [key, state[key]]));
  if (Object.hasOwn(data, "actionLog")) data.actionLog = readActionLog(data.actionLog);
  return data;
}

export function switchVenue(state, id, newName) {
  if (id === state.venueId) return state;
  const savedVenue = state.venueArchives.find(venue => venue.id === id);
  const name = savedVenue?.name ?? newName?.trim();
  if (!name) return state;
  const previous = { id: state.venueId, name: state.profile.venue || "Заведение", data: calculationData(state) };
  return {
    ...DEFAULTS, ...savedVenue?.data,
    profile: { ...state.profile, venue: name }, queue: state.queue, venueId: id,
    venueArchives: [previous, ...state.venueArchives.filter(venue => venue.id !== id)],
  };
}

export function exportCalculations(state) {
  const venueName = typeof state.profile?.venue === "string" ? state.profile.venue.trim() : "";
  const backup = { format: "foodcost-calculations", version: 1, data: expireCountSheets(calculationData(state)), ...(venueName && { venueName }) };
  if (state.venueArchives.length) {
    backup.venues = {
      active: { id: state.venueId, name: state.profile.venue || "Заведение" },
      others: state.venueArchives.map(({ id, name, data }) => ({ id, name, data: expireCountSheets(calculationData({ ...DEFAULTS, ...data })) })),
    };
  }
  return backup;
}

function readVenueData(raw) {
  if (!records(raw) || ![raw.arrivals, raw.bowls, raw.supplies, raw.history, raw.invoices ?? []].every(rowsOf) ||
      !records(raw.inv) || !records(raw.prices)) throw new Error("Invalid calculation data");
  const data = calculationData(raw);
  if (!validTransferJournal(data)) throw new Error("Invalid transfer journal");
  if (!validCountJournal(data)) throw new Error("Invalid count journal");
  if (!records(data.purchaseTerms)) data.purchaseTerms = {};
  data.supplierPrices = collectSupplierPrices(data.supplierPrices, [], []);
  data.supplierConditions = readSupplierConditions(data.supplierConditions);
  const closure = lastClosure(data);
  const before = closure?.before;
  data.periodUndo = records(before) && rowsOf(before.arrivals) && rowsOf(before.invoices) &&
    records(before.inv) && records(before.prices) ? {
      id: closure.id, before: Object.fromEntries(PERIOD_FIELDS.map(field => [field, before[field] ?? DEFAULTS[field]])),
      previousTail: records(closure.previousTail) ? closure.previousTail : null,
    } : null;
  data.mixQuote = rowsOf(data.mixQuote) ? data.mixQuote.filter(part => typeof part.key === "string" &&
    typeof part.label === "string" && typeof part.grams === "string") : [];
  const bowl = readBowl(data.bowlModel);
  const recipe = readBowl(data.mixBowlModel);
  data.bowlModel = acceptsGrams(bowl, data.gramsPerBowl) ? bowl : null;
  const grams = data.mixQuote.reduce((sum, part) => sum + Number(part.grams), 0);
  data.mixBowlModel = acceptsGrams(recipe, r2(grams)) && data.mixQuote.every(part => Number(part.grams) > 0) ? recipe : null;
  data.menuRecipes = readMenuRecipes(data.menuRecipes);
  data.menuSales = readMenuSales(data.menuRecipes, data.menuSales);
  return expireCountSheets(data);
}

export function readCalculations(input) {
  if (input?.format !== "foodcost-calculations" || input.version !== 1) throw new Error("Invalid calculation file");
  const data = readVenueData(input.data);
  const venueName = typeof input.venueName === "string" ? input.venueName.trim() : "";
  if (input.venues === undefined) return { data, venues: null, venueName };
  const ids = new Set();
  const venueRef = (entry) => {
    if (!records(entry) || typeof entry.id !== "string" || !/^[a-z0-9_-]{1,80}$/.test(entry.id) ||
        typeof entry.name !== "string" || !entry.name.trim() || ids.has(entry.id)) throw new Error("Invalid venue");
    ids.add(entry.id);
    return { id: entry.id, name: entry.name };
  };
  if (!records(input.venues) || !Array.isArray(input.venues.others)) throw new Error("Invalid venues");
  const active = venueRef(input.venues.active);
  const others = input.venues.others.map(entry => ({ ...venueRef(entry), data: readVenueData(entry.data) }));
  return { data, venues: { active, others } };
}

// An archive copied under a different venue ID must never attach another
// venue's shift records, including via undo or the archived 25th period.
function separateLosses(data) {
  const undo = data.periodUndo;
  if (!data.shiftLosses && !undo?.before?.shiftLosses && !undo?.previousTail?.losses &&
      !data.history?.some(period => period?.losses)) return data;
  const separate = period => {
    if (!period?.losses) return period;
    const { losses, ...totals } = period;
    return totals;
  };
  return { ...data, shiftLosses: null, history: data.history.map(separate),
    ...(undo && { periodUndo: { ...undo, before: { ...undo.before, shiftLosses: null },
      previousTail: separate(undo.previousTail) } }) };
}

export function restoreCalculations(current, { data, venues, venueName }) {
  const another = (venueName && current.profile?.venue?.trim() !== venueName) ||
    [data.shiftLosses, data.periodUndo?.before?.shiftLosses, data.periodUndo?.previousTail?.losses,
      ...(data.history ?? []).map(period => period?.losses)].some(book => book && book.venue !== current.venueId);
  return {
    ...DEFAULTS, ...(venues ? data : detachedTransferHistory(another ? separateLosses(data) : data)),
    profile: venues ? { ...current.profile, venue: venues.active.name } : current.profile,
    queue: current.queue, venueId: venues?.active.id ?? current.venueId,
    venueArchives: venues?.others ?? current.venueArchives,
  };
}

export function appendVenueCalculations(current, { data, venues, venueName }, idPrefix) {
  const source = venues ? [{ name: venues.active.name, data }, ...venues.others]
    : [{ name: venueName || "Восстановленное заведение", data }];
  const occupiedIds = new Set([current.venueId, ...current.venueArchives.map(venue => venue.id)]);
  const nameKey = value => String(value ?? "").trim().toLocaleLowerCase("ru").replaceAll("ё", "е");
  const occupiedNames = new Set([current.profile?.venue, ...current.venueArchives.map(venue => venue.name)].map(nameKey));
  let serial = 0;
  const added = source.map(venue => {
    const base = venue.name.trim();
    let name = base;
    let copy = 1;
    while (occupiedNames.has(nameKey(name))) {
      name = `${base} · копия${copy === 1 ? "" : ` ${copy}`}`;
      copy++;
    }
    let id;
    do { id = `${idPrefix}_${++serial}`; } while (occupiedIds.has(id));
    occupiedIds.add(id);
    occupiedNames.add(nameKey(name));
    return { id, name, data: detachedTransferHistory(separateLosses(venue.data)) };
  });
  return { ...current, venueArchives: [...added, ...current.venueArchives] };
}

export function venueComparison(state) {
  const venues = [{ id: state.venueId, name: state.profile.venue || "Заведение", data: state }, ...state.venueArchives];
  return venues.map(({ id, name, data }) => {
    const current = { ...DEFAULTS, ...data };
    const shelf = computeShelf(current);
    const cost = computeCost(current, shelf);
    const invalidCost = invalidCostInputs(current, cost).length > 0;
    const completeCost = !invalidCost && !(current.gramSource === "auto" && shelf.hasNegative);
    const hasMenuPrice = !invalidCost && cost.price > 0;
    const preliminary = cost.autoPriceFallback || (current.gramSource === "auto" && shelf.openingPricesMissing > 0);
    let status = "Текущий расчёт";
    if (invalidCost) status = "Проверьте параметры расчёта";
    else if (shelf.hasNegative) status = "Проверьте остатки";
    else if (!current.seenDemo) status = "Параметры примера";
    else if (preliminary) status = "Предварительная цена грамма";
    const closedAt = current.history[0]?.closedAt;
    return {
      id, name, cost: completeCost ? r2(cost.total) : null, menuPrice: hasMenuPrice ? cost.price : null,
      foodCost: completeCost && hasMenuPrice ? r2(cost.fc) : null, margin: completeCost && hasMenuPrice ? r2(cost.margin) : null,
      flavors: shelf.rows.length, counted: shelf.rows.filter(row => row.counted && !row.invalidCount).length,
      lastClosed: typeof closedAt === "string" ? closedAt.slice(0, 10) : "", status,
    };
  });
}

export function venueComparisonCsv(venues) {
  const header = "Заведение;Себестоимость чаши ₽;Цена в меню ₽;Food cost %;Остаётся после себестоимости ₽;Ароматов;Замерено;Последний закрытый период;Состояние расчёта";
  const decimal = value => value === null ? "" : String(value).replace(".", ",");
  const lines = venues.map(venue => [
    invoiceCsvText(venue.name), decimal(venue.cost), decimal(venue.menuPrice), decimal(venue.foodCost), decimal(venue.margin),
    venue.flavors, venue.counted, venue.lastClosed, venue.status,
  ].join(";"));
  return "\uFEFF" + [header, ...lines].join("\n");
}
