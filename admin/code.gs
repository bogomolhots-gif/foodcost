/**
 * Админка Food cost на Google Таблице.
 *
 * Установка:
 *  1. Создайте таблицу → Расширения → Apps Script → вставьте этот код.
 *  2. Развернуть → Новое развёртывание → Веб-приложение.
 *     Выполнять от имени: я. Доступ: все.
 *  3. Скопируйте URL и вставьте в ADMIN_ENDPOINT в src/App.jsx.
 *
 * Листы создаются сами: «Отчёты» и «Удаления».
 */

var HEAD = [
  'Дата', 'Заведение', 'Должность', 'Имя', 'Телефон', 'TG ID', 'TG username',
  'Дней в периоде', 'Кальянов в месяц', 'Кальянов факт',
  'Цена грамма ₽', 'Закладка норма г', 'Закладка факт г',
  'Табак ₽', 'Уголь ₽', 'Чаши ₽', 'Расходники ₽', 'Себестоимость ₽',
  'Цена в меню ₽', 'Food cost %', 'Маржа ₽',
  'Ушло г', 'Ушло ₽', 'Остаток г', 'Остаток ₽', 'Ароматов'
];

function sheetFor(name) {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sh = ss.getSheetByName(name);
  if (!sh) {
    sh = ss.insertSheet(name);
    sh.appendRow(HEAD);
    sh.getRange(1, 1, 1, HEAD.length).setFontWeight('bold');
    sh.setFrozenRows(1);
  }
  return sh;
}

function rowFrom(d) {
  return [
    d.ts ? new Date(d.ts) : new Date(),
    d.venue || '', d.role || '', d.name || '', "'" + (d.phone || ''),
    d.tgId || '', d.tgUser || '',
    d.days || '', d.hookahsMonth || '', d.hookahsFact || '',
    d.avgGram || '', d.gramsPerBowl || '', d.factGrams || '',
    d.tobacco || '', d.coal || '', d.bowls || '', d.supplies || '', d.total || '',
    d.price || '', d.fc || '', d.margin || '',
    d.usedG || '', d.usedRub || '', d.stockG || '', d.stockRub || '', d.flavors || ''
  ];
}

function doPost(e) {
  try {
    var d = JSON.parse(e.postData.contents);
    var target = d.type === 'delete' ? 'Удаления' : 'Отчёты';
    sheetFor(target).appendRow(rowFrom(d));
    return out({ ok: true });
  } catch (err) {
    return out({ ok: false, error: String(err) });
  }
}

// проверка, что развёртывание живое: откройте URL в браузере
function doGet() {
  return out({ ok: true, service: 'foodcost-admin' });
}

function out(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}
