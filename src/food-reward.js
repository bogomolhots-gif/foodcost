import { useEffect, useRef, useState } from "react";
import { loadAdsgram } from "./adsgram.js";
import { hasTelegramLaunch } from "./telegram-surface.js";

const apiOrigin = "https://tbf-api-karen-djin.waw0.amvera.tech";
const statuses = new Set(["unavailable", "ready", "pending", "confirmed", "expired"]);
const adBlockId = /^[1-9]\d*$/u;
const validAttemptId = /^[A-Za-z0-9_-]{32}$/u;
const pause = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds));
const future = value => Date.parse(value) > Date.now();
const hasAd = info => info?.available === true && typeof info.blockId === "string" && adBlockId.test(info.blockId);
const currentAttempt = (info, attemptId) => info?.status === "pending" && info.attemptId === attemptId && future(info.expiresAt);
const canReserve = info => hasAd(info) && (info.status === "ready" ||
  (info.status === "expired" && (!info.retryAt || Date.parse(info.retryAt) <= Date.now())));

function foodLaunchData(telegram) {
  if (!hasTelegramLaunch(telegram)) return null;
  const raw = telegram.initData;
  try {
    const user = JSON.parse(new URLSearchParams(raw).get("user"));
    if (Number.isSafeInteger(user?.id) && user.id > 0) return { raw, userId: user.id };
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
  const launch = foodLaunchData(telegram);
  if (launch) void request(launch.raw, "activity", "POST").catch(() => {});
}

function randomAttempt() {
  const bytes = crypto.getRandomValues(new Uint8Array(24));
  return btoa(String.fromCharCode(...bytes)).replaceAll("+", "-").replaceAll("/", "_");
}

function readCompletion(key) {
  if (!key) return null;
  try {
    const saved = JSON.parse(window.localStorage.getItem(key));
    if (typeof saved?.attemptId === "string" && validAttemptId.test(saved.attemptId) &&
      typeof saved.expiresAt === "string") return saved;
  } catch { /* A recovered completion is optional. */ }
  return null;
}

function writeCompletion(key, completion) {
  if (!key) return;
  try {
    if (completion) window.localStorage.setItem(key, JSON.stringify(completion));
    else window.localStorage.removeItem(key);
  } catch { /* The current WebView can still retry. */ }
}

export function useFoodReward(telegram) {
  const launch = foodLaunchData(telegram);
  const initData = launch?.raw;
  const completionKey = launch ? `foodcost:reward:finish:v1:${launch.userId}` : null;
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
    const timer = setTimeout(() => {
      refreshClock(value => value + 1);
      setNotice("");
    }, remaining + 1);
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

  async function sendReceipt(action, attemptId) {
    try {
      return await readStatus(action, attemptId);
    } catch {
      await pause(350);
      return alive.current ? readStatus(action, attemptId) : null;
    }
  }

  function clearCompletion(attemptId) {
    const memo = completedView.current;
    if (memo?.key === completionKey && memo.receipt.attemptId === attemptId) completedView.current = null;
    if (readCompletion(completionKey)?.attemptId === attemptId) writeCompletion(completionKey, null);
  }

  async function reportCompletion(attemptId) {
    let confirmation = await sendReceipt("finish", attemptId);
    if (confirmation?.browserDone === true || confirmation?.status === "confirmed" || confirmation?.status === "expired") {
      clearCompletion(attemptId);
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
      if (!alive.current) return;
      const memo = completedView.current;
      const receipt = memo?.key === completionKey ? memo.receipt : readCompletion(completionKey);
      if (!receipt) return;
      if (future(receipt.expiresAt) && currentAttempt(latest, receipt.attemptId) && latest.browserDone === false) {
        await reportCompletion(receipt.attemptId);
      } else if (latest.status !== "unavailable" || !future(receipt.expiresAt)) {
        clearCompletion(receipt.attemptId);
      }
    });
  }

  function watch() {
    if (!canReserve(info)) return;
    return run(async () => {
      // Keep the reservation window available if the SDK script cannot load.
      let sdk;
      try { sdk = await loadAdsgram(); }
      catch {
        if (alive.current) setNotice("Реклама сейчас недоступна.");
        return;
      }
      if (!alive.current) return;
      const attemptId = randomAttempt();
      const reserved = await sendReceipt("start", attemptId);
      if (!currentAttempt(reserved, attemptId) || !hasAd(reserved) || reserved.browserDone !== false || !alive.current) return;

      let result;
      try {
        result = await sdk.init({ blockId: reserved.blockId }).show();
      } catch (failure) {
        if (alive.current) setNotice(failure?.error === false ? "Просмотр прерван." : "Реклама сейчас недоступна.");
        return;
      }
      if (!alive.current) return;
      if (result?.done !== true || result.error) {
        setNotice(result?.error ? "Реклама сейчас недоступна." : "Просмотр прерван.");
        return;
      }
      // Keep only enough to redeliver the browser signal after a restart.
      const receipt = { attemptId, expiresAt: reserved.expiresAt };
      completedView.current = { key: completionKey, receipt };
      writeCompletion(completionKey, receipt);
      await reportCompletion(attemptId);
    });
  }

  const unlocked = info?.status === "confirmed" && future(info.passUntil);
  const canWatch = canReserve(info);
  return { signed: !!initData, info, busy, notice, unlocked, canWatch, refresh, watch };
}
