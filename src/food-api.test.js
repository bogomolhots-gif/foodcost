import { afterEach, expect, it, vi } from "vitest";
import { PRODUCTION_ORIGIN as main, RESERVE_ORIGIN as backup, PRIMARY_IP_ORIGIN as ip } from "./tbf-route.js";

const signed = "synthetic-webapp";
const path = "catalog/flavors?q=synthetic";
const healthy = { ok: true, db: true, items: 1 };
const response = (result = { ok: true }, status = 200) =>
  ({ ok: status === 200, status, json: async () => result });
const urls = () => fetch.mock.calls.map(([url]) => url);

async function setup(fetcher, origin = main) {
  vi.resetModules();
  vi.stubEnv("VITE_TBF_API_ORIGIN", origin);
  vi.stubGlobal("fetch", vi.fn(fetcher));
  return (await import("./food-api.js")).requestFoodApi;
}

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

it("probes only public health URLs once and signs concurrent requests only on the winner", async () => {
  vi.useFakeTimers();
  const request = await setup(async url => {
    if (url === main + "/health") return new Promise(() => {});
    return response(url.endsWith("/health") ? healthy : { ok: true });
  });
  const action = "0".repeat(32);
  const completed = Promise.all([
    request(signed, "activity/calculation", "POST", { action }),
    request(signed, path),
  ]);
  expect(urls()).toEqual([main + "/health"]);
  await vi.advanceTimersByTimeAsync(300);
  await completed;
  expect(urls()).toEqual([main + "/health", backup + "/health", backup + "/food/activity/calculation", backup + "/food/" + path]);
  for (const [, options] of fetch.mock.calls.slice(0, 2)) {
    expect(options).toMatchObject({ method: "GET", credentials: "omit", redirect: "error", referrerPolicy: "no-referrer" });
    expect(options.headers).toBeUndefined();
    expect(options.body).toBeUndefined();
  }
  expect(fetch.mock.calls[2][1]).toMatchObject({
    method: "POST", body: JSON.stringify({ action }), redirect: "error", credentials: "omit",
    headers: { "X-Telegram-Init-Data": signed },
  });
  expect(fetch.mock.calls[3][1].headers["X-Telegram-Init-Data"]).toBe(signed);
});

it("does not replay a failed POST and selects another healthy path only on the next operation", async () => {
  const request = await setup(async url => {
    if (url.endsWith("/health")) return response(healthy);
    if (url.startsWith(main)) throw new TypeError("disconnected");
    return response();
  });
  await expect(request(signed, "pilot/report-interest", "POST", { interested: true })).rejects.toThrow("disconnected");
  expect(urls()).toEqual([main + "/health", main + "/food/pilot/report-interest"]);
  await request(signed, path);
  expect(urls().slice(2)).toEqual([backup + "/health", backup + "/food/" + path]);
});

it("keeps the active route on HTTP errors, invalid JSON and user cancellation", async () => {
  const request = await setup(async (url, options) => {
    if (url.endsWith("/health")) return response(healthy);
    if (url.endsWith("forbidden")) return response({}, 403);
    if (url.endsWith("invalid")) return { ok: true, json: async () => { throw new SyntaxError("bad JSON"); } };
    if (url.endsWith("cancel")) return new Promise((_, reject) => {
      options.signal.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError")));
    });
    return response();
  });
  await expect(request(signed, "forbidden")).rejects.toMatchObject({ status: 403 });
  await expect(request(signed, "invalid")).rejects.toThrow("bad JSON");
  const controller = new AbortController();
  const cancel = request(signed, "cancel", "GET", undefined, controller.signal);
  controller.abort();
  await expect(cancel).rejects.toMatchObject({ name: "AbortError" });
  await request(signed, path);
  expect(urls()).toEqual([main + "/health", main + "/food/forbidden", main + "/food/invalid", main + "/food/cancel", main + "/food/" + path]);
});

