// Both origins terminate at the same TBF API and database. Do not select
// destinations from a URL parameter, storage, a redirect or a server reply.
export const PRODUCTION_ORIGIN = "https://v3340365.hosted-by-vdsina.ru";
export const RESERVE_ORIGIN = "https://89.110.88.164";

// A cold mobile handshake can outlast the first 2.2 s access attempt.
// The next reader shares the probes, within the original login deadline.
export function tbfRoute(primary, { fetcher = (...args) => fetch(...args), waitMs = 120, limitMs = 3200 } = {}) {
  if (primary !== PRODUCTION_ORIGIN) return { choose: () => primary, failed() {} };
  let chosen = "";
  let pending;
  let preferred = primary;
  let recovering = false;
  const other = origin => origin === primary ? RESERVE_ORIGIN : primary;

  function choose() {
    if (chosen) return chosen;
    if (pending) return pending;
    const first = preferred;
    const second = other(first);
    // Only public health checks compete. Never fan out a Telegram session,
    // a selection, a payment or a save. Only the caller sends actual data.
    pending = new Promise(resolve => {
      const control = new AbortController();
      let done = false;
      let startedSecond = false;
      let misses = 0;
      // A broken session request can coexist with a fast /health response.
      // Give its peer a head start on recovery. A hard error starts both immediately.
      const delay = recovering ? Math.max(waitMs, Math.min(750, limitMs / 2)) : waitMs;
      const fallback = setTimeout(startSecond, delay);
      const cutoff = setTimeout(() => finish(""), limitMs);

      function finish(origin) {
        if (done) return;
        done = true;
        clearTimeout(fallback);
        clearTimeout(cutoff);
        control.abort();
        chosen = origin || primary;
        recovering = false;
        // An unverified standby never receives credentials. The original
        // origin can still serve the request if health probes were blocked.
        resolve(chosen);
      }
      function startSecond() {
        if (done || startedSecond) return;
        startedSecond = true;
        void check(second);
      }
      async function check(origin) {
        try {
          const response = await fetcher(origin + "/health", {
            method: "GET", signal: control.signal, redirect: "error", cache: "no-store",
            credentials: "omit", referrerPolicy: "no-referrer",
          });
          if (response.status === 200 && !response.redirected) {
            const info = await response.json();
            if (info?.ok === true && info.db === true && info.items > 0 && !info.staging) {
              finish(origin);
              return;
            }
          }
        } catch { /* No request details go into telemetry or logs. */ }
        if (done) return;
        if (++misses === 2) finish("");
        else startSecond();
      }
      void check(first);
    }).finally(() => { pending = undefined; });
    return pending;
  }

  return {
    choose,
    failed(origin) {
      // Ignore a late failure of an older connection after a successful switch.
      if ((chosen && chosen !== origin) || pending) return;
      preferred = other(origin);
      recovering = true;
      chosen = "";
    },
  };
}
