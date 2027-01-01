import { afterEach, expect, it, vi } from "vitest";
import { PRODUCTION_ORIGIN as main, RESERVE_ORIGIN as backup, PRIMARY_IP_ORIGIN as direct } from "./tbf-route.js";

const signed = "synthetic-webapp";
const path = "pilot/report-interest";
const healthy = () => Response.json({ ok: true, db: true, items: 1 });

async function setup(fetcher) {
  vi.resetModules();
  vi.stubEnv("VITE_TBF_API_ORIGIN", main);
  vi.stubGlobal("window", { Telegram: { WebApp:{ initData:signed } } });
  vi.stubGlobal("fetch", vi.fn(fetcher));
  return (await import("./food-api.js")).requestFoodApi;
}
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

it("drops a pending signed write if a different Telegram session returns before route selection", async () => {
  let finish;
  const request = await setup(async url => url.endsWith("/health")
    ? new Promise(resolve => { finish = resolve; }) : Response.json({ interested: true }));
  const pending = request(signed, path, "POST", { interested:true });
  window.Telegram.WebApp.initData = "next-session";
  finish(healthy());
  await expect(pending).rejects.toMatchObject({ name:"AbortError" });
  expect(fetch.mock.calls.map(([url]) => url)).toEqual([main + "/health"]);
  expect(fetch.mock.calls[0][1].headers).toBeUndefined();
  await request("next-session", path);
  expect(fetch.mock.calls[1][1].headers["X-Telegram-Init-Data"]).toBe("next-session");
});

it("rejects a late body belonging to an earlier account, with no replay or route invalidation", async () => {
  const request = await setup(async url => {
    if (url.endsWith("/health")) return healthy();
    return { status:200, ok:true, json:async () => {
      window.Telegram.WebApp.initData = "next-session";
      return { interested:true };
    } };
  });
  await expect(request(signed, path, "POST", { interested:true })).rejects.toMatchObject({ name:"AbortError" });
  await request("next-session", path);
  expect(fetch.mock.calls.map(([url]) => url)).toEqual([main + "/health", main+"/food/"+path, main+"/food/"+path]);
  expect(fetch.mock.calls.map(([,opts]) => opts.method)).toEqual(["GET","POST","GET"]);
});

it("keeps the working reserve when a late failure arrives from the former connection", async () => {
  let rejectOld;
  const request = await setup(async url => {
    if (url.endsWith("/health")) return healthy();
    if (url.endsWith("old")) return new Promise((_,reject) => { rejectOld=reject; });
    if (url.endsWith("lost")) throw new TypeError("disconnected");
    return Response.json({ok:true});
  });
  await request(signed,"boot");
  const old = request(signed,"old","POST",{value:true});
  await expect(request(signed,"lost")).rejects.toThrow("disconnected");
  await request(signed,"resume");
  rejectOld(new TypeError("disconnected"));
  await expect(old).rejects.toThrow("disconnected");
  await request(signed,"next");
  expect(fetch.mock.calls.map(([url])=>url)).toEqual([main+"/health",main+"/food/boot",
    main+"/food/old",main+"/food/lost",backup+"/health",backup+"/food/resume",backup+"/food/next"]);
  expect(fetch.mock.calls.filter(([,opts])=>opts.method==="POST")).toHaveLength(1);
});

it("does not deliver an expired write if a health reply precedes the suspended timer", async () => {
  const clock = vi.spyOn(Date, "now").mockReturnValue(1000);
  try {
    const request = await setup(async url => {
      if (!url.endsWith("/health")) return Response.json({ interested:true });
      clock.mockReturnValue(3601000);
      return healthy();
    });
    await expect(request(signed, path, "POST", { interested:true })).rejects.toMatchObject({ name:"AbortError" });
    await request(signed, path);
    expect(fetch.mock.calls.map(([url,opts])=>[url,opts.method])).toEqual([
      [main+"/health","GET"],[main+"/food/"+path,"GET"],
    ]);
  } finally {
    clock.mockRestore();
  }
});

it("never resends the old catalog signature after an account switch during recovery", async () => {
  const request = await setup(async url => {
    if (url.startsWith(backup)) window.Telegram.WebApp.initData = "next-session";
    if (url.endsWith("/health")) return healthy();
    throw new TypeError("disconnected");
  });
  const query = "catalog/flavors?q=test";
  await expect(request(signed, query)).rejects.toMatchObject({ name: "AbortError" });
  expect(fetch.mock.calls.map(([url]) => url)).toEqual([main + "/health", main + "/food/" + query, backup + "/health"]);
  expect(fetch.mock.calls[2][1].headers).toBeUndefined();
});

it("shares an anonymous route check across a write and a read after switching networks", async () => {
  const events=new EventTarget();
  let active=main;
  const calls=[];
  vi.resetModules();
  vi.stubEnv("VITE_TBF_API_ORIGIN",main);
  vi.stubGlobal("window",Object.assign(events,{Telegram:{WebApp:{initData:signed}}}));
  vi.stubGlobal("fetch",async (url,opts)=>{
    const {origin,pathname}=new URL(url);
    calls.push([origin,pathname,opts.method,opts.headers?.['X-Telegram-Init-Data']]);
    if (origin!==active) throw new TypeError('old connection');
    return pathname==='/health'?healthy():Response.json({ok:true});
  });
  let action;
  events.addEventListener('online',()=>{action ??= send(signed,path,"POST",{interested:true});});
  const {requestFoodApi:send}=await import("./food-api.js");
  await send(signed,'boot');
  events.dispatchEvent(new Event('focus'));
  await send(signed,'ready');
  events.dispatchEvent(new Event('offline'));
  expect(calls).toHaveLength(3);
  active=backup;
  events.dispatchEvent(new Event('online'));
  events.dispatchEvent(new Event('online'));
  await Promise.all([action,send(signed,'read')]);
  await send(signed,'done');
  expect(calls.slice(0,5)).toEqual([
    [main,'/health','GET',undefined], [main,'/food/boot','GET',signed], [main,'/food/ready','GET',signed],
    [main,'/health','GET',undefined], [backup,'/health','GET',undefined],
  ]);
  expect(calls.slice(5)).toHaveLength(3);
  expect(calls.slice(5).every(row=>row[0]===backup && row[3]===signed)).toBe(true);
  expect(calls.filter(row=>row[2]==='POST')).toEqual([[backup,'/food/'+path,'POST',signed]]);
});

