import { inspectStation } from "./station-recovery.js";

export const LEGACY_KEY = "foodcost:station:v3";

const MANIFEST_KEY = "foodcost_station_v4";
const CHUNK_LENGTH = 3500;
const MAX_CHUNKS = 256;
const BATCH_SIZE = 12;
const MAX_ANCESTORS = 32;
const TIMEOUT = 2500;

const parse = (raw) => {
  try {
    const data = JSON.parse(raw);
    return data && typeof data === "object" && !Array.isArray(data) ? data : null;
  } catch {
    return null;
  }
};

function cloudCall(cloud, method, ...args) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("CloudStorage timeout")), TIMEOUT);
    try {
      cloud[method](...args, (error, value) => {
        clearTimeout(timer);
        if (error) reject(new Error(String(error)));
        else resolve(value);
      });
    } catch (error) {
      clearTimeout(timer);
      reject(error);
    }
  });
}

function chunkKeys({ revision, count }) {
  return Array.from({ length: count }, (_, index) => `${MANIFEST_KEY}_${revision}_${index}`);
}

const validRevision = (revision) => typeof revision === "string" && /^[a-z0-9_]{1,64}$/.test(revision);
const validRef = (ref) => validRevision(ref?.revision) &&
  Number.isInteger(ref.count) && ref.count >= 1 && ref.count <= MAX_CHUNKS &&
  (ref.ancestors === undefined || (Array.isArray(ref.ancestors) && ref.ancestors.length <= MAX_ANCESTORS &&
    ref.ancestors.every(revision => revision === null || validRevision(revision))));
const sameRef = (left, right) => !!left && !!right && left.revision === right.revision && left.count === right.count;
const lastWriteOf = ({ ref, previous }) => ({ revision: ref.revision, parent: previous?.revision ?? null });

// A sibling write shares the base but never read this device's published state.
function divergedFromOwnWrite(ref, lastWrite) {
  return lastWrite && ref?.revision !== lastWrite.revision && ref?.ancestors?.includes(lastWrite.parent) &&
    !ref.ancestors.includes(lastWrite.revision);
}

function split(raw) {
  const chunks = [];
  for (let start = 0; start < raw.length;) {
    let end = Math.min(start + CHUNK_LENGTH, raw.length);
    const last = raw.charCodeAt(end - 1);
    if (end < raw.length && last >= 0xd800 && last <= 0xdbff) end -= 1;
    chunks.push(raw.slice(start, end));
    start = end;
  }
  return chunks;
}

function pendingStatus(data) {
  const raw = JSON.stringify(data);
  const exceeds = raw.length > MAX_CHUNKS * CHUNK_LENGTH ||
    (raw.length > MAX_CHUNKS * (CHUNK_LENGTH - 1) && split(raw).length > MAX_CHUNKS);
  return exceeds ? "too-large" : "pending";
}

