// @vitest-environment jsdom
/* ══════════════════════════════════════════════════════════
   Прогон интерфейса целиком: онбординг → импорт → остатки →
   закрытие периода → отчёт → удаление профиля.

   Это jsdom, а не настоящий браузер: разметка и события реальные,
   раскладки и отрисовки нет. Ширину 375 px здесь проверить нельзя.

   Тесты используют тот же пакет PDF.js, что и приложение.

   fetch замокан: приложение не должно стучаться в живую админку TBF.
   ══════════════════════════════════════════════════════════ */
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { act, render, screen, fireEvent, within, waitFor, cleanup } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import fs from "node:fs";
import path from "node:path";
import { webcrypto } from "node:crypto";
import App from "./App.jsx";
import { DEFAULTS } from "./calc.js";
import { exportCalculations } from "./stations.js";

const pdfFixture = vi.hoisted(() => ({ open: null }));
vi.mock("./pdf-engine.js", () => ({ openPdf: buffer => pdfFixture.open(buffer) }));

const KEY = "foodcost:station:v3";
const ROOT = path.resolve(__dirname, "..");
const XLSX_FILE = path.join(ROOT, "test-nakladnaya.xlsx");
const PDF_FILE = path.join(ROOT, "test-nakladnaya.pdf");

const PROFILE = {
  venue: "Nebo Lounge", role: "Управляющий", name: "Карен",
  phone: "+79000000000", consent: true, tgId: null, tgUser: null,
  createdAt: "2026-03-01T00:00:00.000Z",
};

/* ── вспомогательное ──────────────────────────────────── */

let fetchMock;

beforeEach(() => {
  localStorage.clear();
  fetchMock = vi.fn(() => Promise.resolve({ ok: true, json: () => Promise.resolve({ ok: true }) }));
  vi.stubGlobal("fetch", fetchMock);
  vi.spyOn(window, "confirm").mockReturnValue(true);
  vi.spyOn(window, "scrollTo").mockImplementation(() => {});
  Object.defineProperty(navigator, "clipboard", {
    value: { writeText: vi.fn(() => Promise.resolve()) },
    configurable: true, writable: true,
  });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  pdfFixture.open = null;
});

const seed = (patch = {}) =>
  localStorage.setItem(KEY, JSON.stringify({ ...DEFAULTS, profile: PROFILE, seenDemo: true, ...patch }));

/* Приложение читает хранилище асинхронно — ждём, пока отрисуется главный экран */
const boot = async () => {
  const r = render(<App />);
  await screen.findByRole("button", { name: "Профиль" });
  return r;
};

const fileFrom = (p, type) => {
  const buf = fs.readFileSync(p);
  const file = new File([buf], path.basename(p), { type });
  // jsdom не всегда даёт Blob.arrayBuffer — подстрахуемся
  if (typeof file.arrayBuffer !== "function") {
    file.arrayBuffer = () => Promise.resolve(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength));
  }
  return file;
};

const upload = (container, accept, file) => {
  const input = container.querySelector(`input[type="file"][accept="${accept}"]`);
  expect(input, `нет file input с accept="${accept}"`).toBeTruthy();
  fireEvent.change(input, { target: { files: [file] } });
};

/* Ручной приход: партия задаётся отдельно, здесь только название + плюс */
const addFlavor = (name) => {
  fireEvent.change(screen.getByPlaceholderText("Название аромата"), { target: { value: name } });
  fireEvent.click(screen.getByRole("button", { name: "Добавить аромат" }));
};

/* Поле по подписи.
   У Field единица измерения лежит внутри <label>, поэтому точное совпадение
   не работает («Сколько пришло» + «г»). Ищем по началу строки. */
const fieldByLabel = (label) =>
  screen.getByLabelText(new RegExp("^" + label.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));

/* Сумма всех строк превью «Нашлось позиций» — вытаскиваем из подписей «N г · M ₽» */
const previewTotals = (container) => {
  const rows = [...container.querySelectorAll(".row .lb.two small")];
  let grams = 0, rub = 0, count = 0;
  rows.forEach((el) => {
    const m = el.textContent.match(/^([\d\s ]+)\s*г\s*·\s*([\d\s ]+)\s*₽$/);
    if (m) {
      grams += Number(m[1].replace(/[\s ]/g, ""));
      rub += Number(m[2].replace(/[\s ]/g, ""));
      count++;
    }
  });
  return { grams, rub, count };
};

/* ═══════════════════ 1. Онбординг ═══════════════════ */

describe("онбординг", () => {
  it("даёт проверить расчёт с примером до заполнения профиля", async () => {
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: "Попробовать расчёт" }));
    expect(screen.getByText("256,5 ₽")).toBeVisible();
    fireEvent.change(fieldByLabel("Закладка в примере"), { target: { value: "20" } });
    expect(screen.getByText("224,5 ₽")).toBeVisible();
    expect(screen.getByRole("button", { name: "Начать считать" })).toBeDisabled();
    expect(localStorage.getItem(KEY)).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("не пускает дальше, пока не заполнены все поля и согласие", async () => {
    render(<App />);
    const cta = await screen.findByRole("button", { name: "Начать считать" });
    expect(cta).toBeDisabled();

    fireEvent.change(fieldByLabel("Заведение"), { target: { value: "Nebo Lounge" } });
    expect(cta).toBeDisabled();
    fireEvent.change(fieldByLabel("Как вас зовут"), { target: { value: "Карен" } });
    expect(cta).toBeDisabled();
    fireEvent.change(fieldByLabel("Телефон"), { target: { value: "+79000000000" } });
    expect(cta, "без галочки согласия кнопка должна оставаться серой").toBeDisabled();

    fireEvent.click(screen.getByText(/Согласен передать заведение/));
    expect(cta).toBeEnabled();
  });

  it("короткий телефон не проходит", async () => {
    render(<App />);
    const cta = await screen.findByRole("button", { name: "Начать считать" });
    fireEvent.change(fieldByLabel("Заведение"), { target: { value: "X" } });
    fireEvent.change(fieldByLabel("Как вас зовут"), { target: { value: "Y" } });
    fireEvent.change(fieldByLabel("Телефон"), { target: { value: "+7900" } });
    fireEvent.click(screen.getByText(/Согласен передать заведение/));
    expect(cta).toBeDisabled();
  });

  it("после заполнения открывает шаг 1 и показывает дефолтные 256,5 ₽", async () => {
    render(<App />);
    const cta = await screen.findByRole("button", { name: "Начать считать" });
    fireEvent.change(fieldByLabel("Заведение"), { target: { value: "Nebo Lounge" } });
    fireEvent.change(fieldByLabel("Как вас зовут"), { target: { value: "Карен" } });
    fireEvent.change(fieldByLabel("Телефон"), { target: { value: "+79000000000" } });
    fireEvent.click(screen.getByText(/Согласен передать заведение/));
    fireEvent.click(cta);

    await screen.findByText("Food Cost", { exact: true });
    expect(screen.getByText("Один кальян обходится вам в")).toBeTruthy();
    expect(screen.getAllByText("256,5").length).toBeGreaterThan(0);
    // новый пользователь начинает с первого шага, а не с середины
    expect(screen.getByText("Внесите накладные")).toBeTruthy();
  });

  it("профиль из хранилища пропускает онбординг", async () => {
    seed();
    await boot();
    expect(screen.queryByRole("button", { name: "Начать считать" })).toBeNull();
  });
});

/* ═══════════════════ 1а. Навигация по шагам ═══════════════════ */

describe("навигация", () => {
  it("кнопки «Далее» ведут по шагам 1 → 2 → 3 → 4", async () => {
    seed();
    await boot();
    fireEvent.click(screen.getByRole("button", { name: "1 Приход" }));
    await screen.findByText("Внесите накладные");

    fireEvent.click(screen.getByRole("button", { name: "Далее: пересчитать полку" }));
    await screen.findByText("Пересчитайте полку");

    fireEvent.click(screen.getByRole("button", { name: "Далее: проверить расчёт" }));
    await screen.findByText("Проверьте параметры станции");

    fireEvent.click(screen.getByRole("button", { name: "Далее: собрать отчёт" }));
    await screen.findByText("Отчитайтесь");
  });

  it("смена шага возвращает страницу к началу", async () => {
    seed();
    await boot();
    fireEvent.click(screen.getByRole("button", { name: "2 Остатки" }));
    expect(window.scrollTo).toHaveBeenCalledWith(0, 0);
  });
});

/* ═══════════════════ 2. Импорт накладной Excel ═══════════════════ */

