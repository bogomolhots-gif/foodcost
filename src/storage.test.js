import { describe, expect, it } from "vitest";
import { DEFAULTS } from "./calc.js";
import { createStationStorage, LEGACY_KEY } from "./storage.js";
import { exportCalculations, readCalculations } from "./stations.js";

const station = (price = "950", count = 0, id = 42) => ({
  ...DEFAULTS,
  price,
  profile: { consent: true, venue: "Проверка", tgId: id },
  arrivals: Array.from({ length: count }, (_, index) => ({
    id: `receipt-${index}`, name: `Лайм и мята 🌿 ${index}`, brand: "Север", grams: "250", price: "1800",
  })),
});

function device(initial = {}) {
  const values = new Map(Object.entries(initial));
  return { getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, value),
    removeItem: key => values.delete(key), values };
}

function telegram(values = new Map(), { userId = 42, fail = () => false } = {}) {
  const get = (key, done) => done(fail("read", key) ? "UNAVAILABLE" : null, values.get(key));
  return {
    initData: "test-session",
    initDataUnsafe: { user: { id: userId } },
    CloudStorage: {
      getItem: get,
      getItems(keys, done) {
        done(keys.some(key => fail("read", key)) ? "UNAVAILABLE" : null,
          Object.fromEntries(keys.map(key => [key, values.get(key)])));
      },
      setItem(key, value, done) {
        if (!/^[A-Za-z0-9_-]{1,128}$/.test(key) || value.length > 4096 || fail("write", key)) {
          done("WRITE_FAILED", false);
          return;
        }
        values.set(key, value);
        if (fail("acknowledge", key)) done("RESPONSE_LOST", false);
        else done(null, true);
      },
      removeItems(keys, done) { keys.forEach(key => values.delete(key)); done(null, true); },
    },
  };
}

const manifestKey = "foodcost_station_v4";

function freezeSecondManifestRead(app) {
  const read = app.CloudStorage.getItem;
  let reads = 0;
  let resume;
  const waiting = new Promise(ready => {
    app.CloudStorage.getItem = (key, done) => read(key, (error, value) => {
      if (key !== manifestKey || ++reads !== 2) return done(error, value);
      resume = () => done(error, value);
      ready();
    });
  });
  return { waiting, resume: () => resume() };
}

