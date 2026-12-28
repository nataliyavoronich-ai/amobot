const express = require("express");
const axios = require("axios");
const crypto = require("crypto");
const designerBot = require("./designerBot");
const invoiceFlow = require("./invoiceFlow");
const projectCheck = require("./projectCheck");
const sendProject = require("./sendProject");
const approveProject = require("./approveProject");
const measureImport = require("./measureImport");
const { uploadDirect } = require("./ydDirectUpload");
const { createPassportService } = require("./passportService");
// Бот производства больше не require'ится здесь — он отдельный процесс,
// см. productionBotServer.js.

const UPSTASH_REDIS_REST_URL =
  process.env.UPSTASH_REDIS_REST_URL || "";

const UPSTASH_REDIS_REST_TOKEN =
  process.env.UPSTASH_REDIS_REST_TOKEN || "";
const app = express();

app.use(express.json());
app.use(express.urlencoded({ extended: true }));

// ============================================================
// НАСТРОЙКИ
// ============================================================

const PORT = process.env.PORT || 10000;

// ------------------------------------------------------------
// ТЕСТОВЫЙ ЭКЗЕМПЛЯР БОТА (по умолчанию выключено — боевой бот работает как раньше)
// ------------------------------------------------------------
// BOT_INSTANCE_PREFIX (например "test_") — добавляется к ключам Redis с
// токенами amoMessenger, чтобы тестовый экземпляр бота со СВОИМ приложением
// amoMessenger не затирал токены боевого. Токены amoCRM остаются общими
// (одна интеграция amoCRM на все боты — их нельзя разводить).
// DISABLE_DESIGNER_BOT=1 — не запускать внутри этого процесса бота
// проектировщиков (его рассылки и опрос задач), чтобы тестовый экземпляр
// не дублировал уведомления настоящим проектировщикам.
const INSTANCE_PREFIX = process.env.BOT_INSTANCE_PREFIX || "";
const DESIGNER_BOT_DISABLED = process.env.DISABLE_DESIGNER_BOT === "1";
const AMOMESSENGER_ACCESS_TOKEN_KEY = `${INSTANCE_PREFIX}amomessenger_access_token`;
const AMOMESSENGER_REFRESH_TOKEN_KEY = `${INSTANCE_PREFIX}amomessenger_refresh_token`;

const AMOCRM_SUBDOMAIN = "zlmk";

const AMOMESSENGER_CLIENT_ID =
  process.env.AMOMESSENGER_CLIENT_ID || "";

const AMOMESSENGER_CLIENT_SECRET =
  process.env.AMOMESSENGER_CLIENT_SECRET || "";

const AMOMESSENGER_REDIRECT_URI =
  process.env.AMOMESSENGER_REDIRECT_URI ||
  "https://amobot-cpck.onrender.com/oauth/amomessenger/callback";

// amoCRM OAuth
const AMOCRM_CLIENT_ID =
  process.env.AMOCRM_CLIENT_ID || "";

const AMOCRM_CLIENT_SECRET =
  process.env.AMOCRM_CLIENT_SECRET || "";

const AMOCRM_REDIRECT_URI =
  process.env.AMOCRM_REDIRECT_URI ||
  "https://amobot-cpck.onrender.com/amocrm/callback";

const DEBUG_SECRET = process.env.DEBUG_SECRET || "";

const SENSEI_TOKEN = process.env.SENSEI_TOKEN || "";

// ============================================================
// ПОСТОЯННЫЕ ЗНАЧЕНИЯ CRM
// ============================================================

// Значение поля "Инженер" сделки определяется динамически: это имя
// пользователя amoMessenger, от которого пришёл запрос боту (см.
// extractAmoMessengerUserName / getAmoMessengerUserName и
// leadBelongsToEngineer). Здесь хранится только ID самого поля.
const ENGINEER_FIELD_ID = 203849;

const MEASUREMENT_TASK_TYPE_ID = 2746005;

// Тип задачи "Провести зам.(и)" — используется в функции "Провести замер"
const CONDUCT_TASK_TYPE_ID = 2746009;

// Тип задачи "Рез-т замера(и)" — появляется в сделке автоматически
const RESULT_TASK_TYPE_ID = 2746013;

// Тип задачи "Указать рез-т(и)" 
const KP_TASK_TYPE_ID = 2774021;

// Тип задачи "Загруз. отчет(и)" — сценарий "Загрузить фотоотчет"
const REPORT_TASK_TYPE_ID = 2746017;
// Тип задачи "Внести правки(и)" — сценарий "Внести правки"
const CORRECTION_TASK_TYPE_ID = 2990733;
// Поля сделки, которые нужно выводить в сообщениях бота
const CONTRACT_NUMBER_FIELD_ID = 412776; // № договора (текст)
const MEASURE_DATE_FIELD_ID = 175370; // Дата замера (дата)
const MEASURE_TIME_FIELD_ID = 413828; // Время замера (список)
const ADDRESS_FIELD_ID = 175412; // Адрес объекта (текстовая область)
const PRODUCT_FIELD_ID = 172572; // Продукт (список)
const DISCOUNT_FIELD_ID = 552706; // Скидка ОП (число)
const BOT_NOT_ACCEPTED_FIELD_ID = 555162; // [Бот] Не принято
const ENGINEER_COMMENT_FIELD_ID = 555098; // Комментарий инженера (текстовая область)
// Поле "Email рабочий" в сущности Контакт — используется в сценарии
// "Загрузить фотоотчет" при редактировании e-mail клиента.
const CONTACT_EMAIL_FIELD_ID = 141995;

// Поля-ссылки на папки Яндекс.Диска (заполняются ботом автоматически)
const REPORTS_LINK_FIELD_ID = 555436; // "Отчеты и проекты"
const PHOTO_LINK_FIELD_ID = 543238; // "Фото проема №1" (папка "Фотоотчет")
const MEASURE_SHEET_LINK_FIELD_ID = 543236; // "Замерный лист"
const VIDEO_LINK_FIELD_ID = 554160; // "Видеоотчет"
const CONTRACT_LINK_FIELD_ID = 543254; // "Договор (Подписан)"

const YANDEX_DISK_TOKEN = process.env.YANDEX_DISK_TOKEN || "";

const YANDEX_DISK_ROOT_FOLDER = "amoCRM";

// ============================================================
// SELECTEL OBJECT STORAGE (S3-совместимое) — ДУБЛИРОВАНИЕ ФАЙЛОВ
// ============================================================
// Эндпоинт и имя бакета — не секрет, поэтому прямо в коде (как и
// YANDEX_DISK_ROOT_FOLDER выше). Ключи доступа — в Environment Variables.
// Бакет публичный: прямая ссылка на объект открывается без авторизации,
// как и ссылки с Яндекс.Диска.

const SELECTEL_S3_ENDPOINT = "s3.ru-6.storage.selcloud.ru";
const SELECTEL_S3_BUCKET = "amomessenger";
const SELECTEL_S3_REGION = "ru-6";

// Публичные ссылки на файлы открываются НЕ через адрес S3 API выше, а
// через отдельный публичный домен контейнера (вкладка "Домены" в панели
// Selectel) — особенность Selectel Object Storage, не общий стандарт S3.
const SELECTEL_S3_PUBLIC_DOMAIN = "ee9f5ea1-3f56-46cc-af74-b8b35e5438d4.selstorage.ru";

const SELECTEL_S3_ACCESS_KEY = process.env.SELECTEL_S3_ACCESS_KEY || "";
const SELECTEL_S3_SECRET_KEY = process.env.SELECTEL_S3_SECRET_KEY || "";

const MOSCOW_OFFSET_MS = 3 * 60 * 60 * 1000;

// ============================================================
// ГЛАВНОЕ МЕНЮ
// ============================================================

const MAIN_MENU_TEXT = "Выберите задачу для выполнения:";

// text — внутреннее название кнопки (по нему работает вся логика бота),
// display — то, что видит пользователь (со смайлом). Входящий текст кнопки
// приводится к внутреннему названию функцией normalizeMenuText.
const MAIN_MENU_ITEMS = [
  { text: "Подтвердить замер", display: "✅ Подтвердить замер" },
  { text: "Провести замер", display: "📏 Провести замер" },
  { text: "Загрузить фотоотчет", display: "📷 Загрузить отчет" },
  { text: "Внести правки", display: "✏️ Внести правки" },
  { text: "Проверить проект", display: "🔎 Проверить проект" },
  { text: "Отправить проект", display: "📨 Отправить проект" },
  { text: "Согласовать проект", display: "🤝 Согласовать проект" },
  { text: "Создать счет", display: "💵 Создать счет" }
];

const MAIN_MENU_BUTTONS = MAIN_MENU_ITEMS.map((item) => item.display);

// Невидимый признак оформления смайла (U+FE0F) мессенджер может отбросить — сравниваем без него.
function stripEmojiVariation(text) {
  return String(text || "").split("\uFE0F").join("");
}

// «✅ Подтвердить замер» → «Подтвердить замер». Остальной текст не меняется.
function normalizeMenuText(text) {
  const clean = stripEmojiVariation(text).trim();
  const item = MAIN_MENU_ITEMS.find((entry) => stripEmojiVariation(entry.display) === clean);

  return item ? item.text : String(text || "").trim();
}

// ============================================================
// КОМАНДЫ ЗАПУСКА/ПЕРЕЗАПУСКА АЛГОРИТМА
// ============================================================
// Главное меню показывается ТОЛЬКО по этим командам. Любая из этих команд, на каком бы шаге пользователь ни находился полностью перезапускает сценарий.

const START_COMMANDS = new Set([
  "старт",
  "start",
  "/старт",
  "/start",
  "начать",
  "/начать"
]);

function isStartCommand(text) {
  return START_COMMANDS.has(
    String(text || "").trim().toLowerCase()
  );
}

// ============================================================
// ПОСЛЕДНЕЕ СООБЩЕНИЕ БОТА (для повтора при "неизвестной команде")
// ============================================================
//Если пользователь отвечает не тем, что бот ожидает — предупредить его и заново прислать то самое сообщение бота, на которое он неправильно отреагировал. Здесь запоминаем последнее отправленное ботом сообщение (текст + кнопки) для каждого пользователя.

const userLastBotMessage = {};

function wrapSendWithLastMessageTracking(userKey, rawSend) {
  return async (text, buttons, options) => {
    const result = await rawSend(text, buttons, options);

    userLastBotMessage[userKey] = {
      text,
      buttons: buttons || null,
      options: options || null
    };

    return result;
  };
}
// ============================================================
// UPSTASH REDIS — РАБОТА С ТОКЕНАМИ AMOCRM
// ============================================================

async function redisRequest(command) {
  if (
    !UPSTASH_REDIS_REST_URL ||
    !UPSTASH_REDIS_REST_TOKEN
  ) {
    throw new Error(
      "UPSTASH_REDIS_REST_URL или UPSTASH_REDIS_REST_TOKEN не задан"
    );
  }

  const response = await axios.post(
    UPSTASH_REDIS_REST_URL,
    command,
    {
      headers: {
        Authorization:
          `Bearer ${UPSTASH_REDIS_REST_TOKEN}`,
        "Content-Type": "application/json"
      },
      timeout: 30000
    }
  );

  return response.data;
}

async function saveAmoCrmTokensToRedis() {
  if (
    !amocrmAccessToken ||
    !amocrmRefreshToken
  ) {
    throw new Error(
      "Невозможно сохранить пустые токены amoCRM"
    );
  }

  await redisRequest([
    "SET",
    "amocrm_access_token",
    amocrmAccessToken
  ]);

  await redisRequest([
    "SET",
    "amocrm_refresh_token",
    amocrmRefreshToken
  ]);

  console.log(
    "Токены amoCRM сохранены в Upstash Redis."
  );
}

async function loadAmoCrmTokensFromRedis() {
  if (
    !UPSTASH_REDIS_REST_URL ||
    !UPSTASH_REDIS_REST_TOKEN
  ) {
    console.log(
      "Upstash Redis не настроен. Используем токены из Environment Variables."
    );

    return false;
  }

  try {
    const accessResponse =
      await redisRequest([
        "GET",
        "amocrm_access_token"
      ]);

    const refreshResponse =
      await redisRequest([
        "GET",
        "amocrm_refresh_token"
      ]);

    const redisAccessToken =
      accessResponse.result;

    const redisRefreshToken =
      refreshResponse.result;

    if (
      redisAccessToken &&
      redisRefreshToken
    ) {
      amocrmAccessToken =
        redisAccessToken;

      amocrmRefreshToken =
        redisRefreshToken;

      console.log(
        "Токены amoCRM загружены из Upstash Redis."
      );

      return true;
    }

    console.log(
      "В Upstash Redis пока нет токенов amoCRM."
    );

    return false;

  } catch (error) {
    console.error(
      "Ошибка загрузки токенов из Upstash Redis:",
      error.response
        ? JSON.stringify(error.response.data)
        : error.message
    );

    return false;
  }
}
// ============================================================
// UPSTASH REDIS — РАБОТА С ТОКЕНАМИ AMOMESSENGER
// ============================================================

async function saveAmoMessengerTokensToRedis() {
  if (
    !amomessengerAccessToken ||
    !amomessengerRefreshToken
  ) {
    throw new Error(
      "Невозможно сохранить пустые токены amoMessenger"
    );
  }

  await redisRequest([
    "SET",
    AMOMESSENGER_ACCESS_TOKEN_KEY,
    amomessengerAccessToken
  ]);

  await redisRequest([
    "SET",
    AMOMESSENGER_REFRESH_TOKEN_KEY,
    amomessengerRefreshToken
  ]);

  console.log(
    "Токены amoMessenger сохранены в Upstash Redis."
  );
}

async function loadAmoMessengerTokensFromRedis() {
  if (
    !UPSTASH_REDIS_REST_URL ||
    !UPSTASH_REDIS_REST_TOKEN
  ) {
    console.log(
      "Upstash Redis не настроен. Используем токены amoMessenger из Environment Variables."
    );

    return false;
  }

  try {
    const accessResponse =
      await redisRequest([
        "GET",
        AMOMESSENGER_ACCESS_TOKEN_KEY
      ]);

    const refreshResponse =
      await redisRequest([
        "GET",
        AMOMESSENGER_REFRESH_TOKEN_KEY
      ]);

    const redisAccessToken =
      accessResponse.result;

    const redisRefreshToken =
      refreshResponse.result;

    if (
      redisAccessToken &&
      redisRefreshToken
    ) {
      amomessengerAccessToken =
        redisAccessToken;

      amomessengerRefreshToken =
        redisRefreshToken;

      console.log(
        "Токены amoMessenger загружены из Upstash Redis."
      );

      return true;
    }

    console.log(
      "В Upstash Redis пока нет токенов amoMessenger."
    );

    return false;

  } catch (error) {
    console.error(
      "Ошибка загрузки токенов amoMessenger из Upstash Redis:",
      error.response
        ? JSON.stringify(error.response.data)
        : error.message
    );

    return false;
  }
}
// ============================================================
// ХРАНИЛИЩЕ ТОКЕНОВ
// ============================================================

let amomessengerAccessToken =
  process.env.AMOMESSENGER_ACCESS_TOKEN || "";

let amomessengerRefreshToken =
  process.env.AMOMESSENGER_REFRESH_TOKEN || "";

let amocrmAccessToken =
  process.env.AMOCRM_ACCESS_TOKEN || "";

let amocrmRefreshToken =
  process.env.AMOCRM_REFRESH_TOKEN || "";

// ============================================================
// ПАМЯТЬ О ВЫБРАННОМ ЗАМЕРЕ
// ============================================================

const userSelectedMeasurement = {};
const userPendingComment = {};

// ------------------------------------------------------------
// СОСТОЯНИЕ ДЛЯ СЦЕНАРИЯ "ПРОВЕСТИ ЗАМЕР"
// ------------------------------------------------------------

// Запоминаем, какой список замеров пользователь видел последним — из "Подтвердить замер" (confirm) или из "Провести замер" (conduct).
// Это нужно, чтобы при нажатии на кнопку с номером договора понять, в каком списке искать этот номер и какой сценарий запускать дальше.
const userLastSearchMode = {};
const userSelectedConductMeasurement = {};

// После нажатия "Замер состоялся" бот ждёт, пока в сделке появится новая задача "Рез-т замера(и)" (id типа 2746013).
const userPendingResultTask = {};

// После нажатия "Думает (свяжусь сам)" / "Думает/отказ (передать менеджеру)"
// бот просит комментарий, прежде чем закрыть задачу и добавить примечание.
const userPendingThinkingComment = {};

// После нажатия "Заключен договор" / "Нужны КП и/или черновой проект" бот
// просит комментарий по замеру, добавляет его обычным (не закреплённым)
// примечанием и только затем продолжает сценарий (повторно обрабатывая кнопку).
const userPendingResultNote = {};
// Комментарий уже получен — при повторной обработке кнопки второй раз не спрашиваем.
const userResultNoteDone = {};

// После нажатия "Замер подтвержден" бот просит комментарий (можно пропустить),
// записывает его в поле "Комментарий инженера" и только затем завершает задачу
// (повторно обрабатывая кнопку).
const userPendingConfirmComment = {};
const userConfirmCommentDone = {};

// Если в поле "Комментарий инженера" уже есть текст: ждём выбор «Дополнить» / «Записать новый»,
// затем запоминаем выбранный способ записи для следующего комментария.
const userCommentChoice = {};
const userCommentMode = {};

// После нажатия "Нужны КП и/или черновой проект" бот ждёт, пока в сделке появится новая задача "Указать рез-т(и)" (id 2774021).
const userPendingKpTask = {};

// После нажатия "Заключен договор" бот просит загрузить фото и ждёт фотографии + нажатие кнопки "Готово". Здесь храним, в какую папку на Яндекс.Диске сохранять фото для этой сделки.
const userPendingPhotoUpload = {};
const userPhotoUploadQueue = {};
// ------------------------------------------------------------
// СОСТОЯНИЕ ДЛЯ СЦЕНАРИЯ "ВНЕСТИ ПРАВКИ"
// ------------------------------------------------------------

// Выбранная пользователем сделка.
const userSelectedCorrectionMeasurement = {};

// Список найденных задач "Внести правки".
const userCorrectionList = {};

// Ожидание загрузки файлов.
const userPendingCorrectionUpload = {};

// Очередь последовательной загрузки нескольких файлов.
const userCorrectionUploadQueue = {};

// Ожидание комментария после кнопки "Правки внесены".
const userPendingCorrectionComment = {};

// Имя текущего пользователя amoMessenger.
// Оно автоматически сопоставляется со значением поля "Инженер" в сделке.
const userEngineerName = {};
// ------------------------------------------------------------
// СОСТОЯНИЕ ДЛЯ СЦЕНАРИЯ "ЗАГРУЗИТЬ ФОТООТЧЕТ"
// ------------------------------------------------------------

// После завершения фото договора / "Думает" / "Думает-отказ" / выбора результата КП
// бот показывает кнопки "Перейти к загрузке отчета" / "Вернуться к проведению
// замеров". Здесь храним сделку, к которой эти кнопки относятся, до тех пор
// пока пользователь не нажмёт одну из них.
const userPendingReportStart = {};

// Выбранный пользователем замер в сценарии "Загрузить фотоотчет"
// (после выбора сделки из списка задач "Загруз. отчет(и)").
const userSelectedReportMeasurement = {};

// Пользователь находится на экране "Загрузите фотоотчет" (после выбора сделки
// или после нажатия "Перейти к загрузке отчета") и видит кнопки
// "Загрузить замерн.лист" / "Вернуться к списку замеров".
// Здесь же хранятся пути к папкам сделки на Яндекс.Диске (чтобы не запрашивать
// их заново на каждом шаге) и счётчик номера следующего файла фотоотчета.
const userPendingReportHub = {};

// Ожидание загрузки файлов замерного листа + очередь обработки файлов.
const userPendingMeasureSheetUpload = {};
const userMeasureSheetUploadQueue = {};

// Очередь обработки фото прямо на экране "Загрузите фотоотчет" (папка "Фотоотчет").
const userReportPhotoUploadQueue = {};

// Ожидание загрузки видео + очередь обработки файлов.
const userPendingVideoUpload = {};
const userVideoUploadQueue = {};

// Отмечает, в какие папки сделки реально что-то загружалось за текущий
// проход сценария "Загрузить фотоотчет" (нужно для примечания в сделке —
// упоминаем в примечании только реально использованные папки).
const userReportUploadFlags = {};

// Ожидание правки поля "Бюджет" сделки (после "Завершить отчет").
const userPendingBudgetEdit = {};

// Ожидание правки e-mail клиента (после шага с бюджетом).
const userPendingEmailEdit = {};


// Сбрасывает весь временный стейт конкретного пользователя
function resetUserState(userKey) {
  cancelScheduledUploadNotice(userKey);

  delete userSelectedMeasurement[userKey];
  delete userPendingComment[userKey];
  delete userLastSearchMode[userKey];
  delete userSelectedConductMeasurement[userKey];
  delete userPendingResultTask[userKey];
  delete userPendingThinkingComment[userKey];
  delete userPendingResultNote[userKey];
  delete userResultNoteDone[userKey];
  delete userPendingConfirmComment[userKey];
  delete userConfirmCommentDone[userKey];
  delete userCommentChoice[userKey];
  delete userCommentMode[userKey];
  delete userPendingKpTask[userKey];
  delete userPendingPhotoUpload[userKey];
  delete userPhotoUploadQueue[userKey];
  delete userPendingReportStart[userKey];
  delete userSelectedReportMeasurement[userKey];
  delete userPendingReportHub[userKey];
  delete userPendingMeasureSheetUpload[userKey];
  delete userMeasureSheetUploadQueue[userKey];
  delete userReportPhotoUploadQueue[userKey];
  delete userPendingVideoUpload[userKey];
  delete userVideoUploadQueue[userKey];
  delete userReportUploadFlags[userKey];
  delete userPendingBudgetEdit[userKey];
  delete userPendingEmailEdit[userKey];
  delete userSelectedCorrectionMeasurement[userKey];
  delete userCorrectionList[userKey];
  delete userPendingCorrectionUpload[userKey];
  delete userCorrectionUploadQueue[userKey];
  delete userPendingCorrectionComment[userKey];
  invoiceFlow.reset(userKey);
  projectCheck.reset(userKey);
  sendProject.reset(userKey);
  approveProject.reset(userKey);
}

// Кэш имён пользователей amoCRM (для поля "Ответственный менеджер"), чтобы не запрашивать одного и того же пользователя много раз подряд.
const amoCrmUsersCache = {};

// ID аккаунта amoCRM, нужен для заголовка X-Account при обращении к API Sensei. Получаем один раз и кэшируем.
let amocrmAccountId = null;

// Кэш папок Яндекс.Диска по ID сделки — чтобы не пересоздавать и не
// перепубликовывать все 5 папок при каждом нажатии кнопки (это и
// вызывало задержку 20-30 секунд в разделе "Внести правки").
const leadYandexFoldersCache = {};
// ============================================================
// ВСПОМОГАТЕЛЬНЫЕ ФУНКЦИИ
// ============================================================

function log(title, data) {
  console.log("");
  console.log("==========================================");
  console.log(title);

  if (data !== undefined) {
    if (typeof data === "string") {
      console.log(data);
    } else {
      console.log(JSON.stringify(data, null, 2));
    }
  }

  console.log("==========================================");
}

function getMoscowDate() {
  const now = new Date();

  // Получаем UTC-время и добавляем +3 часа.
  return new Date(now.getTime() + MOSCOW_OFFSET_MS);
}

function formatMoscow(date) {
  const d = new Date(date);

  const year = d.getUTCFullYear();
  const month = String(d.getUTCMonth() + 1).padStart(2, "0");
  const day = String(d.getUTCDate()).padStart(2, "0");

  const hours = String(d.getUTCHours()).padStart(2, "0");
  const minutes = String(d.getUTCMinutes()).padStart(2, "0");
  const seconds = String(d.getUTCSeconds()).padStart(2, "0");

  return `${day}.${month}.${year}, ${hours}:${minutes}:${seconds}`;
}

function moscowToUnix(date) {
  return Math.floor(new Date(date).getTime() / 1000);
}

function unixToMoscow(unix) {
  if (!unix) return null;

  return formatMoscow(new Date(Number(unix) * 1000));
}

function todayMoscowStartUnix() {
  const now = getMoscowDate();

  const startUtcMs = Date.UTC(
    now.getUTCFullYear(),
    now.getUTCMonth(),
    now.getUTCDate(),
    0,
    0,
    0
  );

  return Math.floor((startUtcMs - MOSCOW_OFFSET_MS) / 1000);
}

function yesterdayMoscowStartUnix() {
  return todayMoscowStartUnix() - 24 * 60 * 60;
}

function todayMoscowEndUnix() {
  return todayMoscowStartUnix() + 24 * 60 * 60 - 1;
}

function getCurrentMoscowUnix() {
  return Math.floor(Date.now() / 1000);
}

// ============================================================
// ДИАПАЗОН ДАТ ДЛЯ СЦЕНАРИЯ "ПОДТВЕРДИТЬ ЗАМЕР"
// ============================================================
// Если запрос приходит с 00:00 до 18:00 по Москве — показываем задачи
// со сроком выполнения "вчера" (00:00-23:59) и "сегодня" до текущего
// момента.
// Если запрос приходит с 18:01 до 23:59 по Москве — показываем задачи
// со сроком выполнения "вчера" (00:00-23:59) и "сегодня" целиком
// (00:00-23:59), не ограничиваясь текущим моментом.
function getConfirmMeasurementDateRange(nowUnix) {
  const todayEighteenUnix =
    todayMoscowStartUnix() + 18 * 60 * 60;

  const toUnix =
    nowUnix <= todayEighteenUnix
      ? nowUnix
      : todayMoscowEndUnix();

  return {
    fromUnix: yesterdayMoscowStartUnix(),
    toUnix
  };
}

// Сегодняшняя дата по Москве в формате ДД.ММ.ГГГГ (для имён файлов)
function todayMoscowDateText() {
  const now = getMoscowDate();

  const day = String(now.getUTCDate()).padStart(2, "0");
  const month = String(now.getUTCMonth() + 1).padStart(2, "0");
  const year = now.getUTCFullYear();

  return `${day}.${month}.${year}`;
}

// ============================================================
// ПОЛУЧЕНИЕ AMOCRM ACCESS TOKEN
// ============================================================

// Если несколько запросов одновременно получили 401, токен обновляется один раз:
// остальные ждут результат (повторное обновление тем же refresh-токеном его отзывает).
let amoCrmRefreshInFlight = null;

function refreshAmoCrmToken() {
  if (!amoCrmRefreshInFlight) {
    amoCrmRefreshInFlight = refreshAmoCrmTokenOnce().finally(() => {
      amoCrmRefreshInFlight = null;
    });
  }

  return amoCrmRefreshInFlight;
}

async function refreshAmoCrmTokenOnce() {
  if (!amocrmRefreshToken) {
    throw new Error(
      "AMOCRM_REFRESH_TOKEN не задан"
    );
  }

  log("Обновляем токен amoCRM");

  const url =
    "https://" +
    AMOCRM_SUBDOMAIN +
    ".amocrm.ru/oauth2/access_token";

  try {
    const response = await axios.post(
      url,
      {
        client_id: AMOCRM_CLIENT_ID,
        client_secret: AMOCRM_CLIENT_SECRET,
        grant_type: "refresh_token",
        refresh_token: amocrmRefreshToken,
        redirect_uri: AMOCRM_REDIRECT_URI
      },
      {
        headers: {
          "Content-Type": "application/json"
        },
        timeout: 30000
      }
    );

    amocrmAccessToken =
  response.data.access_token;

if (response.data.refresh_token) {
  amocrmRefreshToken =
    response.data.refresh_token;
}

await saveAmoCrmTokensToRedis();

console.log(
  "amoCRM access token обновлён и сохранён в Redis."
);

return amocrmAccessToken;
  } catch (error) {
    console.error(
      "Ошибка обновления amoCRM token:",
      error.response
        ? JSON.stringify(error.response.data)
        : error.message
    );

    throw error;
  }
}

// ============================================================
// ОБЩИЙ HTTP-ЗАПРОС К AMOCRM (GET/POST/PATCH) С АВТО-РЕФРЕШЕМ ТОКЕНА
// ============================================================

async function amoCrmRequest(
  axiosMethod,
  errorLabel,
  url,
  { params, body, headersExtra = {} } = {}
) {
  if (!amocrmAccessToken) {
    throw new Error(
      "AMOCRM_ACCESS_TOKEN не задан в Environment Variables"
    );
  }

  const buildConfig = () => ({
    params,
    headers: {
      Authorization: `Bearer ${amocrmAccessToken}`,
      Accept: "application/hal+json",
      ...headersExtra
    },
    timeout: 60000,
    validateStatus: () => true
  });

  const doRequest = () =>
    body === undefined
      ? axiosMethod(url, buildConfig())
      : axiosMethod(url, body, buildConfig());

  // Примечание: для GET axiosMethod принимает (url, config), а для POST/PATCH — (url, body, config). Вызывающие обёртки ниже передают сюда axios.get / axios.post / axios.patch напрямую,
  // поэтому сигнатура совпадает автоматически в зависимости от наличия body.

  // Повторяем запрос при сетевом сбое (например "socket hang up", обрыв
  // соединения) — validateStatus всегда возвращает true, поэтому axios
  // бросает исключение только при сетевой проблеме, а не из-за HTTP-кода
  // ошибки. Без повтора такая временная проблема роняла весь сценарий
  // (например выбор замера по кнопке) с сообщением "Неизвестная команда".
  const doRequestWithRetry = async (maxAttempts = 3) => {
    let lastError;
    let rateLimitRetries = 0;

    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      try {
        let response = await doRequest();

        // 429 — amoCRM просит подождать (слишком много запросов). Запрос при этом не выполнен,
        // поэтому повторить его безопасно для любого метода. Раньше такой ответ возвращался как
        // есть, и, например, сделка молча выпадала из списка задач.
        while (response.status === 429 && rateLimitRetries < 5) {
          rateLimitRetries++;

          const retryAfter = Number(response.headers && response.headers["retry-after"]);
          const waitMs = Math.min(retryAfter > 0 ? retryAfter * 1000 : rateLimitRetries * 1000, 8000);

          console.log(`amoCRM ${errorLabel}: 429 (слишком много запросов), повтор ${rateLimitRetries} из 5 через ${waitMs} мс`);

          await new Promise((resolve) => setTimeout(resolve, waitMs));

          response = await doRequest();
        }

        return response;
      } catch (error) {
        lastError = error;

        if (error.response || attempt >= maxAttempts) {
          throw error;
        }

        console.log(
          `amoCRM ${errorLabel}: сетевая ошибка (${error.message}), ` +
          `попытка ${attempt} из ${maxAttempts}. Повторяю...`
        );

        await new Promise((resolve) => setTimeout(resolve, attempt * 700));
      }
    }

    throw lastError;
  };

  try {
    const response = await doRequestWithRetry();

    if (response.status === 401) {
      console.log(
        `amoCRM вернул 401 (${errorLabel}). Пробуем обновить токен...`
      );

      try {
        await refreshAmoCrmToken();

        return await doRequestWithRetry();
      } catch (refreshError) {
        return response;
      }
    }

    return response;
  } catch (error) {
    console.error(`amoCRM ${errorLabel} ERROR:`, error.message);

    throw error;
  }
}

