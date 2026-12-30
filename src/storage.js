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

  const owned = data => !signed || data?.profile?.tgId == null || String(data.profile.tgId) === String(userId);

  const readDevice = (key) => {
    try {
      const raw = device()?.getItem(key) ?? null;
      if (key === deviceKey && (!deviceBlocked || !draft?.data)) {
        previousValue = raw;
        deviceBlocked = false;
      }
      return parse(raw);
    } catch {
      if (key === deviceKey) deviceBlocked = true;
      return undefined;
    }
  };

  const persist = (record) => {
    try {
      if (!isCurrent() || !owned(record.data)) return false;
      const target = device();
      // Never replay over a newer draft saved in another window while writes were blocked.
      if (!target || (deviceBlocked && (target.getItem(deviceKey) ?? null) !== previousValue)) return false;
      const raw = JSON.stringify(signed ? record : record.data);
      target.setItem(deviceKey, raw);
      previousValue = raw;
      deviceBlocked = false;
      return true;
    } catch {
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
    deviceSaved = !!record && persist(record);
    status = nextStatus === "conflict" ? conflict() : nextStatus;
    return { data: record?.data ?? null, status };
  }

  async function load({ useCloud = false, preferDevice = false, shouldApply = () => true } = {}) {
    // A second retry may have already restored or even uploaded a newer
    // snapshot when the first reply arrives. Edits also retire older reads.
    if (!isCurrent() || !shouldApply()) return { data: null, status: "unavailable", superseded: true };
    const atStart = ++readGeneration;
    // A failed attempt to open Telegram's copy must not turn a later read
    // into an implicit rollback of the user's only in-memory edit.
    if (!useCloud && draft?.data && !deviceSaved && (status === "failed" || status === "unsaved-conflict")) {
      return { data: draft.data, status };
    }
    const stored = readDevice(deviceKey);
    const localStatus = stored === undefined ? "local-unavailable" : "device";
    if (!signed) return { data: stored ?? null, status: localStatus };

    const legacy = readDevice(LEGACY_KEY);
    const local = stored?.data && owned(stored.data) ? stored : String(legacy?.profile?.tgId) === String(userId)
      ? { data: legacy, dirty: true, base: null, known: false } : null;

    if (!cloud) return accept(local, local ? "device" : localStatus);
    const cached = () => accept(local, local ? (local.dirty ? pendingStatus(local.data) : "cached") : "unavailable");
    if (preferDevice && !useCloud && local?.data?.profile?.consent &&
      String(local.data.profile.tgId) === String(userId)) return cached();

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
        !local.pendingCommit && local.data.profile?.consent && String(local.data.profile.tgId) === String(userId);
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

  function saveLocal(data) {
    if (!isCurrent() || !owned(data)) return "failed";
    readGeneration++;
    // A signed edit is not synced just because this WebView lacks CloudStorage.
    // Keep it pending for a later launch that has the bridge available.
    draft = { data, base: draft?.base ?? null, known: !!draft?.known, dirty: signed,
      pendingCommit: draft?.pendingCommit, lastWrite: draft?.lastWrite };
    deviceSaved = persist(draft);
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
    if (status === "failed") retryDevice();
    if (!cloud || !draft?.dirty) return status;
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
    if (String(readDevice(LEGACY_KEY)?.profile?.tgId) === String(userId)) {
      try { device()?.removeItem(LEGACY_KEY); } catch { /* сохранение управляется отдельным ключом */ }
    }
    if (cloud?.removeItems) remove([LEGACY_KEY]);
  }

  return { canSync: !!cloud, load, saveLocal, retryDevice, sync, clearLegacy };
}
