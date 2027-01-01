import { readMenuRecipes } from "./menu.js";
import { validSupplierConditions } from "./supplier-baskets.js";

const object = value => value !== null && typeof value === "object" && !Array.isArray(value);
const scalar = value => typeof value === "string" || typeof value === "number";

// Inspect structure, not the user's math. Empty amounts and partly typed
// decimals must still reach the editor exactly as entered. Never alter raw.
export function inspectStation(raw) {
  if (!object(raw) || !Object.hasOwn(raw, "profile") ||
      (raw.profile !== null && !object(raw.profile))) return null;
  const skipped = {};
  function note(key, count = 1) {
    skipped[key] = (skipped[key] ?? 0) + count;
  }

  function rows(data, key, valid = object) {
    if (!Object.hasOwn(data, key)) return;
    const list = data[key];
    if (!Array.isArray(list)) {
      note(key);
      data[key] = [];
    } else if (!list.every(valid)) {
      data[key] = list.filter(valid);
      note(key, list.length - data[key].length);
    }
  }

  function entries(data, key, valid) {
    if (!Object.hasOwn(data, key)) return;
    const map = data[key];
    if (!object(map)) {
      note(key);
      data[key] = {};
      return;
    }
    const keys = Object.keys(map);
    if (!keys.every(id => valid(map[id], id))) {
      const kept = keys.filter(id => valid(map[id], id));
      note(key, keys.length - kept.length);
      data[key] = Object.fromEntries(kept.map(id => [id, map[id]]));
    }
  }

  function calculations(input) {
    const data = { ...input };
    for (const key of ["invoices", "bowls", "supplies", "history", "supplierPrices"]) rows(data, key);
    rows(data, "arrivals", row => object(row) && typeof row.name === "string" &&
      scalar(row.grams) && scalar(row.price));
    rows(data, "mixQuote", row => object(row) && typeof row.key === "string" &&
      typeof row.label === "string" && scalar(row.grams));
    entries(data, "inv", object);
    // A broken end measurement must not remove a sound opening balance.
    for (const [id, item] of Object.entries(data.inv ?? {})) {
      const damaged = ["start", "end"].filter(key => item[key] != null && !scalar(item[key]));
      if (!damaged.length) continue;
      if (data.inv === input.inv) data.inv = { ...input.inv };
      data.inv[id] = { ...item };
      for (const key of damaged) delete data.inv[id][key];
      note("inv");
    }
    entries(data, "prices", scalar);
    entries(data, "purchaseTerms", object);
    entries(data, "supplierConditions", validSupplierConditions);
    let remaining;
    if (Object.hasOwn(data, "menuRecipes")) {
      const recipes = readMenuRecipes(data.menuRecipes);
      const rejected = Array.isArray(data.menuRecipes) ? data.menuRecipes.length - recipes.length : 1;
      if (rejected) {
        note("menuRecipes", rejected);
        data.menuRecipes = recipes;
        remaining = new Set(recipes.map(recipe => recipe.id));
      }
    }
    entries(data, "menuSales", (quantity, id) => scalar(quantity) && (!remaining || remaining.has(id)));
    return data;
  }

  const data = calculations(raw);
  if (data.profile) {
    for (const key of ["name", "venue", "role"]) {
      if (data.profile[key] != null && typeof data.profile[key] !== "string") {
        data.profile = { ...data.profile, [key]: "" };
        note("profile");
      }
    }
  }
  rows(data, "queue");
  rows(data, "venueArchives", venue => object(venue) && typeof venue.id === "string"
    && typeof venue.name === "string" && object(venue.data));
  if (data.venueArchives?.length) {
    data.venueArchives = data.venueArchives.map(venue => ({ ...venue, data: calculations(venue.data) }));
  }
  return Object.keys(skipped).length ? { data, skipped } : { data: raw };
}
