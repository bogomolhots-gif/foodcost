// All three origins terminate at the same TBF API on two IPs. Do not select
// destinations from a URL parameter, storage, a redirect or a server reply.
export const PRODUCTION_ORIGIN = "https://v3340365.hosted-by-vdsina.ru";
export const RESERVE_ORIGIN = "https://89.110.88.164";
export const PRIMARY_IP_ORIGIN = "https://212.193.10.108";

// A cold mobile handshake can outlast the first 2.2 s access attempt.
// The next reader shares the probes, within the original login deadline.
export function tbfRoute(primary, { fetcher = (...args) => fetch(...args), waitMs = 120, limitMs = 3200 } = {}) {
  if (primary !== PRODUCTION_ORIGIN) return { choose: () => primary, failed() {} };
  let chosen = "";
  let revision = 0;
  let pending;
  let lastOnline;
  let preferred = primary;
  let recovering = false;
  const other = origin => origin === primary ? RESERVE_ORIGIN : primary;

  // One production route per WebView. Drop the cached address on disconnect
  // before any earlier online handler can send a save on the new network.
  // A return may wake an existing route lookup, never create a new
  // operation, interrupt a write or replay signed data.
  function forgetConnection(event) {
    // Some WebViews report the same return more than once, even in separate
    // tasks. Keep the fresh probe for at most its own timeout. An explicit
    // disconnect always starts a new interval.
    if (event.type === "offline") lastOnline = undefined;
    else {
      const now = Date.now();
      if (!chosen && lastOnline !== undefined && now >= lastOnline && now - lastOnline < limitMs) return;
      lastOnline = now;
    }
    if (pending && (event.type === "offline" || pending.started)) pending.stale = true;
    if (event.type === "online" && pending?.stale) pending.connectionReturned?.();
    revision++;
    if (!chosen) return;
    preferred = chosen;
    chosen = "";
  }
  globalThis.window?.addEventListener?.("offline", forgetConnection, true);
  globalThis.window?.addEventListener?.("online", forgetConnection, true);

  function choose(remaining) {
    if (chosen) return chosen;
    if (pending && !pending.stale) return pending.result;
    const first = preferred;
    // Recheck the previously verified direct IP first after a network
    // change. Keep the reserve second, with DNS one stagger behind it.
    const recheckDirect = first === PRIMARY_IP_ORIGIN;
    const second = recheckDirect ? RESERVE_ORIGIN : other(first);
    const third = recheckDirect ? primary : PRIMARY_IP_ORIGIN;
    // Only public health checks compete. Never fan out a Telegram session,
    // a selection, a payment or a save. Only the caller sends actual data.
    const previous = pending;
    const probe = { started: false, stale: false };
    pending = probe;
    queueMicrotask(() => { probe.started = true; });
    probe.result = new Promise((resolve, reject) => {
      const control = new AbortController();
      let done = false;
      let startedSecond = false;
      let startedThird = false;
      let misses = 0;
      const started = Date.now();
      // A broken session request can coexist with a fast /health response.
      // Give its peer a head start on recovery. A hard error starts both immediately.
      const delay = recovering ? Math.max(waitMs, Math.min(750, limitMs / 2)) : waitMs;
      const fallback = setTimeout(startSecond, delay);
      const thirdTimer = setTimeout(startThird, recheckDirect ? Math.min(1250, 2 * waitMs) : 1250);
      const cutoff = setTimeout(() => finish(""), remaining ?? limitMs);

      // After all three sockets have stalled, no callbacks may remain
      // before cutoff. Wake only the original anonymous route lookup once.
      let resume;
      if (remaining === undefined) {
        probe.connectionReturned = () => {
          clearTimeout(resume);
          resume = setTimeout(() => {
            const elapsed = Date.now() - started;
            if (done || pending !== probe || lastOnline === undefined ||
                globalThis.document?.hidden || globalThis.navigator?.onLine === false ||
                elapsed < 0 || elapsed + waitMs >= limitMs) return;
            finish("");
          }, waitMs);
        };
      }

      // When another caller has already started a fresh check, hand pending
      // callers its result without replaying any signed read or write.
      probe.replace = result => finish("", result);
      function finish(origin, replacement) {
        if (done) return;
        done = true;
        clearTimeout(fallback);
        clearTimeout(thirdTimer);
        clearTimeout(cutoff);
        clearTimeout(resume);
        if (probe.stale) {
          control.abort();
          if (replacement) return resolve(replacement);
          // With only one reader there may be no successor. Restart its
          // anonymous checks once, inside the original connection budget.
          const elapsed = Date.now() - started;
          if (remaining === undefined && lastOnline !== undefined && elapsed >= 0 && elapsed < limitMs &&
              globalThis.navigator?.onLine !== false) {
            pending = undefined;
            return resolve(choose(limitMs - elapsed));
          }
          return reject(new DOMException("Connection changed", "AbortError"));
        }
        control.abort();
        revision++;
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
      function startThird() {
        if (done || startedThird) return;
        startedThird = true;
        void check(third);
      }
      async function check(origin) {
        if (probe.stale) return finish("");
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
        if (++misses === 3) finish("");
        else if (misses === 2) startThird();
        else startSecond();
      }
      void check(first);
    }).finally(() => { if (pending === probe) pending = undefined; });
    previous?.replace(probe.result);
    return probe.result;
  }

  return {
    choose,
    get revision() { return revision; },
    failed(origin, sentRevision = revision) {
      // A reconnect can choose the same hostname again. A timeout on
      // the previous connection must not retire its replacement.
      if (sentRevision !== revision || (chosen && chosen !== origin) || pending) return;
      revision++;
      preferred = other(origin);
      recovering = true;
      chosen = "";
    },
  };
}
