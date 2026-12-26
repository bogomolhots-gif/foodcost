import { hasTelegramLaunch } from "./telegram-surface.js";

const apiOrigin = "https://tbf-api-karen-djin.waw0.amvera.dev";

export function foodLaunchData(telegram) {
  if (!hasTelegramLaunch(telegram)) return null;
  const raw = telegram.initData;
  try {
    const user = JSON.parse(new URLSearchParams(raw).get("user"));
    if (Number.isSafeInteger(user?.id) && user.id > 0) return { raw, userId: user.id };
  } catch { /* A food session needs a signed Telegram user. */ }
  return null;
}

export async function requestFoodApi(initData, path, method = "GET", body, signal) {
  const controller = new AbortController();
  const cancel = () => controller.abort();
  if (signal?.aborted) cancel();
  else signal?.addEventListener("abort", cancel, { once: true });
  const timer = setTimeout(() => controller.abort(), 6000);
  const headers = { "X-Telegram-Init-Data": initData };
  const options = { method, headers, credentials: "omit", cache: "no-store", redirect: "error", signal: controller.signal };
  if (body !== undefined) {
    headers["Content-Type"] = "application/json";
    options.body = JSON.stringify(body);
  }
  try {
    const response = await fetch(`${apiOrigin}/food/${path}`, options);
    if (!response.ok) throw Object.assign(new Error("Food Cost API is unavailable"), { status: response.status });
    return await response.json();
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", cancel);
  }
}