describe("импорт накладной .xlsx", () => {
  describe("сверка позиций до прихода", () => {
    const start = async rows => {
      seed();
      const { container } = await boot();
      fireEvent.click(screen.getByText("1 Приход"));
      const text = rows.join("\n");
      const file = new File([text], "полка.csv", { type: "text/csv" });
      file.arrayBuffer = async () => new TextEncoder().encode(text).buffer;
      upload(container, ".xlsx,.xls,.csv", file);
      await screen.findByText("Что в каких колонках");
      fireEvent.click(screen.getByText("Показать, что получилось"));
      return screen.findByRole("region", { name: `Нашлось позиций: ${rows.length - 1}` });
    };

    it("показывает бренд даже на коротком списке без лишних элементов управления", async () => {
      const card = await start(["Товар;Бренд;Вес, г;Сумма", "Мята;Север;50;450", "Мята;Юг;125;1510"]);
      expect(within(card).getByText("Север").closest(".row")).toHaveTextContent("50 г · 450 ₽");
      expect(within(card).getByText("Юг").closest(".row")).toHaveTextContent("125 г · 1 510 ₽");
      expect(within(card).queryByLabelText("Найти в накладной")).toBeNull();
      expect(within(card).queryByRole("combobox")).toBeNull();
    });

    it("даёт просмотреть все страницы, сохраняет все позиции в исходном порядке при активном поиске", async () => {
      const card = await start(["Товар;Бренд;Вес, г;Цена за 50 г", "Мята;Север;50;450,25",
        ...Array.from({ length: 81 }, (_, i) => `Аромат ${i + 2};Восток;50;500`), "Мята;Южный берег;125;610,25"]);
      const view = within(card);
      const page = view.getByRole("combobox", { name: "Показать позиции" });
      const search = value => fireEvent.change(view.getByLabelText("Найти в накладной"), { target: { value } });
      const rows = () => card.querySelectorAll(".lb.two");
      expect(rows()).toHaveLength(40);
      expect(page.options).toHaveLength(3);
      fireEvent.click(view.getByText("Дальше · позиции 41–80"));
      expect(page).toHaveFocus();
      expect(rows()[0]).toHaveTextContent("Аромат 41");
      expect(rows()).toHaveLength(40);
      fireEvent.change(page, { target: { value: "2" } });
      expect(rows()).toHaveLength(3);
      expect(rows()[2]).toHaveTextContent("Южный берег");
      expect(rows()[2]).toHaveTextContent("125 г · 1 525,63 ₽");
      search("нет в файле");
      expect(rows()).toHaveLength(0);
      expect(card).toHaveTextContent("Нет совпадений");
      fireEvent.click(view.getByText("Сбросить поиск"));
      expect(rows()[0]).toHaveTextContent("Север");
      search("бЕрег  МЯТА");
      expect(rows()).toHaveLength(1);
      expect(rows()[0]).toHaveTextContent("Южный берег");
      expect(card).toHaveTextContent("Поиск только для сверки. К приходу — 83 позиции.");
      expect(card).toHaveTextContent("42 475,88 ₽");
      expect(JSON.parse(localStorage.getItem(KEY)).arrivals).toEqual([]);
      fireEvent.click(view.getByText("Добавить всё в приход"));
      await waitFor(() => expect(JSON.parse(localStorage.getItem(KEY)).arrivals).toHaveLength(83));
      const saved = JSON.parse(localStorage.getItem(KEY)).arrivals;
      expect(saved[0]).toMatchObject({ brand: "Север", price: "450.25" });
      expect(saved[82]).toMatchObject({ brand: "Южный берег", grams: "125", price: "1525.63" });
      expect(screen.getByLabelText("Аромат в строке поставки").list.options).toHaveLength(82);
    });

    it("поиск не скрывает конфликт веса, при смене колонок сбрасывает фильтр и подтверждение", async () => {
      const card = await start(["Товар;Бренд;Кол-во, шт;Вес пачки, г;Цена;Вес, г",
        ...Array.from({ length: 40 }, (_, i) => `Аромат ${i + 1};Север;1;50;500;50`), "Слива;Юг;2;125;600;240"]);
      const view = within(card);
      fireEvent.click(view.getByText("Дальше · позиция 41"));
      expect(view.getByText("Слива").closest(".row")).toHaveTextContent("2 × 125 г");
      fireEvent.change(view.getByLabelText("Найти в накладной"), { target: { value: "Север" } });
      expect(view.getByRole("status")).toHaveTextContent("Слива");
      expect(view.getByRole("button", { name: "Добавить всё в приход" })).toBeDisabled();
      fireEvent.click(view.getByRole("checkbox", { name: "Использовать рассчитанный вес" }));
      fireEvent.click(view.getByText("Изменить колонки"));
      fireEvent.click(screen.getByText("Показать, что получилось"));
      expect(screen.getByLabelText("Найти в накладной")).toHaveValue("");
      expect(screen.getByRole("button", { name: "Добавить всё в приход" })).toBeDisabled();
    });
  });

  it("цена за указанную порцию сохраняет выбор при возврате из предпросмотра", async () => {
    seed();
    const { container } = await boot();
    fireEvent.click(screen.getByText("1 Приход"));
    const text = "Товар;Вес, г;Цена за 50 г;Цена за 0 г\nГруша;150;610,25;610,25";
    const file = new File([text], "test.csv", { type: "text/csv" });
    file.arrayBuffer = async () => new TextEncoder().encode(text).buffer;
    upload(container, ".xlsx,.xls,.csv", file);
    await screen.findByText("Что в каких колонках");
    const selectPrice = value => fireEvent.change(fieldByLabel("Как указана цена"), { target: { value } });
    const preview = () => fireEvent.click(screen.getByText("Показать, что получилось"));
    const back = () => fireEvent.click(screen.getByText("Изменить колонки"));
    const custom = fieldByLabel("Как указана цена").value;
    expect(fieldByLabel("Как указана цена").selectedOptions[0].textContent).toBe("За 50 г");
    fireEvent.change(fieldByLabel("Сумма или цена"), { target: { value: "3" } });
    preview();
    expect(screen.getByRole("status")).toHaveTextContent("Как указана цена");
    expect(JSON.parse(localStorage.getItem(KEY)).arrivals).toEqual([]);
    selectPrice("customMass");
    const weight = () => fieldByLabel("Вес для цены");
    fireEvent.change(weight(), { target: { value: "6 2,5" } });
    preview();
    expect(screen.getByRole("status")).toHaveTextContent("граммах");
    expect(weight()).toHaveValue("6 2,5");
    fireEvent.change(weight(), { target: { value: "62,5" } });
    preview();
    expect(screen.getByText("150 г · 1 464,6 ₽")).toBeInTheDocument();
    expect(screen.getByText("По колонке «Цена за 0 г»")).toBeInTheDocument();
    expect(screen.getByText("Цена за 62,5 г · вручную")).toBeInTheDocument();
    back();
    expect(weight()).toHaveValue("62,5");
    fireEvent.change(fieldByLabel("Сумма или цена"), { target: { value: "2" } });
    expect(fieldByLabel("Как указана цена")).toHaveValue(custom);
    selectPrice("customMass");
    expect(weight()).toHaveValue("");
    selectPrice("total");
    preview();
    expect(screen.getByText("150 г · 610,25 ₽")).toBeInTheDocument();
    back();
    expect(fieldByLabel("Как указана цена")).toHaveValue("total");
    selectPrice(custom);
    preview();
    expect(screen.getByText("150 г · 1 830,75 ₽")).toBeInTheDocument();
    expect(screen.getByText("По колонке «Цена за 50 г»")).toBeInTheDocument();
    fireEvent.click(screen.getByText("Добавить всё в приход"));
    await waitFor(() => expect(JSON.parse(localStorage.getItem(KEY)).arrivals).toMatchObject([
      { name: "Груша", grams: "150", price: "1830.75" },
    ]));
  });

  it("возвраты в накладной не попадают в приход и не меняют сохранённую поставку", async () => {
    seed({ arrivals: [{ id: "original", name: "Лайм", grams: "50", price: "100" }] });
    const { container } = await boot();
    fireEvent.click(screen.getByText("1 Приход"));
    const load = async (rows) => {
      const text = "Товар;Операция;Вес, кг;Скидка, %;Сумма со скидкой\n" + rows;
      const file = new File([text], "test.csv", { type: "text/csv" });
      file.arrayBuffer = async () => new TextEncoder().encode(text).buffer;
      upload(container, ".xlsx,.xls,.csv", file);
      await screen.findByText("Что в каких колонках");
      fireEvent.click(screen.getByText("Показать, что получилось"));
    };
    await load("Яблоко;Приход;0,1875;10;337,50\nЯблоко;Возврат поставщику;0,0625;10;112,50");
    expect(screen.getByRole("status")).toHaveTextContent("Позиция 2 «Яблоко»");
    expect(screen.queryByText("Добавить всё в приход")).toBeNull();
    expect(JSON.parse(localStorage.getItem(KEY)).arrivals).toMatchObject([{ id: "original" }]);
    fireEvent.click(screen.getByText("Отменить"));
    await load("Яблоко;Приход;0,125;10;225");
    fireEvent.click(screen.getByText("Добавить всё в приход"));
    await waitFor(() => expect(JSON.parse(localStorage.getItem(KEY)).arrivals).toMatchObject([
      { name: "Яблоко", grams: "125", price: "225" }, { id: "original" },
    ]));
  });

  it("скидки в накладной оставляют ручной выбор неизвестного итога и показывают его источник", async () => {
    seed();
    const { container } = await boot();
    fireEvent.click(screen.getByText("1 Приход"));
    const text = "Товар;Вес, г;Сумма скидки;Оплачено, ₽\nЛайм;125;59,99;539,98";
    const file = new File([text], "test.csv", { type: "text/csv" });
    file.arrayBuffer = async () => new TextEncoder().encode(text).buffer;
    upload(container, ".xlsx,.xls,.csv", file);
    await screen.findByText("Что в каких колонках");
    const amount = fieldByLabel("Сумма или цена");
    expect(amount).toHaveValue("");
    expect(fieldByLabel("Название")).toHaveValue("0");
    fireEvent.change(amount, { target: { value: "2" } });
    fireEvent.click(screen.getByText("Показать, что получилось"));
    expect(screen.getByRole("status")).toHaveTextContent("после скидки");
    expect(screen.queryByText("Добавить всё в приход")).toBeNull();
    fireEvent.change(amount, { target: { value: "3" } });
    fireEvent.click(screen.getByText("Показать, что получилось"));
    const preview = await screen.findByRole("region", { name: "Нашлось позиций: 1" });
    expect(preview).toHaveTextContent("«Оплачено, ₽»");
    expect(preview).toHaveTextContent("539,98 ₽");
  });

  it("просит проверить разный вес перед записью и сбрасывает согласие после смены колонок", async () => {
    seed();
    const { container } = await boot();
    fireEvent.click(screen.getByText("1 Приход"));
    const text = "Товар;Кол-во, шт;Вес пачки, г;Цена;Вес, г\nМанго;2;125;610,25;240";
    const file = new File([text], "test.csv", { type: "text/csv" });
    file.arrayBuffer = async () => new TextEncoder().encode(text).buffer;
    upload(container, ".xlsx,.xls,.csv", file);
    const show = () => fireEvent.click(screen.getByText("Показать, что получилось"));
    const approve = () => screen.getByRole("checkbox", { name: "Использовать рассчитанный вес" });
    const add = () => screen.getByRole("button", { name: "Добавить всё в приход" });
    await screen.findByText("Что в каких колонках");
    show();
    expect(screen.getByRole("status")).toHaveTextContent("Манго");
    expect(screen.getByRole("status")).toHaveTextContent("250 г, в файле 240 г");
    expect(add()).toBeDisabled();
    fireEvent.click(approve());
    expect(add()).toBeEnabled();
    fireEvent.click(screen.getByText("Изменить колонки"));
    show();
    expect(add()).toBeDisabled();
    expect(JSON.parse(localStorage.getItem(KEY)).arrivals).toEqual([]);
    fireEvent.click(approve());
    fireEvent.click(add());
    await waitFor(() => expect(JSON.parse(localStorage.getItem(KEY)).arrivals).toMatchObject([
      { name: "Манго", grams: "250", packG: "125", price: "1220.5" },
    ]));
  });

  it("при переходе с итога на цену единицы выбирает количество и сохраняет ручную настройку", async () => {
    seed();
    const { container } = await boot();
    fireEvent.click(screen.getByText("1 Приход"));
    const text = "Товар;Ед.;Количество;Вес, г;Цена;Сумма\nЛайм;кг;0,125;125;5000,04;625,02";
    const file = new File([text], "test.csv", { type: "text/csv" });
    file.arrayBuffer = async () => new TextEncoder().encode(text).buffer;
    upload(container, ".xlsx,.xls,.csv", file);
    await screen.findByText("Что в каких колонках");
    const select = (name, value) => fireEvent.change(fieldByLabel(name), { target: { value } });
    expect(fieldByLabel("Сумма или цена")).toHaveValue("5");
    expect(fieldByLabel("Вес или количество")).toHaveValue("3");
    select("Сумма или цена", "4");
    expect(fieldByLabel("Вес или количество")).toHaveValue("2");
    expect(fieldByLabel("Единицы")).toHaveValue("row");
    fireEvent.click(screen.getByText("Показать, что получилось"));
    expect(await screen.findByRole("region", { name: "Нашлось позиций: 1" })).toHaveTextContent("625,01 ₽");
    fireEvent.click(screen.getByText("Изменить колонки"));
    select("Сумма или цена", "5");
    expect(fieldByLabel("Вес или количество")).toHaveValue("3");
    select("Вес или количество", "2");
    select("Единицы", "kg");
    select("Сумма или цена", "4");
    select("Сумма или цена", "5");
    expect(fieldByLabel("Вес или количество")).toHaveValue("2");
    expect(fieldByLabel("Единицы")).toHaveValue("kg");
    fireEvent.click(screen.getByText("Показать, что получилось"));
    expect(await screen.findByRole("region", { name: "Нашлось позиций: 1" })).toHaveTextContent("625,02 ₽");
  });

  it("единицы по строкам можно проверить, исправить вручную и вернуть до сохранения", async () => {
    seed();
    const { container } = await boot();
    fireEvent.click(screen.getByText("1 Приход"));
    const text = "Товар;Ед. изм.;Количество;Цена\nЛайм;кг;0,375;4800\nЧерника 100 г;шт;2;480\nМята;г;50;5";
    const file = new File([text], "test.csv", { type: "text/csv" });
    file.arrayBuffer = async () => new TextEncoder().encode(text).buffer;
    upload(container, ".xlsx,.xls,.csv", file);
    await screen.findByText("Что в каких колонках");
    expect(fieldByLabel("Единицы")).toHaveValue("row");
    expect(fieldByLabel("Как указана цена")).toHaveValue("unit");
    fireEvent.change(fieldByLabel("Единицы"), { target: { value: "g" } });
    expect(screen.queryByText("Фасовка")).toBeNull();
    fireEvent.change(fieldByLabel("Единицы"), { target: { value: "row" } });
    fireEvent.click(screen.getByText("Показать, что получилось"));
    await screen.findByText("Нашлось позиций: 3");
    expect(previewTotals(container)).toMatchObject({ grams: 625, rub: 3010 });
    fireEvent.click(screen.getByText("Добавить всё в приход"));
    await waitFor(() => expect(JSON.parse(localStorage.getItem(KEY)).arrivals).toMatchObject([
      { grams: "375", price: "1800" }, { grams: "200", price: "960", packG: "100" }, { grams: "50", price: "250" },
    ]));
  });

  it("показывает фасовку по строкам и сохраняет вес пачек в приходе после повторного выбора", async () => {
    seed();
    const { container } = await boot();
    fireEvent.click(screen.getByRole("button", { name: "1 Приход" }));
    const text = "Товар;Вес пачки, г;Количество;Сумма\nЛайм;100;6;4800,25\nСлива;250;2;3000";
    const file = new File([text], "поставка.csv", { type: "text/csv" });
    file.arrayBuffer = async () => new TextEncoder().encode(text).buffer;
    upload(container, ".xlsx,.xls,.csv", file);
    await screen.findByText("Что в каких колонках");
    expect(fieldByLabel("Вес или количество")).toHaveValue("2");
    expect(fieldByLabel("Фасовка")).toHaveValue("1");
    fireEvent.click(screen.getByText("Показать, что получилось"));
    await screen.findByText("Нашлось позиций: 2");
    expect(screen.getByRole("region", { name: "Нашлось позиций: 2" })).toHaveFocus();
    expect(screen.getByText("6 × 100 г")).toBeVisible();
    expect(screen.getByText("2 × 250 г")).toBeVisible();
    fireEvent.click(screen.getByText("Изменить колонки"));
    expect(screen.getByRole("region", { name: "Что в каких колонках" })).toHaveFocus();
    fireEvent.change(fieldByLabel("Фасовка"), { target: { value: "" } });
    expect(fieldByLabel("Вес одной пачки")).toBeVisible();
    fireEvent.change(fieldByLabel("Фасовка"), { target: { value: "1" } });
    fireEvent.click(screen.getByText("Показать, что получилось"));
    fireEvent.click(screen.getByText("Добавить всё в приход"));
    await screen.findByText("Накладные за период · 1");
    await waitFor(() => expect(JSON.parse(localStorage.getItem(KEY)).arrivals).toMatchObject([
      { name: "Лайм", grams: "600", price: "4800.25", packG: "100" },
      { name: "Слива", grams: "500", price: "3000", packG: "250" },
    ]));
    expect(screen.getByText(/^2 поз\. .*7\s?800,25 ₽/)).toBeVisible();
  });

  it("находит 8 позиций, «Итого» и НДС в них не попадают", async () => {
    seed();
    const { container } = await boot();
    fireEvent.click(screen.getByRole("button", { name: "1 Приход" }));

    upload(container, ".xlsx,.xls,.csv", fileFrom(XLSX_FILE, "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"));
    await screen.findByText("Что в каких колонках");

    fireEvent.click(screen.getByRole("button", { name: "Показать, что получилось" }));
    await screen.findByText(/Нашлось позиций: 8/);

    const { count } = previewTotals(container);
    expect(count).toBe(8);
    expect(screen.queryByText(/Итого/)).toBeNull();
    expect(screen.queryByText(/НДС/)).toBeNull();
  });

  it("ИНН и реквизиты поставщика не превращаются в позиции", async () => {
    seed();
    const { container } = await boot();
    fireEvent.click(screen.getByRole("button", { name: "1 Приход" }));
    upload(container, ".xlsx,.xls,.csv", fileFrom(XLSX_FILE, "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"));
    await screen.findByText("Что в каких колонках");
    fireEvent.click(screen.getByRole("button", { name: "Показать, что получилось" }));
    await screen.findByText(/Нашлось позиций: 8/);
    expect(screen.queryByText(/7701234567/)).toBeNull();
    const preview = screen.getByText(/Нашлось позиций: 8/).closest("section");
    const titles = [...preview.querySelectorAll("div.row .lb.two b")].map(item => item.textContent);
    expect(titles).toHaveLength(8);
    expect(titles.every(title => !title.startsWith("Поставщик"))).toBe(true);
  });

  it("автоугадывание колонок: «Сумма по строке» встаёт на «Сумма, ₽», а не на «Цена, ₽»", async () => {
    seed();
    const { container } = await boot();
    fireEvent.click(screen.getByRole("button", { name: "1 Приход" }));
    upload(container, ".xlsx,.xls,.csv", fileFrom(XLSX_FILE, "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"));
    await screen.findByText("Что в каких колонках");

    const selName = fieldByLabel("Название");
    const selQty = fieldByLabel("Вес или количество");
    const selSum = fieldByLabel("Сумма или цена");
    expect(selName.options[selName.selectedIndex].text).toBe("Наименование товара");
    expect(selQty.options[selQty.selectedIndex].text).toBe("Кол-во, шт");

    // «сумма» ищется раньше «цены», даже если колонка цены стоит в таблице первой
    expect(selSum.options[selSum.selectedIndex].text).toBe("Сумма, ₽");
  });

  it("по умолчанию учитывает вес пачек из названий и итог накладной", async () => {
    seed();
    const { container } = await boot();
    fireEvent.click(screen.getByRole("button", { name: "1 Приход" }));
    upload(container, ".xlsx,.xls,.csv", fileFrom(XLSX_FILE, "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"));
    await screen.findByText("Что в каких колонках");
    fireEvent.click(screen.getByRole("button", { name: "Показать, что получилось" }));
    await screen.findByText(/Нашлось позиций: 8/);
    expect(previewTotals(container)).toMatchObject({ rub: 13200, grams: 5100 });
  });

  it("если руками выбрать «Сумма, ₽» — получается 13 200 ₽", async () => {
    seed();
    const { container } = await boot();
    fireEvent.click(screen.getByRole("button", { name: "1 Приход" }));
    upload(container, ".xlsx,.xls,.csv", fileFrom(XLSX_FILE, "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"));
    await screen.findByText("Что в каких колонках");

    const selSum = fieldByLabel("Сумма или цена");
    const opt = [...selSum.options].find((o) => o.text === "Сумма, ₽");
    fireEvent.change(selSum, { target: { value: opt.value } });

    fireEvent.click(screen.getByRole("button", { name: "Показать, что получилось" }));
    await screen.findByText(/Нашлось позиций: 8/);
    expect(previewTotals(container).rub).toBe(13200);
  });

  it("«Добавить всё в приход» кладёт 8 ароматов на полку", async () => {
    seed();
    const { container } = await boot();
    fireEvent.click(screen.getByRole("button", { name: "1 Приход" }));
    upload(container, ".xlsx,.xls,.csv", fileFrom(XLSX_FILE, "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"));
    await screen.findByText("Что в каких колонках");
    const selSum = fieldByLabel("Сумма или цена");
    fireEvent.change(selSum, { target: { value: [...selSum.options].find((o) => o.text === "Сумма, ₽").value } });
    fireEvent.click(screen.getByRole("button", { name: "Показать, что получилось" }));
    await screen.findByText(/Нашлось позиций: 8/);
    fireEvent.click(screen.getByRole("button", { name: "Добавить всё в приход" }));

    await screen.findByText("Полка · 8 ароматов");
    expect(screen.getByText("Поставки за период · 8")).toBeTruthy();
    expect(screen.getAllByText(/Darkside Base Grape 250 г/).length).toBeGreaterThan(0);
  });

  it("узнаёт повторно загруженный файл с другим именем и позволяет убрать всю накладную", async () => {
    vi.stubGlobal("crypto", webcrypto);
    seed();
    const { container } = await boot();
    fireEvent.click(screen.getByRole("button", { name: "1 Приход" }));
    const first = fileFrom(XLSX_FILE, "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
    upload(container, ".xlsx,.xls,.csv", first);
    await screen.findByText("Что в каких колонках");
    fireEvent.click(screen.getByRole("button", { name: "Показать, что получилось" }));
    await screen.findByText("Нашлось позиций: 8");
    fireEvent.click(screen.getByRole("button", { name: "Добавить всё в приход" }));
    await screen.findByText("Накладные за период · 1");
    const second = fileFrom(XLSX_FILE, first.type);
    Object.defineProperty(second, "name", { value: "другое-имя.xlsx" });
    upload(container, ".xlsx,.xls,.csv", second);
    await screen.findByText("Что в каких колонках");
    fireEvent.click(screen.getByRole("button", { name: "Показать, что получилось" }));
    await screen.findByText("Накладная с таким содержимым уже есть в этом периоде.");
    expect(screen.queryByRole("button", { name: "Добавить всё в приход" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Отменить", exact: true }));
    fireEvent.click(screen.getByRole("button", { name: "Убрать накладную test-nakladnaya.xlsx" }));
    await screen.findByText("Полка · 0 ароматов");
    expect(screen.queryByText("Накладные за период · 1")).toBeNull();
    expect(JSON.parse(localStorage.getItem(KEY)).arrivals).toEqual([]);
  });

  it("картинка вместо накладной даёт понятную ошибку", async () => {
    seed();
    const { container } = await boot();
    fireEvent.click(screen.getByRole("button", { name: "1 Приход" }));
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10, 0, 0, 0, 13]);
    upload(container, ".xlsx,.xls,.csv", new File([png], "foto.xlsx", { type: "image/png" }));
    await screen.findByText("Не вышло");
    expect(screen.getByText(/Нужен \.xlsx, \.xls или \.csv/)).toBeTruthy();
  });

  it("показывает ошибку файла до выбора колонок, если в нём нет таблицы", async () => {
    seed();
    const { container } = await boot();
    fireEvent.click(screen.getByRole("button", { name: "1 Приход" }));
    upload(container, ".xlsx,.xls,.csv", new File([new Uint8Array([1, 2, 3, 4])], "junk.xlsx", { type: "application/octet-stream" }));

    await screen.findByText("Не вышло");
    expect(screen.getByText(/Нужен \.xlsx, \.xls или \.csv/)).toBeTruthy();
  });
});

/* ═══════════════════ 3. Импорт накладной PDF ═══════════════════ */

describe("импорт накладной .pdf", () => {
  const withPdfJs = async () => {
    const { getDocument } = await import("pdfjs-dist/legacy/build/pdf.mjs");
    pdfFixture.open = data => getDocument({ data: new Uint8Array(data), useWasm: false, useSystemFonts: true });
  };

  it("вытаскивает те же 8 позиций из текстового слоя", async () => {
    await withPdfJs();
    seed();
    const { container } = await boot();
    fireEvent.click(screen.getByRole("button", { name: "1 Приход" }));

    upload(container, "application/pdf", fileFrom(PDF_FILE, "application/pdf"));
    await screen.findByText("Что в каких колонках", {}, { timeout: 15000 });

    fireEvent.click(screen.getByRole("button", { name: "Показать, что получилось" }));
    await screen.findByText(/Нашлось позиций: 8/);
    expect(previewTotals(container).count).toBe(8);
  }, 30000);

  it("строка с ИНН, «Итого» и НДС отсеиваются", async () => {
    await withPdfJs();
    seed();
    const { container } = await boot();
    fireEvent.click(screen.getByRole("button", { name: "1 Приход" }));
    upload(container, "application/pdf", fileFrom(PDF_FILE, "application/pdf"));
    await screen.findByText("Что в каких колонках", {}, { timeout: 15000 });
    fireEvent.click(screen.getByRole("button", { name: "Показать, что получилось" }));
    await screen.findByText(/Нашлось позиций: 8/);
    expect(screen.queryByText(/7701234567/)).toBeNull();
    expect(screen.queryByText(/40702810900000012345/)).toBeNull();
    expect(screen.queryByText(/НДС/)).toBeNull();
  }, 30000);

  it("сумма по строкам сходится с накладной — 13 200 ₽", async () => {
    await withPdfJs();
    seed();
    const { container } = await boot();
    fireEvent.click(screen.getByRole("button", { name: "1 Приход" }));
    upload(container, "application/pdf", fileFrom(PDF_FILE, "application/pdf"));
    await screen.findByText("Что в каких колонках", {}, { timeout: 15000 });
    fireEvent.click(screen.getByRole("button", { name: "Показать, что получилось" }));
    await screen.findByText(/Нашлось позиций: 8/);
    expect(previewTotals(container).rub).toBe(13200);
  }, 30000);

  it("в PDF количество берётся из колонки пачек и даёт тот же вес", async () => {
    await withPdfJs();
    seed();
    const { container } = await boot();
    fireEvent.click(screen.getByRole("button", { name: "1 Приход" }));
    upload(container, "application/pdf", fileFrom(PDF_FILE, "application/pdf"));
    await screen.findByText("Что в каких колонках", {}, { timeout: 15000 });
    const selQty = fieldByLabel("Вес или количество");
    expect(selQty.options[selQty.selectedIndex].text).toMatch(/Кол-во/);
    fireEvent.click(screen.getByRole("button", { name: "Показать, что получилось" }));
    await screen.findByText(/Нашлось позиций: 8/);
    expect(previewTotals(container).grams).toBe(5100);
  }, 30000);

  describe("пустые ячейки PDF", () => {
    const header = ["Товар", "Вес, г", "Скидка", "Сумма", "НДС"];
    const lime = ["Лайм", "75,50", "", "604,00", "100,67"];
    const mango = ["Манго", "100", "20", "780,50", "130,08"];
    const open = async (rows, shift = 0, titles = header) => {
      // PDF.js emits no text item for an empty cell. The data are right-aligned.
      const items = [titles, ...rows].flatMap((row, i) => row.flatMap((str, j) => {
        if (!str) return [];
        const width = str.length * 6;
        const x = 20 + j * 100 + (j ? 60 - width : 0) + (i === 1 && j === 3 ? shift : 0);
        return [{ str, width, transform: [10, 0, 0, 10, x, 750 - i * 18] }];
      }));
      pdfFixture.open = () => ({
        promise: Promise.resolve({ numPages: 1, getPage: async () => ({ getTextContent: async () => ({ items }) }) }),
        destroy: async () => {},
      });
      seed();
      const { container } = await boot();
      fireEvent.click(screen.getByRole("button", { name: "1 Приход" }));
      upload(container, "application/pdf", fileFrom(PDF_FILE, "application/pdf"));
      await screen.findByText(/Что в каких колонках|Не вышло/);
    };
    const click = name => fireEvent.click(screen.getByRole("button", { name }));
    const saved = () => JSON.parse(localStorage.getItem(KEY)).arrivals;

    it("пропуск скидки не подставляет НДС вместо суммы в приход", async () => {
      await open([lime, mango]);
      click("Показать, что получилось");
      expect(document.querySelector(".invoice-total")).toHaveTextContent("1 384,50 ₽");
      click("Добавить всё в приход");
      expect(saved()).toHaveLength(2);
      expect(saved().find(row => row.name === "Лайм")).toMatchObject({ grams: "75.5", price: "604" });
      expect(saved().find(row => row.name === "Манго")).toMatchObject({ grams: "100", price: "780.5" });
    });

    it("сверяет с заголовком, даже если во всех строках пустует одна колонка", async () => {
      await open([lime]);
      click("Показать, что получилось");
      expect(document.querySelector(".invoice-total")).toHaveTextContent("604,00 ₽");
    });

    it("пустой заголовок скидки не переносит сумму на соседнюю колонку", async () => {
      await open([mango], 0, ["Товар", "Вес, г", "", "Сумма", "НДС"]);
      const amount = fieldByLabel("Сумма или цена");
      expect(amount.value).toBe("3");
      expect(amount.selectedOptions[0].text).toBe("Сумма");
      click("Показать, что получилось");
      expect(document.querySelector(".invoice-total")).toHaveTextContent("780,50 ₽");
      click("Добавить всё в приход");
      expect(saved()).toEqual([expect.objectContaining({ name: "Манго", price: "780.5" })]);
    });

    it("при пустой сумме не присваивает поставке соседний налог", async () => {
      await open([["Мята", "100", "25", "", "125"], mango]);
      click("Показать, что получилось");
      expect(screen.getByText(/Пропущено строк: 1/)).toBeVisible();
      click("Добавить всё в приход");
      expect(saved()).toEqual([expect.objectContaining({ name: "Манго", price: "780.5" })]);
    });

    it("при неоднозначной позиции суммы останавливает импорт до записи", async () => {
      await open([lime, mango], -50);
      expect(screen.getByText(/Не удалось сопоставить колонки PDF/)).toBeVisible();
      expect(screen.queryByText("Добавить всё в приход")).toBeNull();
      expect(saved()).toEqual([]);
    });
  });

  it("отмена длинного PDF останавливает чтение после текущей страницы", async () => {
    let finish;
    const text = new Promise(resolve => { finish = resolve; });
    const getTextContent = vi.fn(() => text);
    const getPage = vi.fn(async () => ({ getTextContent }));
    const destroy = vi.fn(async () => {});
    pdfFixture.open = () => ({ promise: Promise.resolve({ numPages: 50, getPage }), destroy });
    seed();
    const { container } = await boot();
    fireEvent.click(screen.getByRole("button", { name: "1 Приход" }));
    upload(container, "application/pdf", fileFrom(PDF_FILE, "application/pdf"));
    await waitFor(() => expect(getTextContent).toHaveBeenCalledOnce());
    fireEvent.click(screen.getByRole("button", { name: "Отменить" }));
    await act(async () => finish({ items: [] }));
    expect(destroy).toHaveBeenCalledOnce();
    expect(getPage).toHaveBeenCalledOnce();
    expect(getTextContent).toHaveBeenCalledOnce();
    expect(screen.queryByText("Не вышло")).toBeNull();
    expect(JSON.parse(localStorage.getItem(KEY)).arrivals).toEqual([]);
  });

  it("PDF без текстового слоя объясняет, что это скан", async () => {
    pdfFixture.open = () => ({
      promise: Promise.resolve({ numPages: 1, getPage: () => Promise.resolve({ getTextContent: () => Promise.resolve({ items: [] }) }) }),
      destroy: () => Promise.resolve(),
    });
    seed();
    const { container } = await boot();
    fireEvent.click(screen.getByRole("button", { name: "1 Приход" }));
    upload(container, "application/pdf", fileFrom(PDF_FILE, "application/pdf"));
    await screen.findByText("Не вышло");
    expect(screen.getByText(/это скан или фотография/)).toBeTruthy();
  });

  it("повреждённый PDF даёт свою подсказку и завершает задачу чтения", async () => {
    const destroy = vi.fn();
    pdfFixture.open = () => ({ promise: Promise.reject(new Error("Invalid PDF")), destroy });
    seed();
    const { container } = await boot();
    fireEvent.click(screen.getByRole("button", { name: "1 Приход" }));
    upload(container, "application/pdf", fileFrom(PDF_FILE, "application/pdf"));
    expect(await screen.findByText(/Проверьте, что файл открывается/)).toBeVisible();
    expect(destroy).toHaveBeenCalledOnce();
  });
});

/* ═══════════════════ 4. Ручной приход ═══════════════════ */

describe("ручной приход · партия и ароматы", () => {
  describe("защита удаления поставок", () => {
    const data = () => JSON.parse(localStorage.getItem(KEY));
    const click = name => fireEvent.click(screen.getByRole("button", { name }));
    const remove = "Убрать накладную Север.csv";
    const edit = (value = "96,88") => {
      click("Исправить поставку Лайм");
      fireEvent.change(fieldByLabel("Вес поставки"), { target: { value } });
    };
    const pending = name => {
      let finish;
      window.confirm.mockReturnValueOnce(new Promise(done => { finish = done; }));
      click(name);
      return () => act(async () => finish(true));
    };

    beforeEach(async () => {
      seed({ arrivals: [
        { id: "a", invoiceId: "first", name: "Лайм", grams: "125", price: "625" },
        { id: "b", invoiceId: "first", name: "Вишня", grams: "75.5", price: "410.75" },
        { id: "c", invoiceId: "other", name: "Манго", grams: "100", price: "500" },
      ], invoices: [{ id: "first", name: "Север.csv" }, { id: "other", name: "Парк.csv" }],
      inv: { Лайм: { end: "41,25" } } });
      await boot();
      click("1 Приход");
    });

    it("запоздалое согласие не удаляет накладную после сохранения правки строки", async () => {
      const finish = pending(remove);
      edit();
      click("Сохранить поставку");
      await finish();
      expect(data().arrivals).toHaveLength(3);
      expect(data().arrivals[0]).toMatchObject({ id: "a", grams: "96.88", invoiceId: "first" });
      expect(data().invoices).toHaveLength(2);
      expect(data().inv.Лайм.end).toBe("41,25");
      cleanup();
      await boot();
      click("1 Приход");
      expect(screen.getByRole("button", { name: remove })).toBeVisible();
      expect(data().arrivals[0].grams).toBe("96.88");
    });

    it("запоздалое согласие оставляет незаписанную правку и связанные строки", async () => {
      const finish = pending(remove);
      edit();
      await finish();
      expect(data().arrivals).toHaveLength(3);
      expect(fieldByLabel("Вес поставки")).toHaveValue("96,88");
    });

    it("при удалении нескольких строк предупреждает о правке и очищает её только после согласия", async () => {
      edit();
      window.confirm.mockReturnValueOnce(false);
      await act(async () => click(remove));
      expect(window.confirm.mock.lastCall[0]).toContain("Правки поставки");
      expect(window.confirm.mock.lastCall[0].replace(/\s+/g, " ")).toContain("2 позиции · 200,5 г · 1 035,75 ₽");
      expect(screen.getByRole("button", { name: remove })).toHaveAccessibleDescription("Есть несохранённые правки");
      expect(fieldByLabel("Вес поставки")).toHaveValue("96,88");
      await act(async () => click(remove));
      expect(data().arrivals.map(row => row.id)).toEqual(["c"]);
      expect(data().invoices.map(file => file.id)).toEqual(["other"]);
      click("Исправить поставку Манго");
      expect(fieldByLabel("Вес поставки")).toHaveValue("100");
      expect(window.confirm).toHaveBeenCalledTimes(2);
    });

    it("удаляет только выбранную накладную и сохраняет чужой черновик", async () => {
      edit();
      await act(async () => click("Убрать накладную Парк.csv"));
      expect(window.confirm).toHaveBeenCalledOnce();
      expect(window.confirm.mock.lastCall[0]).toContain("1 позиция");
      expect(window.confirm.mock.lastCall[0]).not.toContain("Правки поставки");
      expect(data().arrivals.map(row => row.id)).toEqual(["a", "b"]);
      expect(fieldByLabel("Вес поставки")).toHaveValue("96,88");
      click("Сохранить поставку");
      expect(data().arrivals[0].grams).toBe("96.88");
    });

    it("более поздний отказ отменяет раннее согласие, даже если строки те же", async () => {
      const finish = pending(remove);
      window.confirm.mockReturnValueOnce(false);
      await act(async () => click(remove));
      await finish();
      expect(data().arrivals).toHaveLength(3);
      expect(data().invoices).toHaveLength(2);
    });

    it("старый ответ не удаляет накладную после изменения количества строк", async () => {
      const finish = pending(remove);
      fireEvent.click(screen.getAllByRole("button", { name: "Удалить поставку" })[1]);
      await finish();
      expect(window.confirm).toHaveBeenCalledOnce();
      expect(data().arrivals.map(row => row.id)).toEqual(["a", "c"]);
    });

    it("подтверждение удаления одной исправляемой строки не переживает новый ввод", async () => {
      edit();
      let finish;
      window.confirm.mockReturnValueOnce(new Promise(done => { finish = done; }));
      const deleteRow = () => fireEvent.click(screen.getAllByRole("button", { name: "Удалить поставку" })[0]);
      deleteRow();
      expect(window.confirm).toHaveBeenCalledOnce();
      fireEvent.change(fieldByLabel("Вес поставки"), { target: { value: "97,01" } });
      await act(async () => finish(true));
      expect(fieldByLabel("Вес поставки")).toHaveValue("97,01");
      expect(data().arrivals).toHaveLength(3);
      await act(async () => { deleteRow(); });
      expect(data().arrivals.map(row => row.id)).toEqual(["b", "c"]);
      expect(screen.queryByText("Сохранить поставку")).toBeNull();
    });

    it("удаление из недавней партии не теряет незаписанные правки", async () => {
      fireEvent.change(fieldByLabel("Цена пачки"), { target: { value: "580" } });
      addFlavor("Мята");
      click("Исправить поставку Мята");
      fireEvent.change(fieldByLabel("Вес поставки"), { target: { value: "171,25" } });
      window.confirm.mockReturnValueOnce(false);
      await act(async () => click("Убрать"));
      expect(data().arrivals).toHaveLength(4);
      expect(fieldByLabel("Вес поставки")).toHaveValue("171,25");
      await act(async () => click("Убрать"));
      expect(data().arrivals).toHaveLength(3);
      expect(screen.queryByText("Сохранить поставку")).toBeNull();
      expect(screen.queryByText("Внесено сейчас · 1")).toBeNull();
      click("Исправить поставку Лайм");
      expect(window.confirm).toHaveBeenCalledTimes(2);
    });

    it("запоздалая очистка всех расчётов не удаляет накладные после возврата к правкам", async () => {
      edit();
      click("4 Отчёт");
      const finish = pending("Очистить расчёты");
      expect(window.confirm.mock.lastCall[0]).toContain("Правки поставки");
      click("1 Приход");
      fireEvent.change(fieldByLabel("Сумма поставки"), { target: { value: "624,85" } });
      await finish();
      expect(data().arrivals).toHaveLength(3);
      expect(data().invoices).toHaveLength(2);
      expect(fieldByLabel("Вес поставки")).toHaveValue("96,88");
      expect(fieldByLabel("Сумма поставки")).toHaveValue("624,85");
    });

    it("чистый редактор не добавляет вопросов к обычному удалению", async () => {
      edit("125,00");
      await act(async () => click(remove));
      expect(window.confirm).toHaveBeenCalledOnce();
      expect(window.confirm.mock.lastCall[0]).not.toContain("Правки поставки");
      expect(data().arrivals.map(row => row.id)).toEqual(["c"]);
      click("Исправить поставку Манго");
      click("Удалить поставку");
      expect(window.confirm).toHaveBeenCalledOnce();
      expect(data().arrivals).toHaveLength(0);
    });
  });

  describe("защита ввода прихода", () => {
    const click = name => fireEvent.click(screen.getByRole("button", { name }));
    const change = (field, value) => fireEvent.change(field, { target: { value } });
    const data = () => JSON.parse(localStorage.getItem(KEY));
    const aroma = () => screen.getByPlaceholderText("Название аромата");
    const startLine = () => {
      change(aroma(), "Манго");
      change(fieldByLabel("Вес пачки"), "75,5");
      change(fieldByLabel("Цена пачки"), "410,75");
      change(screen.getByLabelText("Пачек"), "2");
    };
    const openPark = async () => {
      click("Сменить заведение");
      await act(async () => click("Открыть Парк"));
    };
    beforeEach(async () => {
      const rows = [{ id: "r", invoiceId: "inv", name: "Лайм", grams: "125", price: "625" },
        { id: "s", name: "Вишня", grams: "80", price: "375" }];
      seed({ arrivals: rows, invoices: [{ id: "inv", name: "Смена.csv" }], inv: { Лайм: { end: "41,25" } },
        venueArchives: [{ id: "two", name: "Парк", data: { ...DEFAULTS, arrivals: rows, inv: { Лайм: { end: "11.25" } } } }] });
      await boot();
      click("1 Приход");
    });

    it("отказ от перехода оставляет новую строку, после плюса повторный вопрос не нужен", async () => {
      startLine();
      window.confirm.mockReturnValueOnce(false);
      await openPark();
      expect(window.confirm).toHaveBeenLastCalledWith(expect.stringContaining("Строка не добавится"));
      click("Вернуться к приходу");
      expect(aroma()).toHaveFocus();
      expect(aroma()).toHaveValue("Манго");
      expect(screen.getByText("2 × 75,5 г = 151 г · 821,5 ₽")).toBeVisible();
      expect(data().arrivals).toHaveLength(2);
      click("Добавить аромат");
      await openPark();
      expect(window.confirm).toHaveBeenCalledTimes(1);
      expect(data().venueId).toBe("two");
      expect(data().arrivals).toHaveLength(2);
      cleanup();
      await boot();
      click("Сменить заведение");
      click("Открыть " + PROFILE.venue);
      expect(data().arrivals).toHaveLength(3);
      expect(data().arrivals[0]).toMatchObject({ name: "Манго", grams: "151", price: "821.5" });
      expect(data().inv.Лайм.end).toBe("41,25");
    });

    it("при подтверждении отбрасывает только несохранённые данные", async () => {
      startLine();
      click("Исправить поставку Лайм");
      change(fieldByLabel("Вес поставки"), "96,88");
      await openPark();
      expect(window.confirm).toHaveBeenCalledOnce();
      expect(window.confirm.mock.lastCall[0]).toMatch(/Правки поставки.*Строка не добавится/);
      click("1 Приход");
      expect(aroma()).toHaveValue("");
      expect(data().inv.Лайм.end).toBe("11.25");
      click("Сменить заведение");
      click("Открыть " + PROFILE.venue);
      expect(data().arrivals).toHaveLength(2);
      expect(data().arrivals[0].grams).toBe("125");
      expect(data().inv.Лайм.end).toBe("41,25");
    });

    it("пустая строка и та же поставка с десятичными нулями не требуют подтверждения", async () => {
      change(aroma(), "  ");
      click("Исправить поставку Лайм");
      change(fieldByLabel("Вес поставки"), "125,00");
      change(fieldByLabel("Сумма поставки"), "625.0");
      await openPark();
      expect(window.confirm).not.toHaveBeenCalled();
      expect(data().venueId).toBe("two");
    });

    it("поздний ответ не сбрасывает новую цену партии", async () => {
      startLine();
      let finish;
      window.confirm.mockReturnValueOnce(new Promise(done => { finish = done; }));
      click("Сменить заведение");
      click("Открыть Парк");
      expect(window.confirm).toHaveBeenCalledOnce();
      click("Готово");
      change(fieldByLabel("Цена пачки"), "400,01");
      await act(async () => finish(true));
      expect(data().profile.venue).toBe(PROFILE.venue);
      expect(fieldByLabel("Цена пачки")).toHaveValue("400,01");
    });

    it("повторный клик по исправляемой строке не сбрасывает вес и цену, сохранение одно", () => {
      click("Исправить поставку Лайм");
      change(fieldByLabel("Вес поставки"), "96,88");
      change(fieldByLabel("Сумма поставки"), "510,11");
      click("Исправить поставку Лайм");
      expect(fieldByLabel("Вес поставки")).toHaveValue("96,88");
      expect(fieldByLabel("Вес поставки")).toHaveFocus();
      click("Сохранить поставку");
      expect(window.confirm).not.toHaveBeenCalled();
      expect(data().arrivals[0]).toMatchObject({ id: "r", grams: "96.88", price: "510.11", invoiceId: "inv" });
      expect(data().inv.Лайм.end).toBe("41,25");
    });

    it("переход на другую поставку требует решения, отмена исправления убирает вопрос", async () => {
      click("Исправить поставку Лайм");
      change(fieldByLabel("Вес поставки"), "96,88");
      window.confirm.mockReturnValueOnce(false);
      await act(async () => click("Исправить поставку Вишня"));
      expect(fieldByLabel("Вес поставки")).toHaveValue("96,88");
      click("Отменить исправление");
      click("Исправить поставку Вишня");
      expect(fieldByLabel("Вес поставки")).toHaveValue("80");
      await openPark();
      expect(window.confirm).toHaveBeenCalledOnce();
      expect(data().venueArchives[0].data.arrivals[0].grams).toBe("125");
    });

    it("не открывает соседнюю поставку по ответу, полученному после нового ввода", async () => {
      click("Исправить поставку Лайм");
      change(fieldByLabel("Вес поставки"), "96,88");
      let finish;
      window.confirm.mockReturnValueOnce(new Promise(done => { finish = done; }));
      click("Исправить поставку Вишня");
      expect(window.confirm).toHaveBeenCalledOnce();
      change(fieldByLabel("Вес поставки"), "97,01");
      await act(async () => finish(true));
      expect(fieldByLabel("Вес поставки")).toHaveValue("97,01");
      await act(async () => click("Исправить поставку Вишня"));
      expect(fieldByLabel("Вес поставки")).toHaveValue("80");
    });
  });

  describe("точность правки поставки", () => {
    const saved = () => JSON.parse(localStorage.getItem(KEY));
    const click = name => fireEvent.click(screen.getByRole("button", { name }));
    const change = (field, value) => fireEvent.change(field, { target: { value } });
    const save = () => screen.getByRole("button", { name: "Сохранить поставку" });
    const original = { id: "a", name: "Лайм", invoiceId: "first", grams: "75.5", price: "604" };
    beforeEach(async () => {
      seed({ arrivals: [original], invoices: [{ id: "first", name: "Север.csv" }],
        inv: { Лайм: { end: "25" } }, gramSource: "auto" });
      await boot();
      click("1 Приход");
      click("Исправить поставку Лайм");
    });

    it("не склеивает части веса и суммы, сохраняет исправленные дроби и замер", async () => {
      const grams = fieldByLabel("Вес поставки"), price = fieldByLabel("Сумма поставки");
      change(grams, "75 50");
      expect(save()).toBeDisabled();
      expect(grams).toHaveValue("75 50");
      expect(grams).toHaveAttribute("aria-invalid", "true");
      expect(grams).toHaveAccessibleDescription(/Пробел.*75,50/);
      expect(price).not.toHaveAttribute("aria-invalid");
      change(price, "604 00");
      expect(price).toHaveValue("604 00");
      expect(price).toHaveAccessibleDescription(/Пробел.*1 250,50/);
      change(grams, "75,75");
      expect(grams).not.toHaveAttribute("aria-invalid");
      expect(grams).not.toHaveAttribute("aria-describedby");
      expect(save()).toBeDisabled();
      fireEvent.click(save());
      expect(saved().arrivals).toEqual([original]);
      change(price, "1\u202f250.50");
      expect(price).not.toHaveAttribute("aria-invalid");
      expect(save()).toBeEnabled();
      fireEvent.click(save());
      cleanup();
      await boot();
      expect(saved().arrivals).toEqual([expect.objectContaining({ ...original, grams: "75.75", price: "1250.5" })]);
      expect(saved().inv.Лайм.end).toBe("25");
    });

    it("не округляет лишние знаки без согласия и оставляет прежние значения при отмене", () => {
      const grams = fieldByLabel("Вес поставки"), price = fieldByLabel("Сумма поставки");
      change(grams, "75,555");
      expect(save()).toBeDisabled();
      expect(grams).toHaveAccessibleDescription(/двух знаков/);
      change(grams, "75,50");
      change(price, "604.005");
      expect(save()).toBeDisabled();
      expect(price).toHaveValue("604.005");
      expect(price).toHaveAccessibleDescription(/двух знаков/);
      change(price, "0");
      expect(price).toHaveAccessibleDescription(/больше нуля/);
      click("Отменить исправление");
      expect(saved().arrivals).toEqual([original]);
    });

    it("ошибочная группировка с теми же цифрами тоже считается незаписанной правкой", async () => {
      change(fieldByLabel("Сумма поставки"), "6 04");
      window.confirm.mockReturnValueOnce(false);
      await act(async () => click("Убрать накладную Север.csv"));
      expect(window.confirm.mock.lastCall[0]).toContain("Правки поставки");
      expect(saved().arrivals).toEqual([original]);
      expect(fieldByLabel("Сумма поставки")).toHaveValue("6 04");
    });
  });

  it("находит старую поставку по аромату и накладной и исправляет её на месте", async () => {
    const arrivals = Array.from({ length: 121 }, (_, index) => ({ id: `row-${index}`, name: `Мята ${index}`,
      brand: "Север", grams: "250", price: "1800", ...(index === 120 ? { invoiceId: "inv-1" } : {}) }));
    seed({ arrivals, invoices: [{ id: "inv-1", name: "Закладка-ноябрь.csv" }] });
    await boot();
    fireEvent.click(screen.getByRole("button", { name: "1 Приход" }));
    expect(screen.queryByRole("button", { name: "Исправить поставку Мята 120" })).toBeNull();
    fireEvent.change(fieldByLabel("Найти поставку"), { target: { value: "мята ноябрь" } });
    fireEvent.click(screen.getByRole("button", { name: "Исправить поставку Мята 120" }));
    fireEvent.change(fieldByLabel("Вес поставки"), { target: { value: "0" } });
    expect(screen.getByRole("button", { name: "Сохранить поставку" })).toBeDisabled();
    fireEvent.change(fieldByLabel("Вес поставки"), { target: { value: "120,5" } });
    fireEvent.change(fieldByLabel("Сумма поставки"), { target: { value: "1200" } });
    fireEvent.click(screen.getByRole("button", { name: "Сохранить поставку" }));
    expect(screen.getByText("Поставка исправлена")).toBeVisible();
    const saved = JSON.parse(localStorage.getItem(KEY));
    expect(saved.arrivals).toHaveLength(121);
    expect(saved.arrivals[120]).toMatchObject({ id: "row-120", grams: "120.5", price: "1200", invoiceId: "inv-1", correctedAt: expect.any(String) });
    expect(saved.arrivals[119]).toEqual(arrivals[119]);
    expect(fetchMock).not.toHaveBeenCalled();
  }, 12_000);

  it("добавляет аромат из партии и показывает цену грамма", async () => {
    seed();
    await boot();
    fireEvent.click(screen.getByRole("button", { name: "1 Приход" }));

    fireEvent.change(fieldByLabel("Вес пачки"), { target: { value: "250" } });
    fireEvent.change(fieldByLabel("Цена пачки"), { target: { value: "1900" } });
    expect(screen.getByText("Грамм выходит")).toBeTruthy();
    expect(within(screen.getByText("Грамм выходит").closest(".row")).getByText("7,60 ₽")).toBeTruthy();

    addFlavor("Grape");
    await screen.findByText("Полка · 1 аромат");
    expect(screen.getByText("Внесено сейчас · 1")).toBeTruthy();
    expect(screen.getAllByText("7,60 ₽/г").length).toBeGreaterThan(0);
  });

  it("количество пачек умножает и вес, и деньги", async () => {
    seed();
    await boot();
    fireEvent.click(screen.getByRole("button", { name: "1 Приход" }));
    fireEvent.change(fieldByLabel("Вес пачки"), { target: { value: "250" } });
    fireEvent.change(fieldByLabel("Цена пачки"), { target: { value: "475" } });
    fireEvent.change(screen.getByLabelText("Пачек"), { target: { value: "4" } });

    expect(screen.getByText("4 × 250 г = 1 000 г · 1 900 ₽")).toBeTruthy();
    addFlavor("Darkside Base Grape");
    await screen.findByText("Полка · 1 аромат");
    const row = screen.getByText("Внесено сейчас · 1").closest(".row");
    expect(within(row).getByText("1 000 г · 1 900 ₽")).toBeTruthy();
  });

  it("Enter в поле названия добавляет аромат", async () => {
    seed();
    await boot();
    fireEvent.click(screen.getByRole("button", { name: "1 Приход" }));
    fireEvent.change(fieldByLabel("Цена пачки"), { target: { value: "1900" } });
    const nameInput = screen.getByPlaceholderText("Название аромата");
    fireEvent.change(nameInput, { target: { value: "Mint" } });
    fireEvent.keyDown(nameInput, { key: "Enter" });
    await screen.findByText("Полка · 1 аромат");
    expect(nameInput.value, "поле должно очиститься под следующий аромат").toBe("");
  });

  it("плюс не активен без названия и без цены пачки", async () => {
    seed();
    await boot();
    fireEvent.click(screen.getByRole("button", { name: "1 Приход" }));
    const plus = screen.getByRole("button", { name: "Добавить аромат" });
    expect(plus).toBeDisabled();                                   // цены пачки нет

    fireEvent.change(fieldByLabel("Цена пачки"), { target: { value: "1900" } });
    expect(plus, "названия всё ещё нет").toBeDisabled();

    fireEvent.change(screen.getByPlaceholderText("Название аромата"), { target: { value: "Grape" } });
    expect(plus).toBeEnabled();

    fireEvent.change(fieldByLabel("Вес пачки"), { target: { value: "0" } });
    expect(plus, "нулевой вес пачки").toBeDisabled();
  });

  it("несколько ароматов подряд копятся в списке партии", async () => {
    seed();
    await boot();
    fireEvent.click(screen.getByRole("button", { name: "1 Приход" }));
    fireEvent.change(fieldByLabel("Цена пачки"), { target: { value: "500" } });
    addFlavor("Grape");
    addFlavor("Mint");
    addFlavor("Lemon");
    await screen.findByText("Полка · 3 аромата");
    const row = screen.getByText("Внесено сейчас · 3").closest(".row");
    expect(within(row).getByText("750 г · 1 500 ₽")).toBeTruthy();
  });

  it("аромат можно убрать из партии", async () => {
    seed();
    await boot();
    fireEvent.click(screen.getByRole("button", { name: "1 Приход" }));
    fireEvent.change(fieldByLabel("Цена пачки"), { target: { value: "500" } });
    addFlavor("Grape");
    addFlavor("Mint");
    await screen.findByText("Внесено сейчас · 2");
    fireEvent.click(screen.getAllByRole("button", { name: "Убрать" })[0]);
    await screen.findByText("Внесено сейчас · 1");
    expect(screen.getByText("Полка · 1 аромат")).toBeTruthy();
  });

  it("бренд подставляется чипом и запоминается из прошлых приходов", async () => {
    seed({ arrivals: [{ id: "a1", name: "Grape", brand: "Darkside", grams: "250", price: "1900" }] });
    await boot();
    fireEvent.click(screen.getByRole("button", { name: "1 Приход" }));
    const chip = screen.getByRole("button", { name: "Darkside" });
    fireEvent.click(chip);
    expect(fieldByLabel("Бренд")).toHaveProperty("value", "Darkside");
  });

  it("первая поставка сама переключает цену грамма на автоматическую", async () => {
    seed();
    await boot();
    fireEvent.click(screen.getByRole("button", { name: "1 Приход" }));
    fireEvent.change(fieldByLabel("Вес пачки"), { target: { value: "1000" } });
    fireEvent.change(fieldByLabel("Цена пачки"), { target: { value: "10000" } });
    addFlavor("Grape");
    await screen.findByText("Полка · 1 аромат");

    fireEvent.click(screen.getByRole("button", { name: "3 Расчёт" }));
    const pick = fieldByLabel("Цена грамма");
    expect(pick.options[pick.selectedIndex].text).toBe("Считать из таблицы");
    expect(fieldByLabel("Сколько стоит грамм")).toHaveProperty("value", "10,00");
  });

  it("поставку можно удалить", async () => {
    seed({ arrivals: [{ id: "a1", name: "Grape", brand: "", grams: "250", price: "1900" }] });
    await boot();
    fireEvent.click(screen.getByRole("button", { name: "1 Приход" }));
    await screen.findByText("Поставки за период · 1");
    fireEvent.click(screen.getByRole("button", { name: "Удалить поставку" }));
    await waitFor(() => expect(screen.queryByText("Поставки за период · 1")).toBeNull());
    expect(screen.getByText("Полка · 0 ароматов")).toBeTruthy();
  });
});

/* ═══════════════════ 5. Инвентаризация ═══════════════════ */

const TWO_FLAVORS = {
  days: "30",
  gramSource: "auto",
  arrivals: [
    { id: "a1", name: "Дешёвый", brand: "", grams: "1000", price: "5000" },
    { id: "a2", name: "Премиум", brand: "", grams: "1000", price: "15000" },
  ],
};

it("ведёт из пустого расчёта микса к приходу", async () => {
  seed({ seenDemo: true, arrivals: [], inv: {} });
  await boot();
  fireEvent.click(screen.getByRole("button", { name: "Себестоимость микса" }));
  fireEvent.click(screen.getByRole("button", { name: "Добавить ароматы в приход" }));
  expect(screen.getByRole("button", { name: "1 Приход" })).toHaveAttribute("aria-current", "step");
  expect(screen.getByText("Загрузить накладную файлом")).toBeVisible();
});

it("считает и восстанавливает черновик микса из двух точных позиций на полке", async () => {
  seed({ arrivals: [
    { id: "a1", name: "Груша", brand: "Первый", grams: "300", price: "3000" },
    { id: "a2", name: "Груша", brand: "Второй", grams: "200", price: "4000" },
  ] });
  const first = await boot();
  fireEvent.click(screen.getByRole("button", { name: "Себестоимость микса" }));
  fireEvent.change(screen.getByLabelText("Поиск аромата для микса"), { target: { value: "груша второй" } });
  fireEvent.click(screen.getByRole("button", { name: "Добавить Второй · Груша" }));
  fireEvent.change(fieldByLabel("Второй · Груша"), { target: { value: "12,0" } });
  fireEvent.click(screen.getByRole("button", { name: "Добавить аромат", exact: true }));
  fireEvent.change(screen.getByLabelText("Поиск аромата для микса"), { target: { value: "первый" } });
  fireEvent.click(screen.getByRole("button", { name: "Добавить Первый · Груша" }));
  fireEvent.change(fieldByLabel("Первый · Груша"), { target: { value: "12" } });
  expect(screen.getByText("424,5 ₽")).toBeVisible();
  expect(screen.getByText(/1.415 ₽/u)).toBeVisible();
  first.unmount();
  await boot();
  fireEvent.click(screen.getByRole("button", { name: "Себестоимость микса" }));
  expect(screen.getByText("424,5 ₽")).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "Убрать Второй · Груша из микса" }));
  expect(screen.getByText("184,5 ₽")).toBeVisible();
  expect(fetchMock).not.toHaveBeenCalled();
});

