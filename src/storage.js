export const LEGACY_KEY = "foodcost:station:v3";

const MANIFEST_KEY = "foodcost_station_v4";
const CHUNK_LENGTH = 3500;
const MAX_CHUNKS = 256;
const BATCH_SIZE = 12;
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

export function createStationStorage(telegram, storage = globalThis.localStorage) {
  const userId = telegram?.initData ? telegram.initDataUnsafe?.user?.id : null;
  const signed = Number.isSafeInteger(userId) && userId > 0;
  const cloud = signed && telegram.CloudStorage?.getItem && telegram.CloudStorage?.setItem &&
    (!telegram.isVersionAtLeast || telegram.isVersionAtLeast("6.9"))
    ? telegram.CloudStorage : null;
  const deviceKey = signed ? `${LEGACY_KEY}:${userId}` : LEGACY_KEY;
  let draft;
  let deviceSaved = false;
  let status = "device";
  let queue = Promise.resolve();

  const readDevice = (key) => {
    try { return parse(storage?.getItem(key)); } catch { return null; }
  };

  const persist = (record) => {
    try {
      if (!storage) return false;
      storage.setItem(deviceKey, JSON.stringify(signed ? record : record.data));
      return true;
    } catch {
      return false;
    }
  };

  async function manifest() {
    const raw = await cloudCall(cloud, "getItem", MANIFEST_KEY);
    if (!raw) return null;
    const ref = parse(raw);
    if (!/^[a-z0-9_]{1,64}$/.test(ref?.revision || "") ||
        !Number.isInteger(ref.count) || ref.count < 1 || ref.count > MAX_CHUNKS) {
      throw new Error("Invalid CloudStorage manifest");
    }
    return ref;
  }

  async function readSnapshot(ref) {
    if (!ref) {
      const legacy = await cloudCall(cloud, "getItem", LEGACY_KEY).catch(() => null);
      return parse(legacy);
    }
    const keys = chunkKeys(ref);
    const parts = [];
    for (let index = 0; index < keys.length; index += BATCH_SIZE) {
      const batch = keys.slice(index, index + BATCH_SIZE);
      if (cloud.getItems) {
        const values = await cloudCall(cloud, "getItems", batch);
        parts.push(...batch.map(key => values?.[key]));
      } else {
        parts.push(...await Promise.all(batch.map(key => cloudCall(cloud, "getItem", key))));
      }
    }
    const data = parts.every(part => typeof part === "string" && part.length) && parse(parts.join(""));
    if (!data) throw new Error("Incomplete CloudStorage snapshot");
    return data;
  }

  function accept(record, nextStatus) {
    draft = record;
    deviceSaved = !!record && persist(record);
    status = nextStatus;
    return { data: record?.data ?? null, status };
  }

  async function load({ useCloud = false } = {}) {
    const stored = readDevice(deviceKey);
    if (!signed) return { data: stored, status: "device" };

    const legacy = readDevice(LEGACY_KEY);
    const local = stored?.data ? stored : String(legacy?.profile?.tgId) === String(userId)
      ? { data: legacy, dirty: true, base: null, known: false } : null;

    if (!cloud) return accept(local, "device");
    try {
      let ref = await manifest();
      let data;
      try { data = await readSnapshot(ref); }
      catch (error) {
        const current = await manifest();
        if (current?.revision === ref?.revision) throw error;
        ref = current;
        data = await readSnapshot(ref);
      }
      const base = ref?.revision ?? null;
      if (local?.dirty && !useCloud && JSON.stringify(local.data) !== JSON.stringify(data)) {
        if (local.base !== base && (local.known || base)) return accept(local, "conflict");
        return accept({ ...local, base, known: true }, "pending");
      }
      if (data) return accept({ data, base, known: true, dirty: false }, "cloud");
      if (local && !useCloud) return accept({ ...local, base, known: true, dirty: true }, "pending");
      return accept({ data: null, base, known: true, dirty: false }, "cloud");
    } catch {
      if (useCloud) return { data: null, status: "unavailable" };
      return accept(local, local ? (local.dirty ? "pending" : "cached") : "unavailable");
    }
  }

  function saveLocal(data) {
    draft = { data, base: draft?.base ?? null, known: !!draft?.known, dirty: !!cloud };
    deviceSaved = persist(draft);
    status = deviceSaved ? (cloud ? "pending" : "device") : "failed";
    return status;
  }

  function remove(keys) {
    if (keys.length && cloud.removeItems) void cloudCall(cloud, "removeItems", keys).catch(() => {});
  }

  async function syncCurrent() {
    if (!cloud || !draft?.dirty) return status;
    const record = draft;
    let staged = [];
    let committing = false;
    try {
      const before = await manifest();
      const base = before?.revision ?? null;
      if (record.base !== base && (record.known || base)) return (status = "conflict");

      const raw = JSON.stringify(record.data);
      const parts = split(raw);
      if (parts.length > MAX_CHUNKS) return (status = deviceSaved ? "device" : "failed");
      const revision = `${Date.now().toString(36)}_${Math.random().toString(36).slice(2)}_` +
        Math.random().toString(36).slice(2);
      const ref = { revision, count: parts.length };
      staged = chunkKeys(ref);
      const set = async (key, value) => {
        if (await cloudCall(cloud, "setItem", key, value) !== true) throw new Error("CloudStorage write failed");
      };
      for (let index = 0; index < staged.length; index += BATCH_SIZE) {
        const writes = await Promise.allSettled(staged.slice(index, index + BATCH_SIZE)
          .map((key, offset) => set(key, parts[index + offset])));
        if (writes.some(write => write.status === "rejected")) throw new Error("CloudStorage snapshot write failed");
      }
      if (((await manifest())?.revision ?? null) !== base) {
        remove(staged);
        return (status = "conflict");
      }
      committing = true;
      await set(MANIFEST_KEY, JSON.stringify(ref));
      if (before) remove(chunkKeys(before));
      draft = { ...draft, base: revision, known: true, dirty: draft !== record };
      deviceSaved = persist(draft);
      return (status = draft.dirty ? (deviceSaved ? "pending" : "failed") : "cloud");
    } catch {
      if (!committing) remove(staged);
      return (status = deviceSaved ? "pending" : "failed");
    }
  }

  function sync() {
    queue = queue.then(syncCurrent);
    return queue;
  }

  function clearLegacy() {
    if (!signed) return;
    if (String(readDevice(LEGACY_KEY)?.profile?.tgId) === String(userId)) {
      try { storage.removeItem(LEGACY_KEY); } catch { /* сохранение управляется отдельным ключом */ }
    }
    if (cloud?.removeItems) remove([LEGACY_KEY]);
  }

  return { canSync: !!cloud, load, saveLocal, sync, clearLegacy };
}