// ============================================================
// POST amoCRM
// ============================================================

async function amoCrmPost(url, body) {
  return amoCrmRequest(axios.post, "POST", url, {
    body,
    headersExtra: { "Content-Type": "application/json" }
  });
}

// ============================================================
// PATCH amoCRM (используется для записи ссылок на папки Диска
// в поля сделки)
// ============================================================

async function amoCrmPatch(url, body) {
  return amoCrmRequest(axios.patch, "PATCH", url, {
    body,
    headersExtra: { "Content-Type": "application/json" }
  });
}

async function updateLeadCustomFields(leadId, fieldsMap) {
  const customFieldsValues = Object.keys(fieldsMap).map(
    (fieldId) => ({
      field_id: Number(fieldId),
      values: [{ value: fieldsMap[fieldId] }]
    })
  );

  if (customFieldsValues.length === 0) {
    return null;
  }

  const url =
    `https://${AMOCRM_SUBDOMAIN}.amocrm.ru/api/v4/leads/${leadId}`;

  const response = await amoCrmPatch(url, {
    custom_fields_values: customFieldsValues
  });

  if (response.status >= 400) {
    throw new Error(
      `amoCRM lead PATCH HTTP ${response.status}: ` +
      `${JSON.stringify(response.data)}`
    );
  }

  return response.data;
}

// ============================================================
// ОБНОВЛЕНИЕ СТАНДАРТНОГО ПОЛЯ "БЮДЖЕТ" (price) СДЕЛКИ
// ============================================================

async function updateLeadPrice(leadId, price) {
  const url =
    `https://${AMOCRM_SUBDOMAIN}.amocrm.ru/api/v4/leads/${leadId}`;

  const response = await amoCrmPatch(url, {
    price: Number(price)
  });

  if (response.status >= 400) {
    throw new Error(
      `amoCRM lead PATCH (price) HTTP ${response.status}: ` +
      `${JSON.stringify(response.data)}`
    );
  }

  return response.data;
}

// ============================================================
// ОБНОВЛЕНИЕ ПОЛЕЙ КОНТАКТА (например, "Email рабочий")
// ============================================================

async function updateContactCustomFields(contactId, fieldsMap) {
  const customFieldsValues = Object.keys(fieldsMap).map(
    (fieldId) => ({
      field_id: Number(fieldId),
      values: [{ value: fieldsMap[fieldId] }]
    })
  );

  if (customFieldsValues.length === 0) {
    return null;
  }

  const url =
    `https://${AMOCRM_SUBDOMAIN}.amocrm.ru/api/v4/contacts/${contactId}`;

  const response = await amoCrmPatch(url, {
    custom_fields_values: customFieldsValues
  });

  if (response.status >= 400) {
    throw new Error(
      `amoCRM contact PATCH HTTP ${response.status}: ` +
      `${JSON.stringify(response.data)}`
    );
  }

  return response.data;
}

async function getUserName(userId) {
  if (!userId) {
    return "";
  }

  if (amoCrmUsersCache[userId]) {
    return amoCrmUsersCache[userId];
  }

  const url =
    `https://${AMOCRM_SUBDOMAIN}.amocrm.ru/api/v4/users/${userId}`;

  const response = await amoCrmGet(url, {});

  if (response.status !== 200 || !response.data) {
    return "";
  }

  const name = response.data.name || "";

  amoCrmUsersCache[userId] = name;

  return name;
}

// ============================================================
// ЗАКРЕПЛЕНИЕ ПРИМЕЧАНИЯ СДЕЛКИ
// ============================================================

async function pinLeadNote(noteId) {
  const url =
    `https://${AMOCRM_SUBDOMAIN}.amocrm.ru/api/v4/leads/notes/${noteId}/pin`;

  const response = await amoCrmPost(url, {});

  if (response.status >= 400) {
    throw new Error(
      `amoCRM notes pin HTTP ${response.status}: ` +
      `${JSON.stringify(response.data)}`
    );
  }

  return true;
}

// ============================================================
// ДОБАВЛЕНИЕ КОММЕНТАРИЯ (ПРИМЕЧАНИЯ) К СДЕЛКЕ
// ============================================================

async function addLeadNote(leadId, text, options = {}) {
  const shouldPin = options.pin !== false;

  console.log(
    "addLeadNote: leadId=" + leadId +
    ", options=" + JSON.stringify(options) +
    ", shouldPin=" + shouldPin
  );

  const url =
    `https://${AMOCRM_SUBDOMAIN}.amocrm.ru/api/v4/leads/${leadId}/notes`;

  const body = [
    {
      note_type: "common",
      params: {
        text
      }
    }
  ];

  const response = await amoCrmPost(url, body);

  if (response.status >= 400) {
    throw new Error(
      `amoCRM notes HTTP ${response.status}: ` +
      `${JSON.stringify(response.data)}`
    );
  }

  // Закрепляем добавленное примечание в карточке сделки — только когда
  // это запрошено (по умолчанию да). Бот проектировщиков передаёт
  // { pin: false }: закреплённым должно быть только примечание с
  // комментарием инженера (бот инженеров), а не отбивки о загрузке файлов
  // или комментарии проектировщика. Ошибка закрепления не должна ронять
  // основной сценарий (сама заметка уже успешно создана) — только
  // логируем её.
  if (shouldPin) {
    const createdNotes =
      response.data &&
      Array.isArray(response.data._embedded?.notes)
        ? response.data._embedded.notes
        : [];

    for (const note of createdNotes) {
      if (note && note.id) {
        try {
          await pinLeadNote(note.id);
        } catch (pinError) {
          console.error(
            "Не удалось закрепить примечание сделки:",
            pinError.message
          );
        }
      }
    }
  }

  return response.data;
}

// ============================================================
// GET amoCRM
// ============================================================

async function amoCrmGet(url, params) {
  return amoCrmRequest(axios.get, "GET", url, { params });
}

// ============================================================
// ID АККАУНТА AMOCRM (нужен для запросов к Sensei)
// ============================================================

async function getAmoCrmAccountId() {
  if (amocrmAccountId) {
    return amocrmAccountId;
  }

  const url =
    `https://${AMOCRM_SUBDOMAIN}.amocrm.ru/api/v4/account`;

  const response = await amoCrmGet(url, {});

  if (
    response.status === 200 &&
    response.data &&
    response.data.id
  ) {
    amocrmAccountId = response.data.id;
  }

  return amocrmAccountId;
}

// ============================================================
// ЗАВЕРШЕНИЕ ЗАДАЧИ ЧЕРЕЗ API SENSEI
// ============================================================

async function senseiCompleteTask(
  leadId,
  taskId,
  resultCaption
) {
  if (!SENSEI_TOKEN) {
    throw new Error(
      "SENSEI_TOKEN не задан в Environment Variables"
    );
  }

  const accountId = await getAmoCrmAccountId();

  const url =
    "https://api.sensei.plus/v1/element/task/complete";

  const body = {
    entity_id: Number(leadId),
    entity_type: 1,
    result_caption: resultCaption,
    task_id: Number(taskId)
  };

  const headers = {
    "Content-Type": "application/json",
    "X-Auth-Sensei-Token": SENSEI_TOKEN
  };

  if (accountId) {
    headers["X-Account"] = accountId;
  }

  log("Sensei: завершаем задачу", {
    url,
    body,
    accountId: accountId || "не удалось получить"
  });

  const response = await axios.post(
    url,
    body,
    {
      headers,
      timeout: 30000,
      validateStatus: () => true
    }
  );

  console.log(
    "Sensei ответ:",
    response.status,
    JSON.stringify(response.data)
  );

  if (
    response.status !== 200 ||
    (response.data && response.data.status &&
      response.data.status !== "success" &&
      response.data.status !== 200)
  ) {
    throw new Error(
      `Sensei вернул ошибку: HTTP ${response.status}, ` +
      `${JSON.stringify(response.data)}`
    );
  }

  return response.data;
}

// ============================================================
// ЯНДЕКС.ДИСК: СОЗДАНИЕ ПАПОК И ЗАГРУЗКА ФАЙЛОВ
// ============================================================

function yandexDiskHeaders() {
  return {
    Authorization: `OAuth ${YANDEX_DISK_TOKEN}`
  };
}

// Повторяем запрос при сетевом сбое (таймаут, обрыв соединения и т.п.) —
// validateStatus всегда возвращает true, поэтому axios бросает исключение
// только при сетевой проблеме, а не из-за HTTP-кода ошибки. Без повтора
// одна временная проблема связи с Яндекс.Диском роняла всю загрузку файла
// и заставляла пользователя загружать его заново (см. doRequestWithRetry
// выше — тот же приём для amoCRM).
async function ydRequestWithRetry(doRequest, label, maxAttempts = 3) {
  let lastError;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      const response = await doRequest();

      // Яндекс.Диск иногда отвечает 500/502/503/504 или 429 (временный сбой) — повторяем;
      // после последней попытки возвращаем ответ как есть, ошибку покажет вызывающий код.
      if (
        response &&
        (response.status >= 500 || response.status === 429) &&
        attempt < maxAttempts
      ) {
        console.log(
          `Яндекс.Диск (${label}): ответ HTTP ${response.status}, ` +
          `попытка ${attempt} из ${maxAttempts}. Повторяю...`
        );

        await new Promise((resolve) => setTimeout(resolve, attempt * 1500));

        continue;
      }

      return response;
    } catch (error) {
      lastError = error;

      if (attempt >= maxAttempts) {
        throw error;
      }

      console.log(
        `Яндекс.Диск (${label}): сетевая ошибка (${error.message}), ` +
        `попытка ${attempt} из ${maxAttempts}. Повторяю...`
      );

      await new Promise((resolve) => setTimeout(resolve, attempt * 700));
    }
  }

  throw lastError;
}

async function ydEnsureFolder(path) {
  if (!YANDEX_DISK_TOKEN) {
    throw new Error(
      "YANDEX_DISK_TOKEN не задан в Environment Variables"
    );
  }

  const response = await ydRequestWithRetry(
    () =>
      axios.put(
        "https://cloud-api.yandex.net/v1/disk/resources",
        null,
        {
          params: { path },
          headers: yandexDiskHeaders(),
          timeout: 30000,
          validateStatus: () => true
        }
      ),
    `создание папки "${path}"`
  );

  // 201 — папка создана, 409 — уже существует. Оба варианта — успех.
  if (
    response.status !== 201 &&
    response.status !== 409
  ) {
    throw new Error(
      `Яндекс.Диск: не удалось создать папку "${path}". ` +
      `HTTP ${response.status}: ${JSON.stringify(response.data)}`
    );
  }

  return true;
}

async function ydEnsureFolderPath(fullPath) {
  const parts = fullPath.split("/").filter(Boolean);

  let current = "";

  for (const part of parts) {
    current = current ? `${current}/${part}` : part;

    await ydEnsureFolder(current);
  }

  return fullPath;
}

// Ссылка для открытия папки в браузере в веб-интерфейсе Яндекс.Диска (открывается у того, кто залогинен под тем же Яндекс-аккаунтом).
// ============================================================
// ПУБЛИЧНАЯ ССЫЛКА НА КОНКРЕТНУЮ ПАПКУ ЯНДЕКС.ДИСКА
// ============================================================

// По такой ссылке пользователь не получает доступа к родительским папкам.
async function ydGetFolderPublicUrl(path) {
  if (!YANDEX_DISK_TOKEN) {
    throw new Error(
      "YANDEX_DISK_TOKEN не задан в Environment Variables"
    );
  }

  const response = await ydRequestWithRetry(
    () =>
      axios.put(
        "https://cloud-api.yandex.net/v1/disk/resources/publish",
        null,
        {
          params: {
            path
          },
          headers: yandexDiskHeaders(),
          timeout: 30000,
          validateStatus: () => true
        }
      ),
    `публикация "${path}"`
  );

  // 409 означает, что ресурс уже опубликован.
  if (
    response.status !== 200 &&
    response.status !== 201 &&
    response.status !== 409
  ) {
    throw new Error(
      `Яндекс.Диск: не удалось опубликовать папку "${path}". ` +
      `HTTP ${response.status}: ${JSON.stringify(response.data)}`
    );
  }

  const infoResponse = await ydRequestWithRetry(
    () =>
      axios.get(
        "https://cloud-api.yandex.net/v1/disk/resources",
        {
          params: {
            path,
            fields: "public_url"
          },
          headers: yandexDiskHeaders(),
          timeout: 30000,
          validateStatus: () => true
        }
      ),
    `ссылка на "${path}"`
  );

  if (
    infoResponse.status !== 200 ||
    !infoResponse.data ||
    !infoResponse.data.public_url
  ) {
    throw new Error(
      `Яндекс.Диск: не удалось получить публичную ссылку ` +
      `для "${path}".`
    );
  }

  return infoResponse.data.public_url;
}

// ============================================================
// ОПРЕДЕЛЕНИЕ НОМЕРА СЛЕДУЮЩЕГО ФАЙЛА ДОГОВОРА
// ============================================================

// Универсальная версия: работает для любого префикса имени документа
// ("Договор", "Замерный лист" и т.д.), чтобы одной и той же логикой
// можно было пользоваться для разных типов загружаемых файлов.
async function ydGetNextDocumentFileNumber(
  folderPath,
  prefix,
  dateText
) {
  const response = await axios.get(
    "https://cloud-api.yandex.net/v1/disk/resources",
    {
      params: {
        path: folderPath,
        limit: 1000,
        fields: "_embedded.items.name"
      },
      headers: yandexDiskHeaders(),
      timeout: 30000,
      validateStatus: () => true
    }
  );

  if (response.status !== 200) {
    throw new Error(
      `Яндекс.Диск: не удалось получить список файлов "${folderPath}". ` +
      `HTTP ${response.status}: ${JSON.stringify(response.data)}`
    );
  }

  const items =
    response.data &&
    response.data._embedded &&
    Array.isArray(
      response.data._embedded.items
    )
      ? response.data._embedded.items
      : [];

    const escapedPrefix =
    String(prefix).replace(
      /[.*+?^${}()|[\]\\]/g,
      "\\$&"
    );

    const escapedDate =
    dateText.replace(
      /[.*+?^${}()|[\]\\]/g,
      "\\$&"
    );

  const pattern =
    new RegExp(
      `^${escapedPrefix} ${escapedDate}` +
      `(?: \\((\\d+)\\))?` +
      `(?:\\.[^.]*)?$`,
      "i"
    );

  let maxNumber = -1;

  for (const item of items) {
    const name =
      item && item.name
        ? String(item.name)
        : "";

    const match =
      name.match(pattern);

    if (!match) {
      continue;
    }

    const number =
      match[1] === undefined
        ? 0
        : Number(match[1]);

    if (!Number.isNaN(number)) {
      maxNumber =
        Math.max(
          maxNumber,
          number
        );
    }
  }

  return maxNumber + 1;
}

// ============================================================
// ОПРЕДЕЛЕНИЕ НОМЕРА СЛЕДУЮЩЕГО ФАЙЛА ДОГОВОРА (обёртка для совместимости)
// ============================================================

async function ydGetNextContractFileNumber(
  folderPath,
  dateText
) {
  return ydGetNextDocumentFileNumber(
    folderPath,
    "Договор",
    dateText
  );
}

// ============================================================
// ФОРМИРОВАНИЕ ИМЕНИ ФАЙЛА ДОКУМЕНТА (УНИВЕРСАЛЬНАЯ ФУНКЦИЯ)
// ============================================================

function buildDocumentFileName(
  prefix,
  dateText,
  number,
  extension
) {
  const suffix =
    Number(number) > 0
      ? ` (${Number(number)})`
      : "";

  const safeExtension =
    (extension && String(extension).trim()) ||
    "jpg";

  return (
    `${prefix} ${dateText}` +
    `${suffix}.${safeExtension}`
  );
}

function buildContractFileName(
  dateText,
  number,
  extension
) {
  return buildDocumentFileName("Договор", dateText, number, extension || "jpg");
}

function buildMeasureSheetFileName(
  dateText,
  number,
  extension
) {
  return buildDocumentFileName("Замерный лист", dateText, number, extension || "jpg");
}

function buildVideoFileName(
  dateText,
  number,
  extension
) {
  return buildDocumentFileName("Видео", dateText, number, extension || "mp4");
}

// ============================================================
// ОПРЕДЕЛЕНИЕ РЕАЛЬНОГО РАСШИРЕНИЯ И ТИПА ФАЙЛА ПО ССЫЛКЕ
// ============================================================
// amoMessenger отдаёт прямую ссылку на файл в исходном формате
// (в конце пути до "?" стоит настоящее расширение — .jpg, .mp4,
// .pdf и т.д.). Раньше расширение всегда жёстко подставлялось как
// ".jpg", из-за чего видео/pdf сохранялись на Яндекс.Диске с неверным
// расширением. Теперь расширение всегда берётся из самой ссылки.

const PHOTO_EXTENSIONS = new Set([
  "jpg", "jpeg", "png", "webp", "heic", "heif", "bmp", "gif"
]);

const VIDEO_EXTENSIONS = new Set([
  "mp4", "mov", "avi", "mkv", "webm", "m4v", "3gp", "3gpp"
]);

const DOCUMENT_EXTENSIONS = new Set([
  "pdf", "doc", "docx"
]);

const FILE_KIND_LABELS = {
  photo: "фото",
  video: "видео",
  document: "документ",
  unknown: "файл"
};

// amoMessenger (api.amo.io) иногда отдаёт ссылку на файл с одним и тем же
// общим техническим расширением в самом пути (например, ".txt") —
// независимо от реального типа файла (замечено на .sat). Настоящее имя
// файла закодировано в параметре ссылки "s" (JWT), в поле "display_name".
// Если его удаётся прочитать — берём расширение оттуда, это надёжнее пути
// самой ссылки. Подпись токена не проверяем — он используется только как
// источник метаданных (имени файла), а не для авторизации.
function getRealExtensionFromAmoMessengerToken(url) {
  try {
    const parsed = new URL(url);
    const token = parsed.searchParams.get("s");

    if (!token) {
      return "";
    }

    const parts = token.split(".");

    if (parts.length < 2) {
      return "";
    }

    const payloadBase64 = parts[1].replace(/-/g, "+").replace(/_/g, "/");
    const payloadJson = Buffer.from(payloadBase64, "base64").toString("utf8");
    const payload = JSON.parse(payloadJson);
    const displayName = String(payload.display_name || "");
    const lastDot = displayName.lastIndexOf(".");

    if (lastDot === -1) {
      return "";
    }

    return displayName
      .slice(lastDot + 1)
      .toLowerCase()
      .replace(/[^a-z0-9]/g, "");
  } catch (error) {
    return "";
  }
}

function getUrlExtension(url) {
  const tokenExtension = getRealExtensionFromAmoMessengerToken(url);

  if (tokenExtension) {
    return tokenExtension;
  }

  try {
    const withoutQuery = String(url || "").split("?")[0];
    const lastDot = withoutQuery.lastIndexOf(".");
    const lastSlash = withoutQuery.lastIndexOf("/");

    if (lastDot === -1 || lastDot < lastSlash) {
      return "";
    }

    return withoutQuery
      .slice(lastDot + 1)
      .toLowerCase()
      .replace(/[^a-z0-9]/g, "");
  } catch (error) {
    return "";
  }
}

function classifyFileKind(extension) {
  if (PHOTO_EXTENSIONS.has(extension)) return "photo";
  if (VIDEO_EXTENSIONS.has(extension)) return "video";
  if (DOCUMENT_EXTENSIONS.has(extension)) return "document";
  return "unknown";
}

// Разбивает список пришедших ссылок на те, что подходят по типу для
// текущего шага (allowedKinds), и те, что не подходят. Файлы с
// неопределяемым расширением ("unknown") не блокируются — пропускаются
// как есть, чтобы не отклонять легитимные файлы из-за нестандартной
// ссылки.
function classifyAndFilterFiles(urls, allowedKinds) {
  const validFiles = [];
  const invalidFiles = [];

  for (const url of urls || []) {
    const extension = getUrlExtension(url);
    const kind = classifyFileKind(extension);

    if (kind === "unknown" || allowedKinds.includes(kind)) {
      validFiles.push({ url, extension, kind });
    } else {
      invalidFiles.push({ url, extension, kind });
    }
  }

  return { validFiles, invalidFiles };
}

function buildKindMismatchNote(invalidFiles, allowedKinds) {
  if (!invalidFiles || invalidFiles.length === 0) {
    return "";
  }

  const allowedLabel = allowedKinds
    .map((kind) => FILE_KIND_LABELS[kind] || kind)
    .join(" или ");

  const foundKinds = [
    ...new Set(
      invalidFiles.map((f) => FILE_KIND_LABELS[f.kind] || f.kind)
    )
  ].join(", ");

  return (
    `⚠️ Пропущено файлов не того формата: ${invalidFiles.length} ` +
    `(${foundKinds}). На этом шаге принимается только: ${allowedLabel}.`
  );
}

// ============================================================
// ССЫЛКИ НА ЗАГРУЖЕННЫЕ ФАЙЛЫ (для отбивки о загрузке)
// ============================================================
// Публикует каждый файл на Яндекс.Диске и возвращает текстовый список
// "имя файла: ссылка" — добавляется в отбивку о загруженных файлах,
// чтобы было легче проверить, какие файлы точно загрузились, а какие нет.
async function buildUploadedFilesLinksText(filePaths) {
  if (!filePaths || filePaths.length === 0) {
    return "";
  }

  const lines = [];

  for (const filePath of filePaths) {
    try {
      const url = await ydGetFolderPublicUrl(filePath);
      const fileName = filePath.split("/").pop();

      lines.push(`${fileName}: ${url}`);
    } catch (error) {
      console.error(
        "Не удалось получить ссылку на загруженный файл:",
        filePath,
        error.message
      );
    }
  }

  if (lines.length === 0) {
    return "";
  }

  return `Ссылки на файлы:\n${lines.join("\n")}`;
}

// ============================================================
// ОТБИВКА О ЗАГРУЗКЕ ФАЙЛОВ — ДВУМЯ ОТДЕЛЬНЫМИ СООБЩЕНИЯМИ
// ============================================================
// Если пользователь присылает несколько файлов несколькими подряд
// идущими сообщениями (каждое — отдельный вебхук amoMessenger), вся
// отбивка (и "получены, загружаю", и итоговое сообщение со ссылками)
// должна прийти только один раз на всю пачку, а не на каждое сообщение
// с файлом. Поэтому обе части отправляются отсюда — из отложенного
// ("схлопнутого") коллбэка scheduleUploadNotice (см. ниже), который
// срабатывает только после того, как вся пачка файлов получена.
// Первое сообщение: подтверждение получения (без кнопок).
// Второе сообщение: подтверждение загрузки + ссылки на файлы (без кнопок).
// Третье сообщение: что делать дальше (текст + кнопки следующего шага).
// "⏳ Файл(ы) получены, загружаю..." отправляется ОТДЕЛЬНО, сразу после
// вебхука с файлами, до начала самой загрузки на Яндекс.Диск (см. вызовы
// ydUploadFromUrlAndWait перед каждым scheduleXxxUploadNotice ниже) — не
// отсюда, т.к. эта функция вызывается уже из отложенного ("схлопнутого")
// колбэка, после того как файлы уже загружены.
async function sendUploadNotice(send, {
  contractNumber,
  fallbackId,
  mismatchNote,
  uploadedPaths,
  nextActionText,
  buttons
}) {
  let uploadedText =
    `Файлы загружены` +
    dealTagSuffix(contractNumber, fallbackId) +
    ".";

  if (mismatchNote) {
    uploadedText = `${uploadedText}\n\n${mismatchNote}`;
  }

  const linksText = await buildUploadedFilesLinksText(uploadedPaths);

  if (linksText) {
    uploadedText = `${uploadedText}\n\n${linksText}`;
  }

  await send(uploadedText);

  await send(nextActionText, buttons);
}

// ============================================================
// ОТЛОЖЕННАЯ ("СХЛОПНУТАЯ") ОТБИВКА О ЗАГРУЖЕННЫХ ФАЙЛАХ
// ============================================================
// Если пользователь одновременно отправляет несколько файлов, они
// могут приходить в РАЗНЫХ вебхуках amoMessenger (каждый — отдельное
// income_message), а не одним сообщением. Раньше на каждый такой
// вебхук отправлялась отдельная отбивка "Файл(ы) получено...", из-за
// чего на 5 файлов приходило 5 сообщений подряд. Теперь отбивка
// откладывается на небольшой промежуток времени: если за это время
// приходят новые файлы — таймер перезапускается, и в итоге
// отправляется только одно итоговое сообщение.

const userUploadNoticeTimers = {};

const UPLOAD_NOTICE_DEBOUNCE_MS = 1800;

function cancelScheduledUploadNotice(userKey) {
  if (userUploadNoticeTimers[userKey]) {
    clearTimeout(userUploadNoticeTimers[userKey]);
    delete userUploadNoticeTimers[userKey];
  }
}

function scheduleUploadNotice(userKey, sendNoticeFn) {
  cancelScheduledUploadNotice(userKey);

  userUploadNoticeTimers[userKey] = setTimeout(async () => {
    delete userUploadNoticeTimers[userKey];

    try {
      await sendNoticeFn();
    } catch (error) {
      console.error(
        "Ошибка отправки отложенной отбивки о загруженных файлах:",
        error.message
      );
    }
  }, UPLOAD_NOTICE_DEBOUNCE_MS);
}

async function ydUploadFromUrl(path, fileUrl) {
  if (!YANDEX_DISK_TOKEN) {
    throw new Error(
      "YANDEX_DISK_TOKEN не задан в Environment Variables"
    );
  }

  const response = await ydRequestWithRetry(
    () =>
      axios.post(
        "https://cloud-api.yandex.net/v1/disk/resources/upload",
        null,
        {
          params: {
            path,
            url: fileUrl
          },
          headers: yandexDiskHeaders(),
          timeout: 30000,
          validateStatus: () => true
        }
      ),
    `загрузка файла "${path}"`
  );

  if (response.status !== 202 && response.status !== 201) {
    throw new Error(
      `Яндекс.Диск: не удалось начать загрузку файла в "${path}". ` +
      `HTTP ${response.status}: ${JSON.stringify(response.data)}`
    );
  }

  return response.data;
}

// ============================================================
// ОЖИДАНИЕ ЗАВЕРШЕНИЯ АСИНХРОННОЙ ЗАГРУЗКИ ФАЙЛА НА ЯНДЕКС.ДИСК
// ============================================================
// Загрузка файла по ссылке (ydUploadFromUrl) — асинхронная операция:
// ответ 202 означает, что Яндекс.Диск только начал копировать файл, а
// не то, что файл уже на месте. Если сразу после этого попытаться
// получить публичную ссылку на файл (для отбивки о загрузке), запрос
// может завершиться ошибкой, потому что файла ещё физически нет по
// целевому пути. Поэтому дожидаемся статуса "success" у операции.
// 2026-10-01: увеличено с 25×1200мс (30 сек) до 90×2000мс (3 минуты) —
// при нестабильности Яндекс.Диска прежнего времени не хватало, и загрузка
// ошибочно считалась неудачной, хотя файл в итоге обычно всё же
// докопировался бы чуть позже.
async function ydWaitForUploadOperation(
  operationHref,
  { maxAttempts = 90, delayMs = 2000, state } = {}
) {
  if (!operationHref) {
    return true;
  }

  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    const response = await axios.get(operationHref, {
      headers: yandexDiskHeaders(),
      timeout: 30000,
      validateStatus: () => true
    });

    const status =
      response.status === 200 && response.data
        ? response.data.status
        : null;

    if (status === "success") {
      return true;
    }

    if (status === "failed") {
      console.error("Яндекс.Диск: операция загрузки завершилась со статусом failed:", JSON.stringify(response.data).slice(0, 300));

      if (state) state.reason = "failed";

      return false;
    }

    await new Promise((resolve) => setTimeout(resolve, delayMs));
  }

  console.error(`Яндекс.Диск: операция загрузки не завершилась за ${maxAttempts} проверок (${operationHref})`);

  if (state) state.reason = "timeout";

  return false;
}

// Загружает файл на Яндекс.Диск и дожидается реального завершения
// копирования — используется везде, где сразу после загрузки нужно
// получить публичную ссылку на файл (отбивка "Файл(ы) получено...").
async function ydUploadFromUrlAndWait(path, fileUrl) {
  const result = await ydUploadFromUrl(path, fileUrl);

  // Ждём, пока Яндекс.Диск сам скопирует файл по ссылке (до 3 минут: большие файлы, например PDF,
  // копируются долго).
  const waitState = {};
  const completed = await ydWaitForUploadOperation(result && result.href, { maxAttempts: 90, delayMs: 2000, state: waitState });

  if (completed) {
    return result;
  }

  // Операция всё ещё идёт: запасную загрузку НЕ запускаем — два потока в один файл дают битый файл.
  if (waitState.reason === "timeout") {
    throw new Error(
      `Яндекс.Диск: загрузка файла в "${path}" не завершилась успехом ` +
      `за отведённое время.`
    );
  }

  // Не получилось — запасной вариант: бот сам скачивает файл и отправляет его на Диск.
  console.log(`Яндекс.Диск: пробую запасную загрузку файла в "${path}" (бот скачивает и отправляет сам)`);

  try {
    await uploadDirect({
      http: axios,
      headers: yandexDiskHeaders(),
      path,
      fileUrl,
      withRetry: ydRequestWithRetry
    });
  } catch (error) {
    console.error(`Яндекс.Диск: запасная загрузка в "${path}" не удалась:`, error.message);

    throw new Error(
      `Яндекс.Диск: загрузка файла в "${path}" не завершилась успехом ` +
      `за отведённое время.`
    );
  }

  return result;
}