export function createStationStorage(telegram, storage, isCurrent = () => true) {
  // A restricted WebView can throw on the getter itself, before getItem.
  // Resolve it inside each guarded operation so a later retry can recover.
  const device = () => storage === undefined ? globalThis.localStorage : storage;
  const userId = telegram?.initData ? telegram.initDataUnsafe?.user?.id : null;
  const signed = Number.isSafeInteger(userId) && userId > 0;
  const cloud = signed && telegram.CloudStorage?.getItem && telegram.CloudStorage?.setItem &&
    (!telegram.isVersionAtLeast || telegram.isVersionAtLeast("6.9"))
    ? telegram.CloudStorage : null;
  const deviceKey = signed ? `${LEGACY_KEY}:${userId}` : LEGACY_KEY;
  let draft;
  let readGeneration = 0;
  let deviceSaved = false;
  let previousValue = null;
  let deviceBlocked = false;
  let deviceIssue = null;
  let recovery = null;
  const conflict = () => deviceSaved ? "conflict" : "unsaved-conflict";
  let status = "device";
  let queue = Promise.resolve();

  // Every batch and its callback belong to one launch. This also covers
  // cleanup after a failed write, which must never delete another user's data.
  async function call(...args) {
    if (!isCurrent()) throw new Error("Telegram session changed");
    const result = await cloudCall(cloud, ...args);
    if (!isCurrent()) throw new Error("Telegram session changed");
    return result;
  }

  // Older profiles lack tgId. The signed device key and Telegram CloudStorage
  // are scoped to one account. The shared local key still requires an ID match.
  const sameUser = id => signed && (id === userId || id === String(userId));
  const legacyScoped = data => signed && data?.profile?.consent === true && data.profile.tgId == null;
  const owned = data => signed
    ? data?.profile == null || sameUser(data.profile.tgId) || legacyScoped(data)
    : data?.profile?.tgId == null;

  const readDevice = (key) => {
    try {
      const raw = device()?.getItem(key) ?? null;
      if (key === deviceKey && !recovery && (!deviceBlocked || !draft?.data)) {
        previousValue = raw;
        deviceBlocked = false;
      }
      return parse(raw);
    } catch {
      if (key === deviceKey) deviceBlocked = true;
      return undefined;
    }
  };

  const persist = (record, confirmed = false) => {
    try {
      if (!isCurrent() || !owned(record.data) || (recovery && !confirmed)) return false;
      const target = device();
      // Another tab can change this key even when our last write succeeded.
      if (!target || (target.getItem(deviceKey) ?? null) !== previousValue) {
        deviceIssue = "changed";
        deviceBlocked = true;
        return false;
      }
      const raw = JSON.stringify(signed ? record : record.data);
      if (previousValue !== raw) {
        target.setItem(deviceKey, raw);
        const written = target.getItem(deviceKey) ?? null;
        if (written !== raw) {
          deviceIssue = written === previousValue ? "denied" : "changed";
          deviceBlocked = true;
          return false;
        }
      }
      previousValue = raw;
      deviceBlocked = false;
      deviceIssue = null;
      return true;
    } catch (error) {
      deviceIssue = error?.name === "QuotaExceededError" ? "quota" : "denied";
      deviceBlocked = true;
      return false;
    }
  };

  async function manifest() {
    const raw = await call("getItem", MANIFEST_KEY);
    if (!raw) return null;
    const ref = parse(raw);
    if (!validRef(ref)) throw new Error("Invalid CloudStorage manifest");
    return ref;
  }

  async function readSnapshot(ref) {
    if (!ref) {
      const legacy = await call("getItem", LEGACY_KEY).catch(() => null);
      return parse(legacy);
    }
    const keys = chunkKeys(ref);
    const parts = [];
    for (let index = 0; index < keys.length; index += BATCH_SIZE) {
      const batch = keys.slice(index, index + BATCH_SIZE);
      if (cloud.getItems) {
        const values = await call("getItems", batch);
        parts.push(...batch.map(key => values?.[key]));
      } else {
        parts.push(...await Promise.all(batch.map(key => call("getItem", key))));
      }
    }
    const data = parts.every(part => typeof part === "string" && part.length) && parse(parts.join(""));
    if (!data) throw new Error("Incomplete CloudStorage snapshot");
    return data;
  }

  function accept(record, nextStatus) {
    if (!isCurrent()) return { data: null, status: "unavailable", superseded: true };
    draft = record;
    if (recovery) {
      deviceSaved = false;
      recovery.fromCloud = nextStatus === "cloud" && !!record?.data;
      status = recovery.skipped ? "review" : "protected";
      return { data: record?.data ?? null, status };
    }
    deviceSaved = !!record && persist(record);
    status = deviceIssue === "changed" ? "failed" : nextStatus === "conflict" ? conflict() : nextStatus;
    return { data: record?.data ?? null, status };
  }

  async function load({ useCloud = false, preferDevice = false, shouldApply = () => true } = {}) {
    // A second retry may have already restored or even uploaded a newer
    // snapshot when the first reply arrives. Edits also retire older reads.
    if (!isCurrent() || !shouldApply()) return { data: null, status: "unavailable", superseded: true };
    const atStart = ++readGeneration;
    if (recovery && !useCloud) return { data: draft?.data ?? null, status };
    // A failed attempt to open Telegram's copy must not turn a later read
    // into an implicit rollback of the user's only in-memory edit.
    if (!useCloud && draft?.data && !deviceSaved && (status === "failed" || status === "unsaved-conflict")) {
      return { data: draft.data, status };
    }
    const stored = readDevice(deviceKey);
    const localStatus = stored === undefined ? "local-unavailable" : "device";
    const raw = signed ? stored?.data : stored;
    const empty = signed && raw === null && stored.known === true && stored.dirty === false;
    const checked = owned(raw) && inspectStation(raw);
    if (!recovery && stored !== undefined && previousValue !== null && !empty) {
      if (!checked) recovery = { foreign: !owned(raw) };
      else if (checked.skipped || (signed && typeof stored.dirty !== "boolean")) {
        // A preview never inherits commit metadata from a damaged record.
        recovery = { skipped: checked.skipped ?? { metadata: 1 } };
        if (!useCloud) return accept({ data: checked.data, dirty: signed, base: null, known: false });
      }
    }
    if (!signed) return recovery ? accept(null) : { data: stored ?? null, status: localStatus };

    const legacy = readDevice(LEGACY_KEY);
    const old = sameUser(legacy?.profile?.tgId) && inspectStation(legacy);
    if (!useCloud && !recovery && !checked && old?.skipped) {
      recovery = { skipped: old.skipped };
      return accept({ data: old.data, dirty: true, base: null, known: false });
    }
    const local = checked && !checked.skipped ? stored : old && !old.skipped
      ? { data: old.data, dirty: true, base: null, known: false } : null;

    if (!cloud) return accept(local, local ? "device" : localStatus);
    const cached = () => accept(local, local ? (local.dirty ? pendingStatus(local.data) : "cached") : "unavailable");
    if (preferDevice && !useCloud && local?.data?.profile?.consent && owned(local.data)) return cached();

    const superseded = () => ({ data: draft?.data ?? null, status, superseded: true });
    const stale = () => readGeneration !== atStart || !shouldApply();
    try {
      let ref = await manifest();
      if (stale()) return superseded();
      let data;
      try { data = await readSnapshot(ref); }
      catch (error) {
        if (stale()) return superseded();
        const current = await manifest();
        if (stale()) return superseded();
        if (current?.revision === ref?.revision) throw error;
        ref = current;
        data = await readSnapshot(ref);
      }
      if (stale()) return superseded();
      if (data) {
        const remote = inspectStation(data);
        if (!remote || remote.skipped) throw new Error("Incomplete station data");
      }
      // A confirmed restore can arrive after the remote copy disappeared.
      // Keep the device draft until Telegram returns an actual snapshot.
      if (useCloud && (!data || !owned(data))) return { data: null, status: "unavailable" };
      if (!owned(data)) return cached();
      const base = ref?.revision ?? null;
      const ownCommit = !useCloud && sameRef(local?.pendingCommit?.ref, ref);
      if (ownCommit) removeSnapshot(local.pendingCommit.previous);
      const lastWrite = ownCommit ? lastWriteOf(local.pendingCommit) : local?.lastWrite;
      const diverged = !useCloud && divergedFromOwnWrite(ref, lastWrite);
      // An older WebView could mark a device-only edit as clean. Immutable
      // snapshots with the same revision should match. If they do not, neither
      // copy can win automatically. Drop the untrusted base so a normal sync
      // cannot write over this or any later cloud revision.
      const ambiguous = base && local?.known && local.base === base && local.dirty === false &&
        !local.pendingCommit && local.data.profile?.consent && owned(local.data);
      if (!useCloud && (local?.dirty || diverged || ambiguous) && JSON.stringify(local.data) !== JSON.stringify(data)) {
        if (ambiguous) return accept({ ...local, base: null, dirty: true }, "conflict");
        if (!ownCommit && local.base !== base && (local.known || base)) return accept({ ...local, dirty: true }, "conflict");
        return accept({ ...local, base, known: true, lastWrite, pendingCommit: ownCommit ? null : local.pendingCommit }, pendingStatus(local.data));
      }
      if (data) return accept({ data, base, known: true, dirty: false,
        lastWrite: lastWrite?.revision === base ? lastWrite : undefined }, "cloud");
      if (local && !useCloud) return accept({ ...local, base, known: true, dirty: true }, pendingStatus(local.data));
      return accept({ data: null, base, known: true, dirty: false }, "cloud");
    } catch {
      if (stale()) return superseded();
      if (useCloud) return { data: null, status: "unavailable" };
      return cached();
    }
  }

  function saveLocal(data, { requireDevice = false } = {}) {
    if (!isCurrent() || !owned(data) || (legacyScoped(data) && !legacyScoped(draft?.data))) return "failed";
    // A signed edit is not synced just because this WebView lacks CloudStorage.
    // Keep it pending for a later launch that has the bridge available.
    const next = { data, base: draft?.base ?? null, known: !!draft?.known, dirty: signed,
      pendingCommit: draft?.pendingCommit, lastWrite: draft?.lastWrite };
    // Both sides of a transfer must reach one device record first. A failed
    // attempt cannot enter a pending draft and later be retried in secret.
    if (requireDevice && (recovery || status === "conflict" || status === "unsaved-conflict" ||
        status === "failed" || deviceIssue === "changed" || !persist(next))) return "failed";
    readGeneration++;
    draft = next;
    if (recovery) return status;
    deviceSaved = requireDevice || persist(draft);
    status = deviceSaved ? (cloud ? "pending" : "device") : "failed";
    return status;
  }

  function retryDevice() {
    if (!draft || deviceSaved || !["failed", "unsaved-conflict"].includes(status)) return status;
    if (!persist(draft)) return status;
    deviceSaved = true;
    if (status === "unsaved-conflict") return (status = "conflict");
    return (status = cloud ? pendingStatus(draft.data) : "device");
  }

  function confirmRecovery() {
    if (!recovery?.skipped || !isCurrent() || !draft?.data?.profile?.consent || !owned(draft.data)) return status;
    readGeneration++;
    if (!persist(draft, true)) return (status = "review-failed");
    deviceSaved = true;
    recovery = null;
    return (status = cloud && draft.dirty ? pendingStatus(draft.data) : "device");
  }

  // Only an explicit user choice may replace this tab's in-memory edit.
  function openSaved() {
    if (!isCurrent()) return null;
    try {
      const raw = device().getItem(deviceKey);
      const record = signed ? parse(raw) : { data: parse(raw) };
      const profile = record?.data?.profile;
      if (!profile?.consent || !owned(record.data) || (signed && typeof record.dirty !== "boolean")) return null;
      const checked = inspectStation(record.data);
      if (!checked || checked.skipped) return null;
      readGeneration++;
      previousValue = raw;
      draft = record;
      deviceSaved = true;
      deviceBlocked = false;
      deviceIssue = null;
      recovery = null;
      status = cloud ? (draft.dirty ? pendingStatus(draft.data) : "cached") : "device";
      return { data: draft.data, status };
    } catch { return null; }
  }

  function remove(keys) {
    if (keys.length && cloud.removeItems) void call("removeItems", keys).catch(() => {});
  }

  function removeSnapshot(ref) {
    if (validRef(ref)) remove(chunkKeys(ref));
  }

  function committed(commit, dirty) {
    removeSnapshot(commit.previous);
    draft = { ...draft, base: commit.ref.revision, known: true, dirty, pendingCommit: null, lastWrite: lastWriteOf(commit) };
    deviceSaved = persist(draft);
    return (status = dirty ? (deviceSaved ? pendingStatus(draft.data) : "failed") : "cloud");
  }

  function verifyCommit(commit, record, observed) {
    if (sameRef(commit.ref, observed) || observed?.ancestors?.includes(commit.ref.revision)) {
      return committed(commit, draft.data !== record.data);
    }
    if (observed !== undefined && (observed?.revision ?? null) !== (commit.previous?.revision ?? null)) {
      return (status = conflict());
    }
    return (status = deviceSaved ? pendingStatus(draft.data) : "failed");
  }

  async function syncCurrent() {
    if (recovery) return status;
    if (status === "failed") retryDevice();
    if (deviceIssue === "changed" || !cloud || !draft?.dirty) return status;
    let record = draft;
    let staged = [];
    let pendingCommit;
    try {
      const before = await manifest();
      const base = before?.revision ?? null;
      if (sameRef(record.pendingCommit?.ref, before)) {
        const synced = await readSnapshot(before);
        const changed = JSON.stringify(draft.data) !== JSON.stringify(synced);
        committed(record.pendingCommit, changed);
        if (!changed) return status;
        record = draft;
      }
      if (record.base !== base && (record.known || base)) return (status = conflict());

      const raw = JSON.stringify(record.data);
      const parts = split(raw);
      if (parts.length > MAX_CHUNKS) return (status = deviceSaved ? "too-large" : "failed");
      const revision = `${Date.now().toString(36)}_${Math.random().toString(36).slice(2)}_` +
        Math.random().toString(36).slice(2);
      const ancestors = [base, ...(before?.ancestors ?? [])].slice(0, MAX_ANCESTORS);
      const ref = { revision, count: parts.length, ancestors };
      staged = chunkKeys(ref);
      const set = async (key, value) => {
        if (await call("setItem", key, value) !== true) throw new Error("CloudStorage write failed");
      };
      for (let index = 0; index < staged.length; index += BATCH_SIZE) {
        const writes = await Promise.allSettled(staged.slice(index, index + BATCH_SIZE)
          .map((key, offset) => set(key, parts[index + offset])));
        if (writes.some(write => write.status === "rejected")) throw new Error("CloudStorage snapshot write failed");
      }
      if (((await manifest())?.revision ?? null) !== base) {
        remove(staged);
        return (status = conflict());
      }
      pendingCommit = { ref, previous: before };
      draft = { ...draft, pendingCommit };
      deviceSaved = persist(draft);
      if (deviceIssue === "changed") {
        remove(staged);
        return (status = "failed");
      }
      await set(MANIFEST_KEY, JSON.stringify(ref));
      return verifyCommit(pendingCommit, record, await manifest());
    } catch {
      if (pendingCommit) {
        const observed = await manifest().catch(() => undefined);
        return verifyCommit(pendingCommit, record, observed);
      }
      remove(staged);
      return (status = deviceSaved ? pendingStatus(draft.data) : "failed");
    }
  }

  function sync() {
    queue = queue.then(syncCurrent);
    return queue;
  }

  function clearLegacy() {
    if (!signed || !isCurrent()) return;
    if (sameUser(readDevice(LEGACY_KEY)?.profile?.tgId)) {
      try { device()?.removeItem(LEGACY_KEY); } catch { /* сохранение управляется отдельным ключом */ }
    }
    if (cloud?.removeItems) remove([LEGACY_KEY]);
  }

  return {
    // A read-only probe for an open comparison. Never switch records or
    // advance the expected raw value when another tab edits this station.
    deviceCurrent() {
      try { return isCurrent() && !deviceBlocked && !recovery && (device().getItem(deviceKey) ?? null) === previousValue; }
      catch { return false; }
    },
    get canSync() { return !!cloud && !recovery && deviceIssue !== "changed"; },
    get canReadCloud() { return !!cloud; },
    get recovery() { return recovery; },
    get deviceIssue() { return deviceIssue; },
    load, saveLocal, retryDevice, sync, clearLegacy, confirmRecovery, openSaved,
  };
}
