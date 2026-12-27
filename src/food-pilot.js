import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { foodLaunchData, requestFoodApi } from "./food-api.js";

export function foodPilotLaunch(telegram) {
  const launch = foodLaunchData(telegram);
  return launch && launch.userId === telegram.initDataUnsafe?.user?.id ? launch : null;
}

function currentLaunch(userId) {
  const launch = foodPilotLaunch(window.Telegram?.WebApp);
  return launch?.userId === userId ? launch : null;
}

function readDelivery(key) {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeDelivery(key, status) {
  try {
    window.localStorage.setItem(key, status);
  } catch { /* Keep the pending event in memory for this session. */ }
}

export function useFirstCost(launch) {
  const userId = launch?.userId;
  const raw = launch?.raw;
  const delivery = useRef(null);
  const sending = useRef(false);

  const deliver = useCallback(async (record = false) => {
    if (!userId || sending.current) return;
    const session = currentLaunch(userId);
    if (!session) return;
    const key = `foodcost:activity:first-cost:v1:${userId}`;
    const saved = readDelivery(key);
    if (delivery.current === "sent" || saved === "sent") return;
    if (record && delivery.current !== "pending" && saved !== "pending") {
      delivery.current = "pending";
      writeDelivery(key, "pending");
    }
    if (delivery.current !== "pending" && saved !== "pending") return;

    sending.current = true;
    try {
      const result = await requestFoodApi(session.raw, "activity/first-cost", "POST");
      if (result?.ok === true) {
        delivery.current = "sent";
        writeDelivery(key, "sent");
      }
    } catch { /* The event stays queued when the API is temporarily unavailable. */ }
    finally {
      sending.current = false;
    }
  }, [userId]);

  useEffect(() => {
    if (!raw) return;
    const retry = () => { void deliver(); };
    const onVisible = () => {
      if (document.visibilityState === "visible") retry();
    };
    retry();
    window.addEventListener("online", retry);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.removeEventListener("online", retry);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [raw, deliver]);

  return () => { void deliver(true); };
}

// A delivery key contains no calculation or profile fields. One storage entry
// per action also lets another tab acknowledge an earlier request safely.
const actionPattern = /^[a-f0-9]{32}$/;
function calculationId() {
  try {
    const crypto = globalThis.crypto;
    if (crypto.randomUUID) return crypto.randomUUID().replaceAll("-", "");
    // Older WebViews can have getRandomValues without randomUUID.
    const bytes = crypto.getRandomValues(new Uint8Array(16));
    bytes[6] = (bytes[6] & 15) | 64;
    bytes[8] = (bytes[8] & 63) | 128;
    return Array.from(bytes, value => value.toString(16).padStart(2, "0")).join("");
  } catch { return null; }
}

export function useCalculationActivity(launch) {
  const userId = launch?.userId;
  const raw = launch?.raw;
  const queue = useMemo(() => ({
    prefix: `foodcost:activity:calculation:v1:${userId}:`, pending: new Set(), sending: new Set(),
    resumed: null,
  }), [userId]);

  const send = useCallback(async action => {
    const session = userId && currentLaunch(userId);
    if (!session || queue.sending.has(action)) return false;
    const started = queue.resumed;
    const post = () => requestFoodApi(session.raw, "activity/calculation", "POST", { action });
    queue.sending.add(action);
    try {
      // A reconnect may precede the rejection of a suspended WebView's fetch.
      // Only this endpoint deduplicates by (user, action), even across days.
      const result = await post().catch(error => {
        if (!queue.resumed || queue.resumed === started || document.hidden ||
            !["TypeError", "NetworkError", "AbortError"].includes(error?.name) ||
            currentLaunch(userId)?.raw !== session.raw) throw error;
        return post();
      });
      if (result?.ok !== true) return false;
      queue.pending.delete(action);
      try { window.localStorage.removeItem(queue.prefix + action); } catch { /* Optional storage. */ }
      return true;
    } catch { return false; }
    finally { queue.sending.delete(action); }
  }, [queue, userId]);

  useEffect(() => {
    if (!raw) return;
    try {
      const storage = window.localStorage;
      for (let i = 0; i < storage.length; i++) {
        const key = storage.key(i);
        if (!key?.startsWith(queue.prefix)) continue;
        const action = key.slice(queue.prefix.length);
        if (actionPattern.test(action) && storage.getItem(key) === "pending") queue.pending.add(action);
      }
    } catch { /* Only in-memory retries on this device. */ }
    let active = true;
    const retry = async event => {
      if (!active || document.hidden || currentLaunch(userId)?.raw !== raw) return;
      if (event) queue.resumed = Symbol();
      for (const action of queue.pending) {
        if (!active || document.hidden || currentLaunch(userId)?.raw !== raw) break;
        if (!queue.sending.has(action) && !(await send(action))) break;
      }
    };
    void retry();
    window.addEventListener("online", retry);
    document.addEventListener("visibilitychange", retry);
    return () => {
      active = false;
      queue.resumed = null;
      window.removeEventListener("online", retry);
      document.removeEventListener("visibilitychange", retry);
    };
  }, [queue, raw, send]);

  return () => {
    if (!userId || !currentLaunch(userId)) return;
    const action = calculationId();
    if (!action || !actionPattern.test(action)) return;
    queue.pending.add(action);
    writeDelivery(queue.prefix + action, "pending");
    void send(action);
  };
}

export function useReportInterest(launch, open) {
  const userId = launch?.userId;
  const raw = launch?.raw;
  const [interested, setInterested] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const running = useRef(false);
  const alive = useRef(false);

  useEffect(() => {
    alive.current = true;
    return () => { alive.current = false; };
  }, []);

  const request = useCallback(async (value) => {
    const session = userId && currentLaunch(userId);
    if (!session || running.current) return;
    const saving = typeof value === "boolean";
    running.current = true;
    setBusy(true);
    setError("");
    try {
      const result = await requestFoodApi(session.raw, "pilot/report-interest",
        saving ? "POST" : "GET", saving ? { interested: value } : undefined);
      if (typeof result?.interested !== "boolean" || (saving && result.interested !== value)) {
        throw new Error("Invalid report interest status");
      }
      if (alive.current && currentLaunch(userId)) setInterested(result.interested);
    } catch {
      if (alive.current && currentLaunch(userId)) setError(saving
        ? "Не удалось сохранить заявку. Попробуйте снова."
        : "Не удалось проверить заявку. Попробуйте снова.");
    } finally {
      running.current = false;
      if (alive.current && currentLaunch(userId)) setBusy(false);
    }
  }, [userId]);

  useEffect(() => {
    if (open && raw) void request();
  }, [open, raw, request]);

  return { signed: !!raw, interested, busy, error, request };
}
