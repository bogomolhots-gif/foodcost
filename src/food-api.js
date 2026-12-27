import { hasTelegramLaunch } from "./telegram-surface.js";
import { defaultApiOrigin } from "./food-origin.js";
import { tbfRoute } from "./tbf-route.js";

export const apiOrigin = import.meta.env?.VITE_TBF_API_ORIGIN || defaultApiOrigin;
const route = tbfRoute(apiOrigin);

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
  // Telegram can reuse a suspended WebView with a different account. Never
  // send queued credentials or publish an old response into the new launch.
  const bridge = globalThis.window?.Telegram?.WebApp;
  const sameLaunch = () => {
    const active = globalThis.window?.Telegram?.WebApp;
    return active ? active.initData === initData : !bridge;
  };
  if (signal?.aborted || !sameLaunch()) throw new DOMException("Aborted", "AbortError");
  const controller = new AbortController();
  const headers = { "X-Telegram-Init-Data": initData };
  const options = { method, headers, credentials: "omit", cache: "no-store", redirect: "error",
    referrerPolicy: "no-referrer", signal: controller.signal };
  if (body !== undefined) {
    headers["Content-Type"] = "application/json";
    options.body = JSON.stringify(body);
  }
  // WebKit can leave the body reader pending after abort(). Keep one
  // deadline for route selection, response headers and JSON together.
  let rejectWait;
  const interrupted = new Promise((_, reject) => { rejectWait = reject; });
  const wait = task => Promise.race([task, interrupted]);
  const cancel = () => {
    if (controller.signal.aborted) return;
    rejectWait(new DOMException("Aborted", "AbortError"));
    controller.abort();
  };
  signal?.addEventListener("abort", cancel, { once: true });
  const started = Date.now();
  const timeoutMs = 6000;
  const timer = setTimeout(cancel, timeoutMs);
  let origin, response;
  try {
    const choice = route.choose();
    const selected = typeof choice === "string" ? choice : await wait(choice);
    // A suspended WebView may finish /health before running its overdue timer.
    const elapsed = Date.now() - started;
    if (elapsed < 0 || elapsed >= timeoutMs) throw new DOMException("Aborted", "AbortError");
    origin = selected;
    // A superseded search must not send its signed request after the probes finish.
    if (controller.signal.aborted || !sameLaunch()) throw new DOMException("Aborted", "AbortError");
    response = await wait(fetch(`${origin}/food/${path}`, options));
    if (!sameLaunch()) throw new DOMException("Aborted", "AbortError");
    if (!response.ok) throw Object.assign(new Error("Food Cost API is unavailable"), { status: response.status });
    const data = await wait(response.json());
    if (controller.signal.aborted || !sameLaunch()) throw new DOMException("Aborted", "AbortError");
    return data;
  } catch (error) {
    // A write may already have succeeded. Only reconsider the route for
    // the next request, preserving it on cancellation or malformed JSON.
    const streamLost = response?.ok && (controller.signal.aborted ||
      ["TypeError", "NetworkError", "AbortError"].includes(error?.name));
    if (origin && !signal?.aborted && sameLaunch() && (!response || streamLost || [502, 504].includes(response.status))) {
      route.failed(origin);
    }
    throw error;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", cancel);
  }
}
