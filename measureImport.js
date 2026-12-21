// ============================================================
// Отправка данных проведённого замера на сайт (POST JSON) и получение ссылки.
// Вызывается из server.js после «Замер состоялся», когда в сделке уже появилась
// задача «Рез-т замера(и)». Все обращения к amoCRM идут через переданный ctx,
// поэтому модуль проверяется на заглушках (measureImport.test.js).
// ============================================================

const DEFAULT_URL = "https://nzlmk.ru/local/measurement/workspace.php/api/integrations/amo/passports";
const TIMEOUT_MS = 20000;
// Создание паспорта на сайте может идти дольше: ждём до 30 секунд и один раз повторяем при сетевом сбое/таймауте.
const IMPORT_TIMEOUT_MS = 30000;

// Ответ сайта одной строкой для лога (не длиннее 800 символов).
function describeResponse(response) {
  let body = "";

  try {
    body = typeof response.data === "string" ? response.data : JSON.stringify(response.data);
  } catch (error) {
    body = String(response.data);
  }

  return `HTTP ${response.status}: ${String(body).slice(0, 800)}`;
}

// Корректный e-mail для отправки: берём первый адрес, где есть «@»; иначе пусто.
function pickEmail(rawValue) {
  const candidates = String(rawValue || "")
    .split(/[,;\s]+/)
    .map((item) => item.trim())
    .filter(Boolean);

  return candidates.find((item) => item.includes("@")) || "";
}

// Ответственный и инженер сделки (без пустых и повторов).
function uniqueNames(names) {
  const result = [];

  for (const name of names) {
    const clean = String(name || "").trim();

    if (clean && !result.includes(clean)) {
      result.push(clean);
    }
  }

  return result;
}

// Собирает JSON из сделки: ctx.getLead / getContact / getMainContactId / getContactPhones /
// getFieldValueJoined / getUserName, ctx.FIELD.{CONTRACT_NUMBER, ADDRESS, ENGINEER, CONTACT_EMAIL}.
async function buildPayload(ctx, leadId) {
  const lead = await ctx.getLead(leadId);

  if (!lead) {
    throw new Error(`Не удалось получить сделку ${leadId}`);
  }

  let contact = null;
  const contactId = ctx.getMainContactId(lead);

  if (contactId) {
    contact = await ctx.getContact(contactId);
  }

  const phones = contact ? ctx.getContactPhones(contact) : [];
  const email = contact ? pickEmail(ctx.getFieldValueJoined(contact, ctx.FIELD.CONTACT_EMAIL)) : "";
  const responsibleName = await ctx.getUserName(lead.responsible_user_id);
  const engineerName = ctx.getFieldValueJoined(lead, ctx.FIELD.ENGINEER);

  return {
    contractNo: ctx.getFieldValueJoined(lead, ctx.FIELD.CONTRACT_NUMBER),
    address: ctx.getFieldValueJoined(lead, ctx.FIELD.ADDRESS),
    client: (contact && contact.name) || "",
    phone: phones.join(", "),
    email,
    assignedEmployees: uniqueNames([responsibleName, engineerName])
  };
}

