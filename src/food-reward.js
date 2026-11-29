import { useEffect, useRef, useState } from "react";
import { openAdsgram } from "./adsgram.js";
import { hasTelegramLaunch } from "./telegram-surface.js";

const apiOrigin = "https://tbf-api-karen-djin.waw0.amvera.tech";
const statuses = new Set(["unavailable", "ready", "pending", "confirmed", "expired"]);
const adBlockId = /^[1-9]\d*$/u;
const pause = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds));
const future = value => Date.parse(value) > Date.now();
const hasAd = info => info?.available === true && typeof info.blockId === "string" && adBlockId.test(info.blockId);
const currentAttempt = (info, attemptId) => info.status === "pending" && info.attemptId === attemptId && future(info.expiresAt);

function foodLaunchData(telegram) {
  if (!hasTelegramLaunch(telegram)) return null;
  const raw = telegram.initData;
  try {
    const user = JSON.parse(new URLSearchParams(raw).get("user"));
    if (Number.isSafeInteger(user?.id) && user.id > 0) return raw;
  } catch { /* A food session needs a signed Telegram user. */ }
  return null;
}

async function request(initData, path, method = "GET", attemptId) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 6000);
  const headers = { "X-Telegram-Init-Data": initData };
  const options = { method, headers, credentials: "omit", cache: "no-store", redirect: "error", signal: controller.signal };
  if (attemptId) {
    headers["Content-Type"] = "application/json";
    options.body = JSON.stringify({ attemptId });
  }
  try {
    const response = await fetch(`${apiOrigin}/food/${path}`, options);
    if (!response.ok) throw new Error("Food Cost API is unavailable");
    return await response.json();
  } finally {
    clearTimeout(timer);
  }
}

export function recordFoodActivity(telegram) {
  const initData = foodLaunchData(telegram);
  if (initData) void request(initData, "activity", "POST").catch(() => {});
}

function randomAttempt() {
  const bytes = crypto.getRandomValues(new Uint8Array(24));
  return btoa(String.fromCharCode(...bytes)).replaceAll("+", "-").replaceAll("/", "_");
}

export function useFoodReward(telegram) {
  const initData = foodLaunchData(telegram);
  const [info, setInfo] = useState(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [, refreshClock] = useState(0);
  const running = useRef(false);
  const alive = useRef(true);
  const completedView = useRef(null);

  useEffect(() => {
    alive.current = true;
    return () => { alive.current = false; };
  }, []);

  const trialDeadline = info?.status === "pending" ? info.expiresAt : info?.retryAt;
  const deadline = Date.parse(info?.status === "confirmed" ? info.passUntil : trialDeadline);
  useEffect(() => {
    const remaining = deadline - Date.now();
    if (!(remaining > 0)) return;
    const timer = setTimeout(() => refreshClock(value => value + 1), remaining + 1);
    return () => clearTimeout(timer);
  }, [deadline]);

  async function readStatus(action = "status", attemptId) {
    const result = await request(initData, `adsgram/${action}`, action === "status" ? "GET" : "POST", attemptId);
    if (!statuses.has(result?.status)) throw new Error("Invalid reward status");
    if (alive.current) setInfo(result);
    return result;
  }

  async function run(action) {
    if (!initData || running.current) return;
    running.current = true;
    setBusy(true);
    setNotice("");
    try {
      await action();
    } catch {
      if (alive.current) setNotice("Не удалось проверить доступ. Попробуйте снова.");
    } finally {
      running.current = false;
      if (alive.current) setBusy(false);
    }
  }

  async function reportCompletion(attemptId) {
    let confirmation;
    try {
      confirmation = await readStatus("finish", attemptId);
    } catch {
      await pause(350);
      if (!alive.current) return;
      confirmation = await readStatus("finish", attemptId);
    }
    for (const wait of [450, 1100, 2000]) {
      if (!currentAttempt(confirmation, attemptId)) return;
      await pause(wait);
      if (!alive.current) return;
      try { confirmation = await readStatus(); } catch { /* Check again within the same polling window. */ }
    }
    if (currentAttempt(confirmation, attemptId) && alive.current) {
      setNotice("Просмотр завершён. Подтверждение ещё в пути.");
    }
  }

  function refresh() {
    return run(async () => {
      const latest = await readStatus();
      const attemptId = completedView.current;
      if (attemptId && currentAttempt(latest, attemptId) && !latest.browserDone) await reportCompletion(attemptId);
    });
  }

  function watch() {
    if (info?.status !== "ready" || !hasAd(info)) return;
    return run(async () => {
      const attemptId = randomAttempt();
      const reserved = await readStatus("start", attemptId);
      if (!currentAttempt(reserved, attemptId) || !hasAd(reserved) || reserved.browserDone !== false || !alive.current) return;

      let result;
      try {
        const controller = await openAdsgram(reserved.blockId);
        if (!alive.current || !future(reserved.expiresAt)) return;
        result = await controller.show();
      } catch (failure) {
        if (alive.current) setNotice(failure?.error === false ? "Просмотр прерван." : "Реклама сейчас недоступна.");
        return;
      }
      if (!alive.current) return;
      if (result?.done !== true || result.error) {
        setNotice(result?.error ? "Реклама сейчас недоступна." : "Просмотр прерван.");
        return;
      }
      completedView.current = attemptId;
      await reportCompletion(attemptId);
    });
  }

  const unlocked = info?.status === "confirmed" && future(info.passUntil);
  const canWatch = info?.status === "ready" && hasAd(info);
  return { signed: !!initData, info, busy, notice, unlocked, canWatch, refresh, watch };
}
