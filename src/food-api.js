import { hasTelegramLaunch } from "./telegram-surface.js";
import { defaultApiOrigin } from "./food-origin.js";

export const apiOrigin = import.meta.env?.VITE_TBF_API_ORIGIN || defaultApiOrigin;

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
  // A signed request cannot leave the configured /food/ namespace. Limit
  // path segments to endpoint names, including before URL normalization.
  if (typeof path !== "string" || !/^[a-z0-9-]+(?:\/[a-z0-9-]+)*(?:\?[^#\\\s]*)?$/u.test(path)) {
    throw new Error("Invalid Food Cost API path");
  }
  const controller = new AbortController();
  const cancel = () => controller.abort();
  if (signal?.aborted) cancel();
  else signal?.addEventListener("abort", cancel, { once: true });
  const timer = setTimeout(() => controller.abort(), 6000);
  const headers = { "X-Telegram-Init-Data": initData };
  const options = { method, headers, credentials: "omit", cache: "no-store", redirect: "error",
    referrerPolicy: "no-referrer", signal: controller.signal };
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
