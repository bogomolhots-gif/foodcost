import { expect, onTestFinished, vi } from "vitest";
import { apiOrigin } from "./food-api.js";
import { PRODUCTION_ORIGIN, RESERVE_ORIGIN, PRIMARY_IP_ORIGIN } from "./tbf-route.js";

const allowed = apiOrigin === PRODUCTION_ORIGIN ? [apiOrigin, RESERVE_ORIGIN, PRIMARY_IP_ORIGIN] : [apiOrigin];
export function foodRequests(path, method) {
  return fetch.mock.calls.filter(([url, options]) =>
    allowed.some(origin => url === origin + path) && (!method || options.method === method));
}

// Keep transport probes separate from the UI's one-shot product responses.
// Still exercise the real route chooser and inspect each probe after the test,
// since an assertion inside fetch could otherwise be caught as a network error.
export function stubFoodFetch(handler) {
  const requests = vi.fn(handler);
  const probes = [];
  vi.stubGlobal("fetch", vi.fn((url, options) => {
    if (url !== PRODUCTION_ORIGIN + "/health" && url !== RESERVE_ORIGIN + "/health" && url !== PRIMARY_IP_ORIGIN + "/health") {
      return requests(url, options);
    }
    probes.push(options);
    return Promise.resolve({ ok: true, status: 200, json: async () => ({ ok: true, db: true, items: 1 }) });
  }));
  onTestFinished(() => {
    for (const options of probes) {
      expect(apiOrigin).toBe(PRODUCTION_ORIGIN);
      expect(options).toMatchObject({ method: "GET", credentials: "omit", redirect: "error", referrerPolicy: "no-referrer" });
      expect(options.headers).toBeUndefined();
      expect(options.body).toBeUndefined();
    }
  });
  return requests;
}