async function ensureLeadYandexFolders(lead) {
  const leadId = lead.id;

  if (leadYandexFoldersCache[leadId]) {
    return leadYandexFoldersCache[leadId];
  }

  const leadFolderPath =
    `${YANDEX_DISK_ROOT_FOLDER}/Сделка (id ${leadId})`;

  const reportsPath = `${leadFolderPath}/Отчеты и проекты`;
  const photoPath = `${reportsPath}/Фотоотчет`;
  const measureSheetPath = `${reportsPath}/Замерный лист`;
  const videoPath = `${reportsPath}/Видео`;
  const contractPath = `${reportsPath}/Договор`;

  console.log("Проверяю/создаю папки на Яндекс.Диске для сделки", leadId);

  await ydEnsureFolderPath(reportsPath);
  await ydEnsureFolder(photoPath);
  await ydEnsureFolder(measureSheetPath);
  await ydEnsureFolder(videoPath);
  await ydEnsureFolder(contractPath);

  const fieldsToUpdate = {
    [REPORTS_LINK_FIELD_ID]:
      await ydGetFolderPublicUrl(
        reportsPath
      ),

    [PHOTO_LINK_FIELD_ID]:
      await ydGetFolderPublicUrl(
        photoPath
      ),

    [MEASURE_SHEET_LINK_FIELD_ID]:
      await ydGetFolderPublicUrl(
        measureSheetPath
      ),

    [VIDEO_LINK_FIELD_ID]:
      await ydGetFolderPublicUrl(
        videoPath
      ),

    [CONTRACT_LINK_FIELD_ID]:
      await ydGetFolderPublicUrl(
        contractPath
      )
  };

  if (Object.keys(fieldsToUpdate).length > 0) {
    try {
      await updateLeadCustomFields(leadId, fieldsToUpdate);
    } catch (error) {
      console.error(
        "Не удалось записать ссылки на папки Диска в сделку:",
        error.message
      );
    }
  }

    const result = {
    leadFolderPath,
    reportsPath,
    photoPath,
    measureSheetPath,
    videoPath,
    contractPath
  };

  leadYandexFoldersCache[leadId] = result;

  return result;
}

// Только вычисляет пути к папкам сделки (без обращений к Яндекс.Диску).
function buildLeadYandexFolderPaths(leadId) {
  const leadFolderPath =
    `${YANDEX_DISK_ROOT_FOLDER}/Сделка (id ${leadId})`;

  const reportsPath = `${leadFolderPath}/Отчеты и проекты`;

  return {
    leadFolderPath,
    reportsPath,
    photoPath: `${reportsPath}/Фотоотчет`,
    measureSheetPath: `${reportsPath}/Замерный лист`,
    videoPath: `${reportsPath}/Видео`,
    contractPath: `${reportsPath}/Договор`
  };
}

// Создаёт (если ещё нет) только ОДНУ нужную папку сделки — без публикации
// ссылок и без обращения ко всем остальным папкам. Используется в сценарии
// "Внести правки", где на каждый клик нужна только одна папка, а не все 5
// сразу (именно это вызывало задержку 20-30 секунд).
async function ensureSingleLeadFolder(reportsPath, targetFolderPath) {
  await ydEnsureFolderPath(reportsPath);
  await ydEnsureFolder(targetFolderPath);
}

// ============================================================
// SELECTEL OBJECT STORAGE — ЗАГРУЗКА ФАЙЛОВ (дублирование с Яндекс.Диска)
// ============================================================
// Классический S3 API, подпись запроса — AWS Signature Version 4, вручную
// через встроенный в Node модуль crypto (без сторонних библиотек вроде
// aws-sdk). Бакет публичный, поэтому "получить публичную ссылку" — просто
// построить URL, без отдельного шага "опубликовать" как у Яндекс.Диска.

// encodeURIComponent не кодирует !'()* — а AWS Signature V4 требует,
// чтобы путь в каноническом запросе был закодирован строго по RFC 3986
// (в т.ч. эти символы), иначе подпись не совпадёт с тем, что проверяет
// сервер.
function selAwsUriEncode(value) {
  return encodeURIComponent(value).replace(
    /[!'()*]/g,
    (c) => "%" + c.charCodeAt(0).toString(16).toUpperCase()
  );
}

function selCanonicalPath(key) {
  const encodedKey = String(key)
    .split("/")
    .map(selAwsUriEncode)
    .join("/");

  return `/${SELECTEL_S3_BUCKET}/${encodedKey}`;
}

function selSha256Hex(data) {
  return crypto.createHash("sha256").update(data).digest("hex");
}

function selHmac(key, data) {
  return crypto.createHmac("sha256", key).update(data).digest();
}

// Selectel отдаёт файл с тем Content-Type, с которым он загружен. Если тип
// неизвестен (text/plain, octet-stream), браузер показывает набор символов
// вместо скачивания. Поэтому тип определяем по расширению, а для документов
// добавляем Content-Disposition: attachment, чтобы файл скачивался.
const SEL_CONTENT_TYPE_BY_EXT = {
  pdf: "application/pdf",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  xls: "application/vnd.ms-excel",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  doc: "application/msword",
  dwg: "application/acad",
  dxf: "application/dxf",
  zip: "application/zip",
  rar: "application/vnd.rar",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
  gif: "image/gif",
  mp4: "video/mp4"
};
const SEL_INLINE_EXTENSIONS = new Set(["jpg", "jpeg", "png", "webp", "gif", "mp4"]);

function selResolveFileMeta(key, contentType) {
  const fileName = String(key).split("/").pop() || "file";
  const extMatch = fileName.match(/\.([A-Za-z0-9]+)$/);
  const ext = extMatch ? extMatch[1].toLowerCase() : "";
  const knownType = SEL_CONTENT_TYPE_BY_EXT[ext];
  const isGenericType =
    !contentType ||
    /^(text\/plain|application\/octet-stream|binary\/octet-stream)/i.test(contentType);
  const resolvedType =
    knownType && isGenericType ? knownType : contentType || "application/octet-stream";
  const encodedName = encodeURIComponent(fileName).replace(
    /['()*]/g,
    (c) => "%" + c.charCodeAt(0).toString(16).toUpperCase()
  );
  const disposition = SEL_INLINE_EXTENSIONS.has(ext)
    ? ""
    : `attachment; filename*=UTF-8''${encodedName}`;

  return { contentType: resolvedType, disposition };
}

function selSignRequest({ method, key, payload, contentType, contentDisposition }) {
  const now = new Date();
  const amzDate = now
    .toISOString()
    .replace(/[:-]|\.\d{3}/g, "");
  const dateStamp = amzDate.slice(0, 8);

  const canonicalPath = selCanonicalPath(key);
  const payloadHash = selSha256Hex(payload);

  const canonicalHeaders =
    (contentDisposition ? `content-disposition:${contentDisposition}\n` : "") +
    `content-type:${contentType}\n` +
    `host:${SELECTEL_S3_ENDPOINT}\n` +
    `x-amz-acl:public-read\n` +
    `x-amz-content-sha256:${payloadHash}\n` +
    `x-amz-date:${amzDate}\n`;
  const signedHeaders =
    (contentDisposition ? "content-disposition;" : "") +
    "content-type;host;x-amz-acl;x-amz-content-sha256;x-amz-date";

  const canonicalRequest = [
    method,
    canonicalPath,
    "",
    canonicalHeaders,
    signedHeaders,
    payloadHash
  ].join("\n");

  const credentialScope = `${dateStamp}/${SELECTEL_S3_REGION}/s3/aws4_request`;
  const stringToSign = [
    "AWS4-HMAC-SHA256",
    amzDate,
    credentialScope,
    selSha256Hex(canonicalRequest)
  ].join("\n");

  const kDate = selHmac("AWS4" + SELECTEL_S3_SECRET_KEY, dateStamp);
  const kRegion = selHmac(kDate, SELECTEL_S3_REGION);
  const kService = selHmac(kRegion, "s3");
  const kSigning = selHmac(kService, "aws4_request");
  const signature = selHmac(kSigning, stringToSign).toString("hex");

  const authorization =
    `AWS4-HMAC-SHA256 Credential=${SELECTEL_S3_ACCESS_KEY}/${credentialScope}, ` +
    `SignedHeaders=${signedHeaders}, Signature=${signature}`;

  return {
    url: `https://${SELECTEL_S3_ENDPOINT}${canonicalPath}`,
    headers: {
      ...(contentDisposition ? { "Content-Disposition": contentDisposition } : {}),
      "Content-Type": contentType,
      "x-amz-acl": "public-read",
      "x-amz-content-sha256": payloadHash,
      "x-amz-date": amzDate,
      Authorization: authorization
    }
  };
}

// Прямая публичная ссылка на объект — бакет публичный, поэтому не нужен
// отдельный запрос "опубликовать", в отличие от Яндекс.Диска. Публичный
// доступ у Selectel работает через отдельный домен контейнера
// (<uuid>.selstorage.ru), а не через домен S3 API endpoint-а.
function selGetPublicUrl(key) {
  const encodedKey = String(key)
    .split("/")
    .map(selAwsUriEncode)
    .join("/");

  return `https://${SELECTEL_S3_PUBLIC_DOMAIN}/${encodedKey}`;
}

async function selUploadBuffer(key, buffer, contentType) {
  if (!SELECTEL_S3_ACCESS_KEY || !SELECTEL_S3_SECRET_KEY) {
    throw new Error(
      "SELECTEL_S3_ACCESS_KEY/SELECTEL_S3_SECRET_KEY не заданы в Environment Variables"
    );
  }

  const meta = selResolveFileMeta(key, contentType);
  const { url, headers } = selSignRequest({
    method: "PUT",
    key,
    payload: buffer,
    contentType: meta.contentType,
    contentDisposition: meta.disposition
  });

  const doRequest = () =>
    axios.put(url, buffer, {
      headers,
      timeout: 60000,
      maxContentLength: Infinity,
      maxBodyLength: Infinity,
      validateStatus: () => true
    });

  // Тот же паттерн повтора при сетевом сбое, что и для amoCRM/Яндекс.Диска.
  let lastError;

  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const response = await doRequest();

      if (response.status !== 200) {
        throw new Error(
          `Selectel S3: не удалось загрузить "${key}". ` +
            `HTTP ${response.status}: ${JSON.stringify(response.data)}`
        );
      }

      return true;
    } catch (error) {
      lastError = error;

      if (attempt >= 3) {
        break;
      }

      console.log(
        `Selectel S3: ошибка загрузки (${error.message}), попытка ${attempt} из 3. Повторяю...`
      );

      await new Promise((resolve) => setTimeout(resolve, attempt * 700));
    }
  }

  throw lastError;
}

// Скачивает файл по ссылке amoMessenger и загружает его в Selectel под
// тем же относительным путём/именем, что и на Яндекс.Диске — используется
// ПАРАЛЛЕЛЬНО с ydUploadFromUrlAndWait, не вместо него.
async function selUploadFromUrlAndWait(key, fileUrl) {
  const fileResponse = await axios.get(fileUrl, {
    responseType: "arraybuffer",
    timeout: 60000,
    maxContentLength: Infinity,
    maxBodyLength: Infinity,
    validateStatus: () => true
  });

  if (fileResponse.status !== 200) {
    throw new Error(
      `Selectel S3: не удалось скачать файл по ссылке для загрузки. ` +
        `HTTP ${fileResponse.status}`
    );
  }

  const contentType =
    fileResponse.headers["content-type"] || "application/octet-stream";

  await selUploadBuffer(key, Buffer.from(fileResponse.data), contentType);
}

// Дублирование на Selectel не должно ломать основной сценарий (Яндекс.Диск
// остаётся источником истины) — ошибка только логируется.
async function selDuplicateFileBestEffort(key, fileUrl) {
  try {
    await selUploadFromUrlAndWait(key, fileUrl);
  } catch (error) {
    console.error(
      "Selectel S3: не удалось продублировать файл:",
      key,
      error.message
    );
  }
}

// ============================================================
// ОТПРАВКА КАРТИНКИ В ЛИЧНЫЙ ЧАТ (например, QR-код счёта)
// 1) POST api.amo.tm/v1.3/files/upload (multipart) → file_id
// 2) sendMessage с вложением {file_id}
// Нужно разрешение приложения files:w. При ошибке выбрасывает исключение —
// вызывающий код присылает ссылку текстом.
// ============================================================

async function sendDirectImage(directId, buffer, filename) {
  if (!amomessengerAccessToken) {
    throw new Error("Токен amoMessenger не найден");
  }

  const upload = () => {
    const form = new FormData();

    form.append("filename", filename);
    form.append("file", new Blob([buffer], { type: "image/png" }), filename);

    return axios.post("https://api.amo.tm/v1.3/files/upload", form, {
      headers: { Authorization: `Bearer ${amomessengerAccessToken}` },
      timeout: 60000,
      validateStatus: () => true
    });
  };

  let uploaded = await upload();

  if (uploaded.status === 401 || uploaded.status === 403) {
    await refreshAmoMessengerToken();
    uploaded = await upload();
  }

  if (uploaded.status !== 200 || !uploaded.data || !uploaded.data.file_id) {
    throw new Error(
      `загрузка файла HTTP ${uploaded.status} ${JSON.stringify(uploaded.data).slice(0, 200)}`
    );
  }

  const response = await axios.post(
    `https://api.amo.tm/v1.3/direct/${directId}/sendMessage`,
    { attachments: [{ file_id: uploaded.data.file_id }] },
    {
      headers: {
        Authorization: `Bearer ${amomessengerAccessToken}`,
        "Content-Type": "application/json"
      },
      timeout: 30000,
      validateStatus: () => true
    }
  );

  if (response.status >= 400) {
    throw new Error(
      `отправка картинки HTTP ${response.status} ${JSON.stringify(response.data).slice(0, 200)}`
    );
  }
}

// ============================================================
// ОБНОВЛЕНИЕ ТОКЕНА AMOMESSENGER
// ============================================================

async function refreshAmoMessengerToken() {
  if (!amomessengerRefreshToken) {
    throw new Error(
      "Refresh Token amoMessenger не найден"
    );
  }

  console.log("");
  console.log(
    "=========================================="
  );
  console.log(
    "ОБНОВЛЯЕМ ТОКЕН AMOMESSENGER"
  );
  console.log(
    "=========================================="
  );

  try {
    const response = await axios.post(
      "https://id.amo.tm/oauth2/access_token",
      {
        grant_type: "refresh_token",

        client_id:
          AMOMESSENGER_CLIENT_ID,

        client_secret:
          AMOMESSENGER_CLIENT_SECRET,

        refresh_token:
          amomessengerRefreshToken,

        redirect_uri:
          AMOMESSENGER_REDIRECT_URI
      },
      {
        headers: {
          "Content-Type":
            "application/json"
        },
        timeout: 30000
      }
    );

    amomessengerAccessToken =
      response.data.access_token;

    if (response.data.refresh_token) {
      amomessengerRefreshToken =
        response.data.refresh_token;
    }

    // Сохраняем новую пару токенов в Redis.
    await saveAmoMessengerTokensToRedis();

    console.log(
      "Токен amoMessenger успешно обновлён и сохранён в Redis."
    );

    return amomessengerAccessToken;

  } catch (error) {
    console.error(
      "Ошибка обновления токена amoMessenger:",
      error.response
        ? JSON.stringify(error.response.data)
        : error.message
    );

    throw error;
  }
}
// ============================================================
// ОТПРАВКА СООБЩЕНИЯ (ПРЯМОЙ КАНАЛ, direct_id)
// ============================================================

function buildReplyMarkup(buttons) {
  if (!buttons) {
    return null;
  }

  return {
    inline_keyboard: {
      buttons: buttons.map((buttonText) => ({
        text: buttonText
      }))
    }
  };
}

// ============================================================
// ПОЛУЧЕНИЕ ИМЕНИ ПОЛЬЗОВАТЕЛЯ ИЗ AMOMESSENGER
// ============================================================

async function getAmoMessengerUserName(userId) {
  if (!userId) {
    return "";
  }

  const doRequest = () =>
    axios.get(
      "https://api.amo.tm/v1.3/users",
      {
        params: {
          "user_id[]": userId
        },
        headers: {
          Authorization: `Bearer ${amomessengerAccessToken}`,
          "Content-Type": "application/json"
        },
        timeout: 30000,
        validateStatus: () => true
      }
    );

  try {
    let response = await doRequest();

    if (
      response.status === 401 ||
      response.status === 403
    ) {
      await refreshAmoMessengerToken();

      response = await doRequest();
    }

    const items =
      response.data?._embedded?.items || [];

    if (
      !Array.isArray(items) ||
      items.length === 0
    ) {
      return "";
    }

    const user =
      items.find(
        (item) =>
          String(item.id) === String(userId)
      ) || items[0];

    const userName =
      String(
        user?.name || ""
      ).trim();

    return userName;

  } catch (error) {
    console.error(
      "ОШИБКА ПОЛУЧЕНИЯ ПОЛЬЗОВАТЕЛЯ AMOMESSENGER:",
      error.response?.status ||
        error.message,
      JSON.stringify(
        error.response?.data || {},
        null,
        2
      )
    );

    return "";
  }
}
async function sendDirectMessage(
  directId,
  text,
  buttons = null,
  options = null
) {
  if (!amomessengerAccessToken) {
    throw new Error(
      "Токен amoMessenger не найден"
    );
  }

  const url =
    `https://api.amo.tm/v1.3/direct/${directId}/sendMessage`;

  const body = { text };

  // По умолчанию formatting_mode = "plain" (текст без интерпретации
  // разметки). Включаем "md" только там, где явно нужен жирный/курсив/
  // моноширинный текст (см. вызовы с options.markdown) — большинство
  // сообщений бота этого не требует и не должно неожиданно ломаться
  // из-за * _ ~ | или обратных кавычек в чьём-то тексте.
  if (options && options.markdown) {
    body.formatting_mode = "md";
  }

  const replyMarkup = buildReplyMarkup(buttons);

  if (replyMarkup) {
    body.reply_markup = replyMarkup;
  }

  const doRequest = () =>
    axios.post(url, body, {
      headers: {
        Authorization: `Bearer ${amomessengerAccessToken}`,
        "Content-Type": "application/json"
      },
      timeout: 30000,
      validateStatus: () => true
    });

  let response = await doRequest();

  if (
    response.status === 401 ||
    response.status === 403
  ) {
    await refreshAmoMessengerToken();

    response = await doRequest();
  }

  if (response.status >= 400) {
    throw new Error(
      `amoMessenger DIRECT HTTP ${response.status}`
    );
  }

  return response;
}

// ============================================================
// ПОЛУЧЕНИЕ СДЕЛКИ
// ============================================================

async function getLead(leadId) {
  const url =
    `https://${AMOCRM_SUBDOMAIN}.amocrm.ru/api/v4/leads/${leadId}`;

  const response = await amoCrmGet(
    url,
    {
      with: "contacts"
    }
  );

  if (response.status !== 200) {
    console.log(
      `Не удалось получить сделку ${leadId}:`,
      response.status
    );

    return null;
  }

  return response.data;
}

// ============================================================
// ПОЛУЧЕНИЕ КОНТАКТА
// ============================================================

async function getContact(contactId) {
  const url =
    `https://${AMOCRM_SUBDOMAIN}.amocrm.ru/api/v4/contacts/${contactId}`;

  const response = await amoCrmGet(url, {});

  if (response.status !== 200) {
    console.log(
      `Не удалось получить контакт ${contactId}:`,
      response.status
    );

    return null;
  }

  return response.data;
}

function getMainContactId(lead) {
  if (
    !lead ||
    !lead._embedded ||
    !Array.isArray(lead._embedded.contacts) ||
    lead._embedded.contacts.length === 0
  ) {
    return null;
  }

  const main = lead._embedded.contacts.find(
    (c) => c.is_main
  );

  return (main || lead._embedded.contacts[0]).id;
}

function getContactPhones(contact) {
  if (
    !contact ||
    !Array.isArray(contact.custom_fields_values)
  ) {
    return [];
  }

  const phoneField = contact.custom_fields_values.find(
    (f) => f.field_code === "PHONE"
  );

  if (
    !phoneField ||
    !Array.isArray(phoneField.values)
  ) {
    return [];
  }

  return phoneField.values
    .map((v) => v.value)
    .filter(Boolean);
}

// ============================================================
// УНИВЕРСАЛЬНОЕ ЧТЕНИЕ ЗНАЧЕНИЙ ПОЛЕЙ СДЕЛКИ ПО ID
// ============================================================

function getFieldValues(entity, fieldId) {
  if (
    !entity ||
    !Array.isArray(entity.custom_fields_values)
  ) {
    return [];
  }

  const field = entity.custom_fields_values.find(
    (item) =>
      Number(item.field_id) === Number(fieldId)
  );

  if (
    !field ||
    !Array.isArray(field.values)
  ) {
    return [];
  }

  return field.values
    .map((v) => v.value)
    .filter(
      (v) => v !== null && v !== undefined && v !== ""
    );
}

function getFieldValueJoined(entity, fieldId, separator = ", ") {
  return getFieldValues(entity, fieldId).join(separator);
}

function formatDateFieldValue(entity, fieldId) {
  const values = getFieldValues(entity, fieldId);

  if (values.length === 0) {
    return "";
  }

  return values
    .map((raw) => {
      const unix = Number(raw);

      if (!unix || Number.isNaN(unix)) {
        return String(raw);
      }

      const moscow = new Date(
        unix * 1000 + MOSCOW_OFFSET_MS
      );

      const day = String(
        moscow.getUTCDate()
      ).padStart(2, "0");

      const month = String(
        moscow.getUTCMonth() + 1
      ).padStart(2, "0");

      const year = moscow.getUTCFullYear();

      return `${day}.${month}.${year}`;
    })
    .join(", ");
}

// ============================================================
// ПОИСК ЗНАЧЕНИЯ ПОЛЯ ИНЖЕНЕР
// ============================================================

function getEngineerFieldValue(lead) {
  if (
    !lead ||
    !Array.isArray(lead.custom_fields_values)
  ) {
    return null;
  }

  const field = lead.custom_fields_values.find(
    (item) =>
      Number(item.field_id) ===
      Number(ENGINEER_FIELD_ID)
  );

  if (!field) {
    return null;
  }

  if (
    !Array.isArray(field.values) ||
    field.values.length === 0
  ) {
    return null;
  }

  return field.values
    .map((v) => {
      if (
        v.enum_id !== undefined &&
        v.enum_id !== null
      ) {
        return {
          value: v.value,
          enum_id: Number(v.enum_id)
        };
      }

      return {
        value: v.value,
        enum_id: null
      };
    });
}

// ============================================================
// ПРОВЕРКА ИНЖЕНЕРА
// ============================================================

function normalizeEngineerName(value) {
  return String(value || "")
    .trim()
    .toLowerCase()
    .replace(/\s+/g, " ");
}

function leadBelongsToEngineer(lead, engineerName) {
  const values = getEngineerFieldValue(lead);

  const normalizedEngineerName =
    normalizeEngineerName(engineerName);

  if (!values || !normalizedEngineerName) {
    return false;
  }

  return values.some((item) =>
    normalizeEngineerName(item.value) ===
    normalizedEngineerName
  );
}
// ============================================================
// ПОЛУЧЕНИЕ ВСЕХ ЗАДАЧ
// ============================================================

async function loadAllTasksPaginated(filterParams, { verbose = false, errorLabel = "" } = {}) {
  const url = `https://${AMOCRM_SUBDOMAIN}.amocrm.ru/api/v4/tasks`;

  const allTasks = [];

  let page = 1;

  while (true) {
    const params = {
      limit: 250,
      page,
      ...filterParams
    };

    if (verbose) {
      console.log("");
      console.log("==========================================");
      console.log(`ЗАГРУЗКА ЗАДАЧ. СТРАНИЦА ${page}`);
      console.log("==========================================");
    }

    const response = await amoCrmGet(url, params);

    if (verbose) {
      console.log("amoCRM tasks response:", response.status);
    }

    if (response.status === 204) {
      if (verbose) {
        console.log("amoCRM вернул 204 — задач больше нет.");
      }

      break;
    }

    if (response.status !== 200) {
      if (verbose) {
        console.error(
          "Ошибка получения задач:",
          response.status,
          response.data
        );
      }

      throw new Error(
        `amoCRM tasks${errorLabel ? ` (${errorLabel})` : ""} HTTP ${response.status}`
      );
    }

    const tasks =
      response.data &&
      Array.isArray(response.data._embedded?.tasks)
        ? response.data._embedded.tasks
        : [];

    if (verbose) {
      console.log(`Получено задач на странице ${page}: ${tasks.length}`);
    }

    allTasks.push(...tasks);

    if (tasks.length < 250) {
      break;
    }

    page++;

    // Защита от бесконечного цикла
    if (page > 20) {
      if (verbose) {
        console.log("Остановлено после 20 страниц.");
      }

      break;
    }
  }

  if (verbose) {
    console.log("");
    console.log(`ВСЕГО ЗАГРУЖЕНО ЗАДАЧ: ${allTasks.length}`);
  }

  return allTasks;
}

async function loadTasksDiagnostic(fromUnix, toUnix) {
  return loadAllTasksPaginated(
    {
      "filter[task_type][0]": MEASUREMENT_TASK_TYPE_ID,
      "filter[is_completed]": 0,
      "filter[complete_till][from]": fromUnix,
      "filter[complete_till][to]": toUnix
    },
    { verbose: false }
  );
}

// ============================================================
// ФИЛЬТРАЦИЯ ЗАДАЧ
// ============================================================

async function findMeasurementTasks(engineerName) {
  console.log("");
  console.log(
    "=========================================="
  );
  console.log("ПОИСК ЗАМЕРОВ");
  console.log(
    `Инженер: ${engineerName}`
  );
  console.log(
    `Поле инженера: ${ENGINEER_FIELD_ID}`
  );
  console.log(
    `Тип задачи: ${MEASUREMENT_TASK_TYPE_ID}`
  );
  console.log(
    "=========================================="
  );

  const nowUnix = getCurrentMoscowUnix();

  const { fromUnix, toUnix } =
    getConfirmMeasurementDateRange(nowUnix);

  console.log(
    "Текущее время (Москва):",
    unixToMoscow(nowUnix)
  );

  console.log(
    "Диапазон Unix:",
    fromUnix,
    "—",
    toUnix
  );

  console.log(
    "От:",
    unixToMoscow(fromUnix)
  );

  console.log(
    "До:",
    unixToMoscow(toUnix)
  );

  // 1. Получаем задачи — фильтрация по типу/статусу/дате теперь выполняется на стороне amoCRM API (см. loadTasksDiagnostic).


  const tasks =
    await loadTasksDiagnostic(fromUnix, toUnix);

  console.log(
    `Всего загружено задач (уже отфильтрованных API): ${tasks.length}`
  );

   // 2. Тип задачи — контрольная проверка на стороне бота (на случай если фильтр API вернёт что-то лишнее)

  const measurementTypeTasks =
    tasks.filter((task) => {
      return (
        Number(task.task_type_id) ===
        Number(MEASUREMENT_TASK_TYPE_ID)
      );
    });

  console.log(
    `Задач типа ${MEASUREMENT_TASK_TYPE_ID}: ${measurementTypeTasks.length}`
  );

  // 3. Незавершённые — контрольная проверка
 
  const notCompletedTasks =
    measurementTypeTasks.filter((task) => {
      return task.is_completed === false;
    });

  console.log(
    `Незавершённых задач этого типа: ${notCompletedTasks.length}`
  );

   // 4. Дата — контрольная проверка

  const dateTasks =
    notCompletedTasks.filter((task) => {
      const till =
        Number(task.complete_till || 0);

      return (
        till >= fromUnix &&
        till <= toUnix
      );
    });

  console.log(
    `Задач после проверки даты: ${dateTasks.length}`
  );

   // ВАЖНАЯ ДИАГНОСТИКА

  console.log("");
  console.log(
    "=========================================="
  );
  console.log(
    "ДИАГНОСТИКА ПОДХОДЯЩИХ ЗАДАЧ"
  );
  console.log(
    "=========================================="
  );

  dateTasks.forEach((task) => {
    console.log(
      JSON.stringify(
        {
          id: task.id,
          entity_id: task.entity_id,
          entity_type: task.entity_type,
          task_type_id: task.task_type_id,
          is_completed: task.is_completed,
          complete_till: task.complete_till,
          complete_till_moscow:
            unixToMoscow(task.complete_till),
          text: task.text
        },
        null,
        2
      )
    );
  });

   // 5. Проверяем сделки
 
  const measurements = [];

  for (const task of dateTasks) {
    if (
      !task.entity_id ||
      task.entity_type !== "leads"
    ) {
      console.log(
        `Задача ${task.id}: пропуск — нет сделки`
      );

      continue;
    }

    console.log("");
    console.log(
      "Проверяем задачу:",
      task.id
    );

    console.log(
      "Связанная сделка:",
      task.entity_id
    );

    const lead =
      await getLead(task.entity_id);

    if (!lead) {
      console.log(
        "Сделку получить не удалось."
      );

      continue;
    }

    const engineerValues =
      getEngineerFieldValue(lead);

    console.log(
      "Поле инженера сделки:",
      JSON.stringify(
        engineerValues,
        null,
        2
      )
    );

const belongs =
      leadBelongsToEngineer(lead, engineerName);

    console.log(
      "Подходит инженер:",
      belongs
    );

    if (!belongs) {
      continue;
    }

       // Подтягиваем контакт (имя + телефоны)
   
    let contactName = "";
    let contactPhones = [];

    const mainContactId = getMainContactId(lead);

    if (mainContactId) {
      const contact = await getContact(mainContactId);

      if (contact) {
        contactName = contact.name || "";
        contactPhones = getContactPhones(contact);
      }
    }

    measurements.push({
      task_id: Number(task.id),
      lead_id: Number(task.entity_id),
      lead_name:
        lead.name ||
        `Сделка #${task.entity_id}`,
      task_type_id:
        Number(task.task_type_id),
      complete_till:
        task.complete_till,
      complete_till_moscow:
        unixToMoscow(
          task.complete_till
        ),
      is_completed:
        task.is_completed,
      engineer:
        engineerName,
      lead_link:
        `https://${AMOCRM_SUBDOMAIN}.amocrm.ru/leads/detail/${task.entity_id}`,
      remeasure: hasRemeasureTag(lead),
      contract_number:
        getFieldValueJoined(lead, CONTRACT_NUMBER_FIELD_ID),
      measure_date:
        formatDateFieldValue(lead, MEASURE_DATE_FIELD_ID),
      measure_time:
        getFieldValueJoined(lead, MEASURE_TIME_FIELD_ID),
      address:
        getFieldValueJoined(lead, ADDRESS_FIELD_ID),
      product:
        getFieldValueJoined(lead, PRODUCT_FIELD_ID),
      contact_name: contactName,
      contact_phones: contactPhones.join(", ")
    });
  }

  console.log("");
  console.log(
    "=========================================="
  );
  console.log(
    `ИТОГО ЗАМЕРОВ: ${measurements.length}`
  );
  console.log(
    "=========================================="
  );

  return {
    measurements,
    tasksLoaded: tasks.length,
    validTasks: dateTasks.length
  };
}

