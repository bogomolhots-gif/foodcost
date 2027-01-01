import React, { useLayoutEffect, useRef, useState } from "react";
import { readQrImage } from "./qr-image.js";
import { readGuestRecipe } from "./recipe-link.js";
import "./recipe-scan.css";

export default function RecipeScan({onRead}) {
  const photo=useRef(null);
  const request=useRef(0);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState("");
  // MixQuote remounts on venue changes. Manual paste also unmounts the reader.
  useLayoutEffect(()=>()=>{request.current++;},[]);
  async function read(event) {
    const file=event.target.files?.[0];
    event.target.value="";
    if (!file) return;
    const id=++request.current;
    setError("");
    setBusy(true);
    try {
      const recipe=readGuestRecipe(await readQrImage(file));
      if (id!==request.current) return;
      if (recipe) onRead(recipe);
      else setError("QR рецепта не найден. Попросите гостя открыть «Показать мастеру» и снимите один код целиком.");
    } catch {
      if (id===request.current) setError(file.size>15_000_000
        ? "Выберите фото до 15 МБ." : "Не удалось прочитать фото. Попробуйте PNG или JPEG либо вставьте рецепт вручную.");
    } finally {
      if (id===request.current) setBusy(false);
    }
  }
  return <div className="fc-recipe-scan">
    <input type="file" hidden ref={photo} aria-label="Фото QR-кода рецепта" accept="image/*" onChange={read}/>
    <button type="button" disabled={busy} onClick={()=>photo.current.click()}>
      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
        <path d="M3 9V3h6m6 0h6v6M3 15v6h6m6 0h6v-6M7 7h3v3H7zM14 7h3v3h-3zM7 14h3v3H7zM14 13v4h4"/>
      </svg>
      Считать QR гостя
    </button>
    <small role="status">{busy ? "Читаем код…" : "Снимите код или выберите фото. Снимок останется на устройстве."}</small>
    {error && <small role="alert">{error}</small>}
  </div>;
}
