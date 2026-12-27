import { foodPilotLaunch } from "./food-pilot.js";

// Only the SDK supplies credentials. Launch parameters can veto a different
// session, never select a profile or authorize a request on their own.
function launchContext() {
  const { hash, search } = window.location;
  const params = [new URLSearchParams(hash.slice(1)), new URLSearchParams(search)];
  const data = params.flatMap(values => values.getAll("tgWebAppData"));
  const embedded = window.parent !== window || window.TelegramWebviewProxy ||
    window.webkit?.messageHandlers?.performAction || window.external?.notify ||
    /Telegram/i.test(window.navigator.userAgent);
  const telegram = embedded || params.some(values =>
    ["tgWebAppData", "tgWebAppPlatform", "tgWebAppVersion", "tgWebAppThemeParams"].some(key => values.has(key)));
  return { data, telegram };
}

export function canOpenStation(context = launchContext()) {
  const tg = window.Telegram?.WebApp;
  if (!tg?.initData) {
    return !context.telegram && !tg?.initDataUnsafe?.user && (!tg?.platform || tg.platform === "unknown");
  }
  const session = foodPilotLaunch(tg);
  if (!session) return false;
  const signature = new URLSearchParams(session.raw).get("hash");
  return context.data.every(raw => {
    const expected = new URLSearchParams(raw);
    try {
      return expected.get("hash") === signature && JSON.parse(expected.get("user"))?.id === session.userId;
    } catch { return false; }
  });
}

export function startFoodStation(mount) {
  const context = launchContext();
  const sdk = document.getElementById("food-telegram");
  const splash = document.getElementById("food-start");
  const retry = splash.querySelector("button");
  const notice = message => {
    splash.querySelector("[role=status]").textContent = message;
    retry.hidden = false;
  };
  retry.onclick = () => window.location.reload();

  // An expired timer can offer a retry, but must never start a second,
  // anonymous station while Telegram is still resolving the current account.
  const slow = setTimeout(() => notice("Ждём ответ Telegram. Проверьте соединение."), 4000);
  function finish() {
    clearTimeout(slow);
    sdk.removeEventListener("load", finish);
    sdk.removeEventListener("error", finish);
    window.removeEventListener("load", finish);
    if (!canOpenStation(context)) {
      notice("Не удалось открыть профиль. Повторите попытку или войдите заново через Telegram.");
      return;
    }
    mount();
  }
  sdk.addEventListener("load", finish);
  sdk.addEventListener("error", finish);
  // A fast or cached script can finish before this module runs.
  window.addEventListener("load", finish);
  if (window.Telegram?.WebApp || document.readyState === "complete") finish();
}
