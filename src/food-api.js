import { hasTelegramLaunch } from "./telegram-surface.js";
import { defaultApiOrigin } from "./food-origin.js";
import { PRODUCTION_ORIGIN, tbfRoute } from "./tbf-route.js";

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
  const started = Date.now();
  // Only a read-only catalog page can be retried. Never repeat an activity,
  // purchase or reward after an ambiguous response.
  const catalog = apiOrigin === PRODUCTION_ORIGIN && method === "GET" && body === undefined &&
    path.startsWith("catalog/flavors?");
  const request = { initData, path, method, body, signal, sameLaunch, started };
  return send(request, catalog);
}

async function send(request, canRetry) {
  const { initData, path, method, body, signal, sameLaunch, started } = request;
  const remaining = () => 6000 - (Date.now() - started);
  const expired = () => { const ms = remaining(); return ms <= 0 || ms > 6000; };
  if (signal?.aborted || !sameLaunch() || expired()) throw new DOMException("Aborted", "AbortError");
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
  let timer = setTimeout(cancel, remaining());
  // A slow /health can consume the usual retry margin. If WebKit keeps
  // reading a dead socket on a new link, give it a moment to finish, then
  // spend the existing one retry on this read-only catalog page.
  const win = globalThis.window;
  let wake;
  const resumeCatalog = () => {
    if (wake !== undefined) return;
    wake = setTimeout(() => {
      wake = undefined;
      if (!controller.signal.aborted && !signal?.aborted && sameLaunch() && !expired() &&
          remaining() >= 400 && !globalThis.document?.hidden && globalThis.navigator?.onLine !== false) cancel();
    }, 120);
  };
  let origin, response, sentRevision;
  try {
    const choice = route.choose();
    const selected = typeof choice === "string" ? choice : await wait(choice);
    // A suspended WebView may finish /health before running its overdue timer.
    if (expired()) throw new DOMException("Aborted", "AbortError");
    origin = selected;
    sentRevision = route.revision;
    // A superseded search must not send its signed request after the probes finish.
    if (controller.signal.aborted || !sameLaunch()) throw new DOMException("Aborted", "AbortError");
    // Reserve room for one fresh route only when the first handshake was fast.
    // Both attempts, including the body readers, share the same 6 s deadline.
    if (canRetry && remaining() >= 3500) {
      clearTimeout(timer);
      timer = setTimeout(cancel, 2600);
    }
    if (canRetry) win?.addEventListener?.("online", resumeCatalog);
    response = await wait(fetch(`${origin}/food/${path}`, options));
    if (!sameLaunch()) throw new DOMException("Aborted", "AbortError");
    if (!response.ok) throw Object.assign(new Error("Food Cost API is unavailable"), { status: response.status });
    const data = await wait(response.json());
    if (controller.signal.aborted || !sameLaunch() || expired()) throw new DOMException("Aborted", "AbortError");
    return data;
  } catch (error) {
    const disconnected = controller.signal.aborted ||
      ["TypeError", "NetworkError", "AbortError"].includes(error?.name);
    const gateway = [502, 504].includes(response?.status);
    if (origin && !signal?.aborted && sameLaunch() && (!response || (response.ok && disconnected) || gateway)) {
      route.failed(origin, sentRevision);
      if (canRetry && (disconnected || gateway) && remaining() >= 400 && !expired()) {
        return send(request, false);
      }
    }
    throw error;
  } finally {
    if (canRetry) win?.removeEventListener?.("online", resumeCatalog);
    clearTimeout(wake);
    clearTimeout(timer);
    signal?.removeEventListener("abort", cancel);
  }
}
