import { afterEach, expect, it, vi } from "vitest";
import { PRODUCTION_ORIGIN as main, RESERVE_ORIGIN as backup } from "./tbf-route.js";

const signed = "synthetic-webapp";
const path = "catalog/flavors?q=fruit";
const tick = ms => vi.advanceTimersByTimeAsync(ms);
const event = type => window.dispatchEvent(new Event(type));
const freeze = () => new Promise(() => {});
const ok = data => ({ status: 200, ok: true, json: async () => data });
const healthy = () => ok({ ok: true, db: true, items: 1 });
const requests = () => fetch.mock.calls.filter(([url]) => url.includes("/food/"));

async function setup(fetcher) {
  vi.useFakeTimers();
  vi.resetModules();
  vi.stubEnv("VITE_TBF_API_ORIGIN", main);
  const win = Object.assign(new EventTarget(), { Telegram: { WebApp:{ initData:signed } } });
  vi.stubGlobal("window", win);
  vi.stubGlobal("document", { hidden:false });
  vi.stubGlobal("navigator", { onLine:true });
  vi.stubGlobal("fetch", vi.fn(fetcher));
  return (await import("./food-api.js")).requestFoodApi;
}
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

it.each(["headers","body"])("resumes a single queued write after all three health probes stall on %s", async stage => {
  let available = false;
  const request = await setup(async url => {
    if (!url.endsWith("/health")) return ok({ saved:true });
    if (available && url.startsWith(backup)) return healthy();
    return stage === "headers" ? freeze() : { ...healthy(), json:freeze };
  });
  const result = request(signed,"activity","POST",{ action:"test" }).catch(e => e.name);
  await tick(1450);
  expect(fetch).toHaveBeenCalledTimes(3);
  event("offline");
  available = true;
  event("online");
  await tick(75);
  event("online");
  await tick(250);
  expect(requests().map(([url,o]) => [url,o.method])).toEqual([[backup + "/food/activity","POST"]]);
  expect(await result).toEqual({ saved:true });
  await tick(6000);
  expect(requests()).toHaveLength(1);
  expect(fetch.mock.calls.filter(([url]) => url.endsWith("/health")).every(([,o]) => !o.headers)).toBe(true);
});

it.each(["hidden","offline","late","cancel","account","second loss"])("does not deliver an outdated report on %s", async mode => {
  let ready = false;
  const request = await setup(async url => url.endsWith("/health") ? ready ? healthy() : freeze() : ok({ sent:true }));
  const c = new AbortController();
  const result = request(signed,"activity","POST",{ action:"test" },c.signal).catch(e => e.name);
  await tick(mode === "late" ? 3080 : 1400);
  if (mode === "hidden") document.hidden = true;
  if (mode === "offline") navigator.onLine = false;
  if (mode === "cancel") c.abort();
  if (mode === "account") window.Telegram.WebApp.initData = "other";
  ready = true;
  event("online");
  if (mode === "second loss") event("offline");
  await tick(6100);
  expect(requests()).toHaveLength(0);
  expect(await result).toBe("AbortError");
});

async function slowCatalog(stage, method = "GET", query = path) {
  let fresh = false, finish;
  const c = new AbortController();
  const request = await setup(async url => {
    if (url.endsWith("/health")) {
      if (fresh && url.startsWith(backup)) return healthy();
      if (url.startsWith(main) && !fresh) {
        return new Promise(resolve => setTimeout(() => resolve(healthy()), 2700));
      }
      return freeze();
    }
    if (fresh) return ok({ version:2 });
    const waiting = new Promise(resolve => { finish = () => resolve({ version:1 }); });
    return stage === "body" ? { ...ok(), json:() => waiting } : waiting.then(ok);
  });
  const result = request(signed,query,method,undefined,c.signal).catch(e => e.name);
  await tick(3300);
  expect(requests()).toHaveLength(1);
  fresh = true;
  event("offline");
  event("online");
  return { result, c, finish };
}

it.each(["headers","body"])("rescues a read-only catalog stalled on %s after a late handshake within the shared deadline", async stage => {
  const { result, finish } = await slowCatalog(stage);
  await tick(70);
  event("online");
  expect(requests()).toHaveLength(1);
  await tick(200);
  expect(requests().map(([url]) => url)).toEqual([main + "/food/" + path, backup + "/food/" + path]);
  expect(requests()[0][1].signal.aborted).toBe(true);
  finish();
  expect(await result).toEqual({ version:2 });
  await tick(5000);
  expect(requests()).toHaveLength(2);
});

it.each(["fast finish","cancel","account","hidden","offline","POST","other GET"])("avoids a second signed request for %s", async mode => {
  const { c, result, finish } = await slowCatalog("body",mode === "POST" ? "POST" : "GET",
    mode === "other GET" ? "activity" : path);
  await tick(60);
  if (mode === "fast finish") finish();
  if (mode === "cancel") c.abort();
  if (mode === "account") window.Telegram.WebApp.initData = "next-session";
  if (mode === "hidden") document.hidden = true;
  if (mode === "offline") navigator.onLine = false;
  await tick(4000);
  expect(await result).toEqual(mode === "fast finish" ? { version:1 } : "AbortError");
  expect(requests()).toHaveLength(1);
});

it.each(["headers","body","gateway","catalog"])("retains a verified route when an old %s request ends after reconnect", async stage => {
  let finish;
  const request = await setup(async url => {
    if (url.endsWith("/health")) return healthy();
    if (requests().length > 1) return ok({ current:true });
    const stalled = new Promise((resolve,reject) => {
      finish = () => stage === "gateway"
        ? resolve({ok:false, status:502})
        : reject(new TypeError("disconnected"));
    });
    return stage === "body" ? { ...ok(), json:() => stalled } : stalled;
  });
  const result = (stage === "catalog" ? request(signed, path, "GET")
    : request(signed,"activity","POST",{ action:"test" })).catch(e => e.name);
  await tick(1);
  expect(requests()).toHaveLength(1);
  event("offline");
  event("online");
  expect(await request(signed,path,"GET")).toEqual({current:true});
  expect(requests()).toHaveLength(2);
  if (stage === "catalog") await tick(121);
  else finish();
  expect(await result).toEqual(stage === "catalog" ? {current:true} : stage === "gateway" ? "Error" : "TypeError");
  expect(await request(signed,path,"GET")).toEqual({current:true});
  expect(requests().filter(([,opts]) => opts.method === "POST")).toHaveLength(stage === "catalog" ? 0 : 1);
  expect(fetch.mock.calls.filter(([url]) => url.endsWith("/health")).map(([url])=>url))
    .toEqual([main+"/health",main+"/health"]);
  expect(requests().every(([url]) => url.startsWith(main+"/food/"))).toBe(true);
});
