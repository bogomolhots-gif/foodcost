import { nonnegativeDecimal, receiptFlavor } from "./calc.js";
import { requestFoodApi } from "./food-api.js";

export const bowlCatalogUrl = "https://bogomolhots-gif.github.io/tbf-app/food-bowls.json";
export const bowlShapes = {
  phunnel: "Фанел", turkish: "Турка", killer: "Киллер", egyptian: "Египетская",
  vortex: "Вортекс", alien: "Элиен", classic: "Классическая", hybrid: "Гибрид", other: "Особая",
};

const compactText = (value, limit = 100) => typeof value === "string" && value.trim().length <= limit &&
  !/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/u.test(value) ? value.trim() : "";
const key = (value) => String(value ?? "").normalize("NFKC").toLowerCase().replaceAll("ё", "е")
  .replace(/\s+/gu, " ").trim();

export const gramsText = grams => String(grams).replace(".", ",") + " г";
export const capacityText = model => model.min === model.max ? gramsText(model.min)
  : String(model.min).replace(".", ",") + "–" + gramsText(model.max);

export function readBowl(raw) {
  if (!raw || typeof raw !== "object" || typeof raw.id !== "string" || !/^[a-z0-9-]{1,100}$/u.test(raw.id) ||
      typeof raw.shape !== "string" || !Object.hasOwn(bowlShapes, raw.shape) ||
      ![raw.min, raw.max].every(n => Number.isFinite(n) && Number.isSafeInteger(n * 10)) ||
      raw.min <= 0 || raw.max > 1000 || raw.max < raw.min) return null;
  const brand = compactText(raw.brand);
  const model = compactText(raw.model);
  if (!brand || !model) return null;
  return { id: raw.id, brand, model, shape: raw.shape, min: raw.min, max: raw.max };
}

export function acceptsGrams(model, value) {
  const grams = nonnegativeDecimal(value);
  return !!model && grams >= model.min && grams <= model.max && Number.isSafeInteger(grams * 10);
}

export function initialGrams(model, preferred) {
  if (acceptsGrams(model, preferred)) return nonnegativeDecimal(preferred);
  const step = Number.isInteger(model.min) && Number.isInteger(model.max) ? 1 : .5;
  return Math.min(model.max, model.min + Math.round((model.max - model.min) / (step * 2)) * step);
}

export function readBowls(payload) {
  if (!Array.isArray(payload) || payload.length > 2000) throw new Error("Некорректный каталог чаш");
  const seen = new Set();
  const grouped = new Map();
  const pages = [];
  for (const raw of payload) {
    const item = readBowl(raw);
    if (!item || seen.has(item.id)) continue;
    seen.add(item.id);
    // Present one model per maker before their next variant.
    const n = grouped.get(item.brand) || 0;
    (pages[n] ??= []).push({ ...item, material: compactText(raw.material, 140),
      source: compactText(raw.source, 160), official: raw.official === true });
    grouped.set(item.brand, n + 1);
  }
  if (!seen.size) throw new Error("Пустой каталог чаш");
  return pages.flat();
}

export async function fetchBowls(signal) {
  const controller = new AbortController();
  const cancel = () => controller.abort();
  if (signal?.aborted) cancel();
  else signal?.addEventListener("abort", cancel, { once: true });
  const timer = setTimeout(cancel, 6500);
  try {
    // This is a public static file. Never send the food bot's launch signature.
    const response = await fetch(bowlCatalogUrl, {
      method: "GET", signal: controller.signal, credentials: "omit", redirect: "error", referrerPolicy: "no-referrer",
    });
    if (!response.ok) throw new Error("Каталог чаш недоступен");
    const payload = await response.json();
    if (controller.signal.aborted) throw new DOMException("Запрос отменён", "AbortError");
    const rows = readBowls(payload);
    if (rows.length !== payload.length) throw new Error("Повреждённый каталог чаш");
    return rows;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", cancel);
  }
}