// Достаёт ссылку из ответа сайта: строка с адресом, либо поле url/link/href, либо
// первая строка-адрес где угодно в JSON.
function extractLink(data) {
  const urlPattern = /https?:\/\/[^\s"'<>]+/i;

  if (typeof data === "string") {
    const match = data.match(urlPattern);
    return match ? match[0] : "";
  }

  if (!data || typeof data !== "object") {
    return "";
  }

  for (const key of ["url", "link", "href", "measurementUrl", "measurement_url"]) {
    if (typeof data[key] === "string" && urlPattern.test(data[key])) {
      return data[key].match(urlPattern)[0];
    }
  }

  for (const value of Object.values(data)) {
    const found = extractLink(value);

    if (found) {
      return found;
    }
  }

  return "";
}

const RETRY_PAUSE_MS = Number(process.env.MEASUREMENT_RETRY_PAUSE_MS || 2500);

// Одна попытка запроса: уникальный X-Request-ID (по нему разработчик сайта находит запрос
// в своих журналах) и запись в журнал бота: когда ушёл, сколько ждали, чем закончилось.
async function postOnce(http, url, payload, headers, label, attempt) {
  const requestId = `amo-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  const started = Date.now();

  try {
    const response = await http.post(url, payload, {
      headers: { ...headers, "X-Request-ID": requestId },
      timeout: IMPORT_TIMEOUT_MS,
      validateStatus: () => true
    });

    console.log(`[Замер → сайт] ${label}: X-Request-ID=${requestId}, попытка ${attempt}, ответ HTTP ${response.status} за ${Date.now() - started} мс`);

    return response;
  } catch (error) {
    console.error(`[Замер → сайт] ${label}: X-Request-ID=${requestId}, попытка ${attempt}, без ответа через ${Date.now() - started} мс: ${error.message}`);
    error.requestId = requestId;

    throw error;
  }
}

const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// Отправляет замер и возвращает ссылку. http — axios-подобный объект (post).
// token — ключ доступа к API сайта (из настроек сервера, в код не записывается): уходит
// в заголовке Authorization: Bearer <token>.
async function importMeasurement({ ctx, leadId, http, url = DEFAULT_URL, token = "" }) {
  const payload = await buildPayload(ctx, leadId);

  console.log("[Замер → сайт] отправка:", JSON.stringify(payload));

  const headers = { "Content-Type": "application/json" };

  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }

  let response;

  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      response = await postOnce(http, url, payload, headers, "создание паспорта", attempt);
      break;
    } catch (error) {
      console.error(`[Замер → сайт] сайт не ответил (попытка ${attempt} из 2): ${error.message}`);

      if (attempt >= 2) {
        error.siteUnavailable = true;

        throw error;
      }

      await pause(RETRY_PAUSE_MS);
    }
  }

  console.log("[Замер → сайт] ответ на отправку:", describeResponse(response));

  if (response.status < 200 || response.status >= 300) {
    const failure = new Error(`сайт ответил HTTP ${response.status}: ${JSON.stringify(response.data).slice(0, 300)}`);

    failure.siteData = response.data;
    failure.siteStatus = response.status;

    throw failure;
  }

  const link = extractLink(response.data);

  if (!link) {
    throw new Error(`в ответе сайта нет ссылки: ${JSON.stringify(response.data).slice(0, 300)}`);
  }

  console.log("[Замер → сайт] ссылка получена:", link);

  return { link, payload };
}

// Понятный инженеру текст по ответу сайта на отправку замера ("" — причина не распознана).
// assignees_not_resolved: сайт не смог сопоставить сотрудников из сделки со своими.
function describeSiteError(error) {
  if (error && error.siteUnavailable) {
    return "Сайт не ответил вовремя (возможно, он перегружен).";
  }

  const data = error && error.siteData;

  if (!data || typeof data !== "object" || data.error !== "assignees_not_resolved" || !Array.isArray(data.employees)) {
    return "";
  }

  const lines = data.employees.map((item) => {
    const name = String((item && item.name) || "?");
    const reason = item && item.reason;

    if (reason === "not_found") {
      return `• ${name} — не найден на сайте`;
    }

    if (reason === "ambiguous") {
      return `• ${name} — на сайте несколько сотрудников с таким именем (в amoCRM нужно указать имя и фамилию)`;
    }

    return `• ${name} — ${reason || "не удалось определить"}`;
  });

  return lines.length ? `Сайт не распознал сотрудников:\n${lines.join("\n")}` : "";
}

// Спрашивает сайт, загрузил ли инженер замерный лист 2.0 по паспорту.
// Успех — ответ со status "distribution". Любой другой ответ — отказ, а полный текст
// ошибки (message) возвращается как есть, чтобы показать его инженеру.
async function checkMeasurementDone({ http, url, token = "", passportUrl, employeeLogin }) {
  const headers = { "Content-Type": "application/json" };

  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }

  const payload = { passportUrl, employeeLogin };

  console.log("[Замер → сайт] проверка завершения:", JSON.stringify(payload));

  let response;

  // Сайт иногда отвечает медленно: ждём до 30 секунд и один раз повторяем при таймауте/обрыве.
  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      response = await postOnce(http, url, payload, headers, "проверка завершения", attempt);
      break;
    } catch (error) {
      console.error(`[Замер → сайт] проверка: сайт не ответил (попытка ${attempt} из 2): ${error.message}`);

      if (attempt >= 2) {
        return {
          ok: false,
          message: `Сайт не ответил вовремя (${error.message}). Подождите минуту и нажмите «Отчет загружен 2.0» ещё раз.`
        };
      }

      await pause(RETRY_PAUSE_MS);
    }
  }

  console.log("[Замер → сайт] ответ на проверку:", describeResponse(response));

  const data = response.data;

  if (response.status >= 200 && response.status < 300 && data && data.status === "distribution") {
    return { ok: true, message: String(data.message || ""), url: data.url || passportUrl };
  }

  let message = "";

  if (data && typeof data === "object") {
    message = String(data.message || data.error || JSON.stringify(data));
  } else {
    message = String(data || `HTTP ${response.status}`).slice(0, 500);
  }

  return { ok: false, message, error: data && data.error ? String(data.error) : "" };
}

module.exports = { describeSiteError, checkMeasurementDone, importMeasurement, buildPayload, extractLink, pickEmail, uniqueNames, DEFAULT_URL };