// ПОИСК ЗАДАЧ "ПРОВЕСТИ ЗАМЕР" (тип 2746009), БЕЗ ФИЛЬТРА ПО ДАТЕ

async function loadConductTasks(toUnix) {
  return loadAllTasksPaginated(
    {
      "filter[task_type][0]": CONDUCT_TASK_TYPE_ID,
      "filter[is_completed]": 0,
      "filter[complete_till][to]": toUnix
    },
    { verbose: false, errorLabel: "conduct" }
  );
}

async function findConductMeasurementTasks(engineerName) {
  console.log("");
  console.log("ПОИСК ЗАДАЧ ПРОВЕСТИ ЗАМЕР (тип " + CONDUCT_TASK_TYPE_ID + ")");

  // Показываем только задачи со сроком выполнения до конца сегодняшнего
  // дня (23:59 по Москве) включительно — просроченные (за более ранние
  // даты) тоже показываем, будущие — нет.
  const toUnix = todayMoscowEndUnix();

  const tasks = await loadConductTasks(toUnix);

  const measurements = [];

  for (const task of tasks) {
    if (
      !task.entity_id ||
      task.entity_type !== "leads" ||
      Number(task.task_type_id) !== Number(CONDUCT_TASK_TYPE_ID) ||
      task.is_completed !== false ||
      Number(task.complete_till || 0) > toUnix
    ) {
      continue;
    }

    const lead = await getLead(task.entity_id);

    if (!lead) {
      continue;
    }

        if (!leadBelongsToEngineer(lead, engineerName)) {
      continue;
    }

    let contactName = "";
    let contactPhones = [];

    const mainContactId = getMainContactId(lead);

    if (mainContactId) {
      const contact = await getContact(mainContactId);

      if (contact) {
        contactName = contact.name || "";
        contactPhones = getContactPhones(contact);
      }
    }

    const managerName = await getUserName(lead.responsible_user_id);

    measurements.push({
      task_id: Number(task.id),
      lead_id: Number(task.entity_id),
      lead_link:
        `https://${AMOCRM_SUBDOMAIN}.amocrm.ru/leads/detail/${task.entity_id}`,
      remeasure: hasRemeasureTag(lead),
      measure_date: formatDateFieldValue(lead, MEASURE_DATE_FIELD_ID),
      address: getFieldValueJoined(lead, ADDRESS_FIELD_ID),
      manager_name: managerName,
      budget:
        lead.price !== undefined && lead.price !== null
          ? String(lead.price)
          : "",
      discount: getFieldValueJoined(lead, DISCOUNT_FIELD_ID),
      product: getFieldValueJoined(lead, PRODUCT_FIELD_ID),
      contract_number: getFieldValueJoined(lead, CONTRACT_NUMBER_FIELD_ID),
      contact_name: contactName,
      contact_phones: contactPhones.join(", "),
      engineer_comment: getFieldValueJoined(lead, ENGINEER_COMMENT_FIELD_ID, "\n")
    });
  }

  console.log(`ИТОГО ЗАМЕРОВ (Провести замер): ${measurements.length}`);

  return { measurements };
}

function formatConductMeasurementLine(item, index) {
  const mapsLink = yandexMapsLink(item.address);

  return (
    `${index + 1}. ` +
    remeasureLinePrefix(item) +
    `Дата замера: ${mdValue(item.measure_date)}; ` +
    (item.engineer_comment ? `Комментарий инженера: ${mdValue(item.engineer_comment)}; ` : "") +
    `Адрес замера: ${monoAddress(item.address)}; ` +
    (mapsLink ? `[📍 Перейти на яндекс карты](${mapsLink}); ` : "") +
    `Ответственный менеджер: ${mdValue(item.manager_name)}; ` +
    `Бюджет: ${mdValue(item.budget)}; ` +
    `Скидка ОП: ${mdValue(item.discount)}; ` +
    `Продукт: ${mdValue(item.product)}; ` +
    `Имя клиента: ${mdValue(item.contact_name)}; ` +
    `№ телефона (-ов) клиента: ${mdValue(item.contact_phones)}; ` +
    `№ договора: ${mdValue(item.contract_number)}; ` +
    `Ссылка на сделку: ${item.lead_link}\n\n`
  );
}

// ------------------------------------------------------------
// Форматирование карточки сделки после выбора конкретной задачи —
// названия полей курсивом, значения жирным (кроме адреса — он
// моноширинным), ссылка на сделку — именованной ссылкой. Требует
// отправки сообщения с options.markdown = true (formatting_mode: "md"),
// иначе "*"/"**"/"`" отобразятся буквально.
// ------------------------------------------------------------

function mdField(label, value) {
  return `*${label}:* **${sanitizeForMarkdown(value || "—")}**`;
}

function mdMonoField(label, value) {
  return `*${label}:* \`${sanitizeForMarkdown(value || "—")}\``;
}

// Записывает комментарий в поле "Комментарий инженера": mode "replace" — вместо старого текста,
// иначе (по умолчанию) — дописывает с новой строки.
async function appendEngineerComment(leadId, comment, mode) {
  let next = comment;

  if (mode !== "replace") {
    const lead = await getLead(leadId);
    const current = String(getFieldValueJoined(lead, ENGINEER_COMMENT_FIELD_ID, "\n") || "").trim();

    next = current ? `${current}\n${comment}` : comment;
  }

  await updateLeadCustomFields(leadId, { [ENGINEER_COMMENT_FIELD_ID]: next });
}

// Запрос комментария. Поле пустое — просто просим комментарий. В поле уже есть текст —
// показываем его моноширинным шрифтом и предлагаем «Дополнить» / «Записать новый».
// allowSkip — добавить кнопку «Пропустить» (подтверждение замера).
async function askEngineerComment(send, userKey, leadId, { allowSkip = false } = {}) {
  let current = "";

  delete userCommentChoice[userKey];
  delete userCommentMode[userKey];

  try {
    const lead = await getLead(leadId);

    current = String(getFieldValueJoined(lead, ENGINEER_COMMENT_FIELD_ID, "\n") || "").trim();
  } catch (error) {
    console.error("Не удалось прочитать поле «Комментарий инженера»:", error.message);
  }

  if (!current) {
    if (allowSkip) {
      await send("Укажите комментарий или нажмите «Пропустить»", ["Пропустить"]);
    } else {
      await send("Укажите комментарий");
    }

    return;
  }

  const buttons = ["Дополнить", "Записать новый"];

  if (allowSkip) {
    buttons.push("Пропустить");
  }

  userCommentChoice[userKey] = { allowSkip, buttons };

  await send(
    `${mdMonoField("Комментарий инженера", current)}\n\nДополнить этот комментарий или записать новый?`,
    buttons,
    { markdown: true }
  );
}

function mdLink(label, url) {
  // Именованная ссылка "[текст](url)" на практике дублирует текст (один раз
  // как рабочую ссылку, второй раз — обычным текстом рядом), похоже на баг
  // формата на стороне amoMessenger. Обычный "сырой" URL распознаётся и
  // делается кликабельным автоматически (проверено), без этого дефекта —
  // используем его вместо именованной ссылки.
  return url ? `*${label}:* ${url}` : `*${label}:* —`;
}

function formatConductMeasurementDetail(item) {
  const mapsLink = yandexMapsLink(item.address);

  return (
    remeasureCardPrefix(item) +
    `${mdField("Дата замера", item.measure_date)}\n` +
    (item.engineer_comment ? `${mdField("Комментарий инженера", item.engineer_comment)}\n` : "") +
    `${mdMonoField("Адрес замера", item.address)}\n` +
    (mapsLink ? `[📍 Перейти на яндекс карты](${mapsLink})\n` : "") +
    `${mdField("Ответственный менеджер", item.manager_name)}\n` +
    `${mdField("Бюджет", item.budget)}\n` +
    `${mdField("Скидка ОП", item.discount)}\n` +
    `${mdField("Продукт", item.product)}\n` +
    `${mdField("Имя клиента", item.contact_name)}\n` +
    `${mdField("№ телефона (-ов) клиента", item.contact_phones)}\n` +
    `${mdField("№ договора", item.contract_number)}\n` +
    `${mdLink("Ссылка на сделку", item.lead_link)}`
  );
}

// ------------------------------------------------------------
// ПОИСК ЗАДАЧ "ЗАГРУЗ. ОТЧЕТ(И)" (тип 2746017), СЦЕНАРИЙ
// "ЗАГРУЗИТЬ ФОТООТЧЕТ". Поля карточки полностью совпадают
// с задачами "Провести замер", поэтому переиспользуем те же
// функции форматирования строки списка (formatConductMeasurementLine).
// ------------------------------------------------------------

async function loadReportTasks() {
  return loadAllTasksPaginated(
    {
      "filter[task_type][0]": REPORT_TASK_TYPE_ID,
      "filter[is_completed]": 0
    },
    { verbose: false, errorLabel: "report" }
  );
}

async function findReportMeasurementTasks(engineerName) {
  console.log("");
  console.log("ПОИСК ЗАДАЧ ЗАГРУЗ. ОТЧЕТ (тип " + REPORT_TASK_TYPE_ID + ")");

  const tasks = await loadReportTasks();

  const measurements = [];

  for (const task of tasks) {
    if (
      !task.entity_id ||
      task.entity_type !== "leads" ||
      Number(task.task_type_id) !== Number(REPORT_TASK_TYPE_ID) ||
      task.is_completed !== false
    ) {
      continue;
    }

    const lead = await getLead(task.entity_id);

    if (!lead) {
      continue;
    }

    if (!leadBelongsToEngineer(lead, engineerName)) {
      continue;
    }

    let contactName = "";
    let contactPhones = [];

    const mainContactId = getMainContactId(lead);

    if (mainContactId) {
      const contact = await getContact(mainContactId);

      if (contact) {
        contactName = contact.name || "";
        contactPhones = getContactPhones(contact);
      }
    }

    const managerName = await getUserName(lead.responsible_user_id);

    measurements.push({
      task_id: Number(task.id),
      lead_id: Number(task.entity_id),
      lead_link:
        `https://${AMOCRM_SUBDOMAIN}.amocrm.ru/leads/detail/${task.entity_id}`,
      remeasure: hasRemeasureTag(lead),
      measure_date: formatDateFieldValue(lead, MEASURE_DATE_FIELD_ID),
      address: getFieldValueJoined(lead, ADDRESS_FIELD_ID),
      manager_name: managerName,
      budget:
        lead.price !== undefined && lead.price !== null
          ? String(lead.price)
          : "",
      discount: getFieldValueJoined(lead, DISCOUNT_FIELD_ID),
      product: getFieldValueJoined(lead, PRODUCT_FIELD_ID),
      contract_number: getFieldValueJoined(lead, CONTRACT_NUMBER_FIELD_ID),
      contact_name: contactName,
      contact_phones: contactPhones.join(", ")
    });
  }

  console.log(`ИТОГО ЗАМЕРОВ (Загрузить фотоотчет): ${measurements.length}`);

  return { measurements };
}

async function searchAndPresentReportMeasurements(send, engineerName) {
  return runMeasurementSearchAndPresent(send, {
    searchFn: () => findReportMeasurementTasks(engineerName),
    emptyMessage: "📋 Задач на загрузку отчета не найдено.",
    formatLine: formatConductMeasurementLine,
    errorLogLabel: " (Загрузить фотоотчет)",
    listHeader: "Найдены задачи на загрузку отчета"
  });
}

// Ищет уже существующую (не ожидая появления) незавершённую задачу заданного
// типа в сделке. В отличие от waitForTaskOfType не ждёт и не повторяет попытки —
// используется там, где задача уже должна существовать на момент вызова.
async function findExistingTaskOfType(leadId, taskTypeId) {
  const url = `https://${AMOCRM_SUBDOMAIN}.amocrm.ru/api/v4/tasks`;

  const response = await amoCrmGet(url, {
    limit: 50,
    "filter[entity_type]": "leads",
    "filter[entity_id][0]": leadId,
    "filter[task_type][0]": taskTypeId,
    "filter[is_completed]": 0
  });

  if (response.status !== 200) {
    return null;
  }

  const tasks =
    response.data &&
    Array.isArray(response.data._embedded?.tasks)
      ? response.data._embedded.tasks
      : [];

  return (
    tasks.find(
      (t) =>
        Number(t.task_type_id) === Number(taskTypeId) &&
        t.is_completed === false
    ) || null
  );
}

// ============================================================
// "ПРИВЯЗКА" КНОПОК К КОНКРЕТНОМУ ЗАМЕРУ
// ============================================================

function buildMeasurementIdentifier(item) {
  return item && item.contract_number
    ? `№ ${item.contract_number}`
    : `задача ${item && item.task_id}`;
}

// Универсальный "ярлык" сделки для кнопок, которые не привязаны к
// объекту item целиком, а собираются из отдельных полей состояния
// (contract_number + lead_id/task_id "про запас", если номера договора нет).
function buildDealTag(contractNumber, fallbackId) {
  return contractNumber
    ? `№ ${contractNumber}`
    : `сделка ${fallbackId}`;
}

// "Ярлык" сделки для текста СООБЩЕНИЯ (а не кнопки). Раньше этот же ярлык
// добавлялся прямо в текст кнопки, но в мобильном приложении amoMessenger
// длинный текст кнопки обрезается посередине, из-за чего терялось само
// название действия (например, "Загрузить замерн.лист (№ ...)" превращалось
// в "Загрузить замерн.л...№ ...)"). Поэтому номер сделки теперь выводится
// в тексте сообщения, а кнопка остаётся коротким "чистым" текстом действия.
// Пример:
// `Загрузите отчет и замерный лист${dealTagSuffix(contractNumber, leadId)}`
// -> "Загрузите отчет и замерный лист (№ тест 3)"
function dealTagSuffix(contractNumber, fallbackId) {
  return ` (${buildDealTag(contractNumber, fallbackId)})`;
}

