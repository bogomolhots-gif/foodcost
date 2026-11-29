/**
 * Админка Food cost на Google Таблице.
 *
 * Установка:
 *  1. Создайте таблицу → Расширения → Apps Script → вставьте этот код.
 *  2. Развернуть → Новое развёртывание → Веб-приложение.
 *     Выполнять от имени: я. Доступ: все.
 *  3. Скопируйте URL и вставьте в ADMIN_ENDPOINT в src/App.jsx.
 *  4. Для приветствия бота: впишите BOT_TOKEN ниже и назначьте
 *     вебхук Telegram на этот же URL (api.telegram.org/bot<токен>/setWebhook).
 *
 * Листы создаются сами: «Отчёты» и «Удаления».
 */

/* ── Telegram-бот: приветствие ───────────────────────────── */
var BOT_TOKEN = '';   // токен из BotFather; в публичном репозитории оставлен пустым
var APP_URL   = 'https://bogomolhots-gif.github.io/foodcost/';

// Telegram не принимает 302-ответ Apps Script и повторяет апдейты —
// запоминаем последний обработанный, чтобы не слать приветствие дважды
function alreadyHandled(updateId) {
  var props = PropertiesService.getScriptProperties();
  var last = Number(props.getProperty('last_update_id') || 0);
  if (updateId <= last) return true;
  props.setProperty('last_update_id', String(updateId));
  return false;
}

function handleUpdate(u) {
  var msg = u.message;
  if (!msg || !msg.chat || msg.chat.type !== 'private') return;
  var isStart = (msg.text || '').indexOf('/start') === 0;
  var text = isStart
    ? 'Привет! Это Food cost · станция от «Табак без фильтра» 👋\n\n' +
      'Считаю реальную себестоимость кальяна: табак, уголь, чаши и расходники. ' +
      'Веду склад, инвентаризацию по ароматам и показываю динамику по периодам.\n\n' +
      'Жмите кнопку — и начнём считать 👇'
    : 'Все расчёты — внутри приложения 🙂 Жмите кнопку 👇';
  UrlFetchApp.fetch('https://api.telegram.org/bot' + BOT_TOKEN + '/sendMessage', {
    method: 'post',
    contentType: 'application/json',
    payload: JSON.stringify({
      chat_id: msg.chat.id,
      text: text,
      reply_markup: { inline_keyboard: [[{ text: '🚀 Открыть Food cost', web_app: { url: APP_URL } }]] }
    }),
    muteHttpExceptions: true
  });
}

var HEAD = [
  'Дата', 'Заведение', 'Должность', 'Имя', 'Телефон', 'TG ID', 'TG username',
  'Дней в периоде', 'Кальянов в месяц', 'Кальянов факт',
  'Цена грамма ₽', 'Закладка норма г', 'Закладка факт г',
  'Табак ₽', 'Уголь ₽', 'Чаши ₽', 'Расходники ₽', 'Себестоимость ₽',
  'Цена в меню ₽', 'Food cost %', 'Маржа ₽',
  'Ушло г', 'Ушло ₽', 'Остаток г', 'Остаток ₽', 'Ароматов'
];

var REQUEST_HEADER = 'ID отправки';

function sheetFor(name) {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sh = ss.getSheetByName(name);
  if (!sh) sh = ss.insertSheet(name);
  if (!sh.getLastRow()) {
    sh.appendRow(HEAD);
    sh.getRange(1, 1, 1, HEAD.length).setFontWeight('bold');
    sh.setFrozenRows(1);
  }
  return sh;
}

function textCell(value) {
  if (typeof value !== 'string' && typeof value !== 'number') return '';
  var text = String(value);
  return /^\s*[=+\-@]/.test(text) ? "'" + text : text;
}

function numberCell(value) {
  if (typeof value === 'number' && isFinite(value)) return value;
  if (typeof value === 'string' && /^-?\d+(?:[.,]\d+)?$/.test(value)) {
    var number = Number(value.replace(',', '.'));
    if (isFinite(number)) return number;
  }
  return '';
}

function rowFrom(d) {
  var timestamp = new Date(d.ts || Date.now());
  return [
    isNaN(timestamp.getTime()) ? new Date() : timestamp,
    textCell(d.venue), textCell(d.role), textCell(d.name), typeof d.phone === 'string' && d.phone ? "'" + d.phone : '',
    textCell(d.tgId), textCell(d.tgUser),
    numberCell(d.days), numberCell(d.hookahsMonth), numberCell(d.hookahsFact),
    numberCell(d.avgGram), numberCell(d.gramsPerBowl), numberCell(d.factGrams),
    numberCell(d.tobacco), numberCell(d.coal), numberCell(d.bowls), numberCell(d.supplies), numberCell(d.total),
    numberCell(d.price), numberCell(d.fc), numberCell(d.margin),
    numberCell(d.usedG), numberCell(d.usedRub), numberCell(d.stockG), numberCell(d.stockRub), numberCell(d.flavors)
  ];
}

function requestColumn(sheet) {
  var last = Math.max(sheet.getLastColumn(), HEAD.length);
  if (last > HEAD.length) {
    var offset = sheet.getRange(1, HEAD.length + 1, 1, last - HEAD.length).getValues()[0].indexOf(REQUEST_HEADER);
    if (offset !== -1) return HEAD.length + offset + 1;
  }
  var column = last + 1;
  var capacity = sheet.getMaxColumns();
  if (column > capacity) sheet.insertColumnsAfter(capacity, column - capacity);
  sheet.getRange(1, column).setValue(REQUEST_HEADER).setFontWeight('bold');
  return column;
}

function writeSubmission(target, report) {
  var lock = LockService.getScriptLock();
  lock.waitLock(5000);
  try {
    var sheet = sheetFor(target);
    var row = rowFrom(report);
    if (report.requestId) {
      var column = requestColumn(sheet);
      var rows = sheet.getLastRow() - 1;
      if (rows > 0 && sheet.getRange(2, column, rows, 1).createTextFinder(report.requestId)
        .matchCase(true).matchEntireCell(true).findNext()) return { ok: true, duplicate: true };
      while (row.length < column - 1) row.push('');
      row.push(report.requestId);
    }
    sheet.appendRow(row);
    SpreadsheetApp.flush();
    return { ok: true };
  } finally {
    lock.releaseLock();
  }
}

function doPost(e) {
  try {
    var d = JSON.parse(e.postData.contents);
    if (!d || typeof d !== 'object' || Array.isArray(d)) return out({ ok: false, error: 'invalid_request' });
    // апдейты Telegram-вебхука уходят боту, отчёты приложения — в таблицу
    if (d.update_id !== undefined) {
      if (BOT_TOKEN && !alreadyHandled(d.update_id)) handleUpdate(d);
      return out({ ok: true });
    }
    if (d.requestId !== undefined && (typeof d.requestId !== 'string' || !/^r_[a-z0-9-]{16,80}$/.test(d.requestId))) {
      return out({ ok: false, error: 'invalid_request' });
    }
    var target = d.type === 'delete' ? 'Удаления' : 'Отчёты';
    return out(writeSubmission(target, d));
  } catch (err) {
    return out({ ok: false, error: 'write_failed' });
  }
}

// проверка, что развёртывание живое: откройте URL в браузере.
// ver позволяет убедиться, что задеплоена свежая версия кода
function doGet() {
  return out({ ok: true, service: 'foodcost-admin', ver: 4, bot: BOT_TOKEN ? 'on' : 'off' });
}

function out(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}