it("clears the route after the internal request timeout without replaying the operation", async () => {
  vi.useFakeTimers();
  const request = await setup(async (url, options) => {
    if (url.endsWith("/health")) return response(healthy);
    if (url.startsWith(main)) return new Promise((_, reject) => {
      options.signal.addEventListener("abort", () => reject(new DOMException("Timed out", "AbortError")));
    });
    return response();
  });
  const timeout = expect(request(signed, "activity", "POST")).rejects.toMatchObject({ name: "AbortError" });
  await vi.advanceTimersByTimeAsync(6000);
  await timeout;
  expect(urls()).toEqual([main + "/health", main + "/food/activity"]);
  await request(signed, path);
  expect(urls().slice(2)).toEqual([backup + "/health", backup + "/food/" + path]);
});

it.each([502, 504])("rechecks the route after HTTP %i without replaying a write", async status => {
  const request = await setup(async url => {
    if (url.endsWith("/health")) return response(healthy);
    return url.startsWith(main) ? response({}, status) : response();
  });
  await expect(request(signed, "activity", "POST")).rejects.toMatchObject({ status });
  expect(urls()).toEqual([main + "/health", main + "/food/activity"]);
  await request(signed, path);
  expect(urls().slice(2)).toEqual([backup + "/health", backup + "/food/" + path]);
});

it.each(["headers", "body"])("bounds stalled %s even when the WebView ignores abort", async stage => {
  vi.useFakeTimers();
  const stall = vi.fn(() => new Promise(() => {}));
  const request = await setup(async url => {
    if (url.endsWith("/health")) return response(healthy);
    if (!url.startsWith(main)) return response();
    if (stage === "headers") return stall();
    await new Promise(resolve => setTimeout(resolve, 750));
    return { ok: true, status: 200, json: stall };
  });
  const settled = vi.fn();
  const write = request(signed, "activity", "POST").then(settled, settled);
  await vi.advanceTimersByTimeAsync(5999);
  expect(stall).toHaveBeenCalledOnce();
  expect(settled).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(1);
  expect(settled).toHaveBeenCalledWith(expect.objectContaining({ name: "AbortError" }));
  await write;
  expect(urls()).toEqual([main + "/health", main + "/food/activity"]);
  await request(signed, path);
  expect(urls().slice(2)).toEqual([backup + "/health", backup + "/food/" + path]);
});

it("preserves the route when the user cancels a stalled HTTP 200 body", async () => {
  vi.useFakeTimers();
  const json = vi.fn(() => new Promise(() => {}));
  const request = await setup(async url => {
    if (url.endsWith("/health")) return response(healthy);
    return url.endsWith("slow") ? { ok: true, status: 200, json } : response();
  });
  const controller = new AbortController();
  const settled = vi.fn();
  const pending = request(signed, "slow", "GET", undefined, controller.signal).then(settled, settled);
  await vi.advanceTimersByTimeAsync(1);
  expect(json).toHaveBeenCalledOnce();
  controller.abort();
  await vi.advanceTimersByTimeAsync(1);
  expect(settled).toHaveBeenCalledWith(expect.objectContaining({ name: "AbortError" }));
  await pending;
  await request(signed, path);
  expect(urls()).toEqual([main + "/health", main + "/food/slow", main + "/food/" + path]);
});

it("rechecks the route after a body stream disconnects", async () => {
  const request = await setup(async url => {
    if (url.endsWith("/health")) return response(healthy);
    if (url.endsWith("broken")) return { ...response(), json: async () => { throw new TypeError("disconnected"); } };
    return response();
  });
  await expect(request(signed, "broken")).rejects.toThrow("disconnected");
  await request(signed, path);
  expect(urls()).toEqual([main + "/health", main + "/food/broken", backup + "/health", backup + "/food/" + path]);
});

it("drops a cancelled query before the shared route resolves", async () => {
  let finish;
  const request = await setup(async url => url.endsWith("/health")
    ? new Promise(resolve => { finish = resolve; }) : response());
  const controller = new AbortController();
  const pending = request(signed, path, "GET", undefined, controller.signal);
  const current = request(signed, "activity", "POST");
  controller.abort();
  finish(response(healthy));
  await expect(pending).rejects.toMatchObject({ name: "AbortError" });
  await current;
  expect(urls()).toEqual([main + "/health", main + "/food/activity"]);
});

it("never sends credentials to a standby whose health was not confirmed", async () => {
  const request = await setup(async url => {
    if (url === main + "/health") throw new TypeError("offline");
    if (url === backup + "/health") return response({ ...healthy, staging: true });
    return response();
  });
  await request(signed, path);
  expect(urls()).toEqual([main + "/health", backup + "/health", ip + "/health", main + "/food/" + path]);
});