describe("запас на рецепт", () => {
  const parts = [{ key: "Лайм", label: "Лайм", grams: "12" }, { key: "Мята", label: "Мята", grams: "8.3" }];
  const menuRecipes = [{ id: "garden", name: "Сад", price: "600", parts }];
  const click = name => fireEvent.click(screen.getByRole("button", { name }));
  const showMenu = () => click("Меню чаш · 1");
  const menuRow = () => screen.getByRole("button", { name: "Открыть чашу Сад" });

  describe("черновики рецептов при смене заведения", () => {
    const data = () => JSON.parse(localStorage.getItem(KEY));
    const park = async () => {
      click("Сменить заведение");
      await act(async () => click("Открыть Парк"));
    };
    beforeEach(async () => {
      const current = { ...DEFAULTS, menuRecipes, mixQuote: parts,
        inv: { Лайм: { start: "100", end: "60" }, Мята: { start: "100", end: "24" } },
        prices: { Лайм: "6", Мята: "10" } };
      seed({ ...current, profile: PROFILE, seenDemo: true,
        venueArchives: [{ id: "two", name: "Парк", data: current }] });
      await boot();
    });

    it("после отказа сохраняет правку названия и цены только в исходном заведении", async () => {
      showMenu();
      fireEvent.click(menuRow());
      click("Изменить название и цену");
      fireEvent.change(fieldByLabel("Название чаши"), { target: { value: "Лето" } });
      fireEvent.change(fieldByLabel("Цена продажи"), { target: { value: "910" } });
      window.confirm.mockReturnValueOnce(false);
      await park();
      expect(window.confirm).toHaveBeenCalledWith(expect.stringContaining("Правки рецептов не сохранятся"));
      click("Готово");
      expect(fieldByLabel("Название чаши")).toHaveValue("Лето");
      expect(fieldByLabel("Цена продажи")).toHaveValue("910");
      click("Сохранить изменения");
      await park();
      expect(window.confirm).toHaveBeenCalledOnce();
      expect(data().venueId).toBe("two");
      expect(data().menuRecipes).toEqual(menuRecipes);
      expect(data().venueArchives[0].data.menuRecipes[0]).toMatchObject({ name: "Лето", price: "910" });
    });

    it("отмена одной формы оставляет защиту второй, явный переход отбрасывает только черновики", async () => {
      click("Себестоимость микса");
      click("Сохранить чашу в меню");
      fireEvent.change(fieldByLabel("Название чаши"), { target: { value: "Лето" } });
      window.confirm.mockReturnValueOnce(false);
      await park();
      expect(window.confirm).toHaveBeenCalledOnce();
      click("Готово");
      click("Вставить рецепт из Миксолога");
      fireEvent.change(screen.getByLabelText("Рецепт в граммах"), { target: { value: "Лайм — 16 г" } });
      click("Отменить");
      await park();
      expect(window.confirm).toHaveBeenCalledTimes(2);
      expect(data().venueId).toBe("two");
      expect(data().mixQuote).toEqual(parts);
      expect(data().venueArchives[0].data.mixQuote).toEqual(parts);
      expect(JSON.stringify(data())).not.toMatch(/Лето|Лайм — 16 г/);
      click("Сменить заведение");
      click("Открыть " + PROFILE.venue);
      expect(window.confirm).toHaveBeenCalledTimes(2);
      expect(data().menuRecipes).toEqual(menuRecipes);
    });

    it("сохраняет оба черновика при проверке прихода и отказе от смены заведения", async () => {
      showMenu();
      fireEvent.click(menuRow());
      click("Изменить название и цену");
      fireEvent.change(fieldByLabel("Цена продажи"), { target: { value: "840" } });
      click("1 Приход");
      fireEvent.change(screen.getByPlaceholderText("Название аромата"), { target: { value: "Апельсин" } });
      window.confirm.mockReturnValueOnce(false);
      await park();
      expect(window.confirm.mock.lastCall[0]).toMatch(/Строка не добавится.*Правки рецептов не сохранятся/);
      click("Вернуться к приходу");
      expect(screen.getByPlaceholderText("Название аромата")).toHaveValue("Апельсин");
      click("3 Расчёт");
      expect(fieldByLabel("Цена продажи")).toHaveValue("840");
      expect(data().menuRecipes).toEqual(menuRecipes);
    });

    it("не спрашивает о переходе, когда значения возвращены к исходным", async () => {
      showMenu();
      fireEvent.click(menuRow());
      click("Изменить название и цену");
      fireEvent.change(fieldByLabel("Цена продажи"), { target: { value: "750" } });
      fireEvent.change(fieldByLabel("Цена продажи"), { target: { value: "600" } });
      await park();
      expect(window.confirm).not.toHaveBeenCalled();
      expect(data().venueId).toBe("two");
    });
  });

  it("пересчитывает выход после замера и отличает нехватку от стоимости рецепта", async () => {
    seed({ menuRecipes, inv: { Лайм: { start: "100", end: "60" }, Мята: { start: "100", end: "8,25" } },
      prices: { Лайм: "6", Мята: "10" } });
    const app = await boot();
    showMenu();
    expect(menuRow()).toHaveAccessibleDescription("Не хватит на чашу");
    fireEvent.click(menuRow());
    const menu = within(screen.getByRole("region", { name: "Меню чаш" }));
    expect(menu.getByText(/Мята.*не хватает 0,05 г/)).toBeVisible();
    expect(menu.getByText("219,50 ₽")).toBeVisible();
    expect(menu.getByText("380,50 ₽")).toBeVisible();
    click("2 Остатки");
    fireEvent.change(screen.getByLabelText("Мята: осталось"), { target: { value: "24,9" } });
    app.unmount();
    await boot();
    showMenu();
    expect(menuRow()).toHaveAccessibleDescription("Хватит на 3 чаши");
    expect(JSON.parse(localStorage.getItem(KEY)).menuRecipes).toEqual(menuRecipes);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("из меню ведёт к замеру нужного бренда, даже если на полке есть другие ошибки", async () => {
    const key = brand => 'flavor:["Мята","' + brand + '"]';
    const south = key("Юг"), north = key("Север");
    const arrivals = Array.from({ length: 51 }, (_, i) => ({ id: String(i), name: "Аромат " + i, grams: "10", price: "100" }));
    seed({ arrivals, menuRecipes: [{ ...menuRecipes[0], parts: [{ key: south, label: "Юг · Мята", grams: "12" }] }],
      inv: { [north]: { start: "80", end: "40" }, [south]: { start: "50" }, Абрикос: { start: "1", end: "2" } },
      prices: { [south]: "7", [north]: "10" } });
    await boot();
    click("2 Остатки");
    fireEvent.change(screen.getByLabelText("Найти аромат или бренд"), { target: { value: "Аромат 5" } });
    for (const [status, value] of [["Нет замера", "60"], ["Ошибка замера", "24"]]) {
      click("3 Расчёт");
      showMenu();
      expect(menuRow()).toHaveAccessibleDescription(status);
      fireEvent.click(menuRow());
      click("К замеру ингредиента");
      const field = screen.getByLabelText("Мята · Юг: осталось");
      expect(field).toHaveFocus();
      fireEvent.change(field, { target: { value } });
    }
    click("3 Расчёт");
    showMenu();
    expect(menuRow()).toHaveAccessibleDescription("Хватит на 2 чаши");
    expect(JSON.parse(localStorage.getItem(KEY)).inv[north].end).toBe("40");
  });

  it("направляет к ошибке в начальном весе без требования заново ввести известную цену", async () => {
    seed({ menuRecipes, mixQuote: parts, inv: { Лайм: { start: "100", end: "60" }, Мята: { start: "20", end: "0" } },
      prices: { Лайм: "6", Мята: "10" } });
    await boot();
    click("2 Остатки");
    fireEvent.change(screen.getByLabelText("Мята: было"), { target: { value: "1,2,3" } });
    click("3 Расчёт");
    showMenu();
    expect(menuRow()).not.toHaveTextContent("Цена нужна");
    fireEvent.click(menuRow());
    expect(screen.queryByText("Нужна цена остатка")).toBeNull();
    click("Себестоимость микса");
    const mix = within(screen.getByRole("region", { name: "Себестоимость микса" }));
    expect(mix.queryByText("Уточнить цены остатков")).toBeNull();
    expect(mix.getByText("Проверьте вес на начало")).toBeVisible();
    fireEvent.click(mix.getByRole("button", { name: "К замеру ингредиента" }));
    expect(screen.getByLabelText("Мята: было")).toHaveFocus();
    expect(JSON.parse(localStorage.getItem(KEY)).prices.Мята).toBe("10");
  });

  it("находит нехватку и пропущенный замер за первой страницей меню без изменения рецептов", async () => {
    const regular = Array.from({ length: 21 }, (_, i) => ({ id: "p" + i, name: "Чаша " + i,
      price: "500", parts: [parts[0]] }));
    const rows = [...regular, menuRecipes[0], { id: "ice", name: "Лёд", price: "600",
      parts: [{ key: "Личи", label: "Личи", grams: "10" }] }];
    seed({ menuRecipes: rows, inv: { Лайм: { start: "100", end: "60" }, Мята: { start: "50", end: "0" },
      Личи: { start: "30" } }, prices: { Лайм: "6", Мята: "10", Личи: "0" } });
    await boot();
    click("Меню чаш · 23");
    expect(screen.queryByText("Сад")).toBeNull();
    click("Проверить запас · 2");
    expect(menuRow()).toHaveAccessibleDescription("Не хватит на чашу");
    expect(screen.getByText("Нет замера")).toBeVisible();
    expect(screen.queryByText("Чаша 0")).toBeNull();
    fireEvent.change(screen.getByLabelText("Найти чашу"), { target: { value: "Лед" } });
    expect(screen.getByText("Лёд")).toBeVisible();
    expect(screen.queryByText("Сад")).toBeNull();
    click("Все рецепты · 23");
    expect(screen.getByText("Чаша 0")).toBeVisible();
    expect(screen.getByLabelText("Найти чашу")).toHaveValue("");
    expect(JSON.parse(localStorage.getItem(KEY)).menuRecipes).toEqual(rows);
  });

  it("обновляет запас при правке граммов в миксе без списаний и не обещает выход незаконченного состава", async () => {
    const inv = { Лайм: { start: "100", end: "60" }, Мята: { start: "100", end: "24,9" } };
    seed({ inv, mixQuote: parts, prices: { Лайм: "6", Мята: "10" } });
    await boot();
    click("Себестоимость микса");
    const mix = within(screen.getByRole("region", { name: "Себестоимость микса" }));
    expect(mix.getByText("Хватит на 3 чаши")).toBeVisible();
    const field = fieldByLabel("Мята");
    fireEvent.change(field, { target: { value: "25" } });
    expect(mix.getByText("Не хватит на чашу")).toBeVisible();
    expect(mix.getByText(/не хватает 0,1 г/)).toBeVisible();
    fireEvent.change(field, { target: { value: "" } });
    expect(mix.queryByText(/хватит на/i)).toBeNull();
    expect(JSON.parse(localStorage.getItem(KEY)).inv).toEqual(inv);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

it("принимает скопированные граммы из Миксолога после сверки с полкой", async () => {
  seed({ arrivals: [
    { id: "a1", name: "Груша", brand: "Юг", grams: "200", price: "4000" },
    { id: "a2", name: "Мята", brand: "Север", grams: "300", price: "3000" },
  ] });
  await boot();
  fireEvent.click(screen.getByRole("button", { name: "Себестоимость микса" }));
  fireEvent.click(screen.getByRole("button", { name: "Вставить рецепт из Миксолога" }));
  const pasted = "Проверка\nОбщий вес 24,0 г\nМята · Север · Core — 12,0 г\nhttps://htreviews.org/mint\nГруша · Юг — 12,0 г";
  fireEvent.change(screen.getByLabelText("Рецепт в граммах"), { target: { value: pasted.replace("Груша · Юг", "Лайм · Юг") } });
  expect(screen.getByRole("button", { name: "Перенести состав" })).toBeDisabled();
  fireEvent.change(screen.getByLabelText("Рецепт в граммах"), { target: { value: pasted } });
  expect(screen.getByText("Мята · Север · Core")).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "Перенести состав" }));
  expect(screen.getByText("424,5 ₽")).toBeVisible();
  expect(JSON.parse(localStorage.getItem(KEY)).mixQuote.map(line => line.grams)).toEqual(["12", "12"]);
  expect(fetchMock).not.toHaveBeenCalled();
});

describe("инвентаризация", () => {
  it("предупреждает о несохранённых продажах и отделяет их от одноимённого меню другой точки", async () => {
    const data = { ...DEFAULTS, inv: { Мята: { start: "100", end: "60" } }, prices: { Мята: "8" },
      menuRecipes: [{ id: "m1", name: "Вечер", parts: [{ key: "Мята", label: "Мята", grams: "20" }] }],
      menuSales: { m1: "2" }, factHookahs: "2" };
    seed({ ...data, profile: PROFILE, seenDemo: true,
      venueArchives: [{ id: "other", name: "Парк", data: { ...data, menuSales: { m1: "7" }, factHookahs: "7" } }] });
    const { container } = await boot();
    const click = name => fireEvent.click(screen.getByRole("button", { name }));
    click("2 Остатки");
    click("План и факт");
    fireEvent.click(screen.getByText("Загрузить продажи из кассы"));
    const file = new File([], "sales.csv");
    file.arrayBuffer = async () => new TextEncoder().encode("Рецепт;Продано\nЧаша;4").buffer;
    upload(container, ".csv,.xls,.xlsx", file);
    fireEvent.change(await screen.findByLabelText("Рецепт для «Чаша»"), { target: { value: "m1" } });
    fireEvent.change(screen.getByLabelText("Чаш по кассе"), { target: { value: "4" } });
    window.confirm.mockReturnValueOnce(false);
    await act(async () => click("Закрыть период и начать новый"));
    expect(window.confirm).toHaveBeenLastCalledWith(expect.stringContaining("Продажи из файла не запишутся"));
    expect(screen.getByLabelText("Рецепт для «Чаша»")).toHaveValue("m1");
    click("Сменить заведение");
    await act(async () => click("Открыть Парк"));
    expect(window.confirm).toHaveBeenCalledTimes(2);
    click("2 Остатки");
    click("План и факт");
    expect(screen.queryByText("Применить продажи")).toBeNull();
    expect(screen.getByLabelText("Продано · Вечер")).toHaveValue("7");
    expect(JSON.parse(localStorage.getItem(KEY)).venueArchives[0].data).toMatchObject({ menuSales: { m1: "2" }, factHookahs: "2" });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("находит незамеренный остаток за первой страницей и не объявляет ложную экономию", async () => {
    const rows = Array.from({ length: 50 }, (_, i) => ({ id: String(i), name: "Аромат " + i, grams: "50", price: "500" }));
    const inv = Object.fromEntries(rows.map(row => [row.name, { end: "50" }]));
    inv['flavor:["Ягода","Север"]'] = { end: "50,25" };
    seed({ profile: { ...PROFILE, role: undefined }, inv, factHookahs: "10", gramsPerBowl: "20", gramSource: "manual", manualGram: "10",
      arrivals: [...rows, { id: "n", name: "Ягода", brand: "Север", grams: "100,25", price: "1002,5" },
        { id: "s", name: "Ягода", brand: "Юг", grams: "150", price: "1500" }] });
    const {container} = await boot();
    const click = name => fireEvent.click(screen.getByRole("button", { name }));
    click("2 Остатки");
    expect(screen.queryByText("Реально кладёте")).toBeNull();
    expect(screen.queryByText("За период это")).toBeNull();
    expect(screen.getByText("Всего ушло табака").closest(".row")).toHaveTextContent("50 г");
    expect(screen.getByText("Табака хватило бы на").closest(".row")).toHaveTextContent("2,5 чаши");
    expect(screen.queryByLabelText("Ягода · Юг: осталось")).toBeNull();
    click("4 Отчёт");
    expect(container.querySelector("textarea.ta").value).not.toContain("undefined");
    expect(container.querySelector("textarea.ta").value).toContain("Без замера ещё 1 аромат");
    expect(container.querySelector("textarea.ta").value).not.toContain("Факт. закладка");
    click("2 Остатки");
    fireEvent.change(screen.getByLabelText("Найти аромат или бренд"), { target: {value:"Север"} });
    expect(screen.getByText("пришло 100,25 г · ушло 50 г")).toBeTruthy();
    click("К замеру · осталось 1");
    const input = screen.getByLabelText("Ягода · Юг: осталось");
    expect(input).toHaveFocus();
    expect(input).toHaveValue("");
    fireEvent.change(input, { target: { value: "0,40" } });
    expect(screen.getByText("Реально кладёте").closest(".row")).toHaveTextContent("19,96 г");
    expect(screen.getByText("За период это").closest(".row")).toHaveTextContent("-4 ₽");
    fireEvent.change(input, { target: { value: "0" } });
    expect(input).toHaveFocus();
    expect(screen.getByText("Реально кладёте").closest(".row")).toHaveTextContent("20,0 г");
    expect(screen.queryByText(/К замеру/)).toBeNull();
    click("4 Отчёт");
    expect(container.querySelector("textarea.ta").value).toContain("Факт. закладка: 20,0 г");
    expect(container.querySelector("textarea.ta").value).not.toContain("Без замера ещё");
    expect(fetchMock).not.toHaveBeenCalled();
  });


  it("не принимает буквенный остаток за ноль и сохраняет точный вес после исправления", async () => {
    seed({ seenDemo: true, arrivals: [{ id: "one", name: "Mint", grams: "250", price: "2000" },
      { id: "two", name: "Apple", grams: "200", price: "900" }] });
    await boot();
    fireEvent.click(screen.getByRole("button", { name: "2 Остатки" }));
    const mint = screen.getByLabelText("Mint: осталось");
    fireEvent.change(mint, { target: { value: "не взвешено" } });
    fireEvent.change(screen.getByLabelText("Apple: осталось"), { target: { value: "50" } });
    expect(mint).toHaveAttribute("aria-invalid", "true");
    expect(screen.getByRole("button", { name: "Закрыть период и начать новый" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "4 Отчёт" }));
    expect(screen.getByRole("button", { name: "Отправить отчёт" })).toBeDisabled();
    const csv = decodeURIComponent(screen.getByRole("link", { name: "Скачать таблицу CSV" }).getAttribute("href"));
    expect(csv.split("\n").find(line=>line.startsWith("Mint;")).split(";").slice(5,7)).toEqual(["", ""]);
    fireEvent.click(screen.getByRole("button", { name: "Проверить остатки" }));
    fireEvent.change(screen.getByLabelText("Mint: осталось"), { target: { value: "150 г" } });
    expect(screen.getByLabelText("Mint: осталось")).not.toHaveAttribute("aria-invalid");
    fireEvent.click(screen.getByRole("button", { name: "Закрыть период и начать новый" }));
    await screen.findByText("Закрытые периоды · 1");
    const state = JSON.parse(localStorage.getItem(KEY));
    expect(state.history[0].usedG).toBe(250);
    expect(state.inv.Mint.start).toBe("150");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("отклоняет неоднозначный файл замеров, затем исправляет ошибочный остаток нулём", async () => {
    seed({ arrivals: [{ id: "a1", name: "Лайм", grams: "100", price: "800" }], inv: { Лайм: { end: "нет" } } });
    await boot();
    fireEvent.click(screen.getByRole("button", { name: "2 Остатки" }));
    const upload = csv => {
      const raw = new TextEncoder().encode(csv);
      const file = new File([raw], "shelf.csv", { type: "text/csv" });
      file.arrayBuffer = () => Promise.resolve(raw.buffer);
      fireEvent.change(screen.getByLabelText("Файл замеров"), { target: { files: [file] } });
    };
    upload("Аромат;Остаток г;Факт кг\nЛайм;90;0\n");
    expect(await screen.findByText(/один столбец.*остатк/iu)).toBeVisible();
    expect(screen.queryByRole("button", { name: "Применить замеры" })).toBeNull();
    upload("Аромат;Факт кг\nЛайм;0\n");
    expect(await screen.findByText("Исправление ошибочного замера")).toBeVisible();
    expect(screen.getByLabelText("Лайм: осталось")).toHaveValue("нет");
    fireEvent.click(screen.getByRole("button", { name: "Применить замеры" }));
    expect(screen.getByLabelText("Лайм: осталось")).toHaveValue("0");
    expect(screen.getByLabelText("Лайм: осталось")).not.toHaveAttribute("aria-invalid");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("проверяет замеры из CSV до записи и применяет только подходящие строки", async () => {
    seed({ arrivals: [{ id: "a1", name: "Мята", brand: "Север", grams: "200", price: "1600" }] });
    await boot();
    fireEvent.click(screen.getByRole("button", { name: "2 Остатки" }));
    expect(screen.getByRole("link", { name: "Скачать шаблон остатков" })).toHaveAttribute("download", "foodcost-остатки.csv");
    const raw = new TextEncoder().encode("Аромат;Бренд;Осталось г\nМята;Север;80,5\nЛимон;Север;10\n");
    const file = new File([raw], "shelf.csv", { type: "text/csv" });
    file.arrayBuffer = () => Promise.resolve(raw.buffer);
    fireEvent.change(screen.getByLabelText("Файл замеров"), { target: { files: [file] } });
    await screen.findByText("Будет обновлено");
    expect(screen.getByLabelText("Мята: осталось")).toHaveValue("");
    expect(screen.getByText(/Сначала добавьте аромат с этим брендом в полку/)).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Применить замеры" }));
    expect(screen.getByLabelText("Мята: осталось")).toHaveValue("80.5");
    expect(screen.getByText("Записано замеров: 1")).toBeVisible();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("сверяет единицы остатков до записи и сохраняет ручной замер при ошибке в строке", async () => {
    seed({ arrivals: [
      { id: "a1", name: "Лайм", grams: "125", price: "625" },
      { id: "a2", name: "Киви", grams: "100", price: "500" },
    ], inv: { Киви: { end: "24" } } });
    const first = await boot();
    fireEvent.click(screen.getByRole("button", { name: "2 Остатки" }));
    const raw = new TextEncoder().encode("Товар;Ед. изм.;Остаток\nЛайм;кг;0,0625\nКиви;шт.;1\n");
    const file = new File([raw], "shelf.csv", { type: "text/csv" });
    file.arrayBuffer = async () => raw.buffer;
    fireEvent.change(screen.getByLabelText("Файл замеров"), { target: { files: [file] } });
    await screen.findByText("Будет обновлено");
    expect(screen.getByText("Вес к записи · 62,5 г")).toBeVisible();
    expect(screen.getByText(/Киви. Укажите г или кг/)).toBeVisible();
    expect(screen.getByLabelText("Лайм: осталось")).toHaveValue("");
    fireEvent.click(screen.getByRole("button", { name: "Применить замеры" }));
    expect(screen.getByText("Записано замеров: 1")).toBeVisible();
    first.unmount();
    await boot();
    fireEvent.click(screen.getByRole("button", { name: "2 Остатки" }));
    expect(screen.getByLabelText("Лайм: осталось")).toHaveValue("62.5");
    expect(screen.getByLabelText("Киви: осталось")).toHaveValue("24");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  describe("правки во время импорта замеров", () => {
    const flavors = ["Вишня", "Киви", "Лайм", "Мята", "Манго", "Груша"];
    const csv = "Аромат;Ед.;Остаток\n" + flavors.map(name => name + ";кг;0,0625").join("\n");
    const remaining = name => screen.getByLabelText(name + ": осталось");
    const select = (text, pending = false) => {
      const bytes = new TextEncoder().encode(text);
      const file = new File([bytes], "остатки.csv", { type: "text/csv" });
      let finish;
      file.arrayBuffer = () => pending ? new Promise(resolve => { finish = resolve; }) : Promise.resolve(bytes.buffer);
      fireEvent.change(screen.getByLabelText("Файл замеров"), { target: { files: [file] } });
      return () => act(async () => { finish(bytes.buffer); });
    };
    beforeEach(() => {
      seed({ arrivals: flavors.map((name, i) => ({ id: String(i), name, grams: "125", price: "625" })),
        inv: { Манго: { end: "15" }, Груша: { end: "25" } } });
    });

    describe("замеры в разных заведениях", () => {
      const read = () => JSON.parse(localStorage.getItem(KEY));
      const click = name => fireEvent.click(screen.getByRole("button", { name }));
      const station = async (slow = false) => {
        const current = read();
        seed({ ...current, venueArchives: [{ id: "two", name: "Парк", data: {
          ...DEFAULTS, arrivals: current.arrivals, inv: { Лайм: { end: "11.25" } },
        } }] });
        await boot();
        click("2 Остатки");
        const finish = select("Аромат;Ед.;Остаток\nМанго;кг;0,0625\nЛайм;кг;0,04125", slow);
        if (!slow) await screen.findByText("Будет обновлено");
        fireEvent.change(remaining("Манго"), { target: { value: "16,75" } });
        return finish;
      };

      it("отказ от перехода оставляет файл и фокус на сверке, ручной ввод остаётся за первой точкой", async () => {
        await station();
        click("Сменить заведение");
        window.confirm.mockReturnValueOnce(false);
        await act(async () => click("Открыть Парк"));
        expect(window.confirm).toHaveBeenLastCalledWith(expect.stringContaining("Замеры из файла не запишутся"));
        const dialog = within(screen.getByRole("dialog", { name: "Заведения" }));
        expect(dialog.getByText(/41,25 г/)).toBeVisible();
        fireEvent.click(dialog.getByRole("button", { name: "Проверить замеры из файла" }));
        expect(screen.getByRole("region", { name: "Импорт замеров" })).toHaveFocus();
        click("Применить замеры");
        click("Сменить заведение");
        click("Открыть Парк");
        click("2 Остатки");
        expect(remaining("Лайм")).toHaveValue("11.25");
        expect(remaining("Манго")).toHaveValue("");
        expect(window.confirm).toHaveBeenCalledTimes(1);
        cleanup();
        await boot();
        click("Сменить заведение");
        click("Открыть " + PROFILE.venue);
        click("2 Остатки");
        expect(remaining("Манго")).toHaveValue("16,75");
        expect(remaining("Лайм")).toHaveValue("41.25");
      });

      it("ответ после закрытия окна не переключает заведение и не стирает правки", async () => {
        await station();
        click("Сменить заведение");
        let finish;
        window.confirm.mockReturnValueOnce(new Promise(done => { finish = done; }));
        click("Открыть Парк");
        expect(window.confirm).toHaveBeenCalledTimes(1);
        click("Готово");
        fireEvent.change(remaining("Груша"), { target: { value: "0" } });
        await act(async () => finish(true));
        expect(read().profile.venue).toBe(PROFILE.venue);
        expect(remaining("Груша")).toHaveValue("0");
        expect(screen.getByText("Применить замеры")).toBeVisible();
      });

      it("явный переход отменяет медленное чтение, старый файл не затрагивает те же вкусы нового заведения", async () => {
        const finish = await station(true);
        click("Сменить заведение");
        await act(async () => click("Открыть Парк"));
        expect(window.confirm).toHaveBeenCalledTimes(1);
        click("2 Остатки");
        select("Аромат;Осталось г\nЛайм;24,25");
        await screen.findByText("Будет обновлено");
        await finish();
        click("Применить замеры");
        expect(remaining("Лайм")).toHaveValue("24.25");
        expect(remaining("Манго")).toHaveValue("");
        expect(read().venueArchives[0].data.inv.Манго.end).toBe("16,75");
      });

      it("поздняя очистка предыдущего заведения не сбрасывает импорт в следующем", async () => {
        await station();
        click("Отменить импорт замеров");
        click("4 Отчёт");
        let finish;
        window.confirm.mockReturnValueOnce(new Promise(done => { finish = done; }));
        click("Очистить расчёты");
        click("Сменить заведение");
        click("Открыть Парк");
        click("2 Остатки");
        select("Аромат;Осталось г\nЛайм;24,25");
        await screen.findByText("Будет обновлено");
        await act(async () => finish(true));
        expect(read().venueId).toBe("two");
        expect(screen.queryByText("Применить замеры")).not.toBeNull();
        click("Применить замеры");
        expect(remaining("Лайм")).toHaveValue("24.25");
      });

      it("отказ от создания новой точки сохраняет название и вес в исходной", async () => {
        await station();
        click("Профиль");
        click("Заведения");
        click("Добавить заведение");
        fireEvent.change(fieldByLabel("Название или адрес"), { target: { value: "Лес" } });
        window.confirm.mockReturnValueOnce(false);
        await act(async () => click("Создать заведение"));
        expect(read().venueArchives).toHaveLength(1);
        expect(fieldByLabel("Название или адрес")).toHaveValue("Лес");
        click("Готово");
        click("Применить замеры");
        expect(remaining("Манго")).toHaveValue("16,75");
        expect(remaining("Лайм")).toHaveValue("41.25");
      });

      it("добавление отдельной копии не закрывает импорт активной точки", async () => {
        await station();
        click("Профиль");
        const text = JSON.stringify(exportCalculations({ ...DEFAULTS, profile: PROFILE }));
        const file = new File([text], "копия.json", { type: "application/json" });
        file.text = async () => text;
        fireEvent.change(screen.getByLabelText("Выбрать файл копии"), { target: { files: [file] } });
        await screen.findByText("Добавить как отдельные заведения");
        click("Добавить как отдельные заведения");
        click("Готово");
        expect(read().venueArchives).toHaveLength(2);
        expect(screen.queryByText("Применить замеры")).not.toBeNull();
        click("Применить замеры");
        expect(remaining("Манго")).toHaveValue("16,75");
        expect(remaining("Лайм")).toHaveValue("41.25");
      });
    });

    it("сохраняет новые значения, ноль и очищенное поле за пределами превью после перезагрузки", async () => {
      const first = await boot();
      fireEvent.click(screen.getByText("2 Остатки"));
      select(csv);
      await screen.findByText("Будет обновлено");
      fireEvent.change(remaining("Киви"), { target: { value: "0" } });
      fireEvent.change(remaining("Манго"), { target: { value: "" } });
      fireEvent.change(remaining("Груша"), { target: { value: "74,25" } });
      fireEvent.click(screen.getByText("Применить замеры"));
      expect(remaining("Груша")).toHaveValue("74,25");
      expect(screen.getByText("Записано замеров: 3")).toBeVisible();
      expect(screen.getByText("Сохранены ваши правки · 3")).toBeVisible();
      first.unmount();
      await boot();
      fireEvent.click(screen.getByText("2 Остатки"));
      expect(flavors.map(name => remaining(name).value)).toEqual(["62.5", "0", "62.5", "62.5", "", "74,25"]);
      select("Аромат;Осталось г\nВишня;62,5\nКиви;0\nГруша;74,25");
      expect(await screen.findByText("Совпало с полкой")).toBeVisible();
      expect(screen.getByText("Применить замеры").closest("button")).toBeDisabled();
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it("защищает правку во время чтения файла до явного повторного выбора", async () => {
      await boot();
      fireEvent.click(screen.getByText("2 Остатки"));
      const text = "Аромат;Осталось г\nМанго;60";
      const finish = select(text, true);
      fireEvent.change(remaining("Манго"), { target: { value: "20" } });
      await finish();
      expect(screen.getByText("Применить замеры").closest("button")).toBeDisabled();
      expect(screen.getByText(/Сохраним ваши правки/)).toBeVisible();
      select(text);
      await screen.findByText("Будет обновлено");
      expect(screen.queryByText(/Сохраним ваши правки/)).toBeNull();
      fireEvent.click(screen.getByText("Применить замеры"));
      expect(remaining("Манго")).toHaveValue("60");
    });

    it("отменяет медленный или неверный файл, игнорирует запоздалый результат", async () => {
      await boot();
      fireEvent.click(screen.getByText("2 Остатки"));
      const finish = select(csv, true);
      fireEvent.click(screen.getByText("Отменить импорт замеров"));
      await finish();
      expect(screen.queryByText("Будет обновлено")).toBeNull();
      select("Дата;Сумма\n1;2");
      await screen.findByText(/В таблице нужны колонки/);
      fireEvent.click(screen.getByText("Отменить импорт замеров"));
      expect(screen.queryByText(/В таблице нужны колонки/)).toBeNull();
      expect(remaining("Манго")).toHaveValue("15");
    });

    it("различает начальный вес и замер, в том числе очистку после начала ввода", async () => {
      await boot();
      fireEvent.click(screen.getByText("2 Остатки"));
      select("Аромат;Осталось г\nМята;25\nКиви;55\nЛайм;12,5");
      await screen.findByText("Будет обновлено");
      fireEvent.change(screen.getByLabelText("Мята: было"), { target: { value: "30" } });
      fireEvent.change(remaining("Киви"), { target: { value: "5" } });
      fireEvent.change(remaining("Киви"), { target: { value: "" } });
      fireEvent.change(remaining("Лайм"), { target: { value: "12,5" } });
      fireEvent.click(screen.getByText("4 Отчёт"));
      fireEvent.click(screen.getByText("2 Остатки"));
      expect(screen.getByText("Сохраним ваши правки · 1")).toBeVisible();
      expect(screen.getByText("Совпало с полкой")).toBeVisible();
      fireEvent.click(screen.getByText("Применить замеры"));
      expect(screen.getByLabelText("Мята: было")).toHaveValue("30");
      expect(remaining("Мята")).toHaveValue("25");
      expect(remaining("Киви")).toHaveValue("");
      expect(remaining("Лайм")).toHaveValue("12,5");
    });

    it("не показывает черновик замеров удалённого профиля новому владельцу полки", async () => {
      await boot();
      fireEvent.click(screen.getByText("2 Остатки"));
      select(csv);
      await screen.findByText("Будет обновлено");
      fireEvent.click(screen.getByRole("button", { name: "Профиль" }));
      fireEvent.click(await screen.findByText("Удалить профиль и данные"));
      const start = await screen.findByText("Начать считать");
      for (const [label, value] of [["Заведение", "Второй зал"], ["Как вас зовут", "Тест"], ["Телефон", "+70000000000"]]) {
        fireEvent.change(fieldByLabel(label), { target: { value } });
      }
      fireEvent.click(screen.getByText(/Согласен передать заведение/));
      fireEvent.click(start);
      await screen.findByText("Внесите накладные");
      fireEvent.change(fieldByLabel("Цена пачки"), { target: { value: "500" } });
      addFlavor("Мята");
      fireEvent.click(screen.getByText("2 Остатки"));
      expect(remaining("Мята")).toHaveValue("");
      expect(screen.queryByText("Применить замеры")).toBeNull();
    });
  });

  it("показывает вес начальной полки в граммах и исключает неподходящие единицы до записи", async () => {
    seed({ arrivals: [] });
    await boot();
    fireEvent.click(screen.getByRole("button", { name: "2 Остатки" }));
    fireEvent.click(screen.getByRole("button", { name: "Добавить начальные остатки" }));
    const raw = new TextEncoder().encode("Товар;Ед.;Остаток;Цена ₽/г\nЛайм;кг;0,0625;5,01\nКиви;шт.;1;2\nМята;г;100;8 50\n");
    const file = new File([raw], "opening.csv", { type: "text/csv" });
    file.arrayBuffer = async () => raw.buffer;
    fireEvent.change(screen.getByLabelText("Загрузить начальные остатки Excel или CSV"), { target: { files: [file] } });
    await screen.findByText("Вес к записи · 62,5 г");
    expect(screen.getByText(/Киви · Укажите г или кг/)).toBeVisible();
    expect(screen.getByText(/Мята · проверьте цену за грамм/)).toBeVisible();
    expect(screen.queryByLabelText("Лайм: было")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Добавить начальные позиции" }));
    expect(screen.getByLabelText("Лайм: было")).toHaveValue("62.5");
    expect(screen.queryByLabelText("Киви: было")).toBeNull();
    expect(screen.queryByLabelText("Мята: было")).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("показывает временную ручную цену до появления цены из приходов", async () => {
    seed({ gramSource: "auto", manualGram: "7,5" });
    const { container } = await boot();
    expect(container.querySelector(".big")).toHaveTextContent("244,5");
    expect(screen.getByText("Пока берём ручную цену 7,50 ₽/г. Она заменится после прихода или оценки остатка.")).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Перейти к приходу" }));
    expect(screen.getByText("Внесите накладные")).toBeVisible();
  });

  it("считает закупку по свежей цене, показывает целые пачки и переносит фасовку в новый период", async () => {
    seed({ purchaseDays: "42", inv: { Sebero: { start: "0", end: "400" } }, arrivals: [
      { id: "latest", name: "Sebero", grams: "100", price: "1200", packG: "50" },
      { id: "earlier", name: "Sebero", grams: "900", price: "5400", packG: "150" },
    ] });
    await boot();
    fireEvent.click(screen.getByRole("button", { name: "2 Остатки" }));
    expect(screen.getByText(/5.280 ₽/u)).toBeVisible();
    fireEvent.change(fieldByLabel("Формат заказа"), { target: { value: "packs" } });
    expect(screen.getByText("9 × 50 г · 450 г")).toBeVisible();
    expect(screen.getByText(/5.400 ₽/u)).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Закрыть период и начать новый" }));
    await screen.findByText("Закрытые периоды · 1");
    expect(JSON.parse(localStorage.getItem(KEY)).purchaseTerms).toEqual({ Sebero: { pricePerG: 12, packG: 50 } });
    fireEvent.click(screen.getByRole("button", { name: "2 Остатки" }));
    fireEvent.change(screen.getByLabelText("Sebero: осталось"), { target: { value: "100" } });
    fireEvent.change(fieldByLabel("Запас на"), { target: { value: "30" } });
    expect(screen.getByText("4 × 50 г · 200 г")).toBeVisible();
    expect(screen.getByText(/2.400 ₽/u)).toBeVisible();
  });

  it("позволяет уточнить цену начального остатка и получить точный расчёт", async () => {
    seed({ gramSource: "auto", inv: { Mint: { start: "200", end: "150" } },
      arrivals: [{ id: "a1", name: "Mint", grams: "100", price: "1000" }] });
    const { container } = await boot();
    await screen.findByText(/Расчёт предварительный/);
    expect(container.querySelector(".big")).toHaveTextContent("304,5");
    fireEvent.click(screen.getByRole("button", { name: "Уточнить цены остатков" }));
    expect(fieldByLabel("Цена начального остатка")).toHaveFocus();
    fireEvent.click(screen.getByRole("button", { name: "Цена на начало периода · Mint" }));
    expect(screen.queryByLabelText(/^Цена начального остатка/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Цена на начало периода · Mint" }));
    fireEvent.change(fieldByLabel("Цена начального остатка"), { target: { value: "6" } });
    fireEvent.click(screen.getByRole("button", { name: "3 Расчёт" }));
    expect(screen.queryByText(/Расчёт предварительный/)).toBeNull();
    expect(container.querySelector(".big")).toHaveTextContent("240,5");
  });

  it("показывает полку частями и находит позиции за пределами первой страницы", async () => {
    seed({ arrivals: Array.from({ length: 1000 }, (_, i) => ({ id: String(i), name: `Аромат ${String(i).padStart(3, '0')}`,
      brand: "Тест", grams: "100", price: "800" })) });
    await boot();
    fireEvent.click(screen.getByRole("button", { name: "2 Остатки" }));
    expect(screen.getAllByLabelText(/: осталось$/)).toHaveLength(50);
    fireEvent.click(screen.getByRole("button", { name: "Показать ещё 50" }));
    expect(screen.getAllByLabelText(/: осталось$/)).toHaveLength(100);
    fireEvent.change(screen.getByLabelText("Найти аромат или бренд"), { target: { value: "999" } });
    expect(screen.getAllByLabelText(/: осталось$/)).toHaveLength(1);
    fireEvent.change(screen.getByLabelText("Аромат 999: осталось"), { target: { value: "32" } });
    expect(screen.getByText("Всего ушло табака").closest(".row")).toHaveTextContent("68 г");
    const stored = JSON.parse(localStorage.getItem(KEY));
    expect(stored.arrivals).toHaveLength(1000);
  });

  it("закрывает остатки одноимённых товаров отдельно и проверяет ошибочный замер", async () => {
    seed({
      arrivals: [
        { id: "n", name: "Mint", brand: "Север", grams: "100", price: "900" },
        { id: "s", name: "Mint", brand: "Юг", grams: "100", price: "1400" },
        ...Array.from({ length: 8 }, (_, i) => ({ id: `x${i}`, name: `Тест ${i}`, brand: "Запад", grams: "40", price: "220" })),
      ],
    });
    await boot();
    fireEvent.click(screen.getByRole("button", { name: "2 Остатки" }));
    fireEvent.change(screen.getByLabelText("Найти аромат или бренд"), { target: { value: "mint" } });
    expect(screen.queryByLabelText("Тест 0: осталось")).toBeNull();
    fireEvent.change(screen.getByLabelText("Mint · Север: осталось"), { target: { value: "101" } });
    fireEvent.change(screen.getByLabelText("Mint · Юг: осталось"), { target: { value: "20" } });
    const close = screen.getByRole("button", { name: "Закрыть период и начать новый" });
    expect(close).toBeDisabled();
    fireEvent.change(screen.getByLabelText("Mint · Север: осталось"), { target: { value: "60" } });
    expect(close).toBeEnabled();
    fireEvent.click(close);
    await screen.findByText("Закрытые периоды · 1");
    fireEvent.click(screen.getByRole("button", { name: "2 Остатки" }));
    expect(screen.getByLabelText("Mint · Север: было")).toHaveValue("60");
    expect(screen.getByLabelText("Mint · Юг: было")).toHaveValue("20");
  });

  it("считает «ушло» как было + пришло − осталось", async () => {
    seed(TWO_FLAVORS);
    await boot();
    fireEvent.click(screen.getByRole("button", { name: "2 Остатки" }));

    fireEvent.change(screen.getByLabelText("Дешёвый: было"), { target: { value: "200" } });
    fireEvent.change(screen.getByLabelText("Дешёвый: осталось"), { target: { value: "300" } });
    await screen.findByText(/ушло 900 г/);            // 200 + 1000 − 300
  });

  it("показывает грамм по реализации и он ниже среднего по складу", async () => {
    seed(TWO_FLAVORS);
    await boot();
    fireEvent.click(screen.getByRole("button", { name: "2 Остатки" }));
    fireEvent.change(screen.getByLabelText("Дешёвый: осталось"), { target: { value: "0" } });
    fireEvent.change(screen.getByLabelText("Премиум: осталось"), { target: { value: "900" } });

    await screen.findByText("Грамм по реализации");
    const row = screen.getByText("Грамм по реализации").closest(".row");
    expect(within(row).getByText("5,91 ₽")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "1 Приход" }));
    const stockRow = screen.getByText("Средний грамм по складу").closest(".row");
    expect(within(stockRow).getByText("10,00 ₽")).toBeTruthy();
  });

  it("ругается, когда осталось больше, чем было плюс пришло", async () => {
    seed(TWO_FLAVORS);
    await boot();
    fireEvent.click(screen.getByRole("button", { name: "2 Остатки" }));
    fireEvent.change(screen.getByLabelText("Дешёвый: осталось"), { target: { value: "5000" } });
    await screen.findByText("Где-то ошибка в цифрах");
  });

  it("контроль закладки: 1000 г на 40 кальянов при норме 24 даёт +1 г и 320 ₽", async () => {
    seed({
      days: "30", gramSource: "auto", gramsPerBowl: "24", factHookahs: "40",
      arrivals: [{ id: "a1", name: "Sebero", brand: "", grams: "1000", price: "8000" }],
    });
    await boot();
    fireEvent.click(screen.getByRole("button", { name: "2 Остатки" }));
    fireEvent.change(screen.getByLabelText("Sebero: осталось"), { target: { value: "0" } });

    await screen.findByText("Реально кладёте");
    expect(within(screen.getByText("Реально кладёте").closest(".row")).getByText("25,0 г")).toBeTruthy();
    expect(within(screen.getByText("Норма — 24 г, разница").closest(".row")).getByText("+1,0 г")).toBeTruthy();
    expect(within(screen.getByText("За период это").closest(".row")).getByText("+320 ₽")).toBeTruthy();
  });

  it("прогноз закупки: расход в день, запас в днях, сколько заказать", async () => {
    seed({
      days: "30",
      arrivals: [{ id: "a1", name: "Sebero", brand: "", grams: "1000", price: "8000" }],
    });
    await boot();
    fireEvent.click(screen.getByRole("button", { name: "2 Остатки" }));
    fireEvent.change(screen.getByLabelText("Sebero: осталось"), { target: { value: "400" } });

    await screen.findByText("Что заказать");
    const block = screen.getByText("Что заказать").closest(".sect");
    expect(within(block).getByText(/уходит 20,0 г в день/)).toBeTruthy();
    expect(within(block).getByText("хватит на 20 дн.")).toBeTruthy();
    expect(within(block).getByText("заказать 200 г")).toBeTruthy();
  });
});

/* ═══════════════════ 6. Закрытие периода и история ═══════════════════ */

describe("закрытие периода", () => {
  it("просит исправить отрицательное значение перед закрытием и подготовкой отчёта", async () => {
    seed({ seenDemo: true, arrivals: [{ id: "one", name: "Mint", grams: "250", price: "2000" }] });
    await boot();
    fireEvent.change(fieldByLabel("Цена одного кубика"), { target: { value: "-8" } });
    await screen.findByText("Проверьте поля расчёта");
    fireEvent.click(screen.getByRole("button", { name: "4 Отчёт" }));
    expect(screen.getByRole("button", { name: "Отправить отчёт" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Скопировать текст" })).toBeDisabled();
    expect(screen.getByRole("link", { name: "Скачать таблицу CSV" })).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "2 Остатки" }));
    fireEvent.change(screen.getByLabelText("Mint: осталось"), { target: { value: "150" } });
    expect(screen.getByRole("button", { name: "Закрыть период и начать новый" })).toBeDisabled();
    expect(JSON.parse(localStorage.getItem(KEY)).history).toHaveLength(0);
    fireEvent.click(screen.getByRole("button", { name: "Перейти к расчёту" }));
    fireEvent.change(fieldByLabel("Цена одного кубика"), { target: { value: "10 ₽" } });
    expect(screen.queryByText("Проверьте поля расчёта")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "2 Остатки" }));
    expect(screen.getByRole("button", { name: "Закрыть период и начать новый" })).toBeEnabled();
    fireEvent.click(screen.getByRole("button", { name: "4 Отчёт" }));
    expect(screen.getByRole("button", { name: "Отправить отчёт" })).toBeEnabled();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  const closeOnce = async () => {
    fireEvent.click(screen.getByRole("button", { name: "2 Остатки" }));
    fireEvent.change(screen.getByLabelText("Sebero: осталось"), { target: { value: "400" } });
    await screen.findByText("Закрыть период и начать новый");
    fireEvent.click(screen.getByRole("button", { name: "Закрыть период и начать новый" }));
    await screen.findByText("Отчитайтесь");
  };

  it("переносит остаток в «было», обнуляет поставки и сохраняет цену грамма", async () => {
    seed({
      days: "30", gramSource: "auto",
      arrivals: [{ id: "a1", name: "Sebero", brand: "", grams: "1000", price: "8000" }],
    });
    await boot();
    await closeOnce();

    expect(screen.getByText("Закрытые периоды · 1")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "1 Приход" }));
    expect(screen.queryByText(/Поставки за период/)).toBeNull();     // накладные обнулились
    await screen.findByText("Полка · 1 аромат");

    fireEvent.click(screen.getByRole("button", { name: "2 Остатки" }));
    expect(screen.getByLabelText("Sebero: было")).toHaveProperty("value", "400");
    expect(screen.getByLabelText("Sebero: осталось")).toHaveProperty("value", "");

    // цена грамма пережила закрытие: новый приход 600 г за 6000 ₽ → (400×8 + 6000)/1000 = 9,20
    fireEvent.click(screen.getByRole("button", { name: "1 Приход" }));
    fireEvent.change(fieldByLabel("Вес пачки"), { target: { value: "600" } });
    fireEvent.change(fieldByLabel("Цена пачки"), { target: { value: "6000" } });
    addFlavor("Sebero");
    await screen.findByText("9,20 ₽/г");
  });

  it("спрашивает подтверждение и без него ничего не делает", async () => {
    window.confirm.mockReturnValue(false);
    seed({
      days: "30", gramSource: "auto",
      arrivals: [{ id: "a1", name: "Sebero", brand: "", grams: "1000", price: "8000" }],
    });
    await boot();
    fireEvent.click(screen.getByRole("button", { name: "2 Остатки" }));
    fireEvent.change(screen.getByLabelText("Sebero: осталось"), { target: { value: "400" } });
    await screen.findByText("Закрыть период и начать новый");
    fireEvent.click(screen.getByRole("button", { name: "Закрыть период и начать новый" }));
    expect(screen.getByText("Пересчитайте полку")).toBeTruthy();     // остались на вкладке 2
  });

  it("восстанавливает приход, замеры и цены последнего периода после перезапуска", async () => {
    const history = Array.from({ length: 24 }, (_, i) => ({ id: `old-${i}`, closedAt: "2026-11-01", total: 100 }));
    const arrivals = [{ id: "a1", name: "Sebero", brand: "", grams: "1000", price: "8000", invoiceId: "invoice" }];
    const invoices = [{ id: "invoice", name: "Приход.csv" }];
    seed({ gramSource: "auto", arrivals, invoices, history, inv: { Sebero: { start: "200", end: "" } },
      prices: { Sebero: "6" }, factHookahs: "30" });
    const first = await boot();
    await closeOnce();
    first.unmount();
    await boot();
    fireEvent.click(screen.getByRole("button", { name: "4 Отчёт" }));
    fireEvent.click(screen.getByRole("button", { name: "Вернуть последний период" }));
    await screen.findByText("Пересчитайте полку");
    expect(screen.getByLabelText("Sebero: было")).toHaveValue("200");
    expect(screen.getByLabelText("Sebero: осталось")).toHaveValue("400");
    const restored = JSON.parse(localStorage.getItem(KEY));
    expect(restored).toMatchObject({ arrivals, invoices, history, prices: { Sebero: "6" }, factHookahs: "30" });
    expect(restored.periodUndo).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("сохраняет новую цену меню и не перезаписывает начатый следующий период", async () => {
    seed({ arrivals: [{ id: "a1", name: "Sebero", grams: "1000", price: "8000" }] });
    await boot();
    await closeOnce();
    fireEvent.click(screen.getByRole("button", { name: "3 Расчёт" }));
    fireEvent.change(fieldByLabel("Продаём за"), { target: { value: "1005" } });
    fireEvent.click(screen.getByRole("button", { name: "4 Отчёт" }));
    fireEvent.click(screen.getByRole("button", { name: "Вернуть последний период" }));
    await screen.findByText("Пересчитайте полку");
    expect(JSON.parse(localStorage.getItem(KEY)).price).toBe("1005");
    await closeOnce();
    fireEvent.click(screen.getByRole("button", { name: "2 Остатки" }));
    fireEvent.change(screen.getByLabelText("Sebero: осталось"), { target: { value: "350" } });
    fireEvent.click(screen.getByRole("button", { name: "4 Отчёт" }));
    expect(screen.queryByRole("button", { name: "Вернуть последний период" })).toBeNull();
    expect(JSON.parse(localStorage.getItem(KEY)).inv.Sebero.end).toBe("350");
  });

  it("график требует двух периодов и рисуется на втором", async () => {
    seed({
      days: "30", gramSource: "auto",
      arrivals: [{ id: "a1", name: "Sebero", brand: "", grams: "1000", price: "8000" }],
    });
    const { container } = await boot();
    await closeOnce();
    expect(screen.getByText(/Нужно два закрытых периода/)).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "1 Приход" }));
    fireEvent.change(fieldByLabel("Вес пачки"), { target: { value: "600" } });
    fireEvent.change(fieldByLabel("Цена пачки"), { target: { value: "6000" } });
    addFlavor("Sebero");
    await screen.findByText("Полка · 1 аромат");
    await closeOnce();

    expect(screen.getByText("Закрытые периоды · 2")).toBeTruthy();
    await waitFor(() => expect(container.querySelector(".chart svg polyline")).toBeTruthy());

    // переключатели метрик работают
    fireEvent.click(screen.getByRole("button", { name: "Food cost" }));
    expect(container.querySelector(".chart svg polyline")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Реализация" }));
    expect(container.querySelector(".chart svg polyline")).toBeTruthy();
  });

  it("период можно удалить из истории", async () => {
    seed({
      days: "30", gramSource: "auto",
      arrivals: [{ id: "a1", name: "Sebero", brand: "", grams: "1000", price: "8000" }],
    });
    await boot();
    await closeOnce();
    fireEvent.click(screen.getByRole("button", { name: "Удалить период" }));
    await waitFor(() => expect(screen.queryByText("Закрытые периоды · 1")).toBeNull());
  });
});

/* ═══════════════════ 7. Отчёт, CSV, копирование ═══════════════════ */

describe("отчёт", () => {
  const seedReady = () => seed({
    days: "30", gramSource: "auto", factHookahs: "40",
    arrivals: [{ id: "a1", name: "Sebero", brand: "Sebero", grams: "1000", price: "8000" }],
    inv: { Sebero: { start: "0", end: "400" } },
  });

  it("текст для управляющего собирается с реальными цифрами", async () => {
    seedReady();
    const { container } = await boot();
    fireEvent.click(screen.getByRole("button", { name: "4 Отчёт" }));
    const ta = container.querySelector("textarea.ta");
    expect(ta.value).toContain("FOOD COST · период 30 дн.");
    expect(ta.value).toContain("Nebo Lounge · Управляющий · Карен");
    expect(ta.value).toContain("Реализация: 600 г");
    expect(ta.value).toContain("Топ реализации:");
    expect(ta.value).toContain("Sebero");
  });

  it("копирование кладёт текст в буфер и подтверждает галочкой", async () => {
    seedReady();
    await boot();
    fireEvent.click(screen.getByRole("button", { name: "4 Отчёт" }));
    fireEvent.click(screen.getByRole("button", { name: "Скопировать текст" }));
    await screen.findByText("Скопировано ✓");
    expect(navigator.clipboard.writeText).toHaveBeenCalledOnce();
    expect(navigator.clipboard.writeText.mock.calls[0][0]).toContain("FOOD COST");
  });

  it("если буфер недоступен — говорит об этом, а не молчит", async () => {
    navigator.clipboard.writeText = vi.fn(() => Promise.reject(new Error("denied")));
    seedReady();
    await boot();
    fireEvent.click(screen.getByRole("button", { name: "4 Отчёт" }));
    fireEvent.click(screen.getByRole("button", { name: "Скопировать текст" }));
    await screen.findByText(/Буфер обмена недоступен/);
  });

  it("CSV по ароматам — с BOM, шапкой и строкой аромата", async () => {
    seedReady();
    await boot();
    fireEvent.click(screen.getByRole("button", { name: "4 Отчёт" }));
    const link = screen.getByText("Скачать таблицу CSV").closest("a");
    expect(link.getAttribute("download")).toBe("foodcost.csv");
    const csv = decodeURIComponent(link.getAttribute("href").replace("data:text/csv;charset=utf-8,", ""));
    expect(csv.charCodeAt(0)).toBe(0xfeff);
    const [head, row] = csv.replace("﻿", "").split("\n");
    expect(head.split(";")).toHaveLength(10);
    expect(row).toBe("Sebero;Sebero;1000;8000;0;400;600;8,00;4800;20");
  });

  it("история выгружается отдельным CSV с сохранёнными копейками и дробными весами", async () => {
    seed({ days: "30", manualGram: "7,89", gramsPerBowl: "23,25", coalPrice: "8,13", price: "987,65", factHookahs: "40",
      arrivals: [{ id: "receipt", name: "Sebero", brand: "Sebero", grams: "1000", price: "7879,65" }],
      inv: { Sebero: { start: "0", end: "399,75" } } });
    await boot();
    fireEvent.click(screen.getByRole("button", { name: "2 Остатки" }));
    fireEvent.click(await screen.findByRole("button", { name: "Закрыть период и начать новый" }));
    await screen.findByText("Отчитайтесь");
    const link = screen.getByText("Скачать историю CSV").closest("a");
    expect(link.getAttribute("download")).toBe("foodcost-history.csv");
    const csv = decodeURIComponent(link.getAttribute("href").replace("data:text/csv;charset=utf-8,", ""));
    expect(csv.replace("﻿", "").split("\n")).toHaveLength(2);
    expect(csv).toContain("Себестоимость ₽");
    const row = csv.split("\n")[1].split(";");
    expect(row.slice(2, 8)).toEqual(["248,85", "183,44", "56,91", "7,50", "1,00", "987,65"]);
    expect(row[11]).toBe("23,25");
    expect(row[13]).toBe("600,25");
    expect(row[15]).toBe("399,75");
  });

  it("отправка отчёта уходит одним POST и не тащит список ароматов", async () => {
    seedReady();
    await boot();
    fireEvent.click(screen.getByRole("button", { name: "4 Отчёт" }));
    fireEvent.click(screen.getByRole("button", { name: "Отправить отчёт" }));
    await screen.findByText("Отправлено ✓");
    expect(fetchMock).toHaveBeenCalledOnce();
    const body = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(body.type).toBe("report");
    expect(body.venue).toBe("Nebo Lounge");
    expect(body.phone).toBe("+79000000000");
    expect(body.usedG).toBe(600);
    expect(body.flavors).toBe(1);
    expect(Object.keys(body)).not.toContain("arrivals");
    expect(JSON.stringify(body)).not.toContain("Sebero");
  });

  it("если сеть отвалилась — отчёт ложится в очередь", async () => {
    fetchMock.mockRejectedValue(new Error("offline"));
    seedReady();
    await boot();
    fireEvent.click(screen.getByRole("button", { name: "4 Отчёт" }));
    fireEvent.click(screen.getByRole("button", { name: "Отправить отчёт" }));
    await screen.findByText("Отправка не подтверждена. Отчёт в очереди.");
    await screen.findByText("Ждут отправки");
  });

  it("сохраняет отчёт при отказе сервера и повторяет только с явным действием", async () => {
    fetchMock.mockResolvedValueOnce({ ok: true, json: async () => ({ ok: false }) });
    seedReady();
    await boot();
    fireEvent.click(screen.getByRole("button", { name: "4 Отчёт" }));
    fireEvent.click(screen.getByRole("button", { name: "Отправить отчёт" }));
    await screen.findByText("Отправка не подтверждена. Отчёт в очереди.");
    const original = fetchMock.mock.calls[0][1].body;
    cleanup();
    await boot();
    fireEvent.click(screen.getByRole("button", { name: "4 Отчёт" }));
    expect(fetchMock).toHaveBeenCalledOnce();
    fireEvent.click(await screen.findByRole("button", { name: "Повторить из очереди" }));
    await screen.findByText("Отправлено ✓");
    expect(fetchMock.mock.calls[1][1].body).toBe(original);
    expect(screen.queryByText("Ждут отправки")).toBeNull();
  });

  it("повторяет выбранный отчёт другой площадки с исходным ID", async () => {
    const first = { type: "report", requestId: "r_first", venue: "Nebo Lounge", ts: "2026-11-28T15:00Z", total: 300 };
    const second = { ...first, requestId: "r_second", venue: "Набережная", total: 365.5 };
    seed({ seenDemo: true, queue: [first, second] });
    await boot();
    fireEvent.click(screen.getByRole("button", { name: "4 Отчёт" }));
    const selector = screen.getByRole("combobox", { name: /Выбрать отчёт/ });
    fireEvent.change(selector, { target: { value: "1" } });
    expect(fetchMock).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Повторить из очереди" }));
    await screen.findByText("Отправлено ✓");
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual(second);
    expect(JSON.parse(localStorage.getItem(KEY)).queue).toEqual([first]);
  });

  it("сохраняет идентификатор отчёта до запроса и повторно использует его после потери ответа", async () => {
    let persisted;
    fetchMock.mockImplementationOnce((_url, { body }) => {
      persisted = JSON.parse(localStorage.getItem(KEY)).queue[0];
      expect(persisted).toEqual(JSON.parse(body));
      return Promise.reject(new Error("response lost"));
    });
    seedReady();
    await boot();
    fireEvent.click(screen.getByRole("button", { name: "4 Отчёт" }));
    fireEvent.click(screen.getByRole("button", { name: "Отправить отчёт" }));
    await screen.findByText("Отправка не подтверждена. Отчёт в очереди.");
    expect(persisted?.requestId).toMatch(/^r_[a-z0-9-]{16,80}$/u);
    cleanup();
    await boot();
    fireEvent.click(screen.getByRole("button", { name: "4 Отчёт" }));
    fireEvent.click(await screen.findByRole("button", { name: "Повторить из очереди" }));
    await screen.findByText("Отправлено ✓");
    expect(JSON.parse(fetchMock.mock.calls[1][1].body)).toEqual(persisted);
    expect(JSON.parse(localStorage.getItem(KEY)).queue).toEqual([]);
  });
});

/* ═══════════════════ 8. Профиль ═══════════════════ */

describe("профиль", () => {
  it("создаёт и переключает раздельные заведения и подписывает отчёт выбранным именем", async () => {
    seed({ price: "1500", arrivals: [{ id: "a", name: "Sebero", grams: "1000", price: "8000" }] });
    const first = await boot();
    fireEvent.click(screen.getByRole("button", { name: "Профиль" }));
    fireEvent.click(screen.getByRole("button", { name: "Заведения", exact: true }));
    fireEvent.click(screen.getByRole("button", { name: "Добавить заведение" }));
    fireEvent.change(fieldByLabel("Название или адрес"), { target: { value: "Набережная" } });
    fireEvent.click(screen.getByRole("button", { name: "Создать заведение" }));
    await screen.findByText("Внесите накладные");
    expect(screen.queryByText(/Поставки за период/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "3 Расчёт" }));
    fireEvent.change(fieldByLabel("Продаём за"), { target: { value: "1250" } });
    fireEvent.click(screen.getByRole("button", { name: "Сменить заведение" }));
    fireEvent.click(screen.getByRole("button", { name: "Открыть Nebo Lounge" }));
    expect(fieldByLabel("Продаём за")).toHaveValue("1500");
    fireEvent.click(screen.getByRole("button", { name: "1 Приход" }));
    expect(screen.getByText("Поставки за период · 1")).toBeVisible();
    first.unmount();
    await boot();
    fireEvent.click(screen.getByRole("button", { name: "Сменить заведение" }));
    fireEvent.click(screen.getByRole("button", { name: "Открыть Набережная" }));
    expect(fieldByLabel("Продаём за")).toHaveValue("1250");
    fireEvent.click(screen.getByRole("button", { name: "4 Отчёт" }));
    fireEvent.click(screen.getByRole("button", { name: "Отправить отчёт" }));
    await screen.findByText("Отправлено ✓");
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toMatchObject({ venue: "Набережная", price: 1250, flavors: 0 });
  }, 15_000);

  it("показывает себестоимость обоих заведений и скачивает сравнение без профиля", async () => {
    seed({ seenDemo: true, price: "1500", venueArchives: [{ id: "test", name: "Набережная", data: { ...DEFAULTS, manualGram: "5", price: "1200" } }] });
    await boot();
    fireEvent.click(screen.getByRole("button", { name: "Сменить заведение" }));
    const places = screen.getByRole("dialog", { name: "Заведения" });
    fireEvent.click(within(places).getByRole("button", { name: "Сравнить заведения" }));
    const comparison = within(places).getByRole("region", { name: "Сравнение заведений" });
    expect(within(comparison).getByText("256,5 ₽")).toBeVisible();
    expect(within(comparison).getByText("184,5 ₽")).toBeVisible();
    const link = within(comparison).getByRole("link", { name: "Скачать сравнение CSV" });
    expect(decodeURIComponent(link.getAttribute("href"))).toContain("Набережная;184,5;1200");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("открывается, правится и правки видны в отчёте", async () => {
    seed();
    await boot();
    fireEvent.click(screen.getByRole("button", { name: "Профиль" }));
    await screen.findByText("Что уходит в базу");

    fireEvent.change(fieldByLabel("Заведение"), { target: { value: "Дым и Точка" } });
    fireEvent.click(screen.getByRole("button", { name: "Готово" }));

    fireEvent.click(screen.getByRole("button", { name: "4 Отчёт" }));
    expect(screen.getAllByText(/Дым и Точка/).length).toBeGreaterThan(0);
  });

  it("удаление профиля шлёт запрос type:delete, чистит данные и возвращает онбординг", async () => {
    seed({ arrivals: [{ id: "a1", name: "Grape", brand: "", grams: "250", price: "1900" }] });
    await boot();
    fireEvent.click(screen.getByRole("button", { name: "Профиль" }));
    await screen.findByText("Удалить профиль и данные");
    fireEvent.click(screen.getByRole("button", { name: "Удалить профиль и данные" }));

    await screen.findByRole("button", { name: "Начать считать" });
    expect(fetchMock).toHaveBeenCalledOnce();
    expect(JSON.parse(fetchMock.mock.calls[0][1].body).type).toBe("delete");

    await waitFor(() => {
      const saved = JSON.parse(localStorage.getItem(KEY) || "{}");
      expect(saved.profile).toBe(null);
      expect(saved.arrivals).toEqual([]);
    });
  });

  it("сохраняет профиль, пока сервис не подтвердил запрос на удаление", async () => {
    fetchMock.mockRejectedValue(new Error("offline"));
    seed({ arrivals: [{ id: "a1", name: "Grape", brand: "", grams: "250", price: "1900" }] });
    await boot();
    fireEvent.click(screen.getByRole("button", { name: "Профиль" }));
    await screen.findByText("Удалить профиль и данные");
    fireEvent.click(screen.getByRole("button", { name: "Удалить профиль и данные" }));

    await screen.findByText("Запрос на удаление не подтверждён. Профиль и расчёты сохранены.");
    expect(screen.queryByRole("button", { name: "Начать считать" })).toBeNull();
    const saved = JSON.parse(localStorage.getItem(KEY));
    expect(saved.profile).toEqual(PROFILE);
    expect(saved.arrivals).toHaveLength(1);
    expect(fetchMock).toHaveBeenCalledOnce();
  });

  it("«Очистить расчёты» сбрасывает цифры, но оставляет профиль", async () => {
    seed({ arrivals: [{ id: "a1", name: "Grape", brand: "", grams: "250", price: "1900" }], price: "1500" });
    await boot();
    fireEvent.click(screen.getByRole("button", { name: "4 Отчёт" }));
    fireEvent.click(screen.getByRole("button", { name: "Очистить расчёты" }));

    await screen.findByText("Проверьте параметры станции");
    expect(screen.queryByRole("button", { name: "Начать считать" })).toBeNull();
    expect(fieldByLabel("Продаём за")).toHaveProperty("value", "900");
  });
});

/* ═══════════════════ 9. Сохранение между запусками ═══════════════════ */

describe("сохранение", () => {
  it("оставляет уцелевшие строки на проверке до согласия и сохраняет последний замер", async () => {
    const recipe = { id: "m", name: "Сад", price: "900", parts: [{ key: "Лайм", label: "Лайм", grams: "15" }] };
    seed({ arrivals: [null, { id: "a", name: "Лайм", grams: "100", price: "800" }],
      inv: { Лайм: { end: "45" } }, menuRecipes: [null, recipe] });
    const raw = localStorage.getItem(KEY);
    await boot();
    const click = name => fireEvent.click(screen.getByRole("button", { name }));
    expect(screen.getByText(/Пропущено/)).toHaveTextContent(/Приход 1.*Рецепты 1/);
    click("Меню чаш · 1");
    click("Открыть чашу Сад");
    click("2 Остатки");
    fireEvent.change(screen.getByLabelText("Лайм: осталось"), { target: { value: "35,75" } });
    window.confirm.mockReturnValueOnce(false);
    await act(async () => click("Сохранить проверенные данные"));
    expect(localStorage.getItem(KEY)).toBe(raw);
    await act(async () => click("Сохранить проверенные данные"));
    expect(JSON.parse(localStorage.getItem(KEY))).toMatchObject({ inv: { Лайм: { end: "35,75" } }, menuRecipes: [recipe] });
    expect(screen.queryByText("Сверьте восстановленные данные")).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("после нехватки места предлагает открыть сохранённую версию без замены чужой правки", async () => {
    seed({ inv: { Лайм: { start: "90", end: "45" } } });
    await boot();
    const click = name => fireEvent.click(screen.getByRole("button", { name }));
    click("2 Остатки");
    const field = () => screen.getByLabelText("Лайм: осталось");
    const blocked = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("full", "QuotaExceededError");
    });
    fireEvent.change(field(), { target: { value: "32" } });
    expect(screen.getByText("Не хватает места")).toBeVisible();
    blocked.mockRestore();
    seed({ inv: { Лайм: { start: "90", end: "20" } } });
    fireEvent(window, new Event("pageshow"));
    expect(screen.getByText("На устройстве другая версия")).toBeVisible();
    window.confirm.mockReturnValueOnce(false);
    await act(async () => click("Открыть сохранённую версию"));
    expect(field()).toHaveValue("32");
    await act(async () => click("Открыть сохранённую версию"));
    click("2 Остатки");
    expect(field()).toHaveValue("20");
    expect(JSON.parse(localStorage.getItem(KEY)).inv.Лайм.end).toBe("20");
  });

  it("сохраняет последний замер при возврате после сбоя и восстанавливает его после закрытия периода", async () => {
    seed({arrivals:[{ id:"a", name:"Лайм", grams:"100", price:"800" }], inv:{Лайм:{end:"40"}}});
    await boot();
    const click = title => fireEvent.click(screen.getByRole("button", { name:title }));
    click("2 Остатки");
    const field = screen.getByLabelText("Лайм: осталось");
    const blocked = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new Error("quota"); });
    fireEvent.change(field, { target:{value:"31"} });
    fireEvent.change(field, { target:{value:"31,75"} });
    expect(screen.getByRole("button", { name:"Повторить" })).toBeVisible();
    expect(JSON.parse(localStorage.getItem(KEY)).inv.Лайм.end).toBe("40");
    blocked.mockRestore();
    fireEvent(window, new Event("pageshow"));
    await waitFor(() => expect(JSON.parse(localStorage.getItem(KEY)).inv.Лайм.end).toBe("31,75"));
    expect(screen.queryByText("Не удалось сохранить последние правки.")).toBeNull();

    const closing = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new Error("quota"); });
    click("Закрыть период и начать новый");
    await screen.findByText("Закрытые периоды · 1");
    const action = await screen.findByRole("button", { name:"Повторить" });
    closing.mockRestore();
    fireEvent.click(action);
    await waitFor(() => expect(JSON.parse(localStorage.getItem(KEY)).history).toHaveLength(1));
    cleanup();
    await boot();
    click("4 Отчёт");
    click("Вернуть последний период");
    expect(await screen.findByLabelText("Лайм: осталось")).toHaveValue("31,75");
    expect(JSON.parse(localStorage.getItem(KEY)).arrivals).toHaveLength(1);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("повторяет чтение сохранённого профиля без записи пустой станции после запрета хранилища", async () => {
    seed({manualGram:"12,75"});
    const blocked = vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => { throw new Error("denied"); });
    render(<App/>);
    const retry = await screen.findByRole("button", {name:"Повторить"});
    blocked.mockRestore();
    fireEvent.click(retry);
    await screen.findByRole("button", {name:"Профиль"});
    expect(screen.getByLabelText(/Сколько стоит грамм/)).toHaveValue("12,75");
    expect(JSON.parse(localStorage.getItem(KEY)).manualGram).toBe("12,75");
    fireEvent.change(screen.getByLabelText(/Сколько стоит грамм/), { target:{value:"11,25"} });
    expect(JSON.parse(localStorage.getItem(KEY)).manualGram).toBe("11,25");
  });


  it("предлагает скачать текущие расчёты, если браузер перестал их сохранять", async () => {
    seed();
    await boot();
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new DOMException("Quota exceeded", "QuotaExceededError"); });
    fireEvent.change(screen.getByLabelText(/Кладу в чашу/), { target: { value: "20" } });
    const notice = await screen.findByText("Не удалось сохранить последние правки.", { exact: true });
    expect(within(notice.closest(".storage-notice")).getByRole("button", { name: "Скачать копию расчётов" })).toBeVisible();
    expect(JSON.parse(localStorage.getItem(KEY)).gramsPerBowl).toBe("24");
  });

  it("введённое переживает перезагрузку", async () => {
    seed();
    await boot();
    fireEvent.click(screen.getByRole("button", { name: "3 Расчёт" }));
    fireEvent.change(fieldByLabel("Кладу в чашу"), { target: { value: "20" } });

    await waitFor(() => {
      expect(JSON.parse(localStorage.getItem(KEY)).gramsPerBowl).toBe("20");
    }, { timeout: 2000 });

    cleanup();
    await boot();
    fireEvent.click(screen.getByRole("button", { name: "3 Расчёт" }));
    expect(fieldByLabel("Кладу в чашу")).toHaveProperty("value", "20");
  });

  it("битые данные в хранилище не роняют приложение", async () => {
    localStorage.setItem(KEY, "{это не json");
    render(<App />);
    await screen.findByRole("button", { name: "Начать считать" });
  });
});

it("делители в расчёте временно скрывают неверный итог и блокируют отправку до исправления", async () => {
  seed();
  const { container } = await boot();
  fireEvent.click(screen.getByRole("button", { name: "3 Расчёт" }));
  const change = value => fireEvent.change(fieldByLabel("Кальянов за месяц"), { target: { value } });
  change("");
  expect(container.querySelector(".big")).toHaveTextContent("—");
  expect(screen.queryByText("Один кальян стоит")).toBeNull();
  change("0");
  fireEvent.click(screen.getByRole("button", { name: "4 Отчёт" }));
  expect(screen.getByRole("button", { name: "Отправить отчёт" })).toBeDisabled();
  fireEvent.click(screen.getByRole("button", { name: "Перейти к расчёту" }));
  change("2000");
  expect(container.querySelector(".big")).toHaveTextContent("256,5");
  expect(screen.queryByText("Проверьте поля расчёта")).toBeNull();
});

it("копейки при удалении расходника, пересчёте и в отчёте совпадают с расчётом за чашу", async () => {
  seed({ manualGram: "7,01", gramsPerBowl: "13,5", price: "900,07" });
  const { container } = await boot();
  fireEvent.click(screen.getByRole("button", { name: "3 Расчёт" }));
  expect(container.querySelector(".big")).toHaveTextContent("159,14");
  expect(screen.getByText("Остаётся с кальяна").closest(".row")).toHaveTextContent("740,93 ₽");
  fireEvent.click(screen.getAllByRole("button", { name: "Удалить строку" })[0]);
  expect(container.querySelector(".big")).toHaveTextContent("158,64");
  fireEvent.click(screen.getByRole("button", { name: "4 Отчёт" }));
  const text = container.querySelector("textarea.ta").value;
  expect(text).toContain("Себестоимость кальяна: 158,64 ₽");
  expect(text).toContain("Цена 900,07 ₽");
  expect(text).toContain("маржа 741,43 ₽");
});

it("копейки округляются один раз для всего месяца и сходятся с выручкой", async () => {
  seed({ manualGram: "7,01", gramsPerBowl: "13,5", price: "900,07", hookahs: "3",
    bowls: [{ id: "one", sum: "0", qty: "", months: "", name: "Чаши" }], supplies: [] });
  const { container } = await boot();
  fireEvent.click(screen.getByRole("button", { name: "4 Отчёт" }));
  const text = container.querySelector("textarea.ta").value.replace(/\s+/gu, " ");
  // 3 × 150.635 = 451.905. Rounding each serving first would give 451.92.
  expect(text).toContain("бюджет 451,91 ₽ · выручка 2 700,21 ₽ · остаток после себестоимости 2 248,30 ₽");
});

describe("дробные суммы в примере и на станции", () => {
  const change = (label, value) => fireEvent.change(fieldByLabel(label), { target: { value } });
  const click = name => fireEvent.click(screen.getByRole("button", { name }));
  const shown = label => screen.getByText(label).closest(".row").querySelector(".out").textContent;
  const csv = name => decodeURIComponent(screen.getByRole("link", { name }).getAttribute("href"));

  it.each([["5,01", "501", "132,14"], ["0,01", "1", "64,64"]])(
    "показывает одну сумму при цене %s в примере, расчёте и восстановленном миксе", async (manualGram, price, total) => {
      const first = render(<App />);
      fireEvent.click(await screen.findByRole("button", { name: "Попробовать расчёт" }));
      change("Цена грамма в примере", manualGram);
      change("Закладка в примере", "13,5");
      change("Цена меню в примере", "900,07");
      const example = shown("Себестоимость примера");
      const percentage = shown("Food cost в примере");
      expect(localStorage.getItem(KEY)).toBeNull();
      first.unmount();

      seed({ manualGram, gramsPerBowl: "13,5", price: "900,07",
        arrivals: [{ id: "one", name: "Лайм", grams: "100", price }] });
      const station = await boot();
      click("3 Расчёт");
      expect(shown("Один кальян стоит")).toBe(total + " ₽");
      expect(shown("Food cost").replace(" ", "")).toBe(percentage);
      click("Себестоимость микса");
      fireEvent.change(screen.getByLabelText("Поиск аромата для микса"), { target: { value: "Лайм" } });
      click("Добавить Лайм");
      change("Лайм", "13,5");
      station.unmount();

      await boot();
      click("3 Расчёт");
      click("Себестоимость микса");
      expect(fieldByLabel("Лайм")).toHaveValue("13,5");
      expect(shown("Один такой кальян")).toBe(total + " ₽");
      click("4 Отчёт");
      expect(document.querySelector("textarea.ta").value).toContain("Себестоимость кальяна: " + total + " ₽");
      expect(fetchMock).not.toHaveBeenCalled();
      expect(example).toBe(total + " ₽");
    });

  it("сверяет ошибочный ввод с запятой с проверками основного расчёта", async () => {
    const first = render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: "Попробовать расчёт" }));
    change("Цена грамма в примере", "5,01,2");
    expect.soft(shown("Себестоимость примера")).toBe("—");
    expect.soft(shown("Food cost в примере")).toBe("—");
    change("Цена грамма в примере", "5,01");
    expect.soft(shown("Себестоимость примера")).toBe("184,74 ₽");
    first.unmount();
    seed({ manualGram: "5,01,2" });
    const { container } = await boot();
    expect(container.querySelector(".big")).toHaveTextContent("—");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("показывает маленькие суммы прихода, остатка и закупки без округления до нуля", async () => {
    seed({ arrivals: [{ id: "a", name: "Лайм", grams: "1,5", price: "0,03" }],
      inv: { Лайм: { end: "0,5" } }, gramsPerBowl: "1,5", manualGram: "0,02", factHookahs: "1" });
    const { container } = await boot();
    click("1 Приход");
    expect.soft(shown("Всего закуплено")).toBe("1,5 г · 0,03 ₽");
    click("2 Остатки");
    expect.soft(shown("В деньгах")).toBe("0,02 ₽");
    expect.soft(shown("Ориентир бюджета")).toBe("0,01 ₽");
    expect.soft(shown("За период это")).toBe("-0,01 ₽");
    click("4 Отчёт");
    const report = container.querySelector("textarea.ta").value;
    expect.soft(report).toContain("Реализация: 1 г / 0,02 ₽");
    expect.soft(report).toContain("Остаток полки: 0,5 г / 0,01 ₽");
    expect.soft(report).toContain("-0,01 ₽ за период");
    expect(csv("Скачать таблицу CSV")).toContain(";0,50;1;0,02;0,02;");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("сверяет разницу в копейку в динамике и очереди с их CSV", async () => {
    const history = [0.02, 0.01].map((total, i) => ({ total, id: "period" + i, days: 1,
      closedAt: new Date(Date.UTC(2026, 11, 12 - i)).toISOString() }));
    seed({ history, queue: history.map(h => ({ type: "report", requestId: h.id, venue: "Зал", ts: h.closedAt, total: h.total })) });
    const { container } = await boot();
    click("4 Отчёт");
    expect(csv("Скачать историю CSV")).toContain(";0,02;");
    expect(csv("Скачать очередь CSV")).toContain(";0,02;");
    expect.soft(container.querySelector(".chart-hd")).toHaveTextContent("0,02 ₽+0,01 ₽ к прошлому");
    const queue = screen.getByRole("combobox", { name: /Выбрать отчёт/ });
    expect([...queue.options].map(option => option.textContent.split(" · ").at(-1))).toEqual(["0,02 ₽", "0,01 ₽"]);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("сверяет бюджет повторных строк накладной с ценой поставщика и CSV после правки", async () => {
    seed();
    const app = await boot();
    click("1 Приход");
    const text = "Товар;Фасовка, кг;Количество;Сумма со скидкой\nЛайм;0,0625;3;539,98\nЛайм;0,0625;1;199,99";
    const file = new File([text], "Север.csv", { type: "text/csv" });
    file.arrayBuffer = async () => new TextEncoder().encode(text).buffer;
    upload(app.container, ".xlsx,.xls,.csv", file);
    fireEvent.click(await screen.findByText("Показать, что получилось"));
    const preview = within(document.getElementById("food-invoice-preview"));
    fireEvent.change(preview.getByLabelText("Поставщик"), { target: { value: "Север" } });
    click("Добавить всё в приход");
    expect(shown("Всего закуплено")).toBe("250 г · 739,97 ₽");
    const check = (amount, total) => {
      expect(document.querySelector(".supplier-offer")).toHaveTextContent("2 пач. · 125 г за " + amount + " ₽");
      expect.soft(shown("Ориентир бюджета")).toBe(amount + " ₽");
      expect.soft(csv("Скачать закупку CSV")).toContain(";125;125;2;62,5;" + amount + ";Север;");
      expect.soft(screen.queryByText("По накладной 250 г за " + total + " ₽")).toBeVisible();
    };
    click("2 Остатки");
    change("Лайм: осталось", "62,5");
    change("Формат заказа", "packs");
    check("369,99", "739,97");
    click("1 Приход");
    fireEvent.click(screen.getAllByRole("button", { name: "Исправить поставку Лайм" })[1]);
    change("Сумма поставки", "149,99");
    click("Сохранить поставку");
    expect(shown("Всего закуплено")).toBe("250 г · 689,97 ₽");
    app.unmount();
    const { container } = await boot();
    click("2 Остатки");
    check("344,99", "689,97");
    click("4 Отчёт");
    const report = container.querySelector("textarea.ta").value;
    expect(report).toContain("Реализация: 187,5 г / 517,48 ₽");
    expect(report).toContain("Остаток полки: 62,5 г / 172,49 ₽");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("объясняет заказ в граммах, если вес после правки не кратен пачке", async () => {
    seed({ purchaseMode: "packs", arrivals: [{ id: "x", name: "Лайм", packG: "100", grams: "200", price: "1750" }],
      inv: { Лайм: { end: "50" } } });
    await boot();
    click("1 Приход");
    click("Исправить поставку Лайм");
    change("Вес поставки", "175");
    click("Сохранить поставку");
    click("2 Остатки");
    expect(screen.getByText("Вес поставки не кратен пачке. Заказ в граммах.")).toBeVisible();
    expect(screen.getByText("заказать 75 г")).toBeVisible();
    expect(shown("Ориентир бюджета")).toBe("750 ₽");
    expect(csv("Скачать закупку CSV")).toContain(";75;75;;;750;");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("показывает стоимость расхода в копейках в остатках, отчёте и таблице", async () => {
    seed({ days: "1", purchaseDays: "1", arrivals: [{ id: "a", name: "Лайм", grams: "20", price: "100,20" }],
      inv: { Лайм: { end: "6,5" } } });
    const { container } = await boot();
    click("2 Остатки");
    expect.soft(shown("В деньгах")).toBe("67,64 ₽");
    expect.soft(container.querySelector(".bar-top .out")).toHaveTextContent("13,5 г · 67,64 ₽");
    expect.soft(shown("Ориентир бюджета")).toBe("35,07 ₽");
    expect(csv("Скачать закупку CSV")).toContain(";35,07;");
    click("4 Отчёт");
    const report = container.querySelector("textarea.ta").value;
    expect.soft(report).toContain("Реализация: 13,5 г / 67,64 ₽");
    expect.soft(report).toContain("Лайм — 13,5 г / 67,64 ₽");
    expect.soft(csv("Скачать таблицу CSV")).toContain(";13,50;5,01;67,64;");
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("цена остатка в отчёте", () => {
  const click = name => fireEvent.click(screen.getByText(name, { selector: "button, button > span" }).closest("button"));
  const text = () => document.querySelector("textarea.ta").value.replace(/\s+/gu, " ");
  const price = () => fieldByLabel("Цена начального остатка");

  it("отделяет расход без цены от суммы за известный вес, после уточнения сводит склад и реализацию", async () => {
    seed({ inv: { Мята: { start: "100", end: "50" }, Лайм: { end: "80" } },
      arrivals: [{ id: "1", name: "Лайм", grams: "100", price: "900" }] });
    const app = await boot();
    click("2 Остатки");
    expect.soft(screen.getByText("В деньгах").closest(".row")).toHaveTextContent("Без цены 50 г");
    expect.soft(app.container.querySelector(".bar-top")).toHaveTextContent("50 г · нет цены");
    click("4 Отчёт");
    expect.soft(text()).toContain("Реализация: 70 г / 180 ₽ за 20 г. Без цены 50 г.");
    expect.soft(text()).toContain("Остаток полки: 130 г / 720 ₽ за 80 г. Без цены 50 г.");
    expect.soft(text()).toContain("Мята — 50 г / нет цены");
    click("Уточнить цену остатка");
    expect(price()).toHaveFocus();
    fireEvent.change(price(), { target: { value: "6,25" } });
    app.unmount();
    await boot();
    click("4 Отчёт");
    expect(text()).toContain("Реализация: 70 г / 492,50 ₽");
    expect(text()).toContain("Остаток полки: 130 г / 1 032,50 ₽");
    expect(text()).not.toContain("Без цены");
    expect(screen.queryByText("Уточнить цену остатка")).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("отличает неизвестную стоимость от бесплатного образца", async () => {
    seed({ inv: { Мята: { start: "100", end: "25" } } });
    await boot();
    click("4 Отчёт");
    expect.soft(text()).toContain("Реализация: 75 г / нет цены");
    expect.soft(text()).toContain("Остаток полки: 25 г / нет цены");
    click("Уточнить цену остатка");
    expect(price()).toHaveAccessibleDescription(/Для бесплатного остатка введите 0/);
    for (const value of ["6,2,5", "8 50"]) {
      fireEvent.change(price(), { target: { value } });
      expect(price()).toHaveAttribute("aria-invalid", "true");
      expect(price()).toHaveAccessibleDescription(/Проверьте цену грамма/);
      expect(price()).toHaveValue(value);
    }
    fireEvent.change(price(), { target: { value: "0" } });
    expect(price()).not.toHaveAttribute("aria-invalid");
    click("4 Отчёт");
    expect(text()).toContain("Реализация: 75 г / 0 ₽");
    expect(text()).toContain("Остаток полки: 25 г / 0 ₽");
    expect(text()).not.toContain("нет цены");
  });

  it("выделяет оценку по поставке и не меняет ручную цену грамма", async () => {
    seed({ manualGram: "7", inv: { Мята: { start: "200", end: "150" } },
      arrivals: [{ id: "1", name: "Мята", grams: "100", price: "1000" }] });
    await boot();
    click("2 Остатки");
    expect.soft(screen.getByText("В деньгах").closest(".row")).toHaveTextContent("Оценка по поставкам");
    click("4 Отчёт");
    expect(text()).toContain("Цена грамма: 7,00 ₽");
    expect.soft(text()).toContain("Реализация: 150 г / ≈1 500 ₽");
    expect.soft(text()).toContain("Остаток полки: 150 г / ≈1 500 ₽");
    expect.soft(text()).toContain("Мята — 150 г / ≈1 500 ₽");
    expect(text()).toContain("Оценка по поставкам");
  });

  it("из отчёта находит нужный бренд за первой страницей и не меняет одноимённый аромат", async () => {
    const north = 'flavor:["Ягода","Север"]', south = 'flavor:["Ягода","Юг"]';
    const arrivals = Array.from({ length: 51 }, (_, i) => ({ id: String(i), name: "Аромат " + i, grams: "10", price: "100" }));
    seed({ arrivals, prices: { [north]: "5" },
      inv: { [north]: { start: "50", end: "40" }, [south]: { start: "80", end: "30" } } });
    await boot();
    click("2 Остатки");
    fireEvent.change(screen.getByLabelText("Найти аромат или бренд"), { target: { value: "Аромат 5" } });
    click("4 Отчёт");
    click("Уточнить цену остатка");
    expect(price()).toHaveFocus();
    expect(price().closest("label")).toHaveTextContent("Ягода · Юг");
    fireEvent.change(price(), { target: { value: "7,50" } });
    const saved = JSON.parse(localStorage.getItem(KEY));
    expect(saved.prices).toEqual({ [north]: "5", [south]: "7,50" });
    expect(saved.inv[south].end).toBe("30");
    click("4 Отчёт");
    expect(text()).toContain("Реализация: 60 г / 425 ₽");
  });
});

describe("цены полки в истории", () => {
  const click = name => fireEvent.click(screen.getByText(name, { selector: "button, button > span" }).closest("button"));
  const rows = () => decodeURIComponent(screen.getByText("Скачать историю CSV").closest("a").getAttribute("href").split(",")[1])
    .split("\n").map(row => row.split(";"));
  const close = async () => {
    click("2 Остатки");
    click("Закрыть период и начать новый");
    await screen.findByText("Скачать историю CSV");
  };
  const history = () => screen.getByText("Скачать историю CSV").closest("section");
  const arrivals = [{ id: "1", name: "Лайм", grams: "100", price: "900" }];

  it("при нулевом остатке отличает неизвестную цену от нулевой после возврата и уточнения", async () => {
    seed({ inv: { Мята: { start: "100", end: "0" } } });
    const app = await boot();
    await close();
    app.unmount();
    await boot();
    click("4 Отчёт");
    expect.soft(history()).toHaveTextContent("Реализация · 100 г / нет цены");
    expect.soft(rows()[1].slice(13)).toEqual(["100,00", "", "0,00", "0,00", "Полные", "", "", "Без цены 100 г", ""]);
    click("Вернуть последний период");
    await screen.findByLabelText("Мята: осталось");
    click("Уточнить цену остатка");
    fireEvent.change(fieldByLabel("Цена начального остатка"), { target: { value: "0" } });
    await close();
    expect(rows()[0]).toHaveLength(18);
    expect(rows()[1].slice(13)).toEqual(["100,00", "0,00", "0,00", "0,00", "Полные"]);
    expect(history()).not.toHaveTextContent("нет цены");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("сохраняет отдельно известные суммы и вес без цены после замены из файла", async () => {
    seed({ arrivals, inv: { Мята: { start: "100", end: "50" }, Лайм: { end: "80" } } });
    const app = await boot();
    await close();
    const text = JSON.stringify(exportCalculations(JSON.parse(localStorage.getItem(KEY))));
    app.unmount();
    seed();
    await boot();
    fireEvent.click(screen.getByRole("button", { name: "Профиль" }));
    const file = new File([text], "копия.json", { type: "application/json" });
    file.text = async () => text;
    fireEvent.change(screen.getByLabelText("Выбрать файл копии"), { target: { files: [file] } });
    await screen.findByText("Заменить расчёты");
    click("Заменить расчёты");
    await screen.findByText("Расчёты восстановлены");
    click("Готово");
    click("4 Отчёт");
    expect.soft(history()).toHaveTextContent("Реализация · 70 г / 180 ₽ за 20 г. Без цены 50 г.");
    expect.soft(history()).toHaveTextContent("Остаток · 130 г / 720 ₽ за 80 г. Без цены 50 г.");
    expect.soft(rows()[0].slice(18)).toEqual(["Реализация к сверке ₽", "Остаток к сверке ₽", "Цены реализации", "Цены остатка"]);
    expect(rows()[1].slice(13)).toEqual(["70,00", "", "130,00", "", "Полные", "180,00", "720,00", "Без цены 50 г", "Без цены 50 г"]);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("помечает оценку по поставке, сохраняет старые суммы и число столбцов в каждой строке", async () => {
    const prior = { id: "p", closedAt: "2026-03-01", days: 30, total: 250, usedG: 200, usedRub: 0, stockG: 40, stockRub: 99.95 };
    seed({ arrivals, inv: { Лайм: { start: "100", end: "60" } }, history: [prior] });
    await boot();
    await close();
    expect.soft(history()).toHaveTextContent("Реализация · 140 г / ≈1 260 ₽");
    expect.soft(rows().map(row => row.length)).toEqual([22, 22, 22]);
    const [, old, last] = rows();
    expect.soft(old.slice(13)).toEqual(["200,00", "0,00", "40,00", "99,95", "Нет отметки", "", "", "", ""]);
    expect(last.slice(13)).toEqual(["140,00", "", "60,00", "", "Полные", "1260,00", "540,00",
      "Оценка по поставкам для 140 г", "Оценка по поставкам для 60 г"]);
  });

  it("не теряет реальный нулевой расход, когда нет цены оставшейся части", async () => {
    seed({ inv: { Мята: { start: "55,75", end: "55,75" } } });
    await boot();
    await close();
    expect(rows()[1].slice(13)).toEqual(["0,00", "0,00", "55,75", "", "Полные", "", "", "", "Без цены 55,75 г"]);
    expect(history()).toHaveTextContent("Остаток · 55,75 г / нет цены");
  });
});

describe("полнота замеров в истории", () => {
  const click = name => fireEvent.click(screen.getByText(name, { selector: "button, button > span" }).closest("button"));
  const chart = () => screen.getByRole("region", { name: "Динамика по периодам" });
  const rows = () => decodeURIComponent(screen.getByText("Скачать историю CSV").closest("a").getAttribute("href"))
    .split("\n").map(row => row.split(";"));
  const prior = { id: "p", closedAt: "2026-03-01", days: 30, total: 250, usedG: 200, factGrams: 20, factHookahs: 10 };
  const close = async () => {
    click("2 Остатки");
    click("Закрыть период и начать новый");
    await screen.findByText("Закрытые периоды · 2");
  };

  it("не сравнивает неполный расход со всем прошлым периодом и даёт дозаполнить замер", async () => {
    seed({ history: [prior], factHookahs: "10", inv: { Лайм: { end: "50,25" } },
      arrivals: [{ id: "1", name: "Лайм", grams: "100,25", price: "1002,50" },
        { id: "2", name: "Мята", grams: "150", price: "1500" }] });
    const app = await boot();
    await close();
    app.unmount();
    await boot();
    click("4 Отчёт");
    click("Реализация");
    expect.soft(chart()).not.toHaveTextContent("−150,00 г к прошлому");
    expect.soft(chart().querySelector("polyline")).toBeNull();
    expect.soft(screen.getByText("Закрытые периоды · 2").closest("section")).toHaveTextContent("По замерам 50 г");
    click("Закладка");
    expect.soft(chart()).not.toHaveTextContent("−20,00 г к прошлому");
    expect.soft(chart()).toHaveTextContent("Без замера ещё 1 аромат");
    expect.soft(chart()).toHaveTextContent("Верните последний период");
    expect.soft(within(chart()).getByRole("button", { name: "Закладка" })).toHaveAttribute("aria-pressed", "true");
    const [head, legacy, last] = rows();
    expect.soft(head.at(-1)).toBe("Замеры");
    expect.soft(legacy.at(-1)).toBe("Нет отметки");
    expect.soft(last.slice(12)).toEqual(["", "50,00", "500,00", "200,25", "2002,50", "Без замера ещё 1 аромат"]);
    click("Вернуть последний период");
    fireEvent.change(await screen.findByLabelText("Мята: осталось"), { target: { value: "0" } });
    await close();
    click("Закладка");
    expect(chart()).toHaveTextContent("20,00 г+0,00 г к прошлому");
    expect(rows()[2].slice(12)).toEqual(["20,00", "200,00", "2000,00", "50,25", "502,50", "Полные"]);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each([["", "Без замера ещё 1 аромат"], ["100", "Полные"]])(
    "различает частичный и фактический нулевой расход без продаж, осталось «%s»", async (end, status) => {
      seed({ history: [prior], inv: { Лайм: { end }, Мята: { end: "100" } },
        arrivals: [{ id: "1", name: "Лайм", grams: "100", price: "900" },
          { id: "2", name: "Мята", grams: "100", price: "900" }] });
      await boot();
      await close();
      click("Реализация");
      expect.soft(chart().querySelector("polyline") !== null).toBe(!!end);
      expect.soft(rows()[2].slice(12)).toEqual(["", "0,00", "0,00", "200,00", "1800,00", status]);
      click("Закладка");
      expect(chart().querySelector("polyline")).toBeNull();
      expect(chart()).toHaveTextContent(end ? "Для расчёта нужны продажи по кассе" : status);
    });

  it("оставляет разрыв между замеренными периодами и не портит график себестоимости", async () => {
    seed({ history: [{ ...prior, id: "last", closedAt: "2026-03-03", usedG: 215 },
      { ...prior, id: "gap", closedAt: "2026-03-02", usedG: 25, unmeasuredCount: 1 }, prior] });
    await boot();
    click("4 Отчёт");
    expect(chart().querySelectorAll("circle")).toHaveLength(3);
    click("Реализация");
    expect(chart()).toHaveTextContent("215,00 г");
    expect(chart()).not.toHaveTextContent("к прошлому");
    expect(chart().querySelectorAll("circle")).toHaveLength(2);
    expect(chart().querySelector("polyline")).toBeNull();
    expect(chart().querySelector("svg")).toHaveAttribute("aria-label", expect.stringContaining("Без замера ещё 1 аромат"));
  });
});

it("графики сохраняют сотые грамма реализации и закладки из истории", async () => {
  seed({ history: [{ id: "two", closedAt: "2026-03-02", usedG: 99.99, factGrams: 13.51 },
    { id: "one", closedAt: "2026-03-01", usedG: 100, factGrams: 13.50 }] });
  const { container } = await boot();
  fireEvent.click(screen.getByRole("button", { name: "4 Отчёт" }));
  const chart = label => {
    fireEvent.click(screen.getByRole("button", { name: label }));
    return container.querySelector(".chart-hd");
  };
  expect.soft(chart("Реализация")).toHaveTextContent("99,99 г−0,01 г к прошлому");
  expect.soft(chart("Закладка")).toHaveTextContent("13,51 г+0,01 г к прошлому");
  expect.soft(screen.getByText(/реализация 99,99 г/)).toHaveTextContent("закладка 13,51 г");
  const history = decodeURIComponent(screen.getByRole("link", { name: "Скачать историю CSV" }).getAttribute("href"));
  expect(history).toContain(";13,51;99,99;");
});

it("не переносит пустую цену или вес в отчёт, списание и историю при смене вкладки", async () => {
  seed({ arrivals: [{ id: "one", name: "Лайм", grams: "100", price: "800" }],
    inv: { Лайм: { end: "40" } }, factHookahs: "2" });
  const click = name => fireEvent.click(screen.getByRole("button", { name }));
  const change = (name, value) => fireEvent.change(fieldByLabel(name), { target: { value } });
  const { container } = await boot();
  click("3 Расчёт");
  change("Сколько стоит грамм", "");
  expect(fieldByLabel("Сколько стоит грамм")).toHaveAttribute("aria-invalid", "true");
  expect(screen.queryByText("Табак на кальян")).toBeNull();
  expect(container.querySelector(".big")).toHaveTextContent("—");
  click("4 Отчёт");
  expect(screen.getByRole("button", { name: "Отправить отчёт" })).toBeDisabled();
  expect(container.querySelector("textarea.ta").value).not.toContain("64,5 ₽");
  click("2 Остатки");
  expect(screen.queryByText("За период это")).toBeNull();
  expect(screen.getByText("Реально кладёте").closest(".row")).toHaveTextContent("30,0 г");
  expect(screen.getByRole("button", { name: "Закрыть период и начать новый" })).toBeDisabled();
  click("3 Расчёт");
  change("Цена грамма", "auto");
  expect(container.querySelector(".big")).toHaveTextContent("256,5");
  expect(fieldByLabel("Сколько стоит грамм")).toHaveAttribute("readonly");
  change("Кладу в чашу", "");
  expect(fieldByLabel("Кладу в чашу")).toHaveAttribute("aria-invalid", "true");
  click("2 Остатки");
  expect(screen.queryByText("Табака хватило бы на")).toBeNull();
  expect(screen.queryByText("За период это")).toBeNull();
  expect(screen.getByRole("button", { name: "Закрыть период и начать новый" })).toBeDisabled();
  click("3 Расчёт");
  change("Кладу в чашу", "19,5");
  click("2 Остатки");
  click("Закрыть период и начать новый");
  await screen.findByText("Закрытые периоды · 1");
  expect(JSON.parse(localStorage.getItem(KEY)).history[0].total).toBe(220.5);
  expect(fetchMock).not.toHaveBeenCalled();
});

it("даёт задать временную цену грамма без смены автоматического режима", async () => {
  seed({ gramSource: "auto", manualGram: "" });
  const { container } = await boot();
  fireEvent.click(screen.getByRole("button", { name: "3 Расчёт" }));
  const price = fieldByLabel("Сколько стоит грамм");
  expect(price).not.toHaveAttribute("readonly");
  expect(price).toHaveAttribute("aria-invalid", "true");
  expect(screen.queryByText(/Пока берём ручную цену 0/)).toBeNull();
  fireEvent.change(price, { target: { value: "8,5" } });
  expect(container.querySelector(".big")).toHaveTextContent("268,5");
  expect(price).not.toHaveAttribute("aria-invalid");
  expect(JSON.parse(localStorage.getItem(KEY)).gramSource).toBe("auto");
  expect(fetchMock).not.toHaveBeenCalled();
});

describe("проверка полноты заказа", () => {
  const station = { days: "30", purchaseDays: "42", purchaseMode: "packs",
    arrivals: [
      { id: "1", name: "Лайм", grams: "1000", price: "8000", packG: "100" },
      { id: "2", name: "Груша", grams: "200", price: "800", packG: "50" },
      { id: "3", name: "Мята", grams: "100", price: "500", packG: "25" },
    ], inv: { Лайм: { end: "400" }, Груша: { end: "" }, Мята: { end: "125" } } };
  const click = name => fireEvent.click(screen.getByText(name, { selector: "button, button > span" }).closest("button"));
  const plan = () => within(screen.getByRole("region", { name: "Что заказать" }));
  const csv = () => decodeURIComponent(plan().getByRole("link").getAttribute("href").split(",")[1])
    .split("\n").map(line => line.split(";"));
  const fill = (name, value) => fireEvent.change(fieldByLabel(name), { target: { value } });

  it("сверяет пропуски, строки и бюджет на экране, в буфере и CSV вплоть до полного замера", async () => {
    seed(station);
    await boot();
    click("2 Остатки");
    const check = async (warning, amount, order) => {
      const [header, ...lines] = csv();
      expect(header).toHaveLength(warning ? 13 : 12);
      expect(lines.map(line => line[0])).toEqual(order.map(([name]) => name));
      expect(lines.reduce((sum, line) => sum + Number(line[9]), 0)).toBe(amount);
      for (const [index, cells] of lines.entries()) {
        expect(cells.slice(6, 9)).toEqual(order[index].slice(1));
        expect(cells[12]).toBe(warning || undefined);
      }
      if (warning) expect(plan().getByRole("status")).toHaveTextContent(warning);
      else expect(plan().queryByRole("status")).toBeNull();
      const budget = plan().getByText(warning ? "Бюджет неполного заказа" : "Ориентир бюджета");
      expect(budget.closest(".row")).toHaveTextContent(amount.toLocaleString("ru-RU").replace(/\s/g, " ") + " ₽");
      expect(plan().queryAllByText(/₽$/)).toHaveLength(order.length > 1 ? order.length + 1 : 1);
      click(warning ? "Скопировать неполный заказ" : "Скопировать список закупки");
      const expected = order.map(([name, grams, packs, pack]) => name + " — " + packs + " × " + pack + " г (" + grams + " г)");
      expect(navigator.clipboard.writeText).toHaveBeenLastCalledWith([warning,"Заказ на 42 дн.",...expected].filter(Boolean).join("\n"));
      await plan().findByText("Список скопирован");
    };
    const lime = ["Лайм", "500", "5", "100"], mint = ["Мята", "100", "4", "25"], pear = ["Груша", "250", "5", "50"];
    await check("Неполный заказ. С ошибкой веса — 1. Без замера — 1.", 4000, [lime]);
    click("Исправить вес на полке");
    expect(screen.getByLabelText("Мята: осталось")).toHaveFocus();
    fill("Мята: осталось", "25");
    await check("Неполный заказ. Без замера — 1.", 4500, [mint, lime]);
    click("К пропущенному замеру");
    expect(screen.getByLabelText("Груша: осталось")).toHaveFocus();
    fill("Груша: осталось", "25");
    await check("", 5500, [pear, mint, lime]);
    expect(plan().getByText(/уходит 5,83 г в день/)).toBeVisible();
    expect(plan().getByText("на 1 000 ₽")).toBeVisible();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("снимает подтверждение копирования сразу после правки и игнорирует запоздалый ответ", async () => {
    seed({ ...station, inv: { Лайм: { end: "400" }, Груша: { end: "25" }, Мята: { end: "25" } } });
    await boot();
    click("2 Остатки");
    let done;
    navigator.clipboard.writeText.mockImplementationOnce(() => new Promise(resolve => { done = resolve; }));
    click("Скопировать список закупки");
    fill("Запас на", "30");
    await act(async () => done());
    expect(plan().queryByText("Список скопирован")).toBeNull();
    click("Скопировать список закупки");
    await plan().findByText("Список скопирован");
    expect(navigator.clipboard.writeText).toHaveBeenLastCalledWith(expect.stringContaining("Заказ на 30 дн."));
    fill("Лайм: осталось", "450");
    expect(plan().queryByText("Список скопирован")).toBeNull();
  });

  it("показывает сбой копирования рядом с CSV, не выдаёт запоздалый отказ за результат повтора", async () => {
    seed(station);
    await boot();
    click("2 Остатки");
    navigator.clipboard.writeText.mockRejectedValueOnce(new Error("denied"));
    click("Скопировать неполный заказ");
    expect(await plan().findByRole("alert")).toHaveTextContent("Скачайте CSV");
    let reject;
    navigator.clipboard.writeText.mockImplementationOnce(() => new Promise((ok, fail) => { reject = fail; }));
    click("Скопировать неполный заказ");
    click("Скопировать неполный заказ");
    await plan().findByText("Список скопирован");
    await act(async () => reject(new Error("late")));
    expect(plan().getByText("Список скопирован")).toBeVisible();
    expect(plan().queryByRole("alert")).toBeNull();
  });
});

describe("безопасный прогноз закупки", () => {
  const station = { days: "30", purchaseDays: "42", purchaseMode: "packs",
    arrivals: [{ id: "one", name: "Лайм", grams: "1000", price: "8000", packG: "100",
      supplier: "Учебный", purchaseDate: "2026-03-01" }], inv: { Лайм: { end: "400" } } };
  const click = name => fireEvent.click(screen.getByRole("button", { name }));
  const change = (name, value) => fireEvent.change(fieldByLabel(name), { target: { value } });
  const csv = name => decodeURIComponent(screen.getByRole("link", { name }).getAttribute("href"));

  it("не даёт скопировать заказ на 248 пачек, отправить или закрыть пустой период", async () => {
    seed(station);
    const { container } = await boot();
    click("2 Остатки");
    expect(screen.getByText("5 × 100 г · 500 г")).toBeVisible();
    change("Сколько дней прошло", "");
    expect(screen.queryByText(/248 × 100/)).toBeNull();
    expect(fieldByLabel("Сколько дней прошло")).toHaveAttribute("aria-invalid", "true");
    expect(screen.queryByText("Скопировать список закупки")).toBeNull();
    expect(screen.queryByText("Скачать закупку CSV")).toBeNull();
    expect(screen.queryByText(/В план закупки нужно/)).toBeNull();
    expect(screen.getByRole("button", { name: "Закрыть период и начать новый" })).toBeDisabled();
    expect(container.querySelector(".big")).toHaveTextContent("256,5");
    click("4 Отчёт");
    expect(screen.getByRole("button", { name: "Отправить отчёт" })).toBeDisabled();
    expect(csv("Скачать таблицу CSV").split("\n")[1].split(";").at(-1)).toBe("");
    expect(container.querySelector("textarea.ta").value).not.toContain("период 0 дн.");
    click("Проверить период");
    expect(screen.getByRole("region", { name: "Период" })).toHaveFocus();
    expect(screen.getByLabelText("Лайм: осталось")).toHaveValue("400");
    change("Сколько дней прошло", "30");
    expect(csv("Скачать закупку CSV")).toContain(";42;440;500;5;100;4000;");
    expect(screen.getByRole("button", { name: "Закрыть период и начать новый" })).toBeEnabled();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("отделяет ошибку срока закупки от факта пересчёта и сохраняет дробные дни", async () => {
    seed({ ...station, days: "30,5", purchaseDays: "4/2" });
    const { container } = await boot();
    click("2 Остатки");
    expect(fieldByLabel("Запас на")).toHaveAttribute("aria-invalid", "true");
    expect(screen.queryByText(/Полки хватает на/)).toBeNull();
    expect(screen.queryByText("Скачать закупку CSV")).toBeNull();
    expect(screen.getByRole("button", { name: "Закрыть период и начать новый" })).toBeEnabled();
    click("Взять период · 30,5 дн.");
    expect(fieldByLabel("Запас на")).toHaveValue("");
    expect(csv("Скачать закупку CSV")).toContain(";30,5;200;200;2;100;1600;");
    click("Скопировать список закупки");
    expect(navigator.clipboard.writeText).toHaveBeenCalledWith(expect.stringContaining("Заказ на 30,5 дн."));
    click("4 Отчёт");
    expect(container.querySelector("textarea.ta").value).toContain("период 30,5 дн.");
    expect(screen.getByRole("button", { name: "Отправить отчёт" })).toBeEnabled();
    click("2 Остатки");
    click("Закрыть период и начать новый");
    await screen.findByText("Закрытые периоды · 1");
    expect(csv("Скачать историю CSV").split("\n")[1].split(";")[1]).toBe("30,5");
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

it("продажи по кассе — не отправляет ошибочный факт и возвращает к полю даже после удаления замера", async () => {
  seed({ arrivals: [{ id: "one", name: "Лайм", grams: "1000", price: "8000" }], inv: { Лайм: { end: "0" } } });
  const { container } = await boot();
  const button = name => screen.getByRole("button", { name });
  const sales = () => fieldByLabel("Кальянов продано за период");
  const change = (field, value) => fireEvent.change(field, { target: { value } });
  fireEvent.click(button("2 Остатки"));
  change(sales(), "4о");
  expect(screen.queryByText("За период это")).toBeNull();
  expect(sales()).toHaveAttribute("aria-invalid", "true");
  expect(button("Закрыть период и начать новый")).toBeDisabled();
  change(screen.getByLabelText("Лайм: осталось"), "");
  fireEvent.click(button("4 Отчёт"));
  expect(container.querySelector("textarea.ta").value).toContain("по кассе");
  expect(button("Отправить отчёт")).toBeDisabled();
  fireEvent.click(button("Проверить продажи"));
  expect(screen.getByRole("region", { name: "Сколько реально кладёте в чашу" })).toHaveFocus();
  expect(sales()).toHaveValue("4о");
  change(sales(), "40");
  change(screen.getByLabelText("Лайм: осталось"), "0");
  expect(sales()).not.toHaveAttribute("aria-invalid");
  expect(screen.getByText("За период это").closest(".row")).toHaveTextContent("+320 ₽");
  fireEvent.click(button("Закрыть период и начать новый"));
  await screen.findByText("Закрытые периоды · 1");
  expect(JSON.parse(localStorage.getItem(KEY)).history[0]).toMatchObject({ factHookahs: 40, factGrams: 25, deltaRub: 320 });
});

it("продажи по кассе — сверяет граммы за период без округления на чашу", async () => {
  seed({ arrivals: [{ id: "one", name: "Лайм", grams: "48,01", price: "408,09" }], inv: { Лайм: { end: "0" } },
    factHookahs: "2", manualGram: "8,50", gramSource: "manual" });
  await boot();
  fireEvent.click(screen.getByRole("button", { name: "2 Остатки" }));
  const total = screen.getByText("За период это").closest(".row");
  expect(total).toHaveTextContent("0,01 г × 8,50 ₽/г");
  expect(total).toHaveTextContent("+0,09 ₽");
});

it("возвращает к цене расходника из отчёта, сохраняет черновик и считает месяц до округления", async () => {
  seed({ bowls: [], hookahs: "10", supplies: [
    { id: "s1", name: "Фольга", cost: "1 200,50 ₽" }, { id: "s2", name: "Ёршики", cost: "0,05" },
  ], arrivals: [{ name: "Лайм", grams: "100", price: "800" }], inv: { Лайм: { end: "40" } } });
  const click = name => fireEvent.click(screen.getByRole("button", { name }));
  const change = (field, value) => fireEvent.change(field, { target: { value } });
  const first = await boot();
  click("3 Расчёт");
  expect(first.container.querySelector(".big")).toHaveTextContent("368,06");
  change(screen.getByDisplayValue("1 200,50 ₽"), "");
  expect(first.container.querySelector(".big")).toHaveTextContent("—");
  expect(first.container.querySelector(".nav-v")).toBeEmptyDOMElement();
  expect(screen.queryByText("Всего за месяц")).toBeNull();
  expect(screen.queryByText("Расходники на кальян")).toBeNull();
  expect(screen.queryByText("Один кальян стоит")).toBeNull();
  click("2 Остатки");
  expect(screen.getByRole("button", { name: "Закрыть период и начать новый" })).toBeDisabled();
  first.unmount();

  const { container } = await boot();
  click("4 Отчёт");
  expect(screen.getByRole("button", { name: "Отправить отчёт" })).toBeDisabled();
  expect(screen.getByRole("button", { name: "Скопировать текст" })).toBeDisabled();
  expect(container.querySelector("textarea.ta").value).not.toContain("Себестоимость кальяна");
  click("Проверить расходники");
  const input = screen.getByLabelText("Фольга · сумма за месяц");
  expect(input).toHaveFocus();
  expect(input).toHaveValue("");
  expect(input).toHaveAttribute("aria-invalid", "true");
  expect(input).toHaveAccessibleDescription(/укажите 0/i);
  change(input, "1 20,50 ₽");
  expect(input).toHaveAccessibleDescription(/например/i);
  change(input, "1 200,50 ₽");
  expect(input).not.toHaveAttribute("aria-invalid");
  expect(container.querySelector(".big")).toHaveTextContent("368,06");
  expect(screen.getByText("Всего за месяц").closest(".row")).toHaveTextContent("1 200,55 ₽");
  expect(screen.getByText("Расходники на кальян").closest(".row")).toHaveTextContent("120,06 ₽");
  click("4 Отчёт");
  const report = container.querySelector("textarea.ta").value.replace(/\s+/gu, " ");
  expect(report).toContain("Себестоимость кальяна: 368,06 ₽");
  expect(report).toContain("расходники 120,06");
  expect(report).toContain("бюджет 3 680,55 ₽ · выручка 9 000 ₽ · остаток после себестоимости 5 319,45 ₽");
  expect(screen.getByRole("button", { name: "Отправить отчёт" })).toBeEnabled();
  expect(fetchMock).not.toHaveBeenCalled();
});

it("не блокирует расчёт пустой строкой расходников, явным нулём или удалением черновика", async () => {
  seed({ supplies: [] });
  const { container } = await boot();
  const click = name => fireEvent.click(screen.getByRole("button", { name }));
  click("3 Расчёт");
  click("Добавить расходник");
  expect(container.querySelector(".big")).toHaveTextContent("255,5");
  const title = screen.getByLabelText("Название расходника 1");
  expect(title).toHaveFocus();
  fireEvent.change(title, { target: { value: "Салфетки" } });
  expect(container.querySelector(".big")).toHaveTextContent("—");
  const amount = screen.getByLabelText("Салфетки · сумма за месяц");
  fireEvent.change(amount, { target: { value: "0" } });
  expect(container.querySelector(".big")).toHaveTextContent("255,5");
  fireEvent.change(amount, { target: { value: "ошибка" } });
  click("Удалить строку");
  expect(screen.queryByText("Проверьте поля расчёта")).toBeNull();
  expect(container.querySelector(".big")).toHaveTextContent("255,5");
});

describe("защита от повторного прихода", () => {
  const csvPreview = async (container, text, name = "Поставка.csv") => {
    const file = new File([text], name, { type: "text/csv" });
    file.arrayBuffer = async () => new TextEncoder().encode(text).buffer;
    upload(container, ".xlsx,.xls,.csv", file);
    await screen.findByText("Что в каких колонках");
    fireEvent.click(screen.getByText("Показать, что получилось"));
    return screen.getByRole("region", { name: "Нашлось позиций: 1" });
  };
  const existing = () => seed({
    arrivals: [{ id: "a1", name: "Лайм", brand: "", grams: "375", price: "1830.75", packG: "125", invoiceId: "i1" }],
    invoices: [{ id: "i1", name: "Поставка.csv", supplier: "Север" }],
    inv: { Лайм: { end: "0" } },
  });
  const data = () => JSON.parse(localStorage.getItem(KEY));
  const another = "Товар;Фасовка, г;Количество;Цена за 100 г\nЛайм;150;3;407,03";

  it("предупреждает о правке цены и веса, оставляет прежнюю накладную при отказе и сохраняет обе только по подтверждению", async () => {
    existing();
    const { container } = await boot();
    fireEvent.click(screen.getByText("1 Приход"));
    const card = await csvPreview(container, another);
    expect(within(card).getByRole("status")).toHaveTextContent("Похожая накладная");
    expect(within(card).getByRole("status")).toHaveTextContent(/Поставка.csv.*Север.*375 г.*1\s?830,75 ₽/);
    expect(within(card).getByRole("status")).toHaveTextContent(/\+75 г.*\+0,89 ₽/);
    expect(within(card).queryByText("Добавить всё в приход")).toBeNull();
    window.confirm.mockReturnValueOnce(false);
    fireEvent.click(within(card).getByText("Добавить отдельно"));
    await waitFor(() => expect(window.confirm).toHaveBeenCalledTimes(1));
    expect(data().arrivals).toHaveLength(1);
    expect(card).toBeVisible();
    const button = within(card).getByText("Добавить отдельно");
    fireEvent.click(button);
    fireEvent.click(button);
    await screen.findByText("Накладные за период · 2");
    expect(window.confirm).toHaveBeenCalledTimes(2);
    expect(data().arrivals).toMatchObject([{ grams: "450", price: "1831.64" }, { grams: "375", price: "1830.75" }]);
    fireEvent.click(screen.getByText("4 Отчёт"));
    expect(container.querySelector("textarea.ta").value).toMatch(/Реализация: 825 г \/ 3\s?662,39 ₽/);
    expect(decodeURIComponent(screen.getByText("Скачать таблицу CSV").closest("a").href)).toContain(";825;3662,39;");
  });

  it("не принимает пересчитанный в килограммах файл с другим именем за новую поставку без подтверждения", async () => {
    existing();
    const { container } = await boot();
    fireEvent.click(screen.getByText("1 Приход"));
    const card = await csvPreview(container, "Товар;Фасовка, кг;Количество;Цена за кг\nЛайм;0,125;3;4882", "Новое имя.csv");
    expect(within(card).getByText("Добавить повторно")).toBeVisible();
    fireEvent.click(within(card).getByText("Отменить"));
    expect(window.confirm).not.toHaveBeenCalled();
    expect(data().arrivals).toHaveLength(1);
  });

  it("пересчитывает разницу после смены единицы цены у того же файла и оставляет прежнюю цену при отмене", async () => {
    vi.stubGlobal("crypto", webcrypto);
    seed();
    const { container } = await boot();
    fireEvent.click(screen.getByText("1 Приход"));
    const original = "Товар;Фасовка, г;Количество;Цена за шт\nЛайм;125;3;610,25";
    const first = await csvPreview(container, original);
    fireEvent.click(within(first).getByText("Добавить всё в приход"));
    await screen.findByText("Накладные за период · 1");
    const again = await csvPreview(container, original);
    fireEvent.click(within(again).getByText("Изменить колонки"));
    fireEvent.change(fieldByLabel("Как указана цена"), { target: { value: "total" } });
    fireEvent.click(screen.getByText("Показать, что получилось"));
    const updated = screen.getByRole("region", { name: "Нашлось позиций: 1" });
    expect(within(updated).getByRole("status")).toHaveTextContent(/Этот файл уже загружен.*Разница −1\s?220,50 ₽/);
    expect(within(updated).getByText("Добавить отдельно")).toBeVisible();
    fireEvent.click(within(updated).getByText("Отменить"));
    expect(data().arrivals).toMatchObject([{ grams: "375", price: "1830.75" }]);
  });

  it("игнорирует отложенное подтверждение, если пользователь уже отменил импорт", async () => {
    vi.stubGlobal("crypto", webcrypto);
    seed();
    const { container } = await boot();
    fireEvent.click(screen.getByText("1 Приход"));
    const original = "Товар;Фасовка, г;Количество;Цена за шт\nЛайм;125;3;610,25";
    const first = await csvPreview(container, original);
    fireEvent.click(within(first).getByText("Добавить всё в приход"));
    await screen.findByText("Накладные за период · 1");
    const again = await csvPreview(container, original);
    let resolve;
    window.confirm.mockReturnValueOnce(new Promise(done => { resolve = done; }));
    fireEvent.click(within(again).getByText("Добавить повторно"));
    fireEvent.click(within(again).getByText("Отменить"));
    await act(async () => resolve(true));
    expect(data().invoices).toHaveLength(1);
    expect(data().arrivals).toMatchObject([{ grams: "375", price: "1830.75" }]);
  });
  describe("накладные на границе периодов", () => {
    const original = "Товар;Фасовка, г;Количество;Цена за шт\nЛайм;125;3;610,25";
    const click = label => fireEvent.click(screen.getByText(label));
    const close = async () => {
      click("2 Остатки");
      click("Закрыть период и начать новый");
      await screen.findByText("Закрытые периоды · 1");
    };
    const accepted = async () => {
      vi.stubGlobal("crypto", webcrypto);
      seed({ inv: { Лайм: { start: "0", end: "375" } } });
      const { container } = await boot();
      click("1 Приход");
      await csvPreview(container, original);
      click("Добавить всё в приход");
      await screen.findByText("Накладные за период · 1");
      return container;
    };

    const countFile = (kg, slow = false) => {
      const bytes = new TextEncoder().encode("Товар;Ед.;Остаток\nЛайм;кг;" + kg);
      const file = new File([bytes], "Полка.csv", { type: "text/csv" });
      let finish;
      file.arrayBuffer = () => slow ? new Promise(resolve => { finish = resolve; }) : Promise.resolve(bytes.buffer);
      fireEvent.change(screen.getByLabelText("Файл замеров"), { target: { files: [file] } });
      return () => act(async () => { finish(bytes.buffer); });
    };

    it("сверка замеров перед закрытием сохраняет файл при отказе и переносит применённый вес", async () => {
      await accepted();
      click("2 Остатки");
      countFile("0,34125");
      await screen.findByText("Будет обновлено");
      window.confirm.mockReturnValueOnce(false);
      await act(async () => click("Закрыть период и начать новый"));
      expect(window.confirm).toHaveBeenLastCalledWith(expect.stringContaining("Замеры из файла не запишутся"));
      expect(data().history).toHaveLength(0);
      click("Проверить замеры из файла");
      expect(screen.getByRole("region", { name: "Импорт замеров" })).toHaveFocus();
      expect(screen.getByLabelText("Лайм: осталось")).toHaveValue("375");
      click("Применить замеры");
      expect(screen.queryByText("Проверить замеры из файла")).toBeNull();
      await close();
      expect(window.confirm.mock.lastCall[0]).not.toMatch(/Замеры из файла/);
      expect(data().inv.Лайм).toEqual({ start: "341.25", end: "" });
      expect(Number(data().prices.Лайм)).toBeCloseTo(1830.75 / 375);
      expect(data().history[0]).toMatchObject({ usedG: 33.75, stockG: 341.25 });
      cleanup();
      await boot();
      click("4 Отчёт");
      click("Вернуть последний период");
      await screen.findByText("Пересчитайте полку");
      expect(screen.getByLabelText("Лайм: осталось")).toHaveValue("341.25");
      expect(data().arrivals).toMatchObject([{ grams: "375", price: "1830.75" }]);
      expect(data().invoices).toHaveLength(1);
      expect(data().history).toHaveLength(0);
    });

    it("сверка замеров перед возвратом позволяет вернуться к файлу, совпадение не требует решения", async () => {
      await accepted();
      click("2 Остатки");
      countFile("0,375");
      await screen.findByText("Совпало с полкой");
      expect(screen.queryByText("Проверить замеры из файла")).toBeNull();
      await close();
      expect(window.confirm.mock.lastCall[0]).not.toMatch(/Замеры из файла/);
      click("2 Остатки");
      countFile("0,34125");
      await screen.findByText("Будет обновлено");
      click("4 Отчёт");
      window.confirm.mockReturnValueOnce(false);
      await act(async () => click("Вернуть последний период"));
      expect(window.confirm).toHaveBeenLastCalledWith(expect.stringContaining("Замеры из файла не запишутся"));
      click("Проверить замеры из файла");
      expect(screen.getByRole("region", { name: "Импорт замеров" })).toHaveFocus();
      click("Отменить импорт замеров");
      click("4 Отчёт");
      expect(screen.queryByText("Проверить замеры из файла")).toBeNull();
      click("Вернуть последний период");
      await screen.findByText("Пересчитайте полку");
      expect(screen.getByLabelText("Лайм: осталось")).toHaveValue("375");
    });

    it("сверка замеров отменяет устаревшее подтверждение после выбора файла в той же вкладке", async () => {
      await accepted();
      click("2 Остатки");
      let confirm;
      window.confirm.mockReturnValueOnce(new Promise(done => { confirm = done; }));
      click("Закрыть период и начать новый");
      countFile("0,34125");
      await screen.findByText("Будет обновлено");
      await act(async () => confirm(true));
      expect(data().history).toHaveLength(0);
      expect(data().arrivals).toHaveLength(1);
      expect(screen.getByText("Применить замеры")).toBeVisible();
    });

    it("сверка замеров предупреждает о чтении и не применяет запоздалый файл к следующему периоду", async () => {
      await accepted();
      click("2 Остатки");
      const finish = countFile("0,34125", true);
      await close();
      expect(window.confirm).toHaveBeenLastCalledWith(expect.stringContaining("Замеры из файла не запишутся"));
      await finish();
      click("2 Остатки");
      expect(screen.queryByText("Будет обновлено")).toBeNull();
      expect(screen.getByLabelText("Лайм: было")).toHaveValue("375");
      expect(screen.getByLabelText("Лайм: осталось")).toHaveValue("");
    });

    it("считает средний грамм по складу из начального остатка и новых закупок", async () => {
      const container = await accepted();
      await close();
      click("1 Приход");
      const average = () => screen.getByText("Средний грамм по складу").closest(".row").querySelector(".out");
      expect(average()).toHaveTextContent("4,88 ₽");
      await csvPreview(container, "Товар;Фасовка, г;Количество;Цена за шт\nЛайм;125;1;1220,75", "Вторая.csv");
      click("Добавить всё в приход");
      await screen.findByText("Накладные за период · 1");
      expect(average()).toHaveTextContent("6,10 ₽");
      expect(screen.getByText("Всего на полке").closest(".row")).toHaveTextContent(/500 г · 3\s?051,50 ₽/);
    });

    it("не выдаёт неизвестную цену начального остатка за ноль", async () => {
      seed({ inv: { Лайм: { start: "375", end: "" } } });
      await boot();
      click("1 Приход");
      const average = screen.getByText("Средний грамм по складу").closest(".row");
      expect(average).toHaveTextContent("Укажите цену начального остатка");
      expect(average.querySelector(".out")).toHaveTextContent("—");
      expect(screen.getByText("Всего на полке").closest(".row").querySelector(".out")).toHaveTextContent(/^375 г$/);
    });

    it("при отказе сохраняет сверку, при закрытии убирает её вместе с риском повторного прихода", async () => {
      const container = await accepted();
      await csvPreview(container, original);
      expect(screen.getByText("Добавить повторно")).toBeVisible();
      click("2 Остатки");
      window.confirm.mockReturnValueOnce(false);
      await act(async () => click("Закрыть период и начать новый"));
      click("1 Приход");
      expect(screen.getByText("Добавить повторно")).toBeVisible();
      await close();
      click("1 Приход");
      expect(screen.queryByText("Добавить всё в приход")).toBeNull();
      expect(screen.queryByText("Нашлось позиций: 1")).toBeNull();
      expect(window.confirm).toHaveBeenLastCalledWith(expect.stringContaining("Открытая накладная"));
      expect(data().inv.Лайм.start).toBe("375");
      expect(data().arrivals).toEqual([]);
    });

    it("после перезапуска узнаёт накладную прошлого периода, новый приход только по подтверждению", async () => {
      await accepted();
      await close();
      cleanup();
      const { container } = await boot();
      click("1 Приход");
      const preview = await csvPreview(container, original, "Снова.csv");
      expect(within(preview).getByRole("status")).toHaveTextContent("Этот файл уже был в прошлом периоде.");
      window.confirm.mockReturnValueOnce(false);
      await act(async () => click("Добавить новую поставку"));
      expect(data().arrivals).toEqual([]);
      expect(data().periodUndo).not.toBeNull();
      click("Добавить новую поставку");
      await screen.findByText("Накладные за период · 1");
      expect(screen.getByText("на полке 750 г")).toBeVisible();
      expect(data().arrivals).toHaveLength(1);
      expect(data().periodUndo).toBeNull();
      await csvPreview(container, original);
      expect(screen.getByText("Добавить повторно")).toBeVisible();
      expect(screen.queryByText("Добавить новую поставку")).toBeNull();
    });

    it("сверяет пересохранённые строки до первого изменения и отменяет выбор файла при возврате периода", async () => {
      const container = await accepted();
      await close();
      click("1 Приход");
      const preview = await csvPreview(container, "Товар;Фасовка, кг;Количество;Цена за кг\nЛайм;0,125;3;4882", "Новый.csv");
      expect(within(preview).getByRole("status")).toHaveTextContent("Такие же позиции были в прошлом периоде.");
      click("4 Отчёт");
      click("Вернуть последний период");
      await screen.findByText("Пересчитайте полку");
      click("1 Приход");
      expect(screen.queryByText("Нашлось позиций: 1")).toBeNull();
      expect(data().arrivals).toHaveLength(1);
      expect(data().previousInvoiceFiles).toBeNull();
      await csvPreview(container, original);
      expect(screen.getByText("Добавить повторно")).toBeVisible();
    });

    it("не принимает запоздалый результат чтения из закрытого периода", async () => {
      existing();
      const { container } = await boot();
      click("1 Приход");
      let reject;
      const file = new File([], "Файл.csv");
      file.arrayBuffer = () => new Promise((_, no) => { reject = no; });
      upload(container, ".xlsx,.xls,.csv", file);
      expect(screen.getByText("Читаю файл…")).toBeVisible();
      await close();
      await act(async () => reject(new Error("late read")));
      click("1 Приход");
      expect(screen.queryByText("Не вышло")).toBeNull();
      expect(screen.queryByText("Читаю файл…")).toBeNull();
    });

    it("помнит отпечаток прошлой накладной после новой закупки и перезапуска", async () => {
      const container = await accepted();
      const file = data().invoices[0].fingerprint;
      await close();
      click("1 Приход");
      await csvPreview(container, original.replace("Лайм", "Слива"), "Другая.csv");
      click("Добавить всё в приход");
      await screen.findByText("Накладные за период · 1");
      expect(data().periodUndo).toBeNull();
      cleanup();
      const loaded = await boot();
      click("1 Приход");
      await csvPreview(loaded.container, original, "Копия.csv");
      expect(screen.getByText("Добавить новую поставку")).toBeVisible();
      expect(data().previousInvoiceFiles).toEqual({ id: data().history[0].id, fingerprints: [file] });
      expect(data().arrivals).toMatchObject([{ name: "Слива" }]);
    });

    it("игнорирует ответ на старый вопрос о закрытии после перехода к новой накладной", async () => {
      const container = await accepted();
      click("2 Остатки");
      let answer;
      window.confirm.mockReturnValueOnce(new Promise(done => { answer = done; }));
      click("Закрыть период и начать новый");
      click("1 Приход");
      await csvPreview(container, original.replace("Лайм", "Слива"), "Новая.csv");
      await act(async () => answer(true));
      expect(data().history).toHaveLength(0);
      expect(data().arrivals).toHaveLength(1);
      expect(screen.getByText("Добавить всё в приход")).toBeVisible();
    });

    it("напоминает про несохранённую правку и оставляет черновик при отказе от закрытия", async () => {
      await accepted();
      click("Исправить");
      fireEvent.change(fieldByLabel("Сумма поставки"), { target: { value: "1730,15" } });
      click("2 Остатки");
      window.confirm.mockReturnValueOnce(false);
      await act(async () => click("Закрыть период и начать новый"));
      expect(window.confirm).toHaveBeenLastCalledWith(expect.stringContaining("Правки поставки"));
      click("1 Приход");
      expect(fieldByLabel("Сумма поставки")).toHaveValue("1730,15");
      click("Сохранить поставку");
      expect(data().arrivals).toMatchObject([{ price: "1730.15" }]);
    });

    it("убирает отпечаток удалённого периода и не мешает новой поставке", async () => {
      const container = await accepted();
      await close();
      expect(data().previousInvoiceFiles?.fingerprints).toHaveLength(1);
      await act(async () => fireEvent.click(screen.getByRole("button", { name: "Удалить период" })));
      expect(data().previousInvoiceFiles).toBeNull();
      click("1 Приход");
      await csvPreview(container, original);
      expect(screen.getByText("Добавить всё в приход")).toBeVisible();
    });
  });
});
