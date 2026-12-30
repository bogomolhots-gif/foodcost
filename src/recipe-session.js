import { useEffect, useRef, useState } from "react";
import { menuRecipe } from "./menu.js";

// Two independent forms may be open. Never persist pasted text, station
// snapshots, ingredients, profile fields or Telegram launch credentials.
function allowed({ id, name, price }, edit) {
  return (edit ? typeof id === "string" && /^[a-z0-9_-]{1,80}$/u.test(id) : id === null)
    && typeof name === "string" && name.length <= 60 && !/[@\r\n]|https?:\/\/|www\./iu.test(name)
    && name.replace(/\D/g, "").length < 7
    && typeof price === "string" && /^[\d., \u00a0\u202f]{0,16}$/u.test(price)
    && price.replace(/\D/g, "").length < 10;
}

function source(user, station, id) {
  if (!user) return null;
  const { menuRecipes, mixQuote } = station;
  const original = id
    ? Array.isArray(menuRecipes) && menuRecipe(menuRecipes.find(row => row?.id === id))
    : Array.isArray(mixQuote) && mixQuote.length && {
      parts: mixQuote.map(part => [part?.key, part?.label, part?.grams]), price: station.price,
    };
  return original ? JSON.stringify([user, station.venueId, station.profile.createdAt, original]) : null;
}

async function stamp(original, fields) {
  if (!original) return null;
  const bytes = new TextEncoder().encode(JSON.stringify([original, fields.id, fields.name, fields.price]));
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("");
}

export function useRecipeSession(edit, station, user, current) {
  const key = "foodcost:recipe:v1:" + (edit ? "edit" : "new");
  const owner = user && station.profile?.consent && String(station.profile.tgId) === String(user)
    && station.venueId ? user : null;
  const revision = useRef(0);
  const recipe = useRef(null);
  const [offer, setOffer] = useState(null);
  const [resumed, setResumed] = useState(null);

  function clear() {
    revision.current++;
    recipe.current = null;
    setOffer(null);
    setResumed(null);
    if (!owner || !current()) return;
    try { sessionStorage.removeItem(key); } catch { /* Restricted WebView. */ }
  }

  // Read once on entering a venue. Late digests cannot undo a cancel,
  // overwrite a more recent edit or affect another Telegram session.
  useEffect(() => {
    if (!owner) return;
    const request = ++revision.current;
    const active = () => revision.current === request && current();
    (async () => {
      try {
        const raw = sessionStorage.getItem(key);
        if (!raw) return;
        const fields = raw.length <= 640 && JSON.parse(raw);
        const original = fields && allowed(fields, edit) && source(owner, station, fields.id);
        const expected = original && await stamp(original, fields);
        if (!active()) return;
        if (!expected || fields.stamp !== expected) return clear();
        const { id, name, price } = fields;
        recipe.current = id;
        setOffer({ id, name, price, original });
      } catch { if (active()) clear(); }
    })();
    return () => { revision.current++; };
  }, [owner, station.venueId, current, key]);

  const valid = offer && source(owner, station, offer.id) === offer.original;
  useEffect(() => { if (offer && !valid) clear(); }, [offer, valid]);

  async function remember(id, name, price) {
    const request = ++revision.current;
    if (!owner || !current()) return;
    const fields = { id, name, price };
    if (!allowed(fields, edit)) return clear();
    recipe.current = id;
    try {
      const signature = await stamp(source(owner, station, id), fields);
      if (request !== revision.current || !current()) return;
      if (!signature) return clear();
      sessionStorage.setItem(key, JSON.stringify({ ...fields, stamp: signature }));
    } catch { if (request === revision.current) clear(); }
  }

  function restore() {
    if (!valid || !current()) return;
    setResumed(offer);
    setOffer(null);
  }

  function forget(id) {
    if (recipe.current === id) clear();
  }

  return { offer: valid ? offer : null, resumed, remember, clear, restore, forget, version: () => revision.current };
}
