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
    // апдейты Telegram-вебхука уходят боту, отчёты приложения — в таблицу
    if (d.update_id !== undefined) {
      if (BOT_TOKEN && !alreadyHandled(d.update_id)) handleUpdate(d);
      return out({ ok: true });
    }
    var target = d.type === 'delete' ? 'Удаления' : 'Отчёты';
    sheetFor(target).appendRow(rowFrom(d));
    return out({ ok: true });
  } catch (err) {
    return out({ ok: false, error: String(err) });
  }
}

// проверка, что развёртывание живое: откройте URL в браузере.
// ver позволяет убедиться, что задеплоена свежая версия кода
function doGet() {
  return out({ ok: true, service: 'foodcost-admin', ver: 3, bot: BOT_TOKEN ? 'on' : 'off' });
}

function out(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}