function escapeRegExp(text) {
  return String(text).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

// amoMessenger поддерживает Markdown-разметку (**жирный**, *курсив*,
// `моноширинный` и т.д.), но только если в теле запроса sendMessage
// передан formatting_mode: "md" (проверено на практике). По умолчанию
// ("plain") текст, включая обратные кавычки, отображается буквально —
// поэтому эта функция остаётся простым placeholder'ом ("—" вместо
// пустого значения) и используется в сообщениях, которые отправляются
// без formatting_mode ("md"). Для сообщений с реальной разметкой (жирный/
// моноширинный текст) используются отдельные локальные функции рядом с
// соответствующими карточками — чтобы не задеть здесь все остальные,
// "обычные" сообщения бота.
function mono(value) {
  return value || "—";
}

// Адрес моноширинным текстом в списках задач (сообщение отправляется с
// markdown: true). Спецсимволы разметки в самом адресе обезвреживаются.
function monoAddress(value) {
  return `\`${sanitizeForMarkdown(value || "—")}\``;
}

// Значение из amoCRM для строки списка, которая отправляется с markdown: true.
function mdValue(value) {
  return sanitizeForMarkdown(value || "—");
}

// Экранирование спецсимволов Markdown-разметки amoMessenger в значениях
// из amoCRM (комментарии, имена, адреса и т.п.) — экранирования обратным
// слэшем эта разметка не поддерживает ("\" остаётся в тексте как есть),
// поэтому вместо экранирования спецсимволы заменяются на визуально очень
// похожие символы полноширинного набора. Это не даёт случайному
// "*"/"_"/"~"/"|"/"`" в чужом тексте сломать разметку остального сообщения.
function sanitizeForMarkdown(value) {
  const text = value === null || value === undefined ? "" : String(value);

  return text
    .replace(/\*/g, "＊")
    .replace(/_/g, "＿")
    .replace(/~/g, "～")
    .replace(/`/g, "｀")
    .replace(/\|/g, "｜");
}

function buildTaggedButton(label, identifier) {
  return `${label} (${identifier})`;
}

// Возвращает идентификатор, зашитый в кнопку, если trimmedText — это именно кнопка с данным label; иначе null (значит, это не нажатие данной кнопки вообще).
function parseTaggedButton(text, label) {
  const pattern = new RegExp(
    `^${escapeRegExp(label)} \\((.+)\\)$`
  );

  const match = String(text || "").match(pattern);

  return match ? match[1] : null;
}

// Тег «перезамер» в сделке (amoCRM отдаёт теги в _embedded.tags).
const REMEASURE_TAG = "перезамер";
const REMEASURE_MARK = "❗️ПЕРЕЗАМЕР";

function hasRemeasureTag(lead) {
  const tags = lead && lead._embedded && Array.isArray(lead._embedded.tags) ? lead._embedded.tags : [];

  return tags.some((tag) => String((tag && tag.name) || "").trim().toLowerCase() === REMEASURE_TAG);
}

// Для списков: «❗️ПЕРЕЗАМЕР » перед описанием; для карточек: отдельная строка сверху.
function remeasureLinePrefix(item) {
  return item && item.remeasure ? REMEASURE_MARK + " " : "";
}

function remeasureCardPrefix(item) {
  return item && item.remeasure ? REMEASURE_MARK + String.fromCharCode(10) : "";
}

// Ссылка на Яндекс Карты с адресом клиента: на телефоне открывается в приложении
// «Яндекс Карты» (если оно установлено), иначе в браузере. Спецсимволы Markdown
// в адресе кодируются, чтобы не ломать разметку сообщения.
function yandexMapsLink(address) {
  const text = String(address || "").trim();

  if (!text) {
    return "";
  }

  const encoded = encodeURIComponent(text).replace(
    /[!'()*~]/g,
    (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`
  ).replace(/_/g, "%5F");

  return `https://yandex.ru/maps/?text=${encoded}`;
}

function formatMeasurementDetail(item) {
  const mapsLink = yandexMapsLink(item.address);

  return (
    remeasureCardPrefix(item) +
    `${mdField("Дата замера", item.measure_date)}\n` +
    `${mdField("Время замера", item.measure_time)}\n` +
    `${mdMonoField("Адрес замера", item.address)}\n` +
    (mapsLink ? `[📍 Перейти на яндекс карты](${mapsLink})\n` : "") +
    `${mdField("Продукт", item.product)}\n` +
    `${mdField("Имя контакта", item.contact_name)}\n` +
    `${mdField("№ телефона (-ов) контакта", item.contact_phones)}\n` +
    `${mdField("№ договора", item.contract_number)}\n` +
    `${mdLink("Ссылка на сделку", item.lead_link)}`
  );
}

function buildMeasurementActionButtons(item) {
  const id = buildMeasurementIdentifier(item);

  return [
    buildTaggedButton("Замер подтвержден", id),
    buildTaggedButton("Перенос замера", id),
    buildTaggedButton("Отказ", id)
  ];
}

function buildConductActionButtons(item) {
  const id = buildMeasurementIdentifier(item);

  return [
    buildTaggedButton("Замер состоялся", id),
    buildTaggedButton("Замер не состоялся", id)
  ];
}

// Сообщает пользователю, что нажатая кнопка относится к уже неактуальному сообщению
async function sendStaleButtonNotice(send, currentStoredItem, kind) {
  if (currentStoredItem) {
    await send(
      "⚠️ Это кнопка из уже неактуального сообщения — сейчас в работе " +
        "другой замер. Вот его карточка ещё раз:"
    );

    if (kind === "conduct") {
      await send(
        formatConductMeasurementDetail(currentStoredItem),
        buildConductActionButtons(currentStoredItem),
        { markdown: true }
      );
    } else {
      await send(
        formatMeasurementDetail(currentStoredItem),
        buildMeasurementActionButtons(currentStoredItem),
        { markdown: true }
      );
    }

    return;
  }

  await send(
    "⚠️ Это кнопка из уже неактуального сообщения — замер уже " +
      "обработан или сессия обновилась. Пожалуйста, начните заново: " +
      (kind === "conduct"
        ? "нажмите «Провести замер»."
        : "нажмите «Подтвердить замер».")
  );
}

async function resolveActiveMeasurementOrNotify(
  send,
  finish,
  measurementMap,
  userKey,
  buttonId,
  kind
) {
  const stored = measurementMap[userKey];

  if (!stored || buildMeasurementIdentifier(stored) !== buttonId) {
    await sendStaleButtonNotice(send, stored, kind);

    if (!stored) {
      await finish();
    }

    return null;
  }

  return stored;
}

async function runMeasurementSearchAndPresent(send, {
  searchFn,
  emptyMessage,
  formatLine,
  errorLogLabel,
  listHeader
}) {
  let shouldFinish = true;

  try {
    const result = await searchFn();

    if (result.measurements.length === 0) {
      await send(emptyMessage);
      await send(MAIN_MENU_TEXT, MAIN_MENU_BUTTONS);
    } else {
      let message = `📋 ${listHeader}:\n\n`;

      result.measurements.forEach((item, index) => {
        message += formatLine(item, index);
      });

      const buttons = result.measurements.map(
        (item) => item.contract_number || `Задача ${item.task_id}`
      );

      await send(message, buttons, { markdown: true });

          shouldFinish = false;
    }
  } catch (error) {
    console.error(`Ошибка поиска замеров${errorLogLabel}:`, error.message);

    try {
      await send(
        "❌ Произошла ошибка при поиске задач. Подробности есть в логах Render."
      );
    } catch (sendError) {
      console.error("Ошибка отправки ошибки:", sendError.message);
    }
  }

  return shouldFinish;
}

async function searchAndPresentConductMeasurements(send, engineerName) {
  return runMeasurementSearchAndPresent(send, {
    searchFn: () => findConductMeasurementTasks(engineerName),
    emptyMessage: "📋 Замеров для проведения не найдено.",
    formatLine: formatConductMeasurementLine,
    errorLogLabel: " (Провести замер)",
    listHeader: "Найдены задачи на проведение замера"
  });
}

// Ждём (до 30 секунд), пока в сделке появится задача типа "Рез-т замера(и)" (id 2746013), которую ставит Sensei. Проверяем каждые 3 секунды, максимум 10 раз.
async function waitForTaskOfType(leadId, taskTypeId) {
  const url = `https://${AMOCRM_SUBDOMAIN}.amocrm.ru/api/v4/tasks`;

  for (let attempt = 0; attempt < 10; attempt++) {
    await new Promise((resolve) => setTimeout(resolve, 3000));

    const response = await amoCrmGet(url, {
      limit: 50,
      "filter[entity_type]": "leads",
      "filter[entity_id][0]": leadId,
      "filter[task_type][0]": taskTypeId,
      "filter[is_completed]": 0
    });

    if (response.status === 200) {
      const tasks =
        response.data &&
        Array.isArray(response.data._embedded?.tasks)
          ? response.data._embedded.tasks
          : [];

      const found = tasks.find(
        (t) =>
          Number(t.task_type_id) === Number(taskTypeId) &&
          t.is_completed === false
      );

      if (found) {
        return found;
      }
    }
  }

  return null;
}

async function waitForResultTask(leadId) {
  return waitForTaskOfType(leadId, RESULT_TASK_TYPE_ID);
}

async function waitForReportTask(leadId) {
  return waitForTaskOfType(leadId, REPORT_TASK_TYPE_ID);
}

// Показывается после загрузки фото договора и после веток
// "Думает (свяжусь сам)" / "Думает/отказ (передать менеджеру)" /
// выбора результата по КП — ждёт, пока в сделке появится задача
// "Загруз. отчет(и)" (её ставит Sensei после закрытия текущей задачи),
// и только затем предлагает перейти к загрузке отчета и замерного листа
// по этой же сделке либо вернуться к проведению замеров.
async function offerReportStart(send, finish, userKey, leadId, contractNumber) {
  await send("⏳ Ожидаю, пока в сделке появится следующая задача...");

  const reportTask = await waitForReportTask(leadId);

  if (!reportTask) {
    await send(
      "❌ Не дождался появления задачи «Загруз. отчет(и)» в сделке " +
        "(прошло 30 секунд). Проверьте сделку в amoCRM вручную " +
        "или обратитесь к администратору."
    );

    await finish();

    return;
  }

  userPendingReportStart[userKey] = {
    lead_id: leadId,
    contract_number: contractNumber
  };

  await sendReportStartButtons(send, leadId, contractNumber);
}

async function sendReportStartButtons(send, leadId, contractNumber, headerText) {
  await send(
    headerText || "Перейти к загрузке отчета или вернуться к проведению замеров",
    [
      buildTaggedButton(
        "Перейти к загрузке отчета",
        buildDealTag(contractNumber, leadId)
      ),
      buildTaggedButton(
        "Отчет загружен 2.0",
        buildDealTag(contractNumber, leadId)
      ),
      "Вернуться к проведению замеров"
    ]
  );
}

// ------------------------------------------------------------
// ВХОД НА ЭКРАН "ЗАГРУЗИТЕ ФОТООТЧЕТ" (хаб сценария "Загрузить фотоотчет")
// ------------------------------------------------------------
// Готовит папки на Яндекс.Диске для сделки, запоминает их пути (чтобы не
// запрашивать заново на каждом шаге), обнуляет флаги "что уже загружено"
// и показывает экран с кнопками.

// Кнопки экрана "Загрузите фото замера": "Отчет загружен 2.0" всегда, "Вернуться к списку замеров" — если нужно.
function buildReportHubButtons(leadId, contractNumber, showReturnToListButton = true) {
  const buttons = [buildTaggedButton("Отчет загружен 2.0", buildDealTag(contractNumber, leadId))];

  if (showReturnToListButton) {
    buttons.push("Вернуться к списку замеров");
  }

  return buttons;
}

async function enterReportHub(
  send,
  finish,
  userKey,
  leadId,
  reportTaskId,
  contractNumber,
  { showReturnToListButton = true } = {}
) {
  try {
    const lead = await getLead(leadId);

    if (!lead) {
      throw new Error("Сделка не найдена");
    }

    await send("⏳ Проверяю папку на яндекс диске...");

    const folders = await ensureLeadYandexFolders(lead);

    const dateText = todayMoscowDateText();

    const nextPhotoNumber = await ydGetNextDocumentFileNumber(
      folders.photoPath,
      "Фотоотчет",
      dateText
    );

    userReportUploadFlags[userKey] = {
      photo: false,
      measureSheet: false,
      video: false
    };

    userPendingReportHub[userKey] = {
      lead_id: leadId,
      report_task_id: reportTaskId,
      contract_number: contractNumber,
      folders,
      show_return_button: showReturnToListButton,
      photo_date_text: dateText,
      photo_next_number: nextPhotoNumber,
      notice_uploaded_count: 0,
      notice_mismatch_note: "",
      notice_uploaded_paths: []
    };

    await send(
      `Загрузите фото замера${dealTagSuffix(contractNumber, leadId)}`,
      buildReportHubButtons(leadId, contractNumber, showReturnToListButton)
    );
  } catch (error) {
    console.error(
      "Ошибка подготовки папок на Яндекс.Диске (Загрузить фотоотчет):",
      error.message
    );

    await send(
      "❌ Не удалось подготовить папки на Яндекс.Диске. " +
        "Подробности есть в логах Render."
    );

    await finish();
  }
}

// ------------------------------------------------------------
// ПРИМЕЧАНИЕ СО ССЫЛКАМИ НА ПАПКИ (только те, куда реально что-то загрузили)
// ------------------------------------------------------------

async function buildReportNoteText(folders, flags) {
  const lines = ["Ссылки на папки в yandex:"];

  if (flags && flags.photo) {
    const url = await ydGetFolderPublicUrl(folders.photoPath);

    lines.push(`Фотоотчет: ${url}`);
  }

  if (flags && flags.measureSheet) {
    const url = await ydGetFolderPublicUrl(folders.measureSheetPath);

    lines.push(`Замерный лист: ${url}`);
  }

  if (flags && flags.video) {
    const url = await ydGetFolderPublicUrl(folders.videoPath);

    lines.push(`Видео: ${url}`);
  }

  if (flags && (flags.photo || flags.measureSheet || flags.video)) {
    lines.push("", "Файлы продублированы в Selectel");
  }

  return lines.join("\n");
}

// ------------------------------------------------------------
// ЗАВЕРШЕНИЕ ОТЧЕТА (кнопка "Завершить отчет" на шаге замерного листа
// или на шаге видео)
// ------------------------------------------------------------

async function finishReportFlow(
  send,
  finish,
  userKey,
  leadId,
  reportTaskId,
  contractNumber
) {
  try {
    await senseiCompleteTask(
      leadId,
      reportTaskId,
      "Отчет загружен"
    );
  } catch (error) {
    console.error(
      "Ошибка завершения задачи (Загруз. отчет(и)):",
      error.message
    );

    await send(
      "❌ Не удалось завершить задачу в Sensei. " +
        "Подробности есть в логах Render. Попробуйте ещё раз " +
        "или обратитесь к администратору."
    );

    await finish();

    return;
  }

  await send(
    "Задача в amoCRM закрыта с результатом \"Отчет загружен\".\n" +
      `Ссылка на сделку: https://${AMOCRM_SUBDOMAIN}.amocrm.ru/leads/detail/${leadId}`
  );

  const flags = userReportUploadFlags[userKey];

  try {
    const lead = await getLead(leadId);

    if (lead) {
      const folders = await ensureLeadYandexFolders(lead);

      const noteText = await buildReportNoteText(folders, flags);

      // Без закрепления: закреплённым в сделке остаётся не это примечание.
      await addLeadNote(leadId, noteText, { pin: false });
    }
  } catch (error) {
    console.error(
      "Не удалось добавить примечание со ссылками на папки:",
      error.message
    );
  }

  delete userPendingReportHub[userKey];
  delete userPendingMeasureSheetUpload[userKey];
  delete userPendingVideoUpload[userKey];
  delete userReportUploadFlags[userKey];

  await startBudgetEditStep(send, userKey, leadId, contractNumber);
}

// ------------------------------------------------------------
// ШАГ 7: ПРАВКА БЮДЖЕТА СДЕЛКИ
// ------------------------------------------------------------

async function startBudgetEditStep(send, userKey, leadId, contractNumber, after = "report") {
  let budgetText = "—";

  try {
    const lead = await getLead(leadId);

    if (lead && lead.price !== undefined && lead.price !== null) {
      budgetText = String(lead.price);
    }
  } catch (error) {
    console.error(
      "Не удалось получить бюджет сделки:",
      error.message
    );
  }

  userPendingBudgetEdit[userKey] = {
    lead_id: leadId,
    contract_number: contractNumber,
    after
  };

  await send(
    `Бюджет сделки${dealTagSuffix(contractNumber, leadId)}: ${budgetText}\nВнесите изменения`,
    ["Без изменений"]
  );
}

// ------------------------------------------------------------
// ШАГ 8: ПРАВКА E-MAIL КЛИЕНТА
// ------------------------------------------------------------

async function startEmailEditStep(send, userKey, leadId, contractNumber, after = "report") {
  let emailText = "пусто";
  let contactId = null;

  try {
    const lead = await getLead(leadId);

    contactId = getMainContactId(lead);

    if (contactId) {
      const contact = await getContact(contactId);

      const currentEmail = getFieldValueJoined(
        contact,
        CONTACT_EMAIL_FIELD_ID
      );

      if (currentEmail) {
        emailText = currentEmail;
      }
    }
  } catch (error) {
    console.error(
      "Не удалось получить e-mail клиента:",
      error.message
    );
  }

  userPendingEmailEdit[userKey] = {
    lead_id: leadId,
    contact_id: contactId,
    contract_number: contractNumber,
    after
  };

  await send(
    `E-mail клиента${dealTagSuffix(contractNumber, leadId)}: ${emailText}\nВнесите изменения`,
    ["Без изменений"]
  );
}

// Что показать после шагов «бюджет» и «e-mail»: список задач на загрузку отчёта (обычный путь
// и «Отчет загружен 2.0» с экрана загрузки) либо на проведение замера («Отчет загружен 2.0»
// из сообщения после проведения замера).
async function continueAfterReport(send, finish, userKey, engineerName, after) {
  if (after === "conduct") {
    if (!engineerName) {
      await finish();

      return;
    }

    userLastSearchMode[userKey] = "conduct";

    await send("Принято. ⏳ Проверяю задачи на проведение замера...");

    if (await searchAndPresentConductMeasurements(send, engineerName)) {
      await finish();
    }

    return;
  }

  await send("Принято. ⏳ Ищу другие задачи на проведение замера...");

  await returnToReportList(send, finish, userKey, engineerName);
}

// Возврат к списку задач "Загруз. отчет(и)" — финальный шаг п.9/п.10 сценария.
async function returnToReportList(send, finish, userKey, engineerName) {
  userLastSearchMode[userKey] = "report";

  const shouldFinish = await searchAndPresentReportMeasurements(send, engineerName);

  if (shouldFinish) {
    await finish();
  }
}

// ============================================================
// DEBUG: STATUS
// ============================================================

app.get("/status", (req, res) => {
  res.json({
    status: "OK",
    service: "amoMessenger bot",
    timezone: "Europe/Moscow",
    amomessenger_token:
      amomessengerAccessToken
        ? "ДА"
        : "НЕТ",
    amocrm_token:
      amocrmAccessToken
        ? "ДА"
        : "НЕТ",
    engineer_field_id:
      ENGINEER_FIELD_ID,
    task_type_id:
      MEASUREMENT_TASK_TYPE_ID,
    conduct_task_type_id:
      CONDUCT_TASK_TYPE_ID,
    result_task_type_id:
      RESULT_TASK_TYPE_ID,
        kp_task_type_id:
      KP_TASK_TYPE_ID,
    report_task_type_id:
      REPORT_TASK_TYPE_ID,
    yandex_disk_token:
      YANDEX_DISK_TOKEN ? "ДА" : "НЕТ"
  });
});

// ============================================================
// DEBUG: TOKENS (ВРЕМЕННЫЙ ЭНДПОИНТ)
// ============================================================

app.get("/debug/tokens", (req, res) => {
  if (!DEBUG_SECRET) {
    return res.status(500).send(
      "DEBUG_SECRET не задан в Environment Variables. Задайте его, чтобы использовать этот эндпоинт."
    );
  }

  if (req.query.secret !== DEBUG_SECRET) {
    return res.status(403).send("Forbidden");
  }

  res.json({
    amocrm_access_token: amocrmAccessToken || null,
    amocrm_refresh_token: amocrmRefreshToken || null,
    amomessenger_access_token: amomessengerAccessToken || null,
    amomessenger_refresh_token: amomessengerRefreshToken || null
  });
});

// ============================================================
// AMOCRM AUTH
// ============================================================

app.get("/amocrm/auth", (req, res) => {
  if (!AMOCRM_CLIENT_ID) {
    return res.status(500).send(
      "AMOCRM_CLIENT_ID не задан в Environment Variables"
    );
  }

  const url =
    `https://www.amocrm.ru/oauth?` +
    `client_id=${encodeURIComponent(AMOCRM_CLIENT_ID)}` +
    `&redirect_uri=${encodeURIComponent(AMOCRM_REDIRECT_URI)}` +
    `&response_type=code` +
    `&mode=post_message`;

  console.log(
    "amoCRM authorization URL:",
    url
  );

  res.redirect(url);
});

// ============================================================
// AMOCRM CALLBACK
// ============================================================

app.get("/amocrm/callback", async (req, res) => {
  const code = req.query.code;

  console.log("");
  console.log(
    "=========================================="
  );
  console.log("AMOCRM OAUTH CALLBACK");
  console.log(
    "=========================================="
  );

  if (!code) {
    return res.status(400).send(
      "Код авторизации amoCRM не получен."
    );
  }

  try {
    const response = await axios.post(
      `https://${AMOCRM_SUBDOMAIN}.amocrm.ru/oauth2/access_token`,
      {
        client_id:
          AMOCRM_CLIENT_ID,

        client_secret:
          AMOCRM_CLIENT_SECRET,

        grant_type:
          "authorization_code",

        code,

        redirect_uri:
          AMOCRM_REDIRECT_URI
      },
      {
        headers: {
          "Content-Type":
            "application/json"
        },
        timeout: 30000
      }
    );

   amocrmAccessToken =
  response.data.access_token;

amocrmRefreshToken =
  response.data.refresh_token;

await saveAmoCrmTokensToRedis();

console.log(
  "amoCRM токены успешно получены и сохранены в Redis."
);
    res.send(`
      <!DOCTYPE html>
      <html lang="ru">
      <head>
        <meta charset="UTF-8">
        <title>amoCRM OAuth</title>
      </head>
      <body style="font-family:Arial;padding:40px;">
        <h2>Авторизация amoCRM успешно выполнена</h2>

        <p>
          Access Token получен:
          <b>ДА</b>
        </p>

        <p>
          Refresh Token получен:
          <b>ДА</b>
        </p>

        <p>
          Теперь можно закрыть это окно.
        </p>

        <p>
          <a href="/amocrm/status">
            Проверить статус
          </a>
        </p>

        <p>
          <a href="/debug/tasks-test">
            Проверить задачи
          </a>
        </p>
      </body>
      </html>
    `);
  } catch (error) {
    console.error(
      "AMOCRM OAuth ERROR:",
      error.response
        ? error.response.data
        : error.message
    );

    res.status(500).json({
      status: "Ошибка",
      message:
        error.response?.data ||
        error.message
    });
  }
});

// ============================================================
// AMOCRM STATUS
// ============================================================

app.get("/amocrm/status", (req, res) => {
  res.json({
    status: "OK",

    amocrm_access_token:
      amocrmAccessToken
        ? "ДА"
        : "НЕТ",

    amocrm_refresh_token:
      amocrmRefreshToken
        ? "ДА"
        : "НЕТ",

    subdomain:
      AMOCRM_SUBDOMAIN,

    engineer_field_id:
      ENGINEER_FIELD_ID,

    task_type_id:
      MEASUREMENT_TASK_TYPE_ID
  });
});

// ============================================================
// DEBUG TASKS
// ============================================================

app.get(
  "/debug/tasks-test",
  async (req, res) => {
    try {
      if (!amocrmAccessToken) {
        return res.status(500).json({
          status: "Ошибка",
          message:
            "AMOCRM_ACCESS_TOKEN не задан в Environment Variables и авторизация amoCRM ещё не выполнена."
        });
      }

      const engineerName =
        String(req.query.engineer || "").trim();

      if (!engineerName) {
        return res.status(400).json({
          status: "Ошибка",
          message:
            "Укажите параметр ?engineer=Имя Фамилия (имя пользователя amoMessenger/amoCRM)."
        });
      }

      const now =
        getMoscowDate();

      const nowUnix =
        getCurrentMoscowUnix();

      const { fromUnix, toUnix } =
        getConfirmMeasurementDateRange(nowUnix);

      const result =
        await findMeasurementTasks(engineerName);

      res.json({
        status: "OK",

        timezone:
          "Europe/Moscow",

        current_moscow_time:
          formatMoscow(now),

        engineer: {
          name:
            engineerName,

          field_id:
            ENGINEER_FIELD_ID
        },

        task_type_id:
          MEASUREMENT_TASK_TYPE_ID,

        date_mode:
          nowUnix <= todayMoscowStartUnix() + 18 * 60 * 60
            ? "вчера (00:00-23:59) + сегодня до текущего момента"
            : "вчера (00:00-23:59) + сегодня целиком (00:00-23:59)",

        date_range: {
          from:
            formatMoscow(
              new Date(
                fromUnix * 1000
              )
            ),

          to:
            formatMoscow(
              new Date(
                toUnix * 1000
              )
            )
        },

        tasks_loaded:
          result.tasksLoaded,

        valid_tasks:
          result.validTasks,

        found_count:
          result.measurements.length,

        measurements:
          result.measurements
      });
    } catch (error) {
      console.error(
        "DEBUG TASKS ERROR:",
        error.response
          ? error.response.data
          : error.stack
      );

      res.status(500).json({
        status: "Ошибка",

        message:
          error.response?.data ||
          error.message,

        stack:
          error.stack
      });
    }
  }
);

// ============================================================
// AMOMESSENGER OAUTH
// ============================================================

app.get(
  "/oauth/amomessenger",
  (req, res) => {
    if (
      !AMOMESSENGER_CLIENT_ID
    ) {
      return res.status(500).send(
        "AMOMESSENGER_CLIENT_ID не задан"
      );
    }

    const url =
      "https://id.amo.tm/oauth2/authorize?" +
      `client_id=${encodeURIComponent(
        AMOMESSENGER_CLIENT_ID
      )}` +
      `&redirect_uri=${encodeURIComponent(
        AMOMESSENGER_REDIRECT_URI
      )}` +
      `&response_type=code`;

    console.log(
      "amoMessenger OAuth URL:",
      url
    );

    res.redirect(url);
  }
);

// ============================================================
// AMOMESSENGER OAUTH CALLBACK
// ============================================================

app.get(
  "/oauth/amomessenger/callback",
  async (req, res) => {
    const code =
      req.query.code;

    if (!code) {
      return res.status(400).send(`
        <h2>Ошибка OAuth</h2>
        <p>Код авторизации не получен.</p>
      `);
    }

    console.log("");
    console.log(
      "=========================================="
    );
    console.log(
      "OAUTH AMOMESSENGER"
    );
    console.log(
      "Обмениваем authorization code на token"
    );
    console.log(
      "=========================================="
    );

    try {
      const response =
        await axios.post(
          "https://id.amo.tm/oauth2/access_token",
          {
            grant_type:
              "authorization_code",

            client_id:
              AMOMESSENGER_CLIENT_ID,

            client_secret:
              AMOMESSENGER_CLIENT_SECRET,

            redirect_uri:
              AMOMESSENGER_REDIRECT_URI,

            code
          },
          {
            headers: {
              "Content-Type":
                "application/json"
            },
            timeout: 30000
          }
        );

      console.log(
        "OAuth HTTP:",
        response.status
      );

     amomessengerAccessToken =
  response.data.access_token;

amomessengerRefreshToken =
  response.data.refresh_token;

// Сохраняем новые токены постоянно,
// чтобы они не потерялись после перезапуска Render.
await saveAmoMessengerTokensToRedis();

console.log(
  "amoMessenger токены успешно получены и сохранены в Redis."
);

      res.send(`
        <!DOCTYPE html>
        <html lang="ru">
        <head>
          <meta charset="UTF-8">
          <title>amoMessenger OAuth</title>
        </head>

        <body style="font-family:Arial;padding:40px;">

          <h2>
            Авторизация amoMessenger успешно выполнена
          </h2>

          <p>
            Access Token получен:
            <b>ДА</b>
          </p>

          <p>
            Refresh Token получен:
            <b>ДА</b>
          </p>

          <p>
            Теперь можно закрыть это окно
            и снова запустить бота.
          </p>

        </body>
        </html>
      `);
    } catch (error) {
      console.error(
        "OAuth amoMessenger ERROR:",
        error.response
          ? error.response.data
          : error.message
      );

      res.status(500).json({
        status: "Ошибка OAuth",
        message:
          error.response?.data ||
          error.message
      });
    }
  }
);

// ============================================================
// AMOMESSENGER STATUS
// ============================================================

app.get(
  "/oauth/amomessenger/status",
  (req, res) => {
    res.json({
      status:
        amomessengerAccessToken
          ? "OK"
          : "Токен не найден",

      access_token:
        amomessengerAccessToken
          ? "ДА"
          : "НЕТ",

      refresh_token:
        amomessengerRefreshToken
          ? "ДА"
          : "НЕТ"
    });
  }
);
// ============================================================
// СЦЕНАРИЙ "ВНЕСТИ ПРАВКИ"
// ============================================================

async function loadCorrectionTasks() {
  return loadAllTasksPaginated(
    {
      "filter[task_type][0]": CORRECTION_TASK_TYPE_ID,
      "filter[is_completed]": 0
    },
    {
      verbose: false,
      errorLabel: "correction"
    }
  );
}

async function findCorrectionTasks(engineerName) {
  const tasks =
    await loadCorrectionTasks();

  const measurements = [];

  for (const task of tasks) {
    if (
      !task.entity_id ||
      task.entity_type !== "leads" ||
      Number(task.task_type_id) !==
        Number(CORRECTION_TASK_TYPE_ID) ||
      task.is_completed !== false
    ) {
      continue;
    }

    const lead =
      await getLead(task.entity_id);

    if (
      !lead ||
      !leadBelongsToEngineer(
        lead,
        engineerName
      )
    ) {
      continue;
    }

    let contactName = "";
    let contactPhones = [];

    const mainContactId =
      getMainContactId(lead);

    if (mainContactId) {
      const contact =
        await getContact(mainContactId);

      if (contact) {
        contactName =
          contact.name || "";

        contactPhones =
          getContactPhones(contact);
      }
    }

    measurements.push({
      task_id: Number(task.id),

      lead_id:
        Number(task.entity_id),

      lead_link:
        `https://${AMOCRM_SUBDOMAIN}.amocrm.ru/leads/detail/${task.entity_id}`,
      remeasure: hasRemeasureTag(lead),

      measure_date:
        formatDateFieldValue(
          lead,
          MEASURE_DATE_FIELD_ID
        ),

      address:
        getFieldValueJoined(
          lead,
          ADDRESS_FIELD_ID
        ),

      manager_name:
        await getUserName(
          lead.responsible_user_id
        ),

      budget:
        lead.price !== undefined &&
        lead.price !== null
          ? String(lead.price)
          : "",

      product:
        getFieldValueJoined(
          lead,
          PRODUCT_FIELD_ID
        ),

      contact_name:
        contactName,

      contact_phones:
        contactPhones.join(", "),

      contract_number:
        getFieldValueJoined(
          lead,
          CONTRACT_NUMBER_FIELD_ID
        ),

      bot_not_accepted:
        getFieldValueJoined(
          lead,
          BOT_NOT_ACCEPTED_FIELD_ID
        )
    });
  }

  return {
    measurements
  };
}

function formatCorrectionLine(
  item,
  index
) {
  return (
    `${index + 1}. ` +
    remeasureLinePrefix(item) +
    `Дата замера: ${mdValue(item.measure_date)}; ` +
    `Адрес замера: ${monoAddress(item.address)}; ` +
    `Ответственный менеджер: ${mdValue(item.manager_name)}; ` +
    `Бюджет: ${mdValue(item.budget)}; ` +
    `Продукт: ${mdValue(item.product)}; ` +
    `Имя клиента: ${mdValue(item.contact_name)}; ` +
    `№ телефона клиента: ${mdValue(item.contact_phones)}; ` +
    `№ договора: ${mdValue(item.contract_number)}; ` +
    `[Бот] Не принято: ${mdValue(item.bot_not_accepted)}; ` +
    `Ссылка на сделку: ${item.lead_link}\n\n`
  );
}

function formatCorrectionDetail(item) {
  return (
    remeasureCardPrefix(item) +
    `${mdField("Дата замера", item.measure_date)}\n` +
    `${mdMonoField("Адрес замера", item.address)}\n` +
    `${mdField("Ответственный менеджер", item.manager_name)}\n` +
    `${mdField("Бюджет", item.budget)}\n` +
    `${mdField("Продукт", item.product)}\n` +
    `${mdField("Имя клиента", item.contact_name)}\n` +
    `${mdField("№ телефона клиента", item.contact_phones)}\n` +
    `${mdField("№ договора", item.contract_number)}\n` +
    `${mdField("[Бот] Не принято", item.bot_not_accepted)}\n` +
    `${mdLink("Ссылка на сделку", item.lead_link)}`
  );
}

function buildCorrectionActionButtons() {
  return [
    "Замерный лист",
    "Фотоотчет",
    "Видеоотчет",
    "Договор",
    "Правки внесены"
  ];
}
// ------------------------------------------------------------
// СЦЕНАРИЙ "ВНЕСТИ ПРАВКИ": ЗАГРУЗКА ФАЙЛОВ ПО ТИПАМ
// ------------------------------------------------------------

const CORRECTION_UPLOAD_TYPES = {
  "Замерный лист": {
    folderKey: "measureSheetPath",
    prefix: "Замерный лист",
    promptText: "Загрузите замерный лист",
    allowedKinds: ["photo", "document"],
    defaultExtension: "jpg"
  },
  "Фотоотчет": {
    folderKey: "photoPath",
    prefix: "Фотоотчет",
    promptText: "Загрузите фотоотчет",
    allowedKinds: ["photo"],
    defaultExtension: "jpg"
  },
  "Видеоотчет": {
    folderKey: "videoPath",
    prefix: "Видео",
    promptText: "Загрузите видео",
    allowedKinds: ["video"],
    defaultExtension: "mp4"
  },
  "Договор": {
    folderKey: "contractPath",
    prefix: "Договор",
    promptText: "Загрузите фото договора",
    allowedKinds: ["photo", "document"],
    defaultExtension: "jpg"
  }
};

async function startCorrectionUpload(
  send,
  finish,
  userKey,
  correction,
  buttonText
) {
  const config = CORRECTION_UPLOAD_TYPES[buttonText];

  if (!config) {
    await send("⚠️ Неизвестный тип правки. Попробуйте ещё раз.");
    return;
  }

  try {
    const leadId = correction.lead_id;

    const folders = buildLeadYandexFolderPaths(leadId);

    const folderPath = folders[config.folderKey];

    await send("⏳ Проверяю папку на яндекс диске...");

    await ensureSingleLeadFolder(folders.reportsPath, folderPath);

    const dateText = todayMoscowDateText();

    const nextFileNumber = await ydGetNextDocumentFileNumber(
      folderPath,
      config.prefix,
      dateText
    );

    userPendingCorrectionUpload[userKey] = {
      lead_id: leadId,
      contract_number: correction.contract_number,
      task_id: correction.task_id,
      button_text: buttonText,
      folder_path: folderPath,
      prefix: config.prefix,
      date_text: dateText,
      next_file_number: nextFileNumber,
      has_uploaded_file: false,
      prompt_text: config.promptText,
      allowed_kinds: config.allowedKinds || ["photo", "video", "document"],
      default_extension: config.defaultExtension || "jpg",
      notice_uploaded_count: 0,
      notice_mismatch_note: "",
      notice_uploaded_paths: []
    };

    await send(config.promptText);
  } catch (error) {
    console.error(
      "Ошибка подготовки папки на Яндекс.Диске (Внести правки):",
      error.message
    );

    await send(
      "❌ Не удалось подготовить папку на Яндекс.Диске. " +
        "Подробности есть в логах Render."
    );

    await finish();
  }
}
async function searchAndPresentCorrections(
  send,
  userKey,
  engineerName
) {
  const result =
    await findCorrectionTasks(
      engineerName
    );

  userCorrectionList[userKey] =
    result.measurements;

  if (
    result.measurements.length === 0
  ) {
    await send(
      "Задач на внесение правок не найдено"
    );

    await send(MAIN_MENU_TEXT, MAIN_MENU_BUTTONS);

    return true;
  }

  let message =
    "📋 Найдены задачи на внесение правок:\n\n";

  result.measurements.forEach(
    (item, index) => {
      message +=
        formatCorrectionLine(
          item,
          index
        );
    }
  );

  const buttons =
    result.measurements.map(
      (item) =>
        item.contract_number ||
        `Задача ${item.task_id}`
    );

  await send(
    message,
    buttons,
    { markdown: true }
  );

  return false;
}
// ============================================================
// ПОИСК ЗАМЕРОВ + ОТПРАВКА СПИСКА ПОЛЬЗОВАТЕЛЮ
// ============================================================

function formatMeasurementLine(item, index) {
  const mapsLink = yandexMapsLink(item.address);

  return (
    `${index + 1}. ` +
    remeasureLinePrefix(item) +
    `№ договора: ${mdValue(item.contract_number)}; ` +
    `Дата замера: ${mdValue(item.measure_date)}; ` +
    `Время замера: ${mdValue(item.measure_time)}; ` +
    `Адрес замера: ${monoAddress(item.address)}; ` +
    (mapsLink ? `[📍 Перейти на яндекс карты](${mapsLink}); ` : "") +
    `Продукт: ${mdValue(item.product)}; ` +
    `Имя контакта: ${mdValue(item.contact_name)}; ` +
    `№ телефона (-ов) контакта: ${mdValue(item.contact_phones)}; ` +
    `Ссылка на сделку: ${item.lead_link}\n\n`
  );
}

async function searchAndPresentMeasurements(send, engineerName) {
  return runMeasurementSearchAndPresent(send, {
    searchFn: () => findMeasurementTasks(engineerName),
    emptyMessage: "📋 Замеров для подтверждения не найдено.",
    formatLine: formatMeasurementLine,
    errorLogLabel: "",
    listHeader: "Найдены задачи на подтверждение замера"
  });
}

// ============================================================
// ОБРАБОТКА ТЕКСТА/КНОПКИ ОТ ПОЛЬЗОВАТЕЛЯ
// ============================================================

// Зависимости сценария «Проверить проект» (projectCheck.js).
const projectCheckContext = {
  AMOCRM_SUBDOMAIN,
  FIELD: {
    MEASURE_DATE: MEASURE_DATE_FIELD_ID,
    ADDRESS: ADDRESS_FIELD_ID,
    DISCOUNT: DISCOUNT_FIELD_ID,
    PRODUCT: PRODUCT_FIELD_ID,
    CONTRACT_NUMBER: CONTRACT_NUMBER_FIELD_ID
  },
  getLead,
  getContact,
  getMainContactId,
  getContactPhones,
  getFieldValueJoined,
  formatDateFieldValue,
  getUserName,
  leadBelongsToEngineer,
  loadAllTasksPaginated,
  senseiCompleteTask,
  addLeadNote,
  updateLeadCustomFields,
  waitForTaskOfType,
  sanitizeForMarkdown,
  showMainMenu: (send) => send(MAIN_MENU_TEXT, MAIN_MENU_BUTTONS)
};

// ------------------------------------------------------------
// ОТПРАВКА ЗАМЕРА НА САЙТ (POST JSON) → ссылка на замер
// ------------------------------------------------------------
// Включается только в тестовом экземпляре (задан BOT_INSTANCE_PREFIX) либо если
// явно задан MEASUREMENT_IMPORT_URL — чтобы боевой бот не отправлял данные на сайт.
const MEASUREMENT_IMPORT_URL =
  process.env.MEASUREMENT_IMPORT_URL ||
  (INSTANCE_PREFIX ? measureImport.DEFAULT_URL : "");

// Возвращает ссылку на замер либо "" (отправка выключена или не удалась — сценарий идёт дальше).
// Паспорт замера по сделке: ссылка с сайта и id примечания (в памяти процесса).

// Паспорт замера из примечаний сделки ("Ссылка на замер: <url>"): запасной вариант, если
// бот перезапускался и ссылка из памяти пропала. Берём самое новое подходящее примечание.
async function findPassportInNotes(leadId) {
  const response = await amoCrmGet(
    `https://${AMOCRM_SUBDOMAIN}.amocrm.ru/api/v4/leads/${leadId}/notes`,
    { limit: 250, "filter[note_type]": "common" }
  );

  if (response.status === 204) {
    return null;
  }

  if (response.status !== 200 || !response.data || !response.data._embedded) {
    throw new Error(`amoCRM notes HTTP ${response.status}`);
  }

  let best = null;

  for (const note of response.data._embedded.notes || []) {
    const text = note && note.params && typeof note.params.text === "string" ? note.params.text : "";
    const match = text.match(/^\s*(?:Ссылка на электронный паспорт объекта|Ссылка на замер):\s*(https?:\/\/\S+)/);

    if (match && (!best || Number(note.id) > Number(best.noteId))) {
      best = { url: match[1], noteId: note.id };
    }
  }

  return best;
}

// Проверка на сайте после "Отчет загружен 2.0" включается, когда задан MEASUREMENT_FINISH_URL.
const MEASUREMENT_FINISH_URL = process.env.MEASUREMENT_FINISH_URL || "";

// Логин инженера на сайте = e-mail пользователя amoCRM с таким именем.
let amoCrmUsersByNameCache = null;

async function getEngineerLogin(engineerName) {
  const wanted = String(engineerName || "").trim().toLowerCase();

  if (!wanted) {
    return "";
  }

  if (!amoCrmUsersByNameCache) {
    const response = await amoCrmGet(
      `https://${AMOCRM_SUBDOMAIN}.amocrm.ru/api/v4/users`,
      { limit: 250 }
    );

    if (response.status !== 200 || !response.data || !response.data._embedded) {
      throw new Error(`amoCRM users HTTP ${response.status}`);
    }

    amoCrmUsersByNameCache = {};

    for (const user of response.data._embedded.users || []) {
      if (user && user.name && user.email) {
        amoCrmUsersByNameCache[String(user.name).trim().toLowerCase()] = String(user.email).trim();
      }
    }
  }

  return amoCrmUsersByNameCache[wanted] || "";
}

// "Отчет загружен 2.0": спрашивает сайт, загрузил ли инженер замерный лист 2.0,
// и если ответ ок — закрывает задачу "Загруз. отчет(и)" с результатом "Отчет загружен".
// onFail(текст) вызывается при любом отказе (кнопки показывает вызывающий код).
// Возвращает true, если задача закрыта.
// viaBot — что инженер уже загрузил через бота ({ photo, video, measureSheet }): такие файлы
// сайт не видит, поэтому отсутствие фото/видео на сайте тогда не считается ошибкой, а в полях
// сделки остаются ссылки на Яндекс.Диск.
async function completeReportV2({ send, leadId, reportTaskId, engineerName, onFail, viaBot = {} }) {
  if (MEASUREMENT_FINISH_URL) {
    let passport = passportService.store[leadId];

    if (!passport || !passport.url) {
      try {
        passport = await findPassportInNotes(leadId);

        if (passport) {
          passportService.store[leadId] = passport;
        }
      } catch (error) {
        console.error("[Замер → сайт] не удалось найти ссылку в примечаниях:", error.message);
      }
    }

    if (!passport || !passport.url) {
      await onFail(
        "❌ Не нашёл ссылку на паспорт замера по этой сделке (бот мог перезапускаться). " +
          "Загрузите отчёт обычным способом или вернитесь к замерам."
      );

      return false;
    }

    let employeeLogin = "";

    try {
      employeeLogin = await getEngineerLogin(engineerName);
    } catch (error) {
      console.error("[Замер → сайт] не удалось получить логин инженера:", error.message);
    }

    if (!employeeLogin) {
      await onFail(
        "❌ Не нашёл логин инженера «" + engineerName + "» в amoCRM. Обратитесь к администратору."
      );

      return false;
    }

    const check = await measureImport.checkMeasurementDone({
      http: axios,
      url: MEASUREMENT_FINISH_URL,
      token: process.env.MEASUREMENT_IMPORT_TOKEN || "",
      passportUrl: passport.url,
      employeeLogin
    });

    const mediaMissing = !check.ok && check.error === "missing_measurement_media";
    const mediaViaBot = Boolean(viaBot.photo || viaBot.video);

    if (!check.ok && !(mediaMissing && mediaViaBot)) {
      if (mediaMissing) {
        // Нет фото/видео на сайте: предлагаем загрузить через бота или в замерник 2.0.
        await onFail(
          `❌ ${check.message || "Не загружены фото/видео с замера."}\n` +
            "Загрузите фото и видео через бота (кнопка «Перейти к загрузке отчета») " +
            "или в замерник 2.0 и затем нажмите «Отчет загружен 2.0».\n" +
            `Ссылка на паспорт: ${passport.url}`
        );
      } else {
        await onFail(`❌ ${check.message}\nСсылка на паспорт: ${passport.url}`);
      }

      return false;
    }

    if (check.ok && check.message) {
      await send(`✅ ${check.message}`);
    }

    // Файлы загружены в замерник 2.0 — в полях сделки ссылка на паспорт; то, что загружено
    // через бота, остаётся со ссылкой на Яндекс.Диск.
    const passportFields = {};

    if (!viaBot.measureSheet) {
      passportFields[MEASURE_SHEET_LINK_FIELD_ID] = passport.url;
    }

    if (!viaBot.photo) {
      passportFields[PHOTO_LINK_FIELD_ID] = passport.url;
    }

    if (Object.keys(passportFields).length > 0) {
      try {
        await updateLeadCustomFields(leadId, passportFields);
      } catch (error) {
        console.error("[Замер → сайт] не удалось записать ссылку на паспорт в поля сделки:", error.message);
      }
    }

    // Закрепляем примечание со ссылкой — только теперь.
    try {
      if (passport.noteId) {
        await pinLeadNote(passport.noteId);
      } else {
        await addLeadNote(leadId, `Ссылка на электронный паспорт объекта: ${passport.url}`);
      }
    } catch (error) {
      console.error("[Замер → сайт] не удалось закрепить примечание со ссылкой:", error.message);
    }
  }

  try {
    await senseiCompleteTask(leadId, reportTaskId, "Отчет загружен");
  } catch (error) {
    console.error(
      "Ошибка завершения задачи (Загруз. отчет(и), Отчет загружен 2.0):",
      error.message
    );

    await onFail(
      "❌ Не удалось завершить задачу в Sensei. Подробности есть в логах. " +
        "Попробуйте ещё раз или обратитесь к администратору."
    );

    return false;
  }

  await send(
    "Задача в amoCRM закрыта с результатом \"Отчет загружен\".\n" +
      `Ссылка на сделку: https://${AMOCRM_SUBDOMAIN}.amocrm.ru/leads/detail/${leadId}`
  );

  return true;
}

// Электронный паспорт объекта (логика — в passportService.js, проверяется тестом):
// создаётся при «Замер подтвержден»; при «Замер состоялся» берётся уже созданный.
const passportService = createPassportService({
  isEnabled: () => Boolean(MEASUREMENT_IMPORT_URL),
  findPassportInNotes,
  importMeasurement: (leadId) =>
    measureImport.importMeasurement({
      ctx: {
        FIELD: {
          CONTRACT_NUMBER: CONTRACT_NUMBER_FIELD_ID,
          ADDRESS: ADDRESS_FIELD_ID,
          ENGINEER: ENGINEER_FIELD_ID,
          CONTACT_EMAIL: CONTACT_EMAIL_FIELD_ID
        },
        getLead,
        getContact,
        getMainContactId,
        getContactPhones,
        getFieldValueJoined,
        getUserName
      },
      leadId,
      http: axios,
      url: MEASUREMENT_IMPORT_URL,
      token: process.env.MEASUREMENT_IMPORT_TOKEN || ""
    }),
  addNote: addLeadNote,
  describeSiteError: measureImport.describeSiteError,
  logError: (...args) => console.error(...args)
});

const sendMeasurementToSite = passportService.ensure;

async function processUserMessage({
  text,
  userKey,
  userName,
  send,
  sendImage,
  finish,
  imageUrls
}) {
  const trimmedText = normalizeMenuText(text);

  const currentEngineerName =
    String(
      userName ||
      userEngineerName[userKey] ||
      ""
    ).trim();

  if (currentEngineerName) {
    userEngineerName[userKey] =
      currentEngineerName;
  }

  // ------------------------------------------------------
  // СТАРТ / ПЕРЕЗАПУСК АЛГОРИТМА
  // ------------------------------------------------------
 
  if (isStartCommand(trimmedText)) {
    console.log(
      "=========================================="
    );

    console.log(
      "ПОЛЬЗОВАТЕЛЬ ЗАПУСТИЛ/ПЕРЕЗАПУСТИЛ АЛГОРИТМ:",
      trimmedText
    );

    console.log(
      "=========================================="
    );

    resetUserState(userKey);

    await send(MAIN_MENU_TEXT, MAIN_MENU_BUTTONS);

      return;
  }

  // ------------------------------------------------------
  // ЗАЩИТА: ЕСЛИ БОТ ПРЕДЛОЖИЛ КНОПКИ, ПРИНИМАЕМ ТОЛЬКО ИХ ТЕКСТ
  // ------------------------------------------------------
  // Если последним сообщением бота были кнопки, а пользователь прислал
  // что-то другое (не одну из этих кнопок и не файл/фото — для шагов,
  // где ожидаются файлы) — сценарий не должен двигаться дальше. Бот
  // предупреждает и повторяет своё последнее сообщение с кнопками.
  // Исключение — шаги, где кроме кнопки разрешён и свободный текстовый
  // ввод (правка бюджета — число, правка e-mail — адрес почты).

  const lastBotMessageForGuard = userLastBotMessage[userKey];

  const allowsFreeTextBesideButtons =
    !!userPendingBudgetEdit[userKey] ||
    !!userPendingEmailEdit[userKey] ||
    !!userPendingConfirmComment[userKey] ||
    invoiceFlow.isActive(userKey);

  if (
    lastBotMessageForGuard &&
    Array.isArray(lastBotMessageForGuard.buttons) &&
    lastBotMessageForGuard.buttons.length > 0 &&
    !allowsFreeTextBesideButtons &&
    !(imageUrls && imageUrls.length > 0) &&
    trimmedText &&
    !lastBotMessageForGuard.buttons.some((button) => normalizeMenuText(button) === trimmedText)
  ) {
    await send(
      "⚠️ Пожалуйста, выберите один из предложенных вариантов ниже:"
    );

    await send(
      lastBotMessageForGuard.text,
      lastBotMessageForGuard.buttons,
      lastBotMessageForGuard.options || undefined
    );

    return;
  }

  // ------------------------------------------------------
  // СОЗДАТЬ СЧЕТ (PayKeeper)
  // ------------------------------------------------------

  if (trimmedText === invoiceFlow.BUTTON_TEXT) {
    resetUserState(userKey);
    await invoiceFlow.start(userKey, send);
    return;
  }

  // ------------------------------------------------------
  // ПРОВЕРИТЬ ПРОЕКТ (задачи «Контроль пр-ка»)
  // ------------------------------------------------------

  if (trimmedText === projectCheck.BUTTON_TEXT) {
    resetUserState(userKey);
    await projectCheck.start({
      ctx: projectCheckContext,
      userKey,
      engineerName: currentEngineerName,
      send
    });
    return;
  }

  if (
    await projectCheck.handle({
      ctx: projectCheckContext,
      userKey,
      text: trimmedText,
      send
    })
  ) {
    return;
  }

  // ------------------------------------------------------
  // ОТПРАВИТЬ ПРОЕКТ (задачи «Отправить проект»)
  // ------------------------------------------------------

  if (trimmedText === sendProject.BUTTON_TEXT) {
    resetUserState(userKey);
    await sendProject.start({
      ctx: projectCheckContext,
      userKey,
      engineerName: currentEngineerName,
      send
    });
    return;
  }

  if (
    await sendProject.handle({
      ctx: projectCheckContext,
      userKey,
      text: trimmedText,
      send
    })
  ) {
    return;
  }

  // ------------------------------------------------------
  // СОГЛАСОВАТЬ ПРОЕКТ (задачи «Согласуй проект»)
  // ------------------------------------------------------

  if (trimmedText === approveProject.BUTTON_TEXT) {
    resetUserState(userKey);
    await approveProject.start({
      ctx: projectCheckContext,
      userKey,
      engineerName: currentEngineerName,
      send
    });
    return;
  }

  if (
    await approveProject.handle({
      ctx: projectCheckContext,
      userKey,
      text: trimmedText,
      send
    })
  ) {
    return;
  }

  if (
    await invoiceFlow.handle({
      userKey,
      text: trimmedText,
      send,
      sendImage,
      onExit: () => send(MAIN_MENU_TEXT, MAIN_MENU_BUTTONS)
    })
  ) {
    return;
  }

  // ------------------------------------------------------
  // ОЖИДАЕМ КОММЕНТАРИЙ (после "Перенос замера" / "Отказ")
  // ------------------------------------------------------
 
  const pendingComment = userPendingComment[userKey];

  if (pendingComment) {
    const comment = trimmedText;

    console.log(
      "=========================================="
    );

    console.log(
      "ПОЛУЧЕН КОММЕНТАРИЙ:",
      pendingComment.displayResult,
      comment
    );

    console.log(
      "=========================================="
    );

        if (!comment) {
      const promptLabel =
        pendingComment.promptText || "Укажите комментарий";

      await send(
        `Комментарий не может быть пустым. ${promptLabel}`
      );

      return;
    }

    try {
      
      await senseiCompleteTask(
        pendingComment.lead_id,
        pendingComment.task_id,
        pendingComment.resultCaption
      );

      try {
        await addLeadNote(
          pendingComment.lead_id,
          comment,
          { pin: false }
        );
      } catch (noteError) {
        console.error(
          "Не удалось добавить комментарий к сделке:",
          noteError.message
        );
      }

      await send(
        `Текущая задача amoCRM закрыта с результатом ` +
          `"${pendingComment.displayResult}".`
      );
    } catch (error) {
      console.error(
        "Ошибка завершения задачи через Sensei:",
        error.message
      );

      await send(
        "❌ Не удалось завершить задачу в Sensei. " +
          "Подробности есть в логах Render. Попробуйте ещё раз " +
          "или обратитесь к администратору."
      );
    }

    delete userPendingComment[userKey];
    delete userSelectedMeasurement[userKey];

    // Возвращаемся к шагу поиска: для сценария "Подтвердить замер"

    const shouldFinish =
      pendingComment.afterSearchMode === "conduct"
        ? await searchAndPresentConductMeasurements(send, currentEngineerName)
        : await searchAndPresentMeasurements(send, currentEngineerName);

    if (shouldFinish) {
      await finish();
    }

    return;
  }

  // ------------------------------------------------------
  // ОЖИДАЕМ КОММЕНТАРИЙ (после "Думает (свяжусь сам)" /
  // "Думает/отказ (передать менеджеру)")
  // ------------------------------------------------------

  // ------------------------------------------------------
  // ВЫБОР «Дополнить» / «Записать новый» (в поле комментария инженера уже есть текст)
  // ------------------------------------------------------

  const commentChoice = userCommentChoice[userKey];

  if (commentChoice) {
    if (trimmedText === "Дополнить" || trimmedText === "Записать новый") {
      userCommentMode[userKey] = { mode: trimmedText === "Дополнить" ? "append" : "replace" };
      delete userCommentChoice[userKey];

      if (commentChoice.allowSkip) {
        await send("Укажите комментарий или нажмите «Пропустить»", ["Пропустить"]);
      } else {
        await send("Укажите комментарий");
      }

      return;
    }

    if (!(commentChoice.allowSkip && trimmedText === "Пропустить")) {
      await send("Нажмите «Дополнить» или «Записать новый».", commentChoice.buttons);

      return;
    }
  }

  const pendingResultNote = userPendingResultNote[userKey];

  if (pendingResultNote) {
    if (!trimmedText) {
      await send("Комментарий не может быть пустым. Укажите комментарий");

      return;
    }

    try {
      await appendEngineerComment(pendingResultNote.lead_id, trimmedText, (userCommentMode[userKey] || {}).mode);
      await addLeadNote(pendingResultNote.lead_id, trimmedText, { pin: false });
    } catch (noteError) {
      console.error(
        "Не удалось добавить комментарий к сделке (результат замера):",
        noteError.message
      );

      await send("❌ Не удалось сохранить комментарий в сделке. Отправьте комментарий ещё раз.");

      return;
    }

    const buttonText = pendingResultNote.buttonText;

    delete userPendingResultNote[userKey];
    userResultNoteDone[userKey] = true;

    // Продолжаем сценарий так, будто кнопка результата нажата сейчас.
    await processUserMessage({
      text: buttonText,
      userKey,
      userName,
      send,
      sendImage,
      finish,
      imageUrls
    });

    delete userResultNoteDone[userKey];

    return;
  }

  // ------------------------------------------------------
  // ОЖИДАЕМ КОММЕНТАРИЙ (после "Замер подтвержден"; можно пропустить)
  // ------------------------------------------------------

  const pendingConfirmComment = userPendingConfirmComment[userKey];

  if (pendingConfirmComment) {
    if (!trimmedText) {
      await send("Укажите комментарий или нажмите «Пропустить»", ["Пропустить"]);

      return;
    }

    if (trimmedText !== "Пропустить") {
      try {
        await appendEngineerComment(pendingConfirmComment.lead_id, trimmedText, (userCommentMode[userKey] || {}).mode);
      } catch (fieldError) {
        console.error(
          "Не удалось записать комментарий в поле «Комментарий инженера»:",
          fieldError.message
        );

        await send(
          "❌ Не удалось сохранить комментарий в сделке. Отправьте комментарий ещё раз или нажмите «Пропустить».",
          ["Пропустить"]
        );

        return;
      }

      try {
        await addLeadNote(pendingConfirmComment.lead_id, trimmedText, { pin: false });
      } catch (noteError) {
        console.error(
          "Не удалось добавить комментарий к сделке (подтверждение замера):",
          noteError.message
        );
      }
    }

    const buttonText = pendingConfirmComment.buttonText;

    delete userPendingConfirmComment[userKey];
    delete userCommentChoice[userKey];
    userConfirmCommentDone[userKey] = true;
    // Вопрос с кнопкой «Пропустить» больше не ждёт ответа: иначе защита «отвечать только кнопкой»
    // остановит повторную обработку кнопки подтверждения.
    delete userLastBotMessage[userKey];

    // Продолжаем сценарий так, будто кнопка подтверждения нажата сейчас.
    await processUserMessage({
      text: buttonText,
      userKey,
      userName,
      send,
      sendImage,
      finish,
      imageUrls
    });

    delete userConfirmCommentDone[userKey];

    return;
  }

  const pendingThinkingComment = userPendingThinkingComment[userKey];

  if (pendingThinkingComment) {
    const comment = trimmedText;

    if (!comment) {
      await send(
        "Комментарий не может быть пустым. Укажите комментарий"
      );

      return;
    }

    try {
      await appendEngineerComment(pendingThinkingComment.lead_id, comment, (userCommentMode[userKey] || {}).mode);
    } catch (fieldError) {
      console.error("Не удалось записать комментарий в поле «Комментарий инженера»:", fieldError.message);

      await send("❌ Не удалось сохранить комментарий в сделке. Отправьте комментарий ещё раз.");

      return;
    }

    try {
      await senseiCompleteTask(
        pendingThinkingComment.lead_id,
        pendingThinkingComment.result_task_id,
        pendingThinkingComment.resultLabel
      );
    } catch (error) {
      console.error(
        "Ошибка завершения задачи (" + pendingThinkingComment.resultLabel + "):",
        error.message
      );

      await send(
        "❌ Не удалось завершить задачу в Sensei. " +
          "Подробности есть в логах Render. Попробуйте ещё раз " +
          "или обратитесь к администратору."
      );

      await finish();

      return;
    }

    try {
      await addLeadNote(
        pendingThinkingComment.lead_id,
        comment,
        { pin: false }
      );
    } catch (noteError) {
      console.error(
        "Не удалось добавить комментарий к сделке:",
        noteError.message
      );
    }

    await send(
      `Текущая задача amoCRM закрыта с результатом "${pendingThinkingComment.resultLabel}".`
    );

    const thinkingLeadId = pendingThinkingComment.lead_id;
    const thinkingContractNumber = pendingThinkingComment.contract_number;

    delete userPendingThinkingComment[userKey];

    await offerReportStart(
      send,
      finish,
      userKey,
      thinkingLeadId,
      thinkingContractNumber
    );

    return;
  }

  // ------------------------------------------------------
  // ОЖИДАЕМ ФОТО ДОГОВОРА (после кнопки "Заключен договор")
  // ------------------------------------------------------

  const pendingPhoto = userPendingPhotoUpload[userKey];

  if (pendingPhoto) {
    // Кнопка "Готово" — пользователь закончил загрузку фото.

    if (trimmedText === "Готово") {
      if (!pendingPhoto.has_uploaded_photo) {
        await send(
          "Пока не получено ни одного фото договора. " +
            "Загрузите хотя бы одно фото, прежде чем нажать «Готово»."
        );

        return;
      }

      await send("✅ Фото сохранены. Спасибо!");

      const finishedLeadId = pendingPhoto.lead_id;
      const finishedContractNumber = pendingPhoto.contract_number;

      delete userPendingPhotoUpload[userKey];

      await offerReportStart(
        send,
        finish,
        userKey,
        finishedLeadId,
        finishedContractNumber
      );

      return;
    }

   if (
  imageUrls &&
  imageUrls.length > 0
) {
  // --------------------------------------------------------
  // ПРОВЕРКА ТИПА ФАЙЛА: на этом шаге принимаются только фото
  // --------------------------------------------------------

  const { validFiles, invalidFiles } = classifyAndFilterFiles(
    imageUrls,
    ["photo"]
  );

  if (validFiles.length === 0) {
    await send(
      buildKindMismatchNote(invalidFiles, ["photo"]) ||
        "⚠️ Загрузите фото договора."
    );

    return;
  }

  // --------------------------------------------------------
  // СТАВИМ ЗАГРУЗКУ В ОЧЕРЕДЬ
  // --------------------------------------------------------

  const previousQueue =
    userPhotoUploadQueue[userKey] ||
    Promise.resolve();

  const currentQueue =
    previousQueue
      .catch(() => {
        // Не даём ошибке предыдущей загрузки
        // остановить очередь.
      })
      .then(async () => {
        // ВАЖНО:
        // Получаем актуальное состояние внутри очереди,
        // а не используем pendingPhoto, полученный до ожидания.
        const currentPendingPhoto =
          userPendingPhotoUpload[
            userKey
          ];

        if (
          !currentPendingPhoto
        ) {
          return;
        }

        // Отменяем уже запланированную отбивку — если она успела бы
        // сработать раньше, чем этот (следующий подряд) пакет файлов
        // закончит загружаться (загрузка теперь ждёт реального
        // завершения на Яндекс.Диске и может занимать больше 1.8 сек),
        // пользователю пришло бы несколько сообщений вместо одного.
        cancelScheduledUploadNotice(userKey);

        await send("⏳ Файл(ы) получены, загружаю на Яндекс диск");

        let uploaded = 0;

        for (
          const file of validFiles
        ) {
          try {
            // Берём номер непосредственно перед загрузкой.
            const currentNumber =
              currentPendingPhoto
                .next_file_number;

            const fileName =
              buildContractFileName(
                currentPendingPhoto
                  .contract_date_text,
                currentNumber,
                file.extension || "jpg"
              );

            console.log(
              "Загружаю фото договора:",
              {
                userKey,
                url: file.url,
                fileName,
                number:
                  currentNumber
              }
            );

            const uploadedPath =
              `${currentPendingPhoto.contract_path}/${fileName}`;

            await Promise.all([
              ydUploadFromUrlAndWait(uploadedPath, file.url),
              selDuplicateFileBestEffort(uploadedPath, file.url)
            ]);

            // Номер увеличиваем только после успешного запуска загрузки на Яндекс.Диск.
            currentPendingPhoto
              .next_file_number =
                currentNumber + 1;

            uploaded++;

            currentPendingPhoto.notice_uploaded_paths =
              currentPendingPhoto.notice_uploaded_paths || [];

            currentPendingPhoto.notice_uploaded_paths.push(uploadedPath);

            console.log(
              "Фото успешно отправлено на Яндекс.Диск:",
              fileName
            );
          } catch (error) {
            console.error(
              "Ошибка загрузки фото на Яндекс.Диск:",
              error.message
            );
          }
        }

        const mismatchNote = buildKindMismatchNote(invalidFiles, ["photo"]);

        if (uploaded > 0) {
          currentPendingPhoto.has_uploaded_photo = true;

          currentPendingPhoto.notice_uploaded_count =
            (currentPendingPhoto.notice_uploaded_count || 0) + uploaded;

          if (mismatchNote) {
            currentPendingPhoto.notice_mismatch_note = mismatchNote;
          }

          // Откладываем отбивку — если пользователь пришлёт ещё файлы
          // в течение короткого окна, будет отправлено только одно
          // итоговое сообщение вместо отдельного на каждый файл.
          scheduleUploadNotice(userKey, async () => {
            const latest = userPendingPhotoUpload[userKey];

            if (!latest) {
              return;
            }

            const note = latest.notice_mismatch_note || "";
            const uploadedPaths = latest.notice_uploaded_paths || [];

            latest.notice_uploaded_count = 0;
            latest.notice_mismatch_note = "";
            latest.notice_uploaded_paths = [];

            await sendUploadNotice(send, {
              contractNumber: latest.contract_number,
              fallbackId: latest.lead_id,
              mismatchNote: note,
              uploadedPaths,
              nextActionText: "Когда закончите — нажмите «Готово».",
              buttons: ["Готово"]
            });
          });
        } else if (currentPendingPhoto.has_uploaded_photo) {
           await send(
            "❌ Не удалось сохранить фото на Яндекс.Диске" +
            dealTagSuffix(
              currentPendingPhoto.contract_number,
              currentPendingPhoto.lead_id
            ) +
            ". Попробуйте ещё раз или нажмите «Готово», " +
            "чтобы закончить.",
            ["Готово"]
          );
        } else {
          await send(
            "❌ Не удалось сохранить фото на Яндекс.Диске. " +
            "Попробуйте загрузить его ещё раз."
          );
        }
      });

  userPhotoUploadQueue[
    userKey
  ] =
    currentQueue;

  try {
    await currentQueue;
  } finally {
   if (
      userPhotoUploadQueue[
        userKey
      ] === currentQueue
    ) {
      delete userPhotoUploadQueue[
        userKey
      ];
    }
  }

  return;
}

   if (pendingPhoto.has_uploaded_photo) {
      await send(
        "Загрузите фото договора и нажмите «Готово», когда закончите" +
          dealTagSuffix(pendingPhoto.contract_number, pendingPhoto.lead_id) +
          ".",
        ["Готово"]
      );
    } else {
      await send(
        "Загрузите фото договора."
      );
    }

    return;
  }

  // ------------------------------------------------------
  // ЭКРАН "ЗАГРУЗИТЕ ФОТО замера" (хаб сценария "Загрузить фотоотчет")
  // Пользователь может прислать фото (папка "Фотоотчет") или нажать
  // одну из двух кнопок.
  // ------------------------------------------------------

  const pendingReportHub = userPendingReportHub[userKey];

  if (pendingReportHub) {
    // "Отчет загружен 2.0" на экране "Загрузите фото замера".
    if (parseTaggedButton(trimmedText, "Отчет загружен 2.0") !== null) {
      const hubReturnButton = pendingReportHub.show_return_button !== false;

      const closedFromHub = await completeReportV2({
        send,
        leadId: pendingReportHub.lead_id,
        reportTaskId: pendingReportHub.report_task_id,
        engineerName: currentEngineerName,
        viaBot: { ...(userReportUploadFlags[userKey] || {}) },
        onFail: async (failText) => {
          await send(failText);
          await send(
            `Загрузите фото замера${dealTagSuffix(pendingReportHub.contract_number, pendingReportHub.lead_id)}`,
            buildReportHubButtons(pendingReportHub.lead_id, pendingReportHub.contract_number, hubReturnButton)
          );
        }
      });

      if (!closedFromHub) {
        return;
      }

      delete userPendingReportHub[userKey];
      delete userReportUploadFlags[userKey];

      // Как после обычного завершения отчёта: правка бюджета → правка e-mail → список задач.
      await startBudgetEditStep(
        send,
        userKey,
        pendingReportHub.lead_id,
        pendingReportHub.contract_number,
        "report"
      );

      return;
    }

    if (
      trimmedText === "Вернуться к списку замеров"
    ) {
      delete userPendingReportHub[userKey];
      delete userReportUploadFlags[userKey];

      await returnToReportList(send, finish, userKey, currentEngineerName);

      return;
    }

    if (
      trimmedText === "Загрузить замерн.лист" ||
      trimmedText === "Перейти к загрузке замерного листа"
    ) {
      try {
        const dateText = todayMoscowDateText();

        const nextFileNumber = await ydGetNextDocumentFileNumber(
          pendingReportHub.folders.measureSheetPath,
          "Замерный лист",
          dateText
        );

        userPendingMeasureSheetUpload[userKey] = {
          lead_id: pendingReportHub.lead_id,
          report_task_id: pendingReportHub.report_task_id,
          contract_number: pendingReportHub.contract_number,
          folders: pendingReportHub.folders,
          measure_sheet_path: pendingReportHub.folders.measureSheetPath,
          date_text: dateText,
          next_file_number: nextFileNumber,
          has_uploaded_file: false,
          notice_uploaded_count: 0,
          notice_mismatch_note: "",
          notice_uploaded_paths: []
        };

        delete userPendingReportHub[userKey];

        await send("Загрузите замерный лист");
      } catch (error) {
        console.error(
          "Ошибка подготовки папки замерного листа:",
          error.message
        );

        await send(
          "❌ Не удалось подготовить папку на Яндекс.Диске. " +
            "Подробности есть в логах Render."
        );

        await finish();
      }

      return;
    }

    if (imageUrls && imageUrls.length > 0) {
      // --------------------------------------------------------
      // ПРОВЕРКА ТИПА ФАЙЛА: на этом шаге принимаются только фото
      // --------------------------------------------------------

      const { validFiles, invalidFiles } = classifyAndFilterFiles(
        imageUrls,
        ["photo"]
      );

      if (validFiles.length === 0) {
        await send(
          buildKindMismatchNote(invalidFiles, ["photo"]) ||
            "⚠️ Загрузите фото замера.",
          buildReportHubButtons(pendingReportHub.lead_id, pendingReportHub.contract_number)
        );

        return;
      }

      // --------------------------------------------------------
      // СТАВИМ ЗАГРУЗКУ ФОТО ОТЧЕТА В ОЧЕРЕДЬ
      // --------------------------------------------------------

      const previousQueue =
        userReportPhotoUploadQueue[userKey] || Promise.resolve();

      const currentQueue = previousQueue
        .catch(() => {
          // Не даём ошибке предыдущей загрузки остановить очередь.
        })
        .then(async () => {
          const currentHub = userPendingReportHub[userKey];

          if (!currentHub) {
            return;
          }

          // См. комментарий выше (фото договора) — отменяем уже
          // запланированную отбивку, чтобы несколько подряд идущих
          // пакетов файлов не породили несколько отдельных сообщений.
          cancelScheduledUploadNotice(userKey);

          await send("⏳ Файл(ы) получены, загружаю на Яндекс диск");

          let uploaded = 0;

          for (const file of validFiles) {
            try {
              const currentNumber = currentHub.photo_next_number;

              const fileName = buildDocumentFileName(
                "Фотоотчет",
                currentHub.photo_date_text,
                currentNumber,
                file.extension || "jpg"
              );

              console.log("Загружаю фото отчета:", {
                userKey,
                url: file.url,
                fileName,
                number: currentNumber
              });

              const uploadedPath =
                `${currentHub.folders.photoPath}/${fileName}`;

              await Promise.all([
                ydUploadFromUrlAndWait(uploadedPath, file.url),
                selDuplicateFileBestEffort(uploadedPath, file.url)
              ]);

              currentHub.photo_next_number = currentNumber + 1;

              uploaded++;

              currentHub.notice_uploaded_paths =
                currentHub.notice_uploaded_paths || [];

              currentHub.notice_uploaded_paths.push(uploadedPath);

              console.log(
                "Фото отчета успешно отправлено на Яндекс.Диск:",
                fileName
              );
            } catch (error) {
              console.error(
                "Ошибка загрузки фото отчета на Яндекс.Диск:",
                error.message
              );
            }
          }

         const reportHubButtons = [
  "Загрузить замерн.лист"
];

const mismatchNote = buildKindMismatchNote(invalidFiles, ["photo"]);

if (uploaded > 0) {
  if (userReportUploadFlags[userKey]) {
    userReportUploadFlags[userKey].photo = true;
  }

  currentHub.notice_uploaded_count =
    (currentHub.notice_uploaded_count || 0) + uploaded;

  if (mismatchNote) {
    currentHub.notice_mismatch_note = mismatchNote;
  }

  // Откладываем отбивку, чтобы на несколько одновременно
  // присланных файлов пришло только одно итоговое сообщение.
  scheduleUploadNotice(userKey, async () => {
    const latestHub = userPendingReportHub[userKey];

    if (!latestHub) {
      return;
    }

    const note = latestHub.notice_mismatch_note || "";
    const uploadedPaths = latestHub.notice_uploaded_paths || [];

    latestHub.notice_uploaded_count = 0;
    latestHub.notice_mismatch_note = "";
    latestHub.notice_uploaded_paths = [];

    await sendUploadNotice(send, {
      contractNumber: latestHub.contract_number,
      fallbackId: latestHub.lead_id,
      mismatchNote: note,
      uploadedPaths,
      nextActionText: "Когда закончите — нажмите «Загрузить замерн.лист».",
      buttons: reportHubButtons
    });
  });
} else {
            await send(
              "❌ Не удалось сохранить фото на Яндекс.Диске" +
                dealTagSuffix(currentHub.contract_number, currentHub.lead_id) +
                ". Загрузите файл(ы) повторно или перейдите к загрузке замерного листа.",
              ["Перейти к загрузке замерного листа", "Вернуться к списку замеров"]
            );
          }
        });

      userReportPhotoUploadQueue[userKey] = currentQueue;

      try {
        await currentQueue;
      } finally {
        if (userReportPhotoUploadQueue[userKey] === currentQueue) {
          delete userReportPhotoUploadQueue[userKey];
        }
      }

      return;
    }

    // Другой текст на этом экране — напоминаем про доступные кнопки.
    await send(
      "Загрузите фото замера.",
      buildReportHubButtons(pendingReportHub.lead_id, pendingReportHub.contract_number)
    );

return;
  }

  // ------------------------------------------------------
  // ОЖИДАЕМ ФАЙЛЫ ЗАМЕРНОГО ЛИСТА
  // (после кнопки "Загрузить замерн.лист")
  // ------------------------------------------------------

  const pendingMeasureSheet = userPendingMeasureSheetUpload[userKey];

  if (pendingMeasureSheet) {
    // Пользователь нажал одну из двух кнопок завершения загрузки.

    const isGoToVideoButton =
      trimmedText === "Загрузить видео" ||
      trimmedText === "Перейти к загрузке видео";
    const isFinishReportButton = trimmedText === "Завершить отчет";

    if (isGoToVideoButton || isFinishReportButton) {
      if (!pendingMeasureSheet.has_uploaded_file) {
        await send(
          "Пока не получено ни одного файла замерного листа. " +
            "Загрузите хотя бы один файл, прежде чем продолжить."
        );

        return;
      }

      if (isGoToVideoButton) {
        try {
          const dateText = todayMoscowDateText();

          const nextFileNumber = await ydGetNextDocumentFileNumber(
            pendingMeasureSheet.folders.videoPath,
            "Видео",
            dateText
          );

          userPendingVideoUpload[userKey] = {
            lead_id: pendingMeasureSheet.lead_id,
            report_task_id: pendingMeasureSheet.report_task_id,
            contract_number: pendingMeasureSheet.contract_number,
            folders: pendingMeasureSheet.folders,
            video_path: pendingMeasureSheet.folders.videoPath,
            date_text: dateText,
            next_file_number: nextFileNumber,
            has_uploaded_file: false,
            notice_uploaded_count: 0,
            notice_mismatch_note: "",
            notice_uploaded_paths: []
          };

          delete userPendingMeasureSheetUpload[userKey];

          await send("Загрузите видео");
        } catch (error) {
          console.error(
            "Ошибка подготовки папки видео:",
            error.message
          );

          await send(
            "❌ Не удалось подготовить папку на Яндекс.Диске. " +
              "Подробности есть в логах Render."
          );

          await finish();
        }

        return;
      }

      // isFinishReportButton === true

      await finishReportFlow(
        send,
        finish,
        userKey,
        pendingMeasureSheet.lead_id,
        pendingMeasureSheet.report_task_id,
        pendingMeasureSheet.contract_number
      );

      return;
    }

    if (imageUrls && imageUrls.length > 0) {
      // --------------------------------------------------------
      // ПРОВЕРКА ТИПА ФАЙЛА: замерный лист — фото или документ (pdf)
      // --------------------------------------------------------

      const { validFiles, invalidFiles } = classifyAndFilterFiles(
        imageUrls,
        ["photo", "document"]
      );

      if (validFiles.length === 0) {
        await send(
          buildKindMismatchNote(invalidFiles, ["photo", "document"]) ||
            "⚠️ Загрузите замерный лист."
        );

        return;
      }

      // --------------------------------------------------------
      // СТАВИМ ЗАГРУЗКУ В ОЧЕРЕДЬ (по аналогии с фото договора)
      // --------------------------------------------------------

      const previousQueue =
        userMeasureSheetUploadQueue[userKey] || Promise.resolve();

      const currentQueue = previousQueue
        .catch(() => {
          // Не даём ошибке предыдущей загрузки остановить очередь.
        })
        .then(async () => {
          const currentPending =
            userPendingMeasureSheetUpload[userKey];

          if (!currentPending) {
            return;
          }

          // См. комментарий выше (фото договора) — отменяем уже
          // запланированную отбивку, чтобы несколько подряд идущих
          // пакетов файлов не породили несколько отдельных сообщений.
          cancelScheduledUploadNotice(userKey);

          await send("⏳ Файл(ы) получены, загружаю на Яндекс диск");

          let uploaded = 0;

          for (const file of validFiles) {
            try {
              const currentNumber =
                currentPending.next_file_number;

              const fileName = buildMeasureSheetFileName(
                currentPending.date_text,
                currentNumber,
                file.extension || "jpg"
              );

              console.log("Загружаю файл замерного листа:", {
                userKey,
                url: file.url,
                fileName,
                number: currentNumber
              });

              const uploadedPath =
                `${currentPending.measure_sheet_path}/${fileName}`;

              await Promise.all([
                ydUploadFromUrlAndWait(uploadedPath, file.url),
                selDuplicateFileBestEffort(uploadedPath, file.url)
              ]);

              currentPending.next_file_number = currentNumber + 1;

              uploaded++;

              currentPending.notice_uploaded_paths =
                currentPending.notice_uploaded_paths || [];

              currentPending.notice_uploaded_paths.push(uploadedPath);

              console.log(
                "Файл замерного листа успешно отправлен на Яндекс.Диск:",
                fileName
              );
            } catch (error) {
              console.error(
                "Ошибка загрузки файла замерного листа на Яндекс.Диск:",
                error.message
              );
            }
          }

          const measureSheetButtons = [
            "Загрузить видео",
            "Завершить отчет"
          ];

          const mismatchNote = buildKindMismatchNote(
            invalidFiles,
            ["photo", "document"]
          );

          if (uploaded > 0) {
            currentPending.has_uploaded_file = true;

            if (userReportUploadFlags[userKey]) {
              userReportUploadFlags[userKey].measureSheet = true;
            }

            currentPending.notice_uploaded_count =
              (currentPending.notice_uploaded_count || 0) + uploaded;

            if (mismatchNote) {
              currentPending.notice_mismatch_note = mismatchNote;
            }

            // Откладываем отбивку, чтобы несколько одновременно
            // присланных файлов дали только одно итоговое сообщение.
            scheduleUploadNotice(userKey, async () => {
              const latest = userPendingMeasureSheetUpload[userKey];

              if (!latest) {
                return;
              }

              const note = latest.notice_mismatch_note || "";
              const uploadedPaths = latest.notice_uploaded_paths || [];

              latest.notice_uploaded_count = 0;
              latest.notice_mismatch_note = "";
              latest.notice_uploaded_paths = [];

              await sendUploadNotice(send, {
                contractNumber: latest.contract_number,
                fallbackId: latest.lead_id,
                mismatchNote: note,
                uploadedPaths,
                nextActionText: "Когда закончите — выберите действие:",
                buttons: measureSheetButtons
              });
            });
          } else if (currentPending.has_uploaded_file) {
            await send(
              "❌ Не удалось сохранить файл на Яндекс.Диске" +
                dealTagSuffix(currentPending.contract_number, currentPending.lead_id) +
                ". Загрузите файл(ы) повторно или перейдите к загрузке видео.",
              ["Перейти к загрузке видео", "Завершить отчет"]
            );
          } else {
            await send(
              "❌ Не удалось сохранить файл на Яндекс.Диске. " +
                "Попробуйте загрузить его ещё раз."
            );
          }
        });

      userMeasureSheetUploadQueue[userKey] = currentQueue;

      try {
        await currentQueue;
      } finally {
        if (userMeasureSheetUploadQueue[userKey] === currentQueue) {
          delete userMeasureSheetUploadQueue[userKey];
        }
      }

      return;
    }

    if (pendingMeasureSheet.has_uploaded_file) {
      await send(
        "Загрузите замерный лист или выберите действие" +
          dealTagSuffix(
            pendingMeasureSheet.contract_number,
            pendingMeasureSheet.lead_id
          ) +
          ":",
        ["Загрузить видео", "Завершить отчет"]
      );
    } else {
      await send("Загрузите замерный лист.");
    }

    return;
  }

  // ------------------------------------------------------
  // ОЖИДАЕМ ВИДЕО (после кнопки "Загрузить видео")
  // ------------------------------------------------------

  const pendingVideo = userPendingVideoUpload[userKey];

  if (pendingVideo) {
    if (trimmedText === "Завершить отчет") {
      if (!pendingVideo.has_uploaded_file) {
        await send(
          "Пока не получено ни одного видео. " +
            "Загрузите хотя бы один файл, прежде чем продолжить."
        );

        return;
      }

      await finishReportFlow(
        send,
        finish,
        userKey,
        pendingVideo.lead_id,
        pendingVideo.report_task_id,
        pendingVideo.contract_number
      );

      return;
    }

    if (imageUrls && imageUrls.length > 0) {
      // --------------------------------------------------------
      // ПРОВЕРКА ТИПА ФАЙЛА: на этом шаге принимается только видео
      // --------------------------------------------------------

      const { validFiles, invalidFiles } = classifyAndFilterFiles(
        imageUrls,
        ["video"]
      );

      if (validFiles.length === 0) {
        await send(
          buildKindMismatchNote(invalidFiles, ["video"]) ||
            "⚠️ Загрузите видео."
        );

        return;
      }

      // --------------------------------------------------------
      // СТАВИМ ЗАГРУЗКУ ВИДЕО В ОЧЕРЕДЬ
      // --------------------------------------------------------

      const previousQueue =
        userVideoUploadQueue[userKey] || Promise.resolve();

      const currentQueue = previousQueue
        .catch(() => {
          // Не даём ошибке предыдущей загрузки остановить очередь.
        })
        .then(async () => {
          const currentPending = userPendingVideoUpload[userKey];

          if (!currentPending) {
            return;
          }

          // См. комментарий выше (фото договора) — отменяем уже
          // запланированную отбивку, чтобы несколько подряд идущих
          // пакетов файлов не породили несколько отдельных сообщений.
          cancelScheduledUploadNotice(userKey);

          await send("⏳ Файл(ы) получены, загружаю на Яндекс диск");

          let uploaded = 0;

          for (const file of validFiles) {
            try {
              const currentNumber = currentPending.next_file_number;

              const fileName = buildVideoFileName(
                currentPending.date_text,
                currentNumber,
                file.extension || "mp4"
              );

              console.log("Загружаю видео:", {
                userKey,
                url: file.url,
                fileName,
                number: currentNumber
              });

              const uploadedPath =
                `${currentPending.video_path}/${fileName}`;

              await Promise.all([
                ydUploadFromUrlAndWait(uploadedPath, file.url),
                selDuplicateFileBestEffort(uploadedPath, file.url)
              ]);

              currentPending.next_file_number = currentNumber + 1;

              uploaded++;

              currentPending.notice_uploaded_paths =
                currentPending.notice_uploaded_paths || [];

              currentPending.notice_uploaded_paths.push(uploadedPath);

              console.log(
                "Видео успешно отправлено на Яндекс.Диск:",
                fileName
              );
            } catch (error) {
              console.error(
                "Ошибка загрузки видео на Яндекс.Диск:",
                error.message
              );
            }
          }

          const mismatchNote = buildKindMismatchNote(invalidFiles, ["video"]);

          if (uploaded > 0) {
            currentPending.has_uploaded_file = true;

            if (userReportUploadFlags[userKey]) {
              userReportUploadFlags[userKey].video = true;
            }

            currentPending.notice_uploaded_count =
              (currentPending.notice_uploaded_count || 0) + uploaded;

            if (mismatchNote) {
              currentPending.notice_mismatch_note = mismatchNote;
            }

            // Откладываем отбивку, чтобы несколько одновременно
            // присланных видео дали только одно итоговое сообщение.
            scheduleUploadNotice(userKey, async () => {
              const latest = userPendingVideoUpload[userKey];

              if (!latest) {
                return;
              }

              const note = latest.notice_mismatch_note || "";
              const uploadedPaths = latest.notice_uploaded_paths || [];

              latest.notice_uploaded_count = 0;
              latest.notice_mismatch_note = "";
              latest.notice_uploaded_paths = [];

              await sendUploadNotice(send, {
                contractNumber: latest.contract_number,
                fallbackId: latest.lead_id,
                mismatchNote: note,
                uploadedPaths,
                nextActionText: "Когда закончите — нажмите «Завершить отчет».",
                buttons: ["Завершить отчет"]
              });
            });
          } else if (currentPending.has_uploaded_file) {
            await send(
              "❌ Не удалось сохранить файл на Яндекс.Диске" +
                dealTagSuffix(currentPending.contract_number, currentPending.lead_id) +
                ". Попробуйте ещё раз или нажмите «Завершить отчет».",
              ["Завершить отчет"]
            );
          } else {
            await send(
              "❌ Не удалось сохранить файл на Яндекс.Диске. " +
                "Попробуйте загрузить его ещё раз."
            );
          }
        });

      userVideoUploadQueue[userKey] = currentQueue;

      try {
        await currentQueue;
      } finally {
        if (userVideoUploadQueue[userKey] === currentQueue) {
          delete userVideoUploadQueue[userKey];
        }
      }

      return;
    }

    if (pendingVideo.has_uploaded_file) {
      await send(
        "Загрузите видео или нажмите «Завершить отчет»" +
          dealTagSuffix(pendingVideo.contract_number, pendingVideo.lead_id) +
          ".",
        ["Завершить отчет"]
      );
    } else {
      await send("Загрузите видео.");
    }

    return;
  }

  // ------------------------------------------------------
  // ПРАВКА БЮДЖЕТА СДЕЛКИ (после "Завершить отчет")
  // ------------------------------------------------------

  const pendingBudget = userPendingBudgetEdit[userKey];

  if (pendingBudget) {
    if (trimmedText === "Без изменений") {
      delete userPendingBudgetEdit[userKey];

      await startEmailEditStep(
        send,
        userKey,
        pendingBudget.lead_id,
        pendingBudget.contract_number,
        pendingBudget.after
      );

      return;
    }

    if (!/^\d+$/.test(trimmedText)) {
      await send("Введите сообщение, состоящие только из цифр");

      return;
    }

    try {
      await updateLeadPrice(pendingBudget.lead_id, trimmedText);
    } catch (error) {
      console.error(
        "Не удалось обновить бюджет сделки:",
        error.message
      );

      await send(
        "❌ Не удалось сохранить бюджет в amoCRM. " +
          "Подробности есть в логах Render."
      );

      await finish();

      return;
    }

    delete userPendingBudgetEdit[userKey];

    await startEmailEditStep(
      send,
      userKey,
      pendingBudget.lead_id,
      pendingBudget.contract_number,
      pendingBudget.after
    );

    return;
  }

  // ------------------------------------------------------
  // ПРАВКА E-MAIL КЛИЕНТА
  // ------------------------------------------------------

  const pendingEmail = userPendingEmailEdit[userKey];

  if (pendingEmail) {
    if (trimmedText === "Без изменений") {
      delete userPendingEmailEdit[userKey];

      await continueAfterReport(send, finish, userKey, currentEngineerName, pendingEmail.after);

      return;
    }

    if (
      !trimmedText.includes("@") ||
      !trimmedText.includes(".")
    ) {
      await send("Введите корректный e-mail");

      return;
    }

    if (pendingEmail.contact_id) {
      try {
        await updateContactCustomFields(pendingEmail.contact_id, {
          [CONTACT_EMAIL_FIELD_ID]: trimmedText
        });
      } catch (error) {
        console.error(
          "Не удалось обновить e-mail контакта:",
          error.message
        );

        await send(
          "❌ Не удалось сохранить e-mail в amoCRM. " +
            "Подробности есть в логах Render."
        );

        await finish();

        return;
      }
    } else {
      console.log(
        "У сделки нет привязанного контакта — e-mail не сохранён."
      );
    }

    await send("Правки внесены");

    delete userPendingEmailEdit[userKey];

    await continueAfterReport(send, finish, userKey, currentEngineerName, pendingEmail.after);

    return;
  }
    // ------------------------------------------------------
  // ОЖИДАЕМ ФАЙЛЫ ДЛЯ ПРАВОК
  // (Замерный лист / Фотоотчет / Видеоотчет / Договор)
  // ------------------------------------------------------

  const pendingCorrectionUpload =
    userPendingCorrectionUpload[userKey];

  if (pendingCorrectionUpload) {
    if (trimmedText === "Завершить загрузку") {
      if (!pendingCorrectionUpload.has_uploaded_file) {
        await send(
          "Пока не получено ни одного файла. " +
            "Загрузите хотя бы один файл, прежде чем нажать «Завершить загрузку»."
        );

        return;
      }

      delete userPendingCorrectionUpload[userKey];

      await send(
        "✅ Файлы сохранены" +
          dealTagSuffix(
            pendingCorrectionUpload.contract_number,
            pendingCorrectionUpload.lead_id
          ) +
          ". Выберите, что ещё нужно поправить:",
        buildCorrectionActionButtons()
      );

      return;
    }

    if (imageUrls && imageUrls.length > 0) {
      // --------------------------------------------------------
      // ПРОВЕРКА ТИПА ФАЙЛА — зависит от того, что сейчас грузим
      // (Замерный лист/Договор — фото или документ, Фотоотчет —
      // только фото, Видеоотчет — только видео)
      // --------------------------------------------------------

      const allowedKinds =
        pendingCorrectionUpload.allowed_kinds ||
        ["photo", "video", "document"];

      const { validFiles, invalidFiles } = classifyAndFilterFiles(
        imageUrls,
        allowedKinds
      );

      if (validFiles.length === 0) {
        await send(
          buildKindMismatchNote(invalidFiles, allowedKinds) ||
            `⚠️ ${pendingCorrectionUpload.prompt_text}.`
        );

        return;
      }

      const previousQueue =
        userCorrectionUploadQueue[userKey] || Promise.resolve();

      const currentQueue = previousQueue
        .catch(() => {})
        .then(async () => {
          const currentPending =
            userPendingCorrectionUpload[userKey];

          if (!currentPending) {
            return;
          }

          // См. комментарий выше (фото договора) — отменяем уже
          // запланированную отбивку, чтобы несколько подряд идущих
          // пакетов файлов не породили несколько отдельных сообщений.
          cancelScheduledUploadNotice(userKey);

          await send("⏳ Файл(ы) получены, загружаю на Яндекс диск");

          let uploaded = 0;

          for (const file of validFiles) {
            try {
              const currentNumber =
                currentPending.next_file_number;

              const fileName = buildDocumentFileName(
                currentPending.prefix,
                currentPending.date_text,
                currentNumber,
                file.extension || currentPending.default_extension || "jpg"
              );

              console.log("Загружаю файл (Внести правки):", {
                userKey,
                url: file.url,
                fileName,
                number: currentNumber
              });

              const uploadedPath =
                `${currentPending.folder_path}/${fileName}`;

              await Promise.all([
                ydUploadFromUrlAndWait(uploadedPath, file.url),
                selDuplicateFileBestEffort(uploadedPath, file.url)
              ]);

              currentPending.next_file_number = currentNumber + 1;

              uploaded++;

              currentPending.notice_uploaded_paths =
                currentPending.notice_uploaded_paths || [];

              currentPending.notice_uploaded_paths.push(uploadedPath);
            } catch (error) {
              console.error(
                "Ошибка загрузки файла (Внести правки):",
                error.message
              );
            }
          }

          const mismatchNote = buildKindMismatchNote(
            invalidFiles,
            allowedKinds
          );

          if (uploaded > 0) {
            currentPending.has_uploaded_file = true;

            currentPending.notice_uploaded_count =
              (currentPending.notice_uploaded_count || 0) + uploaded;

            if (mismatchNote) {
              currentPending.notice_mismatch_note = mismatchNote;
            }

            // Откладываем отбивку — на несколько одновременно
            // присланных файлов придёт только одно итоговое сообщение
            // (раньше на каждый файл/сообщение приходила своя отбивка).
            scheduleUploadNotice(userKey, async () => {
              const latest = userPendingCorrectionUpload[userKey];

              if (!latest) {
                return;
              }

              const note = latest.notice_mismatch_note || "";
              const uploadedPaths = latest.notice_uploaded_paths || [];

              latest.notice_uploaded_count = 0;
              latest.notice_mismatch_note = "";
              latest.notice_uploaded_paths = [];

              await sendUploadNotice(send, {
                contractNumber: latest.contract_number,
                fallbackId: latest.lead_id,
                mismatchNote: note,
                uploadedPaths,
                nextActionText: "Когда закончите — нажмите «Завершить загрузку».",
                buttons: ["Завершить загрузку"]
              });
            });
          } else if (currentPending.has_uploaded_file) {
            await send(
              "❌ Не удалось сохранить файл на Яндекс.Диске" +
                dealTagSuffix(currentPending.contract_number, currentPending.lead_id) +
                ". Попробуйте ещё раз или нажмите «Завершить загрузку».",
              ["Завершить загрузку"]
            );
          } else {
            await send(
              "❌ Не удалось сохранить файл на Яндекс.Диске. " +
                "Попробуйте загрузить его ещё раз."
            );
          }
        });

      userCorrectionUploadQueue[userKey] = currentQueue;

      try {
        await currentQueue;
      } finally {
        if (userCorrectionUploadQueue[userKey] === currentQueue) {
          delete userCorrectionUploadQueue[userKey];
        }
      }

      return;
    }

    if (pendingCorrectionUpload.has_uploaded_file) {
      await send(
        "Загрузите файл или нажмите «Завершить загрузку»" +
          dealTagSuffix(
            pendingCorrectionUpload.contract_number,
            pendingCorrectionUpload.lead_id
          ) +
          ".",
        ["Завершить загрузку"]
      );
    } else {
      await send(pendingCorrectionUpload.prompt_text + ".");
    }

    return;
  }

  // ------------------------------------------------------
  // ОЖИДАЕМ КОММЕНТАРИЙ ПОСЛЕ "ПРАВКИ ВНЕСЕНЫ"
  // ------------------------------------------------------

  const pendingCorrectionComment =
    userPendingCorrectionComment[userKey];

  if (pendingCorrectionComment) {
    const comment = trimmedText;

    if (!comment) {
      await send(
        "Комментарий не может быть пустым. Введите комментарий"
      );

      return;
    }

    try {
      await senseiCompleteTask(
        pendingCorrectionComment.lead_id,
        pendingCorrectionComment.task_id,
        "Правки внесены"
      );

      try {
        await addLeadNote(
          pendingCorrectionComment.lead_id,
          comment,
          { pin: false }
        );
      } catch (noteError) {
        console.error(
          "Не удалось добавить комментарий к сделке (Внести правки):",
          noteError.message
        );
      }

      await send(
        'Текущая задача amoCRM закрыта с результатом "Правки внесены".'
      );
    } catch (error) {
      console.error(
        "Ошибка завершения задачи (Внести правки):",
        error.message
      );

      await send(
        "❌ Не удалось завершить задачу в Sensei. " +
          "Подробности есть в логах Render. Попробуйте ещё раз " +
          "или обратитесь к администратору."
      );

      await finish();

      return;
    }

    delete userPendingCorrectionComment[userKey];
    delete userSelectedCorrectionMeasurement[userKey];
    delete userPendingCorrectionUpload[userKey];

    const shouldFinish = await searchAndPresentCorrections(
      send,
      userKey,
      currentEngineerName
    );

    if (shouldFinish) {
      await finish();
    }

    return;
  }
// ------------------------------------------------------
// СЦЕНАРИЙ "ВНЕСТИ ПРАВКИ": КАРТОЧКА И ДЕЙСТВИЯ
// ------------------------------------------------------

const selectedCorrection =
  userSelectedCorrectionMeasurement[userKey];

if (selectedCorrection) {
  const CORRECTION_TYPE_LABELS = [
    "Замерный лист",
    "Фотоотчет",
    "Видеоотчет",
    "Договор"
  ];

  const matchedCorrectionType = CORRECTION_TYPE_LABELS.find(
    (label) => trimmedText === label
  );

  if (matchedCorrectionType) {
    await startCorrectionUpload(
      send,
      finish,
      userKey,
      selectedCorrection,
      matchedCorrectionType
    );

    return;
  }

  if (trimmedText === "Правки внесены") {
    userPendingCorrectionComment[userKey] = {
      lead_id: selectedCorrection.lead_id,
      task_id: selectedCorrection.task_id
    };

    await send("Введите комментарий");

    return;
  }
}
  // ------------------------------------------------------
  // ПОДТВЕРДИТЬ ЗАМЕР
  // ------------------------------------------------------
// ------------------------------------------------------
// ВНЕСТИ ПРАВКИ
// ------------------------------------------------------

if (trimmedText === "Внести правки") {
  console.log("");
  console.log(
    "=========================================="
  );
  console.log(
    "ЗАПУСК СЦЕНАРИЯ: ВНЕСТИ ПРАВКИ"
  );
  console.log(
    "Инженер:",
    currentEngineerName
  );
  console.log(
    "Тип задачи:",
    CORRECTION_TASK_TYPE_ID
  );
  console.log(
    "=========================================="
  );

  if (!currentEngineerName) {
    await send(
      "⚠️ Не удалось определить пользователя. " +
      "Перезапустите бота командой /старт."
    );

    return;
  }

  delete userSelectedCorrectionMeasurement[userKey];
  delete userPendingCorrectionUpload[userKey];
  delete userPendingCorrectionComment[userKey];

  await searchAndPresentCorrections(
    send,
    userKey,
    currentEngineerName
  );

  return;
}
  // ------------------------------------------------------
// ВЫБОР СДЕЛКИ В СЦЕНАРИИ "ВНЕСТИ ПРАВКИ"
// ------------------------------------------------------

const correctionList =
  userCorrectionList[userKey];

if (
  Array.isArray(correctionList) &&
  correctionList.length > 0
) {
  const selectedCorrection =
    correctionList.find(
      (item) =>
        String(
          item.contract_number || ""
        ).trim() === trimmedText
    );

  if (selectedCorrection) {
    console.log("");
    console.log(
      "=========================================="
    );
    console.log(
      "ВЫБРАН ЗАМЕР ДЛЯ ВНЕСЕНИЯ ПРАВОК"
    );
    console.log(
      JSON.stringify(
        selectedCorrection,
        null,
        2
      )
    );
    console.log(
      "=========================================="
    );

    userSelectedCorrectionMeasurement[userKey] =
      selectedCorrection;

    delete userCorrectionList[userKey];

    await send(
      formatCorrectionDetail(
        selectedCorrection
      ),
      buildCorrectionActionButtons(),
      { markdown: true }
    );

    return;
  }
}
  if (trimmedText === "Подтвердить замер") {
    userLastSearchMode[userKey] = "confirm";

    console.log(
      "=========================================="
    );

    console.log(
      "ПОЛЬЗОВАТЕЛЬ ВЫБРАЛ: ПОДТВЕРДИТЬ ЗАМЕР"
    );

    console.log(
      "Инженер:",
      currentEngineerName
    );

    console.log(
      "=========================================="
    );

    if (!currentEngineerName) {
      await send(
        "⚠️ Не удалось определить пользователя. " +
          "Перезапустите бота командой /старт."
      );

      return;
    }

    await send(
      "⏳ Проверяю задачи на подтверждение замера..."
    );

    const shouldFinish =
      await searchAndPresentMeasurements(send, currentEngineerName);

    if (shouldFinish) {
      await finish();
    }

    return;
  }

  // ------------------------------------------------------
  // ДРУГИЕ КНОПКИ ГЛАВНОГО МЕНЮ
  // ------------------------------------------------------

  if (trimmedText === "Провести замер") {
    console.log(
      "=========================================="
    );

    console.log(
      "ПОЛЬЗОВАТЕЛЬ ВЫБРАЛ: ПРОВЕСТИ ЗАМЕР"
    );

    console.log(
      "Инженер:",
      currentEngineerName
    );

    console.log(
      "=========================================="
    );

    if (!currentEngineerName) {
      await send(
        "⚠️ Не удалось определить пользователя. " +
          "Перезапустите бота командой /старт."
      );

      return;
    }

    userLastSearchMode[userKey] = "conduct";

    await send(
      "⏳ Проверяю задачи на проведение замера..."
    );

    const shouldFinish =
      await searchAndPresentConductMeasurements(send, currentEngineerName);

    if (shouldFinish) {
      await finish();
    }

    return;
  }

  if (trimmedText === "Загрузить фотоотчет") {
    console.log(
      "=========================================="
    );

    console.log(
      "ПОЛЬЗОВАТЕЛЬ ВЫБРАЛ: ЗАГРУЗИТЬ ФОТООТЧЕТ"
    );

    console.log(
      "Инженер:",
      currentEngineerName
    );

    console.log(
      "=========================================="
    );

    if (!currentEngineerName) {
      await send(
        "⚠️ Не удалось определить пользователя. " +
          "Перезапустите бота командой /старт."
      );

      return;
    }

    userLastSearchMode[userKey] = "report";

    await send(
      "⏳ Проверяю задачи на загрузку отчета..."
    );

    const shouldFinish =
      await searchAndPresentReportMeasurements(send, currentEngineerName);

    if (shouldFinish) {
      await finish();
    }

    return;
  }

  // ------------------------------------------------------
  // ЗАМЕР ПОДТВЕРЖДЕН
  // ------------------------------------------------------

  const confirmedMeasurementId = parseTaggedButton(
    trimmedText,
    "Замер подтвержден"
  );

  if (confirmedMeasurementId !== null) {
    console.log(
      "=========================================="
    );

    console.log(
      "ПОЛЬЗОВАТЕЛЬ ВЫБРАЛ: ЗАМЕР ПОДТВЕРЖДЕН"
    );

    console.log(
      "=========================================="
    );

    const stored = await resolveActiveMeasurementOrNotify(
      send,
      finish,
      userSelectedMeasurement,
      userKey,
      confirmedMeasurementId,
      "confirm"
    );

    if (!stored) {
      return;
    }

    if (!userConfirmCommentDone[userKey]) {
      userPendingConfirmComment[userKey] = {
        lead_id: stored.lead_id,
        buttonText: trimmedText
      };

      await askEngineerComment(send, userKey, stored.lead_id, { allowSkip: true });

      return;
    }

    try {
      await senseiCompleteTask(
        stored.lead_id,
        stored.task_id,
        "Замер подтвержден"
      );

      // Подтверждение показываем сразу: сайт может отвечать долго, и инженер не должен ждать
      // (и нажимать кнопку повторно).
      await send("✅ Замер подтвержден. Задача завершена.");

      // Электронный паспорт объекта создаём следом (ссылка — в примечании сделки и отдельным
      // сообщением); сбой не мешает подтверждению замера.
      try {
        const passportLink = await sendMeasurementToSite(send, stored.lead_id);

        if (passportLink) {
          await send(`Ссылка на электронный паспорт объекта: ${passportLink}`);
        }
      } catch (error) {
        console.error("[Замер → сайт] ошибка при создании паспорта после подтверждения замера:", error.message);
      }

      delete userSelectedMeasurement[userKey];
    } catch (error) {
      console.error(
        "Ошибка завершения задачи через Sensei:",
        error.message
      );

      await send(
        "❌ Не удалось завершить задачу в Sensei. " +
          "Подробности есть в логах Render. Попробуйте ещё раз " +
          "или обратитесь к администратору."
      );

      await finish();

      return;
    }

    // Возвращаемся к шагу поиска остальных задач замера и показываем список (или сообщение, что задач больше нет)

    const shouldFinish =
      await searchAndPresentMeasurements(send, currentEngineerName);

    if (shouldFinish) {
      await finish();
    }

    return;
  }

  // ------------------------------------------------------
  // ПЕРЕНОС ЗАМЕРА
  // ------------------------------------------------------

  const rescheduleMeasurementId = parseTaggedButton(
    trimmedText,
    "Перенос замера"
  );

  if (rescheduleMeasurementId !== null) {
    const stored = await resolveActiveMeasurementOrNotify(
      send,
      finish,
      userSelectedMeasurement,
      userKey,
      rescheduleMeasurementId,
      "confirm"
    );

    if (!stored) {
      return;
    }

    userPendingComment[userKey] = {
      task_id: stored.task_id,
      lead_id: stored.lead_id,
      resultCaption: "Перенос замера",
      displayResult: "Перенос замера"
    };

    await send("Укажите комментарий");

   return;
  }

  // ------------------------------------------------------
  // ОТКАЗ
  // ------------------------------------------------------

  const declineMeasurementId = parseTaggedButton(
    trimmedText,
    "Отказ"
  );

  if (declineMeasurementId !== null) {
    const stored = await resolveActiveMeasurementOrNotify(
      send,
      finish,
      userSelectedMeasurement,
      userKey,
      declineMeasurementId,
      "confirm"
    );

    if (!stored) {
      return;
    }

    userPendingComment[userKey] = {
      task_id: stored.task_id,
      lead_id: stored.lead_id,
      resultCaption: "Отказался от замера",
      displayResult: "Отказался от замера"
    };

    await send("Укажите комментарий");

   return;
  }

  // ------------------------------------------------------
  // ЗАМЕР СОСТОЯЛСЯ (сценарий "Провести замер")
  // ------------------------------------------------------

  const conductedMeasurementId = parseTaggedButton(
    trimmedText,
    "Замер состоялся"
  );

  if (conductedMeasurementId !== null) {
    const stored = await resolveActiveMeasurementOrNotify(
      send,
      finish,
      userSelectedConductMeasurement,
      userKey,
      conductedMeasurementId,
      "conduct"
    );

    if (!stored) {
      return;
    }

    try {
      await senseiCompleteTask(
        stored.lead_id,
        stored.task_id,
        "Замер состоялся"
      );
    } catch (error) {
      console.error(
        "Ошибка завершения задачи (Замер состоялся):",
        error.message
      );

      await send(
        "❌ Не удалось завершить задачу в Sensei. " +
          "Подробности есть в логах Render. Попробуйте ещё раз " +
          "или обратитесь к администратору."
      );

      await finish();

      return;
    }

    delete userSelectedConductMeasurement[userKey];

    await send(
      "⏳ Ожидаю, пока в сделке появится следующая задача..."
    );

    const resultTask = await waitForResultTask(stored.lead_id);

    if (!resultTask) {
      await send(
        "❌ Не дождался появления задачи «Рез-т замера(и)» в сделке " +
          "(прошло 30 секунд). Проверьте сделку в amoCRM вручную " +
          "или обратитесь к администратору."
      );

      await finish();

      return;
    }

    userPendingResultTask[userKey] = {
      lead_id: stored.lead_id,
      result_task_id: Number(resultTask.id),
      contract_number: stored.contract_number
    };

    const measurementLink = await sendMeasurementToSite(send, stored.lead_id);

    await send(
      "Укажите результат замера" +
        dealTagSuffix(stored.contract_number, stored.lead_id) +
        (measurementLink ? `\nСсылка на электронный паспорт объекта: ${measurementLink}` : ""),
      [
        "Заключен договор",
        "Нужны КП и/или черновой проект",
        "Думает (свяжусь сам)",
        "Думает/отказ (передать менеджеру)"
      ]
    );

    return;
  }
  const notConductedMeasurementId = parseTaggedButton(
    trimmedText,
    "Замер не состоялся"
  );

  if (notConductedMeasurementId !== null) {
    const stored = await resolveActiveMeasurementOrNotify(
      send,
      finish,
      userSelectedConductMeasurement,
      userKey,
      notConductedMeasurementId,
      "conduct"
    );

    if (!stored) {
      return;
    }

    userPendingComment[userKey] = {
      task_id: stored.task_id,
      lead_id: stored.lead_id,
      resultCaption: "Замер не состоялся (указать причину)",
      displayResult: "Замер не состоялся",
      promptText: "Укажите причину",
      afterSearchMode: "conduct"
    };

    delete userSelectedConductMeasurement[userKey];

    await send("Укажите причину");

   return;
  }

  // ------------------------------------------------------
  // ЗАКЛЮЧЕН ДОГОВОР
  // ------------------------------------------------------

  if (trimmedText === "Заключен договор") {
    const stored = userPendingResultTask[userKey];

    if (!stored) {
      await send(
        "Не нашёл задачу «Рез-т замера(и)» для этой сделки. " +
          "Пожалуйста, начните заново: нажмите «Провести замер»."
      );

      await finish();

      return;
    }

    if (!userResultNoteDone[userKey]) {
      userPendingResultNote[userKey] = {
        lead_id: stored.lead_id,
        buttonText: trimmedText
      };

      await askEngineerComment(send, userKey, stored.lead_id);

      return;
    }

    try {
      await senseiCompleteTask(
        stored.lead_id,
        stored.result_task_id,
        "Да, заключен договор"
      );
    } catch (error) {
      console.error(
        "Ошибка завершения задачи (Заключен договор):",
        error.message
      );

      await send(
        "❌ Не удалось завершить задачу в Sensei. " +
          "Подробности есть в логах Render. Попробуйте ещё раз " +
          "или обратитесь к администратору."
      );

      await finish();

      return;
    }

    let folders;

    await send("⏳ Проверяю папку на яндекс диске...");

    try {
      const lead = await getLead(stored.lead_id);

      folders = await ensureLeadYandexFolders(lead);
    } catch (error) {
      console.error(
        "Ошибка подготовки папок на Яндекс.Диске:",
        error.message
      );

      await send(
        "❌ Не удалось подготовить папку на Яндекс.Диске. " +
          "Подробности есть в логах Render."
      );

      await finish();

      return;
    }

const contractUploadDate =
  getMoscowDate();

const contractDateText =
  `${String(
    contractUploadDate.getUTCDate()
  ).padStart(2, "0")}.` +
  `${String(
    contractUploadDate.getUTCMonth() + 1
  ).padStart(2, "0")}.` +
  `${contractUploadDate.getUTCFullYear()}`;

let nextContractFileNumber;

try {
  nextContractFileNumber =
    await ydGetNextContractFileNumber(
      folders.contractPath,
      contractDateText
    );
} catch (error) {
  console.error(
    "Ошибка определения номера следующего файла договора:",
    error.message
  );

  await send(
    "❌ Не удалось определить имя следующего файла договора. " +
    "Подробности есть в логах Render."
  );

  await finish();

  return;
}

userPendingPhotoUpload[userKey] = {
  lead_id:
    stored.lead_id,

  contract_number:
    stored.contract_number,

  contract_path:
    folders.contractPath,

  contract_date_text:
    contractDateText,

  next_file_number:
    nextContractFileNumber,

  has_uploaded_photo:
    false,

  notice_uploaded_count:
    0,

  notice_uploaded_paths: []
};

delete userPendingResultTask[
  userKey
];

await send(
  "Загрузите фото договора"
);

return;
  }

    // ------------------------------------------------------
  // ДУМАЕТ (СВЯЖУСЬ САМ) / ДУМАЕТ-ОТКАЗ (ПЕРЕДАТЬ МЕНЕДЖЕРУ)
  // ------------------------------------------------------

  const THINKING_SELF_LABEL = "Думает (свяжусь сам)";
  const THINKING_MANAGER_LABEL = "Думает/отказ (передать менеджеру)";

  const matchedThinkingLabel =
    trimmedText === THINKING_SELF_LABEL
      ? THINKING_SELF_LABEL
      : trimmedText === THINKING_MANAGER_LABEL
      ? THINKING_MANAGER_LABEL
      : null;

  if (matchedThinkingLabel) {
    const stored = userPendingResultTask[userKey];

    if (!stored) {
      await send(
        "Не нашёл задачу «Рез-т замера(и)» для этой сделки. " +
          "Пожалуйста, начните заново: нажмите «Провести замер»."
      );

      await finish();

      return;
    }

    userPendingThinkingComment[userKey] = {
      lead_id: stored.lead_id,
      result_task_id: stored.result_task_id,
      contract_number: stored.contract_number,
      resultLabel: matchedThinkingLabel
    };

    delete userPendingResultTask[userKey];

    await askEngineerComment(send, userKey, stored.lead_id);

    return;
  }

  // ------------------------------------------------------
  // Нужны КП и/или черновой проект
  // ------------------------------------------------------

  if (trimmedText === "Нужны КП и/или черновой проект") {
    const stored = userPendingResultTask[userKey];

    if (!stored) {
      await send(
        "Не нашёл задачу «Рез-т замера(и)» для этой сделки. " +
          "Пожалуйста, начните заново: нажмите «Провести замер»."
      );

      await finish();

      return;
    }

    if (!userResultNoteDone[userKey]) {
      userPendingResultNote[userKey] = {
        lead_id: stored.lead_id,
        buttonText: trimmedText
      };

      await askEngineerComment(send, userKey, stored.lead_id);

      return;
    }

    try {
      await senseiCompleteTask(
        stored.lead_id,
        stored.result_task_id,
        "Нужно подготовить КП и/или черновой проект"
      );
    } catch (error) {
      console.error(
        "Ошибка завершения задачи (Нужны КП и/или черновой проект):",
        error.message
      );

      await send(
        "❌ Не удалось завершить задачу в Sensei. " +
          "Подробности есть в логах Render. Попробуйте ещё раз " +
          "или обратитесь к администратору."
      );

      await finish();

      return;
    }

    delete userPendingResultTask[userKey];

    await send("⏳ Ожидаю, пока в сделке появится следующая задача...");

    const kpTask = await waitForTaskOfType(
      stored.lead_id,
      KP_TASK_TYPE_ID
    );

    if (!kpTask) {
      await send(
        "❌ Не дождался появления задачи «Указать рез-т(и)» в сделке " +
          "(прошло 30 секунд). Проверьте сделку в amoCRM вручную " +
          "или обратитесь к администратору."
      );

      await finish();

      return;
    }

    userPendingKpTask[userKey] = {
      lead_id: stored.lead_id,
      kp_task_id: Number(kpTask.id),
      contract_number: stored.contract_number
    };

    await send(
      "Укажите что нужно подготовить клиенту" +
        dealTagSuffix(stored.contract_number, stored.lead_id),
      ["КП", "Черновой проект", "КП + черновой проект"]
    );

    return;
  }

  // ------------------------------------------------------
  // ВЫБОР: КП / ЧЕРНОВОЙ ПРОЕКТ / КП + ЧЕРНОВОЙ ПРОЕКТ
  // ------------------------------------------------------

  const KP_LABELS = ["КП", "Черновой проект", "КП + черновой проект"];

  const matchedKpLabel = KP_LABELS.find(
    (label) => trimmedText === label
  );

  if (matchedKpLabel) {
    const stored = userPendingKpTask[userKey];

    if (!stored) {
      await send(
        "Не нашёл задачу «Указать рез-т(и)» для этой сделки. " +
          "Пожалуйста, начните заново: нажмите «Провести замер»."
      );

      await finish();

      return;
    }

    try {
      await senseiCompleteTask(
        stored.lead_id,
        stored.kp_task_id,
        matchedKpLabel
      );
    } catch (error) {
      console.error(
        "Ошибка завершения задачи (Указать рез-т):",
        error.message
      );

      await send(
        "❌ Не удалось завершить задачу в Sensei. " +
          "Подробности есть в логах Render. Попробуйте ещё раз " +
          "или обратитесь к администратору."
      );

      await finish();

      return;
    }

    delete userPendingKpTask[userKey];

    await send(
      `Текущая задача amoCRM закрыта с результатом "${matchedKpLabel}".`
    );

    await offerReportStart(
      send,
      finish,
      userKey,
      stored.lead_id,
      stored.contract_number
    );

    return;
  }

  // ------------------------------------------------------
  // Перейти к загрузке отчета
  // (кнопка после фото договора / "Думает" / выбора по КП)
  // ------------------------------------------------------

  const startReportTagId = parseTaggedButton(
    trimmedText,
    "Перейти к загрузке отчета"
  );

  if (startReportTagId !== null) {
    const stored = userPendingReportStart[userKey];

    if (!stored) {
      await send(
        "⚠️ Это кнопка из уже неактуального сообщения — сессия обновилась. " +
          "Пожалуйста, начните заново: нажмите «Загрузить отчет»."
      );

      await finish();

      return;
    }

    const reportTask = await findExistingTaskOfType(
      stored.lead_id,
      REPORT_TASK_TYPE_ID
    );

    if (!reportTask) {
      await send(
        "❌ Не нашёл задачу «Загруз. отчет(и)» в этой сделке. " +
          "Проверьте сделку в amoCRM вручную или обратитесь к администратору."
      );

      delete userPendingReportStart[userKey];

      await finish();

      return;
    }

    delete userPendingReportStart[userKey];

    await enterReportHub(
      send,
      finish,
      userKey,
      stored.lead_id,
      Number(reportTask.id),
      stored.contract_number,
      { showReturnToListButton: false }
    );

    return;
  }

  // ------------------------------------------------------
  // Отчет загружен 2.0
  // (кнопка после фото договора / "Думает" / выбора по КП): сразу закрывает
  // задачу "Загруз. отчет(и)" с результатом "Отчет загружен", без загрузки файлов.
  // ------------------------------------------------------

  const reportDoneTagId = parseTaggedButton(
    trimmedText,
    "Отчет загружен 2.0"
  );

  if (reportDoneTagId !== null) {
    const stored = userPendingReportStart[userKey];

    if (!stored) {
      await send(
        "⚠️ Это кнопка из уже неактуального сообщения — сессия обновилась. " +
          "Пожалуйста, начните заново: нажмите «Провести замер»."
      );

      await finish();

      return;
    }

    const reportTask = await findExistingTaskOfType(
      stored.lead_id,
      REPORT_TASK_TYPE_ID
    );

    if (!reportTask) {
      await send(
        "❌ Не нашёл задачу «Загруз. отчет(и)» в этой сделке. " +
          "Проверьте сделку в amoCRM вручную или обратитесь к администратору."
      );

      delete userPendingReportStart[userKey];

      await finish();

      return;
    }

    const closedV2 = await completeReportV2({
      send,
      leadId: stored.lead_id,
      reportTaskId: Number(reportTask.id),
      engineerName: currentEngineerName,
      onFail: (failText) =>
        sendReportStartButtons(send, stored.lead_id, stored.contract_number, failText)
    });

    if (!closedV2) {
      return;
    }

    delete userPendingReportStart[userKey];

    // Правка бюджета → правка e-mail → список задач на проведение замера.
    await startBudgetEditStep(
      send,
      userKey,
      stored.lead_id,
      stored.contract_number,
      "conduct"
    );

    return;
  }

  // ------------------------------------------------------
  // Вернуться к проведению замеров
  // (кнопка после фото договора / "Думает" / выбора по КП)
  // ------------------------------------------------------

  if (trimmedText === "Вернуться к проведению замеров") {
    delete userPendingReportStart[userKey];

    if (!currentEngineerName) {
      await send(
        "⚠️ Не удалось определить пользователя. " +
          "Перезапустите бота командой /старт."
      );

      return;
    }

    userLastSearchMode[userKey] = "conduct";

    await send(
      "⏳ Проверяю задачи на проведение замера..."
    );

    const shouldFinish =
      await searchAndPresentConductMeasurements(send, currentEngineerName);

    if (shouldFinish) {
      await finish();
    }

    return;
  }

  // ------------------------------------------------------
  // ВЫБОР КОНКРЕТНОГО ЗАМЕРА ПО НОМЕРУ ДОГОВОРА
   // ------------------------------------------------------

  if (trimmedText) {
    const mode = userLastSearchMode[userKey];

    if (mode === "conduct") {
      try {
        const result = await findConductMeasurementTasks(currentEngineerName);

        const selected = result.measurements.find(
          (item) =>
            String(item.contract_number).trim() === trimmedText
        );

        if (selected) {
          console.log(
            "ПОЛЬЗОВАТЕЛЬ ВЫБРАЛ ЗАМЕР (Провести замер):",
            trimmedText
          );

          // Запоминаем весь замер целиком (а не только id) 
          userSelectedConductMeasurement[userKey] = selected;

          await send(
            formatConductMeasurementDetail(selected),
            buildConductActionButtons(selected),
            { markdown: true }
          );

          return;
        }
      } catch (error) {
        console.error(
          "Ошибка при выборе замера (Провести замер):",
          error.message
        );

        await send(
          "❌ Произошла ошибка при обращении к amoCRM. Попробуйте нажать " +
            "на кнопку ещё раз через несколько секунд."
        );

        return;
      }
    } else if (mode === "report") {
      try {
        const result = await findReportMeasurementTasks(currentEngineerName);

        const selected = result.measurements.find(
          (item) =>
            String(item.contract_number).trim() === trimmedText
        );

        if (selected) {
          console.log(
            "ПОЛЬЗОВАТЕЛЬ ВЫБРАЛ ЗАМЕР (Загрузить фотоотчет):",
            trimmedText
          );

          userSelectedReportMeasurement[userKey] = selected;

          await enterReportHub(
            send,
            finish,
            userKey,
            selected.lead_id,
            selected.task_id,
            selected.contract_number
          );

          return;
        }
      } catch (error) {
        console.error(
          "Ошибка при выборе замера (Загрузить фотоотчет):",
          error.message
        );

        await send(
          "❌ Произошла ошибка при обращении к amoCRM. Попробуйте нажать " +
            "на кнопку ещё раз через несколько секунд."
        );

        return;
      }
    } else {
      try {
        const result = await findMeasurementTasks(currentEngineerName);

        const selected = result.measurements.find(
          (item) =>
            String(item.contract_number).trim() ===
            trimmedText
        );

        if (selected) {
          console.log(
            "=========================================="
          );

          console.log(
            "ПОЛЬЗОВАТЕЛЬ ВЫБРАЛ ЗАМЕР:",
            trimmedText
          );

          console.log(
            "=========================================="
          );

          const detailMessage = formatMeasurementDetail(selected);

          // Запоминаем весь замер целиком.
          userSelectedMeasurement[userKey] = selected;

          await send(
            detailMessage,
            buildMeasurementActionButtons(selected),
            { markdown: true }
          );

          return;
        }
      } catch (error) {
        console.error(
          "Ошибка при выборе замера:",
          error.message
        );

        await send(
          "❌ Произошла ошибка при обращении к amoCRM. Попробуйте нажать " +
            "на кнопку ещё раз через несколько секунд."
        );

        return;
      }
    }
  }

  // ------------------------------------------------------
  // НЕИЗВЕСТНАЯ КОМАНДА
  // ------------------------------------------------------
  
  console.log(
    "Неизвестная команда:",
    trimmedText
  );

  await send(
    "⚠️ Неизвестная команда. Следуйте, пожалуйста, алгоритму бота " +
      "или начните сначала командой `/старт`"
  );

  const lastMessage = userLastBotMessage[userKey];

  if (lastMessage) {
    await send(
      lastMessage.text,
      lastMessage.buttons || undefined
    );
  }
}

// ============================================================
// ИЗВЛЕЧЕНИЕ ССЫЛОК НА ФОТО ИЗ СООБЩЕНИЯ AMOMESSENGER
// ============================================================

function extractImageUrlsFromMessage(message) {
  const urls = [];

  if (!message) {
    return urls;
  }

  // --------------------------------------------------------
  // ПРЯМОЕ ИЗВЛЕЧЕНИЕ ИЗ attachments
  // --------------------------------------------------------
  // Для любого типа вложения (photo, video, document и т.д.) ссылка на
  // сам файл лежит в attachment[attachment.type].link — по аналогии с
  // photo.link. Берём именно её и НЕ обходим остальные поля вложения,
  // чтобы не подхватить попутные технические ссылки (например,
  // превью/миниатюру видео), которые приводили к ложному "файл не
  // того формата" для настоящих mp4.

  if (
    Array.isArray(message.attachments)
  ) {
    for (
      const attachment of message.attachments
    ) {
      const container =
        attachment &&
        attachment.type &&
        attachment[attachment.type];

      const link =
        container && container.link;

      if (
        typeof link === "string" &&
        link
      ) {
        const cleanUrl =
          normalizeAmoMessengerFileUrl(
            link
          );

        if (cleanUrl) {
          urls.push(
            cleanUrl
          );
        }
      }
    }
  }

  // --------------------------------------------------------
  // ДОПОЛНИТЕЛЬНЫЙ ПОИСК НА СЛУЧАЙ ДРУГОЙ СТРУКТУРЫ WEBHOOK
  // Запускаем, только если прямое извлечение из attachments ничего не
  // нашло — иначе сплошной обход всего сообщения подхватывает лишние
  // ссылки (превью, служебные поля), которых не должно быть в списке.
  // --------------------------------------------------------

  if (urls.length > 0) {
    return [...new Set(urls)];
  }

  function walk(value) {
    if (!value) {
      return;
    }

    if (
      typeof value === "string"
    ) {
      const cleanUrl =
        normalizeAmoMessengerFileUrl(
          value
        );

      if (cleanUrl) {
        urls.push(
          cleanUrl
        );
      }

      return;
    }

    if (
      Array.isArray(value)
    ) {
      for (
        const item of value
      ) {
        walk(item);
      }

      return;
    }

    if (
      typeof value === "object"
    ) {
      for (
        const item of Object.values(value)
      ) {
        walk(item);
      }
    }
  }

  walk(message);

  return [...new Set(urls)];
}


// ============================================================
// ОЧИСТКА ССЫЛКИ AMOMESSENGER
// ============================================================

// ============================================================
// ОЧИСТКА ССЫЛКИ AMOMESSENGER
// ============================================================

function normalizeAmoMessengerFileUrl(
  value
) {
  if (
    !value ||
    typeof value !== "string"
  ) {
    return null;
  }

  const text =
    value.trim();

  const markdownMatch =
    text.match(
      /\]\((https?:\/\/[^)\s]+)\)/
    );

  if (
    markdownMatch &&
    markdownMatch[1]
  ) {
    return markdownMatch[1];
  }

  // --------------------------------------------------------
  // Обычная прямая ссылка.
  // --------------------------------------------------------

  const directMatch =
    text.match(
      /(https?:\/\/[^\s\])]+)/
    );

  if (
    directMatch &&
    directMatch[1]
  ) {
    return directMatch[1];
  }

  return null;
}