describe("сохранение склада", () => {
  describe("сохранность целых записей", () => {
    const key = LEGACY_KEY + ":42";
    const mint = { id: "m", name: "Мята", price: "900", parts: [{ key: "Лайм", label: "Лайм", grams: "15" }] };
    const good = { ...station(), arrivals: [{ id: "a", name: "Лайм", grams: "100", price: "800" }],
      inv: { Лайм: { start: "20", end: "49,25" } }, menuRecipes: [mint], menuSales: { m: "3" } };
    const bad = { ...good, arrivals: [null, ...good.arrivals], inv: { ...good.inv, Лёд: null },
      menuRecipes: [{ id: "bad", name: "Ошибка", parts: [null] }, mint],
      menuSales: { bad: "4", m: "3" }, mixQuote: [null] };
    const record = data => JSON.stringify({ data, dirty: true, base: null, known: false });

    it.each([undefined, null])("читает старый профиль без tgId только под именным ключом владельца (%s)", async tgId => {
      const old = { ...good, profile: { consent: true, venue: "Старый зал", tgId } };
      const shared = JSON.stringify({ ...old, price: "500" });
      const raw = record(old);
      const local = device({ [key]: raw, [LEGACY_KEY]: shared });
      const scoped = userId => createStationStorage({ ...telegram(new Map(), { userId }), CloudStorage: null }, local);
      expect((await scoped(84).load()).data).toBeNull();
      const store = scoped(42);
      expect(await store.load()).toMatchObject({ status: "device", data: { price: good.price, inv: good.inv } });
      expect(local.getItem(key)).toBe(raw);
      expect(store.saveLocal({ ...old, price: "1500" })).toBe("device");
      expect((await scoped(42).load()).data.price).toBe("1500");
      expect(JSON.parse(local.getItem(key)).data.profile.tgId).toBe(tgId);
      expect(local.getItem(LEGACY_KEY)).toBe(shared);
      expect(await scoped(84).load()).toEqual({ data: null, status: "device" });
    });

    it("восстанавливает на новом устройстве синхронизированную именную запись без tgId", async () => {
      const old = { ...good, profile: { consent: true, venue: "Старый зал" } };
      const local = device({ [key]: record(old) });
      const cloud = new Map();
      const store = createStationStorage(telegram(cloud), local);
      expect(await store.load()).toEqual({ status: "pending", data: old });
      const edited = { ...old, price: "1500" };
      expect(store.saveLocal(edited)).toBe("pending");
      expect(await store.sync()).toBe("cloud");
      expect(cloud.has(manifestKey)).toBe(true);
      const fresh = device();
      const second = createStationStorage(telegram(cloud), fresh);
      expect(await second.load()).toEqual({ status: "cloud", data: edited });
      expect(JSON.parse(fresh.getItem(key)).data).toEqual(edited);
      expect(await second.load({ useCloud: true })).toEqual({ status: "cloud", data: edited });
      expect(second.saveLocal(station("999", 0, 84))).toBe("failed");
    });

    it("читает старый профиль без tgId из личного CloudStorage Telegram", async () => {
      const old = { ...good, profile: { consent: true, venue: "Старый зал" } };
      const cloud = new Map([[LEGACY_KEY, JSON.stringify(old)]]);
      const store = createStationStorage(telegram(cloud), device());
      expect(await store.load()).toEqual({ status: "cloud", data: old });
      expect(store.saveLocal({ ...old, price: "1500" })).toBe("pending");
      expect(await store.sync()).toBe("cloud");
      expect((await createStationStorage(telegram(cloud), device()).load()).data.price).toBe("1500");
    });

    it.each([true, false])("не принимает чужой tgId из CloudStorage, старый формат %s", async legacy => {
      const raw = JSON.stringify(station("999", 0, 84));
      const cloud = new Map(legacy ? [[LEGACY_KEY, raw]] : [
        [manifestKey, JSON.stringify({ revision: "old", count: 1 })], [manifestKey + "_old_0", raw],
      ]);
      const local = device();
      const store = createStationStorage(telegram(cloud), local);
      expect(await store.load()).toEqual({ status: "unavailable", data: null });
      expect(await store.load({ useCloud: true })).toEqual({ status: "unavailable", data: null });
      expect(local.getItem(key)).toBeNull();
    });

    it("не связывает запись без tgId из общего ключа с активным Telegram-профилем", async () => {
      const old = { ...good, profile: { consent: true, venue: "Старый зал" } };
      const shared = JSON.stringify(old);
      const local = device({ [LEGACY_KEY]: shared });
      const store = createStationStorage({ ...telegram(), CloudStorage: null }, local);
      expect((await store.load()).data).toBeNull();
      expect(store.saveLocal(old)).toBe("failed");
      expect(local.getItem(key)).toBeNull();
      expect(local.getItem(LEGACY_KEY)).toBe(shared);
    });

    it("показывает уцелевшие замеры и рецепты без перезаписи источника до проверки", async () => {
      const local = device({ [key]: record(bad) }), cloud = new Map(), app = telegram(cloud);
      const store = createStationStorage(app, local);
      const read = await store.load();
      expect(read).toEqual({ status: "review", data: good });
      expect(Object.values(store.recovery.skipped).reduce((a, b) => a + b, 0)).toBe(5);
      const changed = { ...read.data, inv: { Лайм: { start: "20", end: "47,75" } } };
      expect(store.saveLocal(changed)).toBe("review");
      expect(await store.sync()).toBe("review");
      expect(cloud.size).toBe(0);
      expect(local.getItem(key)).toBe(record(bad));
      expect(store.confirmRecovery()).toBe("pending");
      expect(JSON.parse(local.getItem(key)).data).toEqual(changed);
      expect((await createStationStorage(app, local).load()).data).toEqual(changed);
    });

    it("не меняет повреждённый оригинал при нехватке места, повтор сохраняет последнюю правку", async () => {
      const local = device({ [LEGACY_KEY]: JSON.stringify({ ...bad, profile: { consent: true } }) });
      const raw = local.getItem(LEGACY_KEY);
      const store = createStationStorage(null, local);
      const read = await store.load();
      const write = local.setItem;
      local.setItem = () => { throw new DOMException("full", "QuotaExceededError"); };
      expect(store.confirmRecovery()).toBe("review-failed");
      expect(local.getItem(LEGACY_KEY)).toBe(raw);
      store.saveLocal({ ...read.data, price: "1350" });
      local.setItem = write;
      store.retryDevice();
      expect(local.getItem(LEGACY_KEY)).toBe(raw);
      expect(store.confirmRecovery()).toBe("device");
      const next = await createStationStorage(null, local).load();
      expect(next.data).toMatchObject({ price: "1350", inv: good.inv, menuRecipes: [mint] });
    });

    it.each(["{", "{}", JSON.stringify({ data: [] }), record(station("910", 1, 84)),
      record(station("910", 1, [42])), record(station("910", 1, { toString: "42" }))])
    ("не стирает повреждённую или чужую запись пустым облаком", async raw => {
      const local = device({ [key]: raw }), cloud = new Map();
      const store = createStationStorage(telegram(cloud), local);
      expect(await store.load()).toEqual({ data: null, status: "protected" });
      store.saveLocal(good);
      await store.sync();
      store.confirmRecovery();
      expect(local.getItem(key)).toBe(raw);
      expect(cloud.size).toBe(0);
    });

    it("не открывает сохранённый профиль Telegram в гостевом режиме", async () => {
      const raw = JSON.stringify(good);
      const local = device({ [LEGACY_KEY]: raw });
      const store = createStationStorage(null, local);
      expect((await store.load()).data).toBeNull();
      store.saveLocal({ ...good, profile: { consent: true } });
      expect(local.getItem(LEGACY_KEY)).toBe(raw);
    });

    it("переносит уцелевшие строки прежней копии только в ключ её владельца", async () => {
      const local = device({ [LEGACY_KEY]: JSON.stringify(bad) });
      const other = createStationStorage({ ...telegram(new Map(), { userId: 7 }), CloudStorage: null }, local);
      expect((await other.load()).data).toBeNull();
      const store = createStationStorage({ ...telegram(), CloudStorage: null }, local);
      expect(await store.load()).toEqual({ data: good, status: "review" });
      expect(local.getItem(key)).toBeNull();
      expect(store.confirmRecovery()).toBe("device");
      expect(JSON.parse(local.getItem(key)).data).toEqual(good);
      expect(local.getItem(LEGACY_KEY)).toBe(JSON.stringify(bad));
    });

    it("не теряет исправную часть замера и восстанавливает резервную копию с другой точкой", async () => {
      const source = { ...good, inv: { Лайм: { start: "20", end: {} }, Мята: { start: [], end: "4,5" } },
        venueArchives: [{ id: "two", name: "Парк", data: {
          inv: { Вишня: { start: "50" } }, arrivals: [null], menuRecipes: [mint],
        } }] };
      const local = device({ [key]: record(source) });
      const store = createStationStorage(telegram(), local);
      const { data } = await store.load();
      const copy = readCalculations(JSON.parse(JSON.stringify(exportCalculations(data))));
      expect(copy.data.inv).toEqual({ Лайм: { start: "20" }, Мята: { end: "4,5" } });
      expect(copy.data.menuRecipes).toEqual([mint]);
      expect(copy.venues.others[0].data).toMatchObject({ inv: { Вишня: { start: "50" } }, arrivals: [], menuRecipes: [mint] });
      expect(local.getItem(key)).toBe(record(source));
    });

    it("не заменяет данные с потерянной отметкой записи даже актуальной версией облака", async () => {
      const raw = JSON.stringify({ data: good });
      const local = device({ [key]: raw });
      const cloud = new Map([[LEGACY_KEY, JSON.stringify(station("1850"))]]);
      const store = createStationStorage(telegram(cloud), local);
      expect(await store.load()).toEqual({ status: "review", data: good });
      expect(local.getItem(key)).toBe(raw);
      expect((await store.load({ useCloud: true })).data.price).toBe("1850");
      expect(local.getItem(key)).toBe(raw);
      expect(store.confirmRecovery()).toBe("device");
      expect(JSON.parse(local.getItem(key)).data.price).toBe("1850");
    });

    it("распознаёт тихий отказ записи и сохраняет последний ввод при повторе", async () => {
      const local = device({ [key]: record(good) });
      const store = createStationStorage({ ...telegram(), CloudStorage: null }, local);
      await store.load();
      const write = local.setItem;
      local.setItem = () => {};
      expect(store.saveLocal({ ...good, price: "1690" })).toBe("failed");
      expect(local.getItem(key)).toBe(record(good));
      local.setItem = write;
      expect(store.retryDevice()).toBe("device");
      expect(JSON.parse(local.getItem(key)).data.price).toBe("1690");
    });

    it("повреждённая копия Telegram не заменяет проверенную локальную станцию", async () => {
      const local = device({ [key]: record(good) });
      const cloud = new Map([[manifestKey, JSON.stringify({ revision: "remote", count: 1 })],
        [manifestKey + "_remote_0", JSON.stringify(bad)]]);
      const store = createStationStorage(telegram(cloud), local);
      expect((await store.load()).data).toEqual(good);
      expect((await store.load({ useCloud: true })).status).toBe("unavailable");
      expect(JSON.parse(local.getItem(key)).data).toEqual(good);
    });

    it.each([good, bad])("не затирает более свежие замеры другой вкладки даже при подтверждении", async original => {
      const local = device({ [key]: record(original) }), cloud = new Map();
      const store = createStationStorage(telegram(cloud), local);
      const read = await store.load();
      const updated = { ...good, price: "1270", inv: { Лайм: { end: "21,75" } } };
      local.setItem(key, record(updated));
      store.saveLocal({ ...read.data, price: "1400" });
      store.confirmRecovery();
      await store.sync();
      expect(local.getItem(key)).toBe(record(updated));
      expect(cloud.size).toBe(0);
      expect(store.deviceIssue).toBe("changed");
      expect(store.openSaved().data).toEqual(updated);
    });
  });

  it("доступ к самой localStorage может быть запрещён при доступном Telegram", async () => {
    const cloud = new Map(), app = telegram(cloud);
    const writer = createStationStorage(app, device());
    await writer.load();
    const saved = { ...station(), inv: { Мята: { start:"125", end:"42,5" } } };
    writer.saveLocal(saved);
    expect(await writer.sync()).toBe("cloud");
    const previous = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
    Object.defineProperty(globalThis, "localStorage", { configurable:true,
      get() { throw new DOMException("Denied", "SecurityError"); } });
    try {
      const recovered = createStationStorage(app);
      expect(await recovered.load()).toEqual({ data:saved, status:"cloud" });
      recovered.saveLocal({ ...saved, inv: { Мята: { start:"125", end:"31,5" } } });
      expect(await recovered.sync()).toBe("cloud");
      expect((await createStationStorage(app, device()).load()).data.inv.Мята.end).toBe("31,5");
    } finally {
      if (previous) Object.defineProperty(globalThis, "localStorage", previous);
      else delete globalThis.localStorage;
    }
  });

  it("при возобновлении записи не заменяет другую локальную редакцию и не пишет за другой профиль", async () => {
    const local = device(), app = telegram();
    delete app.CloudStorage;
    const k = LEGACY_KEY + ":42";
    let active = true;
    const store = createStationStorage(app, local, () => active);
    await store.load();
    expect(store.saveLocal(station("100"))).toBe("device");
    const previous = local.getItem(k);
    const write = local.setItem;
    local.setItem = () => { throw new Error("quota"); };
    expect(store.saveLocal(station("200"))).toBe("failed");
    expect(store.saveLocal(station("300"))).toBe("failed");
    local.setItem = write;
    active = false;
    expect(await store.sync()).toBe("failed");
    expect(local.getItem(k)).toBe(previous);
    active = true;
    local.setItem(k, JSON.stringify({ data:station("400"), dirty:true }));
    expect(await store.sync()).toBe("failed");
    expect(JSON.parse(local.getItem(k)).data.price).toBe("400");
    local.setItem(k, previous);
    expect(await store.sync()).toBe("device");
    expect(JSON.parse(local.getItem(k))).toMatchObject({ data:{price:"300"}, dirty:true });
  });

  it("не объявляет потерянный замер сохранённым при ошибке устройства и конфликте Telegram", async () => {
    const cloud = new Map(), app = telegram(cloud), local = device();
    const source = createStationStorage(app, device()), reader = createStationStorage(app, local);
    await source.load();
    source.saveLocal(station("100"));
    await source.sync();
    await reader.load();
    const write = local.setItem;
    local.setItem = () => { throw new Error("quota"); };
    expect(reader.saveLocal(station("200"))).toBe("failed");
    source.saveLocal(station("300"));
    await source.sync();
    const snapshot = cloud.get(manifestKey);
    expect(await reader.sync()).toBe("unsaved-conflict");
    expect(await reader.load()).toMatchObject({ data:{price:"200"},status:"unsaved-conflict" });
    local.setItem = write;
    expect(reader.retryDevice()).toBe("conflict");
    expect(cloud.get(manifestKey)).toBe(snapshot);
    expect(await createStationStorage(app, local).load()).toMatchObject({ data:{price:"200"},status:"conflict" });
    expect((await createStationStorage(app, device()).load()).data.price).toBe("300");
  });


  it.each(["нет моста", "только чтение", "старая версия"])(
    "не теряет цену и остатки, если при правке CloudStorage был недоступен (%s)", async mode => {
      const cloud = new Map(), local = device(), app = telegram(cloud);
      const original = createStationStorage(app, local);
      await original.load();
      original.saveLocal(station("800", 1));
      expect(await original.sync()).toBe("cloud");
      const before = cloud.get(manifestKey);

      const limited = telegram(cloud);
      if (mode === "нет моста") delete limited.CloudStorage;
      if (mode === "только чтение") delete limited.CloudStorage.setItem;
      if (mode === "старая версия") limited.isVersionAtLeast = () => false;
      const localOnly = createStationStorage(limited, local);
      const loaded = await localOnly.load();
      const edited = { ...loaded.data, manualGram: "9,75", inv: { mint: { end: "42,5" } } };
      expect(localOnly.saveLocal(edited)).toBe("device");
      expect(await localOnly.sync()).toBe("device");

      const restored = createStationStorage(app, local);
      expect(await restored.load()).toEqual({ data: edited, status: "pending" });
      expect(cloud.get(manifestKey)).toBe(before);
      expect(await restored.sync()).toBe("cloud");
      expect(await createStationStorage(app, device()).load()).toEqual({ data: edited, status: "cloud" });
    });

  it("показывает конфликт после локальной правки без CloudStorage, но принимает новую копию без правок", async () => {
    const cloud = new Map(), app = telegram(cloud), local = device(), reader = device();
    const remote = createStationStorage(app, device());
    await remote.load();
    remote.saveLocal(station("800", 1));
    expect(await remote.sync()).toBe("cloud");
    for (const disk of [local, reader]) await createStationStorage(app, disk).load();

    const limited = { ...app, CloudStorage: undefined };
    const author = createStationStorage(limited, local);
    await author.load();
    await createStationStorage(limited, reader).load();
    author.saveLocal(station("975", 2));
    remote.saveLocal(station("1200", 3));
    expect(await remote.sync()).toBe("cloud");
    const before = cloud.get(manifestKey);
    const restored = createStationStorage(app, local);
    expect(await restored.load()).toEqual({ data: station("975", 2), status: "conflict" });
    expect(await restored.sync()).toBe("conflict");
    expect(cloud.get(manifestKey)).toBe(before);
    expect(await createStationStorage(app, reader).load()).toEqual({ data: station("1200", 3), status: "cloud" });
    expect(await restored.load({ useCloud: true })).toEqual({ data: station("1200", 3), status: "cloud" });
  });

  it("сохраняет правки старой версии без записи поверх облака с тем же номером копии", async () => {
    const cloud = new Map(), app = telegram(cloud), local = device();
    const remote = createStationStorage(app, device());
    await remote.load();
    remote.saveLocal(station("800", 1));
    expect(await remote.sync()).toBe("cloud");
    await createStationStorage(app, local).load();
    const key = LEGACY_KEY + ":42";
    const clean = JSON.parse(local.getItem(key));
    // Older clients saved edits made without CloudStorage as already synced.
    const edited = { ...clean.data, manualGram: "9,75", inv: { mint: { end: "42,5" } } };
    local.setItem(key, JSON.stringify({ ...clean, data: edited }));
    const first = createStationStorage(app, local);
    const before = new Map(cloud);
    expect(await first.load()).toEqual({ data: edited, status: "conflict" });
    expect(await first.sync()).toBe("conflict");
    expect(cloud).toEqual(before);

    const reopened = createStationStorage(app, local);
    expect(await reopened.load()).toEqual({ data: edited, status: "conflict" });
    reopened.saveLocal({ ...edited, price: "1100" });
    expect(await reopened.sync()).toBe("conflict");
    expect(cloud).toEqual(before);
    remote.saveLocal(station("1200", 3));
    expect(await remote.sync()).toBe("cloud");
    const newer = new Map(cloud);
    expect(await reopened.sync()).toBe("conflict");
    expect(cloud).toEqual(newer);
    expect(await reopened.load({ useCloud: true })).toEqual({ data: station("1200", 3), status: "cloud" });
    expect(await createStationStorage(app, local).load()).toEqual({ data: station("1200", 3), status: "cloud" });
  });

  it.each([null, "UNAVAILABLE"])("отменяет устаревшее восстановление до записи на устройство, ответ %s", async error => {
    const app = telegram(new Map([[manifestKey, JSON.stringify({ revision: "new", count: 1 })],
      [manifestKey + "_new_0", JSON.stringify(station("1200"))]]));
    const key = LEGACY_KEY + ":42";
    const local = device({ [key]: JSON.stringify({ data: station("975"), dirty: true, base: "old", known: true }) });
    const store = createStationStorage(app, local);
    expect((await store.load()).status).toBe("conflict");
    const initial = local.getItem(key);
    const read = app.CloudStorage.getItems;
    let active = true;
    app.CloudStorage.getItems = (keys, done) => {
      active = false;
      if (error) done(error);
      else read(keys, done);
    };
    const late = await store.load({ useCloud: true, shouldApply: () => active });
    expect(late).toMatchObject({ superseded: true, status: "conflict", data: station("975") });
    expect(local.getItem(key)).toBe(initial);
    app.CloudStorage.getItems = read;
    expect(await store.load({ useCloud: true })).toEqual({ data: station("1200"), status: "cloud" });
  });

  it("быстрый запуск берёт данные своего профиля и не мешает явно открыть копию Telegram", async () => {
    const cloud = new Map([[LEGACY_KEY, JSON.stringify(station("1100"))]]);
    const local = device({ [LEGACY_KEY + ":42"]: JSON.stringify({ data: station("850"), dirty: false }) });
    const store = createStationStorage(telegram(cloud), local);
    expect(await store.load({ preferDevice: true })).toMatchObject({ status: "cached", data: { price: "850" } });
    const other = createStationStorage(telegram(new Map(), { userId: 43 }), local);
    expect((await other.load({ preferDevice: true })).data).toBeNull();
    expect(await store.load({ preferDevice: true, useCloud: true })).toMatchObject({ status: "cloud", data: { price: "1100" } });
  });

  it("не подменяет локальную копию поздним ответом Telegram после ввода", async () => {
    const cloud = new Map(), app = telegram(cloud), local = device();
    const store = createStationStorage(app, local);
    await store.load();
    store.saveLocal(station("900"));
    expect(await store.sync()).toBe("cloud");
    const get = app.CloudStorage.getItems;
    const pending = new Promise(resolve => {
      app.CloudStorage.getItems = (keys, done) => resolve(() => get(keys, done));
    });
    const reading = store.load();
    const resume = await pending;
    store.saveLocal(station("999,50"));
    resume();
    expect(await reading).toMatchObject({ superseded: true, data: { price: "999,50" } });
    expect(JSON.parse(local.getItem(LEGACY_KEY + ":42")).data.price).toBe("999,50");
    expect(await store.sync()).toBe("cloud");
    expect((await createStationStorage(telegram(cloud), device()).load()).data.price).toBe("999,50");
  });

  it.each(["данные", "ошибка"])("повтор после смены сети сохраняет более свежую цену, даже если позже пришли %s", async outcome => {
    const cloud = new Map(), app = telegram(cloud);
    const key = LEGACY_KEY + ":42";
    const local = device({ [key]: JSON.stringify({ data: station("8"), dirty: false }) });
    const store = createStationStorage(app, local);
    expect((await store.load({ preferDevice: true })).status).toBe("cached");

    cloud.set(manifestKey, JSON.stringify({ revision: "old", count: 1 }));
    cloud.set(manifestKey + "_old_0", JSON.stringify(station("8")));
    const get = app.CloudStorage.getItems;
    let reads = 0;
    const pending = new Promise(resolve => {
      app.CloudStorage.getItems = (keys, done) => {
        reads++;
        if (reads > 1) return get(keys, done);
        get(keys, (_, values) => resolve(() => done(outcome === "ошибка" ? "OFFLINE" : null, values)));
      };
    });
    const first = store.load();
    const release = await pending;
    cloud.set(manifestKey, JSON.stringify({ revision: "new", count: 1 }));
    cloud.set(manifestKey + "_new_0", JSON.stringify(station("12,5")));
    expect(await store.load()).toMatchObject({ status: "cloud", data: { price: "12,5" } });
    release();
    expect(await first).toMatchObject({ superseded: true, data: { price: "12,5" } });
    expect(reads).toBe(2);
    expect(JSON.parse(local.getItem(key))).toMatchObject({ data: { price: "12,5" }, base: "new", dirty: false });
    expect(await createStationStorage(app, local).load({ preferDevice: true }))
      .toMatchObject({ status: "cached", data: { price: "12,5" } });
  });

  it("два повтора при пустом облаке не создают ложный конфликт с уже принятой копией", async () => {
    const cloud = new Map(), app = telegram(cloud);
    const local = device({ [LEGACY_KEY + ":42"]: JSON.stringify({ data: station("950"), dirty: false }) });
    const store = createStationStorage(app, local);
    await store.load({ preferDevice: true });
    const get = app.CloudStorage.getItem;
    let release;
    app.CloudStorage.getItem = (key, done) => {
      if (key === manifestKey && !release) release = () => done(null, null);
      else get(key, done);
    };
    const first = store.load();
    expect((await store.load()).status).toBe("pending");
    expect(await store.sync()).toBe("cloud");
    const published = cloud.get(manifestKey);
    release();
    expect(await first).toMatchObject({ superseded: true, status: "cloud" });
    expect(await store.sync()).toBe("cloud");
    expect(cloud.get(manifestKey)).toBe(published);
  });

  it("читает прежний браузерный ключ и сохраняет туда новые данные", async () => {
    const local = device({ [LEGACY_KEY]: JSON.stringify(station("950", 0, null)) });
    const store = createStationStorage(null, local);
    expect((await store.load()).data.price).toBe("950");
    expect(store.saveLocal(station("1100", 0, null))).toBe("device");
    expect(JSON.parse(local.getItem(LEGACY_KEY)).price).toBe("1100");
  });

  it("переносит прежнее сохранение Telegram и открывает большой склад на другом устройстве", async () => {
    const cloud = new Map([[LEGACY_KEY, JSON.stringify(station())]]);
    const store = createStationStorage(telegram(cloud), device());
    expect((await store.load()).data.price).toBe("950");
    const large = station("1200", 160);
    expect(store.saveLocal(large)).toBe("pending");
    expect(await store.sync()).toBe("cloud");
    expect([...cloud.keys()].filter(key => key !== LEGACY_KEY).length).toBeGreaterThan(3);
    const fresh = createStationStorage(telegram(cloud), device());
    expect(await fresh.load()).toEqual({ data: large, status: "cloud" });
  });

  it("загружает локальную копию прежнего профиля только того же пользователя Telegram", async () => {
    const local = device({ [LEGACY_KEY]: JSON.stringify(station()) });
    const app = telegram(new Map(), { fail: action => action === "read" });
    expect(await createStationStorage(app, local).load()).toEqual({ data: station(), status: "pending" });
    const otherApp = telegram(new Map(), { userId: 48, fail: action => action === "read" });
    expect(await createStationStorage(otherApp, local).load()).toEqual({ data: null, status: "unavailable" });
  });

  it("показывает лимит Telegram и открывает большой черновик с устройства после перезапуска", async () => {
    const cloud = new Map([[LEGACY_KEY, JSON.stringify(station("950"))]]);
    const local = device();
    const store = createStationStorage(telegram(cloud), local);
    await store.load();
    const large = station("1650", 11000);
    expect(JSON.stringify(large).length).toBeGreaterThan(896000);
    store.saveLocal(large);
    expect(await store.sync()).toBe("too-large");
    expect((await createStationStorage(telegram(cloud), device()).load()).data.price).toBe("950");
    const reopened = createStationStorage(telegram(cloud), local);
    expect(await reopened.load()).toMatchObject({ data: { price: "1650" }, status: "too-large" });
    reopened.saveLocal(station("1650", 100));
    expect(await reopened.sync()).toBe("cloud");
    expect((await createStationStorage(telegram(cloud), device()).load()).data.arrivals).toHaveLength(100);
  });

  it("сохраняет доступ к последней полной копии при сбое записи частей", async () => {
    const cloud = new Map();
    let writing = 0;
    let fail = false;
    const app = telegram(cloud, { fail: action => fail && action === "write" && ++writing === 2 });
    const local = device();
    const store = createStationStorage(app, local);
    await store.load();
    store.saveLocal(station("1200", 160));
    expect(await store.sync()).toBe("cloud");
    fail = true;
    store.saveLocal(station("1900", 160));
    expect(await store.sync()).toBe("pending");
    expect((await createStationStorage(telegram(cloud), device()).load()).data.price).toBe("1200");
    expect(await createStationStorage(telegram(cloud), local).load()).toMatchObject({
      data: { price: "1900" }, status: "pending",
    });
  });

  it("не заменяет новые данные Telegram отложенной записью со второго устройства", async () => {
    const cloud = new Map();
    const app = telegram(cloud);
    const a = createStationStorage(app, device());
    const bDevice = device();
    const b = createStationStorage(app, bDevice);
    await a.load();
    await b.load();
    b.saveLocal(station("1650", 4));
    a.saveLocal(station("2200", 8));
    expect(await a.sync()).toBe("cloud");
    expect(await b.sync()).toBe("conflict");
    expect(await createStationStorage(app, bDevice).load()).toMatchObject({
      data: { price: "1650" }, status: "conflict",
    });
    expect((await b.load({ useCloud: true })).data.price).toBe("2200");
  });

  it.each(["нет копии", "сбой чтения"])("при восстановлении из Telegram не удаляет единственный черновик, если %s", async cause => {
    const key = LEGACY_KEY + ":42";
    const local = device({ [key]: JSON.stringify({ data: station("9,75"), base: "old", known: true, dirty: true }) });
    const cloud = new Map([[manifestKey, JSON.stringify({ revision: "new", count: 1 })],
      [manifestKey + "_new_0", JSON.stringify(station("8"))]]);
    const app = telegram(cloud, { fail: (_, name) => name === LEGACY_KEY && cause === "сбой чтения" });
    const store = createStationStorage(app, local);
    expect((await store.load()).status).toBe("conflict");
    const saved = local.getItem(key);

    cloud.clear();
    expect((await store.load({ useCloud: true })).status).toBe("unavailable");
    expect(local.getItem(key)).toBe(saved);
    expect(await createStationStorage(app, local).load({ preferDevice: true }))
      .toMatchObject({ status: "pending", data: { price: "9,75", profile: { tgId: 42 } } });
    expect(cloud.size).toBe(0);
  });

  it("сохраняет копию первого устройства, даже если конкурирующая запись пришла после его подтверждения", async () => {
    const cloud = new Map();
    const appA = telegram(cloud);
    const appB = telegram(cloud);
    const local = device();
    const a = createStationStorage(appA, local);
    const b = createStationStorage(appB, device());
    await a.load();
    await b.load();
    const bRead = freezeSecondManifestRead(appB);
    b.saveLocal(station("2200", 8));
    const bWrite = b.sync();
    await bRead.waiting;
    a.saveLocal(station("1650", 4));
    expect(await a.sync()).toBe("cloud");
    bRead.resume();
    expect(await bWrite).toBe("cloud");
    expect(await createStationStorage(telegram(cloud), local).load()).toMatchObject({
      data: { price: "1650" }, status: "conflict",
    });
    expect(await createStationStorage(telegram(cloud), device()).load()).toMatchObject({
      data: { price: "2200" }, status: "cloud",
    });
  });

  it("замечает другую запись между публикацией и подтверждением", async () => {
    const cloud = new Map();
    const appA = telegram(cloud);
    const appB = telegram(cloud);
    const local = device();
    const a = createStationStorage(appA, local);
    const b = createStationStorage(appB, device());
    await a.load();
    await b.load();
    const bRead = freezeSecondManifestRead(appB);
    b.saveLocal(station("2200", 8));
    const bWrite = b.sync();
    await bRead.waiting;

    const write = appA.CloudStorage.setItem;
    let confirm;
    const published = new Promise(ready => {
      appA.CloudStorage.setItem = (key, value, done) => write(key, value, (error, saved) => {
        if (key !== manifestKey) return done(error, saved);
        confirm = () => done(error, saved);
        ready();
      });
    });
    a.saveLocal(station("1650", 4));
    const aWrite = a.sync();
    await published;
    bRead.resume();
    expect(await bWrite).toBe("cloud");
    confirm();
    expect(await aWrite).toBe("conflict");
    expect(JSON.parse(local.getItem(`${LEGACY_KEY}:42`)).data.price).toBe("1650");
  });

  it("принимает следующее изменение на другом устройстве, если оно использовало прежнюю копию", async () => {
    const cloud = new Map();
    const local = device();
    const a = createStationStorage(telegram(cloud), local);
    await a.load();
    a.saveLocal(station("1650", 4));
    expect(await a.sync()).toBe("cloud");
    const b = createStationStorage(telegram(cloud), device());
    expect((await b.load()).data.price).toBe("1650");
    b.saveLocal(station("2200", 8));
    expect(await b.sync()).toBe("cloud");
    expect(await createStationStorage(telegram(cloud), local).load()).toMatchObject({
      data: { price: "2200" }, status: "cloud",
    });
  });

  it("обновление сразу после записи сохраняется поверх первой версии", async () => {
    const cloud = new Map();
    const app = telegram(cloud);
    const store = createStationStorage(app, device());
    await store.load();
    store.saveLocal(station("1800", 5));
    const first = store.sync();
    await Promise.resolve();
    store.saveLocal(station("1900", 6));
    const latest = store.sync();
    await first;
    expect(await latest).toBe("cloud");
    expect((await createStationStorage(app, device()).load()).data.price).toBe("1900");
  });

  it("узнаёт успешно опубликованную копию при потере ответа Telegram", async () => {
    const cloud = new Map();
    let lose = false;
    const app = telegram(cloud, { fail: (action, key) => lose && action === "acknowledge" && key === "foodcost_station_v4" });
    const store = createStationStorage(app, device());
    await store.load();
    store.saveLocal(station("1200", 160));
    expect(await store.sync()).toBe("cloud");
    const old = JSON.parse(cloud.get("foodcost_station_v4")).revision;
    lose = true;
    store.saveLocal(station("1600", 160));
    expect(await store.sync()).toBe("cloud");
    expect([...cloud.keys()].some(key => key.includes(old))).toBe(false);
    expect((await createStationStorage(telegram(cloud), device()).load()).data.price).toBe("1600");
  });

  it("после перезапуска продолжает свой отложенный черновик поверх уже принятой копии", async () => {
    const cloud = new Map();
    const local = device();
    let lost = false;
    let readBlocked = false;
    const app = telegram(cloud, { fail: (action, key) => {
      if (lost && action === "acknowledge" && key === "foodcost_station_v4") {
        readBlocked = true;
        return true;
      }
      return action === "read" && readBlocked;
    } });
    const store = createStationStorage(app, local);
    await store.load();
    store.saveLocal(station("1200", 100));
    expect(await store.sync()).toBe("cloud");
    lost = true;
    store.saveLocal(station("1600", 120));
    expect(await store.sync()).toBe("pending");
    store.saveLocal(station("1750", 125));

    const restarted = createStationStorage(telegram(cloud), local);
    expect(await restarted.load()).toMatchObject({ data: { price: "1750" }, status: "pending" });
    expect(await restarted.sync()).toBe("cloud");
    expect(await createStationStorage(telegram(cloud), device()).load()).toMatchObject({
      data: { price: "1750" }, status: "cloud",
    });
  });
});
