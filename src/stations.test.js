import { expect, it } from "vitest";
import { DEFAULTS } from "./calc.js";
import { appendVenueCalculations, exportCalculations, rememberInvoiceFiles, previousInvoiceMatch, readCalculations, restoreCalculations, switchVenue, venueComparison, venueComparisonCsv } from "./stations.js";

const primary = {
  ...DEFAULTS, profile: { venue: "Основной зал", name: "Мастер", phone: "+70000000000", consent: true },
  gramSource: "auto", price: "1500", arrivals: [{ id: "a", name: "Лайм", grams: "100", price: "900" }],
  queue: [{ requestId: "report-1", venue: "Основной зал" }],
};

it("переключает полку, цену и настройки заведения без копирования очереди или профиля", () => {
  const second = switchVenue(primary, "venue_2", "Набережная");
  expect(second).toMatchObject({ venueId: "venue_2", profile: { venue: "Набережная", name: "Мастер" },
    price: "900", arrivals: [], queue: primary.queue });
  expect(second.venueArchives[0].data).not.toHaveProperty("queue");
  expect(second.venueArchives[0].data).not.toHaveProperty("profile");
  const first = switchVenue({ ...second, price: "1250" }, primary.venueId);
  expect(first).toMatchObject({ profile: primary.profile, price: "1500", arrivals: primary.arrivals });
  expect(first.venueArchives[0]).toMatchObject({ id: "venue_2", name: "Набережная", data: { price: "1250" } });
  expect(switchVenue(first, "absent")).toBe(first);
});

it("восстанавливает все заведения из своей копии и сохраняет прочие при загрузке прежнего файла", () => {
  const second = { ...switchVenue(primary, "venue_2", "Набережная"), price: "1250" };
  const backup = exportCalculations(second);
  const raw = JSON.stringify(backup);
  expect(raw).not.toMatch(/\+7000|Мастер|report-1/u);
  const current = { ...primary, profile: { ...primary.profile, name: "Новый профиль" }, queue: [] };
  const restored = restoreCalculations(current, readCalculations(JSON.parse(raw)));
  expect(restored).toMatchObject({ venueId: "venue_2", profile: { name: "Новый профиль", venue: "Набережная" },
    price: "1250", queue: [] });
  expect(switchVenue(restored, primary.venueId).arrivals).toEqual(primary.arrivals);
  const older = restoreCalculations(second, readCalculations(exportCalculations({ ...primary, price: "2000" })));
  expect(older).toMatchObject({ price: "2000", venueId: "venue_2", venueArchives: second.venueArchives, profile: second.profile });
});

it("отклоняет повреждённое дерево заведений и не загружает вложенные сведения профиля", () => {
  const backup = exportCalculations(switchVenue(primary, "venue_2", "Набережная"));
  backup.venues.others[0].data.profile = { phone: "12345678" };
  expect(readCalculations(backup).venues.others[0].data.profile).toBeUndefined();
  backup.venues.others.push(backup.venues.others[0]);
  expect(() => readCalculations(backup)).toThrow();
});

it("сравнивает расходы по площадкам и выгружает только показатели без контактов", () => {
  const state = { ...switchVenue(primary, "venue_2", "=Набережная"), price: "0", manualGram: "5" };
  const summary = venueComparison(state);
  expect(summary[0]).toMatchObject({ name: "=Набережная", cost: 184.5, menuPrice: null, foodCost: null, flavors: 0 });
  expect(summary[1]).toMatchObject({ name: "Основной зал", cost: 280.5, menuPrice: 1500, foodCost: 18.7, flavors: 1 });
  const csv = venueComparisonCsv(summary);
  expect(csv).toContain("'=Набережная;184,5;;");
  expect(csv).toContain("Основной зал;280,5;1500;18,7");
  expect(csv).not.toMatch(/\+7000|Мастер|report-1/u);
});

