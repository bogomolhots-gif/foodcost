import { useCallback, useEffect, useRef, useState } from "react";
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