it("leaves all other configured origins untouched without a health check", async () => {
  const origin = "https://qa.example.org";
  const request = await setup(async () => response(), origin);
  const promise = request(signed, path);
  expect(urls()).toEqual([origin + "/food/" + path]);
  await promise;
});

it.each(["disconnect", "headers", "body", 502, 504])("recovers a catalog read after %s without another tap", async kind => {
  vi.useFakeTimers();
  const stall = () => new Promise(() => {});
  const request = await setup(async url => {
    if (url.endsWith("/health")) return response(healthy);
    if (url.startsWith(backup)) return response({ items: ["pear"] });
    if (kind === "headers") return stall();
    if (kind === "body") return { ...response(), json: stall };
    if (kind === "disconnect") throw new TypeError("disconnected");
    return response({}, kind);
  });
  const result = expect(request(signed, path)).resolves.toEqual({ items: ["pear"] });
  await vi.advanceTimersByTimeAsync(3500);
  await result;
  expect(urls()).toEqual([main + "/health", main + "/food/" + path, backup + "/health", backup + "/food/" + path]);
  expect(fetch.mock.calls[2][1].headers).toBeUndefined();
  expect(fetch.mock.calls[3][1].headers["X-Telegram-Init-Data"]).toBe(signed);
  expect(fetch.mock.calls.every(([, options]) => options.method === "GET")).toBe(true);
});

it.each([400, 401, 403, 429, 503])("does not repeat a catalog query after HTTP %i", async status => {
  const request = await setup(async url => url.endsWith("/health") ? response(healthy) : response({}, status));
  await expect(request(signed, path)).rejects.toMatchObject({ status });
  expect(urls()).toEqual([main + "/health", main + "/food/" + path]);
});

it("keeps the original 6s limit even when both catalog responses stall after their headers", async () => {
  vi.useFakeTimers();
  const request = await setup(async url => url.endsWith("/health") ? response(healthy) :
    { ...response(), json: () => new Promise(() => {}) });
  const rejected = vi.fn();
  const result = request(signed, path).catch(rejected);
  await vi.advanceTimersByTimeAsync(5999);
  expect(rejected).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(1);
  await result;
  expect(rejected).toHaveBeenCalledWith(expect.objectContaining({ name: "AbortError" }));
  expect(urls()).toEqual([main + "/health", main + "/food/" + path, backup + "/health", backup + "/food/" + path]);
  expect(fetch.mock.calls[1][1].signal.aborted).toBe(true);
  expect(fetch.mock.calls[3][1].signal.aborted).toBe(true);
});

it("drops a superseded catalog query while the reserve is being checked", async () => {
  const controller = new AbortController();
  const request = await setup(async url => {
    if (url.startsWith(backup)) controller.abort();
    if (url.endsWith("/health")) return response(healthy);
    throw new TypeError("disconnected");
  });
  await expect(request(signed, path, "GET", undefined, controller.signal)).rejects.toMatchObject({ name: "AbortError" });
  expect(urls()).toEqual([main + "/health", main + "/food/" + path, backup + "/health"]);
});

it("sends a calculation only once after the primary IP wins a delayed probe", async () => {
  vi.useFakeTimers();
  const request = await setup(async url => {
    if (url === ip + "/health") return response(healthy);
    if (url.endsWith("/health")) return new Promise(() => {});
    return response();
  });
  const action = "0".repeat(32);
  const saving = request(signed, "activity/calculation", "POST", { action });
  await vi.advanceTimersByTimeAsync(1249);
  expect(urls()).toEqual([main + "/health", backup + "/health"]);
  await vi.advanceTimersByTimeAsync(1);
  await saving;
  expect(urls()).toEqual([main + "/health", backup + "/health", ip + "/health", ip + "/food/activity/calculation"]);
  for (const [, options] of fetch.mock.calls.slice(0, 3)) {
    expect(options.headers).toBeUndefined();
    expect(options.body).toBeUndefined();
    expect(options.credentials).toBe("omit");
  }
  expect(fetch.mock.calls[3][1]).toMatchObject({
    method: "POST", headers: { "X-Telegram-Init-Data": signed }, body: JSON.stringify({ action })
  });
});