it("отмечает ошибки отдельных заведений и не выдаёт неполный расчёт за итоговый", () => {
  const source = { ...primary, seenDemo: true };
  const badCoal = { ...switchVenue(source, "venue_coal", "Западная"), seenDemo: true, coalPrice: "-8" };
  const badAutoStock = { ...switchVenue(badCoal, "venue_auto", "Южная"), seenDemo: true,
    arrivals: source.arrivals, inv: { "Лайм": { end: "ошибка" } }, gramSource: "auto" };
  const badManualStock = { ...switchVenue(badAutoStock, "venue_manual", "Восточная"), seenDemo: true,
    arrivals: source.arrivals, inv: { "Лайм": { end: "ошибка" } } };
  const summary = venueComparison(badManualStock);
  expect(summary.find(venue => venue.id === "venue_coal")).toMatchObject({
    cost: null, menuPrice: null, foodCost: null, margin: null, status: "Проверьте параметры расчёта",
  });
  expect(summary.find(venue => venue.id === "venue_auto")).toMatchObject({
    cost: null, menuPrice: 900, foodCost: null, margin: null, status: "Проверьте остатки",
  });
  expect(summary.find(venue => venue.id === "venue_manual")).toMatchObject({
    cost: 256.5, menuPrice: 900, foodCost: 28.5, status: "Проверьте остатки",
  });
  expect(summary.find(venue => venue.id === source.venueId)).toMatchObject({
    cost: 280.5, status: "Текущий расчёт",
  });
  const csv = venueComparisonCsv(summary);
  expect(csv).toContain("Западная;;;;;0;0;;Проверьте параметры расчёта");
  expect(csv).toContain("Южная;;900;;;1;0;;Проверьте остатки");
  expect(csv).toContain("Восточная;256,5;900;28,5;643,5;1;0;;Проверьте остатки");
});


it("добавляет расчёты из резервной копии как отдельные заведения", () => {
  const working = switchVenue(primary, "venue_2", "Набережная");
  const recorded = { ...working, price: "2750", arrivals: [{ id: "x", name: "Ягоды", grams: "100", price: "1200" }] };
  const backup = readCalculations(exportCalculations(recorded));
  const result = appendVenueCalculations(working, backup, "venue_import");
  expect(result).toMatchObject({ profile: working.profile, queue: working.queue, price: "900", arrivals: [], venueId: "venue_2" });
  expect(result.venueArchives).toHaveLength(3);
  const restored = result.venueArchives.find(venue => venue.name === "Набережная · копия");
  expect(switchVenue(result, restored.id)).toMatchObject({ price: "2750", arrivals: recorded.arrivals });
  expect(result.venueArchives.some(venue => venue.name === "Основной зал · копия")).toBe(true);
  expect(result.venueArchives.find(venue => venue.id === "primary")).toEqual(working.venueArchives[0]);
  const oldFile = exportCalculations(primary);
  delete oldFile.venueName;
  const withOld = appendVenueCalculations(result, readCalculations(oldFile), "venue_import");
  expect(withOld.venueArchives[0].name).toBe("Восстановленное заведение");
  expect(new Set(withOld.venueArchives.map(({ id }) => id)).size).toBe(4);
});

it("хранит только уникальные отпечатки учтённых файлов и не копирует названия или поставщика", () => {
  const fingerprint = "b".repeat(64);
  expect(rememberInvoiceFiles("p", [{ name: "Файл", supplier: "Мастер", fingerprint }, { fingerprint },
    { fingerprint: "" }, {}, { fingerprint: "Накладная" }])).toEqual({ id: "p", fingerprints: [fingerprint] });
  expect(rememberInvoiceFiles("p", [])).toBeNull();
});

it("привязывает отпечатки к заведению и прошлому периоду при восстановлении из файла", () => {
  const file = { fingerprint: "a".repeat(64) };
  const saved = { ...primary, history: [{ id: "period" }], previousInvoiceFiles: rememberInvoiceFiles("period", [file]) };
  const other = switchVenue(saved, "venue_2", "Набережная");
  const restored = restoreCalculations(other, readCalculations(exportCalculations(other)));
  expect(previousInvoiceMatch(restored, primary.arrivals, file)).toBeNull();
  const first = switchVenue(restored, primary.venueId);
  expect(previousInvoiceMatch(first, primary.arrivals, file)).toEqual({ previous: true, sameFile: true });
  expect(previousInvoiceMatch({ ...first, history: [{ id: "другой" }] }, primary.arrivals, file)).toBeNull();
  expect(previousInvoiceMatch({ ...first, history: [] }, primary.arrivals, file)).toBeNull();
  expect(previousInvoiceMatch(first, primary.arrivals, { fingerprint: "" })).toBeNull();
});

it("сверяет строки из старой копии до начала нового учёта и пропускает отдельную закупку", () => {
  const before = { invoices: [{ id: "old", name: "приход.csv" }], arrivals: [{ ...primary.arrivals[0], invoiceId: "old" }] };
  const state = { ...primary, history: [{ id: "period" }], periodUndo: { id: "period", before } };
  expect(previousInvoiceMatch(state, primary.arrivals, { name: "Новая.csv" })).toEqual({ previous: true, sameFile: false });
  expect(previousInvoiceMatch(state, [{ ...primary.arrivals[0], price: "999" }], { name: "приход.csv" })).toBeNull();
  expect(previousInvoiceMatch({ ...state, periodUndo: null }, primary.arrivals, { name: "Новая.csv" })).toBeNull();
});