// ============================================================
// ИЗВЛЕЧЕНИЕ ИМЕНИ ТЕКУЩЕГО ПОЛЬЗОВАТЕЛЯ AMOMESSENGER
// ============================================================

function extractAmoMessengerUserName(...sources) {
  const preferredKeys = [
    "name",
    "full_name",
    "fullName",
    "user_name",
    "username"
  ];

  for (const source of sources) {
    if (
      !source ||
      typeof source !== "object"
    ) {
      continue;
    }

    for (const key of preferredKeys) {
      const value =
        source[key];

      if (
        typeof value === "string" &&
        value.trim()
      ) {
        return value.trim();
      }
    }

    const author =
      source.author;

    if (
      author &&
      typeof author === "object"
    ) {
      for (const key of preferredKeys) {
        const value =
          author[key];

        if (
          typeof value === "string" &&
          value.trim()
        ) {
          return value.trim();
        }
      }
    }
  }

  return "";
}
// ============================================================
// AMOMESSENGER WEBHOOK
// ============================================================

app.post(
  "/",
  async (req, res) => {
    const body =
      req.body || {};

    // Сразу отвечаем amoMessenger.
    res.status(200).json({
      status: "OK"
    });

    try {
      const eventType =
        body.event_type;

        if (eventType === "income_message") {
        const data = body._embedded || {};

        const context = data.context || {};

        const conversationIdentity =
          data.conversation_identity || {};

        const message = data.message || {};

        const directId =
          conversationIdentity.direct_id;

        const text = message.text || "";

        const userKey =
          context.user_id ||
          (message.author && message.author.user_id);
let userName = extractAmoMessengerUserName(
  message.author,
  context,
  message
);

// Если имя не пришло непосредственно в webhook,
// получаем его через API amoMessenger.
if (!userName && userKey) {
  userName =
    await getAmoMessengerUserName(
      userKey
    );
}

        if (!directId || !userKey) {
          console.error(
            "Не удалось определить direct_id или user_id из вебхука."
          );

          return;
        }

        const imageUrls = extractImageUrlsFromMessage(message);

await processUserMessage({
  text,
  userKey,
  userName,

  send: wrapSendWithLastMessageTracking(
    userKey,
    (msgText, buttons, options) =>
      sendDirectMessage(
        directId,
        msgText,
        buttons,
        options
      )
  ),

  sendImage: (buffer, filename) =>
    sendDirectImage(directId, buffer, filename),

  finish: async () => {},

  imageUrls
});

return;
      }

    } catch (error) {
      console.error(
        "WEBHOOK ERROR:",
        error.stack ||
          error.message
      );
    }
  }
);