const bowlAliases = {
  oblako: "облако", "cosmo bowl": "космо космобоул космо боул", "upgrade form (upg)": "апг упг апгрейд форм",
  smokelab: "смоуклаб смоклаб смоук лаб", solaris: "солярис соларис", "alpha hookah": "альфа альфахука",
  "japona hookah": "япона джапона", "don bowl": "дон боул", fox: "фокс", kong: "конг",
  darkside: "дарксайд дс", telamon: "теламон", werkbund: "веркбунд", tortuga: "тортуга",
  bonche: "бонч бонче", "st bowls": "ст эс ти", "rs bowls": "рс эр эс",
};
const formAliases = { phunnel: "фанел фанелл фаннел фонел funnel phunell", turkish: "турецкая туркиш",
  killer: "убивашка", alien: "алиен элиен", classic: "классик классика" };
const splitWords = text => key(text).split(/[^\p{L}\d+]+/u).filter(Boolean);

export function findBowls(items, query, shape = "", weight = "") {
  const tokens = splitWords(query).map(token => token === "с" ? "s" : token === "м" ? "m" : token === "л" ? "l" : token);
  return items.filter(model => {
    if (shape && shape !== model.shape) return false;
    if (weight && !acceptsGrams(model, weight)) return false;
    const words = splitWords([model.brand, model.model, model.id, model.material, model.shape, bowlShapes[model.shape],
      bowlAliases[key(model.brand)], formAliases[model.shape]].join(" "));
    const compact = words.join("");
    return tokens.every(token => token.length === 1 ? words.includes(token) : compact.includes(token));
  });
}