for (const events of [['offline','online'],['online']]) {
  it('uses the new address for a report queued behind a stale health read on '+events.join('+'), async () => {
    const win=Object.assign(new EventTarget(),{Telegram:{WebApp:{initData:signed}}});
    const probes=[], actions=[];
    let finish;
    vi.resetModules();
    vi.stubEnv('VITE_TBF_API_ORIGIN',main);
    vi.stubGlobal('window',win);
    vi.stubGlobal('fetch',async (url,opts)=>{
      const {origin,pathname}=new URL(url);
      if(pathname==='/health'){
        probes.push([origin,opts.signal]);
        if(probes.length===1) return new Promise(resolve=>{finish=()=>resolve(healthy());});
        if(origin!==backup) throw new TypeError('old connection');
        return healthy();
      }
      actions.push([origin,opts.method]);
      return Response.json({ok:true});
    });
    const {requestFoodApi:send}=await import('./food-api.js');
    const read=send(signed,'boot');
    await Promise.resolve();
    for(const event of events) win.dispatchEvent(new Event(event));
    expect(probes).toHaveLength(1);
    const report=send(signed,path,'POST',{interested:true});
    const other=send(signed,'read');
    await Promise.resolve();
    win.dispatchEvent(new Event('online'));
    finish();
    await Promise.all([read,report,other]);
    await send(signed,'last');
    expect(probes[0][1].aborted).toBe(true);
    expect(probes.map(([origin])=>origin)).toEqual([main,main,backup]);
    expect(actions).toHaveLength(4);
    expect(actions.every(([origin])=>origin===backup)).toBe(true);
    expect(actions.filter(([,method])=>method==='POST')).toHaveLength(1);
  });
}

it('checks again for a sole waiting report without replaying it on repeated online events', async () => {
  const calls=[];
  const win=Object.assign(new EventTarget(),{Telegram:{WebApp:{initData:signed}}});
  let finish;
  vi.resetModules();
  vi.stubEnv('VITE_TBF_API_ORIGIN',main);
  vi.stubGlobal('window',win);
  vi.stubGlobal('fetch',async (url,opts)=>{
    calls.push([url,opts.method]);
    if (calls.length===1) return new Promise(resolve=>{finish=()=>resolve(healthy());});
    if (url===main+'/health') throw new TypeError('no connection');
    return url.endsWith('/health')?healthy():Response.json({ok:true});
  });
  const {requestFoodApi:send}=await import('./food-api.js');
  const save=send(signed,path,'POST',{interested:true});
  await Promise.resolve();
  win.dispatchEvent(new Event('offline'));
  win.dispatchEvent(new Event('online'));
  expect(calls).toHaveLength(1);
  finish();
  await expect(save).resolves.toEqual({ok:true});
  expect(calls).toEqual([
    [main+'/health','GET'], [main+'/health','GET'], [backup+'/health','GET'],
    [backup+'/food/'+path,'POST'],
  ]);
});

it.each([direct, backup, main])('verifies the last working direct IP on reconnect before using %s', async winner => {
  vi.useFakeTimers();
  try {
    vi.resetModules();
    vi.stubEnv('VITE_TBF_API_ORIGIN',main);
    const win = Object.assign(new EventTarget(),{Telegram:{WebApp:{initData:signed}}});
    vi.stubGlobal('window',win);
    const probes = [], writes = [];
    let back = false;
    vi.stubGlobal('fetch',async (url,opts)=>{
      const {origin,pathname} = new URL(url);
      if (pathname === '/health') {
        probes.push([origin,Date.now(),opts.credentials,opts.headers,opts.body]);
        if (!back && origin !== direct) throw new TypeError('not reachable');
        if (back && origin !== winner) return new Promise(()=>{});
        return healthy();
      }
      if (opts.method === 'POST') writes.push(origin);
      return Response.json({ok:true});
    });
    const {requestFoodApi:send} = await import('./food-api.js');
    await send(signed,'boot');
    expect(probes.splice(0).map(x=>x[0])).toEqual([main,backup,direct]);
    back = true;
    win.dispatchEvent(new Event('offline'));
    win.dispatchEvent(new Event('online'));
    win.dispatchEvent(new Event('online'));
    expect(probes).toEqual([]);
    const now = Date.now();
    const result = Promise.all([send(signed,path,'POST',{interested:true}),send(signed,'read')]);
    await vi.advanceTimersByTimeAsync(350);
    const order = [direct,backup,main];
    expect(probes).toEqual(order.slice(0,order.indexOf(winner)+1)
      .map((origin,i)=>[origin,now+120*i,'omit',undefined,undefined]));
    await result;
    expect(writes).toEqual([winner]);
    await vi.advanceTimersByTimeAsync(3600);
    expect(probes).toHaveLength(order.indexOf(winner)+1);
  } finally { vi.useRealTimers(); }
});