// ============================================================
// БОТ ПРОЕКТИРОВЩИКОВ (amoMessenger, отдельное приложение/бот)
// ============================================================
// Отдельный бот со своими OAuth-токенами, отдельным bot_id и отдельным
// состоянием пользователей реализован в designerBot.js. Ниже только
// передаётся ссылка на app и уже проверенные функции работы с amoCRM /
// Sensei / Яндекс.Диском / amoMessenger — логика бота инженеров выше
// этим не затрагивается и не меняется. Регистрируется ДО catch-all
// 404-обработчика (см. ниже), иначе Express не дойдёт до новых маршрутов.

const designerBotContext = {
  AMOCRM_SUBDOMAIN,
  getLead,
  getContact,
  getMainContactId,
  getContactPhones,
  getFieldValues,
  getFieldValueJoined,
  formatDateFieldValue,
  getUserName,
  updateLeadCustomFields,
  addLeadNote,
  senseiCompleteTask,
  loadAllTasksPaginated,
  ydEnsureFolderPath,
  ydEnsureFolder,
  ydUploadFromUrlAndWait,
  ydGetFolderPublicUrl,
  yandexDiskHeaders,
  selDuplicateFileBestEffort,
  selGetPublicUrl,
  getUrlExtension,
  escapeRegExp,
  mono,
  sanitizeForMarkdown,
  isStartCommand,
  buildTaggedButton,
  parseTaggedButton,
  extractAmoMessengerUserName,
  extractImageUrlsFromMessage,
  buildUploadedFilesLinksText,
  redisRequest,
  getMoscowDate,
  todayMoscowDateText,
  getCurrentMoscowUnix,
  todayMoscowStartUnix,
  todayMoscowEndUnix,
  YANDEX_DISK_ROOT_FOLDER
};