export function readFlavorPage(raw, offset) {
  if (raw?.offset !== offset || !Number.isSafeInteger(raw.total) || raw.total < 0 ||
      !Array.isArray(raw.items) || raw.items.length > 12 || raw.items.length > raw.total ||
      (raw.items.length && raw.items.length + offset > raw.total)) throw new Error("Некорректная страница");
  const items = raw.items.map(row => {
    const url = compactText(row?.url, 360);
    const brand = compactText(row?.brand);
    const name = compactText(row?.flavor);
    const line = compactText(row?.line);
    const brandName = compactText(row?.brand_name);
    const catalogUrl = /^https:\/\/htreviews\.org\/tobaccos\/[a-z0-9_-]+\/[a-z0-9_-]+\/[a-z0-9_-]+(?:#htr[1-9][0-9]{0,11})?$/u.test(url) ||
      (brand === "banger" && /^https:\/\/www\.bangertobacco\.com\/menu#tbf-[a-f0-9]{16}$/u.test(url)) ||
      (brand === "jam" && /^https:\/\/jamtobacco\.ru\/jam#tbf-[a-f0-9]{16}$/u.test(url)) ||
      (brand === "brusko" && /^https:\/\/www\.brusko\.ru\/catalog\/hookah#tbf-[a-f0-9]{16}$/u.test(url)) ||
      (brand === "lirra" && /^https:\/\/www\.lirratobacco\.com\/product\.html\?id=[12357][0-9]{2}$/u.test(url)) ||
      (brand === "bonche" && /^https:\/\/bonche\.ru\/(?:core|select|limited|bartender)\/[a-z0-9][a-z0-9-]{0,80}$/u.test(url)) ||
      (brand === "sebero" && /^https:\/\/sebero\.ru\/sebero\/(?:classic|arctic|black|gid)#tbf-[a-f0-9]{16}$/u.test(url)) ||
      (brand === "element" && /^https:\/\/element-tobacco\.ru\/(?:air|water|earth)\/tproduct\/[0-9]{9,12}-[0-9]{12}-[a-z0-9][a-z0-9-]{0,80}$/u.test(url)) ||
      (brand === "chabacco" && /^https:\/\/chabacco\.ru\/product\/chabacco(?:_mix)?#tbf-[a-f0-9]{16}$/u.test(url)) ||
      (brand === "chaba" && /^https:\/\/chabacco\.ru\/product\/chaba#tbf-[a-f0-9]{16}$/u.test(url)) ||
      (brand === "hook-by-chabacco" && /^https:\/\/chabacco\.ru\/hook#tbf-[a-f0-9]{16}$/u.test(url)) ||
      (brand === "jent" && /^https:\/\/sebero\.ru\/jent\/(?:classic|herbal|alcohol)#tbf-[a-f0-9]{16}$/u.test(url));
    if (!name || !brand || (row?.line && !line) || !catalogUrl) {
      throw new Error("Некорректный аромат");
    }
    // Preserve the brand slug in the receipt. This is the identity exported in
    // "Копировать граммы" and the line is needed to price homonyms separately.
    const label = brand[0].toLocaleUpperCase("ru") + brand.slice(1);
    const stored = [label, line].filter(Boolean).join(" · ");
    return { ...receiptFlavor({ brand: stored, name }), line, url, brandName: brandName || label };
  });
  return { items, total: raw.total, offset };
}

export async function searchFlavors(launch, query, offset, signal) {
  if (!launch?.raw || !Number.isSafeInteger(launch.userId) || launch.userId <= 0) throw new Error("Нет авторизации");
  const params = new URLSearchParams({ q: query.trim(), limit: "12", offset: String(offset) });
  const data = await requestFoodApi(launch.raw, "catalog/flavors?" + params, "GET", undefined, signal);
  return readFlavorPage(data, offset);
}

export function shelfMatch(flavor, rows) {
  const exact = rows.find(row => row.key === flavor.key);
  if (exact) return exact;
  const labels = new Set([flavor.brand, [flavor.brandName, flavor.line].filter(Boolean).join(" · ")]);
  const matches = rows.filter(row => row.name === flavor.name && labels.has(row.brand));
  return matches.length === 1 ? matches[0] : null;
}

// Check grouping before stripping spaces, both for new and corrected receipts.
export function readReceiptAmount(input) {
  if (!["number", "string"].includes(typeof input)) return null;
  const text = String(input).trim().replace(/^[,.]/u, "0.");
  if (!/^(?:\d+|\d{1,3}(?:[ \u00a0\u202f]\d{3})+)(?:[,.]\d{0,2})?$/u.test(text)) return null;
  const value = nonnegativeDecimal(text);
  return value > 0 && value * 100 <= Number.MAX_SAFE_INTEGER / 2 ? value : null;
}

// Positive prices and weights in hundredths. The count is a count of whole packs.
// Never turn an invalid number or a zero into a one-pack delivery.
export function receiptTotals({ packG, packPrice, packs }) {
  const count = readReceiptAmount(packs);
  const grams = readReceiptAmount(packG);
  const price = readReceiptAmount(packPrice);
  if (grams === null || price === null || !Number.isSafeInteger(count)) return null;
  const totalG = Math.round(grams * 100) * count;
  const totalRub = Math.round(price * 100) * count;
  // Keep the last cent/centigram representable after converting to display units.
  if (![totalG, totalRub].every(value => Number.isSafeInteger(value) && value <= Number.MAX_SAFE_INTEGER / 2)) return null;
  return { grams: totalG / 100, price: totalRub / 100, packG: grams, count, pricePerG: price / grams };
}

// Allocate tenths by largest remainders. No ingredient may silently disappear.
export function weighRecipe(parts, weight, equally = false) {
  const tenths = nonnegativeDecimal(weight) * 10;
  if (!Array.isArray(parts) || !parts.length || parts.length > tenths || !Number.isSafeInteger(tenths) ||
      tenths > 10000 || new Set(parts.map(p => p.key)).size !== parts.length) return null;
  const units = parts.map(p => equally ? 1 : nonnegativeDecimal(p.grams));
  if (!units.every(x => x > 0 && x <= 10000 && Number(x.toFixed(4)) === x)) return null;
  const integer = units.map(x => Math.round(x * 10000));
  const sum = integer.reduce((a, b) => a + b, 0);
  const shares = integer.map((amount, index) => ({
    index, take: Math.floor(tenths * amount / sum), remainder: (tenths * amount) % sum,
  }));
  const remaining = tenths - shares.reduce((subtotal, share) => subtotal + share.take, 0);
  const priority = [...shares].sort((a, b) => b.remainder - a.remainder || a.index - b.index);
  for (let i = 0; i < remaining; i++) priority[i].take++;
  if (shares.some(s => s.take < 1)) return null;
  return parts.map((part, i) => ({ ...part, grams: String(shares[i].take / 10) }));
}