if (!DESIGNER_BOT_DISABLED) {
  designerBot.init(app, designerBotContext);
}

// Бот производства теперь отдельный процесс (productionBotServer.js,
// своё PM2-приложение, свой порт) — см. комментарий в начале этого файла
// в разделе require() и productionBotServer.js/amoSharedUtils.js. Здесь
// он больше не регистрируется: деплой/ошибка в нём не должны требовать
// перезапуска этого процесса (ботов инженеров и проектировщиков).

// ============================================================
// GET /
// ============================================================

app.get(
  "/",
  (req, res) => {
    res.json({
      status: "OK",
      service:
        "amoMessenger + amoCRM bot",
      timezone:
        "Europe/Moscow"
    });
  }
);

// ============================================================
// 404
// ============================================================

app.use(
  (req, res) => {
    res.status(404).send(
      `Cannot ${req.method} ${req.path}`
    );
  }
);

// ============================================================
// START
// ============================================================

async function startServer() {
  console.log("");
  console.log(
    "=========================================="
  );
  console.log(
    "ЗАПУСК БОТА"
  );
  console.log(
    "=========================================="
  );

  await loadAmoCrmTokensFromRedis();
await loadAmoMessengerTokensFromRedis();
  if (!DESIGNER_BOT_DISABLED) {
    await designerBot.loadTokens(designerBotContext);
    designerBot.startSchedulers(designerBotContext);
  } else {
    console.log("Бот проектировщиков в этом экземпляре отключён (DISABLE_DESIGNER_BOT=1).");
  }

  app.listen(
    PORT,
    () => {
      console.log("");
      console.log(
        "=========================================="
      );
      console.log(
        "amoMessenger BOT STARTED"
      );
      console.log(
        "=========================================="
      );

      console.log(
        "PORT:",
        PORT
      );

      console.log(
        "amoCRM:",
        `https://${AMOCRM_SUBDOMAIN}.amocrm.ru`
      );

      console.log(
        "Timezone:",
        "Europe/Moscow"
      );

      console.log(
        "Engineer field:",
        ENGINEER_FIELD_ID
      );

      console.log(
        "Measurement task type:",
        MEASUREMENT_TASK_TYPE_ID
      );

      console.log(
        "amoCRM token:",
        amocrmAccessToken
          ? "ДА"
          : "НЕТ"
      );

      console.log(
        "amoCRM refresh token:",
        amocrmRefreshToken
          ? "ДА"
          : "НЕТ"
      );

      console.log(
        "Upstash Redis:",
        UPSTASH_REDIS_REST_URL &&
        UPSTASH_REDIS_REST_TOKEN
          ? "НАСТРОЕН"
          : "НЕ НАСТРОЕН"
      );

      console.log(
        "amoMessenger token:",
        amomessengerAccessToken
          ? "ДА"
          : "НЕТ"
      );
console.log(
  "amoMessenger refresh token:",
  amomessengerRefreshToken
    ? "ДА"
    : "НЕТ"
);
      console.log(
        "=========================================="
      );
    }
  );
}

startServer().catch((error) => {
  console.error(
    "КРИТИЧЕСКАЯ ОШИБКА ПРИ ЗАПУСКЕ:",
    error
  );

  process.exit(1);
});
